const express = require('express');
const cors = require('cors');
const { handleWhatsAppMessage } = require('../controllers/whatsappController');

const router = express.Router();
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
router.post('/webhook', handleWhatsAppMessage);

module.exports = router;
