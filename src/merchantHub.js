const express = require('express');
const merchantHub = express();
const cors = require('cors');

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
      console.warn(`CORS Blocked for origin: ${origin}`);
      return callback(null, false);
    }
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true, // Required if you use cookies or sessions
  allowedHeaders: '*',
};
merchantHub.use(cors(corsOptions));
// Store connected clients by userId
merchantHub.use(express.json({ limit: '20mb' }));
merchantHub.use(express.urlencoded({ limit: '20mb', extended: true }));

const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
require('dotenv').config();
const multer = require('multer');
const path = require('path');
const sharp = require('sharp');
const fs = require('fs');
const admin = require('firebase-admin');
const conn = require('./config/db');
const paymentRoutes = require('./route/payment');
const notify = require('./route/notify');
const cron = require('node-cron');
const { SitemapStream, streamToPromise } = require('sitemap');
const { Readable } = require('stream');
//const { checkExpiredSubscriptions, router: subscriptionRoutes } = require('./route/subscription');
const updateAgentCommissionStatus = require('./route/awardCommision');
const handleCommissionRefund = require('./route/handleCommissionRefund');
const autoApproveAgentCommissions = require('./route/autoApproveAgentCommissions');
const autoApprovePayment = require('./route/autoApprovePayment');
const visitorRecord = require('./route/visitorRecord');
const updateTransaction = require('./route/updateTransactionId');
const addReview = require('./route/addReview');
const withdrawalRoutes = require('./route/withdrawalRoutes');
const http = require('http');
const { Server } = require('socket.io');
const { sendEmail } = require('./route/email.service');
const payout = require('./route/payout');

const axios = require('axios');
const {
  notifyAllBuyersOnAuction,
  notifyAllSellersOnReverseAuction,
} = require('./route/notification.service');
// This forces dotenv to look at the absolute root path of your project

//const { ProductInputsServiceClient } = require('@google-shopping/products').v1;
// OR configure specific origins and methods as needed

const API_BASE_URL = process.env.API_BASE_URL;

const axiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    Authorization: `Bearer ${process.env.JWT_TOKEN}`,
  },
});

//this will help me generate the secret key
const serviceAccount = require('./serviceAccount.json');
//const { title } = require('process');
//the above will help me generate the secret key
const server = http.createServer(merchantHub);
const io = new Server(server, { cors: { origin: '*' } });
// Path to your service account JSON key
//const client = new ProductInputsServiceClient({credentials: serviceAccount,});

try {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    databaseURL: process.env.fr_bs_url,
  });

  console.log('Firebase Admin SDK initialized successfully');
} catch (error) {
  console.error('Failed to initialize Firebase Admin SDK:', error);
}
const messaging = admin.messaging();

// Middleware
merchantHub.use(
  '/uploads',
  express.static(path.join(__dirname, 'uploads'), {
    setHeaders: (res, path, stat) => {
      //res.setHeader('Access-Control-Allow-Origin', '*');
      console.log('Serving file:', path);
      console.log('Serving file:', stat);
    },
  })
);
//const API_BASE_URL = process.env.API_BASE_URL || 'http://localhost:3000/';
//const MessagingResponse = twilio.twiml.MessagingResponse;

//const wss = new WebSocket.Server({ noServer: true });
merchantHub.use('/note', notify);
merchantHub.use('/api', withdrawalRoutes);
merchantHub.use('/whatsapp', require('./route/whatsappRoute'));
//const schedule = process.env.CRON_SCHEDULE || '0 2 1 * *'; // default: 02:00 on 1st every month
// schedule job
cron.schedule('0 0 * * *', async () => {
  console.log('⏰ Running daily auto-approval for agent commissions and merchant payment...');
  await autoApproveAgentCommissions(2); // 2-day grace period
  await autoApprovePayment(2); // 2 days grace period for payment approval
});
/*cron.schedule(schedule, async () => {
  try {
    console.log(`[${new Date().toISOString()}] Running scheduled monthly payout task.`);
    await Promise.all([getMonthlyReport(), getAgentMonthlyReport()]);
  } catch (err) {
    console.error('Error running scheduled payout:', err);
  }
});

cron.schedule('0 0 * * *', async () => {
  console.log('⏰ Checking expired subscriptions...');
  await checkExpiredSubscriptions();
});*/
const sub_list_of_electronics = [
  'Laptops',
  'Accessories & Supplies for Electronics',
  'Computer Accessories',
  'Computer Hardware',
  'Computer Monitor',
  'Headphones',
  'TV & DVD Equipment',
  'Audio & Music Equipment',
  'Home Appliances',
  'Cameras & Photography',
  'Game Consoles & Video Games',
  'Networking & Internet',
  'Office Equipment',
  'Health & Beauty Electronics',
  'Car Electronics & GPS',
  'Smart Home & Security',
];

const sub_list_of_Home_Garden = ['Furniture', 'Decor', 'Kitchenware', 'Appliances'];
const sub_list_of_Sports_Outdoors = [
  'Fitness_equipment',
  'Sports_gear',
  'Outdoor_gear',
  'Bicycles',
];
const sub_list_of_Beauty_Health = ['Skincare', 'Haircare', 'Makeup', 'Wellness'];
const sub_list_of_fashion = ['Clothing', 'Shoes', 'Accessories', 'Jewelry', 'Watches', 'Bags'];
const sub_list_of_Musical_Instruments = ['Guitars', 'Keyboards', 'Drums', 'Wind_instruments'];
const sub_list_of_Art_Handmade = ['Paintings', 'Sculptures', 'Handmade_crafts', 'Art_supplies'];

//for auction payment watcher
const runQuery2 = (sql, params = []) =>
  new Promise((resolve, reject) => {
    conn.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });
cron.schedule('*/10 * * * *', async () => {
  console.log('⏱ Running payment watcher');
  // ================= EXPIRE PAYMENTS =================
  const expiredPayments = await runQuery2(`
    SELECT * FROM payment_deadlines
    WHERE status='pending' AND deadline < NOW()
  `);

  const expired = await runQuery(
    `SELECT * FROM offline_purchases
     WHERE status='UNPAID' AND fee_deadline < NOW()`
  );

  for (const row1 of expired) {
    const suspendUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); //need to change this to a year
    await runQuery(
      `INSERT INTO suspensions (user_id, reason, suspended_until)
       VALUES (?, 'Payment default', ?)`,
      [row1.seller_uid, suspendUntil]
    );
    await runQuery(`UPDATE offline_purchases SET status='expired' WHERE booking_id=?`, [
      row1.booking_id,
    ]);
    console.log(`🚫 User ${row1.seller_uid} suspended until ${suspendUntil}`);
  }
  for (const row of expiredPayments) {
    const suspendUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    try {
      await runQuery2('START TRANSACTION');

      // 1️⃣ Suspend buyer
      await runQuery2(
        `INSERT INTO suspensions(user_id, reason, suspended_until)
         VALUES (?, 'Payment default', ?)`,
        [row.buyer_id, suspendUntil]
      );
      // get and set Auction
      await runQuery2(
        `SELECT id FROM auction
         WHERE auction_code=? AND status='ended'`,
        [row.auction_code]
      );

      // 2️⃣ Handle reverse auction (CANCEL)
      const reverse = await runQuery2(
        `SELECT id FROM reverse_auction
         WHERE auction_code=? AND status='ended'`,
        [row.auction_code]
      );
      await runQuery(`UPDATE businesstransaction SET status=? WHERE recipient_Id=?`, [
        'canceled',
        row.auction_code,
      ]);
      if (reverse.length) {
        await runQuery2(
          `UPDATE reverse_auction
           SET status='cancelled'
           WHERE auction_code=?`,
          [row.auction_code]
        );
        await runQuery2(
          `UPDATE parent_orders
           SET status='expired'
           WHERE reference=?`,
          [row.auction_code]
        );
      }

      // 3️⃣ Handle normal auction (CANCEL ORDER ONLY)
      const auction = await runQuery2(
        `SELECT id FROM auction
         WHERE auction_code=? AND status='ended'`,
        [row.auction_code]
      );

      if (auction.length) {
        await runQuery2(
          `UPDATE auction
           SET status='cancelled'
           WHERE auction_code=?`,
          [row.auction_code]
        );
        await runQuery2(
          `UPDATE parent_orders
           SET status='expired'
           WHERE reference=?`,
          [row.auction_code]
        );
      }

      // 4️⃣ Mark deadline expired (DO NOT DELETE)
      await runQuery2(
        `UPDATE payment_deadlines
         SET status='expired'
         WHERE id=?`,
        [row.id]
      );

      await runQuery2('COMMIT');

      console.log(`🚫 User ${row.buyer_id} suspended until ${suspendUntil}`);
    } catch (err) {
      await runQuery2('ROLLBACK');
      console.error('❌ Payment watcher error:', err);
    }
  }

  // ================= UNSUSPEND =================
  const unsuspend = await runQuery(`
    SELECT * FROM suspensions
    WHERE reason='Payment default'
    AND suspended_until <= NOW()
  `);

  for (const s of unsuspend) {
    await runQuery(`DELETE FROM suspensions WHERE user_id=?`, [s.user_id]);

    console.log(`🔓 User ${s.user_id} unsuspended`);
  }
});
// Make io accessible to routers
merchantHub.set('socketio', io);

// --- Real-time Socket Logic ---
io.on('connection', (socket) => {
  console.log('User Connected:', socket.id);

  // Buyer or Agent joins a specific booking room
  socket.on('join_booking', (bookId) => {
    socket.join(bookId);
    console.log(`Socket ${socket.id} joined room: ${bookId}`);
  });

  // Agent emits location to this specific room
  socket.on('update_location', (data) => {
    const { bookId, lat, lng } = data;
    // Broadcast ONLY to the other person in the room (the Buyer)
    socket.to(bookId).emit('location_received', { lat, lng });
  });

  socket.on('disconnect', () => console.log('User disconnected'));
});

merchantHub.use('/payments/webhook', express.raw({ type: 'application/json' }));
merchantHub.use('/payments', paymentRoutes);
merchantHub.use('/bookings', require('./route/bookingPayment'));
//merchantHub.use('subscription/webhook', express.raw({ type: 'application/json' }));
//merchantHub.use('/subscription', subscriptionRoutes);
//update transaction id
merchantHub.use('/updateOrId', updateTransaction);
//addReview
merchantHub.use('/review', addReview);
merchantHub.use('/payout', payout);
merchantHub.use('/note', notify);

//add affiliate
merchantHub.use('/addaffilateSta', visitorRecord);
// --- Multer (file uploads) ---
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'src/uploads/chat/');
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + path.extname(file.originalname));
  },
});
const upload = multer({ storage });
const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    conn.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });

merchantHub.get('/healthz', (req, res) => {
  return res.send('OK');
});
// TEMPORARY: Manual trigger for missed March payout
/*merchantHub.post('/admin/force-payout', async (req, res) => {

  try {
    console.log('Manual payout initiated...');
    await getMonthlyReport();
    await getAgentMonthlyReport();
    res.send('Payout processing started.');
  } catch (err) {
    res.status(500).send(err.message);
  }
});*/
//add to facebook
/*async function updateFacebookCatalogItem(accessToken, productData) {
  const url = `https://graph.facebook.com/v21.0/1495070325454789/products`;

  try {
    const response = await axios.post(url, {
      ...productData,
      access_token: accessToken,
    });

    console.log('Product updated successfully:', response.data);
    return response.data;
  } catch (error) {
    console.error('Error updating product:', error.response ? error.response.data : error.message);
    throw error;
  }
}*/

//notify user for new product
async function sendStockNotification(product_code, product_key, titlex, body) {
  const message = {
    notification: {
      title: titlex,
      body: body,
      image: `https://aflaosi.com/api/product-image3/${product_code}`,
    },
    data: {
      type: 'new_product',
      product_code: product_code,
      product_key: product_key,
    },
    topic: 'new_product',
  };
  try {
    await admin.messaging().send(message);
    console.log(` new arrival notification sent`);
  } catch (error) {
    console.log(`⚠️ ${error} ! new arrival message send error`);
  }
}

//add to google store
/*
async function syncToGoogleMerchant(
  vendorId,
  name,
  productId,
  description,
  price,
  quantity,
  brand,
  status,
  product_key,
  color,
  size,
  gender
) {
  try {
    // 1. Fetch this specific vendor's sub-account configurations from your database
    const [rows] = await conn.query(
      `SELECT google_merchant_id, google_source_id, token_expires_at, status 
       FROM vendor_integrations 
       WHERE vendor_id = ? AND platform = 'google'`,
      [vendorId]
    );

    const integration = rows[0];

    // Safety Wall: Abort if the vendor has no active account or if their subscription has completely lapsed
    if (!integration || integration.status !== 'active' || !integration.google_merchant_id) {
      console.log(`⚠️ [Sync Skipped] Vendor ${vendorId} does not have an active Google Merchant integration.`);
      return;
    }

    const merchantId = integration.google_merchant_id;
    // Fall back to a default naming pattern if your setup process uses standard names
    const sourceId = integration.google_source_id || 'api_feed'; 
    const dataSource = `accounts/${merchantId}/dataSources/${sourceId}`;

    // 2. Build the base attributes
    const productAttributes = {
      title: name,
      description: description,
      brand: brand || 'Aflaosi',
      condition: status ? status.toLowerCase().trim() : 'new',
      link: `https://aflaosi.com/api/businessShare?product_code=${productId}&title=${encodeURIComponent(name)}&product_key=${product_key}`,
      imageLink: `https://aflaosi.com/api/product-image3/${productId}`,
      additionalImageLinks: [
        `https://aflaosi.com/api/product-image4/${productId}`,
        `https://aflaosi.com/api/product-image5/${productId}`,
      ],

      gender: gender && gender.trim() !== '' ? gender.toLowerCase().trim() : 'unisex',

      price: {
        amountMicros: Math.round(price * 1000000).toString(),
        currencyCode: 'GHS',
      },
      
      // Map availability status accurately based on item quantity counts
      availability: quantity > 0 ? 'in_stock' : 'out_of_stock',
      age_group: 'adult', // camelCase configuration format for Google API v1
    };

    // 3. Conditionally add color and size attributes
    productAttributes.color = color && color.trim() !== '' ? color.toLowerCase().trim() : 'multicolor';
    productAttributes.size = size && size.trim() !== '' ? size.trim() : 'fits_all';

    // 4. CRUCIAL: Inject the subscription expiration date boundary map
    if (integration.token_expires_at) {
      // Formats your database timestamp into a strict ISO 8601 string (e.g., "2026-06-15T00:00:00.000Z")
      productAttributes.expirationDate = new Date(integration.token_expires_at).toISOString();
    }

    // 5. Construct the modern Merchant API v1 execution payload request
    const request = {
      parent: `accounts/${merchantId}`,
      dataSource: dataSource,
      productInput: {
        channel: 'ONLINE',
        offerId: productId.toString(),
        contentLanguage: 'en',
        feedLabel: 'GH',
        productAttributes: productAttributes,
      },
    };

    // 6. Push payload streaming to Google endpoints
    const [response] = await client.insertProductInput(request);
    console.log(`✅ Sync Success [Vendor: ${vendorId} | Product: ${productId}]: ${response.name}`);

  } catch (error) {
    console.error(`❌ Sync Failed [Product: ${productId}]:`, error.message);
    if (error.details) console.log(JSON.stringify(error.details, null, 2));
  }
}*/
//booking handshake
merchantHub.post('/booking/verify-handshake', (req, res) => {
  const { bookId, token } = req.body; // token is the agentCode from your SQL

  conn.query('SELECT agentCode FROM bookings WHERE bookId = ?', [bookId], (err, results) => {
    if (results[0].agentCode === token) {
      // Once verified, we mark it as DONE
      conn.query(
        'UPDATE bookings SET missionStatus = "IN_PROGRESS" WHERE bookId = ?',
        [bookId],
        (err) => {
          if (err) {
            return res.status(500).json({ success: false, message: 'Update failed' });
          }
          const [commissions] = runQuery(
            `SELECT * FROM agentcommissiontrack WHERE transaction_id = ?`,
            [bookId]
          );

          if (commissions.length === 0) {
            return { success: false, message: 'No commission records found for this transaction.' };
          }
          runQuery(`UPDATE agentcommissiontrack SET status = ? WHERE transaction_id = ?`, [
            'paid',
            bookId,
          ]);
          runQuery(`UPDATE agents SET agentWallet = agentWallet + ? WHERE agentId = ?`, [
            commissions[0].commission,
            commissions[0].agentCode,
          ]);

          // Notify Flutter app via Socket
          req.app.get('socketio').to(bookId).emit('IN_PROGRESS');
          return res.json({ success: true, message: 'Handshake verified. Mission DONE.' });
        }
      );
    } else {
      return res.json({ success: false, message: 'Invalid Code' });
    }
  });
});
//get suspended account base id
merchantHub.get('/getSuspended/:business_id', (req, res) => {
  const business_id = req.params.business_id;
  const expired = conn.query(
    `SELECT * FROM suspensions
     WHERE user_id=? `,
    [business_id]
  );
  if (!expired.length > 0) {
    return res.json({ message: 'Not suspended', status: true });
  } else {
    return res.json({ message: 'User suspended', status: false });
  }
});
//reset business password
merchantHub.post('/business-forgot-password', async (req, res) => {
  const { email } = req.body;

  try {
    //  Find the buyer in your existing table

    const user = await runQuery('SELECT * FROM businesses WHERE merchant_email=?', [email]);
    if (!user) return res.status(404).send('Account not found');

    const createTableQuery = `
            CREATE TABLE IF NOT EXISTS PasswordResets (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) NOT NULL,
                otp VARCHAR(6) NOT NULL,
                expiresAt DATETIME NOT NULL,
                createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `;
    await conn.query(createTableQuery);

    const cleanupQuery = 'DELETE FROM PasswordResets WHERE expiresAt < NOW()';
    await conn.query(cleanupQuery);

    //  Generate OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiry = new Date(Date.now() + 15 * 60 * 1000); // 15 mins from now

    // Insert the OTP record
    // We use an "Upsert" style or simply insert a new record
    const insertQuery = `
            INSERT INTO PasswordResets (email, otp, expiresAt) 
            VALUES (?, ?, ?)
        `;
    await conn.query(insertQuery, [email, otp, expiry]);

    // Send Email (Replace with your actual mailer)
    sendEmail(
      email,
      'Password Reset',
      `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden;">
      <div style="background-color: #673AB7; padding: 20px; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 24px; letter-spacing: 2px;">AFLAOSI</h1>
      </div>
      <div style="padding: 30px; color: #333; line-height: 1.6;">
        <h2 style="color: #673AB7; margin-top: 0;">Password Reset Request</h2>
        <p>Hello,</p>
        <p>We received a request to reset your password on the Aflaosi Business. Use the verification code below to proceed:</p>
        
        <div style="background-color: #f4f0fa; border: 2px dashed #673AB7; border-radius: 8px; padding: 20px; text-align: center; margin: 25px 0;">
          <span style="font-size: 32px; font-weight: bold; color: #673AB7; letter-spacing: 8px;">${otp}</span>
        </div>

        <p style="font-size: 14px; color: #666;">This code is valid for <b>15 minutes</b>. If you did not request this, please ignore this email or contact our support if you have concerns.</p>
        
        <hr style="border: 0; border-top: 1px solid #eee; margin: 25px 0;">
        
        <p style="font-size: 12px; color: #999; text-align: center;">
          <b>Why Aflaosi?</b><br>
          Direct Merchant Chat | Secure Inspections | Buyer Leverage<br>
          <a href="https://business.aflaosi.com" style="color: #673AB7; text-decoration: none;">www.aflaosi.com</a>
        </p>
      </div>
    </div>
  `
    );

    res.json({ message: 'Code sent successfully' });
  } catch (error) {
    console.error('DB Error:', error);
    res.json({ message: 'Server Error' });
  }
});

//payment watcher
merchantHub.post('/watchPay', async (req, res) => {
  const { buyer_id } = req.body;

  // 1. Guard check for missing parameters
  if (!buyer_id) {
    return res.status(400).json({ message: 'Missing buyer_id parameter' });
  }

  try {
    // 2. Fetch ALL pending deadlines that haven't expired yet
    const deadlines = await runQuery(
      'SELECT * FROM payment_deadlines WHERE buyer_id = ? AND status = ? AND deadline > NOW()',
      [buyer_id, 'pending']
    );

    // 3. FIX HANGING BUG: If empty, safely return an empty list right away
    if (!deadlines.length) {
      return res.json({ message: 'Retrieved', data: [] });
    }

    const compiledAuctionsList = [];

    // 4. Loop through every single pending item found
    for (const payment of deadlines) {
      let itemName = 'Auction Item';

      // Try fetching from reverse_auction first
      const reverseAuctionMatch = await runQuery(
        'SELECT item_name FROM reverse_auction WHERE auction_code = ? LIMIT 1',
        [payment.auction_code]
      );

      if (reverseAuctionMatch.length > 0) {
        itemName = reverseAuctionMatch[0].item_name;
      } else {
        // Fallback to standard forward auction table
        const forwardAuctionMatch = await runQuery(
          'SELECT item_name FROM auction WHERE auction_code = ? LIMIT 1',
          [payment.auction_code]
        );

        // FIX CRASH BUG: Safely extract item name only if record exists
        if (forwardAuctionMatch.length > 0) {
          itemName = forwardAuctionMatch[0].item_name;
        }
      }

      // Append clean, typed data to the list payload
      compiledAuctionsList.push({
        deadline: payment.deadline,
        item_name: itemName,
        amount: payment.amount,
        auction_code: payment.auction_code,
      });
    }

    // 5. FIX SINGLE-RECORD BUG: Send the complete array down to the Flutter view
    return res.json({ message: 'Retrieved', data: compiledAuctionsList });
  } catch (error) {
    console.error('❌ Error fetching buyer payment alerts:', error);
    return res.status(500).json({ message: 'Internal transaction database error' });
  }
});

//reset-password business
merchantHub.post('/business-reset-password', async (req, res) => {
  const { email, otp, newPassword } = req.body;

  const user = await runQuery('SELECT * FROM PasswordResets WHERE email=? AND otp=?', [email, otp]);
  // Check if user exists and if the code is still valid (not expired)
  if (!user || new Date() > user.otp_expiry) {
    return res.json({ message: 'Invalid or expired code.' });
  }
  // Hash new
  bcrypt.hash(newPassword, 10).then((hashedPassword) => {
    // Update password and CLEAR the OTP fields so they can't be used again

    const insertQuery = `UPDATE businesses SET merchant_password = ? WHERE merchant_email = ?`;
    conn.query(insertQuery, [hashedPassword, email]);
  });

  res.json({ message: 'Password updated successfully! You can now log in.' });
});

//rest agent password
merchantHub.post('/agent-forgot-password', async (req, res) => {
  const { email } = req.body;

  try {
    //  Find the buyer in your existing table

    const user = await runQuery('SELECT * FROM agents WHERE agentEmail=?', [email]);
    if (!user) return res.status(404).send('Account not found');

    const createTableQuery = `
            CREATE TABLE IF NOT EXISTS PasswordResets (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) NOT NULL,
                otp VARCHAR(6) NOT NULL,
                expiresAt DATETIME NOT NULL,
                createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `;
    await conn.query(createTableQuery);

    const cleanupQuery = 'DELETE FROM PasswordResets WHERE expiresAt < NOW()';
    await conn.query(cleanupQuery);

    //  Generate OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiry = new Date(Date.now() + 15 * 60 * 1000); // 15 mins from now

    // Insert the OTP record
    // We use an "Upsert" style or simply insert a new record
    const insertQuery = `
            INSERT INTO PasswordResets (email, otp, expiresAt) 
            VALUES (?, ?, ?)
        `;
    await conn.query(insertQuery, [email, otp, expiry]);

    // Send Email (Replace with your actual mailer)
    sendEmail(
      email,
      'Password Reset',
      `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden;">
      <div style="background-color: #673AB7; padding: 20px; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 24px; letter-spacing: 2px;">AFLAOSI</h1>
      </div>
      <div style="padding: 30px; color: #333; line-height: 1.6;">
        <h2 style="color: #673AB7; margin-top: 0;">Password Reset Request</h2>
        <p>Hello,</p>
        <p>We received a request to reset your password on the Aflaosi Partner. Use the verification code below to proceed:</p>
        
        <div style="background-color: #f4f0fa; border: 2px dashed #673AB7; border-radius: 8px; padding: 20px; text-align: center; margin: 25px 0;">
          <span style="font-size: 32px; font-weight: bold; color: #673AB7; letter-spacing: 8px;">${otp}</span>
        </div>

        <p style="font-size: 14px; color: #666;">This code is valid for <b>15 minutes</b>. If you did not request this, please ignore this email or contact our support if you have concerns.</p>
        
        <hr style="border: 0; border-top: 1px solid #eee; margin: 25px 0;">
        
        <p style="font-size: 12px; color: #999; text-align: center;">
          <b>Why Aflaosi?</b><br>
          Direct Merchant Chat | Secure Inspections | Buyer Leverage<br>
          <a href="https://partners.aflaosi.com" style="color: #673AB7; text-decoration: none;">www.aflaosi.com</a>
        </p>
      </div>
    </div>
  `
    );

    res.json({ message: 'Code sent successfully' });
  } catch (error) {
    console.error('DB Error:', error);
    res.json({ message: 'Server Error' });
  }
});

//reset-password
merchantHub.post('/agent-reset-password', async (req, res) => {
  const { email, otp, newPassword } = req.body;

  const user = await runQuery('SELECT * FROM PasswordResets WHERE email=? AND otp=?', [email, otp]);
  // Check if user exists and if the code is still valid (not expired)
  if (!user || new Date() > user.otp_expiry) {
    return res.json({ message: 'Invalid or expired code.' });
  }
  // Hash new password
  bcrypt.hash(newPassword, 10).then((hashedPassword) => {
    // Update password and CLEAR the OTP fields so they can't be used again

    const insertQuery = `UPDATE agents SET agentPassword = ? WHERE agentEmail = ?`;
    conn.query(insertQuery, [hashedPassword, email]);
  });

  res.json({ message: 'Password updated successfully! You can now log in.' });
});

//forgot password
merchantHub.post('/forgot-password', async (req, res) => {
  const { email } = req.body;

  try {
    //  Find the buyer in your existing table
    const user = await conn.query('SELECT * FROM buyer WHERE user_email=?', [email]);

    if (!user[0]) return res.status(404).send('Account not found');

    const createTableQuery = `
            CREATE TABLE IF NOT EXISTS PasswordResets (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) NOT NULL,
                otp VARCHAR(6) NOT NULL,
                expiresAt DATETIME NOT NULL,
                createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `;
    await conn.query(createTableQuery);

    const cleanupQuery = 'DELETE FROM PasswordResets WHERE expiresAt < NOW()';
    await conn.query(cleanupQuery);

    //  Generate OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiry = new Date(Date.now() + 15 * 60 * 1000); // 15 mins from now

    // Insert the OTP record
    // We use an "Upsert" style or simply insert a new record
    const insertQuery = `
            INSERT INTO PasswordResets (email, otp, expiresAt) 
            VALUES (?, ?, ?)
        `;
    await conn.query(insertQuery, [email, otp, expiry]);

    // Send Email (Replace with your actual mailer)
    sendEmail(
      email,
      'Password Reset',
      `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden;">
      <div style="background-color: #673AB7; padding: 20px; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 24px; letter-spacing: 2px;">AFLAOSI</h1>
      </div>
      <div style="padding: 30px; color: #333; line-height: 1.6;">
        <h2 style="color: #673AB7; margin-top: 0;">Password Reset Request</h2>
        <p>Hello,</p>
        <p>We received a request to reset your password on the Aflaosi marketplace. Use the verification code below to proceed:</p>
        
        <div style="background-color: #f4f0fa; border: 2px dashed #673AB7; border-radius: 8px; padding: 20px; text-align: center; margin: 25px 0;">
          <span style="font-size: 32px; font-weight: bold; color: #673AB7; letter-spacing: 8px;">${otp}</span>
        </div>

        <p style="font-size: 14px; color: #666;">This code is valid for <b>15 minutes</b>. If you did not request this, please ignore this email or contact our support if you have concerns.</p>
        
        <hr style="border: 0; border-top: 1px solid #eee; margin: 25px 0;">
        
        <p style="font-size: 12px; color: #999; text-align: center;">
          <b>Why Aflaosi?</b><br>
          Direct Merchant Chat | Secure Inspections | Buyer Leverage<br>
          <a href="https://aflaosi.com" style="color: #673AB7; text-decoration: none;">www.aflaosi.com</a>
        </p>
      </div>
    </div>
  `
    );

    res.json({ message: 'Code sent successfully' });
  } catch (error) {
    console.error('DB Error:', error);
    res.json({ message: 'Server Error' });
  }
});

//reset-password
merchantHub.post('/reset-password', async (req, res) => {
  const { email, otp, newPassword } = req.body;
  const user = await conn.query('SELECT * FROM PasswordResets WHERE email=? AND otp=?', [
    email,
    otp,
  ]);
  // Check if user exists and if the code is still valid (not expired)
  if (!user[0] || new Date() > user[0].otp_expiry) {
    return res.json({ message: 'Invalid or expired code.' });
  }
  // Hash new password
  bcrypt.hash(newPassword, 10).then((hashedPassword) => {
    // Update password and CLEAR the OTP fields so they can't be used again

    const insertQuery = `UPDATE buyer SET user_password = ? WHERE user_email = ?`;
    conn.query(insertQuery, [hashedPassword, email]);
  });

  res.json({ message: 'Password updated successfully! You can now log in.' });
});
function slugify(text) {
  if (!text) return 'item';
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-') // Replace spaces with -
    .replace(/[^\w-]+/g, '') // Remove all non-word chars (cleaned up character class)
    .replace(/--+/g, '-'); // Replace multiple - with single -
}
//creating sitemap
merchantHub.get('/aflaosi-links.xml', async (req, res) => {
  try {
    // 1. Static Sitelink Candidates (Higher Priorities)
    const links = [
      { url: '/', changefreq: 'daily', priority: 1.0 },
      { url: '/blog', changefreq: 'daily', priority: 0.9 }, // Added main blog feed
      { url: '/AboutUsPage', changefreq: 'monthly', priority: 0.8 },
      { url: '/FAQPage', changefreq: 'monthly', priority: 0.8 },
      { url: '/RegisterScreen', changefreq: 'weekly', priority: 0.7 },
      { url: '/loginScreen', changefreq: 'weekly', priority: 0.7 },
      { url: '/legal', changefreq: 'monthly', priority: 0.6 },
      { url: '/ReturnAndRefundPolicyPage', changefreq: 'monthly', priority: 0.6 },
      { url: '/ForgotPasswordPage', changefreq: 'monthly', priority: 0.3 },
      { url: '/contact', changefreq: 'monthly', priority: 0.35 },
    ];

    // 2. Query definitions for products
    const queries = [
      `SELECT * FROM food_model`,
      `SELECT * FROM land_model`,
      `SELECT * FROM phone_and_tablet_model`,
      `SELECT * FROM product_model`,
      `SELECT * FROM room_model`,
      `SELECT * FROM vehicle_model`,
    ];

    const productTables = [
      { index: 3, key: 'check' },
      { index: 0, key: 'food' },
      { index: 5, key: 'vehicle' },
      { index: 2, key: 'phone' },
      { index: 1, key: 'land' },
      { index: 4, key: 'room' },
    ];

    for (const item of productTables) {
      const products = await runQuery(queries[item.index]);
      products.forEach((product) => {
        if (product.product_code) {
          //name of item
          const itemName =
            product.productName ||
            `${product.brand} ${product.model}` ||
            `${product.roomType} ${product.room_location}` ||
            `${product.land_size} ${product.land_location}` ||
            'item';
          //slugify the name
          const slugifiedName = slugify(itemName);
          links.push({
            url: `/product/${slugifiedName}/${product.product_code}?product_key=${item.key}`,
            changefreq: 'daily',
            priority: 0.5,
            lastmod: product.updatedAt ? new Date(product.updatedAt).toISOString() : undefined,
          });
        }
      });
    }

    // 3. Fetch business hubs
    const querynud = `SELECT * FROM businesses`;
    const businesses = await runQuery(querynud);
    businesses.forEach((biz) => {
      if (biz.merchant_uid) {
        const itemName = biz.business_name || 'item';
        //slugify the name
        const slugifiedName = slugify(itemName);
        links.push({
          url: `/store/${slugifiedName}/${biz.merchant_uid}`,
          changefreq: 'weekly',
          priority: 0.6,
        });
      }
    });

    // 4. Fetch Published Blogs for Dynamic Indexing
    const blogQuery = `SELECT * FROM blog WHERE is_published = 1`;
    const blogs = await runQuery(blogQuery);
    blogs.forEach((blog) => {
      if (blog.id) {
        links.push({
          url: `/blog/${blog.id}`,
          changefreq: 'weekly',
          priority: 0.7, // High priority so Google indexes articles quickly
          lastmod: blog.updated_at
            ? new Date(blog.updated_at).toISOString()
            : blog.date
              ? new Date(blog.date).toISOString()
              : undefined,
        });
      }
    });

    // 5. Generate XML Stream
    const stream = new SitemapStream({ hostname: 'https://aflaosi.com' });
    res.header('Content-Type', 'application/xml');

    const xml = await streamToPromise(Readable.from(links).pipe(stream)).then((data) =>
      data.toString()
    );

    res.send(xml);
  } catch (e) {
    console.error('Sitemap generation error:', e);
    res.status(500).end();
  }
});

