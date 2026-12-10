const express = require('express');
const router = express.Router();
router.use(express.json({ limit: '20mb' }));
router.use(express.urlencoded({ limit: '20mb', extended: true }));
const { google } = require('googleapis');
const conn = require('../config/db');

// Initialize Google Content API using your Marketplace Master Service Account
// This allows your backend to create accounts in the background without vendor login popups
const masterAuthClient = new google.auth.JWT(
  process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
  null,
  process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, '\n'),
  ['https://www.googleapis.com/auth/content']
);

const merchantContentApi = google.content({
  version: 'v2.1',
  auth: masterAuthClient,
});

/**
 * Endpoint triggered when a user subscribes on the app or website
 * POST /api/channels/google/activate
 */
router.post('/google/activate', async (req, res) => {
  const { vendorId, businessName, expiryDate } = req.body;

  // 1. Structural Payload Validations
  if (!vendorId || !businessName || !expiryDate) {
    return res.status(400).send({
      message: 'Missing required parameters: vendorId, businessName, and expiryDate are mandatory.',
    });
  }

  try {
    const masterMcaId = process.env.GOOGLE_MASTER_MCA_ID; // Your parent marketplace account ID

    console.log(
      `[MCA] Provisioning automated Google sub-account for Vendor: ${businessName} (${vendorId})`
    );

    // 2. Instruct the Google MCA Framework to provision an isolated sub-account store container
    const googleResponse = await merchantContentApi.accounts.insert({
      merchantId: masterMcaId,
      requestBody: {
        name: `${businessName} Storefront`,
        websiteUrl: `https://aflaosi.com/api/store/${vendorId}`, // Inherits root domain verification automatically
        adultContent: false,
      },
    });

    const provisionedMerchantId = googleResponse.data.id;
    console.log(`[MCA] Google Sub-Account Created Successfully. ID: ${provisionedMerchantId}`);

    // 3. Persist the sub-account identity and subscription wall cutoff date directly into MySQL
    // We store the subscription expiry directly inside the date token tracker column
    await conn.query(
      `
      INSERT INTO vendor_integrations (vendor_id, platform, google_merchant_id, token_expires_at, status)
      VALUES (?, 'google', ?, ?, 'active')
      ON DUPLICATE KEY UPDATE 
        google_merchant_id = VALUES(google_merchant_id),
        token_expires_at = VALUES(token_expires_at),
        status = 'active'
      `,
      [vendorId, provisionedMerchantId, expiryDate]
    );

    // 4. Return clean JSON response confirming completion back to your Flutter client platform

    console.log(
      `✅ 'Google Merchant Center integration successful! You can now sync your products and manage your listings directly from our platform. ${provisionedMerchantId} expire at ${expiryDate}'`
    );
  } catch (error) {
    console.error(
      'Merchant subscription onboarding automation crash:',
      error.response?.data || error
    );
  }
});

module.exports = router;
