import { apiFetch, showToast, formatInr, escapeHtml } from './api.js';
import { openTrackingModal } from './trackingModal.js';

let activeMemberTab = 'wallet';

export async function renderMemberPanel(container, currentUser, onRequireAuth, onUserUpdated) {
  if (!currentUser) {
    container.innerHTML = `
      <div class="card" style="text-align:center; padding:2.5rem;">
        <h3>Member Panel</h3>
        <p class="muted" style="margin:0.5rem 0 1rem;">Sign in or register with a Sponsor ID to view your 10-Level MLM Tree, Wallet Statement, and Orders.</p>
        <button class="btn btn-primary" id="memberLoginTrigger">Sign In / Register</button>
      </div>
    `;
    document.getElementById('memberLoginTrigger').addEventListener('click', onRequireAuth);
    return;
  }

  container.innerHTML = `
    <div class="card-header">
      <div>
        <h2>Welcome, ${escapeHtml(currentUser.name)}</h2>
        <div class="muted">Member Code (Referral ID): <strong style="color:var(--primary-dark);">${escapeHtml(currentUser.member_code)}</strong> &bull; Role: ${escapeHtml(currentUser.role)}</div>
      </div>
      <button class="btn btn-sm" id="copyRefBtn">📋 Copy Referral Code</button>
    </div>

    <div class="sub-tabs" id="memberSubTabs">
      <button class="nav-tab ${activeMemberTab === 'wallet' ? 'active' : ''}" data-mtab="wallet">💰 Wallet Statement</button>
      <button class="nav-tab ${activeMemberTab === 'tree' ? 'active' : ''}" data-mtab="tree">🌳 10-Level Plan</button>
      <button class="nav-tab ${activeMemberTab === 'orders' ? 'active' : ''}" data-mtab="orders">📦 My Grocery Orders</button>
      <button class="nav-tab ${activeMemberTab === 'profile' ? 'active' : ''}" data-mtab="profile">👤 Profile</button>
    </div>

    <div id="memberSubContent">Loading...</div>
  `;

  document.getElementById('copyRefBtn').addEventListener('click', () => {
    navigator.clipboard?.writeText(currentUser.member_code);
    showToast(`Copied Referral ID: ${currentUser.member_code}`);
  });

  container.querySelectorAll('#memberSubTabs .nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeMemberTab = btn.dataset.mtab;
      renderMemberPanel(container, currentUser, onRequireAuth, onUserUpdated);
    });
  });

  const subEl = document.getElementById('memberSubContent');
  if (activeMemberTab === 'wallet') await loadWalletTab(subEl);
  else if (activeMemberTab === 'tree') await loadTreeTab(subEl);
  else if (activeMemberTab === 'orders') await loadMyOrdersTab(subEl);
  else if (activeMemberTab === 'profile') loadProfileTab(subEl, currentUser, onUserUpdated);
}

