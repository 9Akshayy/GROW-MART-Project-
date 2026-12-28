import { apiFetch, getToken, setToken, showToast, escapeHtml } from './api.js';
import { renderPickupPanel } from './pickupPanel.js';

let currentOwner = null;

async function initPickupPortal() {
  const toggleBtn = document.getElementById('pickupTogglePassBtn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const inp = document.getElementById('pickupPassInput');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  }

  document.getElementById('pickupPortalLoginForm').addEventListener('submit', async (e) => {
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
      currentOwner = res.user;
      showToast(`Signed in as ${currentOwner.name} (${currentOwner.member_code})`);
      showDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  if (getToken()) {
    try {
      const res = await apiFetch('/api/auth/me');
      if (res.user && res.user.role === 'PICKUP_OWNER') {
        currentOwner = res.user;
        showDashboard();
        return;
      }
      setToken(null);
    } catch {
      setToken(null);
    }
  }
  showLogin();
}

function showLogin() {
  document.getElementById('pickupPortalHeader').classList.add('hidden');
  document.getElementById('pickupPortalMain').classList.add('hidden');
  document.getElementById('pickupPortalLoginView').classList.add('open');
}

function showDashboard() {
  document.getElementById('pickupPortalLoginView').classList.remove('open');
  document.getElementById('pickupPortalHeader').classList.remove('hidden');
  document.getElementById('pickupPortalMain').classList.remove('hidden');

  document.getElementById('pickupPortalUserArea').innerHTML = `
    <span class="badge badge-amber" style="padding:0.35rem 0.65rem;">
      ${escapeHtml(currentOwner.member_code)} &bull; ${escapeHtml(currentOwner.name)}
    </span>
    <button class="btn btn-sm" id="pickupPortalLogoutBtn">Logout</button>
  `;
  document.getElementById('pickupPortalLogoutBtn').addEventListener('click', () => {
    setToken(null);
    currentOwner = null;
    showToast('Signed out.');
    showLogin();
  });

  const main = document.getElementById('pickupPortalMain');
  renderPickupPanel(main, currentOwner, (user) => {
    currentOwner = user;
    showDashboard();
  });
}

initPickupPortal();
