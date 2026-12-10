const express = require('express');
const axios = require('axios');
const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const cors = require('cors');
const nodemailer = require('nodemailer');
const conn = require('../config/db');
const { sendEmail } = require('./email.service');

const router = express.Router();

const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
const PAYSTACK_WEBHOOK_SECRET = process.env.PAYSTACK_WEBHOOK_SECRET || PAYSTACK_SECRET_KEY;

const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com', // or your SMTP provider
  port: 587,
  secure: false,
  auth: {
    user: process.env.SMTP_EMAIL,
    pass: process.env.SMTP_PASSWORD, // App Password (not Gmail password)
  },
});

const whitelist = [
  'https://aflaosi.com',
  'https://business.aflaosi.com',
  'https://partners.aflaosi.com',
];
const corsOptions = {
  origin: function (origin, callback) {
    // This covers Native Android/iOS apps and tools like Postman/Curl
    if (!origin) {
      return callback(null, true);
    }

    if (whitelist.indexOf(origin) !== -1) {
      // Origin is in the whitelist (Web Browser)
      callback(null, true);
    } else {
      // Unauthorized origin
      console.error(`CORS Blocked for origin: ${origin}`);
      callback(new Error('Not allowed by Aflaosi Security Policy'));
    }
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true, // Required if you use cookies or sessions
  allowedHeaders: '*',
};
router.use(cors(corsOptions));
router.use(express.json({ limit: '20mb' }));
router.use(express.urlencoded({ limit: '20mb', extended: true }));
// 🧠 UTILITIES
const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    conn.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });
async function sendSubscriptionEmail(to, businessName, status, extraData = {}) {
  let subject, html;

  switch (status) {
    case 'pending':
      subject = 'Subscription Pending Confirmation';
      html = `
        <h2>Hello ${businessName},</h2>
        <p>Your subscription is currently pending. Please complete your payment to activate your plan.</p>
        <p><strong>Plan:</strong> ${extraData.planId || 'N/A'}</p>
        <p>Reference: ${extraData.reference || 'N/A'}</p>
        <p>Thank you for choosing Aflaosi!</p>
      `;
      break;

    case 'active':
      subject = 'Subscription Activated Successfully 🎉';
      html = `
        <h2>Hi ${businessName},</h2>
        <p>Your subscription has been successfully activated!</p>
        <p><strong>Plan:</strong> ${extraData.planId || 'N/A'}</p>
        <p><strong>End Date:</strong> ${new Date(extraData.endDate).toDateString()}</p>
        <p>We appreciate your continued support.</p>
      `;
      break;

    case 'expired':
      subject = 'Your Subscription Has Expired ⏰';
      html = `
        <h2>Dear ${businessName},</h2>
        <p>Your subscription has expired. Please renew to continue enjoying your benefits.</p>
        <p><a href="${extraData.renewUrl || '#'}" style="color:#1a73e8;">Renew Now</a></p>
      `;
      break;

    default:
      subject = 'Subscription Update';
      html = `<p>Hello ${businessName}, we have an update on your subscription.</p>`;
      break;
  }

  try {
    await transporter.sendMail({
      from: `Aflaosi <support@aflaosi.com>`,
      to,
      subject,
      html,
    });
    console.log(`📧 Email sent to ${to} for status: ${status}`);
  } catch (err) {
    console.error('❌ Email sending failed:', err.message);
  }
}

