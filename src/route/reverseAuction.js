const db = require('../config/db');
const WebSocket = require('ws');
const axios = require('axios');
const { notifyUser } = require('./notification.service');

const auctionRooms = {}; // auctionCode => Set<WebSocket>
const auctionsTimers = {}; // auctionCode => Timeout
const API_BASE_URL = process.env.API_BASE_URL;

// ==============================
// PROMISE QUERY HELPER
// ==============================
const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });
const axiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    Authorization: `Bearer ${process.env.JWT_TOKEN}`,
  },
});

// ==============================
// AUTO CREATE ORDER
// ==============================
async function createOrderFromAuction(auctionCode, orderId) {
  const rows = await runQuery(
    `SELECT * FROM reverse_auction
     WHERE auction_code = ? AND status = 'ended'
     LIMIT 1`,
    [auctionCode]
  );

  if (!rows.length || !rows[0].winner_id) return;

  const a = rows[0];

  axiosInstance.post(`/addOrders`, {
    orderID: orderId,
    user_id: a.auctioner_id,
    items: [
      {
        product_code: a.auction_code,
        productName: a.item_name,
        price: a.winning_bid,
        quantity: 1,
        itemColor: a.color,
        itemSize: a.size,
        merchant_uid: a.winner_id,
        status: a.status,
        user_id: a.auctioner_id,
        produc_front_images: a.produc_front_images,
        produc_back_images: a.produc_back_images,
        produc_side_images: a.produc_side_images,
      },
    ],
  });
  const [buyer] = await runQuery(`SELECT user_uid, user_email, token FROM buyer WHERE user_uid=?`, [
    a.auctioner_id,
  ]);

  const [seller] = await runQuery(
    `SELECT merchant_uid, merchant_email, token FROM businesses WHERE merchant_uid=?`,
    [a.winner_id]
  );
  // ⏱ 48 hours deadline
  const deadline = new Date(Date.now() + 48 * 60 * 60 * 1000);

  await runQuery(
    `INSERT INTO payment_deadlines
     (auction_code, buyer_id, amount, deadline,status)
     VALUES (?, ?, ?, ?,?)`,
    [orderId, a.winner_id, a.winning_bid, deadline, 'pending']
  );

  // 🔔 Seller
  await notifyUser({
    peerId: seller.merchant_uid,
    title: '🎉 You won the order',
    body: 'Provide delivery details',
    type: 'ORDER_WIN',
    reference_code: orderId,
    fcm_token: seller.token,
    email: seller.merchant_email,
    bid: a.winning_bid,
  });

  // 🔔 Buyer
  await notifyUser({
    peerId: buyer.user_uid,
    title: '🛒 Seller selected',
    body: `Proceed to complete payment of $${a.winning_bid} before ${deadline.toLocaleString()}`,
    type: 'ORDER_READY',
    reference_code: orderId,
    fcm_token: buyer.token,
    email: buyer.user_email,
    bid: a.winning_bid,
  });

  //await runQuery(`UPDATE auction SET notified=1 WHERE auction_code=?`, [a.auction_code]);
}

// ==============================
// END AUCTION (REUSABLE)
// ==============================
async function endAuction(auctionCode) {
  await runQuery(
    `UPDATE reverse_auction SET status='ended', ended_at=NOW()
     WHERE auction_code=?`,
    [auctionCode]
  );

  await createOrderFromAuction(auctionCode, auctionCode);

  const winnerRows = await runQuery(
    `SELECT winner_id, winner_name, winning_bid
     FROM reverse_auction WHERE auction_code=? LIMIT 1`,
    [auctionCode]
  );

  const winner = winnerRows[0];

  auctionRooms[auctionCode]?.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(
        JSON.stringify({
          type: 'AUCTION_ENDED',
          auctionCode,
          winner: winner?.winner_id
            ? {
                bidder_id: winner.winner_id,
                bidder_name: winner.winner_name,
                bid_amount: winner.winning_bid,
              }
            : null,
        })
      );
    }
  });

  clearTimeout(auctionsTimers[auctionCode]);
  delete auctionsTimers[auctionCode];
}

