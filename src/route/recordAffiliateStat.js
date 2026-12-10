const conn = require('../config/db');

/**
 * Records or updates affiliate statistics for an agent & product.
 *
 * @param {Object} params - The data to record.
 * @param {string} params.itemName - Name of the product.
 * @param {string} params.product_code - Unique product code.
 * @param {string} params.agentCode - Unique agent code.
 * @param {string} params.merchantUid - Merchant unique ID.
 * @param {number} [params.quantityBought=0] - Quantity sold.
 * @param {number} [params.visitor=0] - Number of visitors.
 * @param {number} [params.orders=0] - Number of orders.
 * @param {number} [params.commissionMade=0] - Commission earned.
 *
 * @returns {Promise<{status: boolean, message: string}>}
 */
async function recordAffilliateStat({
  itemName,
  product_code,
  agentCode,
  merchantUid,
  quantityBought = 0,
  visitor = 0,
  orders = 0,
  commissionMade = 0,
}) {
  try {
    if (!itemName || !product_code || !agentCode || !merchantUid) {
      return { status: false, message: 'Missing required fields' };
    }

    const today = new Date().toISOString().slice(0, 10);

    // Check if the record already exists for this product + agent + merchant today
    const [existing] = await conn.promise().query(
      `SELECT * FROM affiliatestat
         WHERE agentCode=? AND merchantUid=? AND DATE(date)=?`,
      [agentCode, merchantUid, today]
    );

    if (existing.length > 0) {
      // Update existing record
      await conn.promise().query(
        `UPDATE affiliatestat
           SET quantityBought = quantityBought + ?,
               visitor = visitor + ?,
               orders = orders + ?,
               commissionMade = commissionMade + ?
           WHERE product_code=? AND agentCode=? AND merchantUid=? AND DATE(date)=?`,
        [
          quantityBought,
          visitor,
          orders,
          commissionMade,
          product_code,
          agentCode,
          merchantUid,
          today,
        ]
      );

      return { status: true, message: 'Affiliate stat updated successfully' };
    } else {
      // Insert new record
      await conn.promise().query(
        `INSERT INTO affiliatestat
           (itemName, product_code, agentCode, merchantUid, quantityBought, visitor, orders, date, commissionMade)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          itemName,
          product_code,
          agentCode,
          merchantUid,
          quantityBought,
          visitor,
          orders,
          new Date(),
          commissionMade,
        ]
      );

      return { status: true, message: 'Affiliate stat recorded successfully' };
    }
  } catch (error) {
    console.error('Affiliate Stat Error:', error);
    return { status: false, message: 'Database error: ' + error.message };
  }
}

module.exports = recordAffilliateStat;
