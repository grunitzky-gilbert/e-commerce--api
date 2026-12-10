const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const conn = require('../config/db');
const axios = require('axios');
const { recordAgentCommission } = require('./recordCommission.js');
const { sendEmail } = require('./email.service');
const cors = require('cors');

const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
const PAYSTACK_WEBHOOK_SECRET = process.env.PAYSTACK_WEBHOOK_SECRET || PAYSTACK_SECRET_KEY;
const API_BASE_URL = process.env.API_BASE_URL;

const axiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    Authorization: `Bearer ${process.env.JWT_TOKEN}`,
  },
});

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
router.use(cors(corsOptions));
router.use(express.json({ limit: '20mb' }));
router.use(express.urlencoded({ limit: '20mb', extended: true }));

const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    conn.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });

// Unified helper to record Agent Commissions for Booking structures natively
async function recordAgentCommissionBooking({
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

    const existing = await runQuery(
      'SELECT id FROM agentcommissiontrack WHERE transaction_id = ? AND agentCode = ?',
      [transaction_id, agentCode]
    );

    if (existing.length > 0) {
      return { success: false, message: 'Commission already recorded for this transaction.' };
    }

    const total_paid = (45 / 100) * subTotal;
    const commissionValue = parseFloat(total_paid.toFixed(2));

    await runQuery(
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
    console.error('❌ Critical Error inside recordAgentCommissionBooking:', error);
    return {
      success: false,
      message: 'Internal server error processing commission assets.',
      error: error.message,
    };
  }
}

function sendEmailNotification(email, orderId = '') {
  const subjectLine = orderId ? ` New Order Pending #${orderId}` : 'NEW ORDER PENDING';

  sendEmail(
    email,
    subjectLine,
    `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 580px; margin: 30px auto; border: 1px solid #e4e7eb; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.03);">
      <div style="background-color: #673AB7; padding: 24px; text-align: center;">
        <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 700; letter-spacing: 3px; text-transform: uppercase;">Aflaosi</h1>
      </div>
      <div style="padding: 40px 35px; color: #2d3748; line-height: 1.6;">
        <h2 style="color: #673AB7; margin-top: 0; font-size: 20px; font-weight: 600;">New Order Awaiting Acceptance</h2>
        <p style="font-size: 15px; color: #4a5568;">Dear Partner,</p>
        <p style="font-size: 15px; color: #4a5568;">You have received a new order on the Aflaosi platform ${orderId ? `(<b>Order ID: #${orderId}</b>)` : ''}. Please log into your Merchant Center dashboard immediately to confirm item availability and initiate secure fulfillment.</p>
        <div style="background-color: #f7fafc; border-left: 4px solid #673AB7; padding: 20px; margin: 30px 0; border-radius: 0 8px 8px 0;">
          <p style="margin: 0 0 10px 0; font-size: 14px; color: #4a5568;">
            <strong style="color: #2d3748;">⚡ Processing SLA:</strong> Must be accepted within <b style="color: #e53e3e;">15 minutes</b> to prevent automatic cancellation and maintain your merchant reliability ranking.
          </p>
          <p style="margin: 0; font-size: 14px; color: #4a5568;">
            <strong style="color: #2d3748;">💼 Transaction Terms:</strong> A standard <b style="color: #673AB7;">6% escrow service fee</b> applies to this order value upon verified completion[cite: 3].
          </p>
        </div>
        <div style="text-align: center; margin: 35px 0;">
          <a href="https://business.aflaosi.com" style="background-color: #673AB7; color: #ffffff; padding: 14px 28px; font-weight: 600; font-size: 15px; text-decoration: none; border-radius: 8px; display: inline-block; transition: background-color 0.2s;">
            Go to Order Management
          </a>
        </div>
        <hr style="border: 0; border-top: 1px solid #edf2f7; margin: 30px 0;">
        <p style="font-size: 12px; color: #718096; text-align: center; line-height: 1.8; margin: 0;">
          <strong style="color: #4a5568;">The Aflaosi Secure Ecosystem</strong><br>
          Direct Merchant Chat • Secure Escrow Protections • Guaranteed Inspection Leverage<br>
          <a href="https://business.aflaosi.com" style="color: #673AB7; text-decoration: none; font-weight: 500;">business.aflaosi.com</a>
        </p>
      </div>
    </div>
  `
  );
}

async function fulfillOrder(reference) {
  const deadline = await runQuery('SELECT * FROM payment_deadlines WHERE auction_code=?', [
    reference,
  ]);
  if (deadline.length > 0) {
    await runQuery('DELETE FROM payment_deadlines WHERE auction_code=?', [reference]);
  }
  const parentOrders = await runQuery(
    'SELECT id, payment_status FROM parent_orders WHERE reference = ?',
    [reference]
  );
  if (!parentOrders.length) return false;

  if (parentOrders[0].payment_status === 'paid') return true;

  const parentOrderId = parentOrders[0].id;
  await runQuery('UPDATE parent_orders SET payment_status = "paid" WHERE id = ?', [parentOrderId]);

  const subs = await runQuery('SELECT * FROM orders WHERE parent_order_id = ?', [parentOrderId]);

  for (const sub of subs) {
    await runQuery(
      `UPDATE businesstransaction SET status = "escrow" WHERE recipient_Id = ? AND merchant_uid = ?`,
      [reference, sub.merchant_uid]
    );

    const products = await runQuery('SELECT * FROM order_product_model WHERE merchantOrderId = ?', [
      sub.id,
    ]);
    if (!products.length) continue;

    const targetMerchantUid = products[0].merchant_uid;
    const subs_a = await runQuery('SELECT * FROM businesses WHERE merchant_uid = ?', [
      targetMerchantUid,
    ]);

    if (subs_a.length > 0) {
      const merchant = subs_a[0];

      for (const pro of products) {
        if (merchant.referralCode && merchant.referralCode.trim() !== '') {
          recordAgentCommission(
            reference,
            pro.product_code,
            pro.merchant_uid,
            merchant.referralCode,
            sub.id,
            sub.subTotal
          );
        }

        axiosInstance
          .post(`/addProductPerfomance_first_time`, {
            merchant_uid: pro.merchant_uid,
            product_code: pro.product_code,
            merchantName: merchant.business_name,
            visitor: 0,
            ordered: pro.quantity,
            whatsapp: 0,
            chat: 0,
            product_name: pro.productName,
          })
          .catch((err) => console.error('Telemetry Log Fail:', err.message));

        axiosInstance
          .post(`/addOrderStata`, {
            orderID: sub.id,
            merchant_uid: pro.merchant_uid,
            product_code: pro.product_code,
            product_name: pro.productName,
            product_price: pro.price,
            product_quantity: pro.quantity,
          })
          .catch((err) => console.error('Order Stat Log Fail:', err.message));
      }

      axiosInstance
        .post(`/addStorePerfomance_first_time`, {
          merchant_uid: merchant.merchant_uid,
          merchantName: merchant.business_name,
          event: 'phone_number',
        })
        .catch((err) => console.error('Store Telemetry Fail:', err.message));

      axiosInstance
        .post(`/note/notify`, {
          token: merchant.token,
          type: 'NEW_ORDERS',
          metadata: {
            peerId: sub.merchant_uid,
            click_action: 'FLUTTER_NOTIFICATION_CLICK',
          },
        })
        .catch((err) => console.error('Push Engine Offline:', err.message));
    }

    sendEmailNotification(sub.merchant_email, sub.id);
  }
  return true;
}

async function rejectOrder(reference) {
  const parentOrders = await runQuery('SELECT id FROM parent_orders WHERE reference = ?', [
    reference,
  ]);
  if (!parentOrders.length) return;
  const parentOrderId = parentOrders[0].id;

  await runQuery('UPDATE parent_orders SET payment_status = "failed" WHERE id = ?', [
    parentOrderId,
  ]);
  await runQuery('UPDATE orders SET status = "failed" WHERE parent_order_id = ?', [parentOrderId]);

  const subs = await runQuery('SELECT merchant_uid FROM orders WHERE parent_order_id = ?', [
    parentOrderId,
  ]);
  for (const sub of subs) {
    await runQuery(
      `UPDATE businesstransaction SET status = "canceled" WHERE recipient_Id = ? AND merchant_uid = ?`,
      [reference, sub.merchant_uid]
    );
  }
}

// Get Bank list
router.get('/paystack/banks', async (req, res) => {
  try {
    const response = await axios.get('https://api.paystack.co/bank', {
      params: {
        country: 'ghana',
      },
      headers: {
        Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
      },
    });

    // Map only the fields your UI dropdown actually needs
    const cleanBanks = response.data.data.map((bank) => ({
      id: bank.id,
      name: bank.name,
      code: bank.code, // The critical identifier used for payouts
      type: bank.type, // 'mobile_money' or 'ghipss' (traditional bank)
    }));

    return res.status(200).json({
      success: true,
      banks: cleanBanks,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.response?.data?.message || 'Failed to retrieve banks',
    });
  }
});

//create a transfer account
router.post('/paystack/create-recipient', async (req, res) => {
  // Expecting these values from your Flutter / frontend form submission
  const { name, account_number, bank_code, bank_type } = req.body;

  try {
    const response = await axios.post(
      'https://api.paystack.co/transferrecipient',
      {
        type: bank_type, // 'mobile_money' or 'ghipss' (from your bank list endpoint)
        name: name, // The user's legal name or shop name
        account_number: account_number, // The MoMo phone number or traditional bank account number
        bank_code: bank_code, // The Paystack shortcode (e.g., 'mtn', 'vod', '030301')
        currency: 'GHS', // Enforces Ghana Cedi transactions
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json',
        },
      }
    );

    // Paystack generates a unique identifier string starting with "RCP_"
    const recipientCode = response.data.data.recipient_code;

    // CRITICAL STEP: Save this recipientCode to your database linked to this user's profile!

    return res.status(201).json({
      success: true,
      message: 'Transfer recipient profile linked successfully',
      recipient_code: recipientCode,
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.response?.data?.message || 'Failed to establish transfer profile',
    });
  }
});

// ================================
// Initialize Payment
// ================================
router.post('/initialize-payment', async (req, res) => {
  try {
    const { email, amount, method, phone, network, orderID } = req.body;
    if (!email || !amount || !method || !orderID) {
      return res.status(400).json({
        status: false,
        message: 'Missing required fields (email, amount, method, orderID)',
      });
    }

    const payload = {
      email,
      amount: Math.round(parseFloat(amount) * 100),
      currency: 'GHS',
      reference: orderID,
      callback_url: `${process.env.BASE_URL}/payments/verify`,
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

      const providerMap = {
        Vodafone: 'vod',
        MTN: 'mtn',
        AirtelTigo: 'tigo',
        'M-PESA': 'mpesa',
        Orange: 'orange',
      };
      const provider = providerMap[network] || 'wave';

      const response = await axios.post(
        'https://api.paystack.co/charge',
        {
          ...payload,
          mobile_money: { phone, provider },
        },
        {
          headers: {
            Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
            'Content-Type': 'application/json',
          },
        }
      );

      const data = response.data.data;

      if (data && data.status === 'send_otp') {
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
    return res.status(400).json({
      status: false,
      message: 'Payment initialization failed',
      error: error.response?.data || error.message,
    });
  }
});

// ================================
// Charge Token Authorization Reuse
// ================================
router.post('/reuse', async (req, res) => {
  const { email, amount, authorizationCode, orderID } = req.body;
  try {
    const response = await axios.post(
      'https://api.paystack.co/transaction/charge_authorization',
      {
        email,
        amount: Math.round(parseFloat(amount) * 100),
        authorization_code: authorizationCode,
        metadata: { orderID },
      },
      {
        headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` },
      }
    );

    if (response.data.status === true && response.data.data.status === 'success') {
      await fulfillOrder(orderID);
      return res.status(200).json({
        status: true,
        message: 'Payment charged successfully',
        data: response.data.data,
      });
    } else {
      await rejectOrder(orderID);
      return res.status(400).json({
        status: false,
        message: response.data.message || 'Payment charge failed execution parameters.',
        data: response.data.data,
      });
    }
  } catch (error) {
    await rejectOrder(orderID);
    return res.status(400).json({
      status: false,
      message: error.response?.data?.message || 'Charge failed',
      error: error.response?.data,
    });
  }
});

