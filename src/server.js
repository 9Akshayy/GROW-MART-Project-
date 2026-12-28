const path = require('path');
const express = require('express');
const cors = require('cors');
const config = require('./config');
const { getDb } = require('./db/database');
const { seedDatabase } = require('./db/seed');
const { uploadsDir } = require('./middleware/upload');

const authRoutes = require('./routes/auth');
const productRoutes = require('./routes/products');
const pickupPointRoutes = require('./routes/pickupPoints');
const orderRoutes = require('./routes/orders');
const memberRoutes = require('./routes/member');
const pickupOwnerRoutes = require('./routes/pickupOwner');
const adminRoutes = require('./routes/admin');
const deliveryRoutes = require('./routes/delivery');

function createApp() {
  const app = express();

  app.use(cors());
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Serve uploaded PAN documents & frontend static assets
  app.use('/uploads', express.static(uploadsDir));
  app.use(express.static(path.join(__dirname, '../public')));

  // Dedicated Backend & Pickup Portals (separate from regular App User interface)
  app.get('/pickup', (req, res) => {
    res.sendFile(path.join(__dirname, '../public/pickup.html'));
  });
  app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, '../public/admin.html'));
  });
  app.get('/superadmin', (req, res) => {
    res.sendFile(path.join(__dirname, '../public/superadmin.html'));
  });

  // Health & config info
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      app: 'GroMart',
      rp_to_inr: config.RP_TO_INR_RATE,
      min_monthly_purchase_inr: config.MIN_MONTHLY_PURCHASE_INR,
    });
  });

  // API routes
  app.use('/api/auth', authRoutes);
  app.use('/api/products', productRoutes);
  app.use('/api/pickup-points', pickupPointRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/member', memberRoutes);
  app.use('/api/pickup-owner', pickupOwnerRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/delivery', deliveryRoutes);

  // SPA fallback for non-API routes
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'API endpoint not found.' });
    }
    res.sendFile(path.join(__dirname, '../public/index.html'));
  });

  // Error handler
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message || 'Internal Server Error' });
  });

  return app;
}

if (require.main === module) {
  const db = getDb();
  seedDatabase(db);
  const app = createApp();
  app.listen(config.PORT, '0.0.0.0', () => {
    console.log(`GroMart server running at http://localhost:${config.PORT}`);
  });
}

module.exports = { createApp };
