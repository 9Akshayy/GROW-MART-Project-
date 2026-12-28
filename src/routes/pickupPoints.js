const express = require('express');
const bcrypt = require('bcryptjs');
const { getDb } = require('../db/database');
const { authenticate, authorize } = require('../middleware/auth');
const { generateMemberCode } = require('../services/mlmService');

const router = express.Router();

/**
 * GET /api/pickup-points
 * Public returns APPROVED pickup points for checkout.
 * Admin with ?all=1 gets all pickup points with owner & referrer details.
 */
router.get('/', (req, res) => {
  const db = getDb();
  const showAll = req.query.all === '1';

  let sql = `
    SELECT pp.*,
           owner.name AS owner_name, owner.member_code AS owner_code, owner.email AS owner_email, owner.phone AS owner_phone,
           ref.name AS referrer_name, ref.member_code AS referrer_code,
           (SELECT COUNT(*) FROM orders o WHERE o.pickup_point_id = pp.id) AS total_orders,
           (SELECT COUNT(*) FROM orders o WHERE o.pickup_point_id = pp.id AND o.status = 'DELIVERED_TO_CUSTOMER') AS delivered_orders,
           (SELECT COALESCE(SUM(c.amount_inr), 0) FROM commissions c WHERE c.recipient_user_id = pp.owner_user_id AND c.commission_type = 'PICKUP_OWNER') AS total_commission_inr
    FROM pickup_points pp
    LEFT JOIN users owner ON owner.id = pp.owner_user_id
    LEFT JOIN users ref ON ref.id = pp.referred_by_user_id
  `;

  if (!showAll) {
    sql += " WHERE pp.status = 'APPROVED'";
  }
  sql += ' ORDER BY pp.id DESC';

  const pickupPoints = db.prepare(sql).all();
  res.json({ pickupPoints });
});

/**
 * POST /api/pickup-points (Super Admin)
 * Add pickup location and map it to the referring member (3% bonus) and owner.
 */
router.post('/', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), (req, res) => {
  try {
    const {
      name,
      address,
      city,
      pincode,
      phone,
      status = 'APPROVED',
      referred_by_code,
      owner_code,
      new_owner,
    } = req.body;

    if (!name || !address || !city || !pincode) {
      return res.status(400).json({ error: 'Name, address, city, and pincode are required.' });
    }

    const db = getDb();
    let referredByUserId = null;
    if (referred_by_code && String(referred_by_code).trim()) {
      const refUser = db
        .prepare('SELECT id FROM users WHERE UPPER(member_code) = UPPER(?)')
        .get(String(referred_by_code).trim());
      if (!refUser) {
        return res.status(400).json({ error: `Referring Member Code "${referred_by_code}" not found.` });
      }
      referredByUserId = refUser.id;
    }

    let ownerUserId = null;
    if (owner_code && String(owner_code).trim()) {
      const ownerUser = db
        .prepare('SELECT id FROM users WHERE UPPER(member_code) = UPPER(?)')
        .get(String(owner_code).trim());
      if (!ownerUser) {
        return res.status(400).json({ error: `Owner Member Code "${owner_code}" not found.` });
      }
      ownerUserId = ownerUser.id;
    } else if (new_owner && new_owner.email && new_owner.password && new_owner.name) {
      const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(new_owner.email.trim());
      if (existing) {
        return res.status(409).json({ error: 'Owner email already exists.' });
      }
      const code = generateMemberCode(db);
      const hash = bcrypt.hashSync(new_owner.password, 10);
      const ownerRes = db.prepare(`
        INSERT INTO users (member_code, name, email, phone, password_hash, role, sponsor_id)
        VALUES (?, ?, ?, ?, ?, 'PICKUP_OWNER', ?)
      `).run(code, new_owner.name.trim(), new_owner.email.trim().toLowerCase(), new_owner.phone || phone || '9000000000', hash, referredByUserId);
      ownerUserId = Number(ownerRes.lastInsertRowid);
    }

    const validStatus = ['PENDING', 'APPROVED', 'BLOCKED'].includes(status) ? status : 'APPROVED';
    const result = db.prepare(`
      INSERT INTO pickup_points (name, address, city, pincode, phone, owner_user_id, referred_by_user_id, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(name.trim(), address.trim(), city.trim(), pincode.trim(), phone || '', ownerUserId, referredByUserId, validStatus);

    const created = db.prepare(`
      SELECT pp.*, owner.name AS owner_name, owner.member_code AS owner_code,
             ref.name AS referrer_name, ref.member_code AS referrer_code
      FROM pickup_points pp
      LEFT JOIN users owner ON owner.id = pp.owner_user_id
      LEFT JOIN users ref ON ref.id = pp.referred_by_user_id
      WHERE pp.id = ?
    `).get(Number(result.lastInsertRowid));

    res.status(201).json({ pickupPoint: created });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * PUT /api/pickup-points/:id (Super Admin)
 * Approve, Block, or update referring member / owner mapping.
 */
router.put('/:id', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM pickup_points WHERE id = ?').get(req.params.id);
  if (!existing) {
    return res.status(404).json({ error: 'Pickup point not found.' });
  }

  const { name, address, city, pincode, phone, status, referred_by_code, owner_code } = req.body;

  let referredByUserId = existing.referred_by_user_id;
  if (referred_by_code !== undefined) {
    if (!referred_by_code) {
      referredByUserId = null;
    } else {
      const refUser = db
        .prepare('SELECT id FROM users WHERE UPPER(member_code) = UPPER(?)')
        .get(String(referred_by_code).trim());
      if (!refUser) {
        return res.status(400).json({ error: `Referring Member Code "${referred_by_code}" not found.` });
      }
      referredByUserId = refUser.id;
    }
  }

  let ownerUserId = existing.owner_user_id;
  if (owner_code !== undefined) {
    if (!owner_code) {
      ownerUserId = null;
    } else {
      const ownerUser = db
        .prepare('SELECT id FROM users WHERE UPPER(member_code) = UPPER(?)')
        .get(String(owner_code).trim());
      if (!ownerUser) {
        return res.status(400).json({ error: `Owner Member Code "${owner_code}" not found.` });
      }
      ownerUserId = ownerUser.id;
    }
  }

  const nextStatus = status && ['PENDING', 'APPROVED', 'BLOCKED'].includes(status) ? status : existing.status;

  db.prepare(`
    UPDATE pickup_points
    SET name = ?, address = ?, city = ?, pincode = ?, phone = ?,
        status = ?, referred_by_user_id = ?, owner_user_id = ?
    WHERE id = ?
  `).run(
    name || existing.name,
    address || existing.address,
    city || existing.city,
    pincode || existing.pincode,
    phone !== undefined ? phone : existing.phone,
    nextStatus,
    referredByUserId,
    ownerUserId,
    existing.id
  );

  const updated = db.prepare(`
    SELECT pp.*, owner.name AS owner_name, owner.member_code AS owner_code,
           ref.name AS referrer_name, ref.member_code AS referrer_code
    FROM pickup_points pp
    LEFT JOIN users owner ON owner.id = pp.owner_user_id
    LEFT JOIN users ref ON ref.id = pp.referred_by_user_id
    WHERE pp.id = ?
  `).get(existing.id);

  res.json({ pickupPoint: updated });
});

module.exports = router;
