const conn = require('../config/db');

/**
 * Automatically approves agent commissions for orders delivered
 * more than X days ago and not refunded/cancelled.
 *
 * @param {number} graceDays - Number of days to wait before approval (default: 7)
 */
async function autoApproveAgentCommissions(graceDays = 7) {
  try {
    // Step 1: Find eligible commissions (linked to completed transactions)
    const [eligible] = await conn.promise().query(
      `SELECT act.*, o.status AS order_status, o.delivery_date
         FROM agentcommissiontrack act
         JOIN orders o ON act.transaction_id = o.id
         WHERE act.status = 'pending'
           AND o.status = 'delivered'
           AND DATE(o.delivery_date) <= DATE_SUB(CURDATE(), INTERVAL ? DAY)`,
      [graceDays]
    );

    if (eligible.length === 0) {
      console.log('ℹ️ No pending commissions eligible for approval today.');
      return;
    }

    console.log(`🧾 Found ${eligible.length} pending commissions eligible for auto-approval.`);

    // Step 2: Approve and credit agents
    for (const record of eligible) {
      const { transaction_id, agentCode, commission } = record;

      // Update commission status
      await conn
        .promise()
        .query(
          `UPDATE agentcommissiontrack SET status='paid' WHERE transaction_id=? AND agentCode=?`,
          [transaction_id, agentCode]
        );

      // Credit agent’s wallet
      await conn
        .promise()
        .query(`UPDATE agents SET agentWallet = agentWallet + ? WHERE agentId = ?`, [
          commission,
          agentCode,
        ]);

      console.log(
        `✅ Commission of ${commission} approved and credited for agent ${agentCode} (transaction ${transaction_id})`
      );
    }

    console.log('🎉 Auto-approval process completed successfully.');
  } catch (error) {
    console.error('❌ Error during auto commission approval:', error);
  }
}

module.exports = autoApproveAgentCommissions;
