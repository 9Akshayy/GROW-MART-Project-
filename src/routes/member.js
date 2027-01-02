const express = require('express');
const config = require('../config');
const { getDb } = require('../db/database');
const { authenticate } = require('../middleware/auth');
const { uploadPan } = require('../middleware/upload');
const { getDownlineTree, roundInr } = require('../services/mlmService');
const { isPanValid, getCurrentYyyyMm, getPreviousMonth } = require('../services/payoutService');

const router = express.Router();

/**
 * GET /api/member/tree
 * Visual 10-Level Downline Tree View.
 */
router.get('/tree', authenticate, (req, res) => {
  const db = getDb();
  const data = getDownlineTree(db, req.user.id, 10);
  res.json(data);
});

/**
 * GET /api/member/wallet
 * Wallet Statement: Total Gross Earning, Deductions (TDS & Admin), Net Balance,
 * ₹2500 monthly purchase qualification status, commission ledger, and payout history.
 */
router.get('/wallet', authenticate, (req, res) => {
  const db = getDb();
  const userId = req.user.id;

  const totals = db.prepare(`
    SELECT
      COALESCE(SUM(amount_inr), 0) AS total_gross_inr,
      COALESCE(SUM(CASE WHEN status = 'UNPAID' THEN amount_inr ELSE 0 END), 0) AS unpaid_gross_inr,
      COALESCE(SUM(CASE WHEN status = 'ON_HOLD' THEN amount_inr ELSE 0 END), 0) AS held_gross_inr,
      COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount_inr ELSE 0 END), 0) AS paid_gross_inr
    FROM commissions
    WHERE recipient_user_id = ?
  `).get(userId);

  const paidDeductions = db.prepare(`
    SELECT
      COALESCE(SUM(tds_inr), 0) AS total_tds_inr,
      COALESCE(SUM(admin_inr), 0) AS total_admin_inr,
      COALESCE(SUM(net_inr), 0) AS total_net_paid_inr
    FROM payout_items
    WHERE user_id = ? AND status = 'PAID'
  `).get(userId);

  const panValid = isPanValid(req.user);
  const currentTdsRate = panValid ? config.TDS_VALID_PAN_RATE : config.TDS_INVALID_PAN_RATE;
  const pendingGross = roundInr(totals.unpaid_gross_inr + totals.held_gross_inr);
  const estimatedPendingTds = roundInr(pendingGross * currentTdsRate);
  const estimatedPendingAdmin = roundInr(pendingGross * config.ADMIN_CHARGE_RATE);
  const estimatedPendingNet = roundInr(pendingGross - estimatedPendingTds - estimatedPendingAdmin);

  const currentMonth = getCurrentYyyyMm();
  const lastMonth = getPreviousMonth(currentMonth);

  const currentMonthPurchase = db.prepare(`
    SELECT COALESCE(SUM(total_mrp), 0) AS amt
    FROM orders
    WHERE buyer_user_id = ? AND status != 'CANCELLED' AND strftime('%Y-%m', created_at) = ?
  `).get(userId, currentMonth)?.amt || 0;

  const lastMonthPurchase = db.prepare(`
    SELECT COALESCE(SUM(total_mrp), 0) AS amt
    FROM orders
    WHERE buyer_user_id = ? AND status != 'CANCELLED' AND strftime('%Y-%m', created_at) = ?
  `).get(userId, lastMonth)?.amt || 0;

  const commissions = db.prepare(`
    SELECT c.*, o.order_number, src.name AS source_name, src.member_code AS source_code
    FROM commissions c
    JOIN orders o ON o.id = c.order_id
    JOIN users src ON src.id = c.source_user_id
    WHERE c.recipient_user_id = ?
    ORDER BY c.id DESC
    LIMIT 100
  `).all(userId);

  const payoutHistory = db.prepare(`
    SELECT pi.*, pb.payout_month, pb.purchase_check_month
    FROM payout_items pi
    JOIN payout_batches pb ON pb.id = pi.batch_id
    WHERE pi.user_id = ?
    ORDER BY pi.id DESC
  `).all(userId);

  res.json({
    summary: {
      total_gross_inr: roundInr(totals.total_gross_inr),
      unpaid_gross_inr: roundInr(totals.unpaid_gross_inr),
      held_gross_inr: roundInr(totals.held_gross_inr),
      paid_gross_inr: roundInr(totals.paid_gross_inr),
      total_tds_deducted_inr: roundInr(paidDeductions.total_tds_inr),
      total_admin_deducted_inr: roundInr(paidDeductions.total_admin_inr),
      total_net_paid_inr: roundInr(paidDeductions.total_net_paid_inr),
      estimated_pending_net_inr: estimatedPendingNet,
      estimated_pending_tds_inr: estimatedPendingTds,
      estimated_pending_admin_inr: estimatedPendingAdmin,
      estimated_pending_deductions_inr: roundInr(estimatedPendingTds + estimatedPendingAdmin),
      total_deductions_inr: roundInr(
        paidDeductions.total_tds_inr + paidDeductions.total_admin_inr + estimatedPendingTds + estimatedPendingAdmin
      ),
      tds_rate_percent: roundInr(currentTdsRate * 100),
      admin_rate_percent: roundInr(config.ADMIN_CHARGE_RATE * 100),
      pan_valid: panValid,
      current_month: currentMonth,
      current_month_purchase_inr: roundInr(currentMonthPurchase),
      last_month: lastMonth,
      last_month_purchase_inr: roundInr(lastMonthPurchase),
      min_monthly_purchase_inr: config.MIN_MONTHLY_PURCHASE_INR,
      eligible_for_next_payout: roundInr(currentMonthPurchase) >= config.MIN_MONTHLY_PURCHASE_INR,
    },
    commissions,
    payoutHistory,
  });
});

