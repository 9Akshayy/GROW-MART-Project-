const { roundInr, distributeOrderCommissions } = require('./mlmService');

function generateOrderNumber() {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `GM-ORD-${ts}-${rand}`;
}

/**
 * Create a new grocery order. Forces selection of an APPROVED pickup point.
 */
function createOrder(db, { buyerUserId, pickupPointId, items, paymentMethod }) {
  if (!pickupPointId) {
    const err = new Error('Pickup Point selection is mandatory for checkout.');
    err.status = 400;
    throw err;
  }
  if (!Array.isArray(items) || items.length === 0) {
    const err = new Error('Cart is empty.');
    err.status = 400;
    throw err;
  }
  if (!['ONLINE', 'CASH'].includes(paymentMethod)) {
    const err = new Error('Payment method must be ONLINE or CASH.');
    err.status = 400;
    throw err;
  }

  const pickupPoint = db.prepare('SELECT * FROM pickup_points WHERE id = ?').get(pickupPointId);
  if (!pickupPoint || pickupPoint.status !== 'APPROVED') {
    const err = new Error('Selected Pickup Point is not available or not approved.');
    err.status = 400;
    throw err;
  }

  let totalMrp = 0;
  let totalRp = 0;
  const resolvedItems = [];

  for (const item of items) {
    const qty = Number(item.quantity);
    if (!item.productId || !Number.isInteger(qty) || qty <= 0) {
      const err = new Error('Invalid product quantity in cart.');
      err.status = 400;
      throw err;
    }

    const product = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(item.productId);
    if (!product) {
      const err = new Error(`Product ID ${item.productId} is not available.`);
      err.status = 404;
      throw err;
    }
    if (product.stock < qty) {
      const err = new Error(`Insufficient stock for ${product.name} (available: ${product.stock}).`);
      err.status = 400;
      throw err;
    }

    const lineMrp = roundInr(product.mrp * qty);
    const lineRp = roundInr(product.rp * qty);
    totalMrp = roundInr(totalMrp + lineMrp);
    totalRp = roundInr(totalRp + lineRp);

    resolvedItems.push({
      product_id: product.id,
      product_name: product.name,
      quantity: qty,
      unit_mrp: product.mrp,
      unit_rp: product.rp,
      line_mrp: lineMrp,
      line_rp: lineRp,
    });
  }

  const orderNumber = generateOrderNumber();
  const paymentStatus = paymentMethod === 'ONLINE' ? 'PAID' : 'PENDING';

  let orderId;
  db.exec('BEGIN');
  try {
    const res = db.prepare(`
      INSERT INTO orders (
        order_number, buyer_user_id, pickup_point_id,
        total_mrp, total_rp, payment_method, payment_status, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PLACED')
    `).run(orderNumber, buyerUserId, pickupPointId, totalMrp, totalRp, paymentMethod, paymentStatus);

    orderId = Number(res.lastInsertRowid);

    const insertItem = db.prepare(`
      INSERT INTO order_items (
        order_id, product_id, product_name, quantity,
        unit_mrp, unit_rp, line_mrp, line_rp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const decStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');

    for (const ri of resolvedItems) {
      insertItem.run(orderId, ri.product_id, ri.product_name, ri.quantity, ri.unit_mrp, ri.unit_rp, ri.line_mrp, ri.line_rp);
      decStock.run(ri.quantity, ri.product_id);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getOrderById(db, orderId);
}

function getOrderById(db, orderId) {
  const order = db.prepare(`
    SELECT o.*, u.name AS buyer_name, u.member_code AS buyer_code,
           pp.name AS pickup_point_name, pp.city AS pickup_point_city, pp.address AS pickup_point_address
    FROM orders o
    JOIN users u ON u.id = o.buyer_user_id
    JOIN pickup_points pp ON pp.id = o.pickup_point_id
    WHERE o.id = ?
  `).get(orderId);

  if (!order) return null;
  order.items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  return order;
}

/**
 * Update order status:
 * - RECEIVED_FROM_ADMIN
 * - DELIVERED_TO_CUSTOMER (also marks CASH as PAID and distributes MLM + Pickup commissions)
 */
function updateOrderStatus(db, orderId, newStatus) {
  const validStatuses = ['RECEIVED_FROM_ADMIN', 'DELIVERED_TO_CUSTOMER', 'CANCELLED'];
  if (!validStatuses.includes(newStatus)) {
    const err = new Error('Invalid order status.');
    err.status = 400;
    throw err;
  }

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) {
    const err = new Error('Order not found.');
    err.status = 404;
    throw err;
  }

  if (order.status === 'DELIVERED_TO_CUSTOMER' || order.status === 'CANCELLED') {
    const err = new Error(`Cannot change status of an already ${order.status} order.`);
    err.status = 400;
    throw err;
  }

  if (newStatus === 'RECEIVED_FROM_ADMIN') {
    db.prepare("UPDATE orders SET status = 'RECEIVED_FROM_ADMIN' WHERE id = ?").run(orderId);
  } else if (newStatus === 'DELIVERED_TO_CUSTOMER') {
    db.prepare(`
      UPDATE orders
      SET status = 'DELIVERED_TO_CUSTOMER',
          payment_status = 'PAID',
          delivered_at = COALESCE(delivered_at, datetime('now'))
      WHERE id = ?
    `).run(orderId);
    distributeOrderCommissions(db, orderId);
  } else if (newStatus === 'CANCELLED') {
    db.prepare("UPDATE orders SET status = 'CANCELLED' WHERE id = ?").run(orderId);
  }

  return getOrderById(db, orderId);
}

module.exports = {
  createOrder,
  getOrderById,
  updateOrderStatus,
};
