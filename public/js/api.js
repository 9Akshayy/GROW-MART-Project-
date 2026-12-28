const DEFAULT_NATIVE_API_BASE = 'https://minister-surround-cricket-discussions.trycloudflare.com';

export function isNativeApp() {
  return Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
}

export function getApiBase() {
  const custom = localStorage.getItem('gromart_api_base');
  if (custom) return custom.replace(/\/+$/, '');
  return isNativeApp() ? DEFAULT_NATIVE_API_BASE : '';
}

export function resolveApiUrl(url) {
  if (/^https?:\/\//i.test(url)) return url;
  const base = getApiBase();
  return base ? `${base}${url}` : url;
}

function getTokenStorageKey() {
  const path = window.location.pathname || '';
  if (path.startsWith('/superadmin')) return 'gromart_superadmin_token';
  if (path.startsWith('/admin')) return 'gromart_admin_token';
  if (path.startsWith('/pickup')) return 'gromart_pickup_token';
  return 'gromart_token';
}

export function getToken() {
  return localStorage.getItem(getTokenStorageKey());
}

export function setToken(token) {
  const key = getTokenStorageKey();
  if (token) {
    localStorage.setItem(key, token);
  } else {
    localStorage.removeItem(key);
  }
}

export async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs || 5000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res;
  try {
    res = await fetch(resolveApiUrl(url), { ...options, headers, signal: controller.signal });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Server connection timed out. Check Wi-Fi or Server URL.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  const contentType = res.headers.get('content-type') || '';

  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    if (contentType.includes('application/json')) {
      const data = await res.json();
      errMsg = data.error || errMsg;
    }
    throw new Error(errMsg);
  }

  if (contentType.includes('application/json')) {
    return res.json();
  }
  return res;
}

export function showToast(msg, type = 'success') {
  const el = document.getElementById('toastEl');
  el.textContent = msg;
  el.className = `toast show ${type}`;
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    el.className = 'toast';
  }, 3500);
}

export function formatInr(num) {
  return `₹${Number(num || 0).toFixed(2)}`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
