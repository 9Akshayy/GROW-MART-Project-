import { apiFetch, getToken, showToast, formatInr, escapeHtml, resolveApiUrl } from './api.js';

let activeAdminTab = 'overview';

export async function renderAdminPanel(container, currentUser, onRequireAuth, mode = 'ADMIN', onAutoLogin = null) {
  const isSuperAdminMode = mode === 'SUPER_ADMIN';
  const hasAccess = isSuperAdminMode
    ? (currentUser && currentUser.role === 'SUPER_ADMIN')
    : (currentUser && (currentUser.role === 'ADMIN' || currentUser.role === 'SUPER_ADMIN'));

  if (!hasAccess) {
    container.innerHTML = `
      <div class="card" style="text-align:center; padding:2.5rem;">
        <h3>${isSuperAdminMode ? '👑 Super Admin Panel' : '🛠️ Admin Panel (Under Super Admin)'}</h3>
        <p class="muted" style="margin:0.5rem 0 1rem;">
          ${isSuperAdminMode
            ? 'Auto-login or sign in as <strong>Super Admin</strong> to manage Admins, Payouts, Products, and Pickup Points.'
            : 'Auto-login or sign in as <strong>Admin</strong> to manage Products, Pickup Points, and Orders.'}
        </p>
        <div style="display:flex; gap:0.5rem; justify-content:center; flex-wrap:wrap;">
          ${onAutoLogin ? `<button class="btn btn-primary" id="adminAutoLoginBtn">⚡ Auto Login as ${isSuperAdminMode ? 'Super Admin' : 'Admin'}</button>` : ''}
          <button class="btn" id="adminLoginTrigger">Sign In Manually</button>
        </div>
      </div>
    `;
    if (onAutoLogin) {
      document.getElementById('adminAutoLoginBtn').addEventListener('click', onAutoLogin);
    }
    document.getElementById('adminLoginTrigger').addEventListener('click', onRequireAuth);
    return;
  }

  if (!isSuperAdminMode && (activeAdminTab === 'admins' || activeAdminTab === 'payouts')) {
    activeAdminTab = 'overview';
  }

  container.innerHTML = `
    <div class="card-header">
      <div>
        <h2>${isSuperAdminMode ? '👑 Super Admin Control Panel' : '🛠️ Admin Panel (Managed Under Super Admin)'}</h2>
        <div class="muted">
          ${isSuperAdminMode
            ? 'Full authority: Manage Operational Admins, Monthly Payouts (10th), Grocery Catalog (MRP & RP), and Pickup Points'
            : 'Manage Grocery Catalog (MRP & RP), Pickup Points, and Customer Orders'}
        </div>
      </div>
      <span class="badge ${currentUser.role === 'SUPER_ADMIN' ? 'badge-amber' : 'badge-blue'}">${escapeHtml(currentUser.role)}</span>
    </div>

    <div class="sub-tabs" id="adminSubTabs">
      <button class="nav-tab ${activeAdminTab === 'overview' ? 'active' : ''}" data-atab="overview">📊 Overview & Orders</button>
      <button class="nav-tab ${activeAdminTab === 'products' ? 'active' : ''}" data-atab="products">🥦 Product Catalog (MRP/RP)</button>
      <button class="nav-tab ${activeAdminTab === 'pickups' ? 'active' : ''}" data-atab="pickups">🏪 Pickup Points</button>
      ${isSuperAdminMode ? `
        <button class="nav-tab ${activeAdminTab === 'admins' ? 'active' : ''}" data-atab="admins">👥 Manage Admins</button>
        <button class="nav-tab ${activeAdminTab === 'payouts' ? 'active' : ''}" data-atab="payouts">💸 Payout Generator (10th)</button>
      ` : ''}
    </div>

    <div id="adminSubContent">Loading...</div>
  `;

  container.querySelectorAll('#adminSubTabs .nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeAdminTab = btn.dataset.atab;
      renderAdminPanel(container, currentUser, onRequireAuth, mode);
    });
  });

  const subEl = document.getElementById('adminSubContent');
  if (activeAdminTab === 'overview') await loadOverviewTab(subEl);
  else if (activeAdminTab === 'products') await loadProductsTab(subEl);
  else if (activeAdminTab === 'pickups') await loadPickupsTab(subEl);
  else if (activeAdminTab === 'admins' && isSuperAdminMode) await loadAdminsTab(subEl);
  else if (activeAdminTab === 'payouts' && isSuperAdminMode) await loadPayoutsTab(subEl);
}