//get ads by product code
merchantHub.post('/getAdsProductCode', (req, res) => {
  const { product_code } = req.body;
  if (!product_code) {
    return res.json({ error: 'Missing product_code' });
  }
  const sql = 'SELECT * FROM ads WHERE product_code=?';
  conn.query(sql, [product_code], (err, order_row) => {
    if (err) {
      return res.json({ message: err });
    }
    return res.json({
      message: 'Retrieved',
      data: order_row,
    });
  });
});

//get product by store
merchantHub.get('/businessSearch/:merchantUid', async (req, res) => {
  const search_not_clean = req.params.merchantUid;
  const clean_searchTxT = search_not_clean?.split(':')[1];

  const limit = parseInt(req.query.limit) || 10;
  const offset = parseInt(req.query.offset) || 0;

  if (!clean_searchTxT) {
    return res.json({ error: 'Missing merchant uid' });
  }

  try {
    const queries = [
      `SELECT * FROM food_model WHERE  merchant_uid = ? ORDER BY time DESC LIMIT ? OFFSET ?`,
      `SELECT * FROM land_model WHERE merchant_uid = ? ORDER BY time DESC  LIMIT ? OFFSET ?`,
      `SELECT * FROM phone_and_tablet_model WHERE merchant_uid = ? ORDER BY time DESC  LIMIT ? OFFSET ?`,
      `SELECT * FROM product_model WHERE merchant_uid = ? ORDER BY time DESC  LIMIT ? OFFSET ?`,
      `SELECT * FROM room_model WHERE merchant_uid = ? ORDER BY time DESC LIMIT ? OFFSET ?`,
      `SELECT * FROM vehicle_model WHERE merchant_uid = ? ORDER BY time DESC LIMIT ? OFFSET ?`,
    ];

    const results = {};

    results.food = (await conn.query(queries[0], [clean_searchTxT, limit, offset]))[0];
    results.land = (await conn.query(queries[1], [clean_searchTxT, limit, offset]))[0];
    results.phone = (await conn.query(queries[2], [clean_searchTxT, limit, offset]))[0];
    results.product = (await conn.query(queries[3], [clean_searchTxT, limit, offset]))[0];
    results.room = (await conn.query(queries[4], [clean_searchTxT, limit, offset]))[0];
    results.vehicle = (await conn.query(queries[5], [clean_searchTxT, limit, offset]))[0];

    return res.json({
      data: results,
      pagination: { limit, offset },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Database query failed' });
  }
});

//business search
merchantHub.get('/businessSearch/:searchTxT', async (req, res) => {
  const search_not_clean = req.params.searchTxT;
  const clean_searchTxT = search_not_clean?.split(':')[1];
  const merchantUid = req.query.merchantUid;
  const limit = parseInt(req.query.limit) || 20;
  const offset = parseInt(req.query.offset) || 0;

  if (!clean_searchTxT) {
    return res.json({ error: 'Missing search term' });
  }

  try {
    const likeTerm = `%${clean_searchTxT}%`;

    const queries = [
      `SELECT * FROM food_model WHERE productName LIKE ? AND merchant_uid = ? LIMIT ? OFFSET ?`,
      `SELECT * FROM land_model WHERE (land_size LIKE ? OR land_location LIKE ?) AND merchant_uid = ? LIMIT ? OFFSET ?`,
      `SELECT * FROM phone_and_tablet_model WHERE (brand LIKE ? OR model LIKE ?) AND merchant_uid = ? LIMIT ? OFFSET ?`,
      `SELECT * FROM product_model WHERE (productName LIKE ? OR brand LIKE ?) AND merchant_uid = ? LIMIT ? OFFSET ?`,
      `SELECT * FROM room_model WHERE (roomType LIKE ? OR roomLocation LIKE ?) AND merchant_uid = ? LIMIT ? OFFSET ?`,
      `SELECT * FROM vehicle_model WHERE (brand LIKE ? OR model LIKE ?) AND merchant_uid = ? LIMIT ? OFFSET ?`,
    ];

    const results = {};

    results.food = (await conn.query(queries[0], [likeTerm, merchantUid, limit, offset]))[0];
    results.land = (
      await conn.query(queries[1], [likeTerm, likeTerm, merchantUid, limit, offset])
    )[0];
    results.phone = (
      await conn.query(queries[2], [likeTerm, likeTerm, merchantUid, limit, offset])
    )[0];
    results.product = (
      await conn.query(queries[3], [likeTerm, likeTerm, merchantUid, limit, offset])
    )[0];
    results.room = (
      await conn.query(queries[4], [likeTerm, likeTerm, merchantUid, limit, offset])
    )[0];
    results.vehicle = (
      await conn.query(queries[5], [likeTerm, likeTerm, merchantUid, limit, offset])
    )[0];

    return res.json({
      data: results,
      pagination: { limit, offset },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Database query failed' });
  }
});

//find shared product
merchantHub.get('/shared/:product_code', async (req, res) => {
  const product_code = req.params.product_code;
  const clean_product_code = product_code?.split(':')[1];
  if (!clean_product_code) {
    return res.status(400).json({ error: 'Missing product code' });
  }

  try {
    const queries = [
      runQuery(`SELECT * FROM food_model WHERE product_code=?`, [clean_product_code]),
      runQuery(`SELECT * FROM land_model WHERE product_code=?`, [clean_product_code]),
      runQuery(`SELECT * FROM phone_and_tablet_model WHERE product_code=?`, [clean_product_code]),
      runQuery(`SELECT * FROM product_model WHERE product_code=?`, [clean_product_code]),
      runQuery(`SELECT * FROM room_model WHERE product_code=?`, [clean_product_code]),
      runQuery(`SELECT * FROM vehicle_model WHERE product_code=?`, [clean_product_code]),
    ];

    let results = await Promise.all(queries);
    const found = results.find((data) => data && data.length > 0);
    if (!found) {
      return res.json({
        message: 'Not found',
        data: [],
      });
    }

    return res.json({
      message: 'Data retrieved',
      data: found,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Database query failed' });
  }
});

//buyer search
merchantHub.get('/serach/:searchTxT', async (req, res) => {
  const search_not_clean = req.params.searchTxT;
  const clean_searchTxT = search_not_clean?.split(':')[1];
  const limit = parseInt(req.query.limit) || 20; // default 20
  const offset = parseInt(req.query.offset) || 0; // default 0
  if (!clean_searchTxT) {
    return res.status(400).json({ error: 'Missing search term' });
  }

  try {
    const queries = [
      `SELECT * FROM food_model WHERE productName LIKE ? LIMIT ? OFFSET ?`,
      `SELECT * FROM land_model WHERE (land_size LIKE ? OR land_location LIKE ?)  LIMIT ? OFFSET ?`,
      `SELECT * FROM phone_and_tablet_model WHERE (brand LIKE ? OR model LIKE ?)  LIMIT ? OFFSET ?`,
      `SELECT * FROM product_model WHERE (productName LIKE ? OR brand LIKE ?) LIMIT ? OFFSET ?`,
      `SELECT * FROM room_model WHERE (roomType LIKE ? OR roomLocation LIKE ?) LIMIT ? OFFSET ?`,
      `SELECT * FROM vehicle_model WHERE (brand LIKE ? OR model LIKE ?)  LIMIT ? OFFSET ?`,
    ];

    const likeTerm = `%${clean_searchTxT}%`;
    const results = {};

    results.food = await runQuery(queries[0], [likeTerm, limit, offset]);
    results.land = await runQuery(queries[1], [likeTerm, likeTerm, limit, offset]);
    results.phone = await runQuery(queries[2], [likeTerm, likeTerm, limit, offset]);
    results.product = await runQuery(queries[3], [likeTerm, likeTerm, limit, offset]);
    results.room = await runQuery(queries[4], [likeTerm, likeTerm, limit, offset]);
    results.vehicle = await runQuery(queries[5], [likeTerm, likeTerm, limit, offset]);
    console.log(results);
    return res.json({
      message: 'Data retrieved',
      data: results,
      pagination: { limit, offset },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Database query failed' });
  }
});

//get total stock and value
merchantHub.get('/getStock/:business_id', async (req, res) => {
  const merchant_uid2 = req.params.business_id;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  const merchant_uid = merchant_uid2?.split(':')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  const query = `
  SELECT 
    SUM(total_items) AS grand_total_items,
    SUM(total_value) AS grand_total_value
FROM (
    SELECT COUNT(*) AS total_items,
           IFNULL(SUM(product_price * IFNULL(productQuantity,1)),0) AS total_value
    FROM product_model
    WHERE merchant_uid = ?

    UNION ALL

    SELECT COUNT(*) AS total_items,
           IFNULL(SUM(product_price),0) AS total_value
    FROM food_model
    WHERE merchant_uid = ?

    UNION ALL

    SELECT COUNT(*) AS total_items,
           IFNULL(SUM(landPrice),0) AS total_value
    FROM land_model
    WHERE merchant_uid = ?

    UNION ALL

    SELECT COUNT(*) AS total_items,
           IFNULL(SUM(product_price * IFNULL(productQuantity,1)),0) AS total_value
    FROM phone_and_tablet_model
    WHERE merchant_uid = ?

    UNION ALL

    SELECT COUNT(*) AS total_items,
           IFNULL(SUM(product_price),0) AS total_value
    FROM room_model
    WHERE merchant_uid = ?

    UNION ALL

    SELECT COUNT(*) AS total_items,
           IFNULL(SUM(product_price * IFNULL(productQuantity,1)),0) AS total_value
    FROM vehicle_model
    WHERE merchant_uid = ?
) AS combined;


  `;

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Execute the MySQL query
    try {
      conn.query(
        query,
        [merchant_uid, merchant_uid, merchant_uid, merchant_uid, merchant_uid, merchant_uid],
        (err, rows) => {
          if (err) {
            console.error(err);
            return res.status(500).json({ error: 'Database error' });
          }

          return res.json({
            message: 'Retrieved',
            data: {
              grand_total_items: rows[0]?.grand_total_items || 0,
              grand_total_value: rows[0]?.grand_total_value || 0,
            },
          });
        }
      );
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: 'Database error' });
    }
  });
});
//get authorization token
merchantHub.get('/getBusinessToken/:business_id', (req, res) => {
  const business_id = req.params.business_id;
  const payload = { userId: business_id };
  try {
    const tokenw = jwt.sign(payload, process.env.SERVER_KEY, {
      expiresIn: '60y', // Adjusted expiration time
    });
    return res.json({ tokenw });
  } catch (error) {
    return res.json({ error: error });
  }
});

// --- Upload Route (image/voice) ---
merchantHub.post('/upload/image', upload.single('image'), (req, res) => {
  const { sender, receiver, messagew, name, imagew, type, who } = req.body;
  const fileUrl = req.file ? `/uploads/chat/${req.file.filename}` : null;
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');

  conn.query(
    'INSERT INTO chats( sender,receiver,messagew,name,image,timestamp,type,who,fileUrl) VALUES (?, ?, ?, ?, ?, ?,?,?,?)',
    [sender, receiver, messagew, name, imagew, dateTime, type, who, fileUrl],
    (err, result) => {
      if (err) return res.status(500).json({ error: err });

      const message = {
        id: result.insertId,
        sender,
        receiver,
        type,
        messagew,
        file_url: fileUrl,
        created_at: dateTime,
      };

      // Send realtime via WebSocket
      // if (clients[receiver]) { clients[receiver].send(JSON.stringify(message));}

      return res.json(message);
    }
  );
});
merchantHub.post('/upload/voice', upload.single('voice'), (req, res) => {
  const fileUrl = req.file ? `/uploads/chat/${req.file.filename}` : null;
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const { sender, receiver, messagew, name, imagew, type, who } = req.body;

  conn.query(
    'INSERT INTO chats( sender,receiver,messagew,name,image,timestamp,type,who,fileUrl) VALUES (?, ?, ?, ?, ?, ?,?,?,?)',
    [sender, receiver, messagew, name, imagew, dateTime, type, who, fileUrl],
    (err, result) => {
      if (err) return res.status(500).json({ error: err });

      const message = {
        id: result.insertId,
        sender,
        receiver,
        type,
        messagew,
        file_url: fileUrl,
        timestamp: dateTime,
      };

      // Send realtime via WebSocket
      //if (clients[receiver]) { clients[receiver].send(JSON.stringify(message)); }

      return res.json(message);
    }
  );
});

//looking for business endpoint

//get business
merchantHub.get('/getBusinessY/:business_name', (req, res) => {
  // Extracting the authorization header and token
  //const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  // const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  //getting store is
  const business_name = req.params.business_name;
  const business_nameAnnex = business_name?.split(':')[1];

  const sql = 'SELECT * FROM businesses WHERE business_name LIKE ? LIMIT ? OFFSET ?';
  const likeValue = `%${business_nameAnnex}%`;

  conn.query(sql, [likeValue, limit, offset], (err, order_row) => {
    if (err) {
      return res.json({ message: err });
    }

    // Optionally, get total count for pagination info
    conn.query(
      'SELECT COUNT(*) as total FROM businesses WHERE business_name LIKE ?',
      [likeValue],
      (countErr, countResult) => {
        if (countErr) {
          return res.json({ message: countErr });
        }
        const total = countResult[0]?.total || 0;
        return res.json({
          data: order_row,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        });
      }
    );
  });
});

//update business balance
merchantHub.post('/businessUpdate', (req, res) => {
  const { balance, assets, merchant_uid } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Execute the MySQL query
    conn.query(
      'UPDATE businesses SET balance=' + balance + ', assets=' + assets + ' WHERE merchant_uid=?',
      [merchant_uid],
      (err, result) => {
        if (err) {
          return res.json({ message: err });
        }
        if (result) return res.json({ message: 'Update successful' });
      }
    );
  });
});

//update date and status to awaiting agent
merchantHub.post('/decideBooking', (req, res) => {
  const { id, bookedDate, statusa, comment } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Execute the MySQL query
    conn.query(
      'UPDATE bookings SET missionStatus=?, bookedDate=? , comment=?  WHERE bookId=?',
      [statusa, bookedDate, id, comment],
      (err, result) => {
        if (err) {
          return res.json({ message: err });
        }
        if (result) return res.json({ message: 'Update successful' });
      }
    );
  });
});
//update  booking
merchantHub.post('/bookingUpdate', (req, res) => {
  const { id, agentCode, agent_engaged_name, agent_engaged_phone, status_ } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Execute the MySQL query
    conn.query(
      'UPDATE bookings SET agent_engaged_name=' +
        agent_engaged_name +
        ', agent_engaged_phone=' +
        agent_engaged_phone +
        ', agentCode=' +
        agentCode +
        ',missionStatus=' +
        status_ +
        'WHERE bookId=?',
      [id],
      async (err, result) => {
        if (err) {
          return res.json({ message: err });
        }

        const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>New Inspection Request</title>
      <style>
        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f4f7; color: #333333; margin: 0; padding: 0; }
        .email-container { max-width: 600px; margin: 20px auto; background: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 12px rgba(74, 20, 140, 0.08); }
        .header { background: linear-gradient(135deg, #673ab7, #4a148c); padding: 35px 20px; text-align: center; color: #ffffff; }
        .header h1 { margin: 0; font-size: 24px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; }
        .content { padding: 30px 25px; line-height: 1.6; }
        .welcome-text { font-size: 19px; font-weight: bold; color: #4a148c; margin-bottom: 20px; }
        .step-card { background-color: #f8f5fa; border-left: 4px solid #673ab7; padding: 18px; margin-bottom: 25px; border-radius: 0 8px 8px 0; }
        .step-title { font-weight: 700; color: #4a148c; margin-bottom: 8px; font-size: 15px; }
        .payout-box { background-color: #edf7ed; border-left: 4px solid #2e7d32; padding: 15px; border-radius: 0 8px 8px 0; color: #1e4620; font-weight: 500; margin: 25px 0; }
        .warning-box { background-color: #fdf2f2; border-left: 4px solid #d32f2f; padding: 15px; border-radius: 0 8px 8px 0; color: #9b1c1c; margin: 25px 0; font-size: 14px; }
        .warning-title { font-weight: bold; text-transform: uppercase; margin-bottom: 5px; }
        .footer { background-color: #f4f4f7; padding: 20px; text-align: center; font-size: 12px; color: #777777; border-top: 1px solid #e9e9eb; }
      </style>
    </head>
    <body>
      <div class="email-container">
        <div class="header">
          <h1>New Inspection Confirmed</h1>
        </div>
        <div class="content">
          <div class="welcome-text">Congratulations, ${agent_engaged_name}!</div>
          <p>A buyer has successfully booked your services for an inspection request (Booking ID: <strong>#${id}</strong>) regarding the item from a store you referred.</p>
          <p>Please review your mandatory step-by-step field execution guidelines below:</p>

          <div class="step-card">
            <div class="step-title">📍 Step 1: Meetup & Booking Fee Verification</div>
            <div>Proceed directly to the designated meetup location to connect with the buyer. As soon as you arrive, <strong>you must scan the QR code displayed on the buyer's app</strong> to release your upfront booking fee. </div>
          </div>

          <div class="step-card">
            <div class="step-title">🔍 Step 2: Inspection & Offline Payment Vigilance</div>
            <div>Accompany the buyer to the merchant's physical location to verify the item. <strong>Note:</strong> The payment for this item will be executed completely <strong>offline</strong> between the buyer and seller. Remain highly vigilant throughout this sequence.</div>
          </div>

          <div class="step-card">
            <div class="step-title">📱 Step 3: Secure Your Evidence & Closing Commission</div>
            <div>To prevent losing the rest of your commission, you must ensure that immediately after the purchase:
              <ul>
                <li><strong>The Buyer</strong> opens their app, marks the item as <em>"Bought Offline"</em>, and inserts the exact amount paid as validation evidence.</li>
                <li><strong>The Seller</strong> opens their platform app and completes the mandatory <strong>6% service fee</strong> payment.</li>
              </ul>
            </div>
          </div>

          <div class="payout-box">
            💰 <strong>Your Closing Reward:</strong> Once the seller successfully processes the 6% service fee, you will instantly be paid out <strong>30% of that total service fee</strong> directly into your account wallet.
          </div>

          <div class="warning-box">
            <div class="warning-title">⚠️ Zero Tolerance Policy Enforcement</div>
            <div>If the buyer indicates the item has been bought successfully on the app, but our platform does not receive the matching 6% service fee from the seller, it will be flagged as fraudulent circumventing. In this scenario, <strong>both the seller and you (the agent) will be permanently banned</strong> from all platform operations and blacklisted from ever registering a new account.</div>
          </div>
        </div>
        <div class="footer">
          <p>This is an automated operational transmission. Please do not reply directly to this email.</p>
          <p>&copy; 2026 Aflaosi . All Rights Reserved.</p>
        </div>
      </div>
    </body>
    </html>
  `;
        //notify the agent
        const user = await runQuery('SELECT * FROM agent WHERE agentId =?', [agentCode]);
        if (user.length > 0) {
          const buyer = user[0];
          sendEmail(buyer.user_email, `Booking Confirmed: ${id}`, htmlContent);
        }

        if (result) return res.json({ message: 'Update successful' });
      }
    );
  });
});
/*async function rewardReferrer(referralCode, commissionAmount, merchant_uid, transaction_id) {
  //get agent and its balance
  const [agent] = await runQuery(`SELECT * FROM agents WHERE agentId=?`, [referralCode]);
  await runQuery('UPDATE agents  SET agentWallet=agentWallet + ? WHERE  agentId =?', [
    commissionAmount,
    referralCode,
  ]);
  await runQuery(
    'INSERT INTO agentcommissiontrack(product_code, agentCode, commission, merchant_uid, transaction_id, product_sold, status, date, type)',
    [
      transaction_id,
      referralCode,
      commissionAmount,
      merchant_uid,
      transaction_id,
      'booking',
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
        <h2 style="color: #673AB7; margin-top: 0;">You have receive new commission for helping our buyer inspect item</h2>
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
}*/

merchantHub.post('/bookingStatuUpdate', (req, res) => {
  const { id, status_ } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //const book = conn.bookings.findOne({ where: { bookId: id } });
  //const [subs_a] = conn.query('SELECT * FROM bookings WHERE bookId = ?', [id,]);

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    if (status_ == 'DONE') {
      //rewardReferrer(book.agentCode, 100, id, id);
    }

    // Execute the MySQL query
    conn.query(
      'UPDATE bookings SET missionStatus=' + status_ + 'WHERE bookId=?',
      [id],
      (err, result) => {
        if (err || result.affectedRows === 0) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Update successful' });
      }
    );
  });
});

//agent login
merchantHub.post('/agentLogin', (req, res) => {
  const { agent_email, password } = req.body;
  // Extracting the authorization header and token
  //const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  //const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Validate request body
  if (!agent_email || !password) {
    return res.json({ message: 'Email and password are required!' });
  }

  // Query the database for the business
  // const query = `SELECT * FROM business WHERE store_email = ?`;
  conn.query(`SELECT * FROM agents WHERE agentEmail =?`, [agent_email], (err, business_found) => {
    if (err) throw err;
    console.log(err);

    // Check if the store exists
    if (business_found.length == 0) {
      return res.json({ message: 'Agent not found!' });
    }

    // Ensure the store has a valid password
    if (!business_found[0].agentPassword) {
      return res.json({
        message: 'agent record is corrupted (missing password).',
      });
    }
    bcrypt.compare(password, business_found[0].agentPassword, function (err, result) {
      if (result) {
        console.log('Login successful!');
        return res.json({
          message: 'Login successful!',
          data: business_found[0],
        });
      }
      if (!result) {
        console.log('Incorrect password!');
        return res.json({ message: 'Incorrect password!' });
      }
    });
  });
});

//watch offline service fee pay
merchantHub.post('/offlineFeePay', async (req, res) => {
  const { seller_uid } = req.body;

  // 1. Guard check for missing parameters
  if (!seller_uid) {
    return res.status(400).json({ message: 'Missing merchant id parameter' });
  }

  try {
    // 2. Fetch ALL pending deadlines that haven't expired yet
    const deadlines = await runQuery(
      'SELECT * FROM offline_purchases WHERE seller_uid = ? AND status = ? AND fee_deadline > NOW()',
      [seller_uid, 'UNPAID']
    );

    // 3. FIX HANGING BUG: If empty, safely return an empty list right away
    if (!deadlines.length) {
      return res.json({ message: 'Retrieved', data: [] });
    }

    const compiledAuctionsList = [];

    // 4. Loop through every single pending item found
    for (const payment of deadlines) {
      compiledAuctionsList.push({
        deadline: payment.fee_deadline,
        item_name: `Offline purchase with:${payment.booking_id}`,
        seller_name: payment.seller_name,
        seller_uid: payment.seller_uid,
        agent_name: payment.agent_name,
        agent_uid: payment.agent_uid,
        buyer_name: payment.buyer_name,
        buyer_uid: payment.buyer_uid,
        amount: payment.amount_paid,
        serviceFee: payment.service_fee,
        booking_id: payment.booking_id,
      });
    }

    // 5. FIX SINGLE-RECORD BUG: Send the complete array down to the Flutter view
    return res.json({ message: 'Retrieved', data: compiledAuctionsList });
  } catch (error) {
    console.error('❌ Error fetching buyer payment alerts:', error);
    return res.status(500).json({ message: 'Internal transaction database error' });
  }
});

//log offline purchase
merchantHub.post('/logOfflinePurchase', (req, res) => {
  const {
    booking_id,
    buyer_uid,
    buyer_name,
    seller_uid,
    seller_name,
    agent_uid,
    agent_name,
    amount_paid,
    purchaseId,
    payment_method,
  } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization'];
  const tokenw = authHeader?.split(' ')[1];

  if (!tokenw) {
    return res.status(401).json({ message: 'Token is required' });
  }

  jwt.verify(tokenw, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.status(403).json({ message: 'Invalid Token' });
    }

    // 1. Raw SQL statement to dynamically verify the table structure exists
    const createTableQuery = `
      CREATE TABLE IF NOT EXISTS offline_purchases (
        purchase_id VARCHAR(50) PRIMARY KEY,
        booking_id VARCHAR(50) NOT NULL,
        buyer_uid VARCHAR(50) NOT NULL,
        buyer_name VARCHAR(100) NOT NULL,
        seller_uid VARCHAR(50) NOT NULL,
        seller_name VARCHAR(100) NOT NULL,
        agent_uid VARCHAR(50) NOT NULL,
        agent_name VARCHAR(100) NOT NULL,
        amount_paid DECIMAL(10, 2) NOT NULL,
        service_fee DECIMAL(10, 2) NOT NULL,
        status VARCHAR(20) DEFAULT 'UNPAID',
        payment_method VARCHAR(100) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        fee_deadline TIMESTAMP NOT NULL
      );
    `;

    // 2. Execute the table build execution loop
    conn.query(createTableQuery, (tableErr) => {
      if (tableErr) {
        console.error('Error creating offline_purchases table:', tableErr);
        return res.status(500).json({ message: 'Database initialization error' });
      }

      // 3. Process the transactional metrics mathematically
      const grossAmount = parseFloat(amount_paid);
      if (isNaN(grossAmount) || grossAmount <= 0) {
        return res.status(400).json({ message: 'Invalid transaction amount' });
      }
      const serviceFee = (grossAmount * 0.06).toFixed(2);

      // 4. Calculate the 48-hour enforcement window
      const deadline = new Date();
      deadline.setHours(deadline.getHours() + 48);

      // 5. Query mapping parameters to log data
      const insertQuery = `
        INSERT INTO offline_purchases(purchase_id, booking_id, buyer_uid, buyer_name, seller_uid, seller_name, agent_uid, agent_name, amount_paid, service_fee,payment_method, status, fee_deadline) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,'UNPAID',?)
      `;

      const values = [
        purchaseId,
        booking_id,
        buyer_uid,
        buyer_name,
        seller_uid,
        seller_name,
        agent_uid,
        agent_name,
        grossAmount,
        serviceFee,
        payment_method,
        deadline,
      ];

      conn.query(insertQuery, values, (dbErr, results) => {
        if (dbErr) {
          console.error(`Database Insertion Error:${results}`, dbErr);
          return res.status(500).json({ message: 'Database error logging transaction' });
        }
        const subs_a = conn.query('SELECT * FROM businesses WHERE merchant_uid = ?', [seller_uid]);

        if (subs_a.length > 0) {
          const seller = subs_a[0];
          axiosInstance
            .post(`/note/notify`, {
              token: seller.token,
              type: 'OFFLINE_PAY',
              metadata: {
                peerId: seller.merchant_uid,
                agent_name: agent_name,
                agent_uid: agent_uid,
                serviceFee: serviceFee,
                booking_id: booking_id,
                click_action: 'FLUTTER_NOTIFICATION_CLICK',
              },
            })
            .catch((err) => console.error('Push Engine Offline:', err.message));
        }
        return res.json({
          message: 'Offline purchase logged successfully',
          purchase_id: purchaseId,
          calculated_fee: `GHS ${serviceFee}`,
          deadline: deadline.toISOString(),
        });
      });
    });
  });
});

//get all users and broadcast message
merchantHub.post('/broadcastMessage', async (req, res) => {
  // Extracting request body parameters
  const { title, message, audienceOptions } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization'];
  const tokenw = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!tokenw) {
    return res.status(401).json({ message: 'Token is required' });
  }

  jwt.verify(tokenw, process.env.SERVER_KEY, async (err, result) => {
    if (err || result == null) {
      return res.status(403).json({ message: 'Invalid Token' });
    }
    if (audienceOptions == 'all_users') {
      const buyerToken = await runQuery(`SELECT token FROM buyers`);
      const businessToken = await runQuery(`SELECT token FROM businesses`);
      const agentToken = await runQuery(`SELECT AgentToken FROM agents`);
      try {
        const notification = {
          title,
          message,
        };
        // Send the notification
        messaging.sendToDevice(buyerToken, notification);
        messaging.sendToDevice(businessToken, notification);
        const response = messaging.sendToDevice(agentToken, notification);
        console.log('Notification sent successfully:', response);
        // Return success response
        return res.json({ message: 'Notification sent!' });
      } catch (error) {
        console.error('Error sending notification:', error);

        // Handle other errors
        return res.json({ error: 'Error sending notification' });
      }
    }
    if (audienceOptions == 'agents') {
      const agentToken = await runQuery(`SELECT AgentToken FROM agents`);
      try {
        const notification = {
          title,
          message,
        };
        // Send the notification
        const response = messaging.sendToDevice(agentToken, notification);
        console.log('Notification sent successfully:', response);
        // Return success response
        return res.json({ message: 'Notification sent!' });
      } catch (error) {
        console.error('Error sending notification:', error);

        // Handle other errors
        return res.json({ error: 'Error sending notification' });
      }
    }
    if (audienceOptions == 'businesses') {
      const businessToken = await runQuery(`SELECT token FROM businesses`);
      try {
        const notification = {
          title,
          message,
        };
        // Send the notification
        const response = messaging.sendToDevice(businessToken, notification);
        console.log('Notification sent successfully:', response);
        // Return success response
        return res.json({ message: 'Notification sent!' });
      } catch (error) {
        console.error('Error sending notification:', error);

        // Handle other errors
        return res.json({ error: 'Error sending notification' });
      }
    }
    if (audienceOptions == 'buyer') {
      const buyerToken = await runQuery(`SELECT token FROM buyers`);
      try {
        const notification = {
          title,
          message,
        };
        // Send the notification
        const response = messaging.sendToDevice(buyerToken, notification);
        console.log('Notification sent successfully:', response);
        // Return success response
        return res.json({ message: 'Notification sent!' });
      } catch (error) {
        console.error('Error sending notification:', error);

        // Handle other errors
        return res.json({ error: 'Error sending notification' });
      }
    }
  });
});

//get bookings
merchantHub.post('/getBookingByUser', (req, res) => {
  // Extracting request body parameters
  const { user_id, currentProductPage, productsPerPage } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization'];
  const tokenw = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!tokenw) {
    return res.status(401).json({ message: 'Token is required' });
  }

  jwt.verify(tokenw, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.status(403).json({ message: 'Invalid Token' });
    }

    // 1. Sanitize and parse pagination inputs with sensible defaults
    const page = parseInt(currentProductPage) || 1;
    const limit = parseInt(productsPerPage) || 10;
    const offset = (page - 1) * limit;

    // 2. Query 1: Get total count for the frontend to manage scroll state
    const countQuery = 'SELECT COUNT(*) AS total FROM bookings WHERE user_id = ?';

    conn.query(countQuery, [user_id], (countErr, countResults) => {
      if (countErr) {
        return res.status(500).json({ message: 'Database error counting data' });
      }

      const totalItems = countResults[0].total;

      // If the user doesn't have any bookings, stop early instead of running a redundant second query
      if (totalItems === 0) {
        return res.json({
          message: 'Agent Retrieved',
          data: [],
          totalItems: 0,
          currentPage: page,
          totalPages: 0,
        });
      }

      // 3. Query 2: Fetch the specific slice of paginated data
      // Tip: Ordered by newest booking date first so it shows up right in Flutter
      const dataQuery =
        'SELECT * FROM bookings WHERE user_id = ? ORDER BY bookedDate DESC LIMIT ? OFFSET ?';

      conn.query(dataQuery, [user_id, limit, offset], (dataErr, bookings) => {
        if (dataErr) {
          return res.status(500).json({ message: 'Database error retrieving data' });
        }

        // 4. Return both the data and metadata back to GetX/Flutter
        return res.json({
          message: 'Agent Retrieved',
          data: bookings,
          totalItems: totalItems,
          currentPage: page,
          totalPages: Math.ceil(totalItems / limit),
        });
      });
    });
  });
});

//get all bookings
merchantHub.get('/getAllBookingA', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!tokenw) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(tokenw, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Invalid Token' });
    }

    // Get paginated bookings
    const sql =
      'SELECT * FROM bookings WHERE agentCode = ? AND missionStatus = ? OR missionStatus = ? LIMIT ? OFFSET ?';
    conn.query(sql, ['', 'approved', 'rescheduled', limit, offset], (err, results) => {
      if (err) {
        return res.json({ message: 'Database error' });
      }
      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM bookings WHERE agentCode = ?  AND missionStatus = ? OR missionStatus = ?',
        ['', 'approved', 'rescheduled'],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: 'Database error' });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            message: 'Booking Retrieved',
            data: results,
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});
merchantHub.get('/verify-account', async (req, res) => {
  const { accountNumber, bankCode } = req.query;
  try {
    // Paystack Resolve API
    // For Momo, 'bankCode' would be 'MTN', 'VOD' (Telecel), or 'ATL' (AirtelTigo)
    const response = await axios.get(
      `https://api.paystack.co/bank/resolve?account_number=${accountNumber}&bank_code=${bankCode}`,
      {
        headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
      }
    );

    // Returns { status: true, data: { account_name: "..." } }
    res.json(response.data);
  } catch (error) {
    const message = error.response?.data?.message || 'Could not verify account';
    res.json({ status: false, message });
  }
});
//get all bookings
merchantHub.get('/getAllBooking', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!tokenw) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(tokenw, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Invalid Token' });
    }

    // Get paginated bookings
    const sql = 'SELECT * FROM bookings WHERE agentCode = ? LIMIT ? OFFSET ?';
    conn.query(sql, ['', limit, offset], (err, results) => {
      if (err) {
        return res.json({ message: 'Database error' });
      }

      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM bookings WHERE agentCode = ?',
        [''],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: 'Database error' });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            message: 'Booking Retrieved',
            data: results,
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});
//GET APPROVED INSPECTIOIN
merchantHub.post('/getBookingByMerchantUid_TWO', (req, res) => {
  // Extracting request body parameters
  const { merchant_uid } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!tokenw) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(tokenw, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Invalid Token' });
    }

    // Get paginated bookings for agent
    const sql =
      'SELECT * FROM bookings WHERE merchant_uid = ? AND missionStatus = ? LIMIT ? OFFSET ?';
    conn.query(sql, [merchant_uid, 'awaiting_agent_assignment', limit, offset], (err, results) => {
      if (err) {
        return res.status(500).json({ message: 'Database error' });
      }

      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM bookings WHERE merchant_uid = ?  AND missionStatus = ?',
        [merchant_uid, 'awaiting_agent_assignment'],
        (countErr, countResult) => {
          if (countErr) {
            return res.status(500).json({ message: 'Database error' });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            message: 'Booking Retrieved',
            data: results,
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});
//get booking by merchant uid
merchantHub.post('/getBookingByMerchantUid', (req, res) => {
  // Extracting request body parameters
  const { merchant_uid } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!tokenw) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(tokenw, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Invalid Token' });
    }

    // Get paginated bookings for agent
    const sql = 'SELECT * FROM bookings WHERE merchant_uid = ? AND agentCode = ? LIMIT ? OFFSET ?';
    conn.query(sql, [merchant_uid, '', limit, offset], (err, results) => {
      if (err) {
        return res.status(500).json({ message: 'Database error' });
      }

      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM bookings WHERE merchant_uid = ? AND agentCode = ? ',
        [merchant_uid, ''],
        (countErr, countResult) => {
          if (countErr) {
            return res.status(500).json({ message: 'Database error' });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            message: 'Booking Retrieved',
            data: results,
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

merchantHub.post('/getBookingByAgent', (req, res) => {
  // Extracting request body parameters
  const { agentCode } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!tokenw) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(tokenw, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Invalid Token' });
    }

    // Get paginated bookings for agent
    const sql = 'SELECT * FROM bookings WHERE agentCode = ? AND missionStatus = ? LIMIT ? OFFSET ?';
    conn.query(sql, [agentCode, 'ENGAGED', limit, offset], (err, results) => {
      if (err) {
        return res.status(500).json({ message: 'Database error' });
      }

      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM bookings WHERE agentCode = ? AND missionStatus = ?',
        [agentCode, 'ENGAGED'],
        (countErr, countResult) => {
          if (countErr) {
            return res.status(500).json({ message: 'Database error' });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            message: 'Agent Retrieved',
            data: results,
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

//get Agents
merchantHub.post('/getAgent', (req, res) => {
  // Extracting request body parameters
  const { agentCode } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!tokenw) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(tokenw, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Invalid Token' });
    }

    // Check if business name already exists
    conn.query('SELECT * FROM agents WHERE agentId = ?', [agentCode], (err, resultsx) => {
      if (err || resultsx.length === 0) {
        return res.status(500).json({ message: 'Database error' });
      }

      return res.json({ message: 'Agent Retrieved', data: resultsx[0] });
    });
  });
});

merchantHub.get('/paystack/check-status/:merchant_uid', async (req, res) => {
  const { merchant_uid } = req.params;

  try {
    // Query using your exact column name: meerchant_uid
    const rows = await runQuery(
      'SELECT id FROM business_payment_methods WHERE meerchant_uid = ? LIMIT 1',
      [merchant_uid]
    );

    // If a row is returned, they have configured a payment channel
    const hasSetup = rows.length > 0;

    return res.status(200).json({
      success: true,
      hasPaymentMethod: hasSetup,
    });
  } catch (error) {
    console.error('Payment status check failure:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Internal server error verifying profile configurations.',
    });
  }
});

merchantHub.post('/save-business-payment-method', async (req, res) => {
  const { meerchant_uid, type, provider, accountNumber, accountName } = req.body;

  if (!meerchant_uid || !type || !accountNumber) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  // 1. Table Creation SQL (Deep Purple Standard: Reliable & Clean)
  const createTableQuery = `
    CREATE TABLE IF NOT EXISTS business_payment_methods (
      id INT AUTO_INCREMENT PRIMARY KEY,
      meerchant_uid VARCHAR(50) UNIQUE, 
      type ENUM('momo', 'bank') NOT NULL,
      provider VARCHAR(50), -- MTN, Telecel, AT, or Bank Name
      accountNumber VARCHAR(50) NOT NULL,
      accountName VARCHAR(100),
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `;

  // 2. The "Upsert" Query (Update if exists, else Insert)
  const upsertQuery = `
    INSERT INTO business_payment_methods (meerchant_uid, type, provider, accountNumber, accountName)
    VALUES (?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE 
      type = VALUES(type),
      provider = VALUES(provider),
      accountNumber = VALUES(accountNumber),
      accountName = VALUES(accountName)
  `;

  try {
    // Check/Create Table
    await runQuery(createTableQuery);

    // Save Data
    await runQuery(upsertQuery, [meerchant_uid, type, provider, accountNumber, accountName]);

    res.status(200).json({
      success: true,
      message: `Payment method for ${meerchant_uid} has been secured successfully.`,
    });
  } catch (error) {
    console.error('Payment Setup Error:', error);
    res.status(500).json({ error: 'Failed to save payment details' });
  }
});

merchantHub.post('/save-agent-payment-method', async (req, res) => {
  const { agentCode, type, provider, accountNumber, accountName } = req.body;

  if (!agentCode || !type || !accountNumber) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  // 1. Table Creation SQL (Deep Purple Standard: Reliable & Clean)
  const createTableQuery = `
    CREATE TABLE IF NOT EXISTS agent_payment_methods (
      id INT AUTO_INCREMENT PRIMARY KEY,
      agentId VARCHAR(50) UNIQUE, 
      type ENUM('momo', 'bank') NOT NULL,
      provider VARCHAR(50), -- MTN, Telecel, AT, or Bank Name
      accountNumber VARCHAR(50) NOT NULL,
      accountName VARCHAR(100),
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `;

  // 2. The "Upsert" Query (Update if exists, else Insert)
  const upsertQuery = `
    INSERT INTO agent_payment_methods (agentId, type, provider, accountNumber, accountName)
    VALUES (?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE 
      type = VALUES(type),
      provider = VALUES(provider),
      accountNumber = VALUES(accountNumber),
      accountName = VALUES(accountName)
  `;

  try {
    // Check/Create Table
    await runQuery(createTableQuery);

    // Save Data
    await runQuery(upsertQuery, [agentCode, type, provider, accountNumber, accountName]);

    res.status(200).json({
      success: true,
      message: `Payment method for ${agentCode} has been secured successfully.`,
    });
  } catch (error) {
    console.error('Payment Setup Error:', error);
    res.status(500).json({ error: 'Failed to save payment details' });
  }
});
//Add agents
merchantHub.post('/addAgent', (req, res) => {
  // Extracting request body parameters
  const {
    fName,
    agentId,
    agentCountry,
    agentCity,
    agentPhoneNumber,
    agentPicture,
    agentWallet,
    agentAuthorization,
    AgentToken,
    agentEmail,
    agentPassword,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  const saltRounds = 10;
  // If token is missing, return an error
  if (!tokenw) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(tokenw, process.env.SERVER_KEY, (err, result) => {
    // Check if business name already exists
    if (err || result == null) {
      return res.json({ message: 'Token is required' });
    }
    const agentPicture1 = agentPicture ? Buffer.from(agentPicture, 'base64') : null;

    // 1️⃣ Capture IP
    const agentIP = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    conn.query(
      'SELECT * FROM agents WHERE agentPhoneNumber = ? AND agentId = ? AND agentIP = ? AND agentEmail = ?',
      [agentPhoneNumber, agentId, agentIP, agentEmail],
      (err, results) => {
        if (err) {
          console.error('Error checking Agent name:', err);
          return res.status(500).json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.status(400).json({
            message: 'Agent name and phone already exists. Login to continue',
          });
        }

        //Hash the password before storing it
        bcrypt
          .hash(agentPassword, saltRounds)
          .then((hashedPassword) => {
            //const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
            // Insert into database if business name is unique
            conn.query(
              'INSERT INTO agents(fName,agentId,agentCountry,agentCity,agentPhoneNumber, agentIP, agentPicture,agentWallet,agentAuthorization,AgentToken,agentEmail,agentPassword) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?,?, ?)',
              [
                fName,
                agentId,
                agentCountry,
                agentCity,
                agentPhoneNumber,
                agentIP,
                agentPicture1,
                agentWallet,
                agentAuthorization,
                AgentToken,
                agentEmail,
                hashedPassword,
              ],
              (insertErr, result) => {
                if (insertErr) {
                  console.error('Error inserting data:', insertErr);
                  return res.json({
                    message: 'Database error while inserting',
                  });
                }

                sendEmail(
                  agentEmail,
                  'Partnership Onboarding: Getting Started with Aflaosi 📈 Partner',
                  `<div style="background-color: #0c0c0e; padding: 50px 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased;">
    <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #121216; border-radius: 12px; overflow: hidden; border: 1px solid #22222a; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6);">
      <tbody>
        
        <!-- HEADER / BRANDING -->
        <tr>
          <td style="background: linear-gradient(135deg, #1A0D4A 0%, #0F082E 100%); padding: 48px 40px; text-align: left; border-bottom: 2px solid #00E676;">
            <p style="margin: 0 0 8px 0; color: #00E676; font-size: 11px; font-weight: 800; letter-spacing: 1.5px; text-transform: uppercase;">Aflaosi Partner Network</p>
            <h1 style="margin: 0; color: #ffffff; font-size: 26px; font-weight: 700; letter-spacing: -0.5px; line-height: 1.25;">Welcome, ${fName}</h1>
            <p style="margin: 8px 0 0 0; color: #a1a1aa; font-size: 14px; font-weight: 400; line-height: 1.5;">Your credentials are active, and your corporate onboarding is complete.</p>
          </td>
        </tr>

        <!-- MAIN BODY -->
        <tr>
          <td style="padding: 40px; color: #e4e4e7; font-size: 15px; line-height: 1.6;">
            <p style="margin: 0 0 24px 0; color: #a1a1aa;">
              As an accredited Aflaosi Partner, you hold a pivotal position in our localized visual verification and transactional network. Your unique role bridges the gap between digital listings and high-value physical asset closings. 
            </p>

            <p style="margin: 0 0 32px 0; color: #a1a1aa;">
              Below is your operational brief, outlining our primary revenue channels and the specific protocols required to secure your commissions.
            </p>

            <!-- SECTION 1: MERCHANT REFERRALS -->
            <table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom: 32px; background-color: #181820; border-radius: 8px; border: 1px solid #27273a;">
              <tbody>
                <tr>
                  <td style="padding: 24px;">
                    <strong style="color: #ffffff; font-size: 15px; display: block; margin-bottom: 6px; letter-spacing: 0.5px;">
                      CHANNEL 1: Merchant Onboarding & Passive Revenue
                    </strong>
                    <p style="margin: 0 0 20px 0; color: #a1a1aa; font-size: 13.5px; line-height: 1.5;">
                      Introduce local merchants to the Aflaosi Business ecosystem. You will earn recurring passive commissions on all online direct checkouts executed by merchants linked to your profile.
                    </p>
                    
                    <!-- Execution Methods -->
                    <table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom: 20px;">
                      <tbody>
                        <!-- Method A: Direct Referral Link -->
                        <tr>
                          <td style="vertical-align: top; width: 24px; padding-top: 2px;">
                            <span style="display: inline-block; background-color: #00E676; color: #0c0c0e; font-size: 10px; font-weight: 900; width: 18px; height: 18px; line-height: 18px; text-align: center; border-radius: 50%;">A</span>
                          </td>
                          <td style="padding-left: 10px; font-size: 13.5px; color: #e4e4e7;">
                            <strong>Your Personalized Referral Link (Recommended):</strong>
                            <p style="margin: 4px 0 8px 0; color: #a1a1aa; font-size: 13px; line-height: 1.4;">
                              Share this link directly with businesses. When they register using this URL, your partner profile is automatically attached with no manual entry required:
                            </p>
                            <p style="margin: 8px 0 12px 0;">
                              <a href="https://business.aflaosi.com/businessRefer?agentCode=${agentId}" target="_blank" style="display: inline-block; color: #00E676; font-family: monospace; font-size: 12.5px; font-weight: bold; background-color: rgba(0, 230, 118, 0.08); padding: 8px 12px; border-radius: 6px; border: 1px dashed rgba(0, 230, 118, 0.3); text-decoration: none; word-break: break-all;">
                                https://business.aflaosi.com/businessRefer?agentCode=${agentId}
                              </a>
                            </p>
                          </td>
                        </tr>
                        
                        <!-- Method B: Manual Code Input -->
                        <tr>
                          <td style="vertical-align: top; width: 24px; padding-top: 2px;">
                            <span style="display: inline-block; background-color: #2a2a35; color: #e4e4e7; font-size: 10px; font-weight: 700; width: 18px; height: 18px; line-height: 18px; text-align: center; border-radius: 50%;">B</span>
                          </td>
                          <td style="padding-left: 10px; font-size: 13.5px; color: #e4e4e7;">
                            <strong>Manual Registration:</strong>
                            <p style="margin: 4px 0 0 0; color: #a1a1aa; font-size: 13px; line-height: 1.4;">
                              If a merchant registers directly via the standard sign-up flow on the <a href="https://business.aflaosi.com" target="_blank" style="color: #ffffff; text-decoration: underline;">Aflaosi Business Portal</a> or App, instruct them to manually enter your code in the referral field:
                            </p>
                            <p style="margin: 8px 0 0 0; font-family: monospace; font-size: 14px; font-weight: bold; color: #ffffff;">
                              Referral Code: <span style="color: #00E676; background-color: #22222a; padding: 3px 8px; border-radius: 4px; border: 1px solid #333344;">${agentId}</span>
                            </p>
                          </td>
                        </tr>
                      </tbody>
                    </table>

                    <!-- Compensation Callout -->
                    <table border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: rgba(0, 230, 118, 0.04); border-left: 3px solid #00E676; border-radius: 0 6px 6px 0;">
                      <tbody>
                        <tr>
                          <td style="padding: 14px 16px; font-size: 13px; line-height: 1.5; color: #00e676;">
                            <strong>Compensation Standard:</strong> Once onboarded, you permanently receive <strong>20% of the platform's 6% service fee</strong> on all standard direct sales processed online.
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- SECTION 2: HIGH-VALUE INSPECTIONS -->
            <table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom: 32px; background-color: #181820; border-radius: 8px; border: 1px solid #27273a;">
              <tbody>
                <tr>
                  <td style="padding: 24px;">
                    <strong style="color: #ffffff; font-size: 15px; display: block; margin-bottom: 6px; letter-spacing: 0.5px;">
                      CHANNEL 2: High-Value Physical Inspections
                    </strong>
                    <p style="margin: 0 0 20px 0; color: #a1a1aa; font-size: 13.5px; line-height: 1.5;">
                      High-value items (Rooms, Vehicles, and Land) require on-site physical inspection before closing. As the local area partner, you are assigned to visually verify these listings.
                    </p>

                    <!-- Rate Sheet Table -->
                    <table border="0" cellpadding="8" cellspacing="0" width="100%" style="background-color: #121216; border: 1px solid #22222a; border-radius: 6px; font-size: 13px; color: #e4e4e7; margin-bottom: 12px;">
                      <thead>
                        <tr style="border-bottom: 1px solid #22222a;">
                          <th align="left" style="color: #a1a1aa; font-weight: 600; padding: 10px;">Asset Category</th>
                          <th align="right" style="color: #a1a1aa; font-weight: 600; padding: 10px;">Inspection Fee</th>
                          <th align="right" style="color: #00E676; font-weight: 600; padding: 10px;">Your Share (45%)</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr style="border-bottom: 1px solid #22222a;">
                          <td style="padding: 10px;">Room Rentals</td>
                          <td align="right" style="padding: 10px;">GHS 150.00</td>
                          <td align="right" style="color: #00E676; font-weight: bold; padding: 10px;">GHS 67.50</td>
                        </tr>
                        <tr style="border-bottom: 1px solid #22222a;">
                          <td style="padding: 10px;">Vehicles</td>
                          <td align="right" style="padding: 10px;">GHS 350.00</td>
                          <td align="right" style="color: #00E676; font-weight: bold; padding: 10px;">GHS 157.50</td>
                        </tr>
                        <tr>
                          <td style="padding: 10px;">Land Acquisition</td>
                          <td align="right" style="padding: 10px;">GHS 550.00</td>
                          <td align="right" style="color: #00E676; font-weight: bold; padding: 10px;">GHS 247.50</td>
                        </tr>
                      </tbody>
                    </table>
                    <p style="margin: 0; font-size: 12px; color: #71717a; font-style: italic;">
                      Note: Inspection allocations are automated based on your designated regional coverage. Payouts are credited instantly upon inspection completion.
                    </p>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- SECTION 3: OFFLINE TRANSACTION STACK -->
            <table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom: 40px; background-color: #181820; border-radius: 8px; border: 1px solid #27273a;">
              <tbody>
                <tr>
                  <td style="padding: 24px;">
                    <strong style="color: #ffffff; font-size: 15px; display: block; margin-bottom: 6px; letter-spacing: 0.5px;">
                      CHANNEL 3: Offline Transaction Protocol (Stacked Revenue)
                    </strong>
                    <p style="margin: 0 0 20px 0; color: #a1a1aa; font-size: 13.5px; line-height: 1.5;">
                      When a high-value asset (Room, Vehicle, Land) is closed offline following your physical inspection, you must coordinate with both parties to secure the transaction:
                    </p>

                    <!-- Protocol list -->
                    <table border="0" cellpadding="0" cellspacing="0" width="100%" style="margin-bottom: 20px;">
                      <tbody>
                        <tr>
                          <td style="vertical-align: top; width: 14px; font-size: 13px; color: #00E676; font-weight: bold;">•</td>
                          <td style="padding-left: 8px; font-size: 13px; color: #e4e4e7; line-height: 1.4;">
                            <strong>Buyer Step:</strong> Instruct the buyer to open the Aflaosi Buyer App and flag the listing as "Bought Offline."
                          </td>
                        </tr>
                        <tr><td style="height: 10px;"></td></tr>
                        <tr>
                          <td style="vertical-align: top; width: 14px; font-size: 13px; color: #00E676; font-weight: bold;">•</td>
                          <td style="padding-left: 8px; font-size: 13px; color: #e4e4e7; line-height: 1.4;">
                            <strong>Seller Step:</strong> Instruct the seller to settle the standard 6% platform service fee via their Aflaosi Business App.
                          </td>
                        </tr>
                      </tbody>
                    </table>

                    <!-- Multiplier Benefit callout -->
                    <table border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: rgba(0, 230, 118, 0.04); border-left: 3px solid #00E676; border-radius: 0 6px 6px 0;">
                      <tbody>
                        <tr>
                          <td style="padding: 14px 16px; font-size: 13px; line-height: 1.5; color: #00e676;">
                            <strong>The Stack Benefit:</strong> Once the 6% seller fee is paid, you receive a <strong>30% share of that service fee</strong>, directly stacked on top of the initial 45% inspection payout you already completed.
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- PORTAL LINK CALL TO ACTION -->
            <table align="center" border="0" cellpadding="0" cellspacing="0" style="margin: 10px auto;">
              <tbody>
                <tr>
                  <td align="center" bgcolor="#311B92" style="border-radius: 6px;">
                    <a href="https://partners.aflaosi.com" target="_blank" style="display: inline-block; background-color: #311B92; color: #ffffff; padding: 14px 32px; font-size: 14px; font-weight: 600; text-decoration: none; border-radius: 6px; border: 1px solid #4a2cb3; letter-spacing: 0.5px;">
                      Access Partner Dashboard
                    </a>
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>

        <!-- FOOTER -->
        <tr>
          <td style="padding: 32px 40px; background-color: #0c0c0e; border-top: 1px solid #22222a; text-align: center; color: #71717a; font-size: 11.5px; line-height: 1.6;">
            <p style="margin: 0 0 6px 0; font-weight: 600; color: #a1a1aa;">&copy; 2026 Aflaosi Ecosystem. All rights reserved.</p>
            <p style="margin: 0; color: #52525b;">This is a system-generated operational transmission intended exclusively for registered Aflaosi Partners.</p>
          </td>
        </tr>
      </tbody>
    </table>
  </div>`
                );
                return res.json({
                  message: 'Account created successfully',
                  data: result,
                });
              }
            );
          })
          .catch((hashError) => {
            console.error('Error hashing password:', hashError);
            return res.json({ message: 'Error processing request' });
          });
      }
    );
  });
});

//referral table for business registered
async function registerBusinessWithAgent(agentCode, merchantUid, businessName) {
  // Validate inputs
  if (!agentCode || !agentCode.trim() || !merchantUid || !merchantUid.trim()) {
    return { success: false, message: 'Missing agent_code or merchant_uid parameter.' };
  }

  try {
    const cleanAgentCode = agentCode.trim();
    const cleanMerchantUid = merchantUid.trim();

    // 1. Auto-Initialization Step: Ensure table structure exists natively
    await runQuery(`
      CREATE TABLE IF NOT EXISTS agent_business_registrations (
          id INT AUTO_INCREMENT PRIMARY KEY,
          agent_code VARCHAR(50) NOT NULL,
          merchant_uid VARCHAR(100) NOT NULL UNIQUE,
          expiring_date DATETIME NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX(agent_code),
          INDEX(merchant_uid)
      );
    `);

    // 2. Check if this merchant has already been registered under an agent
    const checkDuplicate = await runQuery(
      'SELECT id FROM agent_business_registrations WHERE merchant_uid = ?',
      [cleanMerchantUid]
    );

    if (checkDuplicate.length > 0) {
      return null;
    }

    // 3. Calculate the expiration date (Current Date + 3 Months)
    const expiringDate = new Date();
    expiringDate.setMonth(expiringDate.getMonth() + 4);

    // Format JavaScript Date object to standard MySQL DATETIME format (YYYY-MM-DD HH:MM:SS)
    const formattedExpiryDate = expiringDate.toISOString().slice(0, 19).replace('T', ' ');

    // 4. Insert the record into the tracking table
    await runQuery(
      `INSERT INTO agent_business_registrations (agent_code, merchant_uid, expiring_date) 
       VALUES (?, ?, ?)`,
      [cleanAgentCode, cleanMerchantUid, formattedExpiryDate]
    );

    const subs_a = await runQuery('SELECT * FROM agents WHERE agentId = ?', [agentCode]);
    if (subs_a.length > 0) {
      sendAgentReferralSuccessEmail(
        subs_a[0].fName,
        subs_a[0].agentEmail,
        businessName,
        formattedExpiryDate
      );
    }

    console.log(
      `✨ Registration Logged: Merchant [${cleanMerchantUid}] linked to Agent [${cleanAgentCode}]. Expires: ${formattedExpiryDate}`
    );
  } catch (error) {
    console.error('ERROR: Failed to run agent business registration routine:', error.message);
  }
}
function sendAgentReferralSuccessEmail(agetnt_name, agentEmail, businessName, expiryDate) {
  const cleanAgentName = agetnt_name || 'Valued Partner';
  const cleanBusinessName = businessName || 'A new merchant';
  const subjectLine = `🎉 Referral Confirmed: 3 Months Credit Awarded for ${cleanBusinessName}`;

  // Format the expiry date to look clean and readable (e.g., "September 15, 2026")
  let formattedDate = expiryDate;
  try {
    if (expiryDate) {
      formattedDate = new Date(expiryDate).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
    }
  } catch (e) {
    console.error(`Date formatting fallback used ${e}`);
  }

  sendEmail(
    agentEmail,
    subjectLine,
    `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 580px; margin: 30px auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 12px rgba(103, 58, 183, 0.05);">
      
      <!-- Festive Brand Header (Aflaosi Deep Purple) -->
      <div style="background-color: #673AB7; padding: 35px 24px; text-align: center;">
        <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 700; letter-spacing: 3px; text-transform: uppercase;">Aflaosi Partners</h1>
        <p style="color: #e9d8fd; margin: 5px 0 0 0; font-size: 14px; letter-spacing: 1px; font-weight: 500;">Successful Referral Verification</p>
      </div>
      
      <!-- Main Content Area -->
      <div style="padding: 40px 35px; color: #2d3748; line-height: 1.6;">
        <h2 style="color: #673AB7; margin-top: 0; font-size: 20px; font-weight: 600;">Excellent work, ${cleanAgentName}!</h2>
        
        <p style="font-size: 15px; color: #4a5568;">Your partner network has expanded. We are pleased to confirm that <strong>${cleanBusinessName}</strong> has successfully completed onboarding onto Aflaosi Business using your unique referral footprint.</p>
        
        <p style="font-size: 15px; color: #4a5568;">As a direct result of this successful registration, your partner profile has been credited with our premium account incentives.</p>
        
        <!-- Core Reward Summary Box -->
        <div style="background-color: #f8fafc; border-left: 4px solid #673AB7; padding: 20px; margin: 25px 0; border-radius: 0 8px 8px 0;">
          <h4 style="margin: 0 0 10px 0; font-size: 13px; color: #673AB7; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">🎁 Credited Account Incentives:</h4>
          <p style="margin: 0 0 8px 0; font-size: 14px; color: #4a5568;">
            <strong>• Account Status Update:</strong> <span style="color: #673AB7; font-weight: bold;">+2 Months Active Credit</span> applied safely to your profile.
          </p>
          ${
            formattedDate
              ? `
          <p style="margin: 0 0 8px 0; font-size: 14px; color: #4a5568;">
            <strong>• Extended Expiration Deadline:</strong> ${formattedDate}
          </p>`
              : ''
          }
          <p style="margin: 0; font-size: 14px; color: #4a5568;">
            <strong>• Residual Commission Structure:</strong> You are locked in to receive a recurring <strong>20% share of the platform's 6% escrow fee</strong> on every successful transaction completed by this merchant.
          </p>
        </div>

        <!-- NEW: Revenue Maximization Strategic Directive Section -->
        <div style="background-color: #f3e8ff; border: 1px dashed #673AB7; padding: 22px; margin: 30px 0; border-radius: 12px;">
          <h4 style="margin: 0 0 8px 0; font-size: 14px; color: #673AB7; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">📈 Strategic Tip: Maximize Your Revenue Pipeline</h4>
          <p style="margin: 0; font-size: 14px; color: #5b21b6; line-height: 1.5;">
            Your earning potential does not stop at merchant onboarding. To fully optimize your passive income, <strong>actively share the product listings published by your registered businesses</strong> on your social media channels and digital networks. 
          </p>
          <p style="margin: 10px 0 0 0; font-size: 13px; color: #6b21a8; line-height: 1.5;">
            By driving targeted traffic directly to their inventory, you accelerate successful escrow sales—meaning faster volume processing and larger monthly residual commissions directly deposited into your wallet.
          </p>
        </div>

        <!-- Dashboard Action Button -->
        <div style="text-align: center; margin: 35px 0;">
          <a href="https://partners.aflaosi.com" style="background-color: #673AB7; color: #ffffff; padding: 14px 32px; font-weight: 600; font-size: 15px; text-decoration: none; border-radius: 8px; display: inline-block; box-shadow: 0 4px 12px rgba(103, 58, 183, 0.25); transition: background-color 0.2s;">
            View Partner Dashboard
          </a>
        </div>
        
        <hr style="border: 0; border-top: 1px solid #edf2f7; margin: 30px 0;">
        
        <!-- Corporate Ecosystem Footer -->
        <p style="font-size: 12px; color: #718096; text-align: center; line-height: 1.8; margin: 0;">
          Thank you for driving growth and integrity within the Aflaosi Ecosystem.<br>
          For real-time payout structures or promotional assets, access your partner portal.<br>
          <a href="https://partners.aflaosi.com" style="color: #673AB7; text-decoration: none; font-weight: 500;">partners.aflaosi.com</a>
        </p>
      </div>
    </div>
  `
  );
}
//get business image

merchantHub.get('/getBusinessImage/:code', async (req, res) => {
  try {
    const { code } = req.params;

    // 1. Ensure column names match your actual database schema for each table!
    const globalSearchQuery = `
      SELECT business_photo AS image FROM businesses WHERE merchant_uid = ? LIMIT 1
    `;

    // 2. Repeat the code 6 times to match the 6 '?' placeholders
    const results = await runQuery(globalSearchQuery, Array(6).fill(code));

    if (results && results.length > 0) {
      const item = results[0];
      // Use 'image' because of the SQL alias
      const rawImage = item.image;

      if (!rawImage) {
        return res.status(404).send('No image data found for this code');
      }

      let imageBuffer;

      // Handle Buffer vs Base64 String
      if (Buffer.isBuffer(rawImage)) {
        imageBuffer = rawImage;
      } else if (typeof rawImage === 'string') {
        const cleanBase64 = rawImage.replace(/^data:image\/\w+;base64,/, '');
        imageBuffer = Buffer.from(cleanBase64, 'base64');
      }

      if (!imageBuffer || imageBuffer.length === 0) {
        return res.status(400).send('Invalid image data');
      }

      // 3. Process with Sharp
      const compressed = await sharp(imageBuffer)
        .resize(1200, 630, {
          fit: 'contain',
          background: { r: 103, g: 58, b: 183, alpha: 1 }, // Your signature Deep Purple
        })
        .jpeg({ quality: 80 })
        .toBuffer();

      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Content-Length': compressed.length,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET',
      });

      return res.send(compressed);
    }

    res.status(404).send('Product not found');
  } catch (error) {
    console.error('Image Route Error:', error.message);
    res.status(500).send('Error processing image');
  }
});

merchantHub.get('/bookingCount', (req, res) => {
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, async (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // If using mysql2/promise pool:
    const [bookings] = await runQuery('SELECT COUNT(*) AS total FROM bookings');

    return res.json({
      message: 'Retrieved',
      bookings: bookings[0].total,
    });
  });
});

//count businesses bookings
merchantHub.get('/dashboard-stats', (req, res) => {
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, async (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // If using mysql2/promise pool:
    const [businessRows] = await runQuery('SELECT COUNT(*) AS total FROM businesses');
    const [agentRows] = await runQuery('SELECT COUNT(*) AS total FROM agents');
    const [buyerRows] = await runQuery('SELECT COUNT(*) AS total FROM buyers');

    return res.json({
      message: 'Retrieved',
      businesses: businessRows[0].total,
      agents: agentRows[0].total,
      buyers: buyerRows[0].total,
    });
  });
});

//adding business registration endpoint
merchantHub.post('/addBusiness', (req, res) => {
  // Extracting request body parameters
  const {
    business_owner_name,
    business_phone_number,
    business_name,
    business_country,
    business_city,
    merchant_email,
    merchant_password,
    business_owner_photo,
    business_photo,
    balance,
    assets,
    merchant_uid,
    review,
    authorization,
    paymentOption,
    token,
    date,
    registered,
    businessCate,
    planId,
    reference,
    referralCode,
    status,
    endDate,
    paymentAuthorizationUrl,
    longitude,
    latitude,
  } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  const saltRounds = 10;
  // If token is missing, return an error
  if (!tokenw) {
    return res.json({ message: 'Token is required $' });
  }

  jwt.verify(tokenw, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: `Token is required ${date} ${paymentOption} ${status}` });
    }
    const ownerPhotoBuffer = business_owner_photo
      ? Buffer.from(business_owner_photo, 'base64')
      : null;
    const businessPhotoBuffer = business_photo ? Buffer.from(business_photo, 'base64') : null;

    // Check if business name already exists
    conn.query(
      'SELECT * FROM businesses WHERE business_name = ?',
      [business_name],
      (err, results) => {
        if (err) {
          console.error(`Error checking business name: ${endDate}`, err);
          return res.status(500).json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.status(400).json({
            message: 'Business name already exists. Please choose a different name.',
          });
        }

        // Hash the password before storing it
        bcrypt
          .hash(merchant_password, saltRounds)
          .then((hashedPassword) => {
            const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
            // Insert into database if business name is unique
            conn.query(
              'INSERT INTO businesses(business_owner_name,business_phone_number, business_name,business_country, business_city,merchant_email,merchant_password,business_owner_photo,business_photo,balance, assets,merchant_uid, review,authorization,paymentOption,token,date,registered,businessCate,planId,reference,referralCode,status,endDate,paymentAuthorizationUrl,longitude,latitude) VALUES (?,?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,?, ?, ?, ?, ?, ?,?,?,?)',
              [
                business_owner_name,
                business_phone_number,
                business_name,
                business_country,
                business_city,
                merchant_email,
                hashedPassword,
                ownerPhotoBuffer,
                businessPhotoBuffer,
                balance,
                assets,
                merchant_uid,
                review,
                authorization,
                'card',
                token,
                dateTime,
                registered,
                businessCate,
                planId,
                reference,
                referralCode,
                'active',
                new Date(Date.now() + 50 * 365.25 * 24 * 60 * 60 * 1000),
                paymentAuthorizationUrl,
                longitude,
                latitude,
              ],
              (insertErr, result) => {
                if (insertErr) {
                  console.error('Error inserting data:', insertErr);
                  return res.json({
                    message: 'Database error while inserting',
                  });
                }

                const rawName = (business_name || 'shop').trim().toLowerCase().replace(/\s+/g, '-');

                // URL encode in case there are special characters
                const formattedName = encodeURIComponent(rawName);
                const storeId = merchant_uid;

                sendEmail(
                  merchant_email,
                  'Welcome to Aflaosi Business! 🚀 Your Storefront is Active',
                  `<div style='font-family: sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #eee; border-radius: 8px; overflow: hidden;'>
    <div style='background: #1A237E; color: white; padding: 40px; text-align: center;'>
      <h1 style='margin: 0; font-size: 28px;'>Scale Your Business 📈</h1> 
      <p style='margin: 10px 0 0 0; font-size: 16px; opacity: 0.9;'>Welcome to your modern digital storefront.</p>
    </div>
    
    <div style='padding: 30px; color: #333; line-height: 1.6;'>
      <h2 style='color: #1A237E; margin-top: 0;'>Welcome, ${business_name}!</h2>
      <p>Your business profile is officially live. Your products will now be showcased directly to active buyers across Ghana on the main Aflaosi marketplace (<a href='https://aflaosi.com' style='color: #1A237E;'>aflaosi.com</a>).</p>
      
      <div style='margin: 25px 0;'>
        <div style='margin-bottom: 12px;'>⚡ <strong>0 GHS Upfront Cost:</strong> It is completely free to list unlimited products. No monthly subscription bills.</div>
        <div style='margin-bottom: 12px;'>🔒 <strong>6% Pay-As-You-Earn:</strong> We only charge a flat 6% secure escrow fee when you make a successful sale. If you don't sell, you don't pay.</div>
        <div style='margin-bottom: 12px;'>📱 <strong>Instant Disbursals:</strong> The exact second delivery is verified, your funds are unlocked for instant withdrawal to your MoMo wallet or Bank account.</div>
      </div>

      <div style='background: #f8f9fa; padding: 20px; border-left: 4px solid #1A237E; border-radius: 4px; margin-top: 25px;'>
        <p style='margin: 0 0 10px 0;'><strong>3 Steps to Complete Your Setup:</strong></p>
        <ol style='margin: 0; padding-left: 20px;'>
          <li style='margin-bottom: 8px;'><strong>Setup Payouts:</strong> Go to your profile settings and add your MoMo/Bank details. *Ensure your account name matches your legal registration letter-for-letter.*</li>
          <li style='margin-bottom: 8px;'><strong>Upload Products:</strong> Add your stock items or high-value listings (Cars, Land, Rooms) with clear photos and descriptions.</li>
          <li style='margin-bottom: 0;'><strong>Launch:</strong> Let our secure network handle payment trust while you focus on fulfillment!</li>
        </ol>
      </div>

      <a href='https://aflaosi.com/storesHomePage/${formattedName}/${storeId}' style='display: block; background: #1A237E; color: white; padding: 15px; text-align: center; text-decoration: none; border-radius: 6px; font-weight: bold; margin-top: 30px; letter-spacing: 0.5px;'>OPEN YOUR STOREFRONT</a>
      <br/>
      <a href='https://business.aflaosi.com' style='display: block; background: #1A237E; color: white; padding: 15px; text-align: center; text-decoration: none; border-radius: 6px; font-weight: bold; margin-top: 30px; letter-spacing: 0.5px;'>OPEN YOUR PORTAL</a>

      <p style='font-size: 12px; color: #777; margin-top: 30px; text-align: center; border-top: 1px solid #eee; padding-top: 20px;'>
        Need help setting up? Reply to this email or chat with us on WhatsApp at +2330546343566.<br>
        Powered by CodeVista LTD, Ghana.
      </p>
    </div>
  </div>`
                );
                if (referralCode.trim() !== '') {
                  registerBusinessWithAgent(referralCode, merchant_uid, business_name);
                }
                return res.json({
                  message: 'Business added successfully',
                  data: result,
                });
              }
            );
          })
          .catch((hashError) => {
            console.error('Error hashing password:', hashError);
            return res.json({ message: 'Error processing request' });
          });
      }
    );
  });
});

//get partnership
merchantHub.post('/getPartners', (req, res) => {
  const { agentCode, product_code } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }

    // Get paginated partners
    const sql = 'SELECT * FROM partnership WHERE agentCode = ?  AND  product_code = ?';
    conn.query(sql, [agentCode, product_code], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({
        message: 'Retrieved',
        data: order_row,
      });
    });
  });
});
merchantHub.post('/getMyPartners', (req, res) => {
  const { agentCode } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }

    // Get paginated partners
    const sql = 'SELECT * FROM partnership WHERE agentCode = ? ';
    conn.query(sql, [agentCode], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({
        message: 'Retrieved',
        data: order_row,
      });
    });
  });
});
//add businessTransaction
merchantHub.post('/addTransaction', (req, res) => {
  const {
    merchant_uid,
    merchantName,
    merchantEmail,
    accountNumber,
    country,
    phone,
    amount,
    transaction_type,
    recipient_Id,
    status,
  } = req.body;
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
  jwt.verify(token, process.env.SERVER_KEY, (err2, result) => {
    if (err2) {
      return res.json({ message: 'inValid Token' });
    }
    conn.query(
      'INSERT INTO businesstransaction(merchant_uid,merchantName,merchantEmail,accountNumber,country,phone,amount,transaction_type,recipient_Id,date,status) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [
        merchant_uid,
        merchantName,
        merchantEmail,
        accountNumber,
        country,
        phone,
        amount,
        transaction_type,
        recipient_Id,
        dateTime,
        status,
      ],
      (err, results) => {
        if (err || results == null) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Transaction Added', data: result });
      }
    );
  });
});
merchantHub.post('/ContractAgreement', (req, res) => {
  const {
    agent_email,
    name,
    packageTitle,
    commissionPerUnit,
    totalPool,
    totalQuantity,
    referralLink,
  } = req.body;
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err2, result) => {
    if (err2 || result == null) {
      return res.json({ message: 'inValid Token' });
    }
    const deepPurple = '#673AB7';
    const htmlContent = `
    <div style="font-family: 'Segoe UI', sans-serif; max-width: 550px; margin: auto; border: 1px solid #eee; border-radius: 20px; overflow: hidden;">
      
      <div style="background-color: ${deepPurple}; padding: 35px 20px; text-align: center; color: white;">
        <h2 style="margin: 0; letter-spacing: 1px;">EXCLUSIVE SELLING DEAL</h2>
        <p style="font-size: 16px; margin-top: 10px; opacity: 0.9;">${packageTitle}</p>
      </div>

      <div style="padding: 30px; color: #333; line-height: 1.6;">
        <p>Hello <strong>${name}</strong>,</p>
        <p>You have been activated for this high-value selling offer. Please note that this is a <strong>limited-stock deal</strong>.</p>

        <div style="background: #f4f0fa; border: 1px solid ${deepPurple}; padding: 20px; border-radius: 12px; margin: 20px 0;">
          <table style="width: 100%; text-align: left; border-collapse: collapse;">
            <tr>
              <td style="padding: 5px 0; font-size: 14px; color: #666;">Commission / Unit:</td>
              <td style="padding: 5px 0; font-weight: bold; color: ${deepPurple}; text-align: right;">${commissionPerUnit}</td>
            </tr>
            <tr>
              <td style="padding: 5px 0; font-size: 14px; color: #666;">Total Units Available:</td>
              <td style="padding: 5px 0; font-weight: bold; text-align: right;">${totalQuantity}</td>
            </tr>
            <tr style="border-top: 1px solid #ddd;">
              <td style="padding: 10px 0 0 0; font-weight: bold;">Total Commission Pool:</td>
              <td style="padding: 10px 0 0 0; font-weight: bold; font-size: 18px; color: #2e7d32; text-align: right;">${totalPool}</td>
            </tr>
          </table>
        </div>

        <div style="background: #fff3cd; color: #856404; padding: 15px; border-radius: 8px; font-size: 13px; margin-bottom: 25px;">
          <strong>⚠️ Final Notice:</strong> Once the ${totalQuantity} are sold out, this deal will be automatically closed and the link will expire. First come, first served!
        </div>

        <h4 style="margin-bottom: 10px;">How to secure your earnings:</h4>
        <p style="font-size: 14px; margin-top: 0;">Go to your <strong>Applied Deal</strong> screen in the Aflaosi App and share your link immediately to WhatsApp and Facebook.</p>

        <div style="text-align: center; margin-top: 30px;">
          <p style="font-size: 11px; color: #999; margin-bottom: 5px;">YOUR UNIQUE SELLING LINK</p>
          <div style="background: #f9f9f9; padding: 10px; border-radius: 6px; font-family: monospace; font-size: 12px; border: 1px solid #eee; word-break: break-all;">
            ${referralLink}
          </div>
          <br>
          <a href="${referralLink}" style="background-color: ${deepPurple}; color: white; padding: 14px 30px; text-decoration: none; border-radius: 10px; font-weight: bold; display: inline-block;">Start Selling Now</a>
        </div>
      </div>

      <div style="background-color: #fcfcfc; padding: 20px; text-align: center; font-size: 11px; color: #bbb;">
        Aflaosi Marketplace — Empowering Ghana's Field Partners.
      </div>
    </div>
  `;

    sendEmail(agent_email, `Start Selling: ${packageTitle}`, htmlContent);
    return res.json({
      message: 'Notification Sent',
      data: result,
    });
  });
});

