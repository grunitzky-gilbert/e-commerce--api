const express = require('express');
const axios = require('axios');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const conn = require('../config/db');
const booking = express.Router();
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
const cors = require('cors');

const whitelist = [
  'https://aflaosi.com',
  'https://business.aflaosi.com',
  'https://partners.aflaosi.com',
];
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
booking.use(cors(corsOptions));
booking.use(express.json({ limit: '20mb' }));
booking.use(express.urlencoded({ limit: '20mb', extended: true }));

const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    conn.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });

// Record agent booking commission safely
async function recordAgentCommission({
  transaction_id,
  product_code,
  merchant_uid,
  agentCode,
  orderId,
  subTotal,
}) {
  try {
    if (!transaction_id || !orderId || !merchant_uid || !agentCode || !subTotal) {
      return { success: false, message: 'Missing required validation fields.' };
    }

    const [existing] = await conn
      .promise()
      .query('SELECT id FROM agentcommissiontrack WHERE transaction_id = ? AND agentCode = ?', [
        transaction_id,
        agentCode,
      ]);

    if (existing.length > 0) {
      return { success: false, message: 'Commission already recorded for this transaction.' };
    }

    const total_paid = (45 / 100) * subTotal;
    const commissionValue = parseFloat(total_paid.toFixed(2));

    await conn.promise().query(
      `INSERT INTO agentcommissiontrack 
           (product_code, agentCode, commission, merchant_uid, transaction_id, product_sold, status, date, type) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        product_code || 'N/A',
        agentCode,
        commissionValue,
        merchant_uid,
        transaction_id,
        orderId,
        'escrow',
        new Date(),
        'booking',
      ]
    );

    console.log(
      `✅ Pending commission of GHS ${commissionValue.toFixed(2)} recorded for agent ${agentCode}`
    );

    return {
      success: true,
      message: `Commission successfully recorded for agent ${agentCode}`,
      commission: commissionValue,
    };
  } catch (error) {
    console.error('❌ Critical Error inside recordAgentCommission:', error);
    return {
      success: false,
      message: 'Internal server error processing commission assets.',
      error: error.message,
    };
  }
}

// ================================
// Initialize Payment
// ================================
booking.post('/initialize_bookPayment', async (req, res) => {
  try {
    const { email, amount, method, phone, network, bookId, agentCode } = req.body;

    if (!email || !amount || !method || !bookId) {
      return res.status(400).json({
        status: false,
        message: 'Missing required fields (email, amount, method, bookId)',
      });
    }

    const payload = {
      email,
      amount: parseFloat(amount) * 100, // convert to pesewas
      currency: 'GHS',
      reference: bookId,
      metadata: {
        agentCode: agentCode,
      },
      callback_url: `${process.env.BASE_URL}/bookings/verify`,
    };

    if (method === 'card') {
      const response = await axios.post('https://api.paystack.co/transaction/initialize', payload, {
        headers: {
          Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json',
        },
      });

      return res.json({
        status: true,
        message: 'Card payment initialized successfully',
        data: response.data.data,
      });
    }

    if (method === 'mobile_money') {
      if (!phone || !network) {
        return res.status(400).json({
          status: false,
          message: 'Missing phone or network for mobile money payment',
        });
      }

      const response = await axios.post(
        'https://api.paystack.co/charge',
        {
          ...payload,
          mobile_money: {
            phone,
            provider: network,
          },
        },
        {
          headers: {
            Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
            'Content-Type': 'application/json',
          },
        }
      );

      const data = response.data.data;

      if (data.status === 'send_otp') {
        return res.json({
          status: true,
          message: 'OTP required for this transaction',
          data: {
            reference: data.reference,
            display_text: data.display_text,
            otp_required: true,
          },
        });
      }

      return res.json({
        status: true,
        message: 'Mobile money payment initiated',
        data: response.data,
      });
    }

    return res.status(400).json({
      status: false,
      message: "Unsupported payment method. Use 'card' or 'mobile_money'.",
    });
  } catch (error) {
    console.error('Payment Error:', error.response?.data || error.message);
    res.status(400).json({
      status: false,
      message: 'Payment initialization failed',
      error: error.response?.data || error.message,
    });
  }
});

// ================================
// Submit OTP
// ================================
booking.post('/submit-otp', async (req, res) => {
  try {
    const { reference, otp } = req.body;

    if (!reference || !otp) {
      return res.status(400).json({
        status: false,
        message: 'Missing reference or otp',
      });
    }

    const response = await axios.post(
      'https://api.paystack.co/charge/submit_otp',
      { otp, reference },
      {
        headers: {
          Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json',
        },
      }
    );

    res.json({
      status: response.data.status,
      message: response.data.message,
      data: response.data.data,
    });
  } catch (error) {
    console.error('OTP Submission Error:', error.response?.data || error.message);
    res.status(400).json({
      status: false,
      message: 'OTP submission failed',
      error: error.response?.data || error.message,
    });
  }
});

// ================================
// Verify Payment
// ================================
booking.get('/verify', async (req, res) => {
  const { reference } = req.query;
  try {
    const response = await axios.get(`https://api.paystack.co/transaction/verify/${reference}`, {
      headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` },
    });
    const data = response.data.data;

    if (data.status === 'success') {
      await runQuery('UPDATE bookings SET payment_status = ? WHERE bookId = ?', [
        'paid',
        reference,
      ]);

      const bookings = await runQuery(
        'SELECT merchant_uid, product_code FROM bookings WHERE bookId = ?',
        [reference]
      );
      const merchantUid = bookings.length > 0 ? bookings[0].merchant_uid : null;
      const productCode = bookings.length > 0 ? bookings[0].product_code : 'booking';

      if (data.metadata && data.metadata.agentCode) {
        await recordAgentCommission({
          transaction_id: data.reference,
          product_code: productCode,
          merchant_uid: merchantUid,
          agentCode: data.metadata.agentCode,
          orderId: data.reference,
          subTotal: data.amount / 100,
        });
      }

      res.json({
        status: true,
        message: 'Payment verified successfully',
        data: response.data.data,
      });
    } else {
      await runQuery('UPDATE bookings SET payment_status = ? WHERE bookId = ?', [
        'failed',
        reference,
      ]);
      res.status(400).json({
        status: false,
        message: 'Payment verification failed',
      });
    }
  } catch (error) {
    res.status(400).json({
      status: false,
      message: 'Payment verification failed',
      error: error.response?.data || error.message,
    });
  }
});

module.exports = booking;
