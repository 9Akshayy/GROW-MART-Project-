const fs = require('fs');
const path = require('path');

// Lightweight .env loader (no external dependency needed)
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

/**
 * GroMart Core Business Configuration & Constants
 */
module.exports = {
  PORT: process.env.PORT || 3005,
  JWT_SECRET: process.env.JWT_SECRET || 'gromart-dev-secret-key-change-in-prod',
  JWT_EXPIRES_IN: '7d',

  // 1 RP = ₹0.10 (10 Paisa) -> 10 RP = ₹1.00
  RP_TO_INR_RATE: 0.10,

  // 10-Level Generation Plan Percentages (of Order Total RP in INR)
  MLM_LEVEL_PERCENTAGES: {
    1: 0.20,   // Level 1 (Direct Sponsor): 20%
    2: 0.17,   // Level 2: 17%
    3: 0.14,   // Level 3: 14%
    4: 0.11,   // Level 4: 11%
    5: 0.08,   // Level 5: 8%
    6: 0.05,   // Level 6: 5%
    7: 0.02,   // Level 7: 2%
    8: 0.01,   // Level 8: 1%
    9: 0.005,  // Level 9: 0.5%
    10: 0.0025 // Level 10: 0.25%
  },

  // Pickup Point Commissions (of Order Total RP in INR)
  PICKUP_OWNER_COMMISSION_RATE: 0.20, // 20%
  PICKUP_REFERRER_BONUS_RATE: 0.03,   // 3%

  // Monthly Payout & Deductions (Paid every 10th of the month)
  PAYOUT_DAY_OF_MONTH: 10,
  TDS_VALID_PAN_RATE: 0.05,   // 5% TDS if PAN is valid
  TDS_INVALID_PAN_RATE: 0.20, // 20% TDS if PAN is missing/invalid
  ADMIN_CHARGE_RATE: 0.05,    // 5% Admin Charges

  // Minimum monthly grocery purchase in INR to unlock next month's payout
  MIN_MONTHLY_PURCHASE_INR: 2500,

  // Indian PAN format: 5 uppercase letters, 4 digits, 1 uppercase letter
  PAN_REGEX: /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/,

  // Email OTP & Google Login configuration
  OTP_EXPIRY_MINUTES: 10,
  GOOGLE_CLIENT_ID:
    process.env.GOOGLE_CLIENT_ID ||
    '767743556783-7bs13u2tn8re47bhq402u9ct7u0l466s.apps.googleusercontent.com',
  SMTP_HOST: process.env.SMTP_HOST || '',
  SMTP_PORT: Number(process.env.SMTP_PORT || 587),
  SMTP_SECURE: process.env.SMTP_SECURE === 'true',
  SMTP_USER: process.env.SMTP_USER || process.env.GMAIL_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || '',
  SMTP_FROM: process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@gromart.in',
};
