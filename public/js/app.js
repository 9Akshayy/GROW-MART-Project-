import { apiFetch, getToken, setToken, showToast, escapeHtml, isNativeApp } from './api.js';
import { renderStorefront, openCartModal, updateCartBadge, setActiveCartUser } from './storefront.js';
import { renderMemberPanel } from './memberPanel.js';
import { renderPickupPanel } from './pickupPanel.js';

let currentUser = null;
let activeTab = 'store';
let authConfig = { google_enabled: false, google_client_id: null };
let googleInitialized = false;

async function initApp() {
  updateCartBadge();
  bindGlobalEvents();
  initGoogleSignIn();

  if (getToken()) {
    try {
      const res = await apiFetch('/api/auth/me');
      if (res.user && ['MEMBER', 'PICKUP_OWNER'].includes(res.user.role)) {
        currentUser = res.user;
        setActiveCartUser(currentUser.id);
      } else {
        setToken(null);
        currentUser = null;
        setActiveCartUser(null);
      }
    } catch {
      setToken(null);
      currentUser = null;
      setActiveCartUser(null);
    }
  } else {
    setActiveCartUser(null);
  }

  renderAuthArea();
  if (currentUser) {
    enterApp(currentUser.role === 'PICKUP_OWNER' ? 'pickup' : 'store');
  } else {
    showAuthGate('login');
  }
}

function showAuthGate(mode = 'login') {
  document.getElementById('appHeader').classList.add('hidden');
  document.getElementById('appMain').classList.add('hidden');
  document.getElementById('closeAuthModalBtn').classList.add('hidden');
  openAuthModal(mode);
}

function enterApp(tab = 'store') {
  setActiveCartUser(currentUser ? currentUser.id : null);
  document.getElementById('authModal').classList.remove('open');
  document.getElementById('appHeader').classList.remove('hidden');
  document.getElementById('appMain').classList.remove('hidden');
  renderAuthArea();
  switchTab(tab);
}

