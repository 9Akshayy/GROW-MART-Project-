import { apiFetch, setToken, showToast, escapeHtml } from './api.js';
import { renderAdminPanel } from './adminPanel.js';

const PORTAL = document.body.dataset.portal; // 'ADMIN' or 'SUPER_ADMIN'
const STORAGE_KEY = PORTAL === 'SUPER_ADMIN' ? 'gromart_superadmin_token' : 'gromart_admin_token';

// Temporarily isolate token key for apiFetch on this dedicated portal tab
const getPortalToken = () => sessionStorage.getItem(STORAGE_KEY) || localStorage.getItem(STORAGE_KEY);
const setPortalToken = (tok) => {
  if (tok) {
    sessionStorage.setItem(STORAGE_KEY, tok);
    localStorage.setItem(STORAGE_KEY, tok);
    setToken(tok);
  } else {
    sessionStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY);
    setToken(null);
  }
};

let currentUser = null;

async function initPortal() {
  const toggleBtn = document.getElementById('portalTogglePassBtn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const inp = document.getElementById('portalPassInput');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  }

  document.getElementById('portalLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: fd.get('identifier'),
          password: fd.get('password'),
          portal: PORTAL,
        }),
      });
      setPortalToken(res.token);
      currentUser = res.user;
      showToast(`Welcome, ${currentUser.name} (${currentUser.role})`);
      showDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const existingToken = getPortalToken();
  if (existingToken) {
    setToken(existingToken);
    try {
      const res = await apiFetch('/api/auth/me');
      if (res.user && res.user.role === PORTAL) {
        currentUser = res.user;
        showDashboard();
        return;
      }
      setPortalToken(null);
    } catch {
      setPortalToken(null);
    }
  }
  showLogin();
}

function showLogin() {
  document.getElementById('portalHeader').classList.add('hidden');
  document.getElementById('portalMain').classList.add('hidden');
  document.getElementById('portalLoginView').classList.add('open');
}

function showDashboard() {
  document.getElementById('portalLoginView').classList.remove('open');
  document.getElementById('portalHeader').classList.remove('hidden');
  document.getElementById('portalMain').classList.remove('hidden');

  const userArea = document.getElementById('portalUserArea');
  userArea.innerHTML = `
    <span class="badge ${PORTAL === 'SUPER_ADMIN' ? 'badge-amber' : 'badge-blue'}" style="padding:0.35rem 0.65rem;">
      ${escapeHtml(currentUser.name)} (${escapeHtml(currentUser.role)})
    </span>
    <button class="btn btn-sm" id="portalLogoutBtn">Logout</button>
  `;
  document.getElementById('portalLogoutBtn').addEventListener('click', () => {
    setPortalToken(null);
    currentUser = null;
    showToast('Signed out securely.');
    showLogin();
  });

  const main = document.getElementById('portalMain');
  renderAdminPanel(main, currentUser, showLogin, PORTAL);
}

initPortal();
