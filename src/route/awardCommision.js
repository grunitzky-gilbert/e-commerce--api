const conn = require('../config/db');

/**
 * Update the commission status for all agents tied to a transaction.
 *
 * @param {string} transaction_id - The transaction ID shared across multiple agents.
 * @param {string} status - The new status ('escrow', 'paid', 'cancelled', 'canceled).
 */
async function updateAgentCommissionStatus(transaction_id, status) {
  try {
    // Step 1: Validate status
    const validStatuses = ['escrow', 'paid', 'pending', 'canceled'];
    if (!validStatuses.includes(status)) {
      return { success: false, message: 'Invalid commission status provided.' };
    }

    // Step 2: Get all commission records for this transaction
    const [commissions] = await conn
      .promise()
      .query(`SELECT * FROM agentcommissiontrack WHERE transaction_id = ?`, [transaction_id]);

    if (commissions.length === 0) {
      return { success: false, message: 'No commission records found for this transaction.' };
    }

    // Step 3: Update all commission statuses
    await conn
      .promise()
      .query(`UPDATE agentcommissiontrack SET status = ? WHERE transaction_id = ?`, [
        status,
        transaction_id,
      ]);

    // Step 4 (Optional): If approved, credit all agents’ wallets
    if (status === 'paid') {
      for (const record of commissions) {
        const { agentCode, commission } = record;
        await conn
          .promise()
          .query(`UPDATE agents SET agentWallet = agentWallet + ? WHERE agentId = ?`, [
            commission,
            agentCode,
          ]);
      }
    }

    console.log(
      `✅ Updated ${commissions.length} commission record(s) to '${status}' for transaction ${transaction_id}`
    );

    return {
      success: true,
      message: `Commission status updated to '${status}' for all linked agents.`,
      affectedAgents: commissions.map((a) => a.agentCode),
    };
  } catch (error) {
    console.error('❌ Error updating commission status:', error);
    return { success: false, message: 'Server error while updating commission status.' };
  }
}

module.exports = updateAgentCommissionStatus;
