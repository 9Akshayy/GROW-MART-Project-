const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { initSchema, resetDbForTests } = require('../src/db/database');
const { seedDatabase } = require('../src/db/seed');
const { createApp } = require('../src/server');
const { rpToInr, getDownlineTree } = require('../src/services/mlmService');
const { createOrder, updateOrderStatus } = require('../src/services/orderService');
const { previewPayout, generatePayoutBatch, generateBatchCsv } = require('../src/services/payoutService');
const { calculateDistanceKm, estimateEtaMinutes, getOrderTrackingSnapshot } = require('../src/services/trackingService');

function setupTestDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  resetDbForTests(db);
  return db;
}

function insertUser(db, { code, name, role = 'MEMBER', sponsorId = null, panNumber = null, panFile = null }) {
  const res = db.prepare(`
    INSERT INTO users (
      member_code, name, email, phone, password_hash, role, sponsor_id,
      bank_account_holder, bank_name, bank_account_number, bank_ifsc,
      pan_number, pan_card_file, pan_verified
    ) VALUES (?, ?, ?, '9999999999', 'hash', ?, ?, ?, 'HDFC', '1234567890', 'HDFC0000001', ?, ?, ?)
  `).run(
    code, name, `${code.toLowerCase()}@test.in`, role, sponsorId,
    name, panNumber, panFile, panNumber && panFile ? 1 : 0
  );
  return Number(res.lastInsertRowid);
}

test('RP to INR conversion rate is 1 RP = ₹0.10', () => {
  assert.equal(rpToInr(10), 1);
  assert.equal(rpToInr(1000), 100);
  assert.equal(rpToInr(25), 2.5);
});

test('Checkout forces selection of an approved Pickup Point', () => {
  const db = setupTestDb();
  const buyerId = insertUser(db, { code: 'GM100001', name: 'Buyer' });
  const prodRes = db.prepare(`
    INSERT INTO products (name, category, unit, mrp, rp, stock, is_active)
    VALUES ('Rice', 'Grains', '5kg', 500, 100, 50, 1)
  `).run();
  const productId = Number(prodRes.lastInsertRowid);

  assert.throws(() => {
    createOrder(db, {
      buyerUserId: buyerId,
      pickupPointId: null,
      items: [{ productId, quantity: 1 }],
      paymentMethod: 'ONLINE',
    });
  }, /Pickup Point selection is mandatory/);

  const pendingPp = db.prepare(`
    INSERT INTO pickup_points (name, address, city, pincode, status)
    VALUES ('Pending Hub', 'Addr', 'City', '560001', 'PENDING')
  `).run();

  assert.throws(() => {
    createOrder(db, {
      buyerUserId: buyerId,
      pickupPointId: Number(pendingPp.lastInsertRowid),
      items: [{ productId, quantity: 1 }],
      paymentMethod: 'CASH',
    });
  }, /not available or not approved/);
});