async function loadOverviewTab(el) {
  try {
    const [ov, ordRes] = await Promise.all([
      apiFetch('/api/admin/overview'),
      apiFetch('/api/orders'),
    ]);
    const s = ov.stats;

    el.innerHTML = `
      <div class="grid-stats">
        <div class="stat-card"><div class="stat-label">Total Sales (MRP)</div><div class="stat-value">${formatInr(s.total_sales_inr)}</div></div>
        <div class="stat-card"><div class="stat-label">Total Order RP</div><div class="stat-value">${s.total_rp} RP</div><div class="stat-sub">Value: ${formatInr(s.total_rp_inr)}</div></div>
        <div class="stat-card"><div class="stat-label">Members</div><div class="stat-value">${s.total_members}</div></div>
        <div class="stat-card"><div class="stat-label">Approved Pickup Points</div><div class="stat-value">${s.approved_pickup_points}</div></div>
        <div class="stat-card"><div class="stat-label">Pending Payout Pool</div><div class="stat-value" style="color:var(--primary-dark);">${formatInr(s.pending_payouts_inr)}</div></div>
      </div>

      <div class="card">
        <h3 style="margin-bottom:0.75rem;">All Customer Orders</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Order #</th><th>Customer</th><th>Pickup Point</th><th>MRP</th><th>RP</th><th>Status</th><th>Admin Dispatch</th></tr>
            </thead>
            <tbody>
              ${ordRes.orders.length === 0 ? '<tr><td colspan="7" class="muted">No orders yet.</td></tr>' : ordRes.orders.map((o) => `
                <tr>
                  <td><strong>${escapeHtml(o.order_number)}</strong></td>
                  <td>${escapeHtml(o.buyer_name)} (${escapeHtml(o.buyer_code)})</td>
                  <td>${escapeHtml(o.pickup_point_name)}</td>
                  <td>${formatInr(o.total_mrp)}</td>
                  <td>${o.total_rp} RP</td>
                  <td><span class="badge ${o.status === 'DELIVERED_TO_CUSTOMER' ? 'badge-green' : o.status === 'RECEIVED_FROM_ADMIN' ? 'badge-blue' : 'badge-amber'}">${escapeHtml(o.status)}</span></td>
                  <td>
                    ${o.status === 'PLACED' ? `<button class="btn btn-sm admin-ord-btn" data-id="${o.id}" data-status="RECEIVED_FROM_ADMIN">Mark Received</button>` : ''}
                    ${o.status !== 'DELIVERED_TO_CUSTOMER' && o.status !== 'CANCELLED' ? `<button class="btn btn-sm btn-primary admin-ord-btn" data-id="${o.id}" data-status="DELIVERED_TO_CUSTOMER">Mark Delivered</button>` : '<span class="muted">Done</span>'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    el.querySelectorAll('.admin-ord-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/orders/${btn.dataset.id}/status`, {
            method: 'PUT',
            body: JSON.stringify({ status: btn.dataset.status }),
          });
          showToast(`Order marked as ${btn.dataset.status}`);
          loadOverviewTab(el);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    el.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
  }
}

