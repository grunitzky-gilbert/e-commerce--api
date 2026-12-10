const { sendPush } = require('./push.service');
const { sendEmail } = require('./email.service');
const db = require('../config/db');

const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.query(sql, params, (err, res) => {
      if (err) reject(err);
      resolve(res);
    });
  });

async function notifyUser({ peerId, title, body, type, reference_code, fcm_token, email, bid }) {
  // 1️⃣ In-App
  await runQuery(
    `INSERT INTO notifications (user_id, title, body, type, reference_code)
     VALUES (?, ?, ?, ?, ?)`,
    [
      peerId,
      title,
      `You are expected to pay ${bid} plus 10 percent of the bid as delivery fee ${bid * (10 / 100)}. Total Payable is ${bid + bid * (10 / 100)}. Failure to pay, your account will be suspended 12 - 48 hours`,
      type,
      reference_code,
    ]
  );

  // 2️⃣ Push
  await sendPush(fcm_token, title, body, {
    type,
    reference_code,
    bid,
  });

  // 3️⃣ Email
  await sendEmail(email, title, `<h3>${title}</h3><p>${body}</p>`);
}

module.exports = { notifyUser };
