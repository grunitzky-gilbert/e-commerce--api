/* eslint-env node */
const express = require('express');
// 2️⃣ Initialize Express app
const app = express();

// Middleware (optional, but good to have for parsing JSON request bodies)
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ limit: '20mb', extended: true }));

const WebSocket = require('ws');
const { merchantHub } = require('./merchantHub');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const http = require('http');
const { initAuctionWebSocket } = require('./route/auctionWebScoket');
const { initChatWebSocket } = require('./route/chatWebSocket');
const { startReverseSchedulers } = require('./route/auctionScheduler');
const { initReverseAuctionWebSocket } = require('./route/reverseAuction');
const { startReverseScheduler } = require('./route/reverseAuctionScheduler');

const PORT = process.env.PORT || 3000;
// 3️⃣ Mount your router under /api
app.use('/api', merchantHub);
// 4️⃣ Create HTTP server using the Express 'app'
const server = http.createServer(app);

// Initialize WebSocket Servers
const chatWSS = new WebSocket.Server({ noServer: true });
const auctionWSS = new WebSocket.Server({ noServer: true });
const reverse_auction_WSS = new WebSocket.Server({ noServer: true });

initChatWebSocket(chatWSS);
initAuctionWebSocket(auctionWSS);
startReverseSchedulers(auctionWSS);
startReverseScheduler(reverse_auction_WSS);
initReverseAuctionWebSocket(reverse_auction_WSS);
// 5️⃣ Attach WebSocket upgrade listener to the HTTP server
server.on('upgrade', (req, socket, head) => {
  const pathname = req.url;

  if (pathname === '/wss/chat') {
    chatWSS.handleUpgrade(req, socket, head, (ws) => {
      chatWSS.emit('connection', ws, req);
    });
  } else if (pathname === '/wss/auction') {
    auctionWSS.handleUpgrade(req, socket, head, (ws) => {
      auctionWSS.emit('connection', ws, req);
    });
  } else if (pathname === '/wss/reverse') {
    reverse_auction_WSS.handleUpgrade(req, socket, head, (ws) => {
      reverse_auction_WSS.emit('connection', ws, req);
    });
  } else {
    socket.destroy();
  }
});

server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