const DEFAULT_CATEGORY_SUBCATEGORIES = {
  'Grains & Rice': ['Basmati Rice', 'Sona Masoori', 'Brown Rice', 'Kolam Rice', 'Poha & Flattened Rice'],
  'Cooking Oils': ['Mustard Oil', 'Sunflower Oil', 'Groundnut Oil', 'Olive Oil', 'Coconut Oil'],
  'Pulses & Lentils': ['Toor Dal', 'Moong Dal', 'Chana Dal', 'Masoor Dal', 'Urad Dal', 'Rajma & Chole'],
  'Flours': ['Wheat Atta', 'Multigrain Atta', 'Besan', 'Maida', 'Sooji & Rava', 'Rice Flour'],
  'Dairy & Ghee': ['Cow Ghee', 'Buffalo Ghee', 'Milk', 'Curd & Paneer', 'Butter & Cheese'],
  'Beverages': ['Green Tea', 'Black Tea', 'Coffee', 'Health Drinks', 'Juices'],
  'Dry Fruits': ['Almonds', 'Cashews', 'Raisins', 'Walnuts', 'Pistachios', 'Dates'],
  'Spices': ['Turmeric & Haldi', 'Red Chilli Powder', 'Coriander Powder', 'Garam Masala', 'Whole Spices', 'Salt & Sugar'],
  'Breakfast & Spreads': ['Honey', 'Oats & Cornflakes', 'Peanut Butter', 'Jam', 'Muesli'],
  'Snacks & Biscuits': ['Namkeen', 'Biscuits & Cookies', 'Chips & Wafers', 'Instant Noodles'],
  'Personal Care': ['Soap & Body Wash', 'Shampoo & Hair Oil', 'Toothpaste', 'Skincare'],
  'Home Care': ['Dishwash', 'Detergent', 'Floor Cleaner', 'Toilet Cleaner', 'Fresheners'],
  'Fresh Fruits & Vegetables': ['Seasonal Fruits', 'Leafy Vegetables', 'Daily Vegetables'],
};

const CUSTOM_OPTION_VALUE = '__CUSTOM__';

function buildCategoryMap(products) {
  const map = {};
  for (const [cat, subs] of Object.entries(DEFAULT_CATEGORY_SUBCATEGORIES)) {
    map[cat] = [...subs];
  }
  for (const p of products || []) {
    const cat = String(p.category || '').trim();
    const sub = String(p.subcategory || '').trim();
    if (!cat) continue;
    if (!map[cat]) map[cat] = [];
    if (sub && !map[cat].includes(sub)) {
      map[cat].push(sub);
    }
  }
  return map;
}

