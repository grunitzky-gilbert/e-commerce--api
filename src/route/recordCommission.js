const conn = require('../config/db');
const recordAffiliateStat = require('./recordAffiliateStat');
const { sendEmail } = require('./email.service');

async function recordAgentCommission(
  transaction_id,
  product_code,
  merchant_uid,
  agentCode,
  orderId,
  subTotal
) {
  try {
    // Validate input parameters comprehensively
    if (!transaction_id || !orderId || !merchant_uid || !agentCode || !subTotal) {
      return { success: false, message: 'Missing required validation fields.' };
    }

    // Step 1: Securely check agent link status using standard promises
    const [agentRows] = await conn
      .promise()
      .query(
        'SELECT id, expiring_date FROM agent_business_registrations WHERE agent_code = ? AND merchant_uid = ?',
        [agentCode, merchant_uid]
      );

    // FIX: Standardized return payload to prevent system breakdown crashes
    if (!agentRows || agentRows.length === 0) {
      console.log('❌ No registration record found.');
      return { success: false, message: 'No active agent link established for this merchant.' };
    }

    const expiryDate = new Date(agentRows[0].expiring_date);
    const now = new Date();

    if (expiryDate > now) {
      console.log(`✅ Active! This credit is valid until: ${expiryDate.toLocaleString()}`);

      // Step 2: Prevent duplicate tracking entries
      const [existing] = await conn
        .promise()
        .query('SELECT id FROM agentcommissiontrack WHERE transaction_id = ? AND agentCode = ?', [
          transaction_id,
          agentCode,
        ]);

      if (existing.length > 0) {
        return { success: false, message: 'Commission already recorded for this transaction.' };
      }

      // Step 3: Clean Financial Math Matrix
      const total_paid = (8 / 100) * subTotal + subTotal; // Adds 8% tax/levy baseline markup
      const service_fee = (6 / 100) * total_paid; // 6% escrow platform fee

      // FIX: Forces clean decimal precision right here before hitting your database layers
      const rawCommission = (20 / 100) * service_fee; // 20% cut of the platform escrow fee
      const commissionValue = parseFloat(rawCommission.toFixed(2));

      // Step 4: Write to transaction tracking table
      await conn.promise().query(
        `INSERT INTO agentcommissiontrack 
           (product_code, agentCode, commission, merchant_uid, transaction_id, product_sold, status, date, type) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          product_code || 'N/A',
          agentCode,
          commissionValue,
          merchant_uid,
          transaction_id,
          orderId, // product_sold tracking point
          'escrow',
          new Date(),
          'sale',
        ]
      );

      console.log(
        `✅ Pending commission of GHS ${commissionValue.toFixed(2)} recorded for agent ${agentCode}`
      );

      // Fire off background stats collector safely with unified naming scheme
      const [agentMeta] = await conn
        .promise()
        .query('SELECT name, email FROM agents WHERE referral_code = ?', [agentCode]);

      // 2. Extract business name for contextual display
      const [merchantMeta] = await conn
        .promise()
        .query('SELECT business_name FROM businesses WHERE merchant_uid = ?', [merchant_uid]);

      if (agentMeta.length > 0) {
        // Fire off the notification array in the background safely
        sendAgentSaleNotificationEmail({
          agentEmail: agentMeta[0].agentEmail,
          agentName: agentMeta[0].fName,
          businessName:
            merchantMeta.length > 0 ? merchantMeta[0].business_name : 'Your Referred Store',
          orderId: orderId,
          commissionAmount: commissionValue,
          expiryDate: agentRows[0].expiring_date, // Pulls the deadline directly from our first query row
        });
      }
      recordAffiliateStat({
        itemName: orderId,
        product_code: product_code || 'N/A',
        agentCode: agentCode,
        merchantUid: merchant_uid,
        orders: 1,
        quantityBought: 1,
        commissionMade: commissionValue,
      }).catch((err) => console.error('📊 Stats Engine Background Failure:', err.message));

      return {
        success: true,
        message: `Commission successfully recorded for agent ${agentCode}`,
        commission: commissionValue,
      };
    } else {
      console.log(
        `❌ Expired. This credit ran out on: ${expiryDate.toLocaleString()}. Cleaning up database...`
      );

      // Step 5: Clean out expired links automatically using row key IDs
      await conn
        .promise()
        .query('DELETE FROM agent_business_registrations WHERE id = ?', [agentRows[0].id]);

      console.log('🗑️ Expired registration link completely cleaned from active stack.');

      // FIX: Provide explicit object return detailing expiration action
      return {
        success: false,
        message: 'Agent registration credit has expired. Record has been pruned.',
      };
    }
  } catch (error) {
    console.error('❌ Critical Error inside recordAgentCommission:', error);
    return {
      success: false,
      message: 'Internal server error processing commission assets.',
      error: error.message,
    };
  }
}

function sendAgentSaleNotificationEmail({
  agentEmail,
  agentName,
  businessName,
  orderId,
  commissionAmount,
  expiryDate,
}) {
  const cleanAgentName = agentName || 'Valued Partner';
  const cleanBusinessName = businessName || 'A merchant in your network';
  const displayCommission =
    typeof commissionAmount === 'number' ? commissionAmount.toFixed(2) : commissionAmount;

  const subjectLine = `💰 Commission Earned! New Sale processed by ${cleanBusinessName}`;

  // Format the deadline cleanly (e.g., "September 15, 2026")
  let formattedDeadline = expiryDate;
  try {
    if (expiryDate) {
      formattedDeadline = new Date(expiryDate).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
    }
  } catch (e) {
    console.error(`Deadline date formatting fallback used ${e}`);
  }

  sendEmail(
    agentEmail,
    subjectLine,
    `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 580px; margin: 30px auto; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 12px rgba(103, 58, 183, 0.05);">
      
      <!-- Premium Brand Header (Aflaosi Deep Purple) -->
      <div style="background-color: #673AB7; padding: 35px 24px; text-align: center;">
        <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 700; letter-spacing: 3px; text-transform: uppercase;">Aflaosi Partners</h1>
        <p style="color: #e9d8fd; margin: 5px 0 0 0; font-size: 14px; letter-spacing: 1px; font-weight: 500;">Recurring Revenue Statement</p>
      </div>
      
      <!-- Main Content Area -->
      <div style="padding: 40px 35px; color: #2d3748; line-height: 1.6;">
        <h2 style="color: #673AB7; margin-top: 0; font-size: 20px; font-weight: 600;">Good news, ${cleanAgentName}!</h2>
        
        <p style="font-size: 15px; color: #4a5568;">Your referral engine is actively working. A business tied to your network—<strong>${cleanBusinessName}</strong>—has successfully finalized an escrow transaction on the platform (Order ID: #${orderId}).</p>
        
        <!-- Financial Breakdown Matrix -->
        <div style="background-color: #f8fafc; border-left: 4px solid #673AB7; padding: 22px; margin: 30px 0; border-radius: 0 8px 8px 0;">
          <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #4a5568;">
            <tr>
              <td style="padding: 6px 0; font-weight: 600; color: #2d3748;">Source Merchant:</td>
              <td style="padding: 6px 0; text-align: right;">${cleanBusinessName}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; font-weight: 600; color: #2d3748;">Order Reference:</td>
              <td style="padding: 6px 0; text-align: right; font-family: monospace;">#${orderId}</td>
            </tr>
            <tr style="border-top: 1px solid #edf2f7;">
              <td style="padding: 12px 0 0 0; font-size: 16px; font-weight: 700; color: #673AB7;">Your Commission:</td>
              <td style="padding: 12px 0 0 0; text-align: right; font-size: 18px; font-weight: 700; color: #673AB7;">GHS ${displayCommission}</td>
            </tr>
          </table>
        </div>

        <!-- Active Deadline Verification Callout -->
        <div style="background-color: #fffaf0; border: 1px solid #feebc8; padding: 18px; margin: 25px 0; border-radius: 10px; text-align: center;">
          <span style="font-size: 13px; font-weight: 700; color: #dd6b20; text-transform: uppercase; letter-spacing: 0.5px; display: block; margin-bottom: 4px;">⏳ Active Account Status Window</span>
          <p style="margin: 0; font-size: 15px; color: #7b341e; font-weight: 600;">
            Your partner profile is fully active until: <span style="color: #673AB7; font-weight: 700;">${formattedDeadline || 'N/A'}</span>
          </p>
          <p style="margin: 6px 0 0 0; font-size: 12px; color: #9c4221; line-height: 1.4;">
            To maximize tracking volumes before your deadline lapses, keep sharing their product listings across your social networks!
          </p>
        </div>

        <!-- Dashboard Action Button -->
        <div style="text-align: center; margin: 35px 0;">
          <a href="https://partners.aflaosi.com" style="background-color: #673AB7; color: #ffffff; padding: 14px 32px; font-weight: 600; font-size: 15px; text-decoration: none; border-radius: 8px; display: inline-block; box-shadow: 0 4px 12px rgba(103, 58, 183, 0.25);">
            Access Partner Balance
          </a>
        </div>
        
        <hr style="border: 0; border-top: 1px solid #edf2f7; margin: 30px 0;">
        
        <!-- Corporate Ecosystem Footer -->
        <p style="font-size: 12px; color: #718096; text-align: center; line-height: 1.8; margin: 0;">
          Commissions are processed and updated dynamically in your wallet ledger.<br>
          Thank you for scaling trusted, secure commerce through Aflaosi.<br>
          <a href="https://partners.aflaosi.com" style="color: #673AB7; text-decoration: none; font-weight: 500;">partners.aflaosi.com</a>
        </p>
      </div>
    </div>
  `
  );
}

module.exports = recordAgentCommission;
