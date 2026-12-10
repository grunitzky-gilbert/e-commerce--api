const admin = require('firebase-admin');
const serviceAccount = require('../serviceAccount.json');

// Only initialize if there are no apps already active
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    // ... any other config you had
  });
  console.log('Firebase Admin SDK initialized successfully');
} else {
  // Use the already initialized app
  admin.app();
}

/**
 * 📢 DIRECTION 1: Seller auctions an item -> Broadcast to ALL Buyers
 */
async function notifyAllBuyersOnAuction({ auctionId, itemName, startingPrice, Id }) {
  try {
    const title = `🔨 New Auction Live!`;
    const message = `A business from Aflaosi Business just listed a "${itemName}" starting at GHS ${startingPrice}! Tap to view and bid.`;

    const fcmPayload = {
      notification: { title, body: message },

      data: {
        type: 'standard_auction',
        click_action: 'FLUTTER_NOTIFICATION_CLICK',
        auctionId: String(auctionId),
        peerId: Id,
      },
      topic: 'buyers', // All buyer apps subscribe to this on login
    };

    await admin.messaging().send(fcmPayload);
    console.log(`📡 Broadcast dispatched to 'buyers' topic for auction #${auctionId}`);
  } catch (error) {
    console.error('❌ Error broadcasting to buyers:', error);
  }
}

/**
 * 📢 DIRECTION 2: Buyer publishes a reverse auction -> Broadcast to ALL Sellers
 */
async function notifyAllSellersOnReverseAuction({ requestId, itemName, targetPrice, Id }) {
  try {
    const title = `🙋‍♂️ New Buying Request!`;
    const message = `A buyer from Aflaosi is looking to buy "${itemName}" and has an open budget of GHS ${targetPrice}. Tap to make an offer!`;

    const fcmPayload = {
      notification: { title, body: message },

      data: {
        type: 'reverse_auction',
        requestId: String(requestId),
        peerId: Id,
        click_action: 'FLUTTER_NOTIFICATION_CLICK',
      },
      topic: 'sellers', // All seller/merchant apps subscribe to this on login
    };

    await admin.messaging().send(fcmPayload);
    console.log(
      `📡 Broadcast dispatched to 'sellers' topic for reverse auction request #${requestId}`
    );
  } catch (error) {
    console.error('❌ Error broadcasting to sellers:', error);
  }
}

module.exports = {
  notifyAllBuyersOnAuction,
  notifyAllSellersOnReverseAuction,
};
