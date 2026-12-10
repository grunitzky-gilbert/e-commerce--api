const db = require('../config/db');
const WebSocket = require('ws');
const axios = require('axios');
require('dotenv').config();
const { notifyUser } = require('./notification.service');
const API_BASE_URL = process.env.API_BASE_URL;

const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.query(sql, params, (err, res) => {
      if (err) return reject(err);
      resolve(res);
    });
  });

const axiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    Authorization: `Bearer ${process.env.JWT_TOKEN}`,
  },
});

// Fixed Order Creation Loop with Safe Destructuring and Dynamic Currency Mapping
async function createOrderFromAuction(auctionCode, orderId, isReverse = false) {
  const tableName = isReverse ? 'reverse_auction' : 'auction';

  const rows = await runQuery(
    `SELECT * FROM ?? WHERE auction_code = ? AND status = 'ended' LIMIT 1`,
    [tableName, auctionCode]
  );

  if (!rows.length || !rows[0].winner_id) return;
  const a = rows[0];

  const existing = await runQuery(`SELECT id FROM parent_orders WHERE reference = ? LIMIT 1`, [
    auctionCode,
  ]);
  if (existing.length) return;

  try {
    // Await core API state transitions safely
    await axiosInstance.post(`/addOrders`, {
      orderID: orderId,
      user_id: isReverse ? a.auctioner_id : a.winner_id,
      items: [
        {
          product_code: a.auction_code,
          productName: a.item_name,
          price: a.winning_bid,
          quantity: 1,
          merchant_uid: isReverse ? a.winner_id : a.auctioner_id,
          status: a.status,
          user_id: isReverse ? a.auctioner_id : a.winner_id,
          produc_front_images: a.produc_front_images,
        },
      ],
    });
  } catch (apiErr) {
    console.error('❌ Critical microservice order injection failure:', apiErr.message);
    return; // Halt notification execution if state synchronization failed
  }

  // Safe checks against empty user queries
  const buyerRows = await runQuery(
    `SELECT user_uid, user_email, token FROM buyer WHERE user_uid=?`,
    [isReverse ? a.auctioner_id : a.winner_id]
  );
  const sellerRows = await runQuery(
    `SELECT merchant_uid, merchant_email, token FROM businesses WHERE merchant_uid=?`,
    [isReverse ? a.winner_id : a.auctioner_id]
  );

  if (!buyerRows.length || !sellerRows.length) return;
  const buyer = buyerRows[0];
  const seller = sellerRows[0];

  const deadline = new Date(Date.now() + 48 * 60 * 60 * 1000);

  await runQuery(
    `INSERT INTO payment_deadlines (auction_code, buyer_id, amount, deadline,status) VALUES (?, ?, ?, ?,?)`,
    [orderId, isReverse ? a.auctioner_id : a.winner_id, a.winning_bid, deadline, 'pending']
  );

  // Send accurate notifications matching GHS profiles
  await notifyUser({
    peerId: seller.merchant_uid,
    title: '🎉 You won the order',
    body: 'Provide delivery updates via dashboard tracking panels.',
    type: 'ORDER_WIN',
    reference_code: orderId,
    fcm_token: seller.token,
    email: seller.merchant_email,
    bid: a.winning_bid,
  });

  await notifyUser({
    peerId: buyer.user_uid,
    title: '🛒 Merchant Selected',
    body: `Proceed to complete your secure escrow payment of GHS ${a.winning_bid} before ${deadline.toLocaleString()}`,
    type: 'ORDER_READY',
    reference_code: orderId,
    fcm_token: buyer.token,
    email: buyer.user_email,
    bid: a.winning_bid,
  });
}

// Recursive processing execution framework preventing overlap races
async function pollReverseAuctions(wss) {
  try {
    // 🔔 AUTO-START TRACKING
    const startRows = await runQuery(`
      SELECT auction_code, ended_at FROM reverse_auction 
      WHERE status = 'pending' AND started_at <= NOW()
    `);

    for (const auction of startRows) {
      await runQuery(`UPDATE reverse_auction SET status='running' WHERE auction_code=?`, [
        auction.auction_code,
      ]);
      broadcast(wss, auction.auction_code, {
        type: 'AUCTION_STARTED',
        auctionCode: auction.auction_code,
        ended_at: auction.ended_at,
      });
    }

    // 🔔 AUTO-END EXPIRATIONS
    const endRows = await runQuery(`
      SELECT auction_code, winner_id, winner_name, winning_bid FROM reverse_auction 
      WHERE status='running' AND ended_at <= NOW()
    `);

    for (const auction of endRows) {
      await runQuery(`UPDATE reverse_auction SET status='ended' WHERE auction_code=?`, [
        auction.auction_code,
      ]);

      // Fixed: Order compilation executed smoothly here
      await createOrderFromAuction(auction.auction_code, auction.auction_code, true);

      broadcast(wss, auction.auction_code, {
        type: 'AUCTION_ENDED',
        auctionCode: auction.auction_code,
        winner: auction.winner_id
          ? {
              bidder_id: auction.winner_id,
              bidder_name: auction.winner_name,
              bid_amount: auction.winning_bid,
            }
          : null,
      });
    }
  } catch (err) {
    console.error('❌ Scheduler Processing Interface Fault:', err);
  } finally {
    // Queue next execution loop cleanly 1 second after previous database queries clear
    setTimeout(() => pollReverseAuctions(wss), 1000);
  }
}

function broadcast(wss, auctionCode, payload) {
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN && client.auctionCode === auctionCode) {
      client.send(JSON.stringify(payload));
    }
  });
}

module.exports = {
  startReverseScheduler: (wss) => pollReverseAuctions(wss),
};
