import { apiFetch, showToast, formatInr, escapeHtml } from './api.js';

let productsCache = [];
let pickupPointsCache = [];
let selectedCategory = 'ALL';
let selectedSubcategory = 'ALL';
let searchQuery = '';
let lastStoreContainer = null;
let offlineModeNotice = '';
let activeCartUserId = null;

// Remove legacy shared cart key so users never see another member's items
try { localStorage.removeItem('gromart_cart'); } catch { /* ignore */ }

function getCartStorageKey() {
  return activeCartUserId ? `gromart_cart_user_${activeCartUserId}` : 'gromart_cart_guest';
}

export function setActiveCartUser(userId) {
  activeCartUserId = userId || null;
  updateCartBadge();
}

const FALLBACK_PRODUCTS = [
  { id: 1, name: 'Royal Basmati Rice', category: 'Grains & Rice', subcategory: 'Basmati Rice', unit: '5 kg', mrp: 550, rp: 120, rp_inr_value: 12, stock: 100, image_url: '/images/products/rice.jpg' },
  { id: 2, name: 'Cold-Pressed Mustard Oil', category: 'Cooking Oils', subcategory: 'Mustard Oil', unit: '1 L', mrp: 240, rp: 60, rp_inr_value: 6, stock: 120, image_url: '/images/products/oil.jpg' },
  { id: 3, name: 'Organic Toor Dal', category: 'Pulses & Lentils', subcategory: 'Toor Dal', unit: '1 kg', mrp: 195, rp: 45, rp_inr_value: 4.5, stock: 150, image_url: '/images/products/dal.jpg' },
  { id: 4, name: 'Chakki Fresh Whole Wheat Atta', category: 'Flours', subcategory: 'Wheat Atta', unit: '10 kg', mrp: 480, rp: 100, rp_inr_value: 10, stock: 80, image_url: '/images/products/atta.jpg' },
  { id: 5, name: 'Pure A2 Cow Ghee', category: 'Dairy & Ghee', subcategory: 'Cow Ghee', unit: '500 ml', mrp: 650, rp: 150, rp_inr_value: 15, stock: 60, image_url: '/images/products/ghee.jpg' },
  { id: 6, name: 'Darjeeling Green Tea', category: 'Beverages', subcategory: 'Green Tea', unit: '250 g', mrp: 320, rp: 80, rp_inr_value: 8, stock: 90, image_url: '/images/products/tea.jpg' },
  { id: 7, name: 'California Almonds', category: 'Dry Fruits', subcategory: 'Almonds', unit: '500 g', mrp: 490, rp: 110, rp_inr_value: 11, stock: 75, image_url: '/images/products/almonds.jpg' },
  { id: 8, name: 'Salem Turmeric Powder', category: 'Spices', subcategory: 'Turmeric & Haldi', unit: '200 g', mrp: 95, rp: 25, rp_inr_value: 2.5, stock: 200, image_url: '/images/products/turmeric.jpg' },
  { id: 9, name: 'Wild Forest Honey', category: 'Breakfast & Spreads', subcategory: 'Honey', unit: '500 g', mrp: 380, rp: 90, rp_inr_value: 9, stock: 85, image_url: '/images/products/honey.jpg' },
  { id: 10, name: 'Herbal Dishwash Gel', category: 'Home Care', subcategory: 'Dishwash', unit: '750 ml', mrp: 160, rp: 40, rp_inr_value: 4, stock: 140, image_url: '/images/products/dishwash.jpg' },
];

const FALLBACK_PICKUP_POINTS = [
  { id: 1, name: 'GroMart Hub - Indiranagar', address: '100 Feet Road, HAL 2nd Stage', city: 'Bengaluru', pincode: '560038' },
  { id: 2, name: 'GroMart Express - Koramangala', address: '80 Feet Road, 4th Block', city: 'Bengaluru', pincode: '560034' },
];

