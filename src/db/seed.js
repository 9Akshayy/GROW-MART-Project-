const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const PRODUCT_IMAGE_MAP = [
  ['Royal Basmati Rice', '/images/products/rice.jpg'],
  ['Cold-Pressed Mustard Oil', '/images/products/oil.jpg'],
  ['Organic Toor Dal', '/images/products/dal.jpg'],
  ['Chakki Fresh Whole Wheat Atta', '/images/products/atta.jpg'],
  ['Pure A2 Cow Ghee', '/images/products/ghee.jpg'],
  ['Darjeeling Green Tea', '/images/products/tea.jpg'],
  ['California Almonds', '/images/products/almonds.jpg'],
  ['Salem Turmeric Powder', '/images/products/turmeric.jpg'],
  ['Wild Forest Honey', '/images/products/honey.jpg'],
  ['Herbal Dishwash Gel', '/images/products/dishwash.jpg'],
];

const PRODUCT_SUBCATEGORY_MAP = [
  ['Royal Basmati Rice', 'Basmati Rice'],
  ['Cold-Pressed Mustard Oil', 'Mustard Oil'],
  ['Organic Toor Dal', 'Toor Dal'],
  ['Chakki Fresh Whole Wheat Atta', 'Wheat Atta'],
  ['Pure A2 Cow Ghee', 'Cow Ghee'],
  ['Darjeeling Green Tea', 'Green Tea'],
  ['California Almonds', 'Almonds'],
  ['Salem Turmeric Powder', 'Turmeric & Haldi'],
  ['Wild Forest Honey', 'Honey'],
  ['Herbal Dishwash Gel', 'Dishwash'],
];

function ensureDefaultProductSubcategories(db) {
  const upd = db.prepare(
    "UPDATE products SET subcategory = ? WHERE name = ? AND (subcategory IS NULL OR subcategory = '')"
  );
  for (const [name, subcat] of PRODUCT_SUBCATEGORY_MAP) {
    upd.run(subcat, name);
  }
}

function ensureDefaultProductImages(db) {
  const dir = path.join(__dirname, '../../public/images/products');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const backfillStmt = db.prepare(
    "UPDATE products SET image_url = ? WHERE name = ? AND (image_url IS NULL OR image_url = '' OR image_url LIKE '%.svg' OR image_url LIKE '/images/products/%.png')"
  );
  for (const [name, imgUrl] of PRODUCT_IMAGE_MAP) {
    backfillStmt.run(imgUrl, name);
  }
}

function ensureDeliverySetup(db) {
  // Backfill coordinates on seeded Pickup Points
  const coords = [
    ['GroMart Hub - Indiranagar', 12.9719, 77.6412],
    ['GroMart Express - Koramangala', 12.9352, 77.6245],
    ['GroMart Point - Whitefield', 12.9698, 77.7499],
  ];
  const updPp = db.prepare('UPDATE pickup_points SET lat = ?, lng = ? WHERE name = ? AND (lat IS NULL OR lng IS NULL)');
  for (const [name, lat, lng] of coords) {
    updPp.run(lat, lng, name);
  }

  // Seed Delivery Boys if none exist
  const dbCount = db.prepare('SELECT COUNT(*) AS cnt FROM delivery_boys').get().cnt;
  if (dbCount === 0) {
    const pass = bcrypt.hashSync('Delivery@123', 10);
    const p1 = db.prepare("SELECT id FROM pickup_points WHERE name LIKE '%Indiranagar%'").get();
    const p2 = db.prepare("SELECT id FROM pickup_points WHERE name LIKE '%Koramangala%'").get();

    db.prepare(`
      INSERT INTO delivery_boys (code, name, phone, email, password_hash, vehicle_number, pickup_point_id, current_lat, current_lng, last_seen_at)
      VALUES
        ('DB1001', 'Karthik Kumar', '9845011122', 'delivery1@gromart.in', ?, 'KA-01-GM-4521', ?, 12.9719, 77.6412, datetime('now')),
        ('DB1002', 'Suresh Babu', '9845033344', 'delivery2@gromart.in', ?, 'KA-03-GM-8890', ?, 12.9352, 77.6245, datetime('now'))
    `).run(pass, p1 ? p1.id : null, pass, p2 ? p2.id : null);
  }
}

