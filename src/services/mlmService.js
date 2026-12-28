const config = require('../config');

function roundInr(val) {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

function rpToInr(rp) {
  return roundInr(Number(rp) * config.RP_TO_INR_RATE);
}

function generateMemberCode(db) {
  const row = db.prepare('SELECT MAX(id) AS maxId FROM users').get();
  const nextNum = 100001 + (row?.maxId || 0);
  return `GM${nextNum}`;
}

/**
 * Distribute commissions when an order is delivered to the customer:
 * - 7-Level Generation Plan (20%, 17%, 14%, 11%, 8%, 5%, 2%) of Order RP in INR
 * - Pickup Point Owner Commission: 20% of Order RP in INR
 * - Pickup Point Referral Bonus: 3% of Order RP in INR
 */
function distributeOrderCommissions(db, orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) {
    throw new Error('Order not found');
  }
  if (order.commissions_distributed) {
    return [];
  }

  const orderRpInr = rpToInr(order.total_rp);
  const createdCommissions = [];

  const insertComm = db.prepare(`
    INSERT INTO commissions (
      order_id, recipient_user_id, source_user_id, commission_type,
      level, order_rp, order_rp_inr, percentage, amount_inr, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNPAID')
  `);

  db.exec('BEGIN');
  try {
    if (orderRpInr > 0) {
      // 1. 10-Level Upline Generation Plan
      let currentUser = db.prepare('SELECT id, sponsor_id FROM users WHERE id = ?').get(order.buyer_user_id);
      const visited = new Set([order.buyer_user_id]);

      for (let level = 1; level <= 10; level++) {
        if (!currentUser || !currentUser.sponsor_id) break;
        if (visited.has(currentUser.sponsor_id)) break;

        const sponsor = db.prepare('SELECT id, sponsor_id, role FROM users WHERE id = ?').get(currentUser.sponsor_id);
        if (!sponsor) break;

        visited.add(sponsor.id);
        const rate = config.MLM_LEVEL_PERCENTAGES[level];
        const amountInr = roundInr(orderRpInr * rate);

        if (amountInr > 0) {
          insertComm.run(
            order.id,
            sponsor.id,
            order.buyer_user_id,
            `MLM_LEVEL_${level}`,
            level,
            order.total_rp,
            orderRpInr,
            roundInr(rate * 100),
            amountInr
          );
          createdCommissions.push({
            recipient_user_id: sponsor.id,
            commission_type: `MLM_LEVEL_${level}`,
            level,
            amount_inr: amountInr,
          });
        }

        currentUser = sponsor;
      }

      // 2. Pickup Point Owner (20%) & Referrer (3%)
      const pickupPoint = db.prepare('SELECT * FROM pickup_points WHERE id = ?').get(order.pickup_point_id);
      if (pickupPoint) {
        if (pickupPoint.owner_user_id) {
          const ownerAmount = roundInr(orderRpInr * config.PICKUP_OWNER_COMMISSION_RATE);
          if (ownerAmount > 0) {
            insertComm.run(
              order.id,
              pickupPoint.owner_user_id,
              order.buyer_user_id,
              'PICKUP_OWNER',
              null,
              order.total_rp,
              orderRpInr,
              roundInr(config.PICKUP_OWNER_COMMISSION_RATE * 100),
              ownerAmount
            );
            createdCommissions.push({
              recipient_user_id: pickupPoint.owner_user_id,
              commission_type: 'PICKUP_OWNER',
              level: null,
              amount_inr: ownerAmount,
            });
          }
        }

        if (pickupPoint.referred_by_user_id) {
          const refAmount = roundInr(orderRpInr * config.PICKUP_REFERRER_BONUS_RATE);
          if (refAmount > 0) {
            insertComm.run(
              order.id,
              pickupPoint.referred_by_user_id,
              order.buyer_user_id,
              'PICKUP_REFERRER',
              null,
              order.total_rp,
              orderRpInr,
              roundInr(config.PICKUP_REFERRER_BONUS_RATE * 100),
              refAmount
            );
            createdCommissions.push({
              recipient_user_id: pickupPoint.referred_by_user_id,
              commission_type: 'PICKUP_REFERRER',
              level: null,
              amount_inr: refAmount,
            });
          }
        }
      }
    }

    db.prepare('UPDATE orders SET commissions_distributed = 1 WHERE id = ?').run(order.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return createdCommissions;
}

/**
 * Build a 10-level visual downline tree starting from rootUserId.
 */
function getDownlineTree(db, rootUserId, maxDepth = 10) {
  const root = db.prepare('SELECT id, member_code, name, email, role, created_at FROM users WHERE id = ?').get(rootUserId);
  if (!root) return null;

  const purchaseStmt = db.prepare(`
    SELECT COALESCE(SUM(total_mrp), 0) AS total_spent
    FROM orders
    WHERE buyer_user_id = ? AND status != 'CANCELLED'
  `);

  const childrenStmt = db.prepare(`
    SELECT id, member_code, name, email, role, created_at
    FROM users
    WHERE sponsor_id = ?
    ORDER BY id ASC
  `);

  const levelCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0 };

  function buildNode(user, level) {
    const spent = purchaseStmt.get(user.id)?.total_spent || 0;
    const node = {
      id: user.id,
      member_code: user.member_code,
      name: user.name,
      level,
      joined_at: user.created_at,
      total_purchase_inr: roundInr(spent),
      children: [],
    };

    if (level < maxDepth) {
      const directChildren = childrenStmt.all(user.id);
      for (const child of directChildren) {
        const nextLevel = level + 1;
        levelCounts[nextLevel] = (levelCounts[nextLevel] || 0) + 1;
        node.children.push(buildNode(child, nextLevel));
      }
    }
    return node;
  }

  const tree = buildNode(root, 0);
  const totalDownlines = Object.values(levelCounts).reduce((a, b) => a + b, 0);

  return {
    tree,
    levelCounts,
    totalDownlines,
  };
}

module.exports = {
  roundInr,
  rpToInr,
  generateMemberCode,
  distributeOrderCommissions,
  getDownlineTree,
};
