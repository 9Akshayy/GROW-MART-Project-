const config = require('../config');
const { roundInr } = require('./mlmService');

/**
 * Given a YYYY-MM string (e.g. '2026-11'), return the previous calendar month ('2026-10').
 */
function getPreviousMonth(yyyyMm) {
  const [yStr, mStr] = yyyyMm.split('-');
  let year = Number(yStr);
  let month = Number(mStr) - 1;
  if (month === 0) {
    month = 12;
    year -= 1;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

function getCurrentYyyyMm() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function isPanValid(user) {
  if (!user || !user.pan_number) return false;
  const normalized = String(user.pan_number).trim().toUpperCase();
  return config.PAN_REGEX.test(normalized) && Boolean(user.pan_card_file);
}

/**
 * Compute payout preview for all users with UNPAID or ON_HOLD commissions.
 */
function previewPayout(db, payoutMonth = getCurrentYyyyMm()) {
  const purchaseCheckMonth = getPreviousMonth(payoutMonth);

  const usersWithPending = db.prepare(`
    SELECT u.id, u.member_code, u.name, u.email, u.phone, u.role,
           u.bank_account_holder, u.bank_name, u.bank_account_number, u.bank_ifsc,
           u.pan_number, u.pan_card_file,
           COALESCE(SUM(c.amount_inr), 0) AS gross_inr
    FROM users u
    JOIN commissions c ON c.recipient_user_id = u.id
    WHERE c.status IN ('UNPAID', 'ON_HOLD')
    GROUP BY u.id
    HAVING gross_inr > 0
    ORDER BY u.id ASC
  `).all();

  const purchaseStmt = db.prepare(`
    SELECT COALESCE(SUM(total_mrp), 0) AS month_purchase
    FROM orders
    WHERE buyer_user_id = ?
      AND status != 'CANCELLED'
      AND strftime('%Y-%m', created_at) = ?
  `);

  const items = [];
  let totalGrossInr = 0;
  let totalTdsInr = 0;
  let totalAdminInr = 0;
  let totalNetInr = 0;
  let totalHeldInr = 0;
  let eligibleCount = 0;
  let heldCount = 0;

  for (const u of usersWithPending) {
    const grossInr = roundInr(u.gross_inr);
    const lastMonthPurchase = roundInr(purchaseStmt.get(u.id, purchaseCheckMonth)?.month_purchase || 0);
    const panValid = isPanValid(u);

    const tdsRate = panValid ? config.TDS_VALID_PAN_RATE : config.TDS_INVALID_PAN_RATE;
    const adminRate = config.ADMIN_CHARGE_RATE;

    // ₹2500 minimum monthly grocery purchase rule for Members
    const isMember = u.role === 'MEMBER';
    const meetsPurchaseRule = !isMember || lastMonthPurchase >= config.MIN_MONTHLY_PURCHASE_INR;

    if (!meetsPurchaseRule) {
      totalHeldInr = roundInr(totalHeldInr + grossInr);
      heldCount += 1;
      items.push({
        user_id: u.id,
        member_code: u.member_code,
        name: u.name,
        role: u.role,
        bank_account_holder: u.bank_account_holder,
        bank_name: u.bank_name,
        bank_account_number: u.bank_account_number,
        bank_ifsc: u.bank_ifsc,
        pan_number: u.pan_number,
        pan_valid: panValid,
        last_month_purchase_inr: lastMonthPurchase,
        gross_inr: grossInr,
        tds_rate: roundInr(tdsRate * 100),
        tds_inr: 0,
        admin_rate: roundInr(adminRate * 100),
        admin_inr: 0,
        net_inr: 0,
        status: 'ON_HOLD',
        hold_reason: `Last month (${purchaseCheckMonth}) grocery purchase ₹${lastMonthPurchase.toFixed(2)} is below ₹${config.MIN_MONTHLY_PURCHASE_INR}`,
      });
    } else {
      const tdsInr = roundInr(grossInr * tdsRate);
      const adminInr = roundInr(grossInr * adminRate);
      const netInr = roundInr(grossInr - tdsInr - adminInr);

      totalGrossInr = roundInr(totalGrossInr + grossInr);
      totalTdsInr = roundInr(totalTdsInr + tdsInr);
      totalAdminInr = roundInr(totalAdminInr + adminInr);
      totalNetInr = roundInr(totalNetInr + netInr);
      eligibleCount += 1;

      items.push({
        user_id: u.id,
        member_code: u.member_code,
        name: u.name,
        role: u.role,
        bank_account_holder: u.bank_account_holder,
        bank_name: u.bank_name,
        bank_account_number: u.bank_account_number,
        bank_ifsc: u.bank_ifsc,
        pan_number: u.pan_number,
        pan_valid: panValid,
        last_month_purchase_inr: lastMonthPurchase,
        gross_inr: grossInr,
        tds_rate: roundInr(tdsRate * 100),
        tds_inr: tdsInr,
        admin_rate: roundInr(adminRate * 100),
        admin_inr: adminInr,
        net_inr: netInr,
        status: 'PAID',
        hold_reason: null,
      });
    }
  }

  return {
    payout_month: payoutMonth,
    purchase_check_month: purchaseCheckMonth,
    summary: {
      total_gross_inr: totalGrossInr,
      total_tds_inr: totalTdsInr,
      total_admin_inr: totalAdminInr,
      total_net_inr: totalNetInr,
      total_held_inr: totalHeldInr,
      eligible_count: eligibleCount,
      held_count: heldCount,
    },
    items,
  };
}

/**
 * Single-button trigger to execute monthly payout on the 10th of the month.
 */
function generatePayoutBatch(db, payoutMonth = getCurrentYyyyMm(), adminUserId = null) {
  const preview = previewPayout(db, payoutMonth);
  if (preview.items.length === 0) {
    const err = new Error('No pending or held commissions available to process for payout.');
    err.status = 400;
    throw err;
  }

  let batchId;
  db.exec('BEGIN');
  try {
    const s = preview.summary;
    const res = db.prepare(`
      INSERT INTO payout_batches (
        payout_month, purchase_check_month,
        total_gross_inr, total_tds_inr, total_admin_inr, total_net_inr, total_held_inr,
        eligible_count, held_count, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      preview.payout_month,
      preview.purchase_check_month,
      s.total_gross_inr,
      s.total_tds_inr,
      s.total_admin_inr,
      s.total_net_inr,
      s.total_held_inr,
      s.eligible_count,
      s.held_count,
      adminUserId
    );
    batchId = Number(res.lastInsertRowid);

    const insertItem = db.prepare(`
      INSERT INTO payout_items (
        batch_id, user_id, gross_inr, tds_rate, tds_inr, admin_rate, admin_inr,
        net_inr, last_month_purchase_inr, pan_valid, status, hold_reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const markPaidStmt = db.prepare(`
      UPDATE commissions
      SET status = 'PAID', payout_batch_id = ?
      WHERE recipient_user_id = ? AND status IN ('UNPAID', 'ON_HOLD')
    `);

    const markHoldStmt = db.prepare(`
      UPDATE commissions
      SET status = 'ON_HOLD'
      WHERE recipient_user_id = ? AND status = 'UNPAID'
    `);

    for (const item of preview.items) {
      insertItem.run(
        batchId,
        item.user_id,
        item.gross_inr,
        item.tds_rate,
        item.tds_inr,
        item.admin_rate,
        item.admin_inr,
        item.net_inr,
        item.last_month_purchase_inr,
        item.pan_valid ? 1 : 0,
        item.status,
        item.hold_reason
      );

      if (item.status === 'PAID') {
        markPaidStmt.run(batchId, item.user_id);
      } else {
        markHoldStmt.run(item.user_id);
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getPayoutBatchById(db, batchId);
}

function getPayoutBatchById(db, batchId) {
  const batch = db.prepare('SELECT * FROM payout_batches WHERE id = ?').get(batchId);
  if (!batch) return null;
  batch.items = db.prepare(`
    SELECT pi.*, u.member_code, u.name, u.role, u.phone,
           u.bank_account_holder, u.bank_name, u.bank_account_number, u.bank_ifsc, u.pan_number
    FROM payout_items pi
    JOIN users u ON u.id = pi.user_id
    WHERE pi.batch_id = ?
    ORDER BY pi.status ASC, pi.net_inr DESC
  `).all(batchId);
  return batch;
}

function escapeCsv(val) {
  const s = val == null ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Generate Bulk Bank Transfer CSV (Excel-compatible UTF-8 with BOM).
 */
function generateBatchCsv(db, batchId) {
  const batch = getPayoutBatchById(db, batchId);
  if (!batch) {
    const err = new Error('Payout batch not found.');
    err.status = 404;
    throw err;
  }

  const headers = [
    'Batch ID',
    'Payout Month',
    'Member Code',
    'Name',
    'Role',
    'Account Holder Name',
    'Bank Name',
    'Account Number',
    'IFSC Code',
    'PAN Number',
    'PAN Valid',
    'Last Month Purchase (INR)',
    'Gross Earning (INR)',
    'TDS %',
    'TDS Amount (INR)',
    'Admin Charge %',
    'Admin Charge (INR)',
    'Net Payable (INR)',
    'Payout Status',
    'Hold Reason',
  ];

  const rows = [headers.map(escapeCsv).join(',')];

  for (const item of batch.items) {
    rows.push([
      batch.id,
      batch.payout_month,
      item.member_code,
      item.name,
      item.role,
      item.bank_account_holder || '',
      item.bank_name || '',
      item.bank_account_number ? `'${item.bank_account_number}` : '',
      item.bank_ifsc || '',
      item.pan_number || 'MISSING',
      item.pan_valid ? 'YES' : 'NO',
      item.last_month_purchase_inr.toFixed(2),
      item.gross_inr.toFixed(2),
      `${item.tds_rate}%`,
      item.tds_inr.toFixed(2),
      `${item.admin_rate}%`,
      item.admin_inr.toFixed(2),
      item.net_inr.toFixed(2),
      item.status,
      item.hold_reason || '',
    ].map(escapeCsv).join(','));
  }

  return '\uFEFF' + rows.join('\r\n');
}

module.exports = {
  getPreviousMonth,
  getCurrentYyyyMm,
  isPanValid,
  previewPayout,
  generatePayoutBatch,
  getPayoutBatchById,
  generateBatchCsv,
};
