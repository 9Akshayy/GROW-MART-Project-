const express = require('express');
const { getDb } = require('../db/database');
const { authenticate, authorize } = require('../middleware/auth');
const { createOrder, getOrderById, updateOrderStatus } = require('../services/orderService');

const router = express.Router();

/**
 * POST /api/orders
 * Checkout with mandatory Pickup Point selection & ONLINE/CASH payment.
 */
router.post('/', authenticate, (req, res) => {
  try {
    const { pickup_point_id, items, payment_method } = req.body;
    const db = getDb();
    const order = createOrder(db, {
      buyerUserId: req.user.id,
      pickupPointId: pickup_point_id,
      items,
      paymentMethod: payment_method,
    });
    res.status(201).json({ order });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

/**
 * GET /api/orders/my
 */
router.get('/my', authenticate, (req, res) => {
  const db = getDb();
  const orders = db.prepare(`
    SELECT o.*, pp.name AS pickup_point_name, pp.city AS pickup_point_city, pp.address AS pickup_point_address
    FROM orders o
    JOIN pickup_points pp ON pp.id = o.pickup_point_id
    WHERE o.buyer_user_id = ?
    ORDER BY o.id DESC
  `).all(req.user.id);

  const itemStmt = db.prepare('SELECT * FROM order_items WHERE order_id = ?');
  for (const ord of orders) {
    ord.items = itemStmt.all(ord.id);
  }

  res.json({ orders });
});

/**
 * GET /api/orders (Super Admin)
 */
router.get('/', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), (req, res) => {
  const db = getDb();
  const orders = db.prepare(`
    SELECT o.*, u.name AS buyer_name, u.member_code AS buyer_code,
           pp.name AS pickup_point_name, pp.city AS pickup_point_city
    FROM orders o
    JOIN users u ON u.id = o.buyer_user_id
    JOIN pickup_points pp ON pp.id = o.pickup_point_id
    ORDER BY o.id DESC
  `).all();

  const itemStmt = db.prepare('SELECT * FROM order_items WHERE order_id = ?');
  for (const ord of orders) {
    ord.items = itemStmt.all(ord.id);
  }

  res.json({ orders });
});

/**
 * PUT /api/orders/:id/status
 * Pickup Point Owner (for their assigned pickup points) or Admin.
 */
router.put('/:id/status', authenticate, authorize('PICKUP_OWNER', 'ADMIN', 'SUPER_ADMIN'), (req, res) => {
  try {
    const db = getDb();
    const order = getOrderById(db, req.params.id);
    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    if (req.user.role === 'PICKUP_OWNER') {
      const pp = db.prepare('SELECT owner_user_id FROM pickup_points WHERE id = ?').get(order.pickup_point_id);
      if (!pp || pp.owner_user_id !== req.user.id) {
        return res.status(403).json({ error: 'You are not assigned to this Pickup Point.' });
      }
    }

    const updated = updateOrderStatus(db, order.id, req.body.status);
    res.json({ order: updated });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

module.exports = router;