//addPartner
merchantHub.post('/addPartner', (req, res) => {
  const { itemName, product_code, agentCode, merchantUid } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err2, result) => {
    if (err2 || result == null) {
      return res.json({ message: 'inValid Token' });
    }

    conn.query(
      'SELECT * FROM partnership WHERE product_code = ? AND agentCode = ? AND itemName=?',
      [product_code, agentCode, itemName],
      (err, results) => {
        if (err) {
          console.error('Error checking business name:', err);
          return res.status(500).json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.status(400).json({ message: 'You already suscribe to this deal.' });
        }

        // Execute the MySQL query
        conn.query(
          'INSERT INTO partnership(itemName,product_code,agentCode,merchantUid,bussiness_name) VALUES (?, ?, ?, ?,?)',
          [itemName, product_code, agentCode, merchantUid, ''],
          (err, result) => {
            if (err) {
              return res.json({ message: err });
            }
            return res.json({ message: 'added', data: result });
          }
        );
      }
    );
  });
});

//Business Verification
merchantHub.post('/addRegisterBusiness', (req, res) => {
  const { merchant_uid, business_type, business_certificate_number, business_certificate_image } =
    req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is required' });
    }
    const businessPhotoBuffer = business_certificate_image
      ? Buffer.from(business_certificate_image, 'base64')
      : null;

    // Execute the MySQL query
    conn.query(
      'INSERT INTO registeredbusiness(merchant_uid,business_type,business_certificate_number,business_certificate_image) VALUES (?, ?, ?, ?)',
      [merchant_uid, business_type, business_certificate_number, businessPhotoBuffer],
      (err, result) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'added', data: result });
      }
    );
  });
});