export function getCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(getCartStorageKey()) || '[]');
    if (!Array.isArray(raw)) return [];
    // Sync actual prices & RP from live productsCache to prevent stale amounts
    return raw.map((item) => {
      const live = productsCache.find((p) => p.id === item.productId);
      return live
        ? { ...item, name: live.name, unit: live.unit, mrp: Number(live.mrp), rp: Number(live.rp), image_url: live.image_url }
        : { ...item, mrp: Number(item.mrp), rp: Number(item.rp) };
    });
  } catch {
    return [];
  }
}

export function saveCart(cart) {
  localStorage.setItem(getCartStorageKey(), JSON.stringify(cart));
  updateCartBadge();
}

export function updateCartBadge() {
  const cart = getCart();
  const count = cart.reduce((sum, item) => sum + item.quantity, 0);
  const totalMrp = cart.reduce((sum, item) => sum + item.mrp * item.quantity, 0);

  const el = document.getElementById('cartCount');
  const label = document.getElementById('cartPillLabel');
  const btn = document.getElementById('openCartBtn');
  if (el) el.textContent = count;
  if (label) {
    label.textContent = count > 0 ? `${formatInr(totalMrp)}` : 'My Cart';
  }
  if (btn) {
    btn.classList.toggle('cart-btn-active', count > 0);
  }
}

export async function renderStorefront(container) {
  lastStoreContainer = container;
  container.innerHTML = `<div class="card">Loading GroMart catalog...</div>`;
  try {
    const [prodRes, ppRes] = await Promise.all([
      apiFetch('/api/products'),
      apiFetch('/api/pickup-points'),
    ]);
    productsCache = prodRes.products || [];
    pickupPointsCache = ppRes.pickupPoints || [];
    offlineModeNotice = '';
    drawStorefront(container);
  } catch (err) {
    productsCache = FALLBACK_PRODUCTS;
    pickupPointsCache = FALLBACK_PICKUP_POINTS;
    offlineModeNotice = err.message || 'Server unreachable';
    drawStorefront(container);
  }
}

function adjustCartItem(prod, delta) {
  const cart = getCart();
  const idx = cart.findIndex((c) => c.productId === prod.id);
  if (idx === -1 && delta > 0) {
    cart.push({
      productId: prod.id,
      name: prod.name,
      unit: prod.unit,
      mrp: prod.mrp,
      rp: prod.rp,
      image_url: prod.image_url,
      quantity: 1,
    });
    showToast(`Added ${prod.name}`);
  } else if (idx !== -1) {
    cart[idx].quantity += delta;
    if (cart[idx].quantity <= 0) {
      cart.splice(idx, 1);
    }
  }
  saveCart(cart);
  if (lastStoreContainer) {
    drawStorefront(lastStoreContainer);
  }
}

