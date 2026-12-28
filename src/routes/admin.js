const express = require('express');
const bcrypt = require('bcryptjs');
const { getDb } = require('../db/database');
const { authenticate, authorize } = require('../middleware/auth');
const { roundInr, rpToInr, generateMemberCode } = require('../services/mlmService');
const {
  previewPayout,
  generatePayoutBatch,
  getPayoutBatchById,
  generateBatchCsv,
  getCurrentYyyyMm,
} = require('../services/payoutService');

const router = express.Router();

router.use(authenticate, authorize('ADMIN', 'SUPER_ADMIN'));

/**
 * GET /api/admin/overview
 */
router.get('/overview', (req, res) => {
  const db = getDb();

  const orderStats = db.prepare(`
    SELECT
      COUNT(*) AS total_orders,
      COALESCE(SUM(CASE WHEN status != 'CANCELLED' THEN total_mrp ELSE 0 END), 0) AS total_sales_inr,
      COALESCE(SUM(CASE WHEN status != 'CANCELLED' THEN total_rp ELSE 0 END), 0) AS total_rp
    FROM orders
  `).get();

  const memberCount = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'MEMBER'").get().cnt;
  const pickupCount = db.prepare("SELECT COUNT(*) AS cnt FROM pickup_points WHERE status = 'APPROVED'").get().cnt;
  const pendingCommissions = db.prepare(`
    SELECT COALESCE(SUM(amount_inr), 0) AS amt FROM commissions WHERE status IN ('UNPAID', 'ON_HOLD')
  `).get().amt;

  const members = db.prepare(`
    SELECT u.id, u.member_code, u.name, u.email, u.phone, u.role, u.pan_number, u.pan_verified,
           u.bank_account_number, u.bank_ifsc, u.created_at,
           sp.member_code AS sponsor_code, sp.name AS sponsor_name
    FROM users u
    LEFT JOIN users sp ON sp.id = u.sponsor_id
    ORDER BY u.id DESC
    LIMIT 100
  `).all();

  res.json({
    stats: {
      total_orders: orderStats.total_orders,
      total_sales_inr: roundInr(orderStats.total_sales_inr),
      total_rp: roundInr(orderStats.total_rp),
      total_rp_inr: rpToInr(orderStats.total_rp),
      total_members: memberCount,
      approved_pickup_points: pickupCount,
      pending_payouts_inr: roundInr(pendingCommissions),
    },
    members,
  });
});

/**
 * GET /api/admin/admins (SUPER_ADMIN only)
 * List all operational Admins managed under Super Admin.
 */
router.get('/admins', authorize('SUPER_ADMIN'), (req, res) => {
  const db = getDb();
  const admins = db.prepare(`
    SELECT id, member_code, name, email, phone, role, is_active, created_at
    FROM users
    WHERE role IN ('ADMIN', 'SUPER_ADMIN')
    ORDER BY role DESC, id ASC
  `).all();
  res.json({ admins });
});

/**
 * POST /api/admin/admins (SUPER_ADMIN only)
 * Create a new operational Admin under Super Admin.
 */
router.post('/admins', authorize('SUPER_ADMIN'), (req, res) => {
  try {
    const { name, email, phone, password } = req.body;
    if (!name || !email || !phone || !password) {
      return res.status(400).json({ error: 'Name, email, phone, and password are required.' });
    }
    const db = getDb();
    const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(String(email).trim());
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const code = generateMemberCode(db);
    const hash = bcrypt.hashSync(password, 10);
    const result = db.prepare(`
      INSERT INTO users (member_code, name, email, phone, password_hash, role, sponsor_id, is_active)
      VALUES (?, ?, ?, ?, ?, 'ADMIN', NULL, 1)
    `).run(code, name.trim(), email.trim().toLowerCase(), phone.trim(), hash);

    const created = db.prepare('SELECT id, member_code, name, email, phone, role, is_active, created_at FROM users WHERE id = ?')
      .get(Number(result.lastInsertRowid));
    res.status(201).json({ admin: created });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * PUT /api/admin/admins/:id/status (SUPER_ADMIN only)
 */
router.put('/admins/:id/status', authorize('SUPER_ADMIN'), (req, res) => {
  const db = getDb();
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!target || target.role !== 'ADMIN') {
    return res.status(404).json({ error: 'Operational Admin not found.' });
  }
  const isActive = req.body.is_active ? 1 : 0;
  db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(isActive, target.id);
  res.json({ id: target.id, is_active: isActive });
});

/**
 * GET /api/admin/payouts/preview?month=YYYY-MM (SUPER_ADMIN only)
 */
router.get('/payouts/preview', authorize('SUPER_ADMIN'), (req, res) => {
  try {
    const month = req.query.month || getCurrentYyyyMm();
    const db = getDb();
    const preview = previewPayout(db, month);
    res.json(preview);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

/**
 * POST /api/admin/payouts/generate
 * Single-button trigger on the 10th of every month to process cutting (5%/20% TDS + 5% Admin).
 */
router.post('/payouts/generate', authorize('SUPER_ADMIN'), (req, res) => {
  try {
    const month = (req.body && req.body.month) || getCurrentYyyyMm();
    const db = getDb();
    const batch = generatePayoutBatch(db, month, req.user.id);
    res.status(201).json({ batch });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

/**
 * GET /api/admin/payouts/batches
 */
router.get('/payouts/batches', authorize('SUPER_ADMIN'), (req, res) => {
  const db = getDb();
  const batches = db.prepare('SELECT * FROM payout_batches ORDER BY id DESC').all();
  res.json({ batches });
});

/**
 * GET /api/admin/payouts/batches/:id
 */
router.get('/payouts/batches/:id', authorize('SUPER_ADMIN'), (req, res) => {
  const db = getDb();
  const batch = getPayoutBatchById(db, req.params.id);
  if (!batch) {
    return res.status(404).json({ error: 'Payout batch not found.' });
  }
  res.json({ batch });
});

/**
 * GET /api/admin/payouts/batches/:id/csv
 * Download Bulk Bank Transfer Excel/CSV file.
 */
router.get('/payouts/batches/:id/csv', authorize('SUPER_ADMIN'), (req, res) => {
  try {
    const db = getDb();
    const csv = generateBatchCsv(db, req.params.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="gromart_bulk_bank_transfer_batch_${req.params.id}.csv"`);
    res.send(csv);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

module.exports = router;
