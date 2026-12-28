const express = require('express');
const { getDb } = require('../db/database');
const { authenticate, authorize } = require('../middleware/auth');
const { roundInr } = require('../services/mlmService');

const router = express.Router();

/**
 * GET /api/pickup-owner/dashboard
 * Assigned pickup points, assigned orders, and 20% RP commission wallet.
 */
router.get('/dashboard', authenticate, authorize('PICKUP_OWNER', 'ADMIN', 'SUPER_ADMIN'), (req, res) => {
  const db = getDb();
  const ownerId = req.user.id;

  const pickupPoints = db.prepare(`
    SELECT pp.*, ref.name AS referrer_name, ref.member_code AS referrer_code
    FROM pickup_points pp
    LEFT JOIN users ref ON ref.id = pp.referred_by_user_id
    WHERE pp.owner_user_id = ?
    ORDER BY pp.id DESC
  `).all(ownerId);

  const orders = db.prepare(`
    SELECT o.*, u.name AS buyer_name, u.phone AS buyer_phone, u.member_code AS buyer_code,
           pp.name AS pickup_point_name
    FROM orders o
    JOIN pickup_points pp ON pp.id = o.pickup_point_id
    JOIN users u ON u.id = o.buyer_user_id
    WHERE pp.owner_user_id = ?
    ORDER BY o.id DESC
  `).all(ownerId);

  const itemStmt = db.prepare('SELECT * FROM order_items WHERE order_id = ?');
  for (const ord of orders) {
    ord.items = itemStmt.all(ord.id);
  }

  const walletTotals = db.prepare(`
    SELECT
      COALESCE(SUM(amount_inr), 0) AS total_earned_inr,
      COALESCE(SUM(CASE WHEN status = 'UNPAID' THEN amount_inr ELSE 0 END), 0) AS unpaid_inr,
      COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount_inr ELSE 0 END), 0) AS paid_inr
    FROM commissions
    WHERE recipient_user_id = ? AND commission_type = 'PICKUP_OWNER'
  `).get(ownerId);

  const commissions = db.prepare(`
    SELECT c.*, o.order_number, o.total_mrp, o.delivered_at
    FROM commissions c
    JOIN orders o ON o.id = c.order_id
    WHERE c.recipient_user_id = ? AND c.commission_type = 'PICKUP_OWNER'
    ORDER BY c.id DESC
  `).all(ownerId);

  res.json({
    pickupPoints,
    orders,
    wallet: {
      total_earned_inr: roundInr(walletTotals.total_earned_inr),
      unpaid_inr: roundInr(walletTotals.unpaid_inr),
      paid_inr: roundInr(walletTotals.paid_inr),
    },
    commissions,
  });
});

module.exports = router;