//Business Verification
merchantHub.post('/addUnRegisterBusiness', (req, res) => {
  //body parameters
  const {
    merchant_uid,
    business_owner_id_type,
    business_owner_id_number,
    business_owner_id_image,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is required' });
    }
    const businessPhotoBuffer = business_owner_id_image
      ? Buffer.from(business_owner_id_image, 'base64')
      : null;
    // Execute the MySQL query
    conn.query(
      'INSERT INTO unregisteredbusiness (merchant_uid,business_owner_id_type,business_owner_id_number,business_owner_id_image) VALUES (?, ?, ?, ?)',
      [merchant_uid, business_owner_id_type, business_owner_id_number, businessPhotoBuffer],
      (err, result) => {
        if (err) {
          console.error('Error executing query:', err);
          return res.json({ message: err });
        }
        return res.json({ message: 'added', data: result });
      }
    );
  });
});

//addFollower
merchantHub.post('/addFollower', (req, res) => {
  //body parameters
  const {
    buyer_name,
    buyer_uid,
    buyer_contact,
    merchant_name,
    merchant_uid,
    merchant_contact,
    buy_photo,
    merchant_photo,
    time,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token && time == null) {
    return res.json({ message: 'Token is required' });
  }
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is required' });
    }
    // Execute the MySQL query
    conn.query(
      'INSERT INTO followers (buyer_name,buyer_uid,buyer_contact,merchant_name,merchant_uid,merchant_contact,buy_photo,merchant_photo,time) VALUES (?,?, ?, ?, ?, ?,?, ?, ?)',
      [
        buyer_name,
        buyer_uid,
        buyer_contact,
        merchant_name,
        merchant_uid,
        merchant_contact,
        buy_photo,
        merchant_photo,
        dateTime,
      ],
      (err, result) => {
        if (err) {
          console.error('Error executing query:', err);
          return res.json({ message: err });
        }
        return res.json({ message: 'follower added', data: result });
      }
    );
  });
});

//agent login
merchantHub.post('/agentLogin', (req, res) => {
  const { agentEmail, password } = req.body;
  // Extracting the authorization header and token
  //const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  //const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Validate request body
  if (!agentEmail || !password) {
    return res.json({ message: 'Email and password are required!' });
  }

  // Query the database for the business
  // const query = `SELECT * FROM business WHERE store_email = ?`;
  conn.query(`SELECT * FROM agents WHERE agentEmail =?`, [agentEmail], (err, business_found) => {
    if (err) throw err;
    console.log(err);

    // Check if the store exists
    if (business_found.length == 0) {
      return res.json({ message: 'Agent not found!' });
    }

    // Ensure the store has a valid password
    if (!business_found[0].agentPassword) {
      return res.json({
        message: 'agent record is corrupted (missing password).',
      });
    }
    bcrypt.compare(password, business_found[0].agentPassword, function (err, result) {
      if (result) {
        console.log('Login successful!');
        console.log(business_found[0]);
        return res.json({
          message: 'Login successful!',
          data: business_found[0],
        });
      }
      if (!result) {
        console.log('Incorrect password!');
        return res.json({ message: 'Incorrect password!' });
      }
    });
  });
});

//Business login api
merchantHub.post('/businessLogin', (req, res) => {
  const { merchant_email, password } = req.body;
  // Extracting the authorization header and token
  //const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  //const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Validate request body
  if (!merchant_email || !password) {
    return res.json({ message: 'Email and password are required!' });
  }

  // Query the database for the business
  // const query = `SELECT * FROM business WHERE store_email = ?`;
  conn.query(
    `SELECT * FROM businesses WHERE merchant_email =?`,
    [merchant_email],
    (err, business_found) => {
      if (err) return res.json({ message: 'Error' });
      console.log(err);

      // Check if the store exists
      if (business_found.length == 0) {
        return res.json({ message: 'Business not found!' });
      }

      // Ensure the store has a valid password
      if (!business_found[0].merchant_password) {
        return res.json({
          message: 'business record is corrupted (missing password).',
        });
      }
      bcrypt.compare(password, business_found[0].merchant_password, function (err, result) {
        if (result) {
          console.log('Login successful!');
          console.log(business_found[0]);
          return res.json({
            message: 'Login successful!',
            data: business_found[0],
          });
        }
        if (!result) {
          console.log('Incorrect password!');
          return res.json({ message: 'Incorrect password!' });
        }
      });
    }
  );
});

//buyer login
//Business login api
merchantHub.post('/buyerSigin', (req, res) => {
  const { user_email, user_password } = req.body;

  // Validate request body
  if (!user_email || !user_password) {
    return res.json({ message: 'Email and password are required!' });
  }
  // Query the database for the business
  conn.query(`SELECT * FROM buyer WHERE user_email =?`, [user_email], (err, buyer_found) => {
    if (err) throw err;
    console.log(err);
    // Check if the store exists
    if (buyer_found.length == 0) {
      return res.json({ message: 'User not found!' });
    }

    // Ensure the store has a valid password
    if (!buyer_found[0].user_password) {
      return res.json({
        message: 'user record is corrupted (missing password).',
      });
    }
    bcrypt.compare(user_password, buyer_found[0].user_password, function (err, result) {
      if (result) {
        return res.json({
          message: 'Login successful!',
          data: buyer_found[0],
        });
      }
      if (err) {
        return res.json({ message: 'Incorrect password!' });
      }
    });
  });
});

//cancel commssion
merchantHub.post('/CancelComission', (req, res) => {
  const { transaction_id } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  // Validate request body
  if (!transaction_id) {
    return res.json({ message: 'transaction id are required!' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (!err || result == null) {
      return res.json({ message: 'Invalid Token' });
    }

    conn.query(
      `SELECT * FROM agentcommissiontrack WHERE status =? AND transaction_id =? ORDER BY date DESC`,
      ['pending', transaction_id],
      (err, sellerFound) => {
        if (err) return res.json({ message: 'error' });
        console.log(err);
        // Check if the store exists
        if (sellerFound.length == 0) {
          return res.json({ message: 'No seller found!' });
        }
        for (let x = 0; x <= sellerFound.length; x++) {
          // const query = `SELECT * FROM business WHERE store_email = ?`;
          conn.query(
            `UPDATE agentcommissiontrack  SET status=canceled WHERE agentCode =?`,
            [sellerFound.length[x].agentCode],
            (err_3, result2) => {
              if (err_3) return res.json({ message: 'error' });
              // Check if the store exists
              if (result2) {
                return res.json({ message: 'Commission Cancelled!' });
              }
            }
          );
        }
      }
    );
  });
});

//add comission
//this will be done in the sellers end once the order is approved

merchantHub.post('/rewardComission', (req, res) => {
  const { transaction_id } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  // Validate request body
  if (!transaction_id) {
    return res.json({ message: 'transaction id are required!' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Invalid Token' });
    }

    conn.query(
      `SELECT * FROM agentcommissiontrack WHERE status =? AND transaction_id =? ORDER BY date DESC`,
      ['pending', transaction_id],
      (err, sellerFound) => {
        if (err) return res.json({ message: 'error' });
        console.log(err);
        // Check if the store exists
        if (sellerFound.length == 0) {
          return res.json({ message: 'No seller found!' });
        }
        for (let x = 0; x <= sellerFound.length; x++) {
          // const query = `SELECT * FROM business WHERE store_email = ?`;
          conn.query(
            `SELECT * FROM agents WHERE agentId =?`,
            [sellerFound.length[x].agentCode],
            (err_1, agent) => {
              if (err_1) return res.json({ message: 'error' });
              console.log(err_1);
              // Check if the store exists
              if (agent.length == 0) {
                return res.json({ message: 'Agent not found!' });
              }
              conn.query(
                `UPDATE agents  SET agentWallet=${
                  agent.length[x].agentWallet + sellerFound.length[x].commission
                } WHERE agentCode =?`,
                [sellerFound.length[x].agentCode],
                (err_2, result) => {
                  if (err_2) return res.json({ message: 'error' });
                  console.log(err_2);
                  // Check if the store exists
                  if (result) {
                    conn.query(
                      `UPDATE agentcommissiontrack  SET status=paid WHERE agentId =?`,
                      [sellerFound.length[x].agentCode],
                      (err_3, result2) => {
                        if (err_3) return res.json({ message: 'error' });
                        console.log(err_2);
                        // Check if the store exists
                        if (result2) {
                          return res.json({ message: 'Commission Awarded!' });
                        }
                      }
                    );
                  }
                }
              );
            }
          );
        }
      }
    );
  });
});

//get agents commission  annex
merchantHub.post('/getAgentCommissionAnnex', (req, res) => {
  const { product_code, transaction_id } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }

    // Get paginated agent commission annex
    const sql =
      'SELECT * FROM agentcommissiontrack WHERE product_code = ? AND transaction_id = ? ORDER BY date DESC LIMIT ? OFFSET ? ';
    conn.query(sql, [product_code, transaction_id, limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }

      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM agentcommissiontrack WHERE product_code = ? AND transaction_id = ?',
        [product_code, transaction_id],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: countErr });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            message: 'Retrieved',
            data: order_row,
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

//get business transaction
merchantHub.post('/getTransactions', (req, res) => {
  const { recipient_Id } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated transactions
    console.warn(recipient_Id);
    const sql = 'SELECT * FROM businesstransaction WHERE merchant_uid = ? ORDER BY date DESC';
    conn.query(sql, [recipient_Id], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      console.warn(order_row);

      // Get total count for pagination info
      return res.json({
        message: 'Transaction Retrieved',
        data: order_row,
      });
    });
  });
});

