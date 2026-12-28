const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { getDb } = require('../db/database');
const { generateMemberCode } = require('../services/mlmService');
const { authenticate } = require('../middleware/auth');
const { isSmtpConfigured, generateOtpCode, sendOtpEmail } = require('../services/emailService');

const router = express.Router();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function signToken(user) {
  return jwt.sign({ userId: user.id, role: user.role }, config.JWT_SECRET, {
    expiresIn: config.JWT_EXPIRES_IN,
  });
}

function sanitizeUser(user) {
  if (!user) return null;
  const { password_hash, ...safe } = user;
  return safe;
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function verifyAndConsumeOtp(db, email, code, purpose) {
  const cleanEmail = normalizeEmail(email);
  const cleanCode = String(code || '').trim();
  if (!cleanCode) {
    return { ok: false, error: 'Email OTP is required.' };
  }

  const row = db.prepare(`
    SELECT * FROM otp_codes
    WHERE email = ? AND purpose = ? AND used = 0
    ORDER BY id DESC
    LIMIT 1
  `).get(cleanEmail, purpose);

  if (!row) {
    return { ok: false, error: 'No active OTP found for this email. Please click Send OTP first.' };
  }

  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(row.id);
    return { ok: false, error: 'OTP has expired. Please request a new OTP.' };
  }

  if (row.code !== cleanCode) {
    return { ok: false, error: 'Invalid OTP code. Please check and try again.' };
  }

  db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(row.id);
  return { ok: true };
}

function resolveSponsor(db, sponsorCode) {
  if (sponsorCode && String(sponsorCode).trim()) {
    const sponsor = db
      .prepare('SELECT id, member_code, name FROM users WHERE UPPER(member_code) = UPPER(?)')
      .get(String(sponsorCode).trim());
    if (!sponsor) {
      return { error: `Invalid Sponsor ID "${sponsorCode}". Please enter a valid referral code or leave it blank.` };
    }
    return { sponsor };
  }
  const defaultSponsor = db
    .prepare("SELECT id, member_code, name FROM users WHERE role = 'MEMBER' ORDER BY id ASC LIMIT 1")
    .get();
  return { sponsor: defaultSponsor || null };
}

/**
 * GET /api/auth/config
 * Tells the client whether Google OAuth and SMTP email OTP are configured.
 */
router.get('/config', (req, res) => {
  res.json({
    google_enabled: Boolean(config.GOOGLE_CLIENT_ID),
    google_client_id: config.GOOGLE_CLIENT_ID || null,
    smtp_configured: isSmtpConfigured(),
    otp_expiry_minutes: config.OTP_EXPIRY_MINUTES,
  });
});

/**
 * POST /api/auth/otp/send
 * Send a real 6-digit OTP to the user's email via SMTP for LOGIN or REGISTER.
 */
