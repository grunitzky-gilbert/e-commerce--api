const cron = require('node-cron');
const db = require('../config/db');

const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });

cron.schedule('*/10 * * * *', async () => {
  const expired = await runQuery(
    `SELECT * FROM payment_deadlines
     WHERE status='pending' AND deadline < NOW()`
  );

  for (const row of expired) {
    const suspendUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await runQuery(
      `INSERT INTO suspensions (user_id, reason, suspended_until)
       VALUES (?, 'Payment default', ?)`,
      [row.buyer_id, suspendUntil]
    );

    await runQuery(`UPDATE payment_deadlines SET status='expired' WHERE id=?`, [row.id]);

    console.log(`🚫 User ${row.buyer_id} suspended until ${suspendUntil}`);
  }
});