// ==============================
// INIT AUCTION WEBSOCKET
// ==============================
function initReverseAuctionWebSocket(wss) {
  wss.on('connection', (ws) => {
    console.log('🟢 Reverse Auction client connected');

    ws.on('message', async (msg) => {
      try {
        const data = JSON.parse(msg.toString());

        // =============================
        // JOIN AUCTION
        // =============================
        if (data.type === 'JOIN_AUCTION') {
          const { auction_code } = data;
          if (!auction_code) return;

          ws.auctionCode = auction_code;

          auctionRooms[auction_code] ??= new Set();
          auctionRooms[auction_code].add(ws);

          return;
        }

        // =============================
        // NEW BID (REVERSE AUCTION)
        // =============================
        if (data.type === 'NEW_BID') {
          const auctionCode = ws.auctionCode;
          if (!auctionCode) return;

          const { bidder_id, bidder_name, bid_amount, store_image } = data;

          // Validate auction
          const auctionRows = await runQuery(
            `SELECT status, auctionPrice
             FROM reverse_auction WHERE auction_code=? LIMIT 1`,
            [auctionCode]
          );

          if (!auctionRows.length) return;
          if (auctionRows[0].status === 'ended') return;

          const targetPrice = Number(auctionRows[0].auctionPrice);
          const bidPrice = Number(bid_amount);

          // Save bid history
          await runQuery(
            `INSERT INTO bid
             (bidder_name, bidder_uid, store_image, time, price, auction_code)
             VALUES (?, ?, ?, NOW(), ?, ?)`,
            [bidder_name, bidder_id, store_image, bidPrice, auctionCode]
          );

          // Get LOWEST bid
          const lowestRows = await runQuery(
            `SELECT bidder_uid, bidder_name, price
             FROM bid
             WHERE auction_code=?
             ORDER BY price ASC, time ASC
             LIMIT 1`,
            [auctionCode]
          );

          const lowest = lowestRows[0];

          const isLowest =
            lowest && lowest.bidder_uid === bidder_id && Number(lowest.price) === bidPrice;

          // Update auction winner
          if (isLowest) {
            await runQuery(
              `UPDATE reverse_auction
               SET winning_bid=?, winner_id=?, winner_name=?
               WHERE auction_code=?`,
              [lowest.price, lowest.bidder_uid, lowest.bidder_name, auctionCode]
            );
          }

          // Broadcast bid update
          auctionRooms[auctionCode]?.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(
                JSON.stringify({
                  type: 'BID_UPDATE',
                  bidder_id,
                  bidder_name,
                  bid_amount: bidPrice,
                  isLowest,
                  currentWinner: lowest,
                })
              );
            }
          });

          // 🔐 AUTO LOCK IF TARGET HIT
          if (bidPrice <= targetPrice) {
            await endAuction(auctionCode);
          }
        }

        // =============================
        // START AUCTION
        // =============================
        if (data.type === 'START_AUCTION') {
          const { auctionCode, duration } = data;
          if (!auctionCode || !duration) return;
          if (auctionsTimers[auctionCode]) return;

          await runQuery(
            `UPDATE reverse_auction
             SET status='running',
                 started_at=NOW(),
                 ended_at=DATE_ADD(NOW(), INTERVAL ? SECOND)
             WHERE auction_code=?`,
            [duration, auctionCode]
          );

          auctionsTimers[auctionCode] = setTimeout(() => endAuction(auctionCode), duration * 1000);
        }
      } catch (err) {
        console.error('❌ Auction WS error:', err);
      }
    });

    ws.on('close', () => {
      const code = ws.auctionCode;
      if (code && auctionRooms[code]) {
        auctionRooms[code].delete(ws);
        if (!auctionRooms[code].size) delete auctionRooms[code];
      }
      console.log('🔴 Reverse Auction client disconnected');
    });
  });

  console.log('✅ Reverse Auction WebSocket Ready');
}

module.exports = { initReverseAuctionWebSocket };
