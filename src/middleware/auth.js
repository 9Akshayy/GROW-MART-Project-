const jwt = require('jsonwebtoken');
const config = require('../config');
const { getDb } = require('../db/database');

function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  const token = authHeader.slice(7);
  try {
    const payload = jwt.verify(token, config.JWT_SECRET);
    const db = getDb();
    const user = db.prepare(`
      SELECT id, member_code, name, email, phone, role, sponsor_id, is_active,
             address, dob, aadhaar_number,
             bank_account_holder, bank_name, bank_account_number, bank_ifsc,
             pan_number, pan_card_file, pan_verified, created_at
      FROM users WHERE id = ?
    `).get(payload.userId);

    if (!user) {
      return res.status(401).json({ error: 'User not found.' });
    }
    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Access denied for your role.' });
    }
    next();
  };
}

module.exports = { authenticate, authorize };
