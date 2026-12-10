const db = require('../config/db');
const WebSocket = require('ws');

const auctionRooms = {}; // auctionCode => Set<WebSocket>
const auctionsTimers = {}; // auctionCode => Timeout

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

// ==============================
// INIT AUCTION WEBSOCKET
// ==============================
function initAuctionWebSocket(wss) {
  wss.on('connection', (ws) => {
    console.log('🟢 Auction client connected');

    ws.on('message', async (msg) => {
      try {
        const data = JSON.parse(msg.toString());

        // =============================
        // JOIN AUCTION
        // =============================
        if (data.type === 'JOIN_AUCTION') {
          const auctionCode = data.auction_code;
          if (!auctionCode) return;

          ws.auctionCode = auctionCode;

          if (!auctionRooms[auctionCode]) {
            auctionRooms[auctionCode] = new Set();
          }

          auctionRooms[auctionCode].add(ws);

          console.log(
            `👥 Joined auction ${auctionCode} | Clients: ${auctionRooms[auctionCode].size}`
          );
          return;
        }

        // =============================
        // NEW BID
        // =============================
        if (data.type === 'NEW_BID') {
          const auctionCode = data.auctionCode || ws.auctionCode;
          if (!auctionCode) return;

          const { bidder_id, bidder_name, bid_amount, store_image } = data;

          console.log(`💰 Bid ${bid_amount} by ${bidder_name} | Auction ${auctionCode}`);

          // 1️⃣ Validate auction
          const auctionRows = await runQuery(
            `SELECT status FROM auction WHERE auction_code = ? LIMIT 1`,
            [auctionCode]
          );

          if (!auctionRows.length) return;

          if (auctionRows[0].status === 'ended') {
            ws.send(JSON.stringify({ type: 'AUCTION_ENDED', auctionCode }));
            return;
          }

          // 2️⃣ Save bid (FULL HISTORY)
          await runQuery(
            `INSERT INTO bid
              (bidder_name, bidder_uid, store_image, time, price, auction_code)
             VALUES (?, ?, ?, NOW(), ?, ?)`,
            [bidder_name, bidder_id, store_image, bid_amount, auctionCode]
          );

          // 3️⃣ Get highest bid (authoritative)
          const highestRows = await runQuery(
            `SELECT bidder_uid, bidder_name, price
             FROM bid
             WHERE auction_code = ?
             ORDER BY price DESC, time ASC
             LIMIT 1`,
            [auctionCode]
          );

          const highestBid = highestRows[0];

          const isHighest =
            highestBid &&
            highestBid.bidder_uid === bidder_id &&
            Number(highestBid.price) === Number(bid_amount);

          // 4️⃣ Update auction table if highest
          if (isHighest) {
            await runQuery(
              `UPDATE auction
               SET winning_bid = ?, winner_id = ?, winner_name = ?
               WHERE auction_code = ?`,
              [highestBid.price, highestBid.bidder_uid, highestBid.bidder_name, auctionCode]
            );
          }

          // 5️⃣ Broadcast update
          auctionRooms[auctionCode]?.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(
                JSON.stringify({
                  type: 'BID_UPDATE',
                  auctionCode,
                  bidder_id,
                  bidder_name,
                  bid_amount,
                  store_image,
                  isHighest,
                  currentWinner: highestBid
                    ? {
                        bidder_id: highestBid.bidder_uid,
                        bidder_name: highestBid.bidder_name,
                        bid_amount: highestBid.price,
                      }
                    : null,
                })
              );
            }
          });
        }

        // =============================
        // START AUCTION
        // =============================
        if (data.type === 'START_AUCTION') {
          const auctionCode = data.auctionCode || ws.auctionCode;
          const duration = Number(data.duration);

          if (!auctionCode || !duration) return;
          if (auctionsTimers[auctionCode]) return;

          await runQuery(
            `UPDATE auction
             SET status='running',
                 started_at=NOW(),
                 ended_at=DATE_ADD(NOW(), INTERVAL ? SECOND)
             WHERE auction_code=?`,
            [duration, auctionCode]
          );

          // Notify clients
          auctionRooms[auctionCode]?.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(
                JSON.stringify({
                  type: 'AUCTION_STARTED',
                  auctionCode,
                  ended_at: new Date(Date.now() + duration * 1000).toISOString(),
                })
              );
            }
          });

          // ⏱ Auction Timer
          auctionsTimers[auctionCode] = setTimeout(async () => {
            await runQuery(
              `UPDATE auction SET status='ended', ended_at=NOW()
               WHERE auction_code=?`,
              [auctionCode]
            );

            const winnerRows = await runQuery(
              `SELECT winner_id, winner_name, winning_bid
               FROM auction
               WHERE auction_code=?`,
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

            delete auctionsTimers[auctionCode];
          }, duration * 1000);
        }
      } catch (err) {
        console.error('❌ Auction WS error:', err);
      }
    });

    // =============================
    // DISCONNECT
    // =============================
    ws.on('close', () => {
      const code = ws.auctionCode;
      if (code && auctionRooms[code]) {
        auctionRooms[code].delete(ws);
        if (auctionRooms[code].size === 0) {
          delete auctionRooms[code];
        }
      }
      console.log('🔴 Auction client disconnected');
    });
  });

  console.log('✅ Auction WebSocket mounted on /wss/auction');
}

module.exports = { initAuctionWebSocket };