//get agentcommisson
merchantHub.post('/getAgentCommission', (req, res) => {
  const { agentCode } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated agent commission
    const sql = 'SELECT * FROM agentcommissiontrack WHERE agentCode = ? LIMIT ? OFFSET ?';
    conn.query(sql, [agentCode, limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM agentcommissiontrack WHERE agentCode = ?',
        [agentCode],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: countErr });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            message: 'Retrieved',
            data: order_row,
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

//user commissionMade
merchantHub.post('/addCommission', (req, res) => {
  const {
    product_code,
    agentCode,
    commission,
    merchant_uid,
    transaction_id,
    product_sold,
    status,
  } = req.body;

  // Validate request body
  if (
    !product_code ||
    !agentCode ||
    !commission ||
    !merchant_uid ||
    !transaction_id ||
    !product_sold ||
    !status
  ) {
    return res.json({
      message:
        'Porduct code,agentCode,commission,merchant id, transaction id and product sold are required!',
    });
  }
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
  jwt.verify(token, process.env.SERVER_KEY, (erre, valid) => {
    if (erre || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Query the database for the business
    conn.query(
      `SELECT * FROM agentcommissiontrack WHERE product_code =? AND agentCode =? AND transaction_id =?`,
      [product_code, agentCode, transaction_id],
      (err00, buyer_found) => {
        if (err00) return res.json({ message: 'error' });
        if (buyer_found.length > 0) {
          return res.json({ message: 'Commission already awarded' });
        }
        conn.query(
          'INSERT INTO agentcommissiontrack (product_code,agentCode,commission,merchant_uid,transaction_id,product_sold,status,date,type) VALUES (?, ?, ?, ?, ?, ?, ?, ?,?)',
          [
            product_code,
            agentCode,
            commission,
            merchant_uid,
            transaction_id,
            product_sold,
            status,
            dateTime,
            status,
          ],
          (err, result_final) => {
            if (err || status == null) {
              return res.json({ message: err });
            }
            return res.json({
              message: 'Commission awarded successful',
              data: result_final,
            });
          }
        );
      }
    );
  });
});

//business share
merchantHub.get('/businessShare', async (req, res) => {
  const { title, product_code, product_key } = req.query;
  const tableMap = {
    food: 'food_model',
    land: 'land_model',
    phone: 'phone_and_tablet_model',
    electronic: 'electronic_model', // Added based on previous logic
    fashion: 'product_model',
    room: 'room_model',
    vehicle: 'vehicle_model',
  };
  console.log('key:', product_key);

  const targetTable = tableMap[product_key] || 'product_model';

  try {
    console.log('table:', targetTable);

    // 2. Run only ONE query on the specific table
    const query = `SELECT * FROM ${targetTable} WHERE product_code = ? `;
    const results = await runQuery(query, [product_code]);
    console.log('Query result:', results);
    const item = results[0] || {}; // Get the first result or an empty object
    console.log('Query result:', item);
    // 3. Extract Image & Description safely
    // Standardize column names (e.g., some tables use 'produc_front_images', some use 'image')
    // const rawImage = item.produc_front_images || item.image || item.vehicle_image || '';
    const imageUrl = `https://aflaosi.com/api/product-image/${targetTable}/${product_code}`;

    //const imagesrc = await getCompressedBase64(rawImage);
    const description =
      item.productDescription ||
      item.landDescription ||
      item.roomDescription ||
      'Explore this find on Aflaosi Marketplace';

    // 4. Construct the Deep Link for the App
    // We include the agentCode so Aflaosi partners get their commission!
    //const appUrl = `https://aflaosi.com/share/${product_code}?product_key=${product_key}}`;
    const appUrl = `https://aflaosi.com/share?product_code=${product_code}&product_key=${product_key}`;
    //const currentUrl ='https://aflaosi.com/businessShare?product_code=${product_code}&title=${title}&product_key=${product_key}';
    return res.send(`
            <!DOCTYPE html>
            <html>
                <head>
                   <title>${title || 'Aflaosi Marketplace'}</title>
            
            <meta property="og:type" content="website">
			      <meta property="fb:app_id" content="3226130457537688" />
            <meta property="og:title" content="${title || 'Aflaosi Marketplace'}">
            <meta property="og:description" content="${description}">
            <meta property="og:image" content="${imageUrl}">
            <meta property="og:image:secure_url" content="${imageUrl}">
            <meta property="og:image:width" content="1200">
             <meta property="og:image:height" content="630">

            <meta name="twitter:card" content="summary_large_image">
            <meta name="twitter:title" content="${title || 'Aflaosi Marketplace'}">
            <meta name="twitter:description" content="${description}">
            <meta name="twitter:image" content="${imageUrl}">

            <meta http-equiv="refresh" content="2;url=${appUrl}" />

                    <meta name="viewport" content="width=device-width, initial-scale=1">
                    <style>
                        body { font-family: 'Inter', sans-serif; text-align: center; padding: 40px; color: #333; background: #f9f9f9; }
                        .card { background: white; padding: 20px; border-radius: 15px; box-shadow: 0 4px 15px rgba(0,0,0,0.1); max-width: 400px; margin: auto; }
                        .btn { display: inline-block; padding: 15px 30px; background: #673AB7; color: white; 
                               text-decoration: none; border-radius: 30px; margin-top: 20px; font-weight: bold; }
                        img { width: 100%; max-width: 250px; border-radius: 12px; object-fit: cover; height: 200px; }
                    </style>
                </head>
                <body>
                    <div class="loader">
                       
                   </div>
                   <p> Redirecting to Aflaosi App...</p>
                   <script>window.location.href="${appUrl}"</scirpt>
                    
                </body>
            </html>
        `);
  } catch (error) {
    console.error('Share error:', error);
    res.status(500).send('Error generating preview');
  }
});

// image link
merchantHub.get('/product-image/:table/:code', async (req, res) => {
  try {
    const { table, code } = req.params;
    const query = `SELECT * FROM ${table} WHERE product_code = ?`;
    const results = await runQuery(query, [code]);

    if (results && results[0]) {
      const item = results[0];
      const rawImage = item.produc_front_images || item.image || item.vehicle_image || '';

      let imageBuffer;

      // FIX: Check if it's already a Buffer before trying to call .replace()
      if (Buffer.isBuffer(rawImage)) {
        imageBuffer = rawImage;
      } else if (typeof rawImage === 'string' && rawImage.length > 0) {
        const cleanBase64 = rawImage.replace(/^data:image\/\w+;base64,/, '');
        imageBuffer = Buffer.from(cleanBase64, 'base64');
      } else {
        // Handle empty data cases safely
        return res.status(404).send('Image data is empty');
      }

      // Check if buffer is valid for sharp
      if (!imageBuffer || imageBuffer.length === 0) {
        throw new Error('Final buffer is empty');
      }

      const compressed = await sharp(imageBuffer)
        .resize(1200, 630, {
          fit: 'contain',
          background: { r: 103, g: 58, b: 183, alpha: 1 }, // Deep Purple background!
        })
        .jpeg({ quality: 80 })
        .toBuffer();

      // Set headers for image delivery
      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Content-Length': compressed.length,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET',
      });

      return res.send(compressed);
    }

    res.status(404).send('Product not found');
  } catch (error) {
    console.error('Image Route Error:', error.message);
    res.status(500).send('Error processing image');
  }
});
//this script must be deployed to firebase function
//agent image
merchantHub.get('/product-image5/:code', async (req, res) => {
  try {
    const { code } = req.params;

    // 1. Ensure column names match your actual database schema for each table!
    const globalSearchQuery = `
      SELECT produc_back_images AS image FROM product_model WHERE product_code = ?
      UNION ALL
      SELECT produc_back_images AS image FROM land_model WHERE product_code = ?
      UNION ALL
      SELECT produc_back_images AS image FROM room_model WHERE product_code = ?
      UNION ALL
      SELECT produc_back_images AS image FROM food_model WHERE product_code = ?
      UNION ALL
      SELECT produc_back_images AS image FROM vehicle_model WHERE product_code = ?
      UNION ALL
      SELECT produc_back_images AS image FROM phone_and_tablet_model WHERE product_code = ?
      LIMIT 1
    `;

    // 2. Repeat the code 6 times to match the 6 '?' placeholders
    const results = await runQuery(globalSearchQuery, Array(6).fill(code));

    if (results && results.length > 0) {
      const item = results[0];
      // Use 'image' because of the SQL alias
      const rawImage = item.image;

      if (!rawImage) {
        return res.status(404).send('No image data found for this code');
      }

      let imageBuffer;

      // Handle Buffer vs Base64 String
      if (Buffer.isBuffer(rawImage)) {
        imageBuffer = rawImage;
      } else if (typeof rawImage === 'string') {
        const cleanBase64 = rawImage.replace(/^data:image\/\w+;base64,/, '');
        imageBuffer = Buffer.from(cleanBase64, 'base64');
      }

      if (!imageBuffer || imageBuffer.length === 0) {
        return res.status(400).send('Invalid image data');
      }

      // 3. Process with Sharp
      const compressed = await sharp(imageBuffer)
        .resize(1000, 1000, {
          fit: 'contain',
          background: { r: 255, g: 255, b: 255 }, // Your signature Deep Purple
        })
        .jpeg({ quality: 80 })
        .toBuffer();

      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Content-Length': compressed.length,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET',
      });

      return res.send(compressed);
    }

    res.status(404).send('Product not found');
  } catch (error) {
    console.error('Image Route Error:', error.message);
    res.status(500).send('Error processing image');
  }
});
merchantHub.get('/product-image4/:code', async (req, res) => {
  try {
    const { code } = req.params;

    // 1. Ensure column names match your actual database schema for each table!
    const globalSearchQuery = `
      SELECT produc_side_images AS image FROM product_model WHERE product_code = ?
      UNION ALL
      SELECT produc_side_images AS image FROM land_model WHERE product_code = ?
      UNION ALL
      SELECT produc_side_images AS image FROM room_model WHERE product_code = ?
      UNION ALL
      SELECT produc_side_images AS image FROM food_model WHERE product_code = ?
      UNION ALL
      SELECT produc_side_images AS image FROM vehicle_model WHERE product_code = ?
      UNION ALL
      SELECT produc_side_images AS image FROM phone_and_tablet_model WHERE product_code = ?
      LIMIT 1
    `;

    // 2. Repeat the code 6 times to match the 6 '?' placeholders
    const results = await runQuery(globalSearchQuery, Array(6).fill(code));

    if (results && results.length > 0) {
      const item = results[0];
      // Use 'image' because of the SQL alias
      const rawImage = item.image;

      if (!rawImage) {
        return res.status(404).send('No image data found for this code');
      }

      let imageBuffer;

      // Handle Buffer vs Base64 String
      if (Buffer.isBuffer(rawImage)) {
        imageBuffer = rawImage;
      } else if (typeof rawImage === 'string') {
        const cleanBase64 = rawImage.replace(/^data:image\/\w+;base64,/, '');
        imageBuffer = Buffer.from(cleanBase64, 'base64');
      }

      if (!imageBuffer || imageBuffer.length === 0) {
        return res.status(400).send('Invalid image data');
      }

      // 3. Process with Sharp
      const compressed = await sharp(imageBuffer)
        .resize(1000, 1000, {
          fit: 'contain',
          background: { r: 255, g: 255, b: 255 }, // Your signature Deep Purple
        })
        .jpeg({ quality: 80 })
        .toBuffer();

      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Content-Length': compressed.length,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET',
      });
      return res.send(compressed);
    }

    res.status(404).send('Product not found');
  } catch (error) {
    console.error('Image Route Error:', error.message);
    res.status(500).send('Error processing image');
  }
});
merchantHub.get('/product-image3/:code', async (req, res) => {
  try {
    const { code } = req.params;

    // 1. Ensure column names match your actual database schema for each table!
    const globalSearchQuery = `
      SELECT produc_front_images AS image FROM product_model WHERE product_code = ?
      UNION ALL
      SELECT produc_front_images AS image FROM land_model WHERE product_code = ?
      UNION ALL
      SELECT produc_front_images AS image FROM room_model WHERE product_code = ?
      UNION ALL
      SELECT produc_front_images AS image FROM food_model WHERE product_code = ?
      UNION ALL
      SELECT produc_front_images AS image FROM vehicle_model WHERE product_code = ?
      UNION ALL
      SELECT produc_front_images AS image FROM phone_and_tablet_model WHERE product_code = ?
      LIMIT 1
    `;

    // 2. Repeat the code 6 times to match the 6 '?' placeholders
    const results = await runQuery(globalSearchQuery, Array(6).fill(code));

    if (results && results.length > 0) {
      const item = results[0];
      // Use 'image' because of the SQL alias
      const rawImage = item.image;

      if (!rawImage) {
        return res.status(404).send('No image data found for this code');
      }

      let imageBuffer;

      // Handle Buffer vs Base64 String
      if (Buffer.isBuffer(rawImage)) {
        imageBuffer = rawImage;
      } else if (typeof rawImage === 'string') {
        const cleanBase64 = rawImage.replace(/^data:image\/\w+;base64,/, '');
        imageBuffer = Buffer.from(cleanBase64, 'base64');
      }

      if (!imageBuffer || imageBuffer.length === 0) {
        return res.status(400).send('Invalid image data');
      }

      // 3. Process with Sharp
      const compressed = await sharp(imageBuffer)
        .resize(1000, 1000, {
          fit: 'contain',
          background: { r: 255, g: 255, b: 255 }, // Your signature Deep Purple
        })
        .jpeg({ quality: 80 })
        .toBuffer();

      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Content-Length': compressed.length,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET',
      });

      return res.send(compressed);
    }

    res.status(404).send('Product not found');
  } catch (error) {
    console.error('Image Route Error:', error.message);
    res.status(500).send('Error processing image');
  }
});
merchantHub.get('/product-image2/:code', async (req, res) => {
  try {
    const { code } = req.params;

    // 1. Ensure column names match your actual database schema for each table!
    const globalSearchQuery = `
      SELECT produc_front_images AS image FROM product_model WHERE product_code = ?
      UNION ALL
      SELECT produc_front_images AS image FROM land_model WHERE product_code = ?
      UNION ALL
      SELECT produc_front_images AS image FROM room_model WHERE product_code = ?
      UNION ALL
      SELECT produc_front_images AS image FROM food_model WHERE product_code = ?
      UNION ALL
      SELECT produc_front_images AS image FROM vehicle_model WHERE product_code = ?
      UNION ALL
      SELECT produc_front_images AS image FROM phone_and_tablet_model WHERE product_code = ?
      LIMIT 1
    `;

    // 2. Repeat the code 6 times to match the 6 '?' placeholders
    const results = await runQuery(globalSearchQuery, Array(6).fill(code));

    if (results && results.length > 0) {
      const item = results[0];
      // Use 'image' because of the SQL alias
      const rawImage = item.image;

      if (!rawImage) {
        return res.status(404).send('No image data found for this code');
      }

      let imageBuffer;

      // Handle Buffer vs Base64 String
      if (Buffer.isBuffer(rawImage)) {
        imageBuffer = rawImage;
      } else if (typeof rawImage === 'string') {
        const cleanBase64 = rawImage.replace(/^data:image\/\w+;base64,/, '');
        imageBuffer = Buffer.from(cleanBase64, 'base64');
      }

      if (!imageBuffer || imageBuffer.length === 0) {
        return res.status(400).send('Invalid image data');
      }

      // 3. Process with Sharp
      const compressed = await sharp(imageBuffer)
        .resize(1200, 630, {
          fit: 'contain',
          background: { r: 103, g: 58, b: 183, alpha: 1 }, // Your signature Deep Purple
        })
        .jpeg({ quality: 80 })
        .toBuffer();

      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'Content-Length': compressed.length,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET',
      });

      return res.send(compressed);
    }

    res.status(404).send('Product not found');
  } catch (error) {
    console.error('Image Route Error:', error.message);
    res.status(500).send('Error processing image');
  }
});
//business refer
merchantHub.get('/storeRefer', async (req, res) => {
  const { title, merchant_uid } = req.query;

  try {
    // Fill the array with the same product_code for each UNION part

    // Since you used "AS description" in SQL, use item.description here
    const cleanDescription = 'Get all your favourate items from us at cheap price';
    const imageUrl = `https://aflaosi.com/api/getBusinessImage/${merchant_uid}`;
    const appUrl = `https://aflaosi.com/store?id=${merchant_uid}`;

    res.send(`
      <!DOCTYPE html>
      <html lang="en">
      <head>
          <meta charset="UTF-8">
          <title>${title || 'Aflaosi Marketplace'}</title>
        
          <meta property="og:title" content="${title || 'Aflaosi Marketplace'}">
          <meta property="og:description" content="${cleanDescription}">
          <meta property="og:image" content="${imageUrl}">
          <meta property="og:image:width" content="1200">
          <meta property="og:image:height" content="630">

          <meta name="twitter:card" content="summary_large_image">
          <meta name="twitter:title" content="${title || 'Aflaosi Marketplace'}">
          <meta name="twitter:description" content="${cleanDescription}">
          <meta name="twitter:image" content="${imageUrl}">

          <meta http-equiv="refresh" content="2;url=${appUrl}" />
          <meta name="viewport" content="width=device-width, initial-scale=1">
          
          <style>
              body { font-family: sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; background: #fdfdff; }
              .loader-box { text-align: center; }
              .spinner { border: 4px solid #f3f3f3; border-top: 4px solid #673AB7; border-radius: 50%; width: 40px; height: 40px; animation: spin 1s linear infinite; margin: 0 auto 20px; }
              @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
          </style>
      </head>
      <body>
          <div class="loader-box">
              <div class="spinner"></div>
              <p>Redirecting to Aflaosi ...</p>
          </div>
          <script>
              // Immediate redirect
              window.location.href = "${appUrl}";
          </script>
      </body>
      </html>
    `);
  } catch (error) {
    console.error('SQL Error:', error);
    res.status(500).send('Server Error');
  }
});
merchantHub.get('/businessRefer', async (req, res) => {
  const { title, agentCode } = req.query;

  try {
    // Fill the array with the same product_code for each UNION part

    // Since you used "AS description" in SQL, use item.description here
    const cleanDescription =
      'Join Aflaosi Business now.A simple, Pay-As-You-Earn marketplace. No upfront fees. No monthly bills. We only make money when you do. Join now!';
    const imageUrl = `https://business.aflaosi.com/icons/Icon-512.png`;
    const appUrl = `https://business.aflaosi.com/businessRefer?agentCode=${agentCode}`;

    res.send(`
      <!DOCTYPE html>
      <html lang="en">
      <head>
          <meta charset="UTF-8">
          <title>${title || 'Aflaosi Business'}</title>
        
          <meta property="og:title" content="${title || 'Aflaosi Business'}">
          <meta property="og:description" content="${cleanDescription}">
          <meta property="og:image" content="${imageUrl}">
          <meta property="og:image:width" content="1200">
          <meta property="og:image:height" content="630">

          <meta name="twitter:card" content="summary_large_image">
          <meta name="twitter:title" content="${title || 'Aflaosi Business'}">
          <meta name="twitter:description" content="${cleanDescription}">
          <meta name="twitter:image" content="${imageUrl}">

          <meta http-equiv="refresh" content="2;url=${appUrl}" />
          <meta name="viewport" content="width=device-width, initial-scale=1">
          
          <style>
              body { font-family: sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; background: #fdfdff; }
              .loader-box { text-align: center; }
              .spinner { border: 4px solid #f3f3f3; border-top: 4px solid #673AB7; border-radius: 50%; width: 40px; height: 40px; animation: spin 1s linear infinite; margin: 0 auto 20px; }
              @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
          </style>
      </head>
      <body>
          <div class="loader-box">
              <div class="spinner"></div>
              <p>Redirecting to Aflaosi Business...</p>
          </div>
          <script>
              // Immediate redirect
              window.location.href = "${appUrl}";
          </script>
      </body>
      </html>
    `);
  } catch (error) {
    console.error('SQL Error:', error);
    res.status(500).send('Server Error');
  }
});
//show app preview for share
merchantHub.get('/agentShare', async (req, res) => {
  const { title, agentCode, product_code, merchant_uid } = req.query;

  const globalSearchQuery = `
    SELECT product_code, produc_front_images AS image, productDescription AS description FROM product_model WHERE product_code = ?
    UNION ALL
    SELECT product_code, produc_front_images AS image, landDescription AS description FROM land_model WHERE product_code = ?
    UNION ALL
    SELECT product_code,produc_front_images AS image, productDescription AS description FROM room_model WHERE product_code = ?
    UNION ALL
    SELECT product_code, produc_front_images AS image, productDescription AS description FROM food_model WHERE product_code = ?
    UNION ALL
    SELECT product_code,produc_front_images AS image, productDescription AS description FROM vehicle_model WHERE product_code = ?
    UNION ALL
    SELECT product_code, produc_front_images AS image, productDescription AS description FROM phone_and_tablet_model WHERE product_code = ?
    LIMIT 1
  `;

  try {
    // Fill the array with the same product_code for each UNION part
    const params = Array(6).fill(product_code);
    const rows = await runQuery(globalSearchQuery, params);

    if (!rows || rows.length === 0) {
      return res.status(404).send('Product not found');
    }

    const item = rows[0];

    // Since you used "AS description" in SQL, use item.description here
    const cleanDescription = item.description || 'Explore this find on Aflaosi Marketplace';
    const imageUrl = `https://aflaosi.com/api/product-image2/${product_code}`;
    const appUrl = `https://aflaosi.com/agentShare?product_code=${product_code}&agentCode=${agentCode}&merchant_uid=${merchant_uid}`;

    res.send(`
      <!DOCTYPE html>
      <html lang="en">
      <head>
          <meta charset="UTF-8">
          <title>${title || 'Aflaosi Marketplace'}</title>
        
          <meta property="og:title" content="${title || 'Aflaosi Marketplace'}">
          <meta property="og:description" content="${cleanDescription}">
          <meta property="og:image" content="${imageUrl}">
          <meta property="og:image:width" content="1200">
          <meta property="og:image:height" content="630">

          <meta name="twitter:card" content="summary_large_image">
          <meta name="twitter:title" content="${title || 'Aflaosi Marketplace'}">
          <meta name="twitter:description" content="${cleanDescription}">
          <meta name="twitter:image" content="${imageUrl}">

          <meta http-equiv="refresh" content="2;url=${appUrl}" />
          <meta name="viewport" content="width=device-width, initial-scale=1">
          
          <style>
              body { font-family: sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; background: #fdfdff; }
              .loader-box { text-align: center; }
              .spinner { border: 4px solid #f3f3f3; border-top: 4px solid #673AB7; border-radius: 50%; width: 40px; height: 40px; animation: spin 1s linear infinite; margin: 0 auto 20px; }
              @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
          </style>
      </head>
      <body>
          <div class="loader-box">
              <div class="spinner"></div>
              <p>Redirecting to Aflaosi...</p>
          </div>
          <script>
              // Immediate redirect
              window.location.href = "${appUrl}";
          </script>
      </body>
      </html>
    `);
  } catch (error) {
    console.error('SQL Error:', error);
    res.status(500).send('Server Error');
  }
});
//add ads
merchantHub.get('/getPatAds', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const product_code = req.query.product_code; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  //const product_code = product_code2?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  //const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  // const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  //const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated ads
    const sql = 'SELECT * FROM ads WHERE product_code = ? ';
    conn.query(sql, [product_code], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({
        message: 'Retrieved',
        data: order_row,
      });
    });
  });
});

merchantHub.get('/getAds', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated ads
    const sql = 'SELECT * FROM ads LIMIT ? OFFSET ?';
    conn.query(sql, [limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query('SELECT COUNT(*) as total FROM ads', (countErr, countResult) => {
        if (countErr) {
          return res.json({ message: countErr });
        }
        const total = countResult[0]?.total || 0;
        return res.json({
          message: 'Retrieved',
          data: order_row,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        });
      });
    });
  });
});

//agent get businesses referred
merchantHub.post('/getRefferredBusiness', (req, res) => {
  const { agentCode } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }

    conn.query('SELECT * FROM businesses WHERE referralCode = ?', [agentCode], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({ message: 'Businesses Retrieved', data: order_row });
    });
  });
});

merchantHub.post('/getaffilateSta', (req, res) => {
  const { product_code, agentCode } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM affiliatestat WHERE agentCode = ? AND product_code = ?',
      [agentCode, product_code],
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Retrieved', data: order_row });
      }
    );
  });
});