async function rewardReferrer(referralCode, commissionAmount, merchant_uid, transaction_id) {
  //get agent and its balance
  const [agent] = await runQuery(`SELECT * FROM agents WHERE agentId=?`, [referralCode]);
  await runQuery('UPDATE agents  SET agentWallet=agentWallet + ? WHERE  agentId =?', [
    commissionAmount,
    referralCode,
  ]);
  await runQuery(
    'INSERT INTO agentcommissiontrack(product_code, agentCode, commission, merchant_uid, transaction_id, product_sold, status, date, type)',
    [
      merchant_uid,
      referralCode,
      commissionAmount,
      merchant_uid,
      transaction_id,
      'B_registration',
      'paid',
      new Date(),
      'credit',
    ]
  );
  // Send Email (Replace with your actual mailer)
  sendEmail(
    agent.agentEmail,
    'New Commission Earned',
    `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden;">
      <div style="background-color: #673AB7; padding: 20px; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 24px; letter-spacing: 2px;">AFLAOSI PARTNER</h1>
      </div>
      <div style="padding: 30px; color: #333; line-height: 1.6;">
        <h2 style="color: #673AB7; margin-top: 0;">You have receive new commission for registering a business</h2>
        <p>Hello,</p>
        <p>YouR balance has been credited the below amount</p>
        
        <div style="background-color: #f4f0fa; border: 2px dashed #673AB7; border-radius: 8px; padding: 20px; text-align: center; margin: 25px 0;">
          <span style="font-size: 32px; font-weight: bold; color: #673AB7; letter-spacing: 8px;">GHS${commissionAmount}</span>
        </div>

        <p style="font-size: 14px; color: #666;">This code is valid for <b>15 minutes</b>. Login to your aflaosi partner account confirm.</p>
        
        <hr style="border: 0; border-top: 1px solid #eee; margin: 25px 0;">
        
        <p style="font-size: 12px; color: #999; text-align: center;">
          <b>Why Aflaosi?</b><br>
          Direct Merchant Chat | Secure Inspections | Buyer Leverage<br>
          <a href="https://partners.aflaosi.com" style="color: #673AB7; text-decoration: none;">Aflaosi Partner</a>
        </p>
      </div>
    </div>
  `
  );
  console.log(`💰 Referrer ${referralCode} earned ${commissionAmount.toFixed(2)}`);
  // You can insert/update referrer earnings in DB here
}

// ✅ AUTO-RENEW FUNCTION
async function renewSubscription(sub) {
  try {
    const plans = { basic: 60, pro: 140, enterprise: 230 };
    const amount = plans[sub.planId];
    const response = await axios.post(
      'https://api.paystack.co/transaction/charge_authorization',
      {
        authorization_code: sub.paymentAuthorizationUrl,
        email: sub.email,
        amount: parseFloat(amount) * 100, // convert to pesewas
      },
      {
        headers: {
          Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json',
        },
      }
    );

    if (response.data.status === true) {
      const newEndDate =
        amount == 60
          ? new Date(Date.now() + 60 * 24 * 60 * 60 * 1000)
          : new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
      await runQuery(
        `UPDATE businesses 
         SET status=?, endDate=?, reference=?
         WHERE merchant_uid=?`,
        ['active', newEndDate, response.data.reference, sub.merchant_uid]
      );

      if (sub.referralCode)
        rewardReferrer(
          sub.referralCode,
          (response.data.amount / 100) * (40 / 100),
          sub.merchant_uid,
          response.data.reference
        );

      await runQuery(
        'INSERT INTO businesstransaction(merchant_uid,merchantName,merchantEmail,accountNumber,country,phone,amount,transaction_type,recipient_Id,date,status) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        [
          sub.merchant_uid,
          sub.business_name,
          sub.merchant_email,
          sub.paymentAuthorizationUrl,
          sub.business_country,
          sub.business_phone_number,
          response.data.amount / 100,
          'debit',
          response.data.reference,
          new Date().toISOString().slice(0, 19).replace('T', ' '),
          'paid',
        ]
      );
      // Send activation email
      await sendSubscriptionEmail(sub.merchant_email, sub.business_name, 'active', {
        planId: sub.planId,
        endDate: newEndDate,
      });
      console.log(`✅ Subscription renewed for ${sub.email}`);
    } else {
      await runQuery(`UPDATE businesses SET status=? WHERE merchant_uid=?`, [
        'expired',
        sub.merchant_uid,
      ]);
      console.log(`❌ Renewal failed for ${sub.email}`);
    }
  } catch (err) {
    await runQuery(`UPDATE businesses SET status=? WHERE merchant_uid=?`, [
      'expired',
      sub.merchant_uid,
    ]);
    console.error('Renewal error:', err.message);
  }
}

