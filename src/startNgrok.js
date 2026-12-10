/* eslint-env node */
const ngrok = require('ngrok');
const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');

// Initialize Firebase Admin SDK
const serviceAccount = require('./serviceAccount.json');
//the above will help me generate the secret key
try {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    databaseURL: process.env.fr_bs_url,
  });
  console.log('Firebase Admin SDK initialized successfully');
} catch (error) {
  console.error('Failed to initialize Firebase Admin SDK:', error);
}
const db = admin.firestore();

async function updateEnvAndFirestore() {
  try {
    // Start ngrok on port 3000
    const url = await ngrok.connect(3000);
    const apiBaseUrl = `${url}`;

    // Update .env file
    const envPath = path.join(__dirname, '..', '.env');
    let envContent = fs.readFileSync(envPath, 'utf8');
    if (envContent.match(/^API_BASE_URL=.*$/m)) {
      envContent = envContent.replace(/^API_BASE_URL=.*$/m, `API_BASE_URL="${apiBaseUrl}"`);
    } else {
      envContent += `\nAPI_BASE_URL="${apiBaseUrl}"\n`;
    }
    fs.writeFileSync(envPath, envContent, 'utf8');

    // Update Firestore (example: config/apiBaseUrl doc)
    await db.collection('URL').doc('id').set({ baseUrl: apiBaseUrl, updatedAt: new Date() });

    console.log(`ngrok started: ${url}`);
    console.log(`.env updated with API_BASE_URL=${apiBaseUrl}`);
    console.log(`Firestore updated with API_BASE_URL=${apiBaseUrl}`);
  } catch (err) {
    console.error('Error starting ngrok or updating:', err);
  }
}

// Run every 6 hours (21600000 ms)
updateEnvAndFirestore();
setInterval(async () => {
  await ngrok.disconnect();
  await ngrok.kill();
  await updateEnvAndFirestore();
}, 21600000);
