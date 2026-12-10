const nodemailer = require('nodemailer');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 587,
  secure: false,
  auth: {
    user: process.env.MAIL_USER,
    pass: process.env.MAIL_PASS,
  },
});

async function sendEmail(to, subject, html) {
  if (!to) return;

  await transporter.sendMail({
    from: 'Aflaosi Auctions <support@aflaosi.com>',
    to,
    subject,
    html,
  });
}

module.exports = { sendEmail };
