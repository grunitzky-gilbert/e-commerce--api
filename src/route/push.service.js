const admin = require('firebase-admin');
const serviceAccount = require('../serviceAccount.json');

// Only initialize if there are no apps already active
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    // ... any other config you had
  });
  console.log('Firebase Admin SDK initialized successfully');
} else {
  // Use the already initialized app
  admin.app();
}
async function sendPush(token, title, body, data = {}) {
  if (!token) return;

  await admin.messaging().send({
    token,
    notification: { title, body },
    data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])),
  });
}

module.exports = { sendPush };