function drawStorefront(container) {
  const categories = ['ALL', ...new Set(productsCache.map((p) => p.category))];
  const subcategories =
    selectedCategory === 'ALL'
      ? []
      : [...new Set(productsCache.filter((p) => p.category === selectedCategory && p.subcategory).map((p) => p.subcategory))];
  const cart = getCart();
  const cartQtyMap = new Map(cart.map((c) => [c.productId, c.quantity]));

  const filtered = productsCache.filter((p) => {
    const catOk = selectedCategory === 'ALL' || p.category === selectedCategory;
    const subOk = selectedSubcategory === 'ALL' || p.subcategory === selectedSubcategory;
    const q = searchQuery.trim().toLowerCase();
    const searchOk =
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q) ||
      (p.subcategory && p.subcategory.toLowerCase().includes(q));
    return catOk && subOk && searchOk;
  });

  container.innerHTML = `
    ${offlineModeNotice ? `
      <div class="card" style="background:#fef3c7; border-color:#f59e0b; padding:0.7rem 0.9rem; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:0.5rem;">
        <div style="font-size:0.8rem; color:#92400e;">
          <strong>Offline Catalog Preview</strong> (${escapeHtml(offlineModeNotice)}). Connect phone to same Wi-Fi or set Server URL.
        </div>
        <div style="display:flex; gap:0.4rem;">
          <button class="btn btn-sm" id="configServerUrlBtn">⚙ Server URL</button>
          <button class="btn btn-sm btn-primary" id="retryStoreBtn">↻ Retry</button>
        </div>
      </div>
    ` : ''}
    <div class="hero-banner">
      <div>
        <h2>Fresh Groceries at MRP &bull; Earn Reward Points (RP)</h2>
        <p>10-Level Plan &bull; Clear RP on Every Product &bull; Mandatory Pickup Point Delivery</p>
      </div>
      <div>
        <span class="badge" style="background:#fff; color:var(--primary-dark); font-size:0.84rem; padding:0.45rem 0.85rem;">
          📍 ${pickupPointsCache.length} Approved Pickup Hubs Ready
        </span>
      </div>
    </div>

    <div class="filter-bar">
      <input class="form-control" id="storeSearchInput" type="search" placeholder="Search 'atta', 'rice', 'ghee', 'honey'..." value="${escapeHtml(searchQuery)}" style="max-width:380px;" />
      <div class="muted" style="font-size:0.82rem;">Showing <strong>${filtered.length}</strong> grocery essentials</div>
    </div>

    <div class="category-strip">
      ${categories.map((c) => `
        <button class="cat-pill ${c === selectedCategory ? 'active' : ''}" data-cat="${escapeHtml(c)}">
          ${c === 'ALL' ? '🛒 All Groceries' : escapeHtml(c)}
        </button>
      `).join('')}
    </div>

    ${subcategories.length > 0 ? `
      <div class="category-strip" style="margin-top:-0.25rem; margin-bottom:0.85rem;">
        <button class="cat-pill subcat-pill ${selectedSubcategory === 'ALL' ? 'active' : ''}" data-subcat="ALL" style="font-size:0.74rem; padding:0.28rem 0.65rem;">All ${escapeHtml(selectedCategory)}</button>
        ${subcategories.map((sc) => `
          <button class="cat-pill subcat-pill ${sc === selectedSubcategory ? 'active' : ''}" data-subcat="${escapeHtml(sc)}" style="font-size:0.74rem; padding:0.28rem 0.65rem;">
            ${escapeHtml(sc)}
          </button>
        `).join('')}
      </div>
    ` : ''}

    <div class="product-grid">
      ${filtered.length === 0 ? '<div class="card">No products match your filter.</div>' : filtered.map((p) => {
        const qty = cartQtyMap.get(p.id) || 0;
        return `
        <div class="product-card">
          <div>
            <div class="product-img-wrap">
              ${p.image_url ? `<img class="product-img" src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" loading="lazy" />` : `<div class="product-img" style="display:grid;place-items:center;font-size:2.5rem;">🛒</div>`}
            </div>
            <div class="product-meta-row">
              <span class="product-badge">${escapeHtml(p.category)}${p.subcategory ? ` &bull; ${escapeHtml(p.subcategory)}` : ''}</span>
              <span class="price-rp" title="Reward Points">⭐ ${p.rp} RP</span>
            </div>
            <div class="product-title">${escapeHtml(p.name)}</div>
            <div class="product-unit">${escapeHtml(p.unit)}</div>
          </div>

          <div class="product-footer">
            <div>
              <div class="price-mrp">${formatInr(p.mrp)}</div>
            </div>
            ${qty > 0 ? `
              <div class="blinkit-stepper">
                <button type="button" class="card-dec-btn" data-id="${p.id}">−</button>
                <span>${qty}</span>
                <button type="button" class="card-inc-btn" data-id="${p.id}">+</button>
              </div>
            ` : `
              <button class="blinkit-add-btn add-to-cart-btn" data-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
                ${p.stock <= 0 ? 'OUT' : 'ADD'}
              </button>
            `}
          </div>
        </div>
      `;
      }).join('')}
    </div>
  `;

  const retryBtn = document.getElementById('retryStoreBtn');
  if (retryBtn) {
    retryBtn.addEventListener('click', () => renderStorefront(container));
  }
  const cfgBtn = document.getElementById('configServerUrlBtn');
  if (cfgBtn) {
    cfgBtn.addEventListener('click', () => {
      const current = localStorage.getItem('gromart_api_base') || 'https://minister-surround-cricket-discussions.trycloudflare.com';
      const next = window.prompt('Enter GroMart Backend Server URL:', current);
      if (next && next.trim()) {
        localStorage.setItem('gromart_api_base', next.trim().replace(/\/+$/, ''));
        renderStorefront(container);
      }
    });
  }

  const searchEl = document.getElementById('storeSearchInput');
  searchEl.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    const pos = e.target.selectionStart;
    drawStorefront(container);
    const nextSearch = document.getElementById('storeSearchInput');
    if (nextSearch) {
      nextSearch.focus();
      nextSearch.setSelectionRange(pos, pos);
    }
  });

  container.querySelectorAll('.cat-pill:not(.subcat-pill)').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedCategory = btn.dataset.cat;
      selectedSubcategory = 'ALL';
      drawStorefront(container);
    });
  });

  container.querySelectorAll('.subcat-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedSubcategory = btn.dataset.subcat;
      drawStorefront(container);
    });
  });

  container.querySelectorAll('.add-to-cart-btn, .card-inc-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prod = productsCache.find((p) => p.id === Number(btn.dataset.id));
      if (prod) adjustCartItem(prod, 1);
    });
  });

  container.querySelectorAll('.card-dec-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prod = productsCache.find((p) => p.id === Number(btn.dataset.id));
      if (prod) adjustCartItem(prod, -1);
    });
  });
}

