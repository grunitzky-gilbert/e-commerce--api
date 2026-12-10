const conn = require('../config/db');
const WebSocket = require('ws');
const { notifyUser_user } = require('./notification.service');

const clients = new Map(); // userId => Set<WebSocket>

const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    conn.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });
async function notifyChatReceiver(msg) {
  // 1️⃣ Buyer
  const [buyer] = await runQuery(
    `SELECT user_uid, user_email, token, user_name, user_photo
     FROM buyer WHERE user_uid=?`,
    [msg.receiver]
  );

  if (buyer) {
    const [seller_1] = await runQuery(
      `SELECT merchant_uid, merchant_email, token, business_name, business_photo
     FROM businesses WHERE merchant_uid=?`,
      [msg.sender]
    );
    const [agent_1] = await runQuery(
      `SELECT agentId, agentEmail, AgentToken, fName, agentPicture
     FROM agents WHERE agentId=?`,
      [msg.sender]
    );
    return notifyUser_user({
      peerId: msg.receiver,
      peerAvatar: seller_1 ? `${seller.business_photo}` : `${agent_1.agentPicture}`,
      peerNickname: seller_1 ? `${seller.business_name}` : `${agent_1.fName}`,
      title: 'New message',
      body: msg.type === 'text' ? msg.messagew : 'Sent you a message',
      type: 'CHAT',
      senderId: msg.sender,
      fcm_token: buyer.token,
      email: buyer.user_email,
    });
  }

  // 2️⃣ Seller
  const [seller] = await runQuery(
    `SELECT merchant_uid, merchant_email, token, business_name, business_photo
     FROM businesses WHERE merchant_uid=?`,
    [msg.receiver]
  );

  if (seller) {
    const [buyer_2] = await runQuery(
      `SELECT user_uid, user_email, token, user_name, user_photo
     FROM buyer WHERE user_uid=?`,
      [msg.sender]
    );
    const [agent_2] = await runQuery(
      `SELECT agentId, agentEmail, AgentToken, fName, agentPicture
     FROM agents WHERE agentId=?`,
      [msg.sender]
    );

    return notifyUser_user({
      peerId: msg.receiver,
      peerAvatar: buyer_2 ? `${buyer_2.user_photo}` : `${agent_2.agentPicture}`,
      peerNickname: buyer_2 ? `${buyer_2.user_name}` : `${agent_2.fName}`,
      title: 'New message',
      body: msg.type === 'text' ? msg.messagew : 'Sent you a message',
      type: 'CHAT',
      senderId: msg.sender,
      fcm_token: seller.token,
      email: seller.merchant_email,
    });
  }

  // 3️⃣ Agent
  const [agent] = await runQuery(
    `SELECT agentId, agentEmail, AgentToken, fName, agentPicture
     FROM agents WHERE agentId=?`,
    [msg.receiver]
  );

  if (agent) {
    const [buyer_3] = await runQuery(
      `SELECT user_uid, user_email, token, user_name, user_photo
     FROM buyer WHERE user_uid=?`,
      [msg.sender]
    );
    const [seller_3] = await runQuery(
      `SELECT merchant_uid, merchant_email, token, business_name, business_photo
     FROM businesses WHERE merchant_uid=?`,
      [msg.sender]
    );
    return notifyUser_user({
      peerId: msg.receiver,
      peerAvatar: buyer_3 ? `${buyer_3.user_photo}` : `${seller_3.business_photo}`,
      peerNickname: buyer_3 ? `${buyer_3.user_name}` : `${seller_3.business_name}`,
      title: 'New message',
      body: msg.type === 'text' ? msg.messagew : 'Sent you a message',
      type: 'CHAT',
      senderId: msg.sender,
      fcm_token: agent.AgentToken,
      email: agent.agentEmail,
    });
  }
}

async function initChatWebSocket(wss) {
  wss.on('connection', (ws) => {
    console.log('🟢 Chat client connected');

    ws.on('message', async (data) => {
      try {
        const msg = JSON.parse(data);

        // ================= REGISTER USER =================
        if (msg.type === 'register') {
          ws.userId = msg.userId;

          if (!clients.has(msg.userId)) {
            clients.set(msg.userId, new Set());
          }
          clients.get(msg.userId).add(ws);

          console.log(`👤 User ${msg.userId} registered`);
          return;
        }

        // ================= CHAT MESSAGE =================
        if (!['text', 'image', 'voice'].includes(msg.type)) return;

        const timestamp = new Date().toISOString().slice(0, 19).replace('T', ' ');

        // Save message
        await runQuery(
          `INSERT INTO chats 
           (sender, receiver, messagew, name, image, timestamp, type, who, fileUrl)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            msg.sender,
            msg.receiver,
            msg.messagew || '',
            msg.name,
            msg.image,
            timestamp,
            msg.type,
            msg.who,
            msg.fileUrl || '',
          ]
        );

        // ================= SEND REALTIME =================
        const receiverSockets = clients.get(msg.receiver);
        if (receiverSockets) {
          receiverSockets.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(msg));
            }
          });
        }

        // Echo to sender
        const senderSockets = clients.get(msg.sender);
        if (senderSockets) {
          senderSockets.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(msg));
            }
          });
        }

        // ================= OFFLINE NOTIFICATION =================
        if (!receiverSockets || receiverSockets.size === 0) {
          await notifyChatReceiver(msg);
        }
      } catch (err) {
        console.error('❌ Chat WS Error:', err);
      }
    });

    ws.on('close', () => {
      if (ws.userId && clients.has(ws.userId)) {
        clients.get(ws.userId).delete(ws);
        if (clients.get(ws.userId).size === 0) {
          clients.delete(ws.userId);
        }
      }
      console.log('🔴 Chat client disconnected');
    });
  });

  console.log('✅ Chat WebSocket mounted');
}

module.exports = { initChatWebSocket };