//update affiliate Stat
merchantHub.post('/updateAffiliate', (req, res) => {
  const { visitor, orders, commissionMade, quantityBought, agentCode, product_code, id } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Execute the MySQL query
    conn.query(
      'UPDATE affiliatestat SET visitor=' +
        visitor +
        ', orders=' +
        orders +
        ', commissionMade=' +
        commissionMade +
        ', quantityBought=' +
        quantityBought +
        ' WHERE product_code=? AND agentCode=? AND id=?',
      [product_code, agentCode, id],
      (err, result) => {
        if (err || result == null) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//add booking
merchantHub.post('/addBookings', (req, res) => {
  const {
    contact_person_name,
    contact_person_phoneNumber,
    user_id,
    agent_engaged_name,
    agent_engaged_phone,
    agentCode,
    missionStatus,
    item_name,
    item_price,
    item_code,
    merchant_uid,
    produc_front_images,
    produc_back_images,
    produc_side_images,
    bookedDate,
    dateApply,
    payment_status,
    bookId,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || merchant_uid == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erre, valid) => {
    if (erre || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Check if auction already exists
    const deepPurple = '#673AB7';

    const htmlContent = `
    <div style="font-family: 'Segoe UI', sans-serif; max-width: 600px; margin: auto; border: 1px solid #eee; border-radius: 20px; overflow: hidden;">
      
      <div style="background-color: ${deepPurple}; padding: 40px 20px; text-align: center; color: white;">
        <div style="font-size: 50px; margin-bottom: 10px;">✅</div>
        <h2 style="margin: 0;">Booking Successful!</h2>
        <p style="opacity: 0.9;">Order ID: #${bookId}</p>
      </div>

      <div style="padding: 30px; color: #333;">
        <p>Hello,</p>
        <p>Your booking for <strong>${item_name}</strong> has been confirmed. Below are your mission details and the agent assigned to assist you.</p>

        <div style="display: flex; background: #f9f9f9; padding: 15px; border-radius: 12px; margin: 20px 0; align-items: center;">
          <div style="flex: 1;">
            <p style="margin: 0; font-size: 12px; color: #888;">Product Code: ${item_code}</p>
            <h4 style="margin: 5px 0;">${item_name}</h4>
            <p style="margin: 0; font-weight: bold; color: ${deepPurple};">${item_price}</p>
          </div>
        </div>

        <div style="border: 1px solid #e0e0e0; border-radius: 12px; padding: 20px; margin-bottom: 25px;">
          <h4 style="margin-top: 0; color: ${deepPurple}; border-bottom: 1px solid #eee; padding-bottom: 10px;">Assigned Agent</h4>
          <p style="margin: 10px 0;"><strong>Name:</strong> ${agent_engaged_name}</p>
          <p style="margin: 10px 0;"><strong>Contact:</strong> ${agent_engaged_phone}</p>
          <p style="margin: 10px 0;"><strong>Inspection Date:</strong> ${bookedDate}</p>
        </div>

        <div style="text-align: center; margin: 20px 0;">
          <span style="background: ${payment_status === 'Paid' ? '#e8f5e9' : '#fff3e0'}; color: ${payment_status === 'Paid' ? '#2e7d32' : '#e65100'}; padding: 8px 20px; border-radius: 20px; font-weight: bold; font-size: 14px;">
            Payment Status: ${payment_status}
          </span>
        </div>

        <p style="font-size: 13px; color: #666; text-align: center;">
          For questions, you will be contacted by your agent at ${contact_person_phoneNumber}.
        </p>
      </div>

      <div style="background-color: #f4f0fa; padding: 20px; text-align: center; font-size: 11px; color: #888;">
        <strong>Aflaosi Marketplace</strong><br>
        Trusted Inspections • Secure Payments • Authentic Goods
      </div>
    </div>
  `;

    const htmlContent2 = `
<div style="font-family: 'Segoe UI', sans-serif; max-width: 600px; margin: auto; border: 1px solid #eee; border-radius: 20px; overflow: hidden;">
  
  <div style="background-color: ${deepPurple}; padding: 40px 20px; text-align: center; color: white;">
    <div style="font-size: 50px; margin-bottom: 10px;">📦</div>
    <h2 style="margin: 0;">Your Item is Booked!</h2>
    <p style="opacity: 0.9;">Product Code: ${item_code}</p>
  </div>

  <div style="padding: 30px; color: #333;">
    <p>Hello,</p>
    <p>Great news! A buyer has officially booked your item: <strong>${item_name}</strong>. An Aflaosi Partner Agent has been assigned to facilitate the inspection.</p>

    <div style="background: #f9f9f9; padding: 20px; border-radius: 12px; margin: 20px 0;">
      <h4 style="margin: 0 0 10px 0; color: ${deepPurple};">Item Summary</h4>
      <p style="margin: 5px 0;"><strong>Price:</strong> ${item_price}</p>
      <p style="margin: 5px 0;"><strong>Booking ID:</strong> #${bookId}</p>
      <p style="margin: 5px 0;"><strong>Proposed Date:</strong> ${bookedDate}</p>
    </div>

    <div style="border: 2px solid #e8f5e9; border-radius: 12px; padding: 20px; margin-bottom: 25px;">
      <h4 style="margin-top: 0; color: #2e7d32; border-bottom: 1px solid #e8f5e9; padding-bottom: 10px;">Authorized Inspection Agent</h4>
      <p style="margin: 10px 0;"><strong>Agent Name:</strong> ${agent_engaged_name}</p>
      <p style="margin: 10px 0;"><strong>Agent Contact:</strong> ${agent_engaged_phone}</p>
      <p style="font-size: 13px; color: #666; font-style: italic;">
        Please only allow inspections by the agent listed above to ensure your safety and commission tracking.
      </p>
    </div>

    <div style="background: #fff3cd; border-left: 5px solid #ff9800; padding: 15px; border-radius: 8px;">
      <h4 style="margin: 0 0 5px 0; color: #e65100;">Next Steps</h4>
      <p style="margin: 0; font-size: 14px;">
        1. Ensure the item is ready for inspection.<br>
        2. The agent or buyer will contact you to confirm the exact meeting location.<br>
        3. <strong>Do not</strong> release the item until the agent confirms the QR scan is successful.
      </p>
    </div>
  </div>

  <div style="background-color: #f4f0fa; padding: 20px; text-align: center; font-size: 11px; color: #888;">
    <strong>Aflaosi Marketplace</strong><br>
    Connecting Sellers to Verified Buyers via Professional Agents.
  </div>
</div>
`;
    conn.query(
      'SELECT * FROM bookings WHERE user_id = ? AND item_code = ?',
      [user_id, item_code],
      (erro, results) => {
        if (erro) {
          console.error('Error checking business name:', erro);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'Booking already exists.' });
        }
        // Execute the MySQL query
        conn.query(
          'INSERT INTO bookings(contact_person_name,contact_person_phoneNumber,user_id,agent_engaged_name,agent_engaged_phone,agentCode,missionStatus,item_name,item_price,item_code,produc_front_images,produc_back_images,produc_side_images,bookedDate,dateApply,payment_status,bookId,comment,merchant_uid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?,?, ?,?,?,?,?,?,?,?)',
          [
            contact_person_name,
            contact_person_phoneNumber,
            user_id,
            agent_engaged_name,
            agent_engaged_phone,
            agentCode,
            missionStatus,
            item_name,
            item_price,
            item_code,
            produc_front_images,
            produc_back_images,
            produc_side_images,
            bookedDate,
            dateApply,
            payment_status,
            bookId,
            '',
            merchant_uid,
          ],
          async (err, result_final) => {
            if (err) {
              return res.json({ message: err });
            }
            const user = await runQuery('SELECT * FROM buyer WHERE user_uid =?', [user_id]);
            if (user.length > 0) {
              const buyer = user[0];
              sendEmail(buyer.user_email, `Booking Confirmed: ${item_name}`, htmlContent);
            }

            const seller = await runQuery('SELECT * FROM businesses WHERE merchant_uid =?', [
              merchant_uid,
            ]);
            if (seller.length > 0) {
              const seller_s = seller[0];
              sendEmail(seller_s.merchant_email, `Booking Confirmed: ${item_name}`, htmlContent2);
            }

            return res.json({
              message: 'Booking added successful',
              data: result_final,
            });
          }
        );
      }
    );
  });
});

//add ads
merchantHub.post('/addAds', (req, res) => {
  const {
    advertisementType,
    product_code,
    pricePerUnit,
    commissionPerUnit,
    itemName,
    total_quantity_to_be_sold,
    merchant_uid,
    business_name,
    produc_front_images,
    produc_back_images,
    produc_side_images,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erre, valid) => {
    if (erre || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }

    // Check if auction already exists
    conn.query(
      'SELECT * FROM ads WHERE product_code = ? AND itemName = ?',
      [product_code, itemName],
      (erro, results) => {
        if (erro) {
          console.error('Error checking business name:', erro);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({
            message: 'Ads already exists. Please choose a different product to advertise.',
          });
        }
        // Execute the MySQL query
        conn.query(
          'INSERT INTO ads(advertisementType,product_code,pricePerUnit,commissionPerUnit,itemName,total_quantity_to_be_sold,produc_front_images,produc_back_images,produc_side_images,merchant_uid,business_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?,?, ?,?)',
          [
            advertisementType,
            product_code,
            pricePerUnit,
            commissionPerUnit,
            itemName,
            total_quantity_to_be_sold,
            produc_front_images,
            produc_back_images,
            produc_side_images,
            merchant_uid,
            business_name,
          ],
          (err, result_final) => {
            if (err) {
              return res.json({ message: err });
            }
            return res.json({
              message: 'ads added successful',
              data: result_final,
            });
          }
        );
      }
    );
  });
});

//add reverse auction
merchantHub.post('/addReverseAuction', (req, res) => {
  const {
    item_name,
    auctionPrice,
    description,
    auction_code,
    auctioner_id,
    color,
    size,
    produc_front_images,
    produc_back_images,
    produc_side_images,
    started_at,
    ended_at,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erre, valid) => {
    if (erre || valid == null) {
      return res.json({ message: 'Token is invalid' });
    } // Check if auction already exists

    conn.query(
      'SELECT * FROM reverse_auction WHERE item_name = ? AND auctioner_id = ?',
      [item_name, auctioner_id],
      (erro, results) => {
        if (erro) {
          console.error('Error checking business name:', erro);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({
            message: 'Auction already exists. Please choose a different product to auction.',
          });
        }
        // Execute the MySQL query
        conn.query(
          `INSERT INTO reverse_auction 
      (item_name, auctionPrice, description, auction_code, auctioner_id, color, size, produc_front_images, produc_back_images, produc_side_images, started_at, ended_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item_name,
            auctionPrice,
            description,
            auction_code,
            auctioner_id,
            color,
            size,
            produc_front_images,
            produc_back_images,
            produc_side_images,
            started_at,
            ended_at,
          ],
          (err, result_final) => {
            if (err) {
              return res.json({ message: err });
            }
            return res.json({
              message: 'Auction Item added successful',
              data: result_final,
            });
          }
        );
      }
    );
  });
});
//add auction two
merchantHub.post('/addAuction_r', (req, res) => {
  const {
    item_name,
    auctionPrice,
    description,
    auction_code,
    auctioner_id,
    color,
    size,
    produc_front_images,
    produc_back_images,
    produc_side_images,
    started_at,
    ended_at,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erre, valid) => {
    if (erre || valid == null) {
      return res.json({ message: 'Token is invalid' });
    } // Check if auction already exists

    conn.query(
      'SELECT * FROM auction WHERE item_name = ? AND auctioner_id = ?',
      [item_name, auctioner_id],
      (erro, results) => {
        if (erro) {
          console.error('Error checking business name:', erro);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({
            message: 'Auction already exists. Please choose a different product to auction.',
          });
        }
        // Execute the MySQL query
        conn.query(
          `INSERT INTO auction 
      (item_name, auctionPrice, description, auction_code, auctioner_id, color, size, produc_front_images, produc_back_images, produc_side_images, started_at, ended_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item_name,
            auctionPrice,
            description,
            auction_code,
            auctioner_id,
            color,
            size,
            produc_front_images,
            produc_back_images,
            produc_side_images,
            started_at,
            ended_at,
          ],
          (err, result_final) => {
            if (err) {
              return res.json({ message: err });
            }
            notifyAllBuyersOnAuction({
              auctionId: auction_code,
              itemName: item_name,
              startingPrice: auctionPrice,
              Id: auctioner_id,
            });

            return res.json({
              message: 'Auction Item added successful',
              data: result_final,
            });
          }
        );
      }
    );
  });
});
//add auction endpoint
merchantHub.post('/addAuction', (req, res) => {
  const {
    item_name,
    auctionPrice,
    description,
    auction_code,
    auctioner_id,
    color,
    size,
    produc_front_images,
    produc_back_images,
    produc_side_images,
    started_at,
    ended_at,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erre, valid) => {
    if (erre || valid == null) {
      return res.json({ message: 'Token is invalid' });
    } // Check if auction already exists

    conn.query(
      'SELECT * FROM auction WHERE item_name = ? AND auctioner_id = ?',
      [item_name, auctioner_id],
      (erro, results) => {
        if (erro) {
          console.error('Error checking business name:', erro);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({
            message: 'Auction already exists. Please choose a different product to auction.',
          });
        }
        // Execute the MySQL query
        conn.query(
          `INSERT INTO auction 
      (item_name, auctionPrice, description, auction_code, auctioner_id, color, size, produc_front_images, produc_back_images, produc_side_images, started_at, ended_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item_name,
            auctionPrice,
            description,
            auction_code,
            auctioner_id,
            color,
            size,
            produc_front_images,
            produc_back_images,
            produc_side_images,
            started_at,
            ended_at,
          ],
          (err, result_final) => {
            if (err) {
              return res.json({ message: err });
            }
            notifyAllSellersOnReverseAuction({
              requestId: auction_code,
              itemName: item_name,
              targetPrice: auctionPrice,
              Id: auctioner_id,
            });

            return res.json({
              message: 'Auction Item added successful',
              data: result_final,
            });
          }
        );
      }
    );
  });
});

//add bid
merchantHub.post('/addBid', (req, res) => {
  const { price, bidder_name, bidder_uid, auction_code, store_image, approved, time } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');

  // If token is missing, return an error
  if (!token || time == null) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Check if bid already exists
    conn.query(
      'INSERT INTO bid(price,bidder_name,bidder_uid,auction_code,store_image,approved,time) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [price, bidder_name, bidder_uid, auction_code, store_image, approved, dateTime],
      (err, result) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Bid added successful', data: result });
      }
    );
  });
});

//get Bid
merchantHub.get('/getBid/:auction_code', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const auction_code = req.params.auction_code;
  const auc_code = auction_code?.split(':')[1];
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, product) => {
    if (erro || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated bids
    const sql = 'SELECT * FROM bid WHERE auction_code = ? ORDER BY time DESC';
    conn.query(sql, [auc_code], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      return res.json({
        message: 'Bids retrieved',
        data: order_row,
      });
    });
  });
});

//get storePeformance
merchantHub.post('/getStorePeformance', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const { merchant_uid } = req.body;
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM businessperformance WHERE merchant_uid=?',
      [merchant_uid],
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({
          message: 'Product performance retrieved',
          data: order_row,
        });
      }
    );
  });
});

merchantHub.post('/updateStorePerformance', (req, res) => {
  const { visitor, phone_number, whatsapp, chat, id } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Execute the MySQL query
    conn.query(
      'UPDATE businessperformance SET visitor=' +
        visitor +
        ', phone_number=' +
        phone_number +
        ', whatsapp=' +
        whatsapp +
        ', chat=' +
        chat +
        ' WHERE id=?',
      [id],
      (err, result) => {
        if (err || result == null) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//get followers merchant uid
merchantHub.get('/getFollowers/:merchant_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const merchant_uid = req.params.merchant_uid;
  const merchant_id = merchant_uid?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, valid) => {
    if (err || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query('SELECT * FROM followers WHERE merchant_uid=?', [merchant_id], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({ message: 'Follower Retrieved', data: order_row });
    });
  });
});

//search for a follower base on the buyer name
merchantHub.get('/getFollowersTxt/:buyer_name', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const buyer_name = req.params.buyer_name;
  const name = buyer_name?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query('SELECT * FROM followers WHERE buyer_name LIKE %' + name + '%', (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({ message: 'Follower Retrieved', data: order_row });
    });
  });
});

//get auction base on owner id
merchantHub.get('/getAuction/:auctioner_id', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const auctioner_id = req.params.auctioner_id;
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM auction WHERE auctioner_id=? AND active==true',
      auctioner_id,
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Retrieved', data: order_row });
      }
    );
  });
});

//get reverse auction by auctioner id
merchantHub.get('/getAllReverseAuction/:auctioner_id', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const auctioner_id = req.params.auctioner_id;
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM reverse_auction WHERE auctioner_id=? ',
      auctioner_id,
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Retrieved', data: order_row });
      }
    );
  });
});

//get all reverse auction reverse_auction
merchantHub.get('/getAllReverseAuction', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated auctions
    const sql = 'SELECT * FROM reverse_auction LIMIT ? OFFSET ?';
    conn.query(sql, [limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query('SELECT COUNT(*) as total FROM reverse_auction', (countErr, countResult) => {
        if (countErr) {
          return res.json({ message: countErr });
        }
        const total = countResult[0]?.total || 0;
        return res.json({
          message: 'Auction Item retrieved',
          data: order_row,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        });
      });
    });
  });
});

//get all active auction
merchantHub.get('/getAllAuction', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  //const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated auctions
    // Get total count for pagination info
    conn.query('SELECT COUNT(*) as total FROM auction', (countErr, countResult) => {
      if (countErr) {
        return res.json({ message: countErr });
      }
      const total = countResult[0]?.total || 0;
      if (total === 0) {
        return res.json({ message: 'No item available' });
      }
      let randomOffset = 0;
      if (total > limit) {
        // Only calculate a random offset if there are enough rows to "skip"
        randomOffset = Math.floor(Math.random() * (total - limit));
      }
      const sql = 'SELECT * FROM auction LIMIT ? OFFSET ?';
      conn.query(sql, [limit, randomOffset], (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({
          message: 'Auction Item retrieved',
          data: order_row,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        });
      });
    });
  });
});

//auctions by merchant id
merchantHub.get('/getAllAuctionByMerchantID/:merchant_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  const business_id = req.params.merchant_uid;
  const merchant_id = business_id?.split(':')[1];
  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated auctions
    const sql = 'SELECT * FROM auction WHERE auctioner_id =? LIMIT ? OFFSET ?';
    conn.query(sql, [merchant_id, limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM auction WHERE auctioner_id =?',
        [merchant_id],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: countErr });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            message: 'Auction Item retrieved',
            data: order_row,
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

//update auction status
merchantHub.post('/updateAuctionStattus', (req, res) => {
  const { auction_code } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (erro, product) => {
    if (erro || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Execute the MySQL query
    conn.query(
      'UPDATE auction SET active=false WHERE auction_code=? ',
      [auction_code],
      (err, result) => {
        if (err || result == null) {
          console.error('Error adding auctioin item:', err);

          return res.json({ message: err });
        }
        return res.json({ message: 'Auction status updated successful' });
      }
    );
  });
});

//update bid status
merchantHub.post('/updateBidStattus', (req, res) => {
  const { auction_code, bidder_uid } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product == null) {
      return res.json({ message: 'Token is required' });
    }
    // Execute the MySQL query
    conn.query(
      'UPDATE bid SET approved=true WHERE auction_code=? AND bidder_uid=? ',
      [auction_code, bidder_uid],
      (err, result) => {
        if (err || result == null) {
          console.error('Error adding auctioin item:', err);
          return res.json({ message: err });
        }
        return res.json({ message: 'Auction status updated successful' });
      }
    );
  });
});

//add product
merchantHub.post('/addProducts', async (req, res) => {
  //body parameters
  const {
    productName,
    merchant_uid,
    productDescription,
    product_price,
    SproductCategory,
    product_code,
    productQuantity,
    brand,
    status,
    time,
    color,
    produc_front_images,
    produc_back_images,
    produc_side_images,
    gender,
  } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || time == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is required' });
    }
    const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const produc_front_images1 = produc_front_images
      ? Buffer.from(produc_front_images, 'base64')
      : null;
    const produc_back_images1 = produc_back_images
      ? Buffer.from(produc_back_images, 'base64')
      : null;
    const produc_side_images1 = produc_side_images
      ? Buffer.from(produc_side_images, 'base64')
      : null;

    // Check if business name already exists
    conn.query(
      'SELECT * FROM product_model WHERE productName = ? && merchant_uid = ?',
      [productName, merchant_uid],
      (err, results) => {
        if (err) {
          console.error('Error checking business name:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({
            message: 'Business name already exists. Please choose a different name.',
          });
        }
        // Execute the MySQL query
        conn.query(
          'INSERT INTO product_model (productName,merchant_uid,productDescription,product_price,SproductCategory,product_code,productQuantity,brand,status,time,color,produc_front_images,produc_back_images,produc_side_images) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?,?, ?, ?,?)',
          [
            productName,
            merchant_uid,
            productDescription,
            product_price,
            SproductCategory,
            product_code,
            productQuantity,
            brand,
            status,
            dateTime,
            color,
            produc_front_images1,
            produc_back_images1,
            produc_side_images1,
          ],
          async (err, result) => {
            if (err || result == null) {
              return res.json({ message: err });
            }
            console.log(gender);

            if (sub_list_of_Art_Handmade.includes(SproductCategory)) {
              await sendStockNotification(
                product_code,
                'art',
                `${productName} ${brand} Status ${status}`,
                productDescription
              );

              /* await syncToGoogleMerchant(
                merchant_uid,
                `${productName} ${brand} Status ${status}`,
                product_code,
                productDescription,
                product_price,
                productQuantity,
                brand,
                status,
                'art',
                color,
                null,
                gender
              );*/
            }
            if (sub_list_of_electronics.includes(SproductCategory)) {
              await sendStockNotification(
                product_code,
                'electronics',
                `${productName} ${brand} Status ${status}`,
                productDescription
              );

              /* await syncToGoogleMerchant(
                merchant_uid,
                `${productName} ${brand} Status ${status}`,
                product_code,
                productDescription,
                product_price,
                productQuantity,
                brand,
                status,
                'electronics',
                color,
                null,
                gender
              );*/
            }
            if (sub_list_of_Musical_Instruments.includes(SproductCategory)) {
              await sendStockNotification(
                product_code,
                'instruments',
                `${productName} ${brand} Status ${status}`,
                productDescription
              );

              /* await syncToGoogleMerchant(
                merchant_uid,
                `${productName} ${brand} Status ${status}`,
                product_code,
                productDescription,
                product_price,
                productQuantity,
                brand,
                status,
                'instruments',
                color,
                null,
                gender
              );*/
            }
            if (sub_list_of_Sports_Outdoors.includes(SproductCategory)) {
              await sendStockNotification(
                product_code,
                'outdoor',
                `${productName} ${brand} Status ${status}`,
                productDescription
              );

              /* await syncToGoogleMerchant(
                merchant_uid,
                `${productName} ${brand} Status ${status}`,
                product_code,
                productDescription,
                product_price,
                productQuantity,
                brand,
                status,
                'outdoor',
                color,
                null,
                gender
              );*/
            }
            if (sub_list_of_fashion.includes(SproductCategory)) {
              await sendStockNotification(
                product_code,
                'fashion',
                `${productName} ${brand} Status ${status}`,
                productDescription
              );

              /* await syncToGoogleMerchant(
                merchant_uid,
                `${productName} ${brand} Status ${status}`,
                product_code,
                productDescription,
                product_price,
                productQuantity,
                brand,
                status,
                'fashion',
                color,
                null,
                gender
              );*/
            }
            if (sub_list_of_Beauty_Health.includes(SproductCategory)) {
              await sendStockNotification(
                product_code,
                'beauty',
                `${productName} ${brand} Status ${status}`,
                productDescription
              );

              /* await syncToGoogleMerchant(
                merchant_uid,
                `${productName} ${brand} Status ${status}`,
                product_code,
                productDescription,
                product_price,
                productQuantity,
                brand,
                status,
                'beauty',
                color,
                null,
                gender
              );*/
            }
            if (sub_list_of_Home_Garden.includes(SproductCategory)) {
              await sendStockNotification(
                product_code,
                'home',
                `${productName} ${brand} Status ${status}`,
                productDescription
              );

              /* await syncToGoogleMerchant(
                merchant_uid,
                `${productName} ${brand} Status ${status}`,
                product_code,
                productDescription,
                product_price,
                productQuantity,
                brand,
                status,
                'home',
                color,
                null,
                gender
              );*/
            }
            return res.json({ message: 'Item added' });
          }
        );
      }
    );
  });
});
//add product images
merchantHub.post('/addProducts_image', (req, res) => {
  //body parameters
  const {
    merchant_uid_ID,
    product_code,
    produc_front_images,
    produc_back_images,
    produc_side_images,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (errxc, result) => {
    if (errxc || result == null) {
      return res.json({ message: 'invalid token' });
    }
    // Execute the MySQL query
    conn.query(
      'INSERT INTO product_images(merchant_uid,product_code,produc_front_images,produc_back_images,produc_side_images) VALUES (?, ?, ?, ?, ?)',
      [merchant_uid_ID, product_code, produc_front_images, produc_back_images, produc_side_images],
      (err, result) => {
        if (err || result == null) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//add order endpoint

//add delivery
merchantHub.post('/addOrdersAddress', (req, res) => {
  //body parameters
  const {
    date,
    user_name,
    address,
    countryCode,
    phone,
    userId,
    orderID,
    country,
    city,
    defaultaddress,
  } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');

  // If token is missing, return an error
  if (!token || date == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Invalid Token' });
    }
    conn.query(
      'SELECT * FROM delivery WHERE orderID = ? AND user_name = ? AND address = ? AND city = ? AND country = ? AND phone = ?',
      [orderID, user_name, address, city, country, phone],
      (err, results) => {
        if (err) {
          console.error('Error checking delivery address:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({
            message: 'This delivery address already exists! Change the address and try again! ',
          });
        }

        conn.query(
          'INSERT INTO delivery(time,user_name,address,countryCode,phone,userId,orderID,country,city,defaultaddress) VALUES ( ?, ?, ?, ?, ?, ?, ?, ?, ?,?)',
          [
            dateTime,
            user_name,
            address,
            countryCode,
            phone,
            userId,
            orderID,
            country,
            city,
            defaultaddress,
          ],
          (err, result) => {
            if (err || result == null) {
              return res.json({ message: err });
            }
            return res.json({ message: 'added' });
          }
        );
      }
    );
  });
});

//add offline purchase
merchantHub.post('/addOfflineOrders', async (req, res) => {
  const { orderID, user_id, items } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, async (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Invalid Token' });
    }
    // Group items by business
    const grouped = items.reduce((acc, item) => {
      if (!acc[item.merchant_uid]) acc[item.merchant_uid] = [];
      acc[item.merchant_uid].push(item);
      return acc;
    }, {});

    const grandTotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
    // 1️⃣ Create Parent Order
    const parentResult = await runQuery(
      'INSERT INTO parent_orders(user_id, total_amount, payment_status,reference) VALUES (?, ?, ?,?)',
      [user_id, grandTotal, 'paid', orderID]
    );
    const parentOrderId = parentResult.insertId;

    // 2️⃣ Create Child Orders and Items
    for (const [businessId, businessItems] of Object.entries(grouped)) {
      const subTotal = businessItems.reduce((t, i) => t + i.price * i.quantity, 0);
      const orderResult = await runQuery(
        'INSERT INTO orders(parent_order_id, merchant_uid, total_amount, status,user_id) VALUES (?, ?, ?, ?, ?)',
        [parentOrderId, businessId, subTotal, 'delivered', user_id]
      );
      const merchantOrderId = orderResult.insertId;

      const subs = await runQuery(`SELECT * FROM businesses WHERE merchant_uid=?`, [businessId]);
      const total = subTotal;
      const serviceFee = total * 0.06;
      // Otherwise, return normal response
      console.warn('subs[0]', subs[0]);
      conn.query(
        'INSERT INTO businesstransaction(merchant_uid,merchantName,merchantEmail,accountNumber,country,phone,amount,transaction_type,recipient_Id,date,status) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        [
          businessId,
          subs[0].business_name,
          subs[0].merchant_email,
          subs[0].paymentAuthorizationUrl,
          subs[0].business_country,
          subs[0].business_phone_number,
          subTotal - serviceFee,
          'Order',
          orderID,
          new Date().toISOString().slice(0, 19).replace('T', ' '),
          'paid',
        ]
      );

      const itemValues = businessItems.map((i) => [
        merchantOrderId,
        i.product_code,
        i.productName,
        i.quantity,
        i.price,
        i.itemSize,
        i.itemColor,
        i.produc_front_images,
        i.produc_side_images,
        i.produc_back_images,
        i.agentCode,
      ]);
      conn.query(
        'INSERT INTO order_product_model(merchantOrderId, product_code, productName, quantity, price,itemSize,itemColor,produc_front_images,produc_side_images,produc_back_images,agentCode) VALUES ?',
        [itemValues],
        (err, result) => {
          if (err || result == null) {
            console.log(err);

            return res.json({ message: err });
          }
          console.log('Offline Order added');
          //let merchant_uid = businessId;

          return res.json({ message: 'Order added' });
        }
      );
    }
  });
});

//add product

merchantHub.post('/addOrders', async (req, res) => {
  const { orderID, user_id, items } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, async (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Invalid Token' });
    }
    // Group items by business
    const grouped = items.reduce((acc, item) => {
      if (!acc[item.merchant_uid]) acc[item.merchant_uid] = [];
      acc[item.merchant_uid].push(item);
      return acc;
    }, {});

    const grandTotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
    // 1️⃣ Create Parent Order
    const parentResult = await runQuery(
      'INSERT INTO parent_orders(user_id, total_amount, payment_status,reference) VALUES (?, ?, ?,?)',
      [user_id, grandTotal, 'pending', orderID]
    );
    const parentOrderId = parentResult.insertId;

    // 2️⃣ Create Child Orders and Items
    for (const [businessId, businessItems] of Object.entries(grouped)) {
      const subTotal = businessItems.reduce((t, i) => t + i.price * i.quantity, 0);
      const orderResult = await runQuery(
        'INSERT INTO orders(parent_order_id, merchant_uid, total_amount, status,user_id) VALUES (?, ?, ?, ?, ?)',
        [parentOrderId, businessId, subTotal, 'pending', user_id]
      );
      const merchantOrderId = orderResult.insertId;

      const subs = await runQuery(`SELECT * FROM businesses WHERE merchant_uid=?`, [businessId]);
      const deliveryFee = (8 / 100) * subTotal;
      const total = deliveryFee + subTotal;
      const serviceFee = total * 0.06;

      // Otherwise, return normal response
      console.warn('subs[0]', subs[0]);
      conn.query(
        'INSERT INTO businesstransaction(merchant_uid,merchantName,merchantEmail,accountNumber,country,phone,amount,transaction_type,recipient_Id,date,status) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        [
          businessId,
          subs[0].business_name,
          subs[0].merchant_email,
          subs[0].paymentAuthorizationUrl,
          subs[0].business_country,
          subs[0].business_phone_number,
          total - serviceFee,
          'Order',
          orderID,
          new Date().toISOString().slice(0, 19).replace('T', ' '),
          'escrow',
        ]
      );

      const itemValues = businessItems.map((i) => [
        merchantOrderId,
        i.product_code,
        i.productName,
        i.quantity,
        i.price,
        i.itemSize,
        i.itemColor,
        i.produc_front_images,
        i.produc_side_images,
        i.produc_back_images,
        i.agentCode,
      ]);
      conn.query(
        'INSERT INTO order_product_model(merchantOrderId, product_code, productName, quantity, price,itemSize,itemColor,produc_front_images,produc_side_images,produc_back_images,agentCode) VALUES ?',
        [itemValues],
        (err, result) => {
          if (err || result == null) {
            console.log(err);

            return res.json({ message: err });
          }
          console.log('Order added');
          //let merchant_uid = businessId;

          return res.json({ message: 'Order added' });
        }
      );
    }
  });
});

//get last admin chat
merchantHub.post('/getRecentChat', async (req, res) => {
  const { userId } = req.body;

  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, async (erro, product___d) => {
    if (erro || product___d == null) {
      return res.json({ message: 'Token is invalid' });
    }
    const sql = `SELECT c.* FROM chat c INNER JOIN( SELECT sender,max(timestamp) AS latest_date FROM chat WHERE receiver=? GROUP BY sender ) m ON c.sender=m.sender AND c.timestamp=m.latest_date WHERE receiver=? GROUP BY c.sender ORDER BY c.timestamp`;
    const response = await runQuery(sql, [userId]);
    if (!response || response.length === 0) {
      return res.status(404).json({ message: 'No message found ' });
    }

    return res.json({
      message: 'Retrived',
      data: response,
    });
  });
});
//getting order for admin bookings
merchantHub.get('/getAdminOrder', async (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, async (erro, product___d) => {
    if (erro || product___d == null) {
      return res.json({ message: 'Token is invalid' });
    }
    //before businesses can view this order
    //i have to make sure the payment for the order is successfull
    //if successful, return the order grouped my mechantorderid
    const merchantOder2 = await runQuery(`SELECT * FROM orders`);
    if (!merchantOder2 || merchantOder2.length === 0) {
      return res.status(404).json({ message: 'No orders found for this merchant' });
    }

    let data = [];
    for (const merchantOder of merchantOder2) {
      const parentOrderPaymentValidation = await runQuery(
        `SELECT * FROM parent_orders WHERE id=?`,
        [merchantOder.parent_order_id]
      );
      if (parentOrderPaymentValidation[0].payment_status == 'paid') {
        console.warn('order id ', merchantOder.id);
        const orders = await runQuery(
          `SELECT * FROM order_product_model WHERE merchantOrderId = ?`,
          [merchantOder.id]
        );
        const mme = await runQuery(
          `SELECT * FROM businesstransaction WHERE recipient_Id = ? ORDER BY date DESC`,
          [parentOrderPaymentValidation[0].reference]
        );

        let items = [];
        if (orders.length > 0) {
          //const total_product_quantity = orders.reduce((t, i) => t + i.quantity, 0);
          for (const orders_ of orders) {
            items.push({
              product_code: orders_.product_code,
              product_name: orders_.productName,
              product_price: orders_.price,
              product_quantity: orders_.quantity,
              color: orders_.itemColor,
              size: orders_.itemSize,
              produc_front_images: orders_.produc_front_images,
              produc_back_images: orders_.produc_back_images,
              produc_side_images: orders_.produc_side_images,
            });
          }
          //final data
          data.push({
            items,
            parentOrderId: parentOrderPaymentValidation[0].id,
            subTotal: merchantOder.total_amount,
            total_product_quantity: orders.reduce((t, i) => t + i.quantity, 0),
            user_id: merchantOder.user_id,
            merchant_uid: merchantOder.merchant_uid,
            status: merchantOder.status,
            reference: parentOrderPaymentValidation[0].reference,
            date: mme[0].date,
          });
        }
      }
    }
    console.warn(data);
    return res.json({
      message: 'order retrieved successfully',
      data: data,
    });
  });
});

//getting withdrawal request adminWithdrawalRequests
merchantHub.get('/getAdminWithdrawalRequests', async (req, res) => {
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, async (erro, product___d) => {
    if (erro || product___d == null) {
      return res.json({ message: 'Token is invalid' });
    }
    const [withdrawalRequests] = await runQuery(
      `SELECT COUNT(*) AS total FROM adminWithdrawalRequests WHERE status =?`,
      ['pending']
    );
    if (!withdrawalRequests[0].total || withdrawalRequests[0].total === 0) {
      return res.status(404).json({ message: 'No withdrawal requests found' });
    }
    return res.json({
      message: 'Retrieved',
      data: withdrawalRequests[0].total,
    });
  });
});
// merchant getting orders endpoint using thier merhant id or business

merchantHub.get('/getOrder/:merchant_uid', async (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  const business_id = req.params.merchant_uid;
  const business_id2 = business_id?.split(':')[1];
  console.log(business_id2);

  //getting store is
  //verifying the user token

  jwt.verify(token, process.env.SERVER_KEY, async (erro, product___d) => {
    if (erro || product___d == null) {
      return res.json({ message: 'Token is invalid' });
    }
    //before businesses can view this order
    //i have to make sure the payment for the order is successfull
    //if successful, return the order grouped my mechantorderid
    const merchantOder2 = await runQuery(`SELECT * FROM orders WHERE merchant_uid=?`, [
      business_id2,
    ]);
    if (!merchantOder2 || merchantOder2.length === 0) {
      return res.status(404).json({ message: 'No orders found for this merchant' });
    }

    let data = [];
    for (const merchantOder of merchantOder2) {
      const parentOrderPaymentValidation = await runQuery(
        `SELECT * FROM parent_orders WHERE id=?`,
        [merchantOder.parent_order_id]
      );
      if (parentOrderPaymentValidation[0].payment_status == 'paid') {
        console.warn('order id ', merchantOder.id);
        const orders = await runQuery(
          `SELECT * FROM order_product_model WHERE merchantOrderId = ?`,
          [merchantOder.id]
        );
        const mme = await runQuery(
          `SELECT * FROM businesstransaction WHERE recipient_Id = ? ORDER BY date DESC`,
          [parentOrderPaymentValidation[0].reference]
        );

        let items = [];
        if (orders.length > 0) {
          //const total_product_quantity = orders.reduce((t, i) => t + i.quantity, 0);
          for (const orders_ of orders) {
            items.push({
              product_code: orders_.product_code,
              product_name: orders_.productName,
              product_price: orders_.price,
              product_quantity: orders_.quantity,
              color: orders_.itemColor,
              size: orders_.itemSize,
              produc_front_images: orders_.produc_front_images,
              produc_back_images: orders_.produc_back_images,
              produc_side_images: orders_.produc_side_images,
            });
          }
          //final data
          data.push({
            items,
            parentOrderId: parentOrderPaymentValidation[0].id,
            subTotal: merchantOder.total_amount,
            total_product_quantity: orders.reduce((t, i) => t + i.quantity, 0),
            user_id: merchantOder.user_id,
            merchant_uid: merchantOder.merchant_uid,
            status: merchantOder.status,
            reference: parentOrderPaymentValidation[0].reference,
            date: mme[0].date,
          });
        }
      }
    }
    console.warn(data);
    return res.json({
      message: 'order retrieved successfully',
      data: data,
    });
  });
});

//get order status using orderId
merchantHub.post('/getOrderStatus', (req, res) => {
  const { orderID, merchant_uid } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM orderstatus WHERE orderID=? AND merchant_uid=?',
      [orderID, merchant_uid],
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }

        return res.json({
          message: 'order retrieved successfully',
          data: order_row,
        });
      }
    );
  });
});

//get pending order
merchantHub.post('/getOrderStatusPending', (req, res) => {
  const { status, merchant_uid } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM orderstatus WHERE Status=? AND merchant_uid=?',
      [status, merchant_uid],
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({
          message: 'order retrieved successfully',
          data: order_row,
        });
      }
    );
  });
});
//update order status using orderId
merchantHub.post('/updateOrderStatus', (req, res) => {
  //body
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  const { orderID, status, merchant_uid, merchant_order_id } = req.body;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, product) => {
    if (erro || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    let sql;
    status != 'delivered'
      ? (sql = 'UPDATE orders SET status=? WHERE parent_order_id=? AND merchant_uid=?')
      : (sql =
          'UPDATE orders SET status=?, delivery_date =? WHERE parent_order_id=? AND merchant_uid=?');

    conn.query(
      sql,
      status == 'delivered'
        ? [
            status,
            new Date().toISOString().slice(0, 19).replace('T', ' '),
            merchant_order_id,
            merchant_uid,
          ]
        : [status, merchant_order_id, merchant_uid],
      (err, order_row) => {
        if (err || order_row.affectedRows === 0) {
          return res.json({ message: err });
        }
        if (status === 'cancelled') {
          const result = handleCommissionRefund(orderID);
          console.log(result);
        }
        if (status == 'delivered') {
          updateAgentCommissionStatus(orderID, 'paid');
        }
        if (status == 'accepted') {
          updateAgentCommissionStatus(orderID, 'pending');
        }

        return res.json({ message: 'Update successfully make' });
      }
    );
  });
});

//get order delivery address
merchantHub.get('/getOrderDeliveryUser/:userId', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const userId = req.params.userId;
  const id = userId?.split(':')[1];
  console.warn(id);
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, product) => {
    if (erro || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query('SELECT * FROM delivery WHERE userId = ? ', [id], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({ message: 'Retrieved!', data: order_row });
    });
  });
});

//get order delivery address
merchantHub.get('/getDefaultOrderDeliveryUser/:userId', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const userId = req.params.userId;
  const id = userId?.split(':')[1];
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, product) => {
    if (erro || product == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM delivery WHERE  userId=? AND defaultaddress=?',
      [id, 'Yes'],
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Retrieved!', data: order_row });
      }
    );
  });
});
merchantHub.post('/getOrderDelivery', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  const { orerID } = req.body;
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, product) => {
    if (erro || product == null) {
      console.log(erro);
      return res.json({ message: 'Token is invalid' });
    }
    conn.query('SELECT * FROM delivery WHERE orderID=? ', [orerID], (err, order_row) => {
      if (err) {
        console.log(err);
        return res.json({ message: err });
      }
      console.log(order_row);

      return res.json({ message: 'Retrieved', data: order_row });
    });
  });
});
//get transaction for admin
//getting withdrawal request adminWithdrawalRequests
merchantHub.get('/getAdminTransactions', async (req, res) => {
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, async (erro, product___d) => {
    if (erro || product___d == null) {
      return res.json({ message: 'Token is invalid' });
    }
    const withdrawalRequests = await runQuery(
      `SELECT *  FROM adminWithdrawalRequests ORDER BY created_at DESC`
    );
    if (!withdrawalRequests || withdrawalRequests.length === 0) {
      return res.status(404).json({ message: 'No withdrawal requests found' });
    }
    return res.json({
      message: 'Withdrawal requests retrieved successfully',
      data: withdrawalRequests,
    });
  });
});
//get products for ads
merchantHub.get('/getProductAds/:merchant_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const merchant_uidE = req.params.merchant_uid;
  const merchant_uid = merchant_uidE?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated food items "${val?['_land_size']} at ${val?['_land_location']}"
    const globalSearchQuery = `
    SELECT productName AS name, 
    product_code,
    product_price AS price,
    produc_front_images,
    produc_back_images,
    produc_side_images FROM product_model WHERE merchant_uid = ? 
    UNION ALL
    SELECT CONCAT(land_size, ' at ', land_location) AS name, 
    product_code,
    landPrice AS price,
    produc_front_images,
    produc_back_images,
    produc_side_images FROM land_model WHERE merchant_uid = ?
    UNION ALL
    SELECT CONCAT(roomLocation, ' - ', roomType) AS name,
    product_code,
    product_price AS price,
    produc_front_images,
    produc_back_images,
    produc_side_images FROM room_model WHERE merchant_uid = ?
    UNION ALL
    SELECT productName AS name,
    product_code,
    product_price AS price,
    produc_front_images,produc_back_images,produc_side_images FROM food_model WHERE merchant_uid = ? 
    UNION ALL
    SELECT CONCAT(model, ' ', brand) AS name,product_code,product_price AS price ,produc_front_images,produc_back_images,produc_side_images FROM vehicle_model WHERE merchant_uid = ? 
    UNION ALL
    SELECT CONCAT(model, ' ', brand) AS name,product_code,product_price AS price,produc_front_images,produc_back_images,produc_side_images FROM phone_and_tablet_model WHERE merchant_uid = ? 
    LIMIT ?
	OFFSET ?
  `;
    const params = [
      merchant_uid,
      merchant_uid,
      merchant_uid,
      merchant_uid,
      merchant_uid,
      merchant_uid,
      limit,
      offset,
    ];
    conn.query(globalSearchQuery, params, (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      return res.json({
        data: order_row,
        message: 'Data retrieved',
        pagination: {
          page,
          limit,
        },
      });
    });
  });
});

//add products
merchantHub.post('/addPorducts', async (req, res) => {
  const {
    productName,
    merchant_uid,
    productDescription,
    product_price,
    SproductCategory,
    product_code,
    productQuantity,
    brand,
    status,
    time,
    produc_front_images,
    produc_back_images,
    produc_side_images,
  } = req.body;
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || time == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is required' });
    }
    //const imageData = fs.readFileSync(business_owner_id_image);
    //const base64Image = imageData.toString('base64');

    const produc_front_images1 = produc_front_images
      ? Buffer.from(produc_front_images, 'base64')
      : null;
    const produc_back_images1 = produc_back_images
      ? Buffer.from(produc_back_images, 'base64')
      : null;
    const produc_side_images1 = produc_side_images
      ? Buffer.from(produc_side_images, 'base64')
      : null;
    // Execute the MySQL query
    conn.query(
      'INSERT INTO product_model ( productName,merchant_uid,productDescription,product_price,SproductCategory,product_code,productQuantity,brand,status,time,produc_front_images,produc_back_images,produc_side_images) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        productName,
        merchant_uid,
        productDescription,
        product_price,
        SproductCategory,
        product_code,
        productQuantity,
        brand,
        status,
        dateTime,
        produc_front_images1,
        produc_back_images1,
        produc_side_images1,
      ],
      (err, result) => {
        if (err) {
          console.error('Error executing query:', err);
          return res.json({ message: err });
        }
        console.log('Insert successful:', result);

        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//add products images
merchantHub.post('/addOrderStatus', (req, res) => {
  const { orderID, merchant_uid, status } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Token is required' });
    }
    conn.query(
      'INSERT INTO orderstatus(orderID,merchant_uid,status) VALUES (?, ?, ?)',
      [orderID, merchant_uid, status],
      (err, result) => {
        if (err || result == null) {
          return res.json({ message: err });
        }
        return res.json({ message: 'added' });
      }
    );
  });
});

//add products colors
merchantHub.post('/addPorductColor', async (req, res) => {
  const { merchant_uid, product_code, color } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || merchant_uid == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, merchant_uid) => {
    if (err) {
      return res.json({ message: 'Token is required' });
    }
    //const imageData = fs.readFileSync(business_owner_id_image);
    //const base64Image = imageData.toString('base64');
    // Execute the MySQL query
    conn.query(
      'INSERT INTO product_colors ( merchant_uid,product_code,color) VALUES (?, ?, ?)',
      [merchant_uid, product_code, color],
      (err, result) => {
        if (err) {
          console.error('Error executing query:', err);
          return res.json({ message: err });
        }
        console.log('Insert successful:', result);

        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//add products sizes
merchantHub.post('/addPorductSize', async (req, res) => {
  const { merchant_uid, product_code, sizes } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is required' });
    }
    // Execute the MySQL query
    conn.query(
      'INSERT INTO product_sizes ( merchant_uid,product_code,sizes) VALUES (?, ?, ?)',
      [merchant_uid, product_code, sizes],
      (err, result) => {
        if (err) {
          console.error('Error executing query:', err);
          return res.json({ message: err });
        }
        console.log('Insert successful:', result);

        return res.json({ message: 'Insert successful' });
      }
    );
  });
});
//add food
merchantHub.post('/addFood', async (req, res) => {
  const {
    productName,
    merchant_uid,
    productDescription,
    product_price,
    SproductCategory,
    product_code,
    time,
    produc_front_images,
    produc_back_images,
    produc_side_images,
  } = req.body;
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || time == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, resultx) => {
    if (err || resultx == null) {
      return res.json({ message: 'Invalid token' });
    }
    const produc_front_images1 = produc_front_images
      ? Buffer.from(produc_front_images, 'base64')
      : null;
    const produc_back_images1 = produc_back_images
      ? Buffer.from(produc_back_images, 'base64')
      : null;
    const produc_side_images1 = produc_side_images
      ? Buffer.from(produc_side_images, 'base64')
      : null;
    // Execute the MySQL query
    conn.query(
      'INSERT INTO food_model( productName,merchant_uid,productDescription,product_price,SproductCategory,product_code,time,produc_front_images,produc_back_images,produc_side_images) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        productName,
        merchant_uid,
        productDescription,
        product_price,
        SproductCategory,
        product_code,
        dateTime,
        produc_front_images1,
        produc_back_images1,
        produc_side_images1,
      ],
      async (err, result) => {
        if (err || result == null) {
          console.error('Error executing query:', err);
          return res.json({ message: err });
        }
        await sendStockNotification(product_code, 'food', `${productName}  `, productDescription);

        /*  await syncToGoogleMerchant(
          merchant_uid,
          `${productName} `,
          product_code,
          productDescription,
          product_price,
          100,
          productName,
          status,
          'food',
          null,
          null,
          null
        );*/

        return res.json({ message: 'Insert successful' });
      }
    );
  });
});
//get food
merchantHub.get('/getFood/:merchant_uid', async (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const merchant_uid2 = req.params.merchant_uid;
  const merchant_uid = merchant_uid2?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated food items
    const sql = 'SELECT * FROM food_model WHERE merchant_uid=? ORDER BY time DESC LIMIT ? OFFSET ?';
    conn.query(sql, [merchant_uid, limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM food_model WHERE merchant_uid=?',
        [merchant_uid],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: countErr });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            data: order_row,
            message: 'Data retrieved',
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

//add vehicle
merchantHub.post('/addVehicle', async (req, res) => {
  const {
    merchant_uid,
    productDescription,
    product_price,
    SproductCategory,
    product_code,
    productQuantity,
    brand,
    Condition,
    model,
    year_manufactured,
    color,
    Transmition,
    selectedfuel,
    selectedDriveTrain,
    Seat,
    Cylinders,
    Engine_size,
    Horsepower,
    time,
    produc_front_images,
    produc_back_images,
    produc_side_images,
  } = req.body;
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || time == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    const produc_front_images1 = produc_front_images
      ? Buffer.from(produc_front_images, 'base64')
      : null;
    const produc_back_images1 = produc_back_images
      ? Buffer.from(produc_back_images, 'base64')
      : null;
    const produc_side_images1 = produc_side_images
      ? Buffer.from(produc_side_images, 'base64')
      : null;

    // Execute the MySQL query
    conn.query(
      'INSERT INTO vehicle_model ( merchant_uid,productDescription,product_price,SproductCategory,product_code,productQuantity,brand,status,model,year_manufactured,color,Transmition,selectedfuel,selectedDriveTrain,Seat,Cylinders,Engine_size,Horsepower,time,produc_front_images,produc_back_images,produc_side_images) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        merchant_uid,
        productDescription,
        product_price,
        SproductCategory,
        product_code,
        productQuantity,
        brand,
        Condition,
        model,
        year_manufactured,
        color,
        Transmition,
        selectedfuel,
        selectedDriveTrain,
        Seat,
        Cylinders,
        Engine_size,
        Horsepower,
        dateTime,
        produc_front_images1,
        produc_back_images1,
        produc_side_images1,
      ],
      async (err, result) => {
        if (err || result == null) {
          console.error('Error executing query:', err);
          return res.json({ message: err });
        }
        await sendStockNotification(
          product_code,
          'vehicle',
          `${brand} ${model} Status ${Condition}`,
          productDescription
        );

        /* await syncToGoogleMerchant(
          merchant_uid,
          `${brand} ${model} Status ${Condition}`,
          product_code,
          productDescription,
          product_price,
          productQuantity,
          brand,
          Condition,
          'vehicle',
          color,
          null,
          null
        );*/

        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//get vehicle
merchantHub.get('/getVehicle/:merchant_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const merchant_uid2 = req.params.merchant_uid;
  const merchant_uid = merchant_uid2?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated vehicle items
    const sql =
      'SELECT * FROM vehicle_model WHERE merchant_uid=? ORDER BY time DESC LIMIT ? OFFSET ?';
    conn.query(sql, [merchant_uid, limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM vehicle_model WHERE merchant_uid=?',
        [merchant_uid],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: countErr });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            data: order_row,
            message: 'Data retrieved',
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

//add phones
merchantHub.post('/addPhones', async (req, res) => {
  const {
    merchant_uid_ID,
    productDescription,
    product_price,
    SproductCategory,
    product_code,
    productQuantity,
    brand,
    status,
    model,
    selectedCat,
    color,
    Screen_size,
    RAM,
    internal_Storage,
    os,
    Resolution,
    SIM,
    card_Slot,
    selfie_camera,
    main_camera,
    Battery,
    Features,
    time,
    produc_front_images,
    produc_back_images,
    produc_side_images,
  } = req.body;
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || time == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    const produc_front_images1 = produc_front_images
      ? Buffer.from(produc_front_images, 'base64')
      : null;
    const produc_back_images1 = produc_back_images
      ? Buffer.from(produc_back_images, 'base64')
      : null;
    const produc_side_images1 = produc_side_images
      ? Buffer.from(produc_side_images, 'base64')
      : null;
    // Execute the MySQL query
    conn.query(
      'INSERT INTO phone_and_tablet_model(merchant_uid,productDescription,product_price,SproductCategory,product_code,productQuantity,brand,status,model,selectedCat,color,Screen_size,RAM,internal_Storage,os,Resolution,SIM,card_Slot,selfie_camera,main_camera,Battery,Features,time,produc_front_images,produc_back_images,produc_side_images) VALUES ( ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,  ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        merchant_uid_ID,
        productDescription,
        product_price,
        SproductCategory,
        product_code,
        productQuantity,
        brand,
        status,
        model,
        selectedCat,
        color,
        Screen_size,
        RAM,
        internal_Storage,
        os,
        Resolution,
        SIM,
        card_Slot,
        selfie_camera,
        main_camera,
        Battery,
        Features,
        dateTime,
        produc_front_images1,
        produc_back_images1,
        produc_side_images1,
      ],
      async (err, result) => {
        if (err || result == null) {
          return res.json({ message: err });
        }
        await sendStockNotification(
          product_code,
          'phone',
          `${brand} ${model} ${internal_Storage}GB ${RAM}GB RAM  ${status} `,
          productDescription
        );

        /*  await syncToGoogleMerchant(
          merchant_uid_ID,
          `${brand} ${model} ${internal_Storage}GB ${RAM}GB RAM  ${status} `,
          product_code,
          productDescription,
          product_price,
          productQuantity,
          brand,
          status,
          'phone',
          color,
          null,
          null
        );*/

        return res.json({ message: 'Insert successful' });
      }
    );
  });
});
//get phone
merchantHub.get('/getPhone/:merchant_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const merchant_uidX = req.params.merchant_uid;
  const uid = merchant_uidX?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated phone items
    const sql =
      'SELECT * FROM phone_and_tablet_model WHERE merchant_uid = ? ORDER BY time DESC LIMIT ? OFFSET ?';
    conn.query(sql, [uid, limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM phone_and_tablet_model WHERE merchant_uid = ?',
        [uid],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: countErr });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            data: order_row,
            message: 'Data retrieved',
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

//add phone image
merchantHub.post('/addPhoneImage', (req, res) => {
  const { merchant_uid, product_code, product_images } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is required' });
    }
    const imageData = fs.readFileSync(product_images);
    const base64Image = imageData.toString('base64');
    // Execute the MySQL query
    conn.query(
      'INSERT INTO phone_and_tablet_model_image ( merchant_uid,product_code,product_images) VALUES (?, ?, ?)',
      [merchant_uid, product_code, base64Image],
      (err, result) => {
        if (err || result == null) {
          console.error('Error executing query:', err);
          return res.json({ message: err });
        }
        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//add land
merchantHub.post('/addLand', async (req, res) => {
  const {
    land_size,
    merchant_uid,
    land_location,
    landDescription,
    landPrice,
    SproductCategory,
    product_code,
    time,
    produc_front_images,
    produc_back_images,
    produc_side_images,
  } = req.body;
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || time == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Invalid token' });
    }
    const produc_front_images1 = produc_front_images
      ? Buffer.from(produc_front_images, 'base64')
      : null;
    const produc_back_images1 = produc_back_images
      ? Buffer.from(produc_back_images, 'base64')
      : null;
    const produc_side_images1 = produc_side_images
      ? Buffer.from(produc_side_images, 'base64')
      : null;
    // Execute the MySQL query
    conn.query(
      'INSERT INTO land_model ( merchant_uid,land_location,landDescription,landPrice,SproductCategory,product_code,time,land_size,produc_front_images,produc_back_images,produc_side_images) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        merchant_uid,
        land_location,
        landDescription,
        landPrice,
        SproductCategory,
        product_code,
        dateTime,
        land_size,
        produc_front_images1,
        produc_back_images1,
        produc_side_images1,
      ],
      async (err, result) => {
        if (err || result == null) {
          console.error('Error executing query:', err);
          return res.json({ message: err });
        }
        await sendStockNotification(
          product_code,
          'land',
          `${land_size}  ${land_location}`,
          landDescription
        );

        /*    await syncToGoogleMerchant(
          merchant_uid,
          `${land_size}  ${land_location}`,
          product_code,
          landDescription,
          landPrice,
          100,
          'Land',
          status,
          'land',
          null,
          null,
          null
        ); */

        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//get land
merchantHub.get('/getLand/:merchant_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const merchant_uid2 = req.params.merchant_uid;
  const merchant_uid = merchant_uid2?.split(':')[1];
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated land items
    const sql = 'SELECT * FROM land_model WHERE merchant_uid=? ORDER BY time DESC LIMIT ? OFFSET ?';
    conn.query(sql, [merchant_uid, limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM land_model WHERE merchant_uid=?',
        [merchant_uid],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: countErr });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            data: order_row,
            message: 'Data retrieved',
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

//get land
merchantHub.get('/getIand/:product_code', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const product_code = req.params.product_code;
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product.affectedRows === 0) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query('SELECT * FROM land_model WHERE product_code=? ', product_code, (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({ data: order_row });
    });
  });
});

//add room
merchantHub.post('/addRoom', async (req, res) => {
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const {
    roomType,
    room_location,
    merchant_uid,
    roomDescription,
    roomPrice,
    SproductCategory,
    product_code,
    time,
    produc_front_images,
    produc_back_images,
    produc_side_images,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || time == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    console.log('Token verification result:', err, result);
    if (err || result == null) {
      return res.json({ message: 'Token is required' });
    }
    const produc_front_images1 = produc_front_images
      ? Buffer.from(produc_front_images, 'base64')
      : null;
    const produc_back_images1 = produc_back_images
      ? Buffer.from(produc_back_images, 'base64')
      : null;
    const produc_side_images1 = produc_side_images
      ? Buffer.from(produc_side_images, 'base64')
      : null;
    // Execute the MySQL query
    conn.query(
      'INSERT INTO room_model(roomLocation,merchant_uid,productDescription,product_price,SproductCategory,product_code,time,roomType,produc_front_images,produc_back_images,produc_side_images) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        room_location,
        merchant_uid,
        roomDescription,
        roomPrice,
        SproductCategory,
        product_code,
        dateTime,
        roomType,
        produc_front_images1,
        produc_back_images1,
        produc_side_images1,
      ],
      async (err, result) => {
        console.log('Db error:', err, result);

        if (err || result.affectedRows === 0) {
          return res.json({ message: err });
        }
        await sendStockNotification(
          product_code,
          'room',
          `${roomType} at ${room_location} available for rent`,
          roomDescription
        );

        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//get room
merchantHub.get('/getRoom/:merchant_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const merchant_uidX = req.params.merchant_uid;
  const merchant_uid = merchant_uidX?.split(':')[1];
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product.affectedRows === 0) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated room items
    const sql = 'SELECT * FROM room_model WHERE merchant_uid=? ORDER BY time DESC LIMIT ? OFFSET ?';
    conn.query(sql, [merchant_uid, limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM room_model WHERE merchant_uid=?',
        [merchant_uid],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: countErr });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            data: order_row,
            message: 'Data retrieved',
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

//get products using business id
merchantHub.get('/getProduct/:merchant_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const categories = req.query.categories ? req.query.categories.split(',') : []; // Get categories from query params
  const offset = (page - 1) * limit;

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const merchant_uid = req.params.merchant_uid;
  const uid = merchant_uid?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product.affectedRows === 0) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated product items
    const sql =
      'SELECT * FROM product_model WHERE merchant_uid=? AND  SproductCategory IN (?) LIMIT ? OFFSET ?';
    conn.query(sql, [uid, categories, limit, offset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM product_model WHERE merchant_uid=? AND SproductCategory IN (?)',
        [uid, categories],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: countErr });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            data: order_row,
            message: 'Data retrieved',
            pagination: {
              page,
              limit,
              total,
              totalPages: Math.ceil(total / limit),
            },
          });
        }
      );
    });
  });
});

//get products images using product code
merchantHub.get('/getProductImage/:product_code', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const product_code = req.params.product_code;
  const uid = product_code?.split(':')[1];
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product.affectedRows === 0) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query('SELECT * FROM product_images WHERE product_code=? ', uid, (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({ message: 'Image retrieved', data: order_row });
    });
  });
});

//get products color using product code
merchantHub.get('/getProductColor/:product_code', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const product_code = req.params.product_code;
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, product) => {
    if (err || product.affectedRows === 0) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM product_colors WHERE product_code=? ',
      product_code,
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: order_row });
      }
    );
  });
});

//get products size using product code

//get order statistic
merchantHub.get('/getOrderStat/:merchant_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const merchant_uidX = req.params.merchant_uid;
  const m_uid = merchant_uidX?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, product) => {
    if (erro || product.affectedRows === 0) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query('SELECT * FROM orderstat WHERE merchant_uid=? ', [m_uid], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({ data: order_row, message: 'Data retrieved' });
    });
  });
});
//update order statistic
merchantHub.post('/updateOrdeStat', (req, res) => {
  const { id, product_quantity } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid.affectedRows === 0) {
      return res.json({ message: 'Token is invalid' });
    }
    // Execute the MySQL query
    conn.query(
      'UPDATE orderstat SET product_quantity=' + product_quantity + ' WHERE id=?',
      [id],
      (err, result) => {
        if (err || result.affectedRows === 0) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//Add orderStat
merchantHub.post('/addOrderStata', (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.split(' ')[1];

    // Validate JWT
    if (!token) {
      return res.status(401).json({ message: 'Authorization token required' });
    }

    jwt.verify(token, process.env.SERVER_KEY, async (err, decoded) => {
      if (err || !decoded) {
        return res.status(403).json({ message: 'Invalid token' });
      }
      const { orderID, merchant_uid, product_code, product_name, product_price, product_quantity } =
        req.body;

      if (!merchant_uid || !product_code || !product_name) {
        return res.status(400).json({ message: 'Missing required fields' });
      }

      const time = new Date();

      // Check if a record already exists for this product today
      const [existing] = await conn
        .promise()
        .query(
          `SELECT * FROM orderstat WHERE merchant_uid=? AND product_code=? AND DATE(time)=CURDATE()`,
          [merchant_uid, product_code]
        );

      if (existing.length > 0) {
        // Update record if it already exists for today

        await conn.promise().query(
          `UPDATE orderstat 
             SET product_quantity = product_quantity + ? WHERE merchant_uid = ? , id = ?  AND product_code = ?`,
          [product_quantity, merchant_uid, existing[0].id, product_code]
        );

        return res.json({
          message: 'Product performance updated successfully',
        });
      } else {
        // Insert new record
        await conn
          .promise()
          .query(
            'INSERT INTO orderstat(orderID,merchant_uid,product_code,product_name,product_price,product_quantity,time) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [
              orderID,
              merchant_uid,
              product_code,
              product_name,
              product_price,
              product_quantity,
              time,
            ]
          );

        return res.json({
          message: 'Added',
        });
      }
    });
  } catch (error) {
    console.error('Error recording product performance:', error);
    return res.status(500).json({ message: 'Server error' });
  }
});
//add product_peformance for first registry
merchantHub.post('/addProductPerfomance_first_time', (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.split(' ')[1];

    // Validate JWT
    if (!token) {
      return res.status(401).json({ message: 'Authorization token required' });
    }

    jwt.verify(token, process.env.SERVER_KEY, async (err, decoded) => {
      if (err || !decoded) {
        return res.status(403).json({ message: 'Invalid token' });
      }

      const {
        merchant_uid,
        product_code,
        merchantName,
        visitor = 0,
        ordered = 0,
        whatsapp = 0,
        chat = 0,
        product_name,
      } = req.body;

      if (!merchant_uid || !product_code || !product_name) {
        return res.status(400).json({ message: 'Missing required fields' });
      }

      const date = new Date();

      // Check if a record already exists for this product today
      const [existing] = await conn
        .promise()
        .query(
          `SELECT * FROM product_performance WHERE merchant_uid=? AND product_code=? AND DATE(date)=CURDATE()`,
          [merchant_uid, product_code]
        );

      if (existing.length > 0) {
        // Update record if it already exists for today
        await conn.promise().query(
          `UPDATE product_performance 
             SET visitor = visitor + ?, 
                 ordered = ordered + ?, 
                 whatsapp = whatsapp + ?, 
                 chat = chat + ?
             WHERE merchant_uid=? AND product_code=? AND DATE(date)=CURDATE()`,
          [visitor, ordered, whatsapp, chat, merchant_uid, product_code]
        );

        return res.json({
          message: 'Product performance updated successfully',
        });
      } else {
        // Insert new record
        await conn.promise().query(
          `INSERT INTO product_performance 
             (merchant_uid, product_code, merchantName, visitor, ordered, whatsapp, chat, date, product_name) 
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            merchant_uid,
            product_code,
            merchantName,
            visitor,
            ordered,
            whatsapp,
            chat,
            date,
            product_name,
          ]
        );

        return res.json({
          message: 'Insert successful',
        });
      }
    });
  } catch (error) {
    console.error('Error recording product performance:', error);
    return res.status(500).json({ message: 'Server error' });
  }
});