router.post('/otp/send', async (req, res) => {
  try {
    if (!isSmtpConfigured()) {
      return res.status(503).json({
        error: 'Real Email OTP is not configured yet. Add SMTP_HOST, SMTP_USER, and SMTP_PASS (Gmail App Password) to .env and restart the server.',
      });
    }

    const cleanEmail = normalizeEmail(req.body.email);
    const purpose = String(req.body.purpose || '').trim().toUpperCase();

    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!['LOGIN', 'REGISTER'].includes(purpose)) {
      return res.status(400).json({ error: 'OTP purpose must be LOGIN or REGISTER.' });
    }

    const db = getDb();
    const existing = db.prepare('SELECT id, is_active FROM users WHERE LOWER(email) = LOWER(?)').get(cleanEmail);

    if (purpose === 'LOGIN') {
      if (!existing) {
        return res.status(404).json({ error: 'No account found with this email. Please register first.' });
      }
      if (existing.is_active === 0) {
        return res.status(403).json({ error: 'This account has been disabled by Super Admin.' });
      }
    } else if (purpose === 'REGISTER' && existing) {
      return res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
    }

    // Invalidate previous unused OTPs for this email & purpose
    db.prepare('UPDATE otp_codes SET used = 1 WHERE email = ? AND purpose = ? AND used = 0').run(cleanEmail, purpose);

    const code = generateOtpCode();
    const expiresAt = new Date(Date.now() + config.OTP_EXPIRY_MINUTES * 60 * 1000).toISOString();

    db.prepare(`
      INSERT INTO otp_codes (email, code, purpose, expires_at, used)
      VALUES (?, ?, ?, ?, 0)
    `).run(cleanEmail, code, purpose, expiresAt);

    await sendOtpEmail({ to: cleanEmail, code, purpose });

    res.json({
      message: `OTP sent to ${cleanEmail}. Please check your inbox (and spam folder).`,
      email: cleanEmail,
      purpose,
      expires_in_minutes: config.OTP_EXPIRY_MINUTES,
      delivery_mode: 'smtp',
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

/**
 * POST /api/auth/login-otp
 * Login using email + verified 6-digit email OTP.
 */
router.post('/login-otp', (req, res) => {
  try {
    const cleanEmail = normalizeEmail(req.body.email);
    const otp = req.body.otp;

    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const db = getDb();
    const check = verifyAndConsumeOtp(db, cleanEmail, otp, 'LOGIN');
    if (!check.ok) {
      return res.status(400).json({ error: check.error });
    }

    const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    if (user.is_active === 0) {
      return res.status(403).json({ error: 'This account has been disabled by Super Admin.' });
    }

    const token = signToken(user);
    res.json({ token, user: sanitizeUser(user) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/auth/register
 * Register a new member. Sponsor ID is optional.
 */
router.post('/register', (req, res) => {
  try {
    const { name, email, phone, password, sponsor_code } = req.body;
    const cleanEmail = normalizeEmail(email);

    if (!name || !cleanEmail || !phone || !password) {
      return res.status(400).json({
        error: 'Name, email, phone, and password are required.',
      });
    }
    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const db = getDb();
    const existingEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(cleanEmail);
    if (existingEmail) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const { sponsor, error: sponsorErr } = resolveSponsor(db, sponsor_code);
    if (sponsorErr) {
      return res.status(400).json({ error: sponsorErr });
    }

    const memberCode = generateMemberCode(db);
    const passwordHash = bcrypt.hashSync(password, 10);

    const result = db.prepare(`
      INSERT INTO users (member_code, name, email, phone, password_hash, role, sponsor_id, is_active)
      VALUES (?, ?, ?, ?, ?, 'MEMBER', ?, 1)
    `).run(memberCode, name.trim(), cleanEmail, phone.trim(), passwordHash, sponsor ? sponsor.id : null);

    const newUser = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
    const token = signToken(newUser);

    res.status(201).json({
      token,
      user: sanitizeUser(newUser),
      sponsor: sponsor ? { member_code: sponsor.member_code, name: sponsor.name } : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/auth/google
 * Real Google Sign-In using verified Google Identity Services ID token.
 */
router.post('/google', async (req, res) => {
  try {
    if (!config.GOOGLE_CLIENT_ID) {
      return res.status(503).json({
        error: 'Real Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID in Render Environment (or .env) and restart the server.',
      });
    }

    const idToken = String(req.body.id_token || req.body.credential || '').trim();
    const portal = String(req.body.portal || 'APP').trim().toUpperCase();
    const sponsorCode = req.body.sponsor_code;

    if (!idToken) {
      return res.status(400).json({ error: 'Valid Google ID token is required.' });
    }

    const verifyUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    const verifyRes = await fetch(verifyUrl);
    if (!verifyRes.ok) {
      return res.status(401).json({ error: 'Invalid or expired Google Sign-In token. Please try again.' });
    }

    const payload = await verifyRes.json();
    const validIssuers = ['https://accounts.google.com', 'accounts.google.com'];
    if (payload.aud !== config.GOOGLE_CLIENT_ID || !validIssuers.includes(payload.iss)) {
      return res.status(401).json({ error: 'Google token does not match this application.' });
    }
    if (payload.email_verified !== 'true' && payload.email_verified !== true) {
      return res.status(401).json({ error: 'Your Google email address is not verified.' });
    }

    const cleanEmail = normalizeEmail(payload.email);
    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: 'Google account did not provide a valid email address.' });
    }

    const googleSub = String(payload.sub || '').trim() || null;
    const displayName = String(payload.name || cleanEmail.split('@')[0]).trim();

    const db = getDb();
    let user = db.prepare(`
      SELECT * FROM users
      WHERE LOWER(email) = LOWER(?) OR (google_id IS NOT NULL AND google_id = ?)
    `).get(cleanEmail, googleSub || '');

    if (user) {
      if (user.is_active === 0) {
        return res.status(403).json({ error: 'This account has been disabled by Super Admin.' });
      }
      if (portal === 'APP' && !['MEMBER', 'PICKUP_OWNER'].includes(user.role)) {
        return res.status(403).json({
          error: 'Authorized backend accounts must sign in through their dedicated Admin / Super Admin portal.',
        });
      }
      if (portal === 'PICKUP_OWNER' && user.role !== 'PICKUP_OWNER') {
        return res.status(403).json({ error: 'Access denied. This portal is restricted to Pickup Point Owner accounts.' });
      }
      if (portal === 'ADMIN' && user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Access denied. This portal is restricted to Admin accounts.' });
      }
      if (portal === 'SUPER_ADMIN' && user.role !== 'SUPER_ADMIN') {
        return res.status(403).json({ error: 'Access denied. This portal is restricted to Super Admin accounts.' });
      }

      if (googleSub && !user.google_id) {
        db.prepare('UPDATE users SET google_id = ? WHERE id = ?').run(googleSub, user.id);
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      }

      const token = signToken(user);
      return res.json({ token, user: sanitizeUser(user), is_new_user: false });
    }

    if (portal !== 'APP') {
      return res.status(403).json({
        error: 'No authorized account found for this Google email on this portal.',
      });
    }

    const { sponsor, error: sponsorErr } = resolveSponsor(db, sponsorCode);
    if (sponsorErr) {
      return res.status(400).json({ error: sponsorErr });
    }

    const memberCode = generateMemberCode(db);
    const randomPassHash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);

    const result = db.prepare(`
      INSERT INTO users (member_code, name, email, phone, password_hash, role, sponsor_id, is_active, google_id)
      VALUES (?, ?, ?, '', ?, 'MEMBER', ?, 1, ?)
    `).run(memberCode, displayName, cleanEmail, randomPassHash, sponsor ? sponsor.id : null, googleSub);

    const newUser = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
    const token = signToken(newUser);

    return res.status(201).json({
      token,
      user: sanitizeUser(newUser),
      is_new_user: true,
      sponsor: sponsor ? { member_code: sponsor.member_code, name: sponsor.name } : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/auth/login
 * Supports login via email or Member Code (e.g. GM100002).
 */
router.post('/login', (req, res) => {
  try {
    const { identifier, email, password, expectedRole, portal } = req.body;
    const loginId = (identifier || email || '').trim();
    if (!loginId || !password) {
      return res.status(400).json({ error: 'Email/Member Code and password are required.' });
    }

    const db = getDb();
    const user = db.prepare(`
      SELECT * FROM users
      WHERE LOWER(email) = LOWER(?) OR UPPER(member_code) = UPPER(?)
    `).get(loginId, loginId);

    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    if (user.is_active === 0) {
      return res.status(403).json({ error: 'This account has been disabled by Super Admin.' });
    }

    // Strict portal-level role enforcement
    if (portal === 'APP' && !['MEMBER', 'PICKUP_OWNER'].includes(user.role)) {
      return res.status(403).json({
        error: 'Authorized backend accounts must sign in through their dedicated Admin / Super Admin portal.',
      });
    }
    if (portal === 'PICKUP_OWNER' && user.role !== 'PICKUP_OWNER') {
      return res.status(403).json({
        error: 'Access denied. This portal is restricted to Pickup Point Owner accounts.',
      });
    }
    if (portal === 'ADMIN' && user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Access denied. This portal is restricted to Admin accounts.' });
    }
    if (portal === 'SUPER_ADMIN' && user.role !== 'SUPER_ADMIN') {
      return res.status(403).json({ error: 'Access denied. This portal is restricted to Super Admin accounts.' });
    }

    if (expectedRole && user.role !== expectedRole) {
      return res.status(403).json({ error: `This login is restricted to ${expectedRole} accounts.` });
    }

    const token = signToken(user);
    res.json({ token, user: sanitizeUser(user) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/auth/me
 */
router.get('/me', authenticate, (req, res) => {
  const db = getDb();
  let sponsor = null;
  if (req.user.sponsor_id) {
    sponsor = db.prepare('SELECT member_code, name FROM users WHERE id = ?').get(req.user.sponsor_id);
  }
  res.json({ user: req.user, sponsor });
});

module.exports = router;
