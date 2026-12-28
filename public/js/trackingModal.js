import { getToken, showToast, escapeHtml, resolveApiUrl } from './api.js';

let activeEventSource = null;
let leafletMap = null;
let markerHub = null;
let markerBoy = null;
let markerCustomer = null;
let routeLine = null;
let trailLine = null;

export function closeTrackingModal() {
  if (activeEventSource) {
    activeEventSource.close();
    activeEventSource = null;
  }
  if (leafletMap) {
    leafletMap.remove();
    leafletMap = null;
    markerHub = null;
    markerBoy = null;
    markerCustomer = null;
    routeLine = null;
    trailLine = null;
  }
  document.getElementById('trackingModal').classList.remove('open');
}

export function openTrackingModal(orderId, customToken = null) {
  closeTrackingModal();
  const modal = document.getElementById('trackingModal');
  const body = document.getElementById('trackingModalBody');
  const subtitle = document.getElementById('trackingModalSubtitle');
  modal.classList.add('open');

  document.getElementById('closeTrackingModalBtn').onclick = closeTrackingModal;

  const token = customToken || getToken() || localStorage.getItem('gromart_delivery_token');
  if (!token) {
    body.innerHTML = `<div class="muted">Please sign in to track this order.</div>`;
    return;
  }

  subtitle.textContent = 'Connecting to live GPS stream...';
  body.innerHTML = `
    <div id="trackingInfoBar" class="grid-stats" style="margin-bottom:0.85rem;"></div>
    <div id="trackingMapContainer" style="width:100%; height:340px; border-radius:12px; border:1px solid var(--border); overflow:hidden; background:#f1f5f9;"></div>
    <div id="trackingTimeline" style="margin-top:0.85rem;"></div>
  `;

  const streamUrl = resolveApiUrl(`/api/delivery/orders/${orderId}/stream?token=${encodeURIComponent(token)}`);
  activeEventSource = new EventSource(streamUrl);

  activeEventSource.onmessage = (event) => {
    try {
      const snapshot = JSON.parse(event.data);
      renderTrackingSnapshot(snapshot);
    } catch (err) {
      console.error('SSE parse error', err);
    }
  };

  activeEventSource.onerror = () => {
    subtitle.textContent = 'Live stream reconnecting...';
  };
}

function renderTrackingSnapshot(snapshot) {
  const { order, distance_km, trail } = snapshot;
  const titleEl = document.getElementById('trackingModalTitle');
  const subtitleEl = document.getElementById('trackingModalSubtitle');
  const infoBar = document.getElementById('trackingInfoBar');
  const timelineEl = document.getElementById('trackingTimeline');

  titleEl.textContent = `📍 Live Tracking — ${order.order_number}`;
  subtitleEl.textContent = order.last_location_at
    ? `Last GPS update: ${order.last_location_at}`
    : `Pickup Hub: ${order.pickup_point_name}`;

  const stageLabel = order.status === 'DELIVERED_TO_CUSTOMER'
    ? 'DELIVERED'
    : (order.delivery_stage || order.status);

  infoBar.innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Delivery Partner</div>
      <div style="font-weight:800; font-size:0.95rem; margin-top:0.2rem;">
        ${order.delivery_boy_name ? escapeHtml(order.delivery_boy_name) : '<span class="muted">Not Assigned Yet</span>'}
      </div>
      <div class="stat-sub">${order.delivery_boy_phone ? `📞 ${escapeHtml(order.delivery_boy_phone)} &bull; ${escapeHtml(order.delivery_boy_vehicle || '')}` : 'Waiting for hub dispatch'}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Live ETA & Distance</div>
      <div style="font-weight:800; font-size:1.15rem; color:var(--primary); margin-top:0.2rem;">
        ${order.status === 'DELIVERED_TO_CUSTOMER' ? 'Delivered ✓' : (order.eta_minutes != null ? `${order.eta_minutes} mins` : 'Calculating...')}
      </div>
      <div class="stat-sub">${distance_km != null ? `${distance_km} km away` : 'Awaiting GPS'}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Live Coordinates</div>
      <div style="font-weight:700; font-size:0.85rem; margin-top:0.25rem;">
        ${order.delivery_lat != null ? `${Number(order.delivery_lat).toFixed(5)}, ${Number(order.delivery_lng).toFixed(5)}` : 'At Pickup Hub'}
      </div>
      <div class="stat-sub"><span class="badge badge-green">${escapeHtml(stageLabel)}</span></div>
    </div>
  `;

  const steps = [
    { key: 'PLACED', label: 'Order Placed', done: true },
    { key: 'RECEIVED_FROM_ADMIN', label: 'At Pickup Hub', done: order.status !== 'PLACED' },
    { key: 'OUT_FOR_DELIVERY', label: 'Out for Delivery', done: ['OUT_FOR_DELIVERY', 'DELIVERED'].includes(order.delivery_stage) || order.status === 'DELIVERED_TO_CUSTOMER' },
    { key: 'DELIVERED', label: 'Delivered', done: order.status === 'DELIVERED_TO_CUSTOMER' },
  ];

  timelineEl.innerHTML = `
    <div style="display:flex; justify-content:space-between; gap:0.5rem; flex-wrap:wrap;">
      ${steps.map((st) => `
        <div style="flex:1; min-width:120px; padding:0.5rem 0.65rem; border-radius:8px; border:1px solid ${st.done ? '#bbf7d0' : 'var(--border)'}; background:${st.done ? 'var(--primary-light)' : '#fff'}; font-size:0.78rem; font-weight:700; color:${st.done ? 'var(--primary-dark)' : 'var(--muted)'};">
          ${st.done ? '✓' : '○'} ${st.label}
        </div>
      `).join('')}
    </div>
  `;

  const hubLat = order.pickup_lat || 12.9719;
  const hubLng = order.pickup_lng || 77.6412;
  const custLat = order.customer_lat || (hubLat + 0.014);
  const custLng = order.customer_lng || (hubLng + 0.016);
  const boyLat = order.delivery_lat || hubLat;
  const boyLng = order.delivery_lng || hubLng;

  if (window.L) {
    renderLeafletMap(hubLat, hubLng, boyLat, boyLng, custLat, custLng, order, trail);
  } else {
    renderFallbackSvgMap(hubLat, hubLng, boyLat, boyLng, custLat, custLng, order, trail);
  }
}

function makeEmojiIcon(emoji, label) {
  return window.L.divIcon({
    className: '',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);">
      <div style="font-size:24px;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.35));">${emoji}</div>
      <div style="background:#0f172a;color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:999px;white-space:nowrap;">${escapeHtml(label)}</div>
    </div>`,
    iconSize: [0, 0],
  });
}

