const express = require('express');
const { getDb } = require('../db/database');
const { authenticate, authorize } = require('../middleware/auth');
const { uploadProductImage } = require('../middleware/upload');
const { rpToInr } = require('../services/mlmService');

const router = express.Router();

/**
 * GET /api/products
 * Public grocery catalog (active products by default; ?includeInactive=1 for Admin)
 */
router.get('/', (req, res) => {
  const db = getDb();
  const { category, subcategory, search, includeInactive } = req.query;

  let sql = 'SELECT * FROM products WHERE 1=1';
  const params = [];

  if (includeInactive !== '1') {
    sql += ' AND is_active = 1';
  }
  if (category && category !== 'ALL') {
    sql += ' AND category = ?';
    params.push(category);
  }
  if (subcategory && subcategory !== 'ALL') {
    sql += ' AND subcategory = ?';
    params.push(subcategory);
  }
  if (search) {
    sql += " AND (LOWER(name) LIKE LOWER(?) OR LOWER(category) LIKE LOWER(?) OR LOWER(COALESCE(subcategory, '')) LIKE LOWER(?))";
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  sql += ' ORDER BY id DESC';
  const rows = db.prepare(sql).all(...params).map((p) => ({
    ...p,
    rp_inr_value: rpToInr(p.rp),
  }));

  res.json({ products: rows });
});

/**
 * POST /api/products (Super Admin)
 * Manual inputs for MRP and RP, plus optional product image upload or URL.
 */
router.post('/', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), (req, res) => {
  uploadProductImage.single('image')(req, res, (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message });
    }

    const { name, category, subcategory, unit, description, image_url, mrp, rp, stock, is_active } = req.body;

    if (!name || !category || !unit || mrp == null || rp == null) {
      return res.status(400).json({ error: 'Name, category, unit, MRP, and RP are required.' });
    }
    if (Number(mrp) < 0 || Number(rp) < 0) {
      return res.status(400).json({ error: 'MRP and RP must be non-negative numbers.' });
    }

    const finalImageUrl = req.file
      ? `/uploads/${req.file.filename}`
      : (image_url ? String(image_url).trim() : null);

    const db = getDb();
    const result = db.prepare(`
      INSERT INTO products (name, category, subcategory, unit, description, image_url, mrp, rp, stock, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      name.trim(),
      category.trim(),
      subcategory ? String(subcategory).trim() : '',
      unit.trim(),
      description ? description.trim() : '',
      finalImageUrl,
      Number(mrp),
      Number(rp),
      stock != null ? Number(stock) : 100,
      is_active === false || is_active === 0 || is_active === '0' ? 0 : 1
    );

    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(result.lastInsertRowid));
    res.status(201).json({ product: { ...product, rp_inr_value: rpToInr(product.rp) } });
  });
});

/**
 * PUT /api/products/:id (Super Admin)
 */
router.put('/:id', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), (req, res) => {
  uploadProductImage.single('image')(req, res, (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message });
    }

    const db = getDb();
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    const {
      name = existing.name,
      category = existing.category,
      subcategory = existing.subcategory || '',
      unit = existing.unit,
      description = existing.description,
      image_url = existing.image_url,
      mrp = existing.mrp,
      rp = existing.rp,
      stock = existing.stock,
      is_active = existing.is_active,
    } = req.body;

    if (Number(mrp) < 0 || Number(rp) < 0) {
      return res.status(400).json({ error: 'MRP and RP must be non-negative numbers.' });
    }

    const finalImageUrl = req.file
      ? `/uploads/${req.file.filename}`
      : (image_url !== undefined ? (image_url ? String(image_url).trim() : null) : existing.image_url);

    db.prepare(`
      UPDATE products
      SET name = ?, category = ?, subcategory = ?, unit = ?, description = ?, image_url = ?,
          mrp = ?, rp = ?, stock = ?, is_active = ?
      WHERE id = ?
    `).run(
      String(name).trim(),
      String(category).trim(),
      subcategory ? String(subcategory).trim() : '',
      String(unit).trim(),
      description || '',
      finalImageUrl,
      Number(mrp),
      Number(rp),
      Number(stock),
      is_active === false || is_active === 0 || is_active === '0' ? 0 : 1,
      existing.id
    );

    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(existing.id);
    res.json({ product: { ...updated, rp_inr_value: rpToInr(updated.rp) } });
  });
});

module.exports = router;