test('10-Level Generation Plan + 20% Pickup Owner + 3% Pickup Referrer commissions', () => {
  const db = setupTestDb();

  // Create 11-level chain: U11 -> U10 -> ... -> U1 -> Buyer
  // U1 is Level 1 (20%), ..., U7 is Level 7 (2%), U8 is Level 8 (1%), U9 is Level 9 (0.5%), U10 is Level 10 (0.25%), U11 is Level 11 (0%)
  const u11 = insertUser(db, { code: 'GM100011', name: 'Level11' });
  const u10 = insertUser(db, { code: 'GM100010', name: 'Level10', sponsorId: u11 });
  const u9 = insertUser(db, { code: 'GM100009', name: 'Level9', sponsorId: u10 });
  const u8 = insertUser(db, { code: 'GM100008', name: 'Level8', sponsorId: u9 });
  const u7 = insertUser(db, { code: 'GM100007', name: 'Level7', sponsorId: u8 });
  const u6 = insertUser(db, { code: 'GM100006', name: 'Level6', sponsorId: u7 });
  const u5 = insertUser(db, { code: 'GM100005', name: 'Level5', sponsorId: u6 });
  const u4 = insertUser(db, { code: 'GM100004', name: 'Level4', sponsorId: u5 });
  const u3 = insertUser(db, { code: 'GM100003', name: 'Level3', sponsorId: u4 });
  const u2 = insertUser(db, { code: 'GM100002', name: 'Level2', sponsorId: u3 });
  const u1 = insertUser(db, { code: 'GM100001', name: 'Level1', sponsorId: u2 });
  const buyer = insertUser(db, { code: 'GM100012', name: 'Buyer', sponsorId: u1 });

  const pickupOwner = insertUser(db, { code: 'GM100013', name: 'PickupOwner', role: 'PICKUP_OWNER' });
  const pickupReferrer = insertUser(db, { code: 'GM100014', name: 'PickupReferrer' });

  const ppRes = db.prepare(`
    INSERT INTO pickup_points (name, address, city, pincode, owner_user_id, referred_by_user_id, status)
    VALUES ('Hub 1', 'Road 1', 'Bengaluru', '560001', ?, ?, 'APPROVED')
  `).run(pickupOwner, pickupReferrer);
  const pickupPointId = Number(ppRes.lastInsertRowid);

  // Product with 1000 RP -> 1000 * 0.10 = ₹100.00 Order RP in INR
  const prodRes = db.prepare(`
    INSERT INTO products (name, category, unit, mrp, rp, stock, is_active)
    VALUES ('Ghee Pack', 'Dairy', '1L', 1000, 1000, 10, 1)
  `).run();

  const order = createOrder(db, {
    buyerUserId: buyer,
    pickupPointId,
    items: [{ productId: Number(prodRes.lastInsertRowid), quantity: 1 }],
    paymentMethod: 'ONLINE',
  });

  // Deliver order to trigger commissions
  updateOrderStatus(db, order.id, 'RECEIVED_FROM_ADMIN');
  updateOrderStatus(db, order.id, 'DELIVERED_TO_CUSTOMER');

  const getEarned = (uid) =>
    db.prepare('SELECT COALESCE(SUM(amount_inr), 0) AS amt FROM commissions WHERE recipient_user_id = ?').get(uid).amt;

  // 10-Level checks on ₹100.00 RP base:
  assert.equal(getEarned(u1), 20);    // Level 1: 20%
  assert.equal(getEarned(u2), 17);    // Level 2: 17%
  assert.equal(getEarned(u3), 14);    // Level 3: 14%
  assert.equal(getEarned(u4), 11);    // Level 4: 11%
  assert.equal(getEarned(u5), 8);     // Level 5: 8%
  assert.equal(getEarned(u6), 5);     // Level 6: 5%
  assert.equal(getEarned(u7), 2);     // Level 7: 2%
  assert.equal(getEarned(u8), 1);     // Level 8: 1%
  assert.equal(getEarned(u9), 0.5);   // Level 9: 0.5%
  assert.equal(getEarned(u10), 0.25); // Level 10: 0.25%
  assert.equal(getEarned(u11), 0);    // Level 11: 0%

  // Pickup Point checks:
  assert.equal(getEarned(pickupOwner), 20);    // 20%
  assert.equal(getEarned(pickupReferrer), 3);  // 3%

  // Downline tree check from u11 (depth 10 reaches u1, total 10 downlines from u11: u10..u1)
  const treeData = getDownlineTree(db, u11, 10);
  assert.equal(treeData.totalDownlines, 10);
});

