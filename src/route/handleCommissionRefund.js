const conn = require('../config/db');

/**
 * Reverse agent commissions when a transaction is refunded or cancelled.
 *
 * @param {string} transaction_id - The transaction ID of the refunded order.
 */
async function handleCommissionRefund(transaction_id) {
  try {
    // Step 1: Get all commission records linked to this transaction
    const [records] = await conn
      .promise()
      .query(`SELECT * FROM agentcommissiontrack WHERE transaction_id = ?`, [transaction_id]);

    if (records.length === 0) {
      console.log(`⚠️ No commission records found for transaction ${transaction_id}`);
      return { success: false, message: 'No commission found for this transaction' };
    }

    for (const record of records) {
      const { agentCode, commission, status } = record;

      // Step 2: Only reverse if commission was approved
      if (status === 'paid') {
        // Deduct the commission from agent's wallet
        await conn
          .promise()
          .query(`UPDATE agents SET agentWallet = agentWallet - ? WHERE agentId = ?`, [
            commission,
            agentCode,
          ]);

        // Mark the commission record as reversed
        await conn
          .promise()
          .query(
            `UPDATE agentcommissiontrack SET status = 'reversed' WHERE transaction_id = ? AND agentCode = ?`,
            [transaction_id, agentCode]
          );

        console.log(
          `❌ Reversed commission ${commission} for agent ${agentCode} (transaction ${transaction_id})`
        );
      } else {
        // If it's still pending, just cancel it (no wallet deduction)
        await conn
          .promise()
          .query(
            `UPDATE agentcommissiontrack SET status = 'canceled' WHERE transaction_id = ? AND agentCode = ?`,
            [transaction_id, agentCode]
          );

        console.log(
          `🟡 Pending commission cancelled for agent ${agentCode} (transaction ${transaction_id})`
        );
      }
    }

    return { success: true, message: 'Commission reversal process completed.' };
  } catch (error) {
    console.error('❌ Error reversing commission:', error);
    return { success: false, message: 'Server error while reversing commission.' };
  }
}

module.exports = handleCommissionRefund;
