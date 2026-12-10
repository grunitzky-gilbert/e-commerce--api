const express = require('express');
const axios = require('axios');
const router = express.Router();
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const db = require('../config/db'); // Your database connection pool
const jwt = require('jsonwebtoken');

const cors = require('cors');

const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;

const whitelist = ['https://codevista.aflaosi.com'];

const corsOptions = {
  origin: function (origin, callback) {
    if (!origin) return callback(null, true);
    if (whitelist.indexOf(origin) !== -1) {
      callback(null, true);
    } else {
      console.error(`CORS Blocked for origin: ${origin}`);
      callback(new Error('Not allowed by Aflaosi Security Policy'));
    }
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true,
  allowedHeaders: '*',
};
router.use(cors(corsOptions));
router.post('/api/process-payout', async (req, res) => {
  // Only transaction_id and identifier are required from the request body
  const { transaction_id, identifier } = req.body;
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

    // Basic Validation
    if (!transaction_id || !identifier) {
      return res
        .status(400)
        .json({ error: 'Missing required payout parameters (transaction_id, identifier).' });
    }

    const connection = await db.getConnection();

    try {
      await connection.beginTransaction();

      // 1. Fetch the withdrawal request and check if it's pending
      // We look up by transaction_id and match the identifier against either agent_code or merchant_uid
      const [withdrawalRows] = await connection.query(
        `SELECT id, merchant_uid, agent_code, amount, status 
             FROM adminWithdrawalRequests 
             WHERE transaction_id = ? AND (agent_code = ? OR merchant_uid = ?) AND status = 'pending' 
             LIMIT 1 FOR UPDATE`,
        [transaction_id, identifier, identifier]
      );

      if (withdrawalRows.length === 0) {
        throw new Error(
          `No pending withdrawal request found for transaction ID: ${transaction_id} with identifier: ${identifier}`
        );
      }

      const withdrawal = withdrawalRows[0];
      const amount = withdrawal.amount;

      // 2. Automatically detect type: If agent_code is null, it's a business. If merchant_uid is null, it's an agent.
      let payout_type = '';
      if (withdrawal.agent_code === null || withdrawal.agent_code === '') {
        payout_type = 'business';
      } else if (withdrawal.merchant_uid === null || withdrawal.merchant_uid === '') {
        payout_type = 'agent';
      } else {
        throw new Error(
          'Unable to determine payout type: both agent_code and merchant_uid are present or ambiguous.'
        );
      }

      // 3. Fetch the recipient code (accountNumber) from business_payment_methods using the identifier
      const [paymentMethodRows] = await connection.query(
        `SELECT accountNumber FROM business_payment_methods WHERE meerchant_uid = ? LIMIT 1`,
        [identifier]
      );

      if (paymentMethodRows.length === 0) {
        throw new Error(`Payment method (recipient code) not found for identifier: ${identifier}`);
      }

      const recipientCode = paymentMethodRows[0].accountNumber; // Paystack recipient code

      // 4. Call Paystack Transfer API to send money from balance
      const paystackResponse = await axios.post(
        'https://api.paystack.co/transfer',
        {
          source: 'balance',
          amount: Math.round(Number(amount) * 100), // Convert to lowest currency unit (pesewas/kobo)
          currency: 'GHS',
          recipient: recipientCode,
          reference: transaction_id,
          reason: `Payout for ${payout_type} - ${transaction_id}`,
        },
        {
          headers: {
            Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
            'Content-Type': 'application/json',
          },
        }
      );

      if (!paystackResponse.data.status) {
        throw new Error(paystackResponse.data.message || 'Paystack transfer failed.');
      }

      const transferData = paystackResponse.data.data;

      // 5. Update tables based on the auto-detected payout type
      if (payout_type === 'agent') {
        // --- AGENT PAYOUT FLOW ---
        await connection.query(
          `UPDATE adminWithdrawalRequests SET status = 'paid' WHERE transaction_id = ? AND agent_code = ?`,
          [transaction_id, identifier]
        );

        await connection.query(
          `UPDATE agentcommissiontrack SET status = 'paid' WHERE transaction_id = ? AND agentCode = ?`,
          [transaction_id, identifier]
        );
      } else if (payout_type === 'business') {
        // --- BUSINESS PAYOUT FLOW ---
        await connection.query(
          `UPDATE adminWithdrawalRequests SET status = 'paid' WHERE transaction_id = ? AND merchant_uid = ?`,
          [transaction_id, identifier]
        );

        await connection.query(
          `UPDATE businesstransaction SET status = 'paid' WHERE recipient_Id = ? OR merchant_uid = ?`,
          [transaction_id, identifier]
        );
      }

      // Commit transaction if everything succeeds
      await connection.commit();
      connection.release();

      return res.status(200).json({
        success: true,
        message: `${payout_type.charAt(0).toUpperCase() + payout_type.slice(1)} payout of GHS ${amount} processed and records updated successfully.`,
        transfer_code: transferData.transfer_code,
        status: transferData.status,
      });
    } catch (error) {
      // Rollback changes if any step fails
      if (connection) {
        await connection.rollback();
        connection.release();
      }

      console.error('Payout Processing Error:', error.response?.data || error.message);
      return res.status(500).json({
        success: false,
        error:
          error.response?.data?.message ||
          error.message ||
          'Internal server error during payout processing.',
      });
    }
  });
});

module.exports = router;