export async function openCartModal(currentUser, onOrderPlaced, onRequireAuth) {
  const modal = document.getElementById('cartModal');
  const body = document.getElementById('cartModalBody');
  modal.classList.add('open');

  if (pickupPointsCache.length === 0) {
    try {
      const ppRes = await apiFetch('/api/pickup-points');
      pickupPointsCache = ppRes.pickupPoints || [];
    } catch { /* ignore */ }
  }

  renderCartModalBody(body, currentUser, onOrderPlaced, onRequireAuth);
}

function renderCartModalBody(body, currentUser, onOrderPlaced, onRequireAuth) {
  const cart = getCart();
  if (cart.length === 0) {
    body.innerHTML = `
      <div class="card" style="text-align:center; padding:2.5rem 1rem;">
        <div style="font-size:2.5rem; margin-bottom:0.5rem;">🛒</div>
        <h3>Your GroMart cart is empty</h3>
        <p class="muted" style="margin-top:0.35rem;">Tap <strong>ADD</strong> on any grocery item to start shopping.</p>
      </div>
    `;
    return;
  }

  const totalMrp = cart.reduce((s, i) => s + i.mrp * i.quantity, 0);
  const totalRp = cart.reduce((s, i) => s + i.rp * i.quantity, 0);
  const totalRpInr = totalRp * 0.10;

  body.innerHTML = `
    <div style="margin-bottom:1rem;">
      ${cart.map((item, idx) => `
        <div class="cart-item-row">
          ${item.image_url ? `<img class="cart-item-thumb" src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.name)}" />` : `<div class="cart-item-thumb" style="display:grid;place-items:center;">🛒</div>`}
          <div style="flex:1; min-width:0;">
            <div style="font-weight:700; font-size:0.88rem;">${escapeHtml(item.name)}</div>
            <div class="muted" style="font-size:0.75rem;">${escapeHtml(item.unit)} &bull; ⭐ ${item.rp} RP each</div>
            <div style="font-weight:800; font-size:0.88rem; margin-top:0.15rem;">${formatInr(item.mrp * item.quantity)}</div>
          </div>
          <div class="blinkit-stepper">
            <button type="button" class="cart-dec" data-idx="${idx}">−</button>
            <span>${item.quantity}</span>
            <button type="button" class="cart-inc" data-idx="${idx}">+</button>
          </div>
        </div>
      `).join('')}
    </div>

    <div class="card" style="margin-bottom:1rem;">
      <h4 style="font-size:0.88rem; margin-bottom:0.55rem;">Bill Details</h4>
      <div style="display:flex; justify-content:space-between; font-size:0.84rem; margin-bottom:0.3rem;">
        <span class="muted">Items Total (MRP)</span>
        <span>${formatInr(totalMrp)}</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:0.84rem; margin-bottom:0.3rem;">
        <span class="muted">Total Reward Points (RP)</span>
        <span style="color:#92400e; font-weight:700;">⭐ ${totalRp.toFixed(0)} RP</span>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:0.84rem; margin-bottom:0.5rem;">
        <span class="muted">Pickup Hub Handling</span>
        <span style="color:var(--primary); font-weight:700;">FREE</span>
      </div>
      <div style="display:flex; justify-content:space-between; border-top:1px solid var(--border); padding-top:0.5rem; font-weight:800; font-size:1rem;">
        <span>Grand Total</span>
        <span>${formatInr(totalMrp)}</span>
      </div>
    </div>

    <div class="card">
      <form id="checkoutForm">
        <div class="form-group">
          <label>📍 Select Nearby Pickup Point (Mandatory) *</label>
          <select class="form-control" name="pickup_point_id" required>
            <option value="">-- Choose an Approved Pickup Point --</option>
            ${pickupPointsCache.map((pp) => `
              <option value="${pp.id}">${escapeHtml(pp.name)} — ${escapeHtml(pp.address)}, ${escapeHtml(pp.city)} (${escapeHtml(pp.pincode)})</option>
            `).join('')}
          </select>
        </div>

        <div class="form-group">
          <label>💳 Payment Method *</label>
          <select class="form-control" name="payment_method" required>
            <option value="ONLINE">Online Payment (UPI / Card / NetBanking)</option>
            <option value="CASH">Cash at Pickup Point</option>
          </select>
        </div>

        ${currentUser ? `
          <button class="btn btn-primary" type="submit" style="width:100%; justify-content:center; padding:0.75rem; font-size:0.95rem;">
            Place Order &bull; ${formatInr(totalMrp)}
          </button>
        ` : `
          <button class="btn btn-accent" type="button" id="checkoutLoginBtn" style="width:100%; justify-content:center; padding:0.75rem; color:#1c1c1c;">
            Sign In / Register to Complete Checkout
          </button>
        `}
      </form>
    </div>
  `;

  body.querySelectorAll('.cart-inc').forEach((b) => b.addEventListener('click', () => {
    const c = getCart();
    c[Number(b.dataset.idx)].quantity += 1;
    saveCart(c);
    renderCartModalBody(body, currentUser, onOrderPlaced, onRequireAuth);
    if (lastStoreContainer) drawStorefront(lastStoreContainer);
  }));

  body.querySelectorAll('.cart-dec').forEach((b) => b.addEventListener('click', () => {
    const c = getCart();
    const i = Number(b.dataset.idx);
    if (c[i].quantity > 1) c[i].quantity -= 1;
    else c.splice(i, 1);
    saveCart(c);
    renderCartModalBody(body, currentUser, onOrderPlaced, onRequireAuth);
    if (lastStoreContainer) drawStorefront(lastStoreContainer);
  }));

  const loginBtn = document.getElementById('checkoutLoginBtn');
  if (loginBtn) {
    loginBtn.addEventListener('click', () => {
      document.getElementById('cartModal').classList.remove('open');
      onRequireAuth();
    });
  }

  const form = document.getElementById('checkoutForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentUser) return onRequireAuth();
    const fd = new FormData(form);
    const pickup_point_id = Number(fd.get('pickup_point_id'));
    const payment_method = fd.get('payment_method');

    try {
      const items = getCart().map((i) => ({ productId: i.productId, quantity: i.quantity }));
      const res = await apiFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({ pickup_point_id, payment_method, items }),
      });
      saveCart([]);
      document.getElementById('cartModal').classList.remove('open');
      showToast(`Order ${res.order.order_number} placed successfully!`);
      if (onOrderPlaced) onOrderPlaced(res.order);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
