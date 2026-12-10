const moment = require('moment');
const nodemailer = require('nodemailer');
const pool = require('../config/db');
const jwt = require('jsonwebtoken');

const COMPANY_NAME = 'Aflaosi';

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.SMTP_EMAIL,
    pass: process.env.SMTP_PASSWORD,
  },
});

// Helper to acquire a dedicated connection for explicit transaction control
const getConnection = () =>
  new Promise((resolve, reject) => {
    pool.getConnection((err, connection) => {
      if (err) return reject(err);
      resolve(connection);
    });
  });

async function sendEmail({ to, subject, html }) {
  await transporter.sendMail({
    from: `"${COMPANY_NAME} Finance" <${process.env.MAIL_USER}>`,
    to,
    subject,
    html,
  });
}

// === API CONTROLLER ===

/**
 * POST /api/agent/withdrawal/request
 * Handles transactional wallet payout requests filed by platform agents
 */
async function handleAgentWithdrawalRequest(req, res) {
  const { agent_code, amount } = req.body;
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ message: 'Access denied. Token missing.' });
  }

  jwt.verify(token, process.env.JWT_SECRET, async (err, user) => {
    if (err) {
      return res.status(403).json({ message: 'Invalid or expired token.' });
    }
    console.log(`${user}`);
    const connection = await getConnection();

    if (!agent_code || !amount || isNaN(amount) || Number(amount) <= 0) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid agent parameters or request amount value.' });
    }

    const requestedAmount = parseFloat(amount);

    try {
      // Step 0: Auto-create the table if it doesn't exist yet
      // NOTE: This runs BEFORE beginTransaction because DDL statements cause implicit commits in MySQL
      await new Promise((resolve, reject) => {
        const createTableSql = `
        CREATE TABLE IF NOT EXISTS adminWithdrawalRequests (
          id INT AUTO_INCREMENT PRIMARY KEY,
          transaction_id VARCHAR(255) NOT NULL,
          merchant_uid VARCHAR(255) DEFAULT NULL,
          agent_code VARCHAR(255) DEFAULT NULL,
          amount DECIMAL(10, 2) NOT NULL,
          status VARCHAR(50) DEFAULT 'pending',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
      `;
        connection.query(createTableSql, (err) => (err ? reject(err) : resolve()));
      });

      // 1. Initialize atomic transaction container
      await new Promise((resolve, reject) => {
        connection.beginTransaction((err) => (err ? reject(err) : resolve()));
      });

      // 2. Fetch current wallet standing and lock row to prevent double-spending exploitation
      const agent = await new Promise((resolve, reject) => {
        const sql =
          'SELECT fName, agentEmail, agentWallet FROM agents WHERE agentId = ? FOR UPDATE';
        connection.query(sql, [agent_code], (err, results) => {
          if (err) return reject(err);
          resolve(results[0]);
        });
      });

      if (!agent) {
        throw new Error('AGENT_NOT_FOUND');
      }

      // 3. Balance verification checkpoint
      if (Number(agent.agentWallet) < requestedAmount) {
        throw new Error('INSUFFICIENT_FUNDS');
      }

      // 4. Multi-Table Update Pipeline Execution

      // Step A: Deduct requested payout funds from agent's primary wallet account
      await new Promise((resolve, reject) => {
        const sql = 'UPDATE agents SET agentWallet = agentWallet - ? WHERE agentId = ?';
        connection.query(sql, [requestedAmount, agent_code], (err) =>
          err ? reject(err) : resolve()
        );
      });

      // Step B: Record the dynamic debit row entry into the agent commission ledger
      const transaction_id_a = `PAY-REQ-${moment().format('YYYYMMDD')}-${agent_code}`;
      await new Promise((resolve, reject) => {
        // Fixed: Added the missing closing parenthesis after 'type'
        const sql = `
        INSERT INTO agentcommissiontrack(product_code, agentCode, commission, merchant_uid, transaction_id, product_sold, status, date, type)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;
        const values = [
          'AflaosiPay',
          agent_code,
          requestedAmount,
          'Aflaosi_Admin',
          transaction_id_a,
          'Withdrawal',
          'pending',
          new Date(),
          'Withdrawal',
        ];
        connection.query(sql, values, (err, results) => {
          if (err) return reject(err);
          resolve(results.insertId);
        });
      });

      // Step C: Route the record to the administrative review queue mapping table
      await new Promise((resolve, reject) => {
        const sql =
          'INSERT INTO adminWithdrawalRequests(transaction_id, agent_code, amount, status) VALUES (?, ?, ?, ?)';
        connection.query(
          sql,
          [transaction_id_a, agent_code, requestedAmount, 'pending'],
          (err, results) => {
            if (err) return reject(err);
            resolve(results.insertId);
          }
        );
      });

      // 5. Secure database changes with a final commit statement
      await new Promise((resolve, reject) => {
        connection.commit((err) => (err ? reject(err) : resolve()));
      });

      connection.release();

      // 6. Build Branded HTML Emails (Deep Purple Elements)
      const agentHtml = `
      <div style="font-family: sans-serif; max-width: 550px; margin: 20px auto; border: 1px solid #e2e8f0; border-radius: 12px; padding: 30px; color: #2d3748;">
        <h2 style="color: #673AB7; margin-top: 0;">Commission Withdrawal Received</h2>
        <p>Dear ${agent.fName},</p>
        <p>Your withdrawal request has been submitted successfully and is currently under operational review.</p>
        <div style="background-color: #f7fafc; padding: 15px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #673AB7;">
          <strong>Payout Value:</strong> GHS ${requestedAmount.toFixed(2)}<br>
          <strong>Request Code:</strong> #AGT-W-${transaction_id_a}<br>
          <strong>Status:</strong> Pending Financial Audit
        </div>
        <p style="font-size: 13px; color: #718096;">Verified commissions settle to your designated wallet channels within 24 business hours.</p>
      </div>
    `;

      const adminHtml = `
      <div style="font-family: sans-serif; max-width: 550px; margin: 20px auto; border: 1px solid #e2e8f0; border-radius: 12px; padding: 30px; color: #2d3748;">
        <h2 style="color: #dd6b20; margin-top: 0;">⚠️ Action Required: Agent Payout Review</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 14px;">
          <tr style="background-color: #f8fafc;"><td style="padding: 8px; font-weight: bold;">Agent Partner:</td><td style="padding: 8px;">${agent.fName}</td></tr>
          <tr><td style="padding: 8px; font-weight: bold;">Agent Code ID:</td><td style="padding: 8px; font-family: monospace;">${agent_code}</td></tr>
          <tr style="background-color: #f8fafc;"><td style="padding: 8px; font-weight: bold;">Payout Sum:</td><td style="padding: 8px; color: #673AB7; font-weight: bold;">GHS ${requestedAmount.toFixed(2)}</td></tr>
          <tr><td style="padding: 8px; font-weight: bold;">Review Ticket ID:</td><td style="padding: 8px;">#AGT-W-${transaction_id_a}</td></tr>
        </table>
        <p style="font-size: 13px; color: #4a5568;">Access your administrative terminal workspace to sign off or decline execution parameters for this ticket item.</p>
      </div>
    `;

      // 7. Background mailer distribution call executions
      Promise.all([
        sendEmail({
          to: agent.agentEmail,
          subject: `⏳ Payout Request Processing - Ticket #AGT-W-${transaction_id_a}`,
          html: agentHtml,
        }),
        sendEmail({
          to: process.env.ADMIN_EMAIL,
          subject: `🚨 Action Required: Agent Payout Request from ${agent.fName}`,
          html: adminHtml,
        }),
      ]).catch((err) => console.error('⚠️ Post-transaction alert failure loop:', err.message));

      return res.status(200).json({
        success: true,
        message:
          'Agent balance cashout processing pipeline logged cleanly under operational review status.',
        requestId: transaction_id_a,
      });
    } catch (error) {
      // 8. Error Catchment & Rollback Routine
      await new Promise((resolve) => connection.rollback(() => resolve()));
      connection.release();

      if (error.message === 'AGENT_NOT_FOUND') {
        return res
          .status(404)
          .json({ success: false, message: 'Agent account profile reference trace not active.' });
      }
      if (error.message === 'INSUFFICIENT_FUNDS') {
        return res.status(400).json({
          success: false,
          message: 'Requested cashout threshold exceeds available wallet capacity metrics.',
        });
      }

      console.error(
        '❌ Critical system error executing transactional agent withdrawal controller routine:',
        error
      );
      return res.status(500).json({
        success: false,
        message: 'Internal processing failure logging system asset distributions safely.',
      });
    }
  });
}

module.exports = { handleAgentWithdrawalRequest };