function bindGlobalEvents() {
  document.getElementById('brandHomeBtn').addEventListener('click', () => {
    switchTab(currentUser && currentUser.role === 'PICKUP_OWNER' ? 'pickup' : 'store');
  });

  document.querySelectorAll('#mainNavTabs .nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('openCartBtn').addEventListener('click', () => {
    openCartModal(
      currentUser,
      () => switchTab('member'),
      () => showAuthGate('login')
    );
  });

  document.getElementById('closeCartModalBtn').addEventListener('click', () => {
    document.getElementById('cartModal').classList.remove('open');
  });

  document.getElementById('closeAuthModalBtn').addEventListener('click', () => {
    document.getElementById('authModal').classList.remove('open');
  });

  const authTabLogin = document.getElementById('authTabLogin');
  const authTabRegister = document.getElementById('authTabRegister');
  const loginSection = document.getElementById('loginSection');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');

  authTabLogin.addEventListener('click', () => {
    authTabLogin.classList.add('active');
    authTabRegister.classList.remove('active');
    loginSection.classList.remove('hidden');
    registerForm.classList.add('hidden');
  });

  authTabRegister.addEventListener('click', () => {
    authTabRegister.classList.add('active');
    authTabLogin.classList.remove('active');
    registerForm.classList.remove('hidden');
    loginSection.classList.add('hidden');
  });

  const togglePassBtn = document.getElementById('toggleLoginPassBtn');
  if (togglePassBtn) {
    togglePassBtn.addEventListener('click', () => {
      const inp = document.getElementById('loginPasswordInput');
      if (!inp) return;
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  }

  document.querySelectorAll('[data-demo-email]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      loginForm.identifier.value = btn.dataset.demoEmail;
      loginForm.password.value = btn.dataset.demoPass;
      loginForm.requestSubmit();
    });
  });

  const serverUrlBtn = document.getElementById('loginServerUrlBtn');
  if (serverUrlBtn) {
    serverUrlBtn.addEventListener('click', () => {
      const current = localStorage.getItem('gromart_api_base') || 'https://minister-surround-cricket-discussions.trycloudflare.com';
      const next = window.prompt('Enter GroMart Server URL (leave blank to reset default):', current);
      if (next === null) return;
      if (next.trim()) {
        localStorage.setItem('gromart_api_base', next.trim().replace(/\/+$/, ''));
        showToast('Server URL updated!');
      } else {
        localStorage.removeItem('gromart_api_base');
        showToast('Server URL reset to default.');
      }
    });
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(loginForm);
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: fd.get('identifier'),
          password: fd.get('password'),
          portal: 'APP',
        }),
      });
      if (res.user.role === 'SUPER_ADMIN' || res.user.role === 'ADMIN') {
        const key = res.user.role === 'SUPER_ADMIN' ? 'gromart_superadmin_token' : 'gromart_admin_token';
        sessionStorage.setItem(key, res.token);
        localStorage.setItem(key, res.token);
        const target =
          res.user.role === 'SUPER_ADMIN'
            ? (isNativeApp() ? '/superadmin.html' : '/superadmin')
            : (isNativeApp() ? '/admin.html' : '/admin');
        showToast(`Welcome, ${res.user.name} (${res.user.role}). Redirecting...`);
        window.location.href = target;
        return;
      }
      setToken(res.token);
      currentUser = res.user;
      showToast(`Signed in as ${currentUser.name} (${currentUser.member_code})`);
      enterApp(currentUser.role === 'PICKUP_OWNER' ? 'pickup' : 'store');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(registerForm);
    try {
      const res = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          sponsor_code: fd.get('sponsor_code'),
          name: fd.get('name'),
          email: fd.get('email'),
          phone: fd.get('phone'),
          password: fd.get('password'),
        }),
      });
      setToken(res.token);
      currentUser = res.user;
      showToast(`Registered! Your Member Code is ${currentUser.member_code}`);
      enterApp('member');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const googleFallbackBtn = document.getElementById('googleFallbackBtn');
  if (googleFallbackBtn) {
    googleFallbackBtn.addEventListener('click', () => {
      if (!authConfig.google_enabled || !authConfig.google_client_id) {
        showToast('Real Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID in Render Environment / .env.', 'error');
        return;
      }
      if (window.google && window.google.accounts && window.google.accounts.id) {
        mountGoogleButton();
        window.google.accounts.id.prompt();
      } else {
        showToast('Google Sign-In could not load right now. Check your internet connection or use Email/Password login.', 'error');
      }
    });
  }
}

async function initGoogleSignIn() {
  try {
    authConfig = await apiFetch('/api/auth/config');
  } catch {
    return;
  }
  if (!authConfig.google_enabled || !authConfig.google_client_id) {
    return;
  }

  let attempts = 0;
  const tryMount = () => {
    if (window.google && window.google.accounts && window.google.accounts.id) {
      mountGoogleButton();
      return;
    }
    attempts += 1;
    if (attempts < 40) {
      setTimeout(tryMount, 250);
    }
  };
  tryMount();
}

function mountGoogleButton() {
  if (!authConfig.google_client_id || !window.google?.accounts?.id) return;
  const slot = document.getElementById('googleSdkSlot');
  const fallbackBtn = document.getElementById('googleFallbackBtn');
  if (!slot) return;

  if (!googleInitialized) {
    window.google.accounts.id.initialize({
      client_id: authConfig.google_client_id,
      callback: handleGoogleCredential,
    });
    googleInitialized = true;
  }

  const cardWidth = slot.parentElement ? Math.floor(slot.parentElement.clientWidth - 4) : 300;
  const btnWidth = Math.max(220, Math.min(360, cardWidth || 300));
  slot.innerHTML = '';
  slot.classList.remove('hidden');
  window.google.accounts.id.renderButton(slot, {
    theme: 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'pill',
    width: btnWidth,
  });
  if (fallbackBtn) fallbackBtn.classList.add('hidden');
}