merchantHub.post('/addStorePerfomance_first_time', async (req, res) => {
  try {
    const { merchant_uid, merchantName, event } = req.body;

    if (!merchant_uid || !merchantName || !event) {
      return res.status(400).json({ status: false, message: 'Missing required fields' });
    }

    // Validate event type
    const validEvents = ['visitor', 'phone_number', 'whatsapp', 'chat'];
    if (!validEvents.includes(event)) {
      return res.status(400).json({ status: false, message: 'Invalid event type' });
    }

    // Ensure we’re tracking per day
    const today = new Date().toISOString().split('T')[0]; // e.g. "2025-10-19"

    // Check if a record already exists for this merchant today
    const existing = await runQuery(
      `SELECT * FROM businessperformance WHERE merchant_uid = ? AND DATE(date) = ?`,
      [merchant_uid, today]
    );

    if (existing.length > 0) {
      // Increment the specified event column
      await runQuery(
        `UPDATE businessperformance 
         SET ${event} = ${event} + 1 
         WHERE merchant_uid = ? AND DATE(date) = ?`,
        [merchant_uid, today]
      );
    } else {
      // Insert a new record with default values (1 for current event)
      await runQuery(
        `INSERT INTO businessperformance 
         (merchant_uid, merchantName, visitor, phone_number, whatsapp, chat, date)
         VALUES (?, ?, ?, ?, ?, ?, NOW())`,
        [
          merchant_uid,
          merchantName,
          event === 'visitor' ? 1 : 0,
          event === 'phone_number' ? 1 : 0,
          event === 'whatsapp' ? 1 : 0,
          event === 'chat' ? 1 : 0,
        ]
      );
    }

    return res.json({
      status: true,
      message: `${event} event recorded successfully`,
    });
  } catch (error) {
    console.error('Performance tracking error:', error);
    return res.json({
      status: false,
      message: 'Error recording performance data',
      error: error.message,
    });
  }
});
//add product_peformance for first registry

//business account edit endpoint
merchantHub.post('/Update_Business_owner', (req, res) => {
  const { merchant_uid, business_owner_name } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || business_owner_name.length < 3) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid Token' });
    }
    conn.query(
      'UPDATE businesses SET business_owner_name = $business_owner_name WHERE merchant_uid =?',
      [merchant_uid],
      (err, results) => {
        if (err) {
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: "Business  owner's name upadated." });
        }
      }
    );
  });
});
//business account edit endpoint
merchantHub.post('/Update_user_name', (req, res) => {
  const { user_uid, user_name } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || user_name.length < 3) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid Token' });
    }
    conn.query(
      'UPDATE buyer SET user_name=$user_name WHERE user_uid =?',
      [user_uid],
      (err, results) => {
        if (err) {
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'user name updated.' });
        }
      }
    );
  });
});
//add use phone
merchantHub.post('/Update_user_phone', (req, res) => {
  const { user_uid, user_phone_number } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || user_phone_number.length < 10) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid Token' });
    }
    conn.query(
      'UPDATE buyer SET user_phone_number=$user_phone_number WHERE user_uid =?',
      [user_uid],
      (err, results) => {
        if (err) {
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'user phone upadated.' });
        }
      }
    );
  });
});
//business update phone number

merchantHub.post('/Update_Business_phone', (req, res) => {
  const { merchant_uid, business_phone_number } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || business_phone_number.length < 10) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid Token' });
    }
    conn.query(
      'UPDATE businesses SET business_phone_number = $business_phone_number WHERE merchant_uid =?',
      [merchant_uid],
      (err, results) => {
        if (err) {
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'Business  phone number updated.' });
        }
      }
    );
  });
});

//change bussiness old password

merchantHub.post('/changeBusinessPassword', async (req, res) => {
  const { merchant_email, merchant_uid, oldpassword, newPassword } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Validate request body
  if (!token) {
    return res.json({ message: 'Token required!' });
  }

  // Validate request body
  if (!merchant_email || !newPassword || !oldpassword) {
    return res.json({
      message: 'Email, old password and new password are required!',
    });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (!erro || valid == null) {
      return res.json({ message: 'Invalid Token!' });
    }

    // Query the database for the business
    // const query = `SELECT * FROM business WHERE store_email = ?`;
    conn.query(
      `SELECT * FROM businesses WHERE merchant_email = ?`,
      merchant_email,
      (err, business_found) => {
        if (err) return res.json({ message: 'Error' });
        console.log(err);

        // Check if the store exists
        if (business_found.length === 0) {
          return res.json({ message: 'Business not found!' });
        }

        // Ensure the store has a valid password
        if (!business_found[0].password) {
          return res.json({
            message: 'business record is corrupted (missing password).',
          });
        }
        bcrypt.compare(oldpassword, business_found[0].password, function (err, result) {
          if (result) {
            const saltRounds = 10;
            // Hash the password before storing it
            bcrypt.hash(newPassword, saltRounds).then((hashedPassword) => {
              conn.query(
                `UPDATE businesses SET merchant_password = ${hashedPassword} WHERE merchant_uid =?`,
                [merchant_uid],
                (err, results_d) => {
                  if (err) {
                    return res.json({ message: 'Database error' });
                  }

                  if (results_d.length > 0) {
                    return res.json({
                      message: 'Business password changeed',
                    });
                  }
                }
              );
            });
            return res.json({ message: business_found[0] });
          }
          if (!result) {
            console.log('Incorrect password!');
            return res.json({ message: 'Incorrect password!' });
          }
        });
      }
    );
  });
});

//user delete account
merchantHub.post('/deleteBusiness', (req, res) => {
  const { merchant_uid } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (error, valid) => {
    if (error || valid == null) {
      return res.json({ message: 'Invalid Token' });
    }
    conn.query('DELETE FROM businesses WHERE merchant_uid =?', [merchant_uid], (err, results) => {
      if (err) {
        console.error('Error finding business:', err);
        return res.json({ message: 'Database error' });
      }

      if (results) {
        runQuery(`DELETE  FROM food_model WHERE merchant_uid =?`, [merchant_uid]);
        runQuery(`DELETE  FROM land_model WHERE merchant_uid =?`, [merchant_uid]);
        runQuery(`DELETE  FROM phone_and_tablet_model WHERE merchant_uid =?`, [merchant_uid]);
        runQuery(`DELETE  FROM product_model WHERE merchant_uid =?`, [merchant_uid]);
        runQuery(`DELETE  FROM room_model WHERE merchant_uid =?`, [merchant_uid]);
        runQuery(`DELETE  FROM vehicle_model WHERE merchant_uid =?`, [merchant_uid]);
        return res.json({ message: 'Business deleted' });
      }
    });
  });
});

//user delete account
merchantHub.post('/deleteBuyer', (req, res) => {
  const { user_uid } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (error, valid) => {
    if (error || valid == null) {
      return res.json({ message: 'Invalid Token' });
    }
    conn.query('DELETE FROM buyer WHERE user_uid =?', [user_uid], (err, results) => {
      if (err) {
        return res.json({ message: 'Database error' });
      }

      if (results) {
        return res.json({ message: 'Buyer deleted' });
      }
    });
  });
});

// delete ad
merchantHub.post('/deleteAds', (req, res) => {
  const { id, product_code } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (error, valid) => {
    if (error || valid == null) {
      return res.json({ message: 'Invalid Token' });
    }

    conn.query(
      'DELETE FROM ads WHERE id =? AND product_code =?',
      [id, product_code],
      (err, results) => {
        if (err) {
          return res.json({ message: 'Database error' });
        }

        if (results) {
          return res.json({ message: 'ad deleted' });
        }
      }
    );
  });
});

// product management

//edit price of all product model
merchantHub.post('/editFoodPrice', (req, res) => {
  const { merchant_uid, product_code, product_price } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      console.error('Error finding business:', erro);
      return res.json({ message: 'invalid token! Provide Valid to' });
    }
    conn.query(
      'UPDATE food_model SET product_price = ' + product_price + ' WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'Food price upadated.' });
        }
      }
    );
  });
});

//edit price of all land model
merchantHub.post('/editLandPrice', (req, res) => {
  const { merchant_uid, product_code, product_price } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid token! Provide valid token' });
    }
    conn.query(
      'UPDATE land_model SET landPrice = ' + product_price + ' WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'price upadated.' });
        }
      }
    );
  });
});

//edit price of all phone model
merchantHub.post('/editPhonePrice', (req, res) => {
  const { merchant_uid, product_code, product_price } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      console.error('Error finding business:', erro);
      return res.json({ message: 'Invalid token! Provide valid token' });
    }

    conn.query(
      'UPDATE phone_and_tablet_model SET product_price = ' +
        product_price +
        ' WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'price upadated.' });
        }
      }
    );
  });
});

//edit price of all product_model
merchantHub.post('/editProductPrice', (req, res) => {
  const { merchant_uid, product_code, product_price } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid token! Provide Valid token' });
    }
    conn.query(
      'UPDATE product_model SET product_price = ' + product_price + ' WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'price upadated.' });
        }
      }
    );
  });
});

//edit price of all room
merchantHub.post('/editRoomPrice', (req, res) => {
  const { merchant_uid, product_code, product_price } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid token! Provide Valid token' });
    }

    conn.query(
      'UPDATE room_model SET product_price = ' + product_price + ' WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'price upadated.' });
        }
      }
    );
  });
});

//edit price of all vehicle
merchantHub.post('/editVehiclePrice', (req, res) => {
  const { merchant_uid, product_code, product_price } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token || !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid token! Provide Valid token' });
    }
    conn.query(
      'UPDATE vehicle_model SET product_price = ' + product_price + ' WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'price upadated.' });
        }
      }
    );
  });
});

//edit phone quantity
merchantHub.post('/editPhoneQuantity', (req, res) => {
  const { merchant_uid, product_code, productQuantity } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token && !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid token! Provide Valid token' });
    }
    conn.query(
      'UPDATE phone_and_tablet_model SET productQuantity = ' +
        productQuantity +
        ' WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'price upadated.' });
        }
      }
    );
  });
});

//edit vehicle quantity
merchantHub.post('/editVehicleQuantity', (req, res) => {
  const { merchant_uid, product_code, productQuantity } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token && !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid token! Provide Valid token' });
    }

    conn.query(
      'UPDATE vehicle_model SET productQuantity = ' + productQuantity + ' WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'price upadated.' });
        }
      }
    );
  });
});

//edit product quantity

merchantHub.post('/editProductQuantity', (req, res) => {
  const { merchant_uid, product_code, productQuantity } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token && !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid token! Provide Valid token' });
    }
    conn.query(
      'UPDATE product_model SET productQuantity = ' + productQuantity + ' WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results.length > 0) {
          return res.json({ message: 'price upadated.' });
        }
      }
    );
  });
});

//delete product endpoint
//delete food
merchantHub.post('/deleteFood', (req, res) => {
  const { merchant_uid, product_code } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token && !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, business_name) => {
    if (err) {
      return res.json({ message: 'Token is invalid' });
    }
    if (business_name)
      conn.query(
        'DELETE FROM food_model  WHERE product_code =?',
        [product_code],
        (err, results) => {
          if (err) {
            console.error('Error finding business:', err);
            return res.json({ message: 'Database error' });
          }

          if (results) {
            return res.json({ message: 'Food price upadated.' });
          }
        }
      );
  });
});

//delete land
merchantHub.post('/deleteLand', (req, res) => {
  const { merchant_uid, product_code } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token && !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, business_name) => {
    if (err) {
      return res.json({ message: 'Token is invalid' });
    }
    if (business_name)
      conn.query('DELETE FROM land_model WHERE product_code =?', [product_code], (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results) {
          return res.json({ message: 'price upadated.' });
        }
      });
  });
});

//delete phone
merchantHub.post('/deletePhone', (req, res) => {
  const { merchant_uid, product_code } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token && !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, business_name) => {
    if (err) {
      return res.json({ message: 'Token is inValid' });
    }
    if (business_name)
      conn.query(
        'DELETE FROM phone_and_tablet_model WHERE product_code =?',
        [product_code],
        (err, results) => {
          if (err) {
            console.error('Error finding business:', err);
            return res.json({ message: 'Database error' });
          }

          if (results) {
            return res.json({ message: 'price upadated.' });
          }
        }
      );
  });
});

//DELETE product
merchantHub.post('/deleteProduct', (req, res) => {
  const { merchant_uid, product_code } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token && !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, business_name) => {
    if (err || business_name == null) {
      return res.json({ message: 'Token is required' });
    }

    conn.query(
      'DELETE  FROM product_model WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results) {
          return res.json({ message: 'price upadated.' });
        }
      }
    );
  });
});

//delete room
merchantHub.post('/deleteRoom', (req, res) => {
  const { merchant_uid, product_code } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token && !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, business_name) => {
    if (business_name)
      conn.query(
        'DELETE  FROM room_model WHERE product_code =?',
        [product_code],
        (err, results) => {
          if (err) {
            console.error('Error finding business:', err);
            return res.json({ message: 'Database error' });
          }

          if (results) {
            return res.json({ message: 'price upadated.' });
          }
        }
      );
  });
});

//delete vehicle
merchantHub.post('/deleteVehicle', (req, res) => {
  const { merchant_uid, product_code } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token && !merchant_uid) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, business_name) => {
    if (err || business_name == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'DELETE  FROM vehicle_model WHERE product_code =?',
      [product_code],
      (err, results) => {
        if (err) {
          console.error('Error finding business:', err);
          return res.json({ message: 'Database error' });
        }

        if (results) {
          return res.json({ message: 'price upadated.' });
        }
      }
    );
  });
});

//chatting endpoint

//send message
merchantHub.post('/sendMessage', (req, res) => {
  const { sender, receiver, messagew, name, image, timestamp, type, who } = req.body;

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  const dateTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
  // If token is missing, return an error
  if (!token || timestamp == null) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Invalid Token' });
    }
    // Execute the MySQL query
    conn.query(
      'INSERT INTO chats( sender,receiver,messagew,name,image,timestamp,type,who,fileUrl) VALUES (?, ?, ?, ?, ?, ?,?,?,?)',
      [sender, receiver, messagew, name, image, dateTime, type, who, ''],
      (err, result) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'message sent successful', data: result });
      }
    );
  });
});

//get messages base on senderIs Id
merchantHub.post('/getMessage', (req, res) => {
  // Extracting the authorization header and token
  const { sender, receiver } = req.body;
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Get paginated messages
    const sql =
      'SELECT * FROM chats WHERE sender=? AND receiver=? OR sender=? AND receiver=? ORDER BY timestamp DESC ';
    conn.query(sql, [sender, receiver, receiver, sender], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      conn.query(
        'SELECT COUNT(*) as total FROM chats WHERE sender=? AND receiver=? OR sender=? AND receiver=? ORDER BY timestamp DESC ',
        [sender, receiver, receiver, sender],
        (countErr, countResult) => {
          if (countErr) {
            return res.json({ message: countErr });
          }
          const total = countResult[0]?.total || 0;
          return res.json({
            message: 'messages retrieved',
            data: order_row,
            pagination: {
              total,
              totalPages: Math.ceil(total / 10),
            },
          });
        }
      );
    });
  });
});
//update inbox
merchantHub.post('/updateInbox', (req, res) => {
  const { id, peerId } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Execute the MySQL query
    conn.query(
      'UPDATE inbox SET status=read WHERE peerId=? AND id=?',
      [peerId, id],
      (err, result) => {
        if (err || result == null) {
          return res.json({ message: err });
        }
        return res.json({ message: 'update successful' });
      }
    );
  });
});

//get inbox

merchantHub.post('/getInbox', (req, res) => {
  // Extracting the authorization header and token
  const { peerId } = req.body;
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESc',
      [peerId],
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Inbox retrieved', data: order_row });
      }
    );
  });
});

//create notification
merchantHub.post('/send-notification', (req, res) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader?.split(' ')[1];

  // Check for the presence of the token
  if (!token) {
    return res.json({ error: 'Token is required' });
  }
  const { title, body, tokens, datae } = req.body;

  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is invalid' });
    }

    try {
      const notification = {
        title,
        body,
        datae,
      };
      // Send the notification
      const response = messaging.sendToDevice(tokens, notification);
      console.log('Notification sent successfully:', response);
      // Return success response
      return res.json({ message: 'Notification sent!' });
    } catch (error) {
      console.error('Error sending notification:', error);

      // Handle other errors
      return res.json({ error: 'Error sending notification' });
    }
  });
});

//add to inbox

merchantHub.post('/addToInbox', (req, res) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader?.split(' ')[1];

  // Check for the presence of the token
  if (!token) {
    return res.json({ error: 'Token is required' });
  }
  const { peerId, peerName, message, time, status } = req.body;
  const dateTime = time.slice(0, 19).replace('T', ' ');

  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is invalid' });
    }

    conn.query(
      'INSERT INTO inbox(peerId, peerName, message, time,status) VALUES (?, ?, ?, ?, ?)',
      [peerId, peerName, message, dateTime, status],
      (insertErr, result) => {
        if (insertErr) {
          return res.json({ message: 'Database error while inserting' });
        }
        return res.json({ message: 'Added', data: result });
      }
    );
  });
});

//below is the buyers endpoint or endpoint for buypal
//adding buyer registration endpoint

merchantHub.post('/addBuyer', (req, res) => {
  // Extracting request body parameters
  const {
    user_name,
    user_phone_number,
    user_country,
    user_city,
    user_email,
    user_password,
    user_photo,
    user_uid,
    authorization,
    token,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  const saltRounds = 10;
  // If token is missing, return an error
  if (!tokenw) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(tokenw, process.env.SERVER_KEY, (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Invalid Token' });
    }
    const user_photo1 = user_photo ? Buffer.from(user_photo, 'base64') : null;

    // Check if user name already exists
    conn.query('SELECT * FROM buyer WHERE user_uid =?', [user_uid], (err, results) => {
      if (err) {
        return res.json({ message: 'Database error' });
      }

      if (results.length > 0) {
        return res.json({ message: 'User already exists. Please login' });
      }

      // Hash the password before storing it
      bcrypt
        .hash(user_password, saltRounds)
        .then((hashedPassword) => {
          // Insert into database if business name is unique
          conn.query(
            'INSERT INTO buyer(user_name, user_phone_number, user_country, user_city, user_email, user_password, user_photo, user_uid, authorization, token) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [
              user_name,
              user_phone_number,
              user_country,
              user_city,
              user_email,
              hashedPassword,
              user_photo1,
              user_uid,
              authorization,
              token,
            ],
            (insertErr, result) => {
              if (insertErr) {
                console.error('Error inserting data:', insertErr);
                return res.json({
                  message: 'Database error while inserting',
                });
              }
              sendEmail(
                user_email,
                'Welcome to the Future of Aflaosi 📈',
                `<div style='font-family: sans-serif; max-width: 600px; border: 1px solid #eee;'><div style='background: #1A237E; color: white; padding: 40px; text-align: center;'><h1 style='margin: 0;'>Scale Your Orders 📈</h1> <p>Aflaosi is your new digital storefront.</p></div><div style='padding: 30px; color: #444;'><h2>Welcome ${user_name},</h2><p>Order products from thousands of buyers across Ghana at a cheaper, backed by our dedicated field partner network.</p><div style='background: #f4f4f4; padding: 20px; border-radius: 8px;'><p style='margin: 0;'><strong>What's next?</strong></p><p>1. Tell us what you want.<br>2. Set your competitive budget.<br>3. Let our business bid for it!</p></div><a href='https://aflaosi.com/' style='display: block; background: #1A237E; color: white; padding: 15px; text-align: center; text-decoration: none; border-radius: 5px; font-weight: bold; margin-top: 20px;'>VISIT</a></div></div>`
              );

              return res.json({
                message: 'Account created successfully',
                data: result,
              });
            }
          );
        })
        .catch((hashError) => {
          console.error('Error hashing password:', hashError);
          return res.json({ message: 'Error processing request' });
        });
    });
  });
});

