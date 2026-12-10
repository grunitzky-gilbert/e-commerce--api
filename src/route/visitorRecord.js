const express = require('express');
const router = express.Router();
const conn = require('../config/db');
const jwt = require('jsonwebtoken');
const cors = require('cors');

// Utility to run promise queries easily
const runQuery = (sql, params) => conn.promise().query(sql, params);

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
router.post('/recordAffiliateStat', async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authorization token required' });

    // Verify JWT
    jwt.verify(token, process.env.SERVER_KEY, async (err, decoded) => {
      if (err || !decoded) return res.status(403).json({ message: 'Invalid or expired token' });

      const {
        itemName,
        product_code,
        agentCode,
        merchantUid,
        quantityBought = 0,
        visitor = 0,
        orders = 0,
        commissionMade = 0,
      } = req.body;

      if (!itemName || !product_code || !agentCode || !merchantUid) {
        return res.status(400).json({ message: 'Missing required fields' });
      }

      const today = new Date().toISOString().slice(0, 10);

      // Check if record already exists for this agent + product + date
      const [existing] = await runQuery(
        `SELECT * FROM affiliatestat 
         WHERE product_code=? AND agentCode=? AND merchantUid=? AND DATE(date)=?`,
        [product_code, agentCode, merchantUid, today]
      );

      if (existing.length > 0) {
        // Update the existing record (aggregate stats)
        await runQuery(
          `UPDATE affiliatestat 
           SET quantityBought = quantityBought + ?, 
               visitor = visitor + ?, 
               orders = orders + ?, 
               commissionMade = commissionMade + ? 
           WHERE product_code=? AND agentCode=? AND merchantUid=? AND DATE(date)=?`,
          [
            quantityBought,
            visitor,
            orders,
            commissionMade,
            product_code,
            agentCode,
            merchantUid,
            today,
          ]
        );

        return res.json({
          status: true,
          message: 'Affiliate stat updated successfully',
        });
      } else {
        // Insert new record
        await runQuery(
          `INSERT INTO affiliatestat 
           (itemName, product_code, agentCode, merchantUid, quantityBought, visitor, orders, date, commissionMade)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            itemName,
            product_code,
            agentCode,
            merchantUid,
            quantityBought,
            visitor,
            orders,
            new Date(),
            commissionMade,
          ]
        );

        return res.json({
          status: true,
          message: 'Affiliate stat recorded successfully',
        });
      }
    });
  } catch (error) {
    console.error('Affiliate Stat Error:', error);
    return res.status(500).json({
      status: false,
      message: 'Internal server error',
      error: error.message,
    });
  }
});

module.exports = router;