async function loadWalletTab(el) {
  try {
    const data = await apiFetch('/api/member/wallet');
    const s = data.summary;
    const pct = Math.min(100, Math.round((s.current_month_purchase_inr / s.min_monthly_purchase_inr) * 100));
    const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
    const paidTds = Number(s.total_tds_deducted_inr || 0);
    const paidAdmin = Number(s.total_admin_deducted_inr || 0);
    const paidDeductions = round2(paidTds + paidAdmin);
    const pendingTds = Number(s.estimated_pending_tds_inr || 0);
    const pendingAdmin = Number(s.estimated_pending_admin_inr || 0);
    const pendingDeductions = round2(pendingTds + pendingAdmin);
    const totalTds = round2(paidTds + pendingTds);
    const totalAdmin = round2(paidAdmin + pendingAdmin);
    const totalDeductions = round2(paidDeductions + pendingDeductions);
    const tdsRate = Number(s.tds_rate_percent || 0) / 100;
    const adminRate = Number(s.admin_rate_percent || 0) / 100;

    el.innerHTML = `
      <div class="grid-stats">
        <div class="stat-card">
          <div class="stat-label">Total Gross Earning</div>
          <div class="stat-value">${formatInr(s.total_gross_inr)}</div>
          <div class="stat-sub">Unpaid: ${formatInr(s.unpaid_gross_inr)} &bull; On Hold: ${formatInr(s.held_gross_inr)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Deductions (TDS &amp; Admin)</div>
          <div class="stat-value" style="color:var(--danger);">${formatInr(totalDeductions)}</div>
          <div class="stat-sub">
            TDS (${s.tds_rate_percent}%): <strong>${formatInr(totalTds)}</strong> &bull;
            Admin (${s.admin_rate_percent}%): <strong>${formatInr(totalAdmin)}</strong>
          </div>
          <div class="stat-sub">
            Est. Pending: ${formatInr(pendingDeductions)} &bull; Paid: ${formatInr(paidDeductions)} (${s.pan_valid ? 'Valid PAN' : 'Missing/Invalid PAN!'})
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Est. Pending Net Balance</div>
          <div class="stat-value" style="color:var(--primary-dark);">${formatInr(s.estimated_pending_net_inr)}</div>
          <div class="stat-sub">Total Net Paid to Bank: ${formatInr(s.total_net_paid_inr)}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <strong>Monthly ₹2,500 Grocery Purchase Rule (${escapeHtml(s.current_month)})</strong>
            <div class="muted">Members must purchase at least ₹2,500/month in groceries to receive next month's 10th payout (otherwise held till next purchase).</div>
          </div>
          <span class="badge ${s.eligible_for_next_payout ? 'badge-green' : 'badge-amber'}">
            ${s.eligible_for_next_payout ? '✓ Qualified for Next Payout' : '⚠ Below ₹2,500 Threshold'}
          </span>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:0.85rem;">
          <span>This Month (${escapeHtml(s.current_month)}): <strong>${formatInr(s.current_month_purchase_inr)}</strong> / ${formatInr(s.min_monthly_purchase_inr)}</span>
          <span>Last Month (${escapeHtml(s.last_month)}): <strong>${formatInr(s.last_month_purchase_inr)}</strong></span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>

      <div class="card">
        <h3 style="margin-bottom:0.75rem;">Commission Ledger</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Order #</th><th>Type</th><th>From Member</th><th>Order RP</th><th>Rate</th><th>Gross (INR)</th><th>TDS (${s.tds_rate_percent}%)</th><th>Admin (${s.admin_rate_percent}%)</th><th>Est. Net</th><th>Status</th></tr>
            </thead>
            <tbody>
              ${data.commissions.length === 0 ? '<tr><td colspan="10" class="muted">No commissions earned yet.</td></tr>' : data.commissions.map((c) => {
                const rowTds = round2(c.amount_inr * tdsRate);
                const rowAdmin = round2(c.amount_inr * adminRate);
                const rowNet = round2(c.amount_inr - rowTds - rowAdmin);
                return `
                <tr>
                  <td><strong>${escapeHtml(c.order_number)}</strong></td>
                  <td><span class="badge badge-blue">${escapeHtml(c.commission_type)}</span></td>
                  <td>${escapeHtml(c.source_name)} (${escapeHtml(c.source_code)})</td>
                  <td>${c.order_rp} RP</td>
                  <td>${c.percentage}%</td>
                  <td><strong>${formatInr(c.amount_inr)}</strong></td>
                  <td style="color:var(--danger);">${c.status === 'PAID' ? '—' : formatInr(rowTds)}</td>
                  <td style="color:var(--danger);">${c.status === 'PAID' ? '—' : formatInr(rowAdmin)}</td>
                  <td style="color:var(--primary-dark);"><strong>${c.status === 'PAID' ? 'Paid' : formatInr(rowNet)}</strong></td>
                  <td><span class="badge ${c.status === 'PAID' ? 'badge-green' : c.status === 'ON_HOLD' ? 'badge-red' : 'badge-amber'}">${c.status}</span></td>
                </tr>
              `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <h3 style="margin-bottom:0.75rem;">Monthly Payout History (10th of Month)</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Payout Month</th><th>Gross</th><th>TDS</th><th>Admin (5%)</th><th>Net Paid</th><th>Status</th><th>Notes</th></tr>
            </thead>
            <tbody>
              ${data.payoutHistory.length === 0 ? '<tr><td colspan="7" class="muted">No payout batches processed yet.</td></tr>' : data.payoutHistory.map((p) => `
                <tr>
                  <td><strong>${escapeHtml(p.payout_month)}</strong></td>
                  <td>${formatInr(p.gross_inr)}</td>
                  <td>${formatInr(p.tds_inr)} (${p.tds_rate}%)</td>
                  <td>${formatInr(p.admin_inr)}</td>
                  <td><strong>${formatInr(p.net_inr)}</strong></td>
                  <td><span class="badge ${p.status === 'PAID' ? 'badge-green' : 'badge-red'}">${p.status}</span></td>
                  <td class="muted">${escapeHtml(p.hold_reason || 'Transferred')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    el.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadTreeTab(el) {
  try {
    const data = await apiFetch('/api/member/tree');
    const rates = { 1: 20, 2: 17, 3: 14, 4: 11, 5: 8, 6: 5, 7: 2, 8: 1, 9: 0.5, 10: 0.25 };
    const planRows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((lvl) => `
      <tr>
        <td><strong>Level ${lvl}</strong></td>
        <td><span class="badge badge-green">${rates[lvl]}% RP</span></td>
        <td><strong>${data.levelCounts[lvl] || 0}</strong> members</td>
      </tr>
    `).join('');

    el.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h3>10-Level Plan (% RP Structure)</h3>
            <div class="muted">Percentage and Reward Points (RP) commission for each level &bull; Total Downline: <strong>${data.totalDownlines}</strong></div>
          </div>
        </div>
        <div class="table-wrap" style="margin-bottom:1.25rem;">
          <table>
            <thead>
              <tr><th>Level</th><th>Commission (% RP)</th><th>Downline Count</th></tr>
            </thead>
            <tbody>${planRows}</tbody>
          </table>
        </div>
        <h4 style="margin-bottom:0.5rem;">Visual 10-Level Downline Tree</h4>
        <div class="tree-container">${renderTreeNode(data.tree, true)}</div>
      </div>
    `;
  } catch (err) {
    el.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
  }
}

function renderTreeNode(node, isRoot = false) {
  if (!node) return '';
  const childrenHtml = (node.children || []).map((c) => renderTreeNode(c, false)).join('');
  return `
    <div class="tree-node ${isRoot ? 'tree-node-root' : ''}">
      <div class="tree-card">
        <span class="tree-level-pill">${node.level === 0 ? 'YOU' : `L${node.level}`}</span>
        <div>
          <strong>${escapeHtml(node.name)}</strong>
          <span class="muted">(${escapeHtml(node.member_code)})</span>
        </div>
        <span class="badge badge-amber">Spent: ${formatInr(node.total_purchase_inr)}</span>
      </div>
      ${childrenHtml}
    </div>
  `;
}

async function loadMyOrdersTab(el) {
  try {
    const { orders } = await apiFetch('/api/orders/my');
    el.innerHTML = `
      <div class="card">
        <h3 style="margin-bottom:0.75rem;">My Grocery Orders</h3>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Order #</th><th>Pickup Point</th><th>Items</th><th>Total MRP</th><th>Total RP</th><th>Payment</th><th>Status & Live Tracking</th></tr>
            </thead>
            <tbody>
              ${orders.length === 0 ? '<tr><td colspan="7" class="muted">No orders placed yet.</td></tr>' : orders.map((o) => `
                <tr>
                  <td><strong>${escapeHtml(o.order_number)}</strong><div class="muted">${escapeHtml(o.created_at)}</div></td>
                  <td>${escapeHtml(o.pickup_point_name)}<div class="muted">${escapeHtml(o.pickup_point_city)}</div></td>
                  <td>${o.items.map((i) => `${escapeHtml(i.product_name)} × ${i.quantity}`).join('<br>')}</td>
                  <td><strong>${formatInr(o.total_mrp)}</strong></td>
                  <td>${o.total_rp} RP</td>
                  <td>${escapeHtml(o.payment_method)} (${escapeHtml(o.payment_status)})</td>
                  <td>
                    <span class="badge ${o.status === 'DELIVERED_TO_CUSTOMER' ? 'badge-green' : o.status === 'RECEIVED_FROM_ADMIN' ? 'badge-blue' : 'badge-amber'}">${escapeHtml(o.delivery_stage && o.delivery_stage !== 'PENDING' && o.status !== 'DELIVERED_TO_CUSTOMER' ? o.delivery_stage : o.status)}</span>
                    ${o.eta_minutes != null && o.status !== 'DELIVERED_TO_CUSTOMER' ? `<div class="muted">ETA: ${o.eta_minutes} min</div>` : ''}
                    <div style="margin-top:0.35rem;">
                      <button class="btn btn-sm btn-primary member-track-btn" data-id="${o.id}">📍 Track Live</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
    el.querySelectorAll('.member-track-btn').forEach((btn) => {
      btn.addEventListener('click', () => openTrackingModal(btn.dataset.id));
    });
  } catch (err) {
    el.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
  }
}

function loadProfileTab(el, user, onUserUpdated) {
  el.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h3>👤 Member Profile &amp; KYC Details</h3>
          <div class="muted">Keep your personal, identity (PAN &amp; Aadhaar), and bank details accurate and up to date. Valid PAN = 5% TDS (missing/invalid = 20% TDS).</div>
        </div>
        <span class="badge ${user.pan_verified ? 'badge-green' : 'badge-red'}">
          ${user.pan_verified ? '✓ PAN Verified' : '⚠ PAN Missing / Unverified'}
        </span>
      </div>

      <form id="memberProfileForm">
        <div class="form-grid">
          <div class="form-group">
            <label>Full Name *</label>
            <input class="form-control" name="name" required value="${escapeHtml(user.name)}" />
          </div>
          <div class="form-group">
            <label>Phone Number *</label>
            <input class="form-control" name="phone" required pattern="\\d{10}" title="Enter 10-digit phone number" value="${escapeHtml(user.phone)}" />
          </div>
          <div class="form-group">
            <label>Date of Birth (DOB) *</label>
            <input class="form-control" type="date" name="dob" required value="${escapeHtml(user.dob || '')}" />
          </div>
          <div class="form-group">
            <label>PAN Number *</label>
            <input class="form-control" name="pan_number" required maxlength="10" pattern="[A-Za-z]{5}[0-9]{4}[A-Za-z]{1}" title="Format: ABCDE1234F" value="${escapeHtml(user.pan_number || '')}" placeholder="ABCDE1234F" style="text-transform:uppercase;" />
          </div>
          <div class="form-group">
            <label>Aadhaar Number (12 Digits) *</label>
            <input class="form-control" name="aadhaar_number" required inputmode="numeric" maxlength="12" pattern="\\d{12}" title="Enter 12-digit Aadhaar number" value="${escapeHtml(user.aadhaar_number || '')}" placeholder="123456789012" />
          </div>
          <div class="form-group">
            <label>PAN Card Document (Optional JPG/PNG/PDF) ${user.pan_card_file ? `(Current: ${escapeHtml(user.pan_card_file)})` : ''}</label>
            <input class="form-control" type="file" name="pan_card" accept=".jpg,.jpeg,.png,.webp,.pdf" />
          </div>
        </div>

        <div class="form-group">
          <label>Full Address *</label>
          <textarea class="form-control" name="address" rows="2" required placeholder="House/Flat No, Street, City, State, Pincode">${escapeHtml(user.address || '')}</textarea>
        </div>

        <h4 style="margin:1rem 0 0.65rem; font-size:0.95rem; color:var(--primary-dark);">🏦 Bank Details</h4>
        <div class="form-grid">
          <div class="form-group">
            <label>Bank Account Holder Name *</label>
            <input class="form-control" name="bank_account_holder" required value="${escapeHtml(user.bank_account_holder || '')}" />
          </div>
          <div class="form-group">
            <label>Bank Name *</label>
            <input class="form-control" name="bank_name" required value="${escapeHtml(user.bank_name || '')}" />
          </div>
          <div class="form-group">
            <label>Bank Account Number (9–18 Digits) *</label>
            <input class="form-control" name="bank_account_number" required inputmode="numeric" pattern="\\d{9,18}" title="9 to 18 digits" value="${escapeHtml(user.bank_account_number || '')}" />
          </div>
          <div class="form-group">
            <label>IFSC Code *</label>
            <input class="form-control" name="bank_ifsc" required maxlength="11" pattern="[A-Za-z]{4}0[A-Za-z0-9]{6}" title="Format: HDFC0000123" value="${escapeHtml(user.bank_ifsc || '')}" placeholder="e.g. HDFC0000123" style="text-transform:uppercase;" />
          </div>
        </div>
        <button class="btn btn-primary" type="submit">Save Profile Details</button>
      </form>
    </div>
  `;

  document.getElementById('memberProfileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await apiFetch('/api/member/profile', {
        method: 'PUT',
        body: fd,
      });
      showToast('Profile updated successfully!');
      if (onUserUpdated) onUserUpdated(res.user);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