function ensureAdminHierarchy(db) {
  // Upgrade primary seeded admin@gromart.in to SUPER_ADMIN and ensure Admins need no Sponsor ID
  db.prepare("UPDATE users SET role = 'SUPER_ADMIN', sponsor_id = NULL WHERE email = 'admin@gromart.in' AND role IN ('ADMIN', 'SUPER_ADMIN')").run();
  db.prepare("UPDATE users SET sponsor_id = NULL WHERE role IN ('ADMIN', 'SUPER_ADMIN')").run();

  // Seed a demo operational Admin under Super Admin if none exists
  const subAdmin = db.prepare("SELECT id FROM users WHERE role = 'ADMIN'").get();
  if (!subAdmin) {
    const adminPass = bcrypt.hashSync('Admin@123', 10);
    db.prepare(`
      INSERT INTO users (member_code, name, email, phone, password_hash, role, sponsor_id, is_active)
      VALUES ('GM100005', 'Operations Admin', 'subadmin@gromart.in', '9000000002', ?, 'ADMIN', NULL, 1)
    `).run(adminPass);
  }
}

function ensureUniquePickupOwners(db) {
  const pickupPass = bcrypt.hashSync('Pickup@123', 10);
  const ensureOwner = (email, name, phone, preferredCode, ppNameLike) => {
    let owner = db.prepare('SELECT id, member_code FROM users WHERE LOWER(email) = LOWER(?)').get(email);
    if (!owner) {
      const codeExists = db.prepare('SELECT id FROM users WHERE member_code = ?').get(preferredCode);
      const maxId = db.prepare('SELECT MAX(id) AS m FROM users').get()?.m || 0;
      const code = codeExists ? `GM${100001 + maxId}` : preferredCode;
      const res = db.prepare(`
        INSERT INTO users (member_code, name, email, phone, password_hash, role, sponsor_id, is_active)
        VALUES (?, ?, ?, ?, ?, 'PICKUP_OWNER', NULL, 1)
      `).run(code, name, email, phone, pickupPass);
      owner = { id: Number(res.lastInsertRowid), member_code: code };
    }
    if (ppNameLike) {
      const pp = db.prepare('SELECT id, owner_user_id FROM pickup_points WHERE name LIKE ?').get(ppNameLike);
      if (pp && pp.owner_user_id !== owner.id) {
        db.prepare('UPDATE pickup_points SET owner_user_id = ? WHERE id = ?').run(owner.id, pp.id);
      }
    }
  };

  ensureOwner('pickup1@gromart.in', 'Ramesh Nair (Indiranagar Hub)', '9876543212', 'GM100004', '%Indiranagar%');
  ensureOwner('pickup2@gromart.in', 'Vikram Patel (Koramangala Hub)', '9876543213', 'GM100006', '%Koramangala%');
  ensureOwner('pickup3@gromart.in', 'Meera Iyer (Whitefield Point)', '9876543214', 'GM100007', '%Whitefield%');
}

