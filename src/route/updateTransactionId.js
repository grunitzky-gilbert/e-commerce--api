const express = require('express');
const jwt = require('jsonwebtoken');
const updateTransaction = express.Router();
const conn = require('../config/db');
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
      console.error(`CORS Blocked for origin: ${origin}`);
      callback(new Error('Not allowed by Aflaosi Security Policy'));
    }
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true, // Required if you use cookies or sessions
  allowedHeaders: '*',
};
updateTransaction.use(cors(corsOptions));
updateTransaction.use(express.json({ limit: '20mb' }));
updateTransaction.use(express.urlencoded({ limit: '20mb', extended: true }));
const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    conn.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });

// 🔐 Middleware for JWT verification
function verifyToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader?.split(' ')[1];
  console.log('Token:', token);

  if (!token) {
    return res.status(401).json({ message: 'Access denied. Token missing.' });
  }

  jwt.verify(token, process.env.SERVER_KEY, (err, user) => {
    console.log('JWT Verification Error:', err);
    if (err) {
      return res.status(403).json({ message: 'Invalid or expired token.' });
    }

    req.user = user;
    next();
  });
}

// 🧾 POST: Update reference and recipient_Id
updateTransaction.post('/updateReference', verifyToken, async (req, res) => {
  const { oldReference, newReference } = req.body;

  if (!oldReference || !newReference) {
    return res.status(400).json({
      message: 'oldReference and newReference are required fields.',
    });
  }

  try {
    // ✅ Start transaction with SQL command
    await runQuery('START TRANSACTION');

    const parentResult = await runQuery(
      'UPDATE parent_orders SET reference = ? WHERE reference = ?',
      [newReference, oldReference]
    );

    const transactionResult = await runQuery(
      'UPDATE businesstransaction SET recipient_Id = ? WHERE recipient_Id = ?',
      [newReference, oldReference]
    );

    // ✅ Commit with SQL command
    await runQuery('COMMIT');

    return res.status(200).json({
      message: 'Reference and recipient_Id updated successfully',
      parent_orders_updated: parentResult.affectedRows,
      businesstransaction_updated: transactionResult.affectedRows,
      updatedBy: req.user.email || req.user.id || 'unknown',
    });
  } catch (error) {
    // ✅ Rollback with SQL command
    try {
      await runQuery('ROLLBACK');
    } catch (rollbackErr) {
      console.error('Rollback failed:', rollbackErr);
    }

    console.error('Transaction error:', error);
    return res.status(500).json({
      message: 'Error updating references',
      error: error.message,
    });
  }
});

module.exports = updateTransaction;