test('Monthly Payout: 5% vs 20% PAN TDS, 5% Admin, ₹2500 Hold Rule, and CSV Export', () => {
  const db = setupTestDb();

  // Member A: Valid PAN, >= ₹2500 purchase in 2026-10 -> PAID with 5% TDS + 5% Admin (10% total)
  const memberA = insertUser(db, {
    code: 'GM100001',
    name: 'Valid Pan Qualified',
    panNumber: 'ABCDE1234F',
    panFile: 'pan_a.png',
  });

  // Member B: Missing PAN, >= ₹2500 purchase in 2026-10 -> PAID with 20% TDS + 5% Admin (25% total)
  const memberB = insertUser(db, {
    code: 'GM100002',
    name: 'No Pan Qualified',
    panNumber: null,
    panFile: null,
  });

  // Member C: Valid PAN, < ₹2500 purchase in 2026-10 -> ON_HOLD
  const memberC = insertUser(db, {
    code: 'GM100003',
    name: 'Low Purchase Hold',
    panNumber: 'PQRST5678K',
    panFile: 'pan_c.png',
  });

  const ppId = Number(
    db.prepare(`INSERT INTO pickup_points (name, address, city, pincode, status) VALUES ('Hub', 'Addr', 'City', '560001', 'APPROVED')`).run().lastInsertRowid
  );

  // Insert orders in 2026-10
  const oA = Number(db.prepare(`
    INSERT INTO orders (order_number, buyer_user_id, pickup_point_id, total_mrp, total_rp, payment_method, payment_status, status, created_at)
    VALUES ('ORD-A', ?, ?, 3000, 500, 'ONLINE', 'PAID', 'DELIVERED_TO_CUSTOMER', '2026-10-15 10:00:00')
  `).run(memberA, ppId).lastInsertRowid);

  db.prepare(`
    INSERT INTO orders (order_number, buyer_user_id, pickup_point_id, total_mrp, total_rp, payment_method, payment_status, status, created_at)
    VALUES ('ORD-B', ?, ?, 2500, 400, 'ONLINE', 'PAID', 'DELIVERED_TO_CUSTOMER', '2026-10-20 10:00:00')
  `).run(memberB, ppId);

  db.prepare(`
    INSERT INTO orders (order_number, buyer_user_id, pickup_point_id, total_mrp, total_rp, payment_method, payment_status, status, created_at)
    VALUES ('ORD-C', ?, ?, 1200, 200, 'ONLINE', 'PAID', 'DELIVERED_TO_CUSTOMER', '2026-10-22 10:00:00')
  `).run(memberC, ppId);

  // Give each ₹1000 unpaid commission
  const insComm = db.prepare(`
    INSERT INTO commissions (order_id, recipient_user_id, source_user_id, commission_type, level, order_rp, order_rp_inr, percentage, amount_inr, status)
    VALUES (?, ?, ?, 'MLM_LEVEL_1', 1, 10000, 1000, 100, 1000, 'UNPAID')
  `);
  insComm.run(oA, memberA, memberA);
  insComm.run(oA, memberB, memberA);
  insComm.run(oA, memberC, memberA);

  const preview = previewPayout(db, '2026-11');
  assert.equal(preview.purchase_check_month, '2026-10');
  assert.equal(preview.summary.eligible_count, 2);
  assert.equal(preview.summary.held_count, 1);

  const batch = generatePayoutBatch(db, '2026-11', memberA);
  const itemA = batch.items.find((i) => i.user_id === memberA);
  const itemB = batch.items.find((i) => i.user_id === memberB);
  const itemC = batch.items.find((i) => i.user_id === memberC);

  // Member A: 1000 gross - 50 TDS (5%) - 50 Admin (5%) = 900 net
  assert.equal(itemA.status, 'PAID');
  assert.equal(itemA.tds_inr, 50);
  assert.equal(itemA.admin_inr, 50);
  assert.equal(itemA.net_inr, 900);

  // Member B: 1000 gross - 200 TDS (20%) - 50 Admin (5%) = 750 net
  assert.equal(itemB.status, 'PAID');
  assert.equal(itemB.tds_inr, 200);
  assert.equal(itemB.admin_inr, 50);
  assert.equal(itemB.net_inr, 750);

  // Member C: ON_HOLD due to ₹1200 < ₹2500
  assert.equal(itemC.status, 'ON_HOLD');
  assert.equal(itemC.net_inr, 0);

  const csv = generateBatchCsv(db, batch.id);
  assert.match(csv, /Member Code,Name,Role/);
  assert.match(csv, /GM100001,Valid Pan Qualified/);
  assert.match(csv, /ON_HOLD/);
});

test('Delivery Boy Live Location Tracking: distance, ETA, and tracking snapshot', () => {
  const db = setupTestDb();
  const buyer = insertUser(db, { code: 'GM100001', name: 'Buyer' });
  const ppId = Number(
    db.prepare(`INSERT INTO pickup_points (name, address, city, pincode, lat, lng, status) VALUES ('Hub', 'Addr', 'City', '560001', 12.9719, 77.6412, 'APPROVED')`).run().lastInsertRowid
  );
  const boyId = Number(
    db.prepare(`INSERT INTO delivery_boys (code, name, phone, email, password_hash, vehicle_number, pickup_point_id, current_lat, current_lng) VALUES ('DB1001', 'Karthik', '9845011122', 'db1@test.in', 'hash', 'KA-01-GM-4521', ?, 12.9719, 77.6412)`).run(ppId).lastInsertRowid
  );
  const orderId = Number(
    db.prepare(`INSERT INTO orders (order_number, buyer_user_id, pickup_point_id, delivery_boy_id, delivery_stage, total_mrp, total_rp, payment_method, payment_status, status, customer_lat, customer_lng, delivery_lat, delivery_lng, eta_minutes) VALUES ('ORD-TRK-1', ?, ?, ?, 'OUT_FOR_DELIVERY', 500, 100, 'ONLINE', 'PAID', 'RECEIVED_FROM_ADMIN', 12.9859, 77.6572, 12.9750, 77.6450, 5)`).run(buyer, ppId, boyId).lastInsertRowid
  );
  db.prepare(`INSERT INTO delivery_location_logs (order_id, delivery_boy_id, lat, lng) VALUES (?, ?, 12.9719, 77.6412), (?, ?, 12.9750, 77.6450)`).run(orderId, boyId, orderId, boyId);

  const dist = calculateDistanceKm(12.9750, 77.6450, 12.9859, 77.6572);
  assert.ok(dist > 1 && dist < 3);
  const eta = estimateEtaMinutes(12.9750, 77.6450, 12.9859, 77.6572);
  assert.ok(eta >= 1);

  const snap = getOrderTrackingSnapshot(db, orderId);
  assert.equal(snap.order.delivery_boy_name, 'Karthik');
  assert.equal(snap.trail.length, 2);
});

