import { apiFetch, setToken, showToast, formatInr, escapeHtml } from './api.js';

export async function renderPickupPanel(container, currentUser, onAuthSuccess) {
  if (!currentUser || (currentUser.role !== 'PICKUP_OWNER' && currentUser.role !== 'ADMIN' && currentUser.role !== 'SUPER_ADMIN')) {
    container.innerHTML = `
      <div class="card" style="max-width:460px; margin:2rem auto;">
        <h2 style="margin-bottom:0.35rem;">🏪 Pickup Point Owner Login</h2>
        <p class="muted" style="margin-bottom:1rem;">Separate secure login for Pickup Point Owners to manage assigned orders &amp; 20% RP Earnings Wallet.</p>
        <form id="pickupOwnerLoginForm">
          <div class="form-group">
            <label>Unique Login ID or Email</label>
            <input class="form-control" name="identifier" required placeholder="e.g. GM100004 or pickup1@gromart.in" />
          </div>
          <div class="form-group">
            <label>Password</label>
            <input class="form-control" type="password" name="password" required placeholder="Password" />
          </div>
          <button class="btn btn-primary" type="submit" style="width:100%; justify-content:center;">Sign In to Pickup Dashboard</button>
        </form>
      </div>
    `;

    document.getElementById('pickupOwnerLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await apiFetch('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            identifier: fd.get('identifier'),
            password: fd.get('password'),
            portal: 'PICKUP_OWNER',
          }),
        });
        setToken(res.token);
        showToast(`Welcome, ${res.user.name}!`);
        onAuthSuccess(res.user);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    return;
  }

  container.innerHTML = `<div class="card">Loading Pickup Point Dashboard...</div>`;
  try {
    const data = await apiFetch('/api/pickup-owner/dashboard');
    drawPickupDashboard(container, data, currentUser, onAuthSuccess);
  } catch (err) {
    container.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
  }
}

function drawPickupDashboard(container, data, currentUser, onAuthSuccess) {
  const w = data.wallet;
  container.innerHTML = `
    <div class="card-header">
      <div>
        <h2>🏪 Pickup Point Owner Dashboard</h2>
        <div class="muted">
          Login ID: <strong>${escapeHtml(currentUser.member_code)}</strong> &bull;
          Assigned Hubs: ${data.pickupPoints.map((p) => escapeHtml(p.name)).join(', ') || 'None'}
        </div>
      </div>
      <span class="badge badge-green">20% Order RP Commission in INR</span>
    </div>

    <div class="grid-stats">
      <div class="stat-card">
        <div class="stat-label">Total 20% RP Earnings</div>
        <div class="stat-value" style="color:var(--primary-dark);">${formatInr(w.total_earned_inr)}</div>
        <div class="stat-sub">Converted at 1 RP = ₹0.10</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Unpaid Wallet Balance</div>
        <div class="stat-value">${formatInr(w.unpaid_inr)}</div>
        <div class="stat-sub">Paid on 10th of month</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Total Paid Out</div>
        <div class="stat-value">${formatInr(w.paid_inr)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Assigned Orders</div>
        <div class="stat-value">${data.orders.length}</div>
      </div>
    </div>

    <div class="card">
      <h3 style="margin-bottom:0.75rem;">Assigned Orders Management</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>Order #</th><th>Customer</th><th>Pickup Hub</th><th>Items</th><th>MRP / RP</th><th>Status</th><th>Action</th></tr>
          </thead>
          <tbody>
            ${data.orders.length === 0 ? '<tr><td colspan="7" class="muted">No orders assigned to your pickup points yet.</td></tr>' : data.orders.map((o) => `
              <tr>
                <td><strong>${escapeHtml(o.order_number)}</strong><div class="muted">${escapeHtml(o.payment_method)} (${escapeHtml(o.payment_status)})</div></td>
                <td>${escapeHtml(o.buyer_name)}<div class="muted">${escapeHtml(o.buyer_phone)}</div></td>
                <td>${escapeHtml(o.pickup_point_name)}</td>
                <td>${o.items.map((i) => `${escapeHtml(i.product_name)} × ${i.quantity}`).join('<br>')}</td>
                <td><strong>${formatInr(o.total_mrp)}</strong><div class="muted">⭐ ${o.total_rp} RP</div></td>
                <td><span class="badge ${o.status === 'DELIVERED_TO_CUSTOMER' ? 'badge-green' : o.status === 'RECEIVED_FROM_ADMIN' ? 'badge-blue' : 'badge-amber'}">${escapeHtml(o.status)}</span></td>
                <td>
                  <div style="display:flex; flex-direction:column; gap:0.35rem;">
                    ${o.status === 'PLACED' ? `<button class="btn btn-sm btn-primary pp-status-btn" data-id="${o.id}" data-status="RECEIVED_FROM_ADMIN">✓ Product Received Successfully</button>` : ''}
                    ${o.status === 'RECEIVED_FROM_ADMIN' ? `<button class="btn btn-sm btn-accent pp-status-btn" data-id="${o.id}" data-status="DELIVERED_TO_CUSTOMER" style="color:#1c1c1c;">Mark Delivered to Customer</button>` : ''}
                    ${o.status === 'DELIVERED_TO_CUSTOMER' ? '<span class="badge badge-green">Completed &amp; Credited</span>' : ''}
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3 style="margin-bottom:0.75rem;">Pickup Point Earnings Wallet (20% RP in INR)</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>Order #</th><th>Order RP</th><th>RP Value (INR)</th><th>Commission (20%)</th><th>Status</th></tr>
          </thead>
          <tbody>
            ${data.commissions.length === 0 ? '<tr><td colspan="5" class="muted">Deliver orders to earn 20% Order RP commission.</td></tr>' : data.commissions.map((c) => `
              <tr>
                <td><strong>${escapeHtml(c.order_number)}</strong></td>
                <td>${c.order_rp} RP</td>
                <td>${formatInr(c.order_rp_inr)}</td>
                <td><strong>${formatInr(c.amount_inr)}</strong></td>
                <td><span class="badge ${c.status === 'PAID' ? 'badge-green' : 'badge-amber'}">${escapeHtml(c.status)}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelectorAll('.pp-status-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/orders/${btn.dataset.id}/status`, {
          method: 'PUT',
          body: JSON.stringify({ status: btn.dataset.status }),
        });
        const label = btn.dataset.status === 'RECEIVED_FROM_ADMIN'
          ? 'Product Received Successfully!'
          : 'Order marked Delivered to Customer!';
        showToast(label);
        renderPickupPanel(container, currentUser, onAuthSuccess);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}
