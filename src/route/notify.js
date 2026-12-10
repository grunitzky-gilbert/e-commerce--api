const express = require('express');
const router = express.Router();
const admin = require('firebase-admin');
const serviceAccount = require('../serviceAccount.json');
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
router.use(express.json({ limit: '20mb' }));
router.use(express.urlencoded({ limit: '20mb', extended: true }));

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
router.post('/notify', async (req, res) => {
  try {
    const { recipientToken, type, metadata } = req.body;

    // 1. Content Registry for Titles and Bodies
    // This makes it easy to add more Aflaosi-specific events later
    const notificationRegistry = {
      CHAT: {
        title: `Message from ${metadata.peerNickname || 'Partner'}`,
        body: metadata.text || 'You have a new message.',
      },
      NEW_ORDERS: {
        title: '💰 New Order Received!',
        body: 'A business you registered has a new sale. Tap to view.',
      },
      ORDER_ACCEPTED: {
        title: '✅ Order Accepted',
        body: 'The merchant has accepted the order and is preparing it.',
      },
      ORDER_SHIPPED: {
        title: '🚚 Order Shipped',
        body: 'Great news! The order is on its way to the customer.',
      },
      ORDER_DELIVERED: {
        title: '🏁 Order Delivered',
        body: 'Success! The customer has received their order.',
      },
      ORDER_WIN: {
        title: '🏆 Auction Won!',
        body: 'Congratulations! You have won the auction bid.',
      },
      NEW_INSPECTION: {
        title: '🏆 You Have New Inspection',
        body: 'Congratulations! Your product has been booked for inspection.',
      },
      OFFLINE_PAY: {
        title: '🏆 Action Required',
        body: 'You have a debit, login to pay your service and avoid getting suspended',
      },
    };

    // Use the registry or a default fallback
    const content = notificationRegistry[type] || {
      title: 'Aflaosi Update',
      body: 'You have a new activity on your account.',
    };

    // 2. The Data Payload
    // This MUST match your Flutter _navigateByType arguments
    const message = {
      token: recipientToken,
      notification: {
        title: content.title,
        body: content.body,
      },
      data: {
        type: String(type),
        peerId: String(metadata.peerId || ''), // Used for callCenter.getBusiness
        senderId: String(metadata.senderId || ''),
        peerNickname: String(metadata.peerNickname || ''),
        peerAvatar: String(metadata.peerAvatar || ''),
        click_action: 'FLUTTER_NOTIFICATION_CLICK',
      },
      android: {
        priority: 'high',
        notification: {
          channelId: 'aflaosi_general', // Ensure this matches your Flutter setup
          sound: 'default',
        },
      },
      apns: {
        payload: {
          aps: {
            contentAvailable: true,
            sound: 'default',
            badge: 1,
          },
        },
      },
    };

    // 3. Dispatch to Firebase
    const response = await messaging.send(message);

    // Logging the success (helpful for debugging partner commissions)
    console.log(
      `[Notification Sent] Type: ${type} to Token: ${recipientToken.substring(0, 10)}...`
    );

    res.status(200).json({
      success: true,
      message: `${type} notification dispatched.`,
      messageId: response,
    });
  } catch (error) {
    console.error('FCM Dispatch Error:', error);
    res.status(500).json({ error: 'Failed to dispatch notification' });
  }
});

module.exports = router;
