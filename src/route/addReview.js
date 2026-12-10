const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const conn = require('../config/db');
const cors = require('cors');

// Utility to run promise queries easily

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
// Middleware (optional, but good to have for parsing JSON request bodies)
router.use(express.json({ limit: '20mb' }));
router.use(express.urlencoded({ limit: '20mb', extended: true }));

// 🔐 Middleware for JWT verification
function verifyToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ message: 'Access denied. Token missing.' });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ message: 'Invalid or expired token.' });
    }

    req.user = user;
    next();
  });
}

// 🧾 POST: Update reference and recipient_Id
router.post('/addReview', verifyToken, async (req, res) => {
  const {
    merchantId,
    delivery_status,
    customerId,
    rating,
    review,
    delivery_date,
    orderID,
    amount,
  } = req.body;

  if (
    !merchantId ||
    !delivery_status ||
    !customerId ||
    !rating ||
    !review ||
    !delivery_date ||
    !orderID
  ) {
    return res.status(400).json({
      message: 'delivery status, rating, and comment are required fields.',
    });
  }

  conn.beginTransaction((err) => {
    if (err) {
      return res.status(500).json({ message: 'Database transaction start error', error: err });
    }

    // 1️⃣ Update parent_orders reference
    const updateParentQuery = `
      INSERT INTO review(merchantId,delivery_status,customerId,rating,review,delivery_date,orderID) 
      VALUES(?,?,?,?,?,?,?)
    `;

    conn.query(
      updateParentQuery,
      [merchantId, delivery_status, customerId, rating, delivery_date, orderID],
      (err, parentResult) => {
        console.log(parentResult);
        if (err) {
          return conn.rollback(() => {
            return res.status(500).json({ message: 'Error updating parent_orders', error: err });
          });
        }

        // 2️⃣ Update businesstransaction recipient_Id

        if (delivery_status == 'yes') {
          const updateTransactionQuery = `
            UPDATE businesstransaction 
            SET status = ? 
            WHERE recipient_Id = ? AND merchant_uid=?
        `;

          conn.query(
            updateTransactionQuery,
            ['paid', orderID, merchantId],
            (err, transactionResult) => {
              console.log(transactionResult);
              if (err) {
                return conn.rollback(() => {
                  res
                    .status(500)
                    .json({ message: 'Error updating businesstransaction', error: err });
                });
              }

              const deliveryFee = amount * 0.08;
              const total = amount + deliveryFee;
              const platformFee = total * 0.06;
              const payable = total - platformFee;

              conn.query('UPDATE businesses SET balance = balance + ? WHERE merchant_uid = ?', [
                payable,
                merchantId,
              ]);
              // ✅ Commit both updates
              conn.commit((err) => {
                if (err) {
                  return conn.rollback(() => {
                    return res
                      .status(500)
                      .json({ message: 'Transaction commit failed', error: err });
                  });
                }

                return res.status(200).json({
                  message: 'Review added successfully',
                });
              });
            }
          );
        }
      }
    );
  });
});

module.exports = router;