// ================================
// Submit OTP
// ================================
router.post('/submit-otp', async (req, res) => {
  try {
    const { reference, otp } = req.body;
    if (!reference || !otp) {
      return res.status(400).json({ status: false, message: 'Missing reference or otp' });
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

    return res.json({
      status: response.data.status,
      message: response.data.message,
      data: response.data.data,
    });
  } catch (error) {
    console.error('OTP Submission Error:', error.response?.data || error.message);
    return res.status(400).json({
      status: false,
      message: 'OTP submission failed',
      error: error.response?.data || error.message,
    });
  }
});

// ================================
// Verify Payment (GET Callback Hook)
// ================================
router.get('/verify', async (req, res) => {
  const { reference } = req.query;
  try {
    const response = await axios.get(`https://api.paystack.co/transaction/verify/${reference}`, {
      headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` },
    });

    if (response.data.data.status === 'success') {
      await fulfillOrder(reference);
      return res.json({
        status: true,
        message: 'Payment verified successfully',
        data: response.data.data,
      });
    } else {
      await rejectOrder(reference);
      return res.status(400).json({
        status: false,
        message: 'Payment verification failed',
      });
    }
  } catch (error) {
    return res.status(400).json({
      status: false,
      message: 'Payment verification processing hit a catch condition.',
      error: error.message,
    });
  }
});

// ==========================================
// UNIFIED Webhook Handler (Multiplexing)
// ==========================================
router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const signature = req.headers['x-paystack-signature'];
    // Ensure req.body is handled whether parsed or raw
    const rawBody = Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body);

    const hash = crypto.createHmac('sha512', PAYSTACK_WEBHOOK_SECRET).update(rawBody).digest('hex');

    if (hash !== signature) {
      console.warn('⚠️ Unauthorized Webhook Signature Discovered!');
      return res.status(401).send('Invalid signature');
    }

    const event =
      typeof req.body === 'string'
        ? JSON.parse(req.body)
        : Buffer.isBuffer(req.body)
          ? JSON.parse(req.body.toString())
          : req.body;
    const ref = event.data.reference;

    // STEP 1: Determine the target transaction type (Booking vs Product Order)
    const bookingCheck = await runQuery('SELECT bookId FROM bookings WHERE bookId = ?', [ref]);
    const isBooking = bookingCheck.length > 0;

    if (isBooking) {
      // Execute Booking flow
      if (event.event === 'charge.success') {
        await runQuery('UPDATE bookings SET payment_status = ? WHERE bookId = ?', ['paid', ref]);

        const bookings = await runQuery(
          'SELECT merchant_uid, product_code FROM bookings WHERE bookId = ?',
          [ref]
        );
        const merchantUid = bookings.length > 0 ? bookings[0].merchant_uid : null;
        const productCode = bookings.length > 0 ? bookings[0].product_code : 'booking';

        if (event.data.metadata && event.data.metadata.agentCode) {
          await recordAgentCommissionBooking({
            transaction_id: event.data.reference,
            product_code: productCode,
            merchant_uid: merchantUid,
            agentCode: event.data.metadata.agentCode,
            orderId: event.data.reference,
            subTotal: event.data.amount / 100,
          });
        }
        console.log(`✅ Booking verified via webhook confirmation: ${ref}`);
      } else {
        await runQuery('UPDATE bookings SET payment_status = ? WHERE bookId = ?', ['failed', ref]);
        console.log(`❌ Booking marked failed via webhook confirmation: ${ref}`);
      }
    } else {
      // Execute Product Order flow
      if (event.event === 'charge.success') {
        await fulfillOrder(ref);
        console.log(`✅ Order parsed and verified via webhook confirmation: ${ref}`);
      } else if (event.event === 'charge.failed') {
        await rejectOrder(ref);
        console.log(`❌ Order marked failed via webhook confirmation: ${ref}`);
      }
    }

    return res.sendStatus(200);
  } catch (err) {
    console.error('Webhook processing error:', err.message);
    return res.status(500).send('Webhook processing failure.');
  }
});

module.exports = router;
