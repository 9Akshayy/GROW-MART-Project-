const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { getDb } = require('../db/database');
const { authenticate, authorize } = require('../middleware/auth');
const { updateOrderStatus } = require('../services/orderService');
const {
  estimateEtaMinutes,
  subscribeOrderStream,
  broadcastTrackingUpdate,
  getOrderTrackingSnapshot,
} = require('../services/trackingService');

const router = express.Router();

function authenticateDeliveryBoy(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Delivery Boy authentication required.' });
  }
  const token = authHeader.slice(7);
  try {
    const payload = jwt.verify(token, config.JWT_SECRET);
    if (payload.role !== 'DELIVERY_BOY' || !payload.deliveryBoyId) {
      return res.status(403).json({ error: 'Restricted to Delivery Boy accounts.' });
    }
    const db = getDb();
    const boy = db.prepare('SELECT * FROM delivery_boys WHERE id = ? AND is_active = 1').get(payload.deliveryBoyId);
    if (!boy) {
      return res.status(401).json({ error: 'Delivery Boy account not found or inactive.' });
    }
    const { password_hash, ...safe } = boy;
    req.deliveryBoy = safe;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

/**
 * POST /api/delivery/login
 */
router.post('/login', (req, res) => {
  const { identifier, password } = req.body;
  const loginId = (identifier || '').trim();
  if (!loginId || !password) {
    return res.status(400).json({ error: 'Email/Code and password are required.' });
  }

  const db = getDb();
  const boy = db.prepare(`
    SELECT * FROM delivery_boys
    WHERE LOWER(email) = LOWER(?) OR UPPER(code) = UPPER(?)
  `).get(loginId, loginId);

  if (!boy || !bcrypt.compareSync(password, boy.password_hash)) {
    return res.status(401).json({ error: 'Invalid Delivery Boy credentials.' });
  }

  const token = jwt.sign(
    { deliveryBoyId: boy.id, role: 'DELIVERY_BOY' },
    config.JWT_SECRET,
    { expiresIn: config.JWT_EXPIRES_IN }
  );
  const { password_hash, ...safe } = boy;
  res.json({ token, deliveryBoy: safe });
});

/**
 * GET /api/delivery/me
 */
router.get('/me', authenticateDeliveryBoy, (req, res) => {
  res.json({ deliveryBoy: req.deliveryBoy });
});

/**
 * GET /api/delivery/boys (Pickup Owner or Admin)
 */
router.get('/boys', authenticate, authorize('PICKUP_OWNER', 'ADMIN', 'SUPER_ADMIN'), (req, res) => {
  const db = getDb();
  const boys = db.prepare(`
    SELECT d.id, d.code, d.name, d.phone, d.email, d.vehicle_number, d.pickup_point_id,
           d.current_lat, d.current_lng, d.last_seen_at, d.is_active,
           pp.name AS pickup_point_name
    FROM delivery_boys d
    LEFT JOIN pickup_points pp ON pp.id = d.pickup_point_id
    WHERE d.is_active = 1
    ORDER BY d.id ASC
  `).all();
  res.json({ deliveryBoys: boys });
});

/**
 * POST /api/delivery/orders/:id/assign (Pickup Owner or Admin)
 */
router.post('/orders/:id/assign', authenticate, authorize('PICKUP_OWNER', 'ADMIN', 'SUPER_ADMIN'), (req, res) => {
  const { delivery_boy_id, customer_lat, customer_lng } = req.body;
  if (!delivery_boy_id) {
    return res.status(400).json({ error: 'delivery_boy_id is required.' });
  }

  const db = getDb();
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found.' });

  const pp = db.prepare('SELECT * FROM pickup_points WHERE id = ?').get(order.pickup_point_id);
  if (req.user.role === 'PICKUP_OWNER' && (!pp || pp.owner_user_id !== req.user.id)) {
    return res.status(403).json({ error: 'You are not assigned to this Pickup Point.' });
  }

  const boy = db.prepare('SELECT * FROM delivery_boys WHERE id = ? AND is_active = 1').get(delivery_boy_id);
  if (!boy) return res.status(404).json({ error: 'Delivery Boy not found.' });

  const startLat = boy.current_lat || pp?.lat || 12.9719;
  const startLng = boy.current_lng || pp?.lng || 77.6412;
  // Default customer drop-off ~2.2 km away if not explicitly set
  const destLat = customer_lat != null ? Number(customer_lat) : (order.customer_lat || Number((startLat + 0.014).toFixed(6)));
  const destLng = customer_lng != null ? Number(customer_lng) : (order.customer_lng || Number((startLng + 0.016).toFixed(6)));
  const eta = estimateEtaMinutes(startLat, startLng, destLat, destLng);

  db.prepare(`
    UPDATE orders
    SET delivery_boy_id = ?,
        delivery_stage = 'ASSIGNED',
        customer_lat = ?,
        customer_lng = ?,
        delivery_lat = ?,
        delivery_lng = ?,
        eta_minutes = ?,
        last_location_at = datetime('now')
    WHERE id = ?
  `).run(boy.id, destLat, destLng, startLat, startLng, eta, order.id);

  const snapshot = getOrderTrackingSnapshot(db, order.id);
  broadcastTrackingUpdate(order.id, snapshot);
  res.json(snapshot);
});

/**
 * GET /api/delivery/my-orders (Delivery Boy)
 */
router.get('/my-orders', authenticateDeliveryBoy, (req, res) => {
  const db = getDb();
  const orders = db.prepare(`
    SELECT o.*, u.name AS buyer_name, u.phone AS buyer_phone, u.member_code AS buyer_code,
           pp.name AS pickup_point_name, pp.address AS pickup_point_address,
           pp.lat AS pickup_lat, pp.lng AS pickup_lng
    FROM orders o
    JOIN users u ON u.id = o.buyer_user_id
    JOIN pickup_points pp ON pp.id = o.pickup_point_id
    WHERE o.delivery_boy_id = ?
    ORDER BY o.id DESC
  `).all(req.deliveryBoy.id);

  const itemStmt = db.prepare('SELECT * FROM order_items WHERE order_id = ?');
  for (const o of orders) {
    o.items = itemStmt.all(o.id);
  }
  res.json({ orders });
});

/**
 * POST /api/delivery/orders/:id/location (Delivery Boy)
 * Push live GPS coordinates for an assigned order.
 */
router.post('/orders/:id/location', authenticateDeliveryBoy, (req, res) => {
  const { lat, lng, delivery_stage } = req.body;
  if (lat == null || lng == null || Number.isNaN(Number(lat)) || Number.isNaN(Number(lng))) {
    return res.status(400).json({ error: 'Valid numeric lat and lng are required.' });
  }

  const db = getDb();
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (order.delivery_boy_id !== req.deliveryBoy.id) {
    return res.status(403).json({ error: 'This order is not assigned to you.' });
  }

  const numLat = Number(lat);
  const numLng = Number(lng);
  const nextStage = ['ASSIGNED', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(delivery_stage)
    ? delivery_stage
    : 'OUT_FOR_DELIVERY';

  const eta = estimateEtaMinutes(numLat, numLng, order.customer_lat, order.customer_lng);

  db.prepare(`
    UPDATE delivery_boys
    SET current_lat = ?, current_lng = ?, last_seen_at = datetime('now')
    WHERE id = ?
  `).run(numLat, numLng, req.deliveryBoy.id);

  db.prepare(`
    UPDATE orders
    SET delivery_lat = ?, delivery_lng = ?, delivery_stage = ?,
        eta_minutes = ?, last_location_at = datetime('now')
    WHERE id = ?
  `).run(numLat, numLng, nextStage, eta, order.id);

  db.prepare(`
    INSERT INTO delivery_location_logs (order_id, delivery_boy_id, lat, lng)
    VALUES (?, ?, ?, ?)
  `).run(order.id, req.deliveryBoy.id, numLat, numLng);

  const snapshot = getOrderTrackingSnapshot(db, order.id);
  broadcastTrackingUpdate(order.id, snapshot);
  res.json(snapshot);
});

/**
 * POST /api/delivery/orders/:id/deliver (Delivery Boy)
 * Marks order as DELIVERED_TO_CUSTOMER (distributes 7-level MLM + Pickup commissions).
 */
router.post('/orders/:id/deliver', authenticateDeliveryBoy, (req, res) => {
  try {
    const db = getDb();
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (order.delivery_boy_id !== req.deliveryBoy.id) {
      return res.status(403).json({ error: 'This order is not assigned to you.' });
    }

    if (order.customer_lat != null && order.customer_lng != null) {
      db.prepare(`
        UPDATE orders
        SET delivery_lat = ?, delivery_lng = ?, delivery_stage = 'DELIVERED',
            eta_minutes = 0, last_location_at = datetime('now')
        WHERE id = ?
      `).run(order.customer_lat, order.customer_lng, order.id);
    } else {
      db.prepare("UPDATE orders SET delivery_stage = 'DELIVERED', eta_minutes = 0 WHERE id = ?").run(order.id);
    }

    updateOrderStatus(db, order.id, 'DELIVERED_TO_CUSTOMER');
    const snapshot = getOrderTrackingSnapshot(db, order.id);
    broadcastTrackingUpdate(order.id, snapshot);
    res.json(snapshot);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

/**
 * GET /api/delivery/orders/:id/track
 * Tracking snapshot for Customer, Pickup Owner, Admin, or assigned Delivery Boy.
 */
router.get('/orders/:id/track', (req, res) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || req.query.token;
  if (!token) return res.status(401).json({ error: 'Authentication required.' });

  try {
    jwt.verify(token, config.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }

  const db = getDb();
  const snapshot = getOrderTrackingSnapshot(db, req.params.id);
  if (!snapshot) return res.status(404).json({ error: 'Order not found.' });
  res.json(snapshot);
});

/**
 * GET /api/delivery/orders/:id/stream
 * Server-Sent Events (SSE) for real-time live location updates.
 */
router.get('/orders/:id/stream', (req, res) => {
  const token = req.query.token || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Authentication required.' });

  try {
    jwt.verify(token, config.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }

  const db = getDb();
  const snapshot = getOrderTrackingSnapshot(db, req.params.id);
  if (!snapshot) return res.status(404).json({ error: 'Order not found.' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
  subscribeOrderStream(req.params.id, res);
});

module.exports = router;