/**
 * PUT /api/member/profile
 * Full Profile Page: Full Name, Address, Date of Birth (DOB),
 * PAN Number (+ optional PAN document upload), Aadhaar Number, and Bank Details.
 */
router.put('/profile', authenticate, (req, res) => {
  uploadPan.single('pan_card')(req, res, (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message });
    }

    const {
      name,
      phone,
      address,
      dob,
      aadhaar_number,
      bank_account_holder,
      bank_name,
      bank_account_number,
      bank_ifsc,
      pan_number,
    } = req.body;

    const cleanName = String(name || '').trim();
    const cleanAddress = String(address || '').trim();
    const cleanDob = String(dob || '').trim();
    const cleanAadhaar = String(aadhaar_number || '').replace(/\s+/g, '');
    const cleanPan = String(pan_number || '').trim().toUpperCase();
    const cleanHolder = String(bank_account_holder || '').trim();
    const cleanBankName = String(bank_name || '').trim();
    const cleanAccNum = String(bank_account_number || '').replace(/\s+/g, '');
    const cleanIfsc = String(bank_ifsc || '').trim().toUpperCase();

    if (!cleanName) {
      return res.status(400).json({ error: 'Full Name is required.' });
    }
    if (!cleanAddress) {
      return res.status(400).json({ error: 'Address is required.' });
    }
    if (!cleanDob || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDob)) {
      return res.status(400).json({ error: 'Valid Date of Birth (YYYY-MM-DD) is required.' });
    }
    if (new Date(cleanDob).getTime() > Date.now()) {
      return res.status(400).json({ error: 'Date of Birth cannot be in the future.' });
    }
    if (!config.PAN_REGEX.test(cleanPan)) {
      return res.status(400).json({ error: 'Invalid PAN Number format (expected e.g. ABCDE1234F).' });
    }
    if (!/^\d{12}$/.test(cleanAadhaar)) {
      return res.status(400).json({ error: 'Aadhaar Number must be exactly 12 digits.' });
    }
    if (!cleanHolder || !cleanBankName || !cleanAccNum || !cleanIfsc) {
      return res.status(400).json({ error: 'All Bank Details (Holder Name, Bank Name, Account Number, IFSC) are required.' });
    }
    if (!/^\d{9,18}$/.test(cleanAccNum)) {
      return res.status(400).json({ error: 'Bank Account Number must be between 9 and 18 digits.' });
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
      return res.status(400).json({ error: 'Invalid IFSC Code format (expected e.g. HDFC0000123).' });
    }

    const panFile = req.file ? req.file.filename : req.user.pan_card_file;
    const panVerified = config.PAN_REGEX.test(cleanPan) ? 1 : 0;

    const db = getDb();
    db.prepare(`
      UPDATE users
      SET name = ?, phone = ?, address = ?, dob = ?, aadhaar_number = ?,
          bank_account_holder = ?, bank_name = ?, bank_account_number = ?, bank_ifsc = ?,
          pan_number = ?, pan_card_file = ?, pan_verified = ?
      WHERE id = ?
    `).run(
      cleanName,
      String(phone || req.user.phone).trim(),
      cleanAddress,
      cleanDob,
      cleanAadhaar,
      cleanHolder,
      cleanBankName,
      cleanAccNum,
      cleanIfsc,
      cleanPan,
      panFile,
      panVerified,
      req.user.id
    );

    const updated = db.prepare(`
      SELECT id, member_code, name, email, phone, role, sponsor_id, is_active,
             address, dob, aadhaar_number,
             bank_account_holder, bank_name, bank_account_number, bank_ifsc,
             pan_number, pan_card_file, pan_verified, created_at
      FROM users WHERE id = ?
    `).get(req.user.id);

    res.json({ user: updated });
  });
});

module.exports = router;
