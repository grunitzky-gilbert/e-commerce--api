const nodemailer = require('nodemailer');
const pool = require('../config/db');
const moment = require('moment');
const jwt = require('jsonwebtoken');

const COMPANY_NAME = 'Aflaosi';

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.SMTP_EMAIL,
    pass: process.env.SMTP_PASSWORD,
  },
});

// Helper to get a dedicated connection from the pool for transactional locking
const getConnection = () =>
  new Promise((resolve, reject) => {
    pool.getConnection((err, connection) => {
      if (err) return reject(err);
      resolve(connection);
    });
  });

async function sendEmail({ to, subject, html }) {
  await transporter.sendMail({
    from: `"${COMPANY_NAME} Finance" support@aflaosi.com`,
    to,
    subject,
    html,
  });
}

// === API CONTROLLER ===

async function handleWithdrawalRequest(req, res) {
  const { merchant_uid, amount } = req.body;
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
    if (!merchant_uid || !amount || isNaN(amount) || Number(amount) <= 0) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid merchant parameters or payout amount value.' });
    }

    const requestedAmount = parseFloat(amount);

    // Get a dedicated connection to manage our atomic database transaction
    const connection = await getConnection();

    try {
      // Step 0: Auto-create the table if it doesn't exist yet
      // NOTE: This runs BEFORE beginTransaction because DDL statements cause implicit commits in MySQL
      await new Promise((resolve, reject) => {
        const createTableSql = `
        CREATE TABLE IF NOT EXISTS adminWithdrawalRequests (
          id INT AUTO_INCREMENT PRIMARY KEY,
          transaction_id VARCHAR(255) NOT NULL,
          merchant_uid VARCHAR(255) NOT NULL,
          agent_code VARCHAR(255) DEFAULT NULL,
          amount DECIMAL(10, 2) NOT NULL,
          status VARCHAR(50) DEFAULT 'pending',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
      `;

        connection.query(createTableSql, (err) => (err ? reject(err) : resolve()));
      });

      // 1. Begin SQL Transaction block
      await new Promise((resolve, reject) => {
        connection.beginTransaction((err) => (err ? reject(err) : resolve()));
      });

      // 2. Fetch merchant and lock the row using 'FOR UPDATE' to prevent concurrency double-spending race conditions
      const business = await new Promise((resolve, reject) => {
        const sql =
          'SELECT business_name, merchant_email, balance FROM businesses WHERE merchant_uid = ? FOR UPDATE';
        connection.query(sql, [merchant_uid], (err, results) => {
          if (err) return reject(err);
          resolve(results[0]);
        });
      });

      if (!business) {
        throw new Error('MERCHANT_NOT_FOUND');
      }

      // 3. Financial Balance Validation Guard
      if (Number(business.balance) < requestedAmount) {
        throw new Error('INSUFFICIENT_FUNDS');
      }

      // 4. Execute SQL updates sequentially within the safe transaction wrapper

      // Step A: Deduct the pending funds from the active balance
      await new Promise((resolve, reject) => {
        const sql = 'UPDATE businesses SET balance = balance - ? WHERE merchant_uid = ?';
        connection.query(sql, [requestedAmount, merchant_uid], (err) =>
          err ? reject(err) : resolve()
        );
      });

      // Step B: Record the event into the core ledger
      const transaction_id_a = `PAY-REQ-${moment().format('YYYYMMDD')}-${merchant_uid}`;

      await new Promise((resolve, reject) => {
        const sql =
          'INSERT INTO businesstransaction(merchant_uid,merchantName,merchantEmail,accountNumber,country,phone,amount,transaction_type,recipient_Id,date,status) VALUES (?,?,?,?,?,?,?,?,?,?,?)';
        connection.query(
          sql,
          [
            merchant_uid,
            business.business_name,
            business.merchant_email,
            '',
            '',
            '',
            requestedAmount,
            'Withdrawal',
            transaction_id_a,
            new Date(),
            'pending',
          ],
          (err, results) => {
            if (err) return reject(err);
            resolve(results.insertId);
          }
        );
      });

      // Step C: Put the request directly into the Admin Approval Queue table
      await new Promise((resolve, reject) => {
        const sql =
          'INSERT INTO adminWithdrawalRequests (transaction_id, merchant_uid, amount, status) VALUES (?, ?, ?, ?)';
        connection.query(
          sql,
          [transaction_id_a, merchant_uid, requestedAmount, 'pending'],
          (err, results) => {
            if (err) return reject(err);
            resolve(results.insertId);
          }
        );
      });

      // 5. Commit the Transaction to the database completely
      await new Promise((resolve, reject) => {
        connection.commit((err) => (err ? reject(err) : resolve()));
      });

      // Release the pool connection back to the cluster right away
      connection.release();

      // 6. Draft & Build Branded Email Dispatches
      const merchantHtml = `
      <div style="font-family: sans-serif; max-width: 550px; margin: 20px auto; border: 1px solid #e2e8f0; border-radius: 12px; padding: 30px; color: #2d3748;">
        <h2 style="color: #673AB7; margin-top: 0;">Withdrawal Request Received</h2>
        <p>Dear ${business.business_name},</p>
        <p>We have received your payout application. Your funds are securely held while our finance desk completes validation checks.</p>
        <div style="background-color: #f7fafc; padding: 15px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #673AB7;">
          <strong>Request Amount:</strong> GHS ${requestedAmount.toFixed(2)}<br>
          <strong>Reference ID:</strong> #W-${transaction_id_a}<br>
          <strong>Status:</strong> Pending Approval
        </div>
        <p style="font-size: 13px; color: #718096;">Payouts settle within 24 business hours following verification.</p>
      </div>
    `;

      const adminHtml = `
      <div style="font-family: sans-serif; max-width: 550px; margin: 20px auto; border: 1px solid #e2e8f0; border-radius: 12px; padding: 30px; color: #2d3748;">
        <h2 style="color: #dd6b20; margin-top: 0;">⚠️ Action Required: Withdrawal Review</h2>
        <p>A new manual withdrawal request requires administrative valuation.</p>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 14px;">
          <tr style="background-color: #f8fafc;"><td style="padding: 8px; font-weight: bold;">Merchant:</td><td style="padding: 8px;">${business.business_name}</td></tr>
          <tr><td style="padding: 8px; font-weight: bold;">Merchant UID:</td><td style="padding: 8px; font-family: monospace;">${merchant_uid}</td></tr>
          <tr style="background-color: #f8fafc;"><td style="padding: 8px; font-weight: bold;">Payout Sum:</td><td style="padding: 8px; color: #673AB7; font-weight: bold;">GHS ${requestedAmount.toFixed(2)}</td></tr>
          <tr><td style="padding: 8px; font-weight: bold;">Queue Request ID:</td><td style="padding: 8px;">#W-${transaction_id_a}</td></tr>
        </table>
      </div>
    `;

      // Fire notifications asynchronously in the background
      Promise.all([
        sendEmail({
          to: business.merchant_email,
          subject: `⏳ Withdrawal Pending - Request #W-${transaction_id_a}`,
          html: merchantHtml,
        }),
        sendEmail({
          to: process.env.MAIL_USER,
          subject: `🚨 Action Required: New Payout Request from ${business.business_name}`,
          html: adminHtml,
        }),
      ]).catch((err) => console.error('⚠️ Notification dispatch failure:', err.message));

      return res.status(200).json({
        success: true,
        message: 'Withdrawal request recorded successfully under pending review.',
        requestId: transaction_id_a,
      });
    } catch (error) {
      // 7. Rollback block to safeguard database consistency if anything failed
      // Safe check: inside Step 0, transaction hasn't begun yet, so we catch errors securely.
      await new Promise((resolve) => connection.rollback(() => resolve()));
      connection.release();

      if (error.message === 'MERCHANT_NOT_FOUND') {
        return res
          .status(404)
          .json({ success: false, message: 'Merchant account record not found.' });
      }
      if (error.message === 'INSUFFICIENT_FUNDS') {
        return res.status(400).json({
          success: false,
          message: 'Insufficient balance available to execute this request.',
        });
      }

      console.error('❌ Critical system error inside transactional withdrawal sequence:', error);
      return res.status(500).json({
        success: false,
        message: 'Internal server error processing payout safety sequence.',
      });
    }
  });
}

module.exports = { handleWithdrawalRequest };