function renderLeafletMap(hubLat, hubLng, boyLat, boyLng, custLat, custLng, order, trail) {
  const mapEl = document.getElementById('trackingMapContainer');
  if (!leafletMap) {
    leafletMap = window.L.map(mapEl).setView([boyLat, boyLng], 14);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(leafletMap);

    markerHub = window.L.marker([hubLat, hubLng], { icon: makeEmojiIcon('🏪', 'Pickup Hub') }).addTo(leafletMap);
    markerCustomer = window.L.marker([custLat, custLng], { icon: makeEmojiIcon('🏠', 'Customer') }).addTo(leafletMap);
    markerBoy = window.L.marker([boyLat, boyLng], { icon: makeEmojiIcon('🛵', order.delivery_boy_name || 'Rider') }).addTo(leafletMap);
    routeLine = window.L.polyline([[boyLat, boyLng], [custLat, custLng]], { color: '#0c831f', dashArray: '6, 8', weight: 4 }).addTo(leafletMap);
    trailLine = window.L.polyline([], { color: '#f59e0b', weight: 4 }).addTo(leafletMap);

    const bounds = window.L.latLngBounds([[hubLat, hubLng], [custLat, custLng], [boyLat, boyLng]]);
    leafletMap.fitBounds(bounds.pad(0.25));
  } else {
    markerBoy.setLatLng([boyLat, boyLng]);
    routeLine.setLatLngs([[boyLat, boyLng], [custLat, custLng]]);
    if (trail && trail.length > 0) {
      trailLine.setLatLngs(trail.map((pt) => [pt.lat, pt.lng]));
    }
    leafletMap.panTo([boyLat, boyLng], { animate: true });
  }
}

function renderFallbackSvgMap(hubLat, hubLng, boyLat, boyLng, custLat, custLng, order, trail) {
  const mapEl = document.getElementById('trackingMapContainer');
  const lats = [hubLat, custLat, boyLat, ...(trail || []).map((t) => t.lat)];
  const lngs = [hubLng, custLng, boyLng, ...(trail || []).map((t) => t.lng)];
  const minLat = Math.min(...lats) - 0.004;
  const maxLat = Math.max(...lats) + 0.004;
  const minLng = Math.min(...lngs) - 0.004;
  const maxLng = Math.max(...lngs) + 0.004;

  const toX = (lng) => 40 + ((lng - minLng) / (maxLng - minLng || 0.01)) * 620;
  const toY = (lat) => 300 - ((lat - minLat) / (maxLat - minLat || 0.01)) * 260;

  const hx = toX(hubLng), hy = toY(hubLat);
  const cx = toX(custLng), cy = toY(custLat);
  const bx = toX(boyLng), by = toY(boyLat);
  const trailPts = (trail || []).map((t) => `${toX(t.lng)},${toY(t.lat)}`).join(' ');

  mapEl.innerHTML = `
    <svg viewBox="0 0 700 340" style="width:100%; height:100%; background:#eef6f0;">
      <defs>
        <pattern id="grid" width="35" height="35" patternUnits="userSpaceOnUse">
          <path d="M 35 0 L 0 0 0 35" fill="none" stroke="#dce8df" stroke-width="1"/>
        </pattern>
      </defs>
      <rect width="700" height="340" fill="url(#grid)" />
      ${trailPts ? `<polyline points="${trailPts}" fill="none" stroke="#f59e0b" stroke-width="4" stroke-linecap="round"/>` : ''}
      <line x1="${bx}" y1="${by}" x2="${cx}" y2="${cy}" stroke="#0c831f" stroke-width="3" stroke-dasharray="7,7" />
      <g transform="translate(${hx},${hy})">
        <circle r="16" fill="#fff" stroke="#0284c7" stroke-width="3"/>
        <text y="6" text-anchor="middle" font-size="16">🏪</text>
        <text y="30" text-anchor="middle" font-size="11" font-weight="700" fill="#0f172a">Pickup Hub</text>
      </g>
      <g transform="translate(${cx},${cy})">
        <circle r="16" fill="#fff" stroke="#0c831f" stroke-width="3"/>
        <text y="6" text-anchor="middle" font-size="16">🏠</text>
        <text y="30" text-anchor="middle" font-size="11" font-weight="700" fill="#0f172a">Customer</text>
      </g>
      <g transform="translate(${bx},${by})">
        <circle r="19" fill="#0c831f" stroke="#fff" stroke-width="3"/>
        <text y="6" text-anchor="middle" font-size="18">🛵</text>
        <text y="-24" text-anchor="middle" font-size="11" font-weight="800" fill="#0c831f">${escapeHtml(order.delivery_boy_name || 'Rider')}</text>
      </g>
    </svg>
  `;
}