async function loadProductsTab(el) {
  try {
    const { products } = await apiFetch('/api/products?includeInactive=1');
    const categoryMap = buildCategoryMap(products);
    const categoryNames = Object.keys(categoryMap);

    el.innerHTML = `
      <div class="card">
        <h3 style="margin-bottom:0.75rem;" id="prodFormHeading">Add New Grocery Product (Manual MRP & RP)</h3>
        <form id="adminProductForm">
          <input type="hidden" name="id" value="" />
          <div class="form-grid">
            <div class="form-group"><label>Product Name *</label><input class="form-control" name="name" required /></div>
            <div class="form-group">
              <label>Category *</label>
              <select class="form-control" name="category_select" id="prodCategorySelect" required>
                <option value="">-- Select Category --</option>
                ${categoryNames.map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join('')}
                <option value="${CUSTOM_OPTION_VALUE}">+ Add New Category</option>
              </select>
              <input class="form-control hidden" name="category_custom" id="prodCategoryCustom" placeholder="Enter new category name" style="margin-top:0.4rem;" />
            </div>
            <div class="form-group">
              <label>Subcategory *</label>
              <select class="form-control" name="subcategory_select" id="prodSubcategorySelect" required>
                <option value="">-- Select Category First --</option>
              </select>
              <input class="form-control hidden" name="subcategory_custom" id="prodSubcategoryCustom" placeholder="Enter new subcategory name" style="margin-top:0.4rem;" />
            </div>
            <div class="form-group"><label>Unit / Weight *</label><input class="form-control" name="unit" required placeholder="e.g. 5 kg" /></div>
            <div class="form-group"><label>Manual MRP (₹) *</label><input class="form-control" type="number" step="0.01" min="0" name="mrp" required /></div>
            <div class="form-group"><label>Manual RP (1 RP = ₹0.10) *</label><input class="form-control" type="number" step="0.01" min="0" name="rp" required /></div>
            <div class="form-group"><label>Stock *</label><input class="form-control" type="number" min="0" name="stock" value="100" required /></div>
            <div class="form-group"><label>Upload Product Image (JPG/PNG/WEBP/SVG)</label><input class="form-control" type="file" name="image" accept=".jpg,.jpeg,.png,.webp,.svg,.gif" /></div>
            <div class="form-group"><label>Or Image URL</label><input class="form-control" name="image_url" placeholder="https://... or /images/products/..." /></div>
          </div>
          <div class="form-group"><label>Description</label><input class="form-control" name="description" /></div>
          <div style="display:flex; gap:0.5rem;">
            <button class="btn btn-primary" type="submit" id="prodSubmitBtn">Add Product</button>
            <button class="btn hidden" type="button" id="prodCancelEditBtn">Cancel Edit</button>
          </div>
        </form>
      </div>

      <div class="card">
        <h3 style="margin-bottom:0.75rem;">Grocery Catalog (${products.length})</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Image</th><th>Name</th><th>Category</th><th>Subcategory</th><th>Unit</th><th>MRP</th><th>RP (INR Val)</th><th>Stock</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${products.map((p) => `
                <tr>
                  <td>${p.image_url ? `<img class="admin-thumb" src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" />` : '<span class="muted">—</span>'}</td>
                  <td><strong>${escapeHtml(p.name)}</strong></td>
                  <td>${escapeHtml(p.category)}</td>
                  <td>${p.subcategory ? escapeHtml(p.subcategory) : '<span class="muted">—</span>'}</td>
                  <td>${escapeHtml(p.unit)}</td>
                  <td>${formatInr(p.mrp)}</td>
                  <td>${p.rp} RP (${formatInr(p.rp_inr_value)})</td>
                  <td>${p.stock}</td>
                  <td><span class="badge ${p.is_active ? 'badge-green' : 'badge-red'}">${p.is_active ? 'ACTIVE' : 'INACTIVE'}</span></td>
                  <td>
                    <button class="btn btn-sm edit-prod-btn" data-prod='${escapeHtml(JSON.stringify(p))}'>Edit</button>
                    <button class="btn btn-sm toggle-prod-btn" data-id="${p.id}" data-active="${p.is_active ? 0 : 1}">${p.is_active ? 'Disable' : 'Enable'}</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const form = document.getElementById('adminProductForm');
    const cancelBtn = document.getElementById('prodCancelEditBtn');
    const catSelect = document.getElementById('prodCategorySelect');
    const catCustom = document.getElementById('prodCategoryCustom');
    const subSelect = document.getElementById('prodSubcategorySelect');
    const subCustom = document.getElementById('prodSubcategoryCustom');

    const syncSubcategoryOptions = (catVal, preferredSub = '') => {
      if (!catVal) {
        subSelect.innerHTML = `<option value="">-- Select Category First --</option>`;
        subCustom.classList.add('hidden');
        subCustom.required = false;
        return;
      }
      if (catVal === CUSTOM_OPTION_VALUE) {
        subSelect.innerHTML = `<option value="${CUSTOM_OPTION_VALUE}">+ Add New Subcategory</option>`;
        subSelect.value = CUSTOM_OPTION_VALUE;
        subCustom.classList.remove('hidden');
        subCustom.required = true;
        subCustom.value = preferredSub || '';
        return;
      }
      const subs = categoryMap[catVal] || [];
      subSelect.innerHTML = `
        <option value="">-- Select Subcategory --</option>
        ${subs.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}
        <option value="${CUSTOM_OPTION_VALUE}">+ Add New Subcategory</option>
      `;
      if (preferredSub && subs.includes(preferredSub)) {
        subSelect.value = preferredSub;
        subCustom.classList.add('hidden');
        subCustom.required = false;
        subCustom.value = '';
      } else if (preferredSub) {
        subSelect.value = CUSTOM_OPTION_VALUE;
        subCustom.classList.remove('hidden');
        subCustom.required = true;
        subCustom.value = preferredSub;
      } else {
        subSelect.value = '';
        subCustom.classList.add('hidden');
        subCustom.required = false;
        subCustom.value = '';
      }
    };

    catSelect.addEventListener('change', () => {
      const val = catSelect.value;
      if (val === CUSTOM_OPTION_VALUE) {
        catCustom.classList.remove('hidden');
        catCustom.required = true;
      } else {
        catCustom.classList.add('hidden');
        catCustom.required = false;
        catCustom.value = '';
      }
      syncSubcategoryOptions(val, '');
    });

    subSelect.addEventListener('change', () => {
      if (subSelect.value === CUSTOM_OPTION_VALUE) {
        subCustom.classList.remove('hidden');
        subCustom.required = true;
      } else {
        subCustom.classList.add('hidden');
        subCustom.required = false;
        subCustom.value = '';
      }
    });

    el.querySelectorAll('.edit-prod-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = JSON.parse(btn.dataset.prod);
        form.id.value = p.id;
        form.name.value = p.name;
        if (categoryMap[p.category]) {
          catSelect.value = p.category;
          catCustom.classList.add('hidden');
          catCustom.required = false;
          catCustom.value = '';
          syncSubcategoryOptions(p.category, p.subcategory || '');
        } else {
          catSelect.value = CUSTOM_OPTION_VALUE;
          catCustom.classList.remove('hidden');
          catCustom.required = true;
          catCustom.value = p.category || '';
          syncSubcategoryOptions(CUSTOM_OPTION_VALUE, p.subcategory || '');
        }
        form.unit.value = p.unit;
        form.mrp.value = p.mrp;
        form.rp.value = p.rp;
        form.stock.value = p.stock;
        form.image_url.value = p.image_url || '';
        form.description.value = p.description || '';
        document.getElementById('prodFormHeading').textContent = `Edit Product: ${p.name}`;
        document.getElementById('prodSubmitBtn').textContent = 'Save Changes';
        cancelBtn.classList.remove('hidden');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    cancelBtn.addEventListener('click', () => loadProductsTab(el));

    el.querySelectorAll('.toggle-prod-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/products/${btn.dataset.id}`, {
            method: 'PUT',
            body: JSON.stringify({ is_active: Number(btn.dataset.active) }),
          });
          showToast('Product status updated');
          loadProductsTab(el);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const finalCategory = catSelect.value === CUSTOM_OPTION_VALUE ? catCustom.value.trim() : catSelect.value.trim();
      const finalSubcategory = subSelect.value === CUSTOM_OPTION_VALUE ? subCustom.value.trim() : subSelect.value.trim();
      if (!finalCategory) {
        showToast('Please select or enter a Category.', 'error');
        return;
      }
      if (!finalSubcategory) {
        showToast('Please select or enter a Subcategory.', 'error');
        return;
      }

      const fd = new FormData(form);
      const id = fd.get('id');
      fd.delete('id');
      fd.delete('category_select');
      fd.delete('category_custom');
      fd.delete('subcategory_select');
      fd.delete('subcategory_custom');
      fd.set('category', finalCategory);
      fd.set('subcategory', finalSubcategory);
      if (!fd.get('image') || !fd.get('image').size) {
        fd.delete('image');
      }
      try {
        if (id) {
          await apiFetch(`/api/products/${id}`, { method: 'PUT', body: fd });
          showToast('Product updated!');
        } else {
          await apiFetch('/api/products', { method: 'POST', body: fd });
          showToast('Product added!');
        }
        loadProductsTab(el);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  } catch (err) {
    el.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadPickupsTab(el) {
  try {
    const { pickupPoints } = await apiFetch('/api/pickup-points?all=1');
    el.innerHTML = `
      <div class="card">
        <h3 style="margin-bottom:0.75rem;">Add Pickup Point &amp; Create Unique Owner Login ID</h3>
        <form id="adminPickupForm">
          <div class="form-grid">
            <div class="form-group"><label>Pickup Point Name *</label><input class="form-control" name="name" required placeholder="GroMart Hub - Jayanagar" /></div>
            <div class="form-group"><label>Address *</label><input class="form-control" name="address" required /></div>
            <div class="form-group"><label>City *</label><input class="form-control" name="city" required /></div>
            <div class="form-group"><label>Pincode *</label><input class="form-control" name="pincode" required /></div>
            <div class="form-group"><label>Phone</label><input class="form-control" name="phone" /></div>
            <div class="form-group"><label>Referred By Member Code (3% Bonus)</label><input class="form-control" name="referred_by_code" placeholder="e.g. GM100002" /></div>
          </div>
          <h4 style="margin:0.75rem 0 0.5rem; font-size:0.9rem; color:var(--primary-dark);">Unique Pickup Point Owner Credentials</h4>
          <div class="form-grid">
            <div class="form-group"><label>Owner Name *</label><input class="form-control" name="owner_name" required placeholder="e.g. Rajesh Kumar" /></div>
            <div class="form-group"><label>Owner Login Email *</label><input class="form-control" type="email" name="owner_email" required placeholder="pickup4@gromart.in" /></div>
            <div class="form-group"><label>Owner Password *</label><input class="form-control" type="password" name="owner_password" required minlength="6" placeholder="Min 6 characters" /></div>
          </div>
          <button class="btn btn-primary" type="submit">Add Pickup Point &amp; Create Login ID</button>
        </form>
      </div>

      <div class="card">
        <h3 style="margin-bottom:0.75rem;">Pickup Point Owners &amp; Activity Tracking (${pickupPoints.length})</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Pickup Point</th><th>Unique Owner Login ID</th><th>Referred By (3%)</th><th>Activity</th><th>20% Commission</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${pickupPoints.map((pp) => `
                <tr>
                  <td><strong>${escapeHtml(pp.name)}</strong><div class="muted">${escapeHtml(pp.address)}, ${escapeHtml(pp.city)} - ${escapeHtml(pp.pincode)}</div></td>
                  <td>
                    ${pp.owner_code
                      ? `<strong>${escapeHtml(pp.owner_code)}</strong><div class="muted">${escapeHtml(pp.owner_name)}</div><div class="muted" style="font-size:0.74rem;">${escapeHtml(pp.owner_email || '')}</div>`
                      : '<span class="muted">Unassigned</span>'}
                  </td>
                  <td>${pp.referrer_code ? `${escapeHtml(pp.referrer_name)} (${escapeHtml(pp.referrer_code)})` : '<span class="muted">None</span>'}</td>
                  <td><strong>${pp.delivered_orders || 0}</strong> / ${pp.total_orders || 0} delivered</td>
                  <td><strong>${formatInr(pp.total_commission_inr || 0)}</strong></td>
                  <td><span class="badge ${pp.status === 'APPROVED' ? 'badge-green' : pp.status === 'BLOCKED' ? 'badge-red' : 'badge-amber'}">${escapeHtml(pp.status)}</span></td>
                  <td style="display:flex; gap:0.35rem;">
                    ${pp.status !== 'APPROVED' ? `<button class="btn btn-sm btn-primary pp-act-btn" data-id="${pp.id}" data-status="APPROVED">Approve</button>` : ''}
                    ${pp.status !== 'BLOCKED' ? `<button class="btn btn-sm btn-danger pp-act-btn" data-id="${pp.id}" data-status="BLOCKED">Block</button>` : ''}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('adminPickupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await apiFetch('/api/pickup-points', {
          method: 'POST',
          body: JSON.stringify({
            name: fd.get('name'),
            address: fd.get('address'),
            city: fd.get('city'),
            pincode: fd.get('pincode'),
            phone: fd.get('phone'),
            referred_by_code: fd.get('referred_by_code'),
            new_owner: {
              name: fd.get('owner_name'),
              email: fd.get('owner_email'),
              password: fd.get('owner_password'),
              phone: fd.get('phone'),
            },
            status: 'APPROVED',
          }),
        });
        showToast(`Pickup Point added! Unique Login ID: ${res.pickupPoint.owner_code || 'Assigned'}`);
        loadPickupsTab(el);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    el.querySelectorAll('.pp-act-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/pickup-points/${btn.dataset.id}`, {
            method: 'PUT',
            body: JSON.stringify({ status: btn.dataset.status }),
          });
          showToast(`Pickup point ${btn.dataset.status}`);
          loadPickupsTab(el);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    el.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadAdminsTab(el) {
  try {
    const { admins } = await apiFetch('/api/admin/admins');
    el.innerHTML = `
      <div class="card">
        <h3 style="margin-bottom:0.75rem;">Create Operational Admin (Under Super Admin)</h3>
        <form id="createAdminForm">
          <div class="form-grid">
            <div class="form-group"><label>Admin Name *</label><input class="form-control" name="name" required placeholder="e.g. Regional Admin" /></div>
            <div class="form-group"><label>Email *</label><input class="form-control" type="email" name="email" required placeholder="admin2@gromart.in" /></div>
            <div class="form-group"><label>Phone *</label><input class="form-control" name="phone" required placeholder="9876543210" /></div>
            <div class="form-group"><label>Password *</label><input class="form-control" type="password" name="password" required minlength="6" placeholder="Min 6 characters" /></div>
          </div>
          <button class="btn btn-primary" type="submit">+ Create Admin</button>
        </form>
      </div>

      <div class="card">
        <h3 style="margin-bottom:0.75rem;">Admin Accounts (${admins.length})</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Code</th><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              ${admins.map((a) => `
                <tr>
                  <td><strong>${escapeHtml(a.member_code)}</strong></td>
                  <td>${escapeHtml(a.name)}<div class="muted">${escapeHtml(a.phone)}</div></td>
                  <td>${escapeHtml(a.email)}</td>
                  <td><span class="badge ${a.role === 'SUPER_ADMIN' ? 'badge-amber' : 'badge-blue'}">${escapeHtml(a.role)}</span></td>
                  <td><span class="badge ${a.is_active ? 'badge-green' : 'badge-red'}">${a.is_active ? 'ACTIVE' : 'DISABLED'}</span></td>
                  <td>
                    ${a.role === 'SUPER_ADMIN'
                      ? '<span class="muted">Root Super Admin</span>'
                      : `<button class="btn btn-sm ${a.is_active ? 'btn-danger' : 'btn-primary'} toggle-admin-btn" data-id="${a.id}" data-active="${a.is_active ? 0 : 1}">${a.is_active ? 'Disable' : 'Enable'}</button>`
                    }
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('createAdminForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await apiFetch('/api/admin/admins', {
          method: 'POST',
          body: JSON.stringify({
            name: fd.get('name'),
            email: fd.get('email'),
            phone: fd.get('phone'),
            password: fd.get('password'),
          }),
        });
        showToast('Operational Admin created under Super Admin!');
        loadAdminsTab(el);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    el.querySelectorAll('.toggle-admin-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/admin/admins/${btn.dataset.id}/status`, {
            method: 'PUT',
            body: JSON.stringify({ is_active: Number(btn.dataset.active) }),
          });
          showToast('Admin status updated!');
          loadAdminsTab(el);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    el.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadPayoutsTab(el, selectedMonth = null) {
  const now = new Date();
  const defaultMonth = selectedMonth || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  try {
    const [preview, batchesRes] = await Promise.all([
      apiFetch(`/api/admin/payouts/preview?month=${encodeURIComponent(defaultMonth)}`),
      apiFetch('/api/admin/payouts/batches'),
    ]);
    const s = preview.summary;

    el.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h3>💸 Monthly Payout Generator (10th of Every Month)</h3>
            <div class="muted">Applies 5% TDS (20% if PAN missing/invalid) + 5% Admin Charges &bull; Checks ₹2,500 grocery purchase in previous month (${escapeHtml(preview.purchase_check_month)})</div>
          </div>
          <div style="display:flex; align-items:center; gap:0.5rem;">
            <input type="month" class="form-control" id="payoutMonthInput" value="${escapeHtml(preview.payout_month)}" style="width:auto;" />
            <button class="btn btn-primary" id="runPayoutBtn" ${preview.items.length === 0 ? 'disabled' : ''}>
              ⚡ Generate Payout & Lock Batch
            </button>
          </div>
        </div>

        <div class="grid-stats">
          <div class="stat-card"><div class="stat-label">Eligible Gross</div><div class="stat-value">${formatInr(s.total_gross_inr)}</div><div class="stat-sub">${s.eligible_count} Eligible</div></div>
          <div class="stat-card"><div class="stat-label">Total TDS</div><div class="stat-value">${formatInr(s.total_tds_inr)}</div></div>
          <div class="stat-card"><div class="stat-label">Total Admin (5%)</div><div class="stat-value">${formatInr(s.total_admin_inr)}</div></div>
          <div class="stat-card"><div class="stat-label">Net Bank Transfer</div><div class="stat-value" style="color:var(--primary-dark);">${formatInr(s.total_net_inr)}</div></div>
          <div class="stat-card"><div class="stat-label">On Hold (&lt;₹2500)</div><div class="stat-value" style="color:var(--danger);">${formatInr(s.total_held_inr)}</div><div class="stat-sub">${s.held_count} Held</div></div>
        </div>

        <h4 style="margin-bottom:0.5rem;">Payout Preview (${preview.items.length} Recipients)</h4>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Member</th><th>PAN Status</th><th>Last Mo Purchase</th><th>Gross</th><th>TDS</th><th>Admin</th><th>Net</th><th>Status</th></tr>
            </thead>
            <tbody>
              ${preview.items.length === 0 ? '<tr><td colspan="8" class="muted">No unpaid or held commissions to process.</td></tr>' : preview.items.map((it) => `
                <tr>
                  <td><strong>${escapeHtml(it.name)}</strong> (${escapeHtml(it.member_code)})<div class="muted">${escapeHtml(it.role)}</div></td>
                  <td><span class="badge ${it.pan_valid ? 'badge-green' : 'badge-red'}">${it.pan_valid ? `Valid (${it.tds_rate}% TDS)` : `Missing/Invalid (${it.tds_rate}% TDS)`}</span></td>
                  <td>${formatInr(it.last_month_purchase_inr)}</td>
                  <td>${formatInr(it.gross_inr)}</td>
                  <td>${formatInr(it.tds_inr)}</td>
                  <td>${formatInr(it.admin_inr)}</td>
                  <td><strong>${formatInr(it.net_inr)}</strong></td>
                  <td><span class="badge ${it.status === 'PAID' ? 'badge-green' : 'badge-red'}">${it.status}</span>${it.hold_reason ? `<div class="muted" style="font-size:0.72rem;">${escapeHtml(it.hold_reason)}</div>` : ''}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <h3 style="margin-bottom:0.75rem;">Generated Payout Batches & Bulk Bank Transfer CSV</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Batch #</th><th>Payout Month</th><th>Eligible / Held</th><th>Gross</th><th>TDS + Admin</th><th>Net Payable</th><th>Bulk Bank File</th></tr>
            </thead>
            <tbody>
              ${batchesRes.batches.length === 0 ? '<tr><td colspan="7" class="muted">No payout batches generated yet.</td></tr>' : batchesRes.batches.map((b) => `
                <tr>
                  <td><strong>#${b.id}</strong><div class="muted">${escapeHtml(b.created_at)}</div></td>
                  <td>${escapeHtml(b.payout_month)}</td>
                  <td>${b.eligible_count} Paid / ${b.held_count} Hold</td>
                  <td>${formatInr(b.total_gross_inr)}</td>
                  <td>${formatInr(b.total_tds_inr + b.total_admin_inr)}</td>
                  <td><strong>${formatInr(b.total_net_inr)}</strong></td>
                  <td><button class="btn btn-sm btn-primary download-csv-btn" data-id="${b.id}">📥 Download Bank CSV</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('payoutMonthInput').addEventListener('change', (e) => {
      loadPayoutsTab(el, e.target.value);
    });

    const runBtn = document.getElementById('runPayoutBtn');
    if (runBtn) {
      runBtn.addEventListener('click', async () => {
        try {
          const month = document.getElementById('payoutMonthInput').value;
          const res = await apiFetch('/api/admin/payouts/generate', {
            method: 'POST',
            body: JSON.stringify({ month }),
          });
          showToast(`Payout Batch #${res.batch.id} generated!`);
          loadPayoutsTab(el, month);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    el.querySelectorAll('.download-csv-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await fetch(resolveApiUrl(`/api/admin/payouts/batches/${btn.dataset.id}/csv`), {
            headers: { Authorization: `Bearer ${getToken()}` },
          });
          if (!res.ok) throw new Error('Failed to download CSV');
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `gromart_bulk_bank_transfer_batch_${btn.dataset.id}.csv`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    el.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
  }
}