test('Auth: Login for all roles, Registration (with/without Sponsor ID), and Admin/Super Admin without Sponsor ID', async () => {
  const db = setupTestDb();
  seedDatabase(db);
  const app = createApp();
  const server = app.listen(0);
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Login as Super Admin (no Sponsor ID)
    const saRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'admin@gromart.in', password: 'Admin@123' }),
    }).then((r) => r.json());
    assert.ok(saRes.token);
    assert.equal(saRes.user.role, 'SUPER_ADMIN');
    assert.equal(saRes.user.sponsor_id, null);

    // 2. Login as Operational Admin (no Sponsor ID)
    const adRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'subadmin@gromart.in', password: 'Admin@123' }),
    }).then((r) => r.json());
    assert.ok(adRes.token);
    assert.equal(adRes.user.role, 'ADMIN');
    assert.equal(adRes.user.sponsor_id, null);

    // 3. Super Admin creates a new Admin without Sponsor ID
    const createAd = await fetch(`${base}/api/admin/admins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saRes.token}` },
      body: JSON.stringify({ name: 'City Admin', email: 'cityadmin@gromart.in', phone: '9000000099', password: 'Password123' }),
    }).then((r) => r.json());
    assert.equal(createAd.admin.role, 'ADMIN');

    // 4. Register a new user directly without Sponsor ID or Email OTP
    const regDirect = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'New Customer',
        email: 'newcust@test.in',
        phone: '9888877777',
        password: 'User@123',
      }),
    }).then((r) => r.json());
    assert.ok(regDirect.token);
    assert.equal(regDirect.user.role, 'MEMBER');

    // 5. Login as newly registered user with password
    const loginNew = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'newcust@test.in', password: 'User@123' }),
    }).then((r) => r.json());
    assert.ok(loginNew.token);
    assert.equal(loginNew.user.email, 'newcust@test.in');

    // 6. Real Google Login rejects unverified/dummy payloads (no dummy bypass)
    const googleResp = await fetch(`${base}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'googleuser@gmail.com', name: 'Google User' }),
    });
    assert.ok([400, 503].includes(googleResp.status));

    // 7. Unique Pickup Point Owner Login IDs seeded & Pickup Portal RBAC works
    const p1 = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'pickup1@gromart.in', password: 'Pickup@123', portal: 'PICKUP_OWNER' }),
    }).then((r) => r.json());
    const p2 = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'pickup2@gromart.in', password: 'Pickup@123', portal: 'PICKUP_OWNER' }),
    }).then((r) => r.json());
    assert.ok(p1.token && p2.token);
    assert.notEqual(p1.user.member_code, p2.user.member_code);

    const memberOnPickup = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'newcust@test.in', password: 'User@123', portal: 'PICKUP_OWNER' }),
    });
    assert.equal(memberOnPickup.status, 403);

    // 8. Member Profile validation (rejects bad Aadhaar, accepts valid full profile)
    const badProfile = await fetch(`${base}/api/member/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginNew.token}` },
      body: JSON.stringify({
        name: 'New Customer',
        phone: '9888877777',
        address: '12 MG Road',
        dob: '1995-05-10',
        pan_number: 'ABCDE1234F',
        aadhaar_number: '12345',
        bank_account_holder: 'New Customer',
        bank_name: 'HDFC Bank',
        bank_account_number: '50100123456789',
        bank_ifsc: 'HDFC0000123',
      }),
    });
    assert.equal(badProfile.status, 400);

    const goodProfile = await fetch(`${base}/api/member/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginNew.token}` },
      body: JSON.stringify({
        name: 'New Customer',
        phone: '9888877777',
        address: '12 MG Road, Bengaluru',
        dob: '1995-05-10',
        pan_number: 'ABCDE1234F',
        aadhaar_number: '123456789012',
        bank_account_holder: 'New Customer',
        bank_name: 'HDFC Bank',
        bank_account_number: '50100123456789',
        bank_ifsc: 'HDFC0000123',
      }),
    }).then((r) => r.json());
    assert.equal(goodProfile.user.aadhaar_number, '123456789012');
    assert.equal(goodProfile.user.dob, '1995-05-10');

    // 7. Strict RBAC Portal Separation + seamless backend redirect on valid credentials
    const adminOnApp = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'subadmin@gromart.in', password: 'Admin@123', portal: 'APP' }),
    }).then((r) => r.json());
    assert.ok(adminOnApp.token);
    assert.equal(adminOnApp.redirect_url, '/admin');

    const superOnApp = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'admin@gromart.in', password: 'Admin@123', portal: 'APP' }),
    }).then((r) => r.json());
    assert.ok(superOnApp.token);
    assert.equal(superOnApp.redirect_url, '/superadmin');

    const memberOnAdmin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'newcust@test.in', password: 'User@123', portal: 'ADMIN' }),
    });
    assert.equal(memberOnAdmin.status, 403);

    const adminOnSuper = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'subadmin@gromart.in', password: 'Admin@123', portal: 'SUPER_ADMIN' }),
    });
    assert.equal(adminOnSuper.status, 403);

    const memberBackendApi = await fetch(`${base}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${loginNew.token}` },
    });
    assert.equal(memberBackendApi.status, 403);

    const adminManageAdmins = await fetch(`${base}/api/admin/admins`, {
      headers: { Authorization: `Bearer ${adRes.token}` },
    });
    assert.equal(adminManageAdmins.status, 403);

    // 8. Product Category + Subcategory CRUD & filtering
    const newProd = await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saRes.token}` },
      body: JSON.stringify({
        name: 'Sona Masoori Rice',
        category: 'Grains & Rice',
        subcategory: 'Sona Masoori',
        unit: '5 kg',
        mrp: 420,
        rp: 90,
        stock: 50,
      }),
    }).then((r) => r.json());
    assert.equal(newProd.product.category, 'Grains & Rice');
    assert.equal(newProd.product.subcategory, 'Sona Masoori');

    const subFiltered = await fetch(
      `${base}/api/products?category=${encodeURIComponent('Grains & Rice')}&subcategory=${encodeURIComponent('Sona Masoori')}`
    ).then((r) => r.json());
    assert.equal(subFiltered.products.length, 1);
    assert.equal(subFiltered.products[0].name, 'Sona Masoori Rice');

    // 9. Member Wallet exposes estimated pending TDS & Admin deductions clearly
    const rootLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'root@gromart.in', password: 'Member@123', portal: 'APP' }),
    }).then((r) => r.json());
    const ppList = await fetch(`${base}/api/pickup-points`).then((r) => r.json());
    const priyaLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'priya@gromart.in', password: 'Member@123', portal: 'APP' }),
    }).then((r) => r.json());
    const placedOrd = await fetch(`${base}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priyaLogin.token}` },
      body: JSON.stringify({
        pickup_point_id: ppList.pickupPoints[0].id,
        payment_method: 'ONLINE',
        items: [{ productId: newProd.product.id, quantity: 2 }],
      }),
    }).then((r) => r.json());
    updateOrderStatus(db, placedOrd.order.id, 'RECEIVED_FROM_ADMIN');
    updateOrderStatus(db, placedOrd.order.id, 'DELIVERED_TO_CUSTOMER');

    const wallet = await fetch(`${base}/api/member/wallet`, {
      headers: { Authorization: `Bearer ${rootLogin.token}` },
    }).then((r) => r.json());
    assert.ok(wallet.summary.unpaid_gross_inr > 0);
    assert.ok(wallet.summary.estimated_pending_tds_inr > 0);
    assert.ok(wallet.summary.estimated_pending_admin_inr > 0);
    assert.ok(wallet.summary.total_deductions_inr > 0);
    assert.equal(
      wallet.summary.estimated_pending_net_inr,
      Math.round(((wallet.summary.unpaid_gross_inr + wallet.summary.held_gross_inr) - wallet.summary.estimated_pending_deductions_inr + Number.EPSILON) * 100) / 100
    );
  } finally {
    server.close();
  }
});
