import { showToast, formatInr, escapeHtml, resolveApiUrl } from './api.js';
import { openTrackingModal } from './trackingModal.js';

let activeGeoWatchId = null;
let activeSimTimer = null;

function getDeliveryToken() {
  return localStorage.getItem('gromart_delivery_token');
}

function setDeliveryToken(tok) {
  if (tok) localStorage.setItem('gromart_delivery_token', tok);
  else localStorage.removeItem('gromart_delivery_token');
}

async function deliveryFetch(url, options = {}) {
  const token = getDeliveryToken();
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(resolveApiUrl(url), { ...options, headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

export async function renderDeliveryPanel(container) {
  const token = getDeliveryToken();
  if (!token) {
    drawDeliveryLogin(container);
    return;
  }

  container.innerHTML = `<div class="card">Loading Delivery Partner Dashboard...</div>`;
  try {
    const [meRes, ordRes] = await Promise.all([
      deliveryFetch('/api/delivery/me'),
      deliveryFetch('/api/delivery/my-orders'),
    ]);
    drawDeliveryDashboard(container, meRes.deliveryBoy, ordRes.orders || []);
  } catch {
    setDeliveryToken(null);
    drawDeliveryLogin(container);
  }
}

function drawDeliveryLogin(container) {
  container.innerHTML = `
    <div class="card" style="max-width:460px; margin:2rem auto;">
      <h2 style="margin-bottom:0.35rem;">🛵 Delivery Boy Login</h2>
      <p class="muted" style="margin-bottom:1rem;">Sign in to view assigned deliveries, stream live GPS location, and complete customer drop-offs.</p>
      <form id="deliveryLoginForm">
        <div class="form-group">
          <label>Delivery Boy Email or Code</label>
          <input class="form-control" name="identifier" required placeholder="delivery1@gromart.in or DB1001" />
        </div>
        <div class="form-group">
          <label>Password</label>
          <input class="form-control" type="password" name="password" required placeholder="Delivery@123" />
        </div>
        <button class="btn btn-primary" type="submit" style="width:100%; justify-content:center;">Sign In to Delivery App</button>
      </form>
      <div style="margin-top:0.85rem; display:flex; gap:0.4rem; flex-wrap:wrap;">
        <button class="btn btn-sm" id="fillDemoDb1Btn">Demo: Karthik (DB1001)</button>
        <button class="btn btn-sm" id="fillDemoDb2Btn">Demo: Suresh (DB1002)</button>
      </div>
    </div>
  `;

  document.getElementById('fillDemoDb1Btn').addEventListener('click', () => {
    const f = document.getElementById('deliveryLoginForm');
    f.identifier.value = 'delivery1@gromart.in';
    f.password.value = 'Delivery@123';
  });
  document.getElementById('fillDemoDb2Btn').addEventListener('click', () => {
    const f = document.getElementById('deliveryLoginForm');
    f.identifier.value = 'delivery2@gromart.in';
    f.password.value = 'Delivery@123';
  });

  document.getElementById('deliveryLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await deliveryFetch('/api/delivery/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: fd.get('identifier'), password: fd.get('password') }),
      });
      setDeliveryToken(res.token);
      showToast(`Signed in as ${res.deliveryBoy.name} (${res.deliveryBoy.code})`);
      renderDeliveryPanel(container);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function drawDeliveryDashboard(container, boy, orders) {
  container.innerHTML = `
    <div class="card-header">
      <div>
        <h2>🛵 Delivery Partner: ${escapeHtml(boy.name)} (${escapeHtml(boy.code)})</h2>
        <div class="muted">Vehicle: <strong>${escapeHtml(boy.vehicle_number || 'N/A')}</strong> &bull; Phone: ${escapeHtml(boy.phone)}</div>
      </div>
      <div style="display:flex; gap:0.5rem; align-items:center;">
        <span class="badge ${activeGeoWatchId || activeSimTimer ? 'badge-green' : 'badge-amber'}">
          ${activeGeoWatchId ? '📡 Live GPS Active' : activeSimTimer ? '🛵 Live Route Simulating' : 'GPS Standby'}
        </span>
        <button class="btn btn-sm" id="deliveryLogoutBtn">Logout</button>
      </div>
    </div>

    <div class="card">
      <h3 style="margin-bottom:0.75rem;">Assigned Orders (${orders.length})</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>Order #</th><th>Customer</th><th>Pickup Hub</th><th>Total</th><th>Stage</th><th>Live Location & Actions</th></tr>
          </thead>
          <tbody>
            ${orders.length === 0 ? '<tr><td colspan="6" class="muted">No orders assigned yet. Assign a delivery boy from the Pickup Owner Panel.</td></tr>' : orders.map((o) => `
              <tr>
                <td><strong>${escapeHtml(o.order_number)}</strong><div class="muted">${escapeHtml(o.payment_method)}</div></td>
                <td>${escapeHtml(o.buyer_name)}<div class="muted">📞 ${escapeHtml(o.buyer_phone)}</div></td>
                <td>${escapeHtml(o.pickup_point_name)}</td>
                <td><strong>${formatInr(o.total_mrp)}</strong></td>
                <td>
                  <span class="badge ${o.status === 'DELIVERED_TO_CUSTOMER' ? 'badge-green' : 'badge-blue'}">${escapeHtml(o.delivery_stage || o.status)}</span>
                  ${o.eta_minutes != null && o.status !== 'DELIVERED_TO_CUSTOMER' ? `<div class="muted">ETA: ${o.eta_minutes} min</div>` : ''}
                </td>
                <td>
                  <div style="display:flex; flex-wrap:wrap; gap:0.35rem;">
                    <button class="btn btn-sm db-track-btn" data-id="${o.id}">📍 Live Map</button>
                    ${o.status !== 'DELIVERED_TO_CUSTOMER' ? `
                      <button class="btn btn-sm btn-primary db-gps-btn" data-id="${o.id}">📡 Share Real GPS</button>
                      <button class="btn btn-sm btn-accent db-sim-btn" data-id="${o.id}" data-hlat="${o.pickup_lat || 12.9719}" data-hlng="${o.pickup_lng || 77.6412}" data-clat="${o.customer_lat || 12.9859}" data-clng="${o.customer_lng || 77.6572}" style="color:#1c1c1c;">🛵 Simulate Route</button>
                      <button class="btn btn-sm btn-primary db-deliver-btn" data-id="${o.id}">✅ Mark Delivered</button>
                    ` : '<span class="muted">Delivered ✓</span>'}
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('deliveryLogoutBtn').addEventListener('click', () => {
    stopTrackingHelpers();
    setDeliveryToken(null);
    renderDeliveryPanel(container);
  });

  container.querySelectorAll('.db-track-btn').forEach((btn) => {
    btn.addEventListener('click', () => openTrackingModal(btn.dataset.id, getDeliveryToken()));
  });

  container.querySelectorAll('.db-gps-btn').forEach((btn) => {
    btn.addEventListener('click', () => startRealGpsTracking(btn.dataset.id, container));
  });

  container.querySelectorAll('.db-sim-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      startRouteSimulation(
        btn.dataset.id,
        Number(btn.dataset.hlat),
        Number(btn.dataset.hlng),
        Number(btn.dataset.clat),
        Number(btn.dataset.clng),
        container
      );
    });
  });

  container.querySelectorAll('.db-deliver-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      stopTrackingHelpers();
      try {
        await deliveryFetch(`/api/delivery/orders/${btn.dataset.id}/deliver`, { method: 'POST' });
        showToast('Order marked DELIVERED! Commissions credited.');
        renderDeliveryPanel(container);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function stopTrackingHelpers() {
  if (activeGeoWatchId != null && navigator.geolocation) {
    navigator.geolocation.clearWatch(activeGeoWatchId);
    activeGeoWatchId = null;
  }
  if (activeSimTimer) {
    clearInterval(activeSimTimer);
    activeSimTimer = null;
  }
}

function startRealGpsTracking(orderId, container) {
  stopTrackingHelpers();
  if (!navigator.geolocation) {
    showToast('Geolocation not supported by this browser. Use Simulate Route!', 'error');
    return;
  }
  showToast('Starting live GPS broadcast...');
  activeGeoWatchId = navigator.geolocation.watchPosition(
    async (pos) => {
      try {
        await deliveryFetch(`/api/delivery/orders/${orderId}/location`, {
          method: 'POST',
          body: JSON.stringify({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            delivery_stage: 'OUT_FOR_DELIVERY',
          }),
        });
      } catch (err) {
        console.error(err);
      }
    },
    (err) => showToast(`GPS Error: ${err.message}`, 'error'),
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
  );
  renderDeliveryPanel(container);
}

function startRouteSimulation(orderId, hLat, hLng, cLat, cLng, container) {
  stopTrackingHelpers();
  let step = 0;
  const totalSteps = 12;
  openTrackingModal(orderId, getDeliveryToken());
  showToast('Simulating live delivery route on map...');

  const pushStep = async () => {
    step += 1;
    const t = Math.min(1, step / totalSteps);
    const lat = hLat + (cLat - hLat) * t;
    const lng = hLng + (cLng - hLng) * t;
    try {
      await deliveryFetch(`/api/delivery/orders/${orderId}/location`, {
        method: 'POST',
        body: JSON.stringify({ lat, lng, delivery_stage: 'OUT_FOR_DELIVERY' }),
      });
    } catch (err) {
      console.error(err);
    }
    if (step >= totalSteps) {
      clearInterval(activeSimTimer);
      activeSimTimer = null;
      showToast('Rider arrived at customer location!');
    }
  };

  pushStep();
  activeSimTimer = setInterval(pushStep, 1200);
}
