const conn = require('../config/db');

/**
 * Automatically approves agent commissions for orders delivered
 * more than X days ago and not refunded/cancelled.
 *
 * @param {number} graceDays - Number of days to wait before approval (default: 7)
 */
const runQuery = (sql, params = []) =>
  new Promise((resolve, reject) => {
    conn.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });

async function autoApprovePayment(graceDays = 2) {
  try {
    // Step 1: Find eligible payment (linked to completed transactions)
    const [eligible] = await conn.promise().query(
      `SELECT *
         FROM orders 
         WHERE status = 'delivered'
           AND DATE(delivery_date) <= DATE_SUB(CURDATE(), INTERVAL ? DAY)`,
      [graceDays]
    );

    if (eligible.length === 0) {
      console.log('ℹ️ No pending payment eligible for approval today.');
      return;
    }

    console.log(`🧾 Found ${eligible.length} pending payment eligible for auto-approval.`);

    // Step 2: Approve and credit business
    for (const record of eligible) {
      const parent_order = await runQuery('SELECT * FROM parent_orders WHERE id = ?', [
        record['parent_order_id'],
      ]);
      const reviews = await runQuery('SELECT * FROM review WHERE orderID = ?', [
        record['reference'],
      ]);

      if (!reviews) {
        const updateTransactionQuery = `
            UPDATE businesstransaction 
            SET status = ? 
            WHERE recipient_Id = ? AND merchant_uid=?
        `;
        conn.query(
          updateTransactionQuery,
          ['paid', parent_order['reference'], record['merchant_uid']],
          (err, transactionResult) => {
            console.log(transactionResult);
            if (err) {
              return conn.rollback(() => {
                return;
              });
            }

            //get business and update its balance
            // ✅ Commit both updates
            conn.commit((err) => {
              if (err) {
                return conn.rollback(() => {
                  return;
                });
              }

              const deliveryFee = record['total_amount'] * 0.08;
              const total = record['total_amount'] + deliveryFee;
              const platformFee = total * 0.06;
              const payable = total - platformFee;

              conn.query('UPDATE businesses SET balance = balance + ? WHERE merchant_uid = ?', [
                payable,
                record['merchant_uid'],
              ]);
            });
          }
        );
      }
    }

    console.log('🎉 Auto payment approval process completed successfully.');
  } catch (error) {
    console.error('❌ Error during auto payment approval:', error);
  }
}

module.exports = autoApprovePayment;
