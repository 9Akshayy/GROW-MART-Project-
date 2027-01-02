const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

let dbInstance = null;

/**
 * Initialize and return the SQLite database instance.
 * Uses Node.js built-in node:sqlite (DatabaseSync).
 */
function getDb(customPath = null) {
  if (dbInstance && !customPath) {
    return dbInstance;
  }

  const dbPath = customPath || process.env.DB_PATH || path.join(__dirname, '../../data/gromart.db');

  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);

  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

function resetDbForTests(db) {
  dbInstance = db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('MEMBER', 'PICKUP_OWNER', 'ADMIN', 'SUPER_ADMIN')),
      sponsor_id INTEGER REFERENCES users(id),
      is_active INTEGER NOT NULL DEFAULT 1,
      bank_account_holder TEXT,
      bank_name TEXT,
      bank_account_number TEXT,
      bank_ifsc TEXT,
      address TEXT,
      dob TEXT,
      aadhaar_number TEXT,
      pan_number TEXT,
      pan_card_file TEXT,
      pan_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pickup_points (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      pincode TEXT NOT NULL,
      phone TEXT,
      owner_user_id INTEGER REFERENCES users(id),
      referred_by_user_id INTEGER REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'APPROVED', 'BLOCKED')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      subcategory TEXT,
      unit TEXT NOT NULL,
      description TEXT,
      image_url TEXT,
      mrp REAL NOT NULL CHECK(mrp >= 0),
      rp REAL NOT NULL CHECK(rp >= 0),
      stock INTEGER NOT NULL DEFAULT 100,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT UNIQUE NOT NULL,
      buyer_user_id INTEGER NOT NULL REFERENCES users(id),
      pickup_point_id INTEGER NOT NULL REFERENCES pickup_points(id),
      total_mrp REAL NOT NULL,
      total_rp REAL NOT NULL,
      payment_method TEXT NOT NULL CHECK(payment_method IN ('ONLINE', 'CASH')),
      payment_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(payment_status IN ('PENDING', 'PAID')),
      status TEXT NOT NULL DEFAULT 'PLACED' CHECK(status IN ('PLACED', 'RECEIVED_FROM_ADMIN', 'DELIVERED_TO_CUSTOMER', 'CANCELLED')),
      commissions_distributed INTEGER NOT NULL DEFAULT 0,
      delivered_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      unit_mrp REAL NOT NULL,
      unit_rp REAL NOT NULL,
      line_mrp REAL NOT NULL,
      line_rp REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payout_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payout_month TEXT NOT NULL,
      purchase_check_month TEXT NOT NULL,
      total_gross_inr REAL NOT NULL,
      total_tds_inr REAL NOT NULL,
      total_admin_inr REAL NOT NULL,
      total_net_inr REAL NOT NULL,
      total_held_inr REAL NOT NULL,
      eligible_count INTEGER NOT NULL,
      held_count INTEGER NOT NULL,
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS commissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      recipient_user_id INTEGER NOT NULL REFERENCES users(id),
      source_user_id INTEGER NOT NULL REFERENCES users(id),
      commission_type TEXT NOT NULL CHECK(commission_type IN (
        'MLM_LEVEL_1','MLM_LEVEL_2','MLM_LEVEL_3','MLM_LEVEL_4',
        'MLM_LEVEL_5','MLM_LEVEL_6','MLM_LEVEL_7','MLM_LEVEL_8',
        'MLM_LEVEL_9','MLM_LEVEL_10',
        'PICKUP_OWNER','PICKUP_REFERRER'
      )),
      level INTEGER,
      order_rp REAL NOT NULL,
      order_rp_inr REAL NOT NULL,
      percentage REAL NOT NULL,
      amount_inr REAL NOT NULL,
      payout_batch_id INTEGER REFERENCES payout_batches(id),
      status TEXT NOT NULL DEFAULT 'UNPAID' CHECK(status IN ('UNPAID', 'ON_HOLD', 'PAID')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payout_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL REFERENCES payout_batches(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      gross_inr REAL NOT NULL,
      tds_rate REAL NOT NULL,
      tds_inr REAL NOT NULL,
      admin_rate REAL NOT NULL,
      admin_inr REAL NOT NULL,
      net_inr REAL NOT NULL,
      last_month_purchase_inr REAL NOT NULL,
      pan_valid INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('PAID', 'ON_HOLD')),
      hold_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_users_sponsor ON users(sponsor_id);
    CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_pickup ON orders(pickup_point_id);
    CREATE INDEX IF NOT EXISTS idx_commissions_recipient ON commissions(recipient_user_id);
    CREATE INDEX IF NOT EXISTS idx_commissions_status ON commissions(status);

    CREATE TABLE IF NOT EXISTS delivery_boys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      vehicle_number TEXT,
      pickup_point_id INTEGER REFERENCES pickup_points(id),
      current_lat REAL,
      current_lng REAL,
      last_seen_at TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS delivery_location_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      delivery_boy_id INTEGER NOT NULL REFERENCES delivery_boys(id),
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_delivery_logs_order ON delivery_location_logs(order_id);

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      code TEXT NOT NULL,
      purpose TEXT NOT NULL CHECK(purpose IN ('LOGIN', 'REGISTER')),
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_otp_email_purpose ON otp_codes(email, purpose);
  `);

  // Safely add live-tracking columns to existing tables if missing
  const safeAddColumn = (table, colDef) => {
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef};`);
    } catch {
      // Column already exists
    }
  };

  safeAddColumn('users', 'is_active INTEGER NOT NULL DEFAULT 1');
  safeAddColumn('users', 'google_id TEXT');
  safeAddColumn('users', 'address TEXT');
  safeAddColumn('users', 'dob TEXT');
  safeAddColumn('users', 'aadhaar_number TEXT');
  safeAddColumn('pickup_points', 'lat REAL');
  safeAddColumn('pickup_points', 'lng REAL');
  safeAddColumn('orders', 'delivery_boy_id INTEGER REFERENCES delivery_boys(id)');
  safeAddColumn('orders', "delivery_stage TEXT NOT NULL DEFAULT 'PENDING'");
  safeAddColumn('orders', 'customer_lat REAL');
  safeAddColumn('orders', 'customer_lng REAL');
  safeAddColumn('orders', 'delivery_lat REAL');
  safeAddColumn('orders', 'delivery_lng REAL');
  safeAddColumn('orders', 'eta_minutes INTEGER');
  safeAddColumn('orders', 'last_location_at TEXT');
  safeAddColumn('products', 'subcategory TEXT');

  // Upgrade existing tables if created with older 7-level / single-admin CHECK constraints
  const usersSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql || '';
  if (usersSql && !usersSql.includes('SUPER_ADMIN')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec(`
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        member_code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        phone TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('MEMBER', 'PICKUP_OWNER', 'ADMIN', 'SUPER_ADMIN')),
        sponsor_id INTEGER REFERENCES users(id),
        is_active INTEGER NOT NULL DEFAULT 1,
        google_id TEXT,
        address TEXT,
        dob TEXT,
        aadhaar_number TEXT,
        bank_account_holder TEXT,
        bank_name TEXT,
        bank_account_number TEXT,
        bank_ifsc TEXT,
        pan_number TEXT,
        pan_card_file TEXT,
        pan_verified INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO users_new (
        id, member_code, name, email, phone, password_hash, role, sponsor_id,
        bank_account_holder, bank_name, bank_account_number, bank_ifsc,
        pan_number, pan_card_file, pan_verified, created_at
      )
      SELECT
        id, member_code, name, email, phone, password_hash, role, sponsor_id,
        bank_account_holder, bank_name, bank_account_number, bank_ifsc,
        pan_number, pan_card_file, pan_verified, created_at
      FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
      CREATE INDEX IF NOT EXISTS idx_users_sponsor ON users(sponsor_id);
    `);
    db.exec('PRAGMA foreign_keys = ON;');
  }

  const commSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='commissions'").get()?.sql || '';
  if (commSql && !commSql.includes('MLM_LEVEL_10')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec(`
      CREATE TABLE commissions_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES orders(id),
        recipient_user_id INTEGER NOT NULL REFERENCES users(id),
        source_user_id INTEGER NOT NULL REFERENCES users(id),
        commission_type TEXT NOT NULL CHECK(commission_type IN (
          'MLM_LEVEL_1','MLM_LEVEL_2','MLM_LEVEL_3','MLM_LEVEL_4',
          'MLM_LEVEL_5','MLM_LEVEL_6','MLM_LEVEL_7','MLM_LEVEL_8',
          'MLM_LEVEL_9','MLM_LEVEL_10',
          'PICKUP_OWNER','PICKUP_REFERRER'
        )),
        level INTEGER,
        order_rp REAL NOT NULL,
        order_rp_inr REAL NOT NULL,
        percentage REAL NOT NULL,
        amount_inr REAL NOT NULL,
        payout_batch_id INTEGER REFERENCES payout_batches(id),
        status TEXT NOT NULL DEFAULT 'UNPAID' CHECK(status IN ('UNPAID', 'ON_HOLD', 'PAID')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO commissions_new SELECT * FROM commissions;
      DROP TABLE commissions;
      ALTER TABLE commissions_new RENAME TO commissions;
      CREATE INDEX IF NOT EXISTS idx_commissions_recipient ON commissions(recipient_user_id);
      CREATE INDEX IF NOT EXISTS idx_commissions_status ON commissions(status);
    `);
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

module.exports = { getDb, initSchema, resetDbForTests };
