const { sendPush } = require('./push.service');
const { sendEmail } = require('./email.service');
const db = require('./config/db');

const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.query(sql, params, (err, res) => {
      if (err) reject(err);
      resolve(res);
    });
  });

async function notifyUser_user({
  peerId,
  peerAvatar,
  peerNickname,
  title,
  type,
  senderId,
  fcm_token,
  email,
}) {
  // 1️⃣ In-App
  await runQuery(
    `INSERT INTO notifications (user_id, title, body, type, reference_code)
     VALUES (?, ?, ?, ?, ?)`,
    [peerId, title, 'You have a new message', type, senderId]
  );

  // 2️⃣ Push
  await sendPush(fcm_token, title, 'You have receive new message', {
    peerId: peerId,
    peerAvatar: peerAvatar,
    peerNickname: peerNickname,
    type: type,
    senderId: senderId,
  });

  // 3️⃣ Email
  await sendEmail(email, title, `<h3>${title}</h3><p>You have new message</p>`);
}

module.exports = { notifyUser_user };