// ✅ INITIALIZE SUBSCRIPTION
router.post('/initialize', async (req, res) => {
  try {
    const { merchantId, email, agent_uid, amount, booking_id } = req.body;
    if (!merchantId || !email || !agent_uid || !amount || !booking_id) {
      return res.status(400).json({ message: 'Missing required fields' });
    }
    console.error('key:', PAYSTACK_SECRET_KEY);

    console.error('amount:', amount);
    //const result_amount = await convertUsdToGhs(parseFloat(amount));

    if (!amount) return res.status(400).json({ message: 'Invalid amount for service fee' });

    const response = await axios.post(
      'https://api.paystack.co/transaction/initialize',
      {
        email,
        amount: parseFloat(amount) * 100,
        currency: 'GHS',
        reference: booking_id,
        callback_url: `${process.env.BASE_URL}/subscription/verify?merchantId=${booking_id}`,
        metadata: {
          merchantId: merchantId,
          agent_uid: agent_uid,
          referralCode: booking_id,
        },
      },
      { headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` } }
    );

    const { authorization_url, reference } = response.data.data;

    return res.json({ message: true, authorization_url: authorization_url, reference: reference });
  } catch (error) {
    console.error('Service fee initialization error:', error.message);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// ✅ VERIFY SUBSCRIPTION
router.get('/verify', async (req, res) => {
  const { reference } = req.query;
  if (!reference) return res.status(400).json({ message: 'Missing reference' });

  try {
    const verifyResponse = await axios.get(
      `https://api.paystack.co/transaction/verify/${reference}`,
      { headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` } }
    );

    const data = verifyResponse.data.data;
    console.error('Verification data:', data);

    if (data.status === 'success') {
      const commissionValue = (30 / 100) * (data.amount / 100);
      await runQuery(`DELETE FROM offline_purchases WHERE booking_id=?`, [reference]);
      await runQuery(
        `INSERT INTO agentcommissiontrack 
           (product_code, agentCode, commission, merchant_uid, transaction_id, product_sold, status, date, type) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          reference || 'N/A',
          data.metadata.agent_uid,
          commissionValue,
          data.metadata.merchantId,
          reference,
          reference, // product_sold tracking point
          'paid',
          new Date(),
          'Order',
        ]
      );
      await runQuery(`UPDATE agents SET agentWallet = agentWallet + ? WHERE agentId = ?`, [
        commissionValue,
        data.metadata.agent_uid,
      ]);

      return res.json({ message: 'Service fee verified successfully' });
      //return res.redirect(`${process.env.FRONTEND_URL}/subscription/success`);
    } else {
      return res.json({ message: 'Verification failed' });
      //return res.redirect(`${process.env.FRONTEND_URL}/subscription/failure`);
    }
  } catch (err) {
    console.error('Verification error:', err.message);

    return res.json({ message: 'Verification failed' });
  }
});

// ✅ CHECK & RENEW DAILY
async function checkExpiredSubscriptions() {
  const subs = await runQuery(`SELECT * FROM businesses WHERE status='active'`);
  const now = new Date();

  for (const sub of subs) {
    if (new Date(sub.endDate) < now) {
      console.log(`🔄 Renewing expired sub for ${sub.merchant_uid}...`);
      await renewSubscription(sub);
    }
  }
}

// ✅ WEBHOOK HANDLER
router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const signature = req.headers['x-paystack-signature'];
    const hash = crypto
      .createHmac('sha512', PAYSTACK_WEBHOOK_SECRET)
      .update(req.body)
      .digest('hex');

    if (hash !== signature) {
      console.warn('Invalid Paystack signature!');
      return res.status(401).send('Invalid signature');
    }

    const event = JSON.parse(req.body.toString());
    if (event.event === 'charge.success') {
      const ref = event.data.reference;
      const commissionValue = (30 / 100) * (event.data.amount / 100);
      await runQuery(`DELETE FROM offline_purchases WHERE booking_id=?`, [ref]);
      await runQuery(
        `INSERT INTO agentcommissiontrack 
           (product_code, agentCode, commission, merchant_uid, transaction_id, product_sold, status, date, type) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ref || 'N/A',
          event.data.metadata.agent_uid,
          commissionValue,
          event.data.metadata.merchantId,
          ref,
          ref, // product_sold tracking point
          'paid',
          new Date(),
          'sale',
        ]
      );
      await runQuery(`UPDATE agents SET agentWallet = agentWallet + ? WHERE agentId = ?`, [
        commissionValue,
        event.data.metadata.agent_uid,
      ]);

      console` `.log(`✅ Service fee paid  via webhook: ${ref}`);
    }
    return res.sendStatus(200);
    // res.status(200).send('Webhook received');
  } catch (err) {
    console.error('Webhook error:', err.message);
    return res.status(500).send('Webhook processing failed');
  }
});

module.exports = { router, checkExpiredSubscriptions };
