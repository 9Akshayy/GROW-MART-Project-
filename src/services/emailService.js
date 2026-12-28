const crypto = require('crypto');
const nodemailer = require('nodemailer');
const config = require('../config');

function isSmtpConfigured() {
  return Boolean(config.SMTP_HOST && config.SMTP_USER && config.SMTP_PASS);
}

function generateOtpCode() {
  return crypto.randomInt(100000, 1000000).toString();
}

function createTransporter() {
  return nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    auth: {
      user: config.SMTP_USER,
      pass: config.SMTP_PASS,
    },
  });
}

/**
 * Send a real 6-digit OTP email via SMTP (Gmail / custom SMTP).
 * Throws an error with status 503 if SMTP is not configured.
 */
async function sendOtpEmail({ to, code, purpose }) {
  if (!isSmtpConfigured()) {
    const err = new Error(
      'Real Email OTP is not configured yet. Set SMTP_HOST, SMTP_USER, and SMTP_PASS (e.g. Gmail App Password) in .env and restart the server.'
    );
    err.status = 503;
    throw err;
  }

  const label = purpose === 'REGISTER' ? 'Registration Verification' : 'Login Verification';
  const subject = `GroMart ${label} OTP: ${code}`;
  const text = `Your GroMart one-time password (OTP) for ${label.toLowerCase()} is ${code}. It is valid for ${config.OTP_EXPIRY_MINUTES} minutes. Do not share this code with anyone.`;
  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="color:#0c831f;margin:0 0 8px;">GroMart</h2>
      <p style="color:#334155;font-size:14px;margin:0 0 16px;">Your OTP for <strong>${label}</strong> is:</p>
      <div style="font-size:32px;font-weight:800;letter-spacing:6px;color:#0f172a;background:#f0fdf4;border:1px dashed #16a34a;border-radius:10px;padding:14px;text-align:center;">
        ${code}
      </div>
      <p style="color:#64748b;font-size:12px;margin:16px 0 0;">This code expires in ${config.OTP_EXPIRY_MINUTES} minutes. If you did not request this, please ignore this email.</p>
    </div>
  `;

  const transporter = createTransporter();
  await transporter.sendMail({
    from: config.SMTP_FROM,
    to,
    subject,
    text,
    html,
  });

  return { delivery_mode: 'smtp' };
}

module.exports = {
  isSmtpConfigured,
  generateOtpCode,
  sendOtpEmail,
};