//buyer login api
merchantHub.post('/buyerLogin', async (req, res) => {
  const { user_email, user_password } = req.body;
  // Extracting the authorization header and token
  //const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  //const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Validate request body
  if (!user_email || !user_password) {
    return res.json({ message: 'Email and password are required!' });
  }

  // Query the database for the business
  // const query = `SELECT * FROM buyer WHERE store_email = ?`;
  conn.query(`SELECT * FROM buyer WHERE user_email = ?`, user_email, (err, buyer_found) => {
    if (err) throw err;
    console.log(err);
    // Check if the store exists
    if (buyer_found.length === 0) {
      return res.json({ message: 'buyer not found!' });
    }
    // Ensure the store has a valid password
    if (!buyer_found[0].password) {
      return res.json({
        message: 'buyer record is corrupted (missing password).',
      });
    }
    bcrypt.compare(user_password, buyer_found[0].password, function (err, result) {
      if (result) {
        return res.json({
          message: 'Login successful!',
          data: buyer_found[0],
        });
      }
      if (!result) {
        return res.json({ message: 'Incorrect password!' });
      }
    });
  });
});

//get business
merchantHub.get('/getBusinessX/', (req, res) => {
  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // Get paginated businesses
  const sql = 'SELECT * FROM businesses LIMIT ? OFFSET ?';
  conn.query(sql, [limit, offset], (err, order_row) => {
    if (err) {
      return res.json({ message: err });
    }
    // Get total count for pagination info
    conn.query('SELECT COUNT(*) as total FROM businesses', (countErr, countResult) => {
      if (countErr) {
        return res.json({ message: countErr });
      }
      const total = countResult[0]?.total || 0;
      return res.json({
        message: 'Data retrieved',
        data: order_row,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    });
  });
});

//get stores base on seach
merchantHub.get('/getBusinessXO/', (req, res) => {
  // Pagination params (default: page 1, limit 10)
  const search = req.query.search || '';
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // Get paginated businesses
  let sql = 'SELECT * FROM businesses';
  let params = [];
  if (search) {
    sql += ' WHERE business_name LIKE ?';
    params.push(`%${search}%`);
  }
  sql += 'ORDER BY date LIMIT ? OFFSET ? DESC';
  params.push(limit, offset);

  conn.query(sql, params, (err, order_row) => {
    if (err) {
      return res.json({ message: err });
    }
    // Get total count for pagination info
    let sql2 = 'SELECT COUNT(*) as total FROM businesses';
    let params2 = [];
    if (search) {
      sql2 += 'WHERE business_name LIKE ?';
      params2.push(`%${search}%`);
    }
    sql2 += 'ORDER BY date DESC';
    conn.query(sql2, params2, (countErr, countResult) => {
      if (countErr) {
        return res.json({ message: countErr });
      }
      const total = countResult[0]?.total || 0;
      return res.json({
        message: 'Data retrieved',
        data: order_row,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    });
  });
});

//get room
merchantHub.get('/getRoomX', (req, res) => {
  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;

  // Get paginated rooms
  // Get total count for pagination info
  conn.query('SELECT COUNT(*) as total FROM room_model', (countErr, countResult) => {
    if (countErr) {
      return res.json({ message: countErr });
    }

    const total = countResult[0]?.total || 0;
    if (total === 0) {
      return res.json({ message: 'No item available' });
    }
    let randomOffset = 0;
    if (total > limit) {
      // Only calculate a random offset if there are enough rows to "skip"
      randomOffset = Math.floor(Math.random() * (total - limit));
    }
    const sql = 'SELECT * FROM room_model LIMIT ? OFFSET ?';
    conn.query(sql, [limit, randomOffset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({
        message: 'Data retrieved',
        data: order_row,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    });
  });
});

//get land
merchantHub.get('/getLandX', (req, res) => {
  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;

  // Get paginated land items
  conn.query('SELECT COUNT(*) as total FROM land_model', (countErr, countResult) => {
    if (countErr) {
      return res.json({ message: countErr });
    }
    const total = countResult[0]?.total || 0;
    if (total === 0) {
      return res.json({ message: 'No item available' });
    }
    let randomOffset = 0;
    if (total > limit) {
      // Only calculate a random offset if there are enough rows to "skip"
      randomOffset = Math.floor(Math.random() * (total - limit));
    }
    const sql = 'SELECT * FROM land_model LIMIT ? OFFSET ?';
    conn.query(sql, [limit, randomOffset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      // Get total count for pagination info
      return res.json({
        message: 'Data retrieved',
        data: order_row,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    });
  });
});

//get phone
merchantHub.get('/getPhoneX', (req, res) => {
  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  //getting store is
  //console.log("message",conn.status);
  // Get total count for pagination info
  conn.query('SELECT COUNT(*) as total FROM phone_and_tablet_model', (countErr, countResult) => {
    if (countErr) {
      return res.json({ message: countErr });
    }
    const total = countResult[0]?.total || 0;
    if (total === 0) {
      return res.json({ message: 'No item available' });
    }
    let randomOffset = 0;
    if (total > limit) {
      // Only calculate a random offset if there are enough rows to "skip"
      randomOffset = Math.floor(Math.random() * (total - limit));
    }
    conn.query(
      'SELECT * FROM phone_and_tablet_model LIMIT ? OFFSET ?',
      [limit, randomOffset],
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        console.log('message', order_row);
        return res.json({
          message: 'Data retrieved',
          data: order_row,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        });
      }
    );
  });
});
//get vehicle
merchantHub.get('/getVehicleX', (req, res) => {
  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  // Extracting the authorization header and token
  //getting store is
  // Get total count for pagination info
  conn.query('SELECT COUNT(*) as total FROM vehicle_model', (countErr, countResult) => {
    if (countErr) {
      return res.json({ message: countErr });
    }
    const total = countResult[0]?.total || 0;
    if (total === 0) {
      return res.json({ message: 'No item available' });
    }
    let randomOffset = 0;
    if (total > limit) {
      // Only calculate a random offset if there are enough rows to "skip"
      randomOffset = Math.floor(Math.random() * (total - limit));
    }
    conn.query(
      'SELECT * FROM vehicle_model  LIMIT ? OFFSET ?',
      [limit, randomOffset],
      (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({
          message: 'Data retrieved',
          data: order_row,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        });
      }
    );
  });
});

//get food
merchantHub.get('/getFoodX', (req, res) => {
  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  // Get paginated food items
  // Get total count for pagination info
  conn.query('SELECT COUNT(*) as total FROM food_model', (countErr, countResult) => {
    if (countErr) {
      return res.json({ message: countErr });
    }
    const total = countResult[0]?.total || 0;
    if (total === 0) {
      return res.json({ message: 'No item available' });
    }
    let randomOffset = 0;
    if (total > limit) {
      // Only calculate a random offset if there are enough rows to "skip"
      randomOffset = Math.floor(Math.random() * (total - limit));
    }
    const sql = 'SELECT * FROM food_model LIMIT ? OFFSET ?  ';
    conn.query(sql, [limit, randomOffset], (err, order_row) => {
      if (err) {
        return res.json({ message: err });
      }
      return res.json({
        message: 'Data retrieved',
        data: order_row,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    });
  });
});
// Find products grouped by category with random sampling for each
merchantHub.get('/fetchGroupedProducts', async (req, res) => {
  const limit = parseInt(req.query.limit) > 3 ? parseInt(req.query.limit) : 4;

  try {
    const fetchRandomCategory = async (tableName, categoryList = null) => {
      let total = 60;
      let randomOffset = 0;

      let whereClause = '';

      // 1. Prepare WHERE clause if we are filtering the product_model
      if (tableName === 'product_model' && categoryList) {
        whereClause = ` WHERE SproductCategory IN (?)`;
      }

      // 2. Get the total count correctly

      // 3. Calculate random offset
      if (total > limit) {
        randomOffset = Math.floor(Math.random() * (total - limit));
      }

      // 4. Fetch the actual data
      let dataSql;
      let dataParams = [];

      if (tableName === 'product_model' && categoryList) {
        dataSql = `SELECT * FROM ${tableName}${whereClause} LIMIT ? OFFSET ?`;
        dataParams = [categoryList, limit, randomOffset];
      } else {
        dataSql = `SELECT * FROM ${tableName} LIMIT ? OFFSET ?`;
        dataParams = [limit, randomOffset];
      }

      const data = await runQuery(dataSql, dataParams);

      return { items: data, total: total };
    };

    // 5. Execute all queries in parallel
    const [
      food,
      land,
      phone,
      fashion,
      room,
      vehicle,
      home,
      outdoor,
      instruments,
      electronics,
      beauty,
      art,
    ] = await Promise.all([
      fetchRandomCategory('food_model'),
      fetchRandomCategory('land_model'),
      fetchRandomCategory('phone_and_tablet_model'),
      fetchRandomCategory('product_model', sub_list_of_fashion),
      fetchRandomCategory('room_model'),
      fetchRandomCategory('vehicle_model'),
      fetchRandomCategory('product_model', sub_list_of_Home_Garden),
      fetchRandomCategory('product_model', sub_list_of_Sports_Outdoors),
      fetchRandomCategory('product_model', sub_list_of_Musical_Instruments),
      fetchRandomCategory('product_model', sub_list_of_electronics),
      fetchRandomCategory('product_model', sub_list_of_Beauty_Health),
      fetchRandomCategory('product_model', sub_list_of_Art_Handmade),
    ]);

    // 6. Return grouped results
    return res.json({
      message: 'Data retrieved',
      categories: {
        food: food.items,
        land: land.items,
        phone: phone.items,
        fashion: fashion.items,
        room: room.items,
        vehicle: vehicle.items,
        home: home.items,
        outdoor: outdoor.items,
        instruments: instruments.items,
        electronics: electronics.items,
        beauty: beauty.items,
        art: art.items,
      },
      totals: {
        food: food.total,
        land: land.total,
        phone: phone.total,
        fashion: fashion.total, // Fixed: was product.total
        room: room.total,
        vehicle: vehicle.total,
        home: home.total,
        outdoor: outdoor.total,
        instruments: instruments.total,
        electronics: electronics.total,
        beauty: beauty.total,
        art: art.total,
      },
    });
  } catch (err) {
    console.error('Database Error:', err);
    return res.status(500).json({
      error: 'Database query failed',
      details: err.message,
    });
  }
});
//get products
merchantHub.get('/getProductX', (req, res) => {
  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const categories = req.query.categories ? req.query.categories.split(',') : []; // Get categories from query params

  // Get paginated product items
  conn.query(
    'SELECT COUNT(*) as total FROM product_model WHERE SproductCategory IN (?)',
    [categories],
    (countErr, countResult) => {
      if (countErr) {
        return res.json({ message: countErr });
      }
      const total = countResult[0]?.total || 0;
      if (total === 0) {
        return res.json({ message: 'No item available' });
      }
      let randomOffset = 0;
      if (total > limit) {
        // Only calculate a random offset if there are enough rows to "skip"
        randomOffset = Math.floor(Math.random() * (total - limit));
      }
      const sql = 'SELECT * FROM product_model WHERE SproductCategory IN (?)  LIMIT ? OFFSET ?';
      conn.query(sql, [categories, limit, randomOffset], (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({
          message: 'Data retrieved',
          data: order_row,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        });
      });
    }
  );
});
//get products images using product code
merchantHub.get('/getProductImageX', (req, res) => {
  // Extracting the authorization header and token
  // const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  // const token = authHeader?.split(' ')[1];
  // If token is missing, return an error

  //getting store is
  conn.query('SELECT * FROM product_images ', (err, order_row) => {
    if (err) {
      return res.json({ message: err });
    }
    return res.json({ data: order_row });
  });
});

//get products images using product code
merchantHub.get('/review/:productId', (req, res) => {
  // Extracting the authorization header and token
  //const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const productId = req.params.productId;
  const p_id = productId?.split(':')[1];

  //getting store is
  conn.query('SELECT * FROM review WHERE productId=? ', [p_id], (err, review_row) => {
    if (err) {
      return res.json({ message: err });
    }
    return res.json({ message: 'Data retrieved', data: review_row });
  });
});

//get business using merchant_uid endpoint
merchantHub.get('/business/:merchant_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  const merchant_uid = req.params.merchant_uid;
  const merchant_id = merchant_uid?.split(':')[1];
  //getting store is
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM businesses WHERE merchant_uid=?',
      [merchant_id],
      (err, business_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Data retrieved', data: business_row });
      }
    );
  });
});

merchantHub.get('/businessB/:merchant_uid', (req, res) => {
  // If you send the ID from Flutter without the colon,
  // you don't need the .split(':') logic.
  const merchant_id = req.params.merchant_uid.replace(':', '');

  conn.query('SELECT * FROM businesses WHERE merchant_uid = ?', [merchant_id], (err, results) => {
    if (err) return res.json({ message: err.message });

    if (results.length === 0) {
      return res.json({ message: 'Not found', data: {} });
    }

    // Return the first item specifically, or the list
    return res.json({ message: 'Data retrieved', data: results[0] });
  });
});

//add cart
merchantHub.post('/addCartItem', (req, res) => {
  // Extracting request body parameters
  const {
    product_code,
    price,
    quantity,
    user_id,
    productName,
    itemColor,
    itemSize,
    status,
    merchant_uid,
    produc_front_images,
    produc_back_images,
    produc_side_images,
    refererCode,
  } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  if (!tokenw) {
    return res.json({ message: 'Token required!' });
  }

  jwt.verify(tokenw, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token invalid' });
    }

    // Check if product cede already exists
    conn.query('SELECT * FROM cartitem WHERE product_code =?', [product_code], (err, results) => {
      if (err) {
        console.error('Error checking product code:', err);
        return res.json({ message: 'Database error' });
      }

      if (results.length > 0) {
        return res.json({ message: 'product name already exists.' });
      }

      // Insert into database if business name is unique
      conn.query(
        'INSERT INTO cartitem ( product_code, price, quantity, productName,user_id,itemColor,itemSize,status,merchant_uid,produc_front_images,produc_back_images,produc_side_images,agentCode) VALUES ( ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          product_code,
          price,
          quantity,
          productName,
          user_id,
          itemColor,
          itemSize,
          status,
          merchant_uid,
          produc_front_images,
          produc_back_images,
          produc_side_images,
          refererCode,
        ],
        (insertErr, result) => {
          if (insertErr) {
            return res.json({ message: insertErr });
          }
          return res.json({
            message: 'Item added to cart successfully',
            data: result,
          });
        }
      );
    });
  });
});

//update cartItem quantity
merchantHub.post('/updateCartItemQuantity', (req, res) => {
  // Extracting request body parameters
  const { user_id, product_code, quantity } = req.body;
  // Extracting the authorization header and token
  //const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  //const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Check if business name already exists
  conn.query(
    'UPDATE cartitem SET quantity=' + quantity + ' WHERE product_code=? AND user_id=?',
    [product_code, user_id],
    (err, results) => {
      if (err) {
        console.error('Error checking business name:', err);
        return res.json({ message: 'updating error' });
      }

      if (results.length > 0) {
        // Insert into database if business name is unique
        return res.json({
          message: 'Item added to updated successfully',
          data: results,
        });
      }
    }
  );
});

//delete cartItem
merchantHub.post('/deleteCartItem', (req, res) => {
  // Extracting request body parameters
  const { user_id, product_code } = req.body;
  // Extracting the authorization header and token
  // const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  //  const tokenw = authHeader?.split(' ')[1]; // Get the token after 'Bearer'

  // Check if business name already exists
  conn.query(
    'DELETE FROM cartitem WHERE  user_id=? AND product_code=?',
    [user_id, product_code],
    (err, results) => {
      if (err) {
        console.error('Error checking business name:', err);
        return res.json({ message: 'Error deleting item from cart' });
      }

      if (results) {
        // Insert into database if business name is unique
        return res.json({ message: 'Item deleted from cart', data: results });
      }
    }
  );
});

//get cartitem
merchantHub.get('/getCart/:user_id', (req, res) => {
  // If token is missing, return an error

  const user_id = req.params.user_id;
  const id = user_id?.split(':')[1];

  //getting store is
  conn.query('SELECT * FROM cartitem WHERE user_id=?', [id], (err, cart_row) => {
    if (err) {
      return res.json({ message: err });
    }
    return res.json({ message: 'Data retrieved', data: cart_row });
  });
});

merchantHub.post('/updateProductPerformance', (req, res) => {
  const { visitor, ordered, whatsapp, chat, id, product_code } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (erro, valid) => {
    if (erro || valid == null) {
      return res.json({ message: 'Token is invalid' });
    }
    // Execute the MySQL query
    conn.query(
      'UPDATE product_performance SET visitor=' +
        visitor +
        ', ordered=' +
        ordered +
        ', whatsapp=' +
        whatsapp +
        ', chat=' +
        chat +
        ' WHERE product_code=? AND id=?',
      [product_code, id],
      (err, result) => {
        if (err || result == null) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Insert successful' });
      }
    );
  });
});

//GET product
merchantHub.get('/getProductPerformance/:product_code', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  const product_code = req.params.product_code;
  const uid = product_code?.split(':')[1];
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, result) => {
    if (erro || result == null) {
      return res.json({ message: 'Token is invalid' });
    }
    conn.query(
      'SELECT * FROM product_performance WHERE product_code=?',
      [uid],
      (err, product_performance_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({
          message: 'Product performance retrieved',
          data: product_performance_row,
        });
      }
    );
  });
});
merchantHub.get('/getOrderX2', async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Token is required' });

    jwt.verify(token, process.env.SERVER_KEY, async (erro, result) => {
      if (erro || !result) {
        return res.status(403).json({ message: 'Invalid token' });
      }

      // Fetch all parent orders
      const [UserParentOrders] = await conn.promise().query(`SELECT * FROM parent_orders `);

      if (UserParentOrders.length === 0) {
        return res.status(404).json({ message: 'No orders found for this user' });
      }

      let allOrders = [];

      for (const parentOrderItem of UserParentOrders) {
        // Fetch all sub-orders under this parent
        const [UserOrders] = await conn
          .promise()
          .query(`SELECT * FROM orders WHERE parent_order_id = ?`, [parentOrderItem.id]);

        for (const UserOrder of UserOrders) {
          // Fetch all product items for this sub-order
          const [orderItems] = await conn
            .promise()
            .query(`SELECT * FROM order_product_model WHERE merchantOrderId = ?`, [UserOrder.id]);

          const items = orderItems.map((i) => ({
            product_code: i.product_code,
            product_name: i.productName,
            product_price: i.price,
            product_quantity: i.quantity,
            color: i.itemColor,
            size: i.itemSize,
            produc_front_images: i.produc_front_images,
            produc_back_images: i.produc_back_images,
            produc_side_images: i.produc_side_images,
          }));

          allOrders.push({
            parentOrderId: parentOrderItem.id,
            subOrderId: UserOrder.id,
            subTotal: UserOrder.total_amount,
            total_product_quantity: orderItems.reduce((t, i) => t + i.quantity, 0),
            user_id: UserOrder.user_id,
            merchant_uid: UserOrder.merchant_uid,
            status: UserOrder.status,
            reference: parentOrderItem.reference,
            payment_status: parentOrderItem.payment_status,
            parent_total_amount: parentOrderItem.total_amount,
            items,
          });
        }
      }

      return res.json({
        message: 'Orders retrieved successfully',
        data: allOrders,
      });
    });
  } catch (error) {
    console.error('Error fetching orders:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
});

merchantHub.get('/getOrderX/:userId', async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Token is required' });

    const userId = req.params.userId;
    const id = userId?.split(':')[1];

    jwt.verify(token, process.env.SERVER_KEY, async (erro, result) => {
      if (erro || !result) {
        return res.status(403).json({ message: 'Invalid token' });
      }

      // Fetch all parent orders
      const [UserParentOrders] = await conn
        .promise()
        .query(`SELECT * FROM parent_orders WHERE user_id = ?`, [id]);

      if (UserParentOrders.length === 0) {
        return res.status(404).json({ message: 'No orders found for this user' });
      }

      let allOrders = [];

      for (const parentOrderItem of UserParentOrders) {
        // Fetch all sub-orders under this parent
        const [UserOrders] = await conn
          .promise()
          .query(`SELECT * FROM orders WHERE parent_order_id = ?`, [parentOrderItem.id]);

        for (const UserOrder of UserOrders) {
          // Fetch all product items for this sub-order
          const [orderItems] = await conn
            .promise()
            .query(`SELECT * FROM order_product_model WHERE merchantOrderId = ?`, [UserOrder.id]);

          const items = orderItems.map((i) => ({
            product_code: i.product_code,
            product_name: i.productName,
            product_price: i.price,
            product_quantity: i.quantity,
            color: i.itemColor,
            size: i.itemSize,
            produc_front_images: i.produc_front_images,
            produc_back_images: i.produc_back_images,
            produc_side_images: i.produc_side_images,
          }));

          allOrders.push({
            parentOrderId: parentOrderItem.id,
            subOrderId: UserOrder.id,
            subTotal: UserOrder.total_amount,
            total_product_quantity: orderItems.reduce((t, i) => t + i.quantity, 0),
            user_id: UserOrder.user_id,
            merchant_uid: UserOrder.merchant_uid,
            status: UserOrder.status,
            reference: parentOrderItem.reference,
            payment_status: parentOrderItem.payment_status,
            parent_total_amount: parentOrderItem.total_amount,
            items,
          });
        }
      }

      return res.json({
        message: 'Orders retrieved successfully',
        data: allOrders,
      });
    });
  } catch (error) {
    console.error('Error fetching orders:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
});

//get order base on order id getOrderXxx
merchantHub.get('/getOrderXxx/:orderID', async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Token is required' });

    const orderID = req.params.orderID;
    const id = orderID?.split(':')[1];

    jwt.verify(token, process.env.SERVER_KEY, async (erro, result) => {
      if (erro || !result) {
        return res.status(403).json({ message: 'Invalid token' });
      }

      // Fetch all parent orders
      const [UserParentOrders] = await conn
        .promise()
        .query(`SELECT * FROM parent_orders WHERE reference = ?`, [id]);

      if (UserParentOrders.length === 0) {
        return res.status(404).json({ message: 'No orders found for this user' });
      }

      let allOrders = [];

      for (const parentOrderItem of UserParentOrders) {
        // Fetch all sub-orders under this parent
        const [UserOrders] = await conn
          .promise()
          .query(`SELECT * FROM orders WHERE parent_order_id = ?`, [parentOrderItem.id]);

        for (const UserOrder of UserOrders) {
          // Fetch all product items for this sub-order
          const [orderItems] = await conn
            .promise()
            .query(`SELECT * FROM order_product_model WHERE merchantOrderId = ?`, [UserOrder.id]);

          const items = orderItems.map((i) => ({
            product_code: i.product_code,
            product_name: i.productName,
            product_price: i.price,
            product_quantity: i.quantity,
            color: i.itemColor,
            size: i.itemSize,
            produc_front_images: i.produc_front_images,
            produc_back_images: i.produc_back_images,
            produc_side_images: i.produc_side_images,
          }));

          allOrders.push({
            parentOrderId: parentOrderItem.id,
            subOrderId: UserOrder.id,
            subTotal: UserOrder.total_amount,
            total_product_quantity: orderItems.reduce((t, i) => t + i.quantity, 0),
            user_id: UserOrder.user_id,
            merchant_uid: UserOrder.merchant_uid,
            status: UserOrder.status,
            reference: parentOrderItem.reference,
            payment_status: parentOrderItem.payment_status,
            parent_total_amount: parentOrderItem.total_amount,
            items,
          });
        }
      }

      return res.json({
        message: 'Orders retrieved successfully',
        data: allOrders,
      });
    });
  } catch (error) {
    console.error('Error fetching orders:', error);
    return res.status(500).json({ message: 'Server error', error: error.message });
  }
});

//add review
merchantHub.post('/addReview', (req, res) => {
  const { merchantId, productId, customerId, rating, review, date, orderId } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, business_name) => {
    if (err) {
      return res.json({ message: 'Token is invalid' });
    }
    if (business_name)
      conn.query(
        'INSERT INTO review(merchantId,delivery_status,customerId,rating,review,delivery_date,orderID) VALUES(?,?,?,?,?,?,?)',
        [merchantId, productId, customerId, rating, review, date, orderId],
        (err, results) => {
          if (err) {
            console.error('Error finding review:', err);
            return res.json({ message: 'Database error' });
          }

          if (results.length > 0) {
            return res.json({ message: 'Review added upadated.' });
          }
        }
      );
  });
});

//search for a follower base on the merchant name
merchantHub.get('/getFollowersTxtBuy/:merchant_name', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  const buyer_uid = req.query.buyer_uid || '';
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const merchant_name = req.params.merchant_name;
  const merchant_memo = merchant_name?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, result) => {
    if (erro) {
      return res.json({ message: 'Token is invalid' });
    }
    if (result)
      conn.query(
        'SELECT * FROM followers WHERE merchant_name LIKE %' + merchant_memo + '% AND buyer_uid=?',
        [buyer_uid],
        (err, order_row) => {
          if (err) {
            return res.json({ message: err });
          }
          return res.json({ message: 'Follower Retrieved', data: order_row });
        }
      );
  });
});
//search for a follower base on the merchant name
merchantHub.get('/getFollowersXX/:buyer_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];

  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const buyer_uid = req.params.buyer_uid;
  const merchant_memo = buyer_uid?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (erro, result) => {
    if (erro) {
      return res.json({ message: 'Token is invalid' });
    }
    if (result)
      conn.query('SELECT * FROM followers WHERE buyer_uid=?', [merchant_memo], (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Follower Retrieved', data: order_row });
      });
  });
});

//get followers buyer uid
merchantHub.get('/getFollowersBuyer/:buyer_uid', (req, res) => {
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const buyer_uid = req.params.buyer_uid;
  const merchant_memo = buyer_uid?.split(':')[1];

  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, result) => {
    if (err) {
      return res.json({ message: 'Token is invalid' });
    }
    if (result)
      conn.query('SELECT * FROM followers WHERE buyer_uid=?', [merchant_memo], (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ data: order_row });
      });
  });
});

//buyer
merchantHub.get('/getBuyerA/:buyer_uid', (req, res) => {
  console.warn('get buyer');
  //getting store is
  const buyer_uid = req.params.buyer_uid;
  const merchant_memo = buyer_uid?.split(':')[1];
  conn.query('SELECT * FROM buyer WHERE user_uid = ?', [merchant_memo], (err, order_row) => {
    if (err) {
      return res.json({ message: err });
    }
    return res.json({ message: 'Retrieved', data: order_row });
  });
});
merchantHub.get('/getBuyer/:buyer_uid', (req, res) => {
  console.warn('get buyer');

  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1];
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  //getting store is
  const buyer_uid = req.params.buyer_uid;
  const merchant_memo = buyer_uid?.split(':')[1];
  console.warn(merchant_memo);
  //verifying the user token
  jwt.verify(token, process.env.SERVER_KEY, (err, buyer_uid) => {
    if (err && buyer_uid.length == 0) {
      return res.json({ message: 'Token is invalid' });
    }
    if (merchant_memo)
      conn.query('SELECT * FROM buyer WHERE user_uid = ?', [merchant_memo], (err, order_row) => {
        if (err) {
          return res.json({ message: err });
        }
        return res.json({ message: 'Retrieved', data: order_row });
      });
  });
});

// Generate random short code
function generateShortCode() {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = '';
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

// Shorten URL endpoint
merchantHub.post('/shorten', async (req, res) => {
  const { longUrl } = req.body;

  try {
    const shortCode = generateShortCode();
    await conn.query(
      'INSERT INTO links (short_code, long_url) VALUES (?, ?)',
      [shortCode, longUrl],
      (err, result) => {
        if (err) {
          return res.json({ message: err });
        }
        if (result.length > 0) {
          return res.json({ shortUrl: `https://aflaosi.com/${shortCode}` });
        }
      }
    );
  } catch (error) {
    return res.json({ error: error });
  }
});

//add blog
merchantHub.post('/addBlog', (req, res) => {
  const { id, title, snippet, imageUrl, videoUrl, author, date, isPublished } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (err, business_name) => {
    if (err) {
      return res.json({ message: 'Token is invalid' });
    }
    if (business_name)
      conn.query(
        'INSERT INTO blog(id,title,snippet, image_url,video_url,author,date,is_published) VALUES(?,?,?,?,?,?,?,?)',
        [id, title, snippet, imageUrl, videoUrl, author, date, isPublished],
        (err, results) => {
          if (err) {
            console.error('Error finding review:', err);
            return res.json({ message: 'Database error' });
          }
          if (results.length > 0) {
            return res.json({ message: 'Blog added updated.' });
          }
        }
      );
  });
});
//get blogs
merchantHub.get('/blog/:id', async (req, res) => {
  const { id } = req.params;

  try {
    const query = `SELECT * FROM blog WHERE id = ? AND is_published = 1`;
    const results = await runQuery(query, [id]);
    const post = results[0] || {};

    const title = post.title || 'Aflaosi Insights';
    const description = post.snippet || 'Read the latest updates on Aflaosi Marketplace.';
    const imageUrl = post.image_url || 'https://aflaosi.com/icons/banner.png';
    const appUrl = `https://aflaosi.com/blog/${id}`;

    return res.send(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${title}</title>
          <meta property="og:type" content="article">
          <meta property="og:title" content="${title}">
          <meta property="og:description" content="${description}">
          <meta property="og:image" content="${imageUrl}">
          <meta property="og:image:width" content="1200">
          <meta property="og:image:height" content="630">
          <meta name="twitter:card" content="summary_large_image">
          <meta name="twitter:title" content="${title}">
          <meta name="twitter:description" content="${description}">
          <meta name="twitter:image" content="${imageUrl}">
          <meta http-equiv="refresh" content="0;url=${appUrl}" />
        </head>
        <body>
          <p>Loading article...</p>
        </body>
      </html>
    `);
  } catch (error) {
    console.error('Blog share error:', error);
    res.status(500).send('Error loading article');
  }
});

merchantHub.get('/getBlog', (req, res) => {
  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // Get paginated blog
  let sql = 'SELECT * FROM blog';
  let params = [];

  sql += 'ORDER BY date LIMIT ? OFFSET ? DESC';
  params.push(limit, offset);

  conn.query(sql, params, (err, order_row) => {
    if (err) {
      return res.json({ message: err });
    }
    // Get total count for pagination info
    let sql2 = 'SELECT COUNT(*) as total FROM blog';
    let params2 = [];

    sql2 += 'ORDER BY date DESC';
    conn.query(sql2, params2, (countErr, countResult) => {
      if (countErr) {
        return res.json({ message: countErr });
      }
      const total = countResult[0]?.total || 0;
      return res.json({
        message: 'Data retrieved',
        data: order_row,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    });
  });
});

//delete a blog
merchantHub.post('/deleteBlog', (req, res) => {
  const { id } = req.body;
  // Extracting the authorization header and token
  const authHeader = req.headers['authorization']; // Use lowercase 'authorization'
  const token = authHeader?.split(' ')[1]; // Get the token after 'Bearer'
  // If token is missing, return an error
  if (!token) {
    return res.json({ message: 'Token is required' });
  }
  jwt.verify(token, process.env.SERVER_KEY, (error, valid) => {
    if (error || valid == null) {
      return res.json({ message: 'Invalid Token' });
    }
    conn.query('DELETE FROM blog WHERE id =?', [id], (err, results) => {
      if (err) {
        console.error('Error finding blog:', err);
        return res.json({ message: 'Database error' });
      }

      if (results) {
        return res.json({ message: 'Blog deleted' });
      }
    });
  });
});

//get withdrwal request

merchantHub.get('/getWRequest', (req, res) => {
  // Pagination params (default: page 1, limit 10)
  const page = parseInt(req.query.page) > 0 ? parseInt(req.query.page) : 1;
  const limit = parseInt(req.query.limit) > 0 ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;

  // Get paginated blog
  let sql = 'SELECT * FROM adminWithdrawalRequests WHERE status=?';
  let params = ['pending'];

  sql += 'ORDER BY created_at LIMIT ? OFFSET ? DESC';
  params.push('pending', limit, offset);

  conn.query(sql, params, (err, order_row) => {
    if (err) {
      return res.json({ message: err });
    }
    // Get total count for pagination info
    let sql2 = 'SELECT COUNT(*) as total FROM adminWithdrawalRequests WHERE status ?';
    let params2 = [''];

    sql2 += 'ORDER BY created_at DESC';
    conn.query(sql2, params2, (countErr, countResult) => {
      if (countErr) {
        return res.json({ message: countErr });
      }
      const total = countResult[0]?.total || 0;
      return res.json({
        message: 'Data retrieved',
        data: order_row,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    });
  });
});

module.exports = { merchantHub };
//merchantHub.listen(3000,()=>{console.log('business hub server started!!')});