function seedDatabase(db) {
  ensureDefaultProductImages(db);
  ensureDefaultProductSubcategories(db);
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount > 0) {
    ensureDeliverySetup(db);
    ensureAdminHierarchy(db);
    ensureUniquePickupOwners(db);
    return;
  }

  const adminPass = bcrypt.hashSync('Admin@123', 10);
  const memberPass = bcrypt.hashSync('Member@123', 10);
  const pickupPass = bcrypt.hashSync('Pickup@123', 10);

  // 1. Super Admin (GM100001)
  db.prepare(`
    INSERT INTO users (member_code, name, email, phone, password_hash, role, sponsor_id)
    VALUES ('GM100001', 'GroMart Super Admin', 'admin@gromart.in', '9000000001', ?, 'SUPER_ADMIN', NULL)
  `).run(adminPass);

  // 2. Root Member (GM100002) - sponsored by Admin
  const rootMember = db.prepare(`
    INSERT INTO users (
      member_code, name, email, phone, password_hash, role, sponsor_id,
      bank_account_holder, bank_name, bank_account_number, bank_ifsc,
      pan_number, pan_card_file, pan_verified
    ) VALUES (
      'GM100002', 'Aarav Sharma', 'root@gromart.in', '9876543210', ?, 'MEMBER', 1,
      'Aarav Sharma', 'HDFC Bank', '50100234567890', 'HDFC0000123',
      'ABCDE1234F', 'demo_pan_aarav.png', 1
    )
  `).run(memberPass);

  // 3. Level-1 Member (GM100003) - sponsored by Aarav (GM100002)
  const priyaMember = db.prepare(`
    INSERT INTO users (
      member_code, name, email, phone, password_hash, role, sponsor_id,
      bank_account_holder, bank_name, bank_account_number, bank_ifsc,
      pan_number, pan_card_file, pan_verified
    ) VALUES (
      'GM100003', 'Priya Verma', 'priya@gromart.in', '9876543211', ?, 'MEMBER', ?,
      'Priya Verma', 'SBI Bank', '30100987654321', 'SBIN0001234',
      'PQRST5678K', 'demo_pan_priya.png', 1
    )
  `).run(memberPass, Number(rootMember.lastInsertRowid));

  // 4. Pickup Point Owner (GM100004)
  const pickupOwner = db.prepare(`
    INSERT INTO users (
      member_code, name, email, phone, password_hash, role, sponsor_id,
      bank_account_holder, bank_name, bank_account_number, bank_ifsc,
      pan_number, pan_card_file, pan_verified
    ) VALUES (
      'GM100004', 'Ramesh Nair (Pickup Hub)', 'pickup1@gromart.in', '9876543212', ?, 'PICKUP_OWNER', ?,
      'Ramesh Nair', 'ICICI Bank', '000201234567', 'ICIC0000002',
      'LMNOP9012M', 'demo_pan_ramesh.png', 1
    )
  `).run(pickupPass, Number(rootMember.lastInsertRowid));

  // 5. Pickup Points
  db.prepare(`
    INSERT INTO pickup_points (name, address, city, pincode, phone, owner_user_id, referred_by_user_id, status)
    VALUES
      ('GroMart Hub - Indiranagar', '100 Feet Road, HAL 2nd Stage', 'Bengaluru', '560038', '080-41234567', ?, ?, 'APPROVED'),
      ('GroMart Express - Koramangala', '80 Feet Road, 4th Block', 'Bengaluru', '560034', '080-41234568', ?, ?, 'APPROVED'),
      ('GroMart Point - Whitefield', 'ITPL Main Road, Brookefield', 'Bengaluru', '560066', '080-41234569', NULL, ?, 'PENDING')
  `).run(
    Number(pickupOwner.lastInsertRowid), Number(rootMember.lastInsertRowid),
    Number(pickupOwner.lastInsertRowid), Number(priyaMember.lastInsertRowid),
    Number(rootMember.lastInsertRowid)
  );

  // 6. Grocery Products (manual MRP & manual RP)
  const insertProduct = db.prepare(`
    INSERT INTO products (name, category, subcategory, unit, description, image_url, mrp, rp, stock, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  const products = [
    ['Royal Basmati Rice', 'Grains & Rice', 'Basmati Rice', '5 kg', 'Aged long-grain aromatic basmati rice.', '/images/products/rice.jpg', 550, 120, 100],
    ['Cold-Pressed Mustard Oil', 'Cooking Oils', 'Mustard Oil', '1 L', 'Pure kachi ghani mustard oil.', '/images/products/oil.jpg', 240, 60, 120],
    ['Organic Toor Dal', 'Pulses & Lentils', 'Toor Dal', '1 kg', 'Unpolished farm-fresh pigeon peas.', '/images/products/dal.jpg', 195, 45, 150],
    ['Chakki Fresh Whole Wheat Atta', 'Flours', 'Wheat Atta', '10 kg', '100% MP sharbati whole wheat flour.', '/images/products/atta.jpg', 480, 100, 80],
    ['Pure A2 Cow Ghee', 'Dairy & Ghee', 'Cow Ghee', '500 ml', 'Traditional bilona method A2 ghee.', '/images/products/ghee.jpg', 650, 150, 60],
    ['Darjeeling Green Tea', 'Beverages', 'Green Tea', '250 g', 'First-flush antioxidant-rich tea leaves.', '/images/products/tea.jpg', 320, 80, 90],
    ['California Almonds', 'Dry Fruits', 'Almonds', '500 g', 'Crunchy premium raw almonds.', '/images/products/almonds.jpg', 490, 110, 75],
    ['Salem Turmeric Powder', 'Spices', 'Turmeric & Haldi', '200 g', 'High-curcumin pure haldi powder.', '/images/products/turmeric.jpg', 95, 25, 200],
    ['Wild Forest Honey', 'Breakfast & Spreads', 'Honey', '500 g', '100% pure unprocessed raw honey.', '/images/products/honey.jpg', 380, 90, 85],
    ['Herbal Dishwash Gel', 'Home Care', 'Dishwash', '750 ml', 'Lemon-powered gentle utensil cleaner.', '/images/products/dishwash.jpg', 160, 40, 140],
  ];

  for (const p of products) {
    insertProduct.run(...p);
  }

  ensureDeliverySetup(db);
  ensureAdminHierarchy(db);
  ensureUniquePickupOwners(db);
}

module.exports = { seedDatabase };