async function handleGoogleCredential(response) {
  if (!response || !response.credential) {
    showToast('Google Sign-In was cancelled.', 'error');
    return;
  }
  try {
    const sponsorInput = document.querySelector('#registerForm input[name="sponsor_code"]');
    const res = await apiFetch('/api/auth/google', {
      method: 'POST',
      timeoutMs: 15000,
      body: JSON.stringify({
        id_token: response.credential,
        portal: 'APP',
        sponsor_code: sponsorInput ? sponsorInput.value.trim() : '',
      }),
    });
    setToken(res.token);
    currentUser = res.user;
    showToast(
      res.is_new_user
        ? `Welcome! Registered via Google (${currentUser.member_code})`
        : `Signed in with Google as ${currentUser.name}`
    );
    enterApp(currentUser.role === 'PICKUP_OWNER' ? 'pickup' : 'store');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openAuthModal(mode = 'login') {
  const modal = document.getElementById('authModal');
  const authTabLogin = document.getElementById('authTabLogin');
  const authTabRegister = document.getElementById('authTabRegister');
  const loginSection = document.getElementById('loginSection');
  const registerForm = document.getElementById('registerForm');

  if (mode === 'register') {
    authTabRegister.classList.add('active');
    authTabLogin.classList.remove('active');
    registerForm.classList.remove('hidden');
    loginSection.classList.add('hidden');
  } else {
    authTabLogin.classList.add('active');
    authTabRegister.classList.remove('active');
    loginSection.classList.remove('hidden');
    registerForm.classList.add('hidden');
  }
  modal.classList.add('open');
}

function renderAuthArea() {
  const area = document.getElementById('authUserArea');
  const cartBtn = document.getElementById('openCartBtn');
  if (cartBtn) {
    cartBtn.classList.toggle('hidden', Boolean(currentUser && currentUser.role === 'PICKUP_OWNER'));
  }

  if (!currentUser) {
    area.innerHTML = `<button class="btn btn-primary" id="openAuthBtn">Sign In</button>`;
    document.getElementById('openAuthBtn').addEventListener('click', () => openAuthModal('login'));
  } else {
    area.innerHTML = `
      <span class="badge badge-green" style="padding:0.3rem 0.5rem; white-space:nowrap;">
        ${escapeHtml(currentUser.member_code)}
      </span>
      <button class="btn btn-sm" id="logoutBtn">Logout</button>
    `;
    document.getElementById('logoutBtn').addEventListener('click', () => {
      setToken(null);
      currentUser = null;
      setActiveCartUser(null);
      renderAuthArea();
      showToast('Logged out.');
      showAuthGate('login');
    });
  }
}

function updateRoleNavVisibility() {
  const isPickupOwner = Boolean(currentUser && currentUser.role === 'PICKUP_OWNER');
  const storeTab = document.getElementById('storeNavTab');
  const memberTab = document.getElementById('memberNavTab');
  const pickupTab = document.getElementById('pickupNavTab');

  if (storeTab) storeTab.classList.toggle('hidden', isPickupOwner);
  if (memberTab) memberTab.classList.toggle('hidden', isPickupOwner);
  if (pickupTab) pickupTab.classList.toggle('hidden', !isPickupOwner);
}

async function switchTab(tab) {
  updateRoleNavVisibility();
  const isPickupOwner = Boolean(currentUser && currentUser.role === 'PICKUP_OWNER');

  // Enforce panel separation strictly
  if (isPickupOwner) {
    tab = 'pickup';
  } else if (tab === 'pickup') {
    tab = 'store';
  }

  activeTab = tab;
  document.querySelectorAll('#mainNavTabs .nav-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });

  ['store', 'member', 'pickup'].forEach((t) => {
    document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== tab);
  });

  const container = document.getElementById(`tab-${tab}`);
  if (tab === 'store') {
    renderStorefront(container);
  } else if (tab === 'member') {
    renderMemberPanel(container, currentUser, showAuthGate, (updatedUser) => {
      currentUser = updatedUser;
      renderAuthArea();
      renderMemberPanel(container, currentUser, showAuthGate, () => {});
    });
  } else if (tab === 'pickup') {
    renderPickupPanel(container, currentUser, (user) => {
      currentUser = user;
      renderAuthArea();
      switchTab('pickup');
    });
  }
}

initApp();
