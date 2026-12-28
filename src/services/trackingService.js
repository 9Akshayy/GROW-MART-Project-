const subscribers = new Map(); // orderId -> Set<res>

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function calculateDistanceKm(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => v == null || Number.isNaN(Number(v)))) {
    return null;
  }
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

function estimateEtaMinutes(lat1, lng1, lat2, lng2) {
  const distKm = calculateDistanceKm(lat1, lng1, lat2, lng2);
  if (distKm == null) return null;
  if (distKm < 0.05) return 1;
  // ~24 km/h urban two-wheeler average
  return Math.max(1, Math.round((distKm / 24) * 60));
}

function subscribeOrderStream(orderId, res) {
  const key = String(orderId);
  if (!subscribers.has(key)) {
    subscribers.set(key, new Set());
  }
  subscribers.get(key).add(res);

  res.on('close', () => {
    const set = subscribers.get(key);
    if (set) {
      set.delete(res);
      if (set.size === 0) subscribers.delete(key);
    }
  });
}

function broadcastTrackingUpdate(orderId, payload) {
  const key = String(orderId);
  const set = subscribers.get(key);
  if (!set) return;
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of set) {
    try {
      res.write(msg);
    } catch {
      set.delete(res);
    }
  }
}

function getOrderTrackingSnapshot(db, orderId) {
  const order = db.prepare(`
    SELECT o.id, o.order_number, o.status, o.delivery_stage, o.total_mrp, o.total_rp,
           o.payment_method, o.payment_status, o.buyer_user_id,
           o.customer_lat, o.customer_lng, o.delivery_lat, o.delivery_lng,
           o.eta_minutes, o.last_location_at, o.delivered_at, o.created_at,
           u.name AS buyer_name, u.phone AS buyer_phone,
           pp.id AS pickup_point_id, pp.name AS pickup_point_name, pp.address AS pickup_point_address,
           pp.city AS pickup_point_city, pp.lat AS pickup_lat, pp.lng AS pickup_lng,
           db_boy.id AS delivery_boy_id, db_boy.code AS delivery_boy_code,
           db_boy.name AS delivery_boy_name, db_boy.phone AS delivery_boy_phone,
           db_boy.vehicle_number AS delivery_boy_vehicle
    FROM orders o
    JOIN users u ON u.id = o.buyer_user_id
    JOIN pickup_points pp ON pp.id = o.pickup_point_id
    LEFT JOIN delivery_boys db_boy ON db_boy.id = o.delivery_boy_id
    WHERE o.id = ?
  `).get(orderId);

  if (!order) return null;

  const trail = db.prepare(`
    SELECT lat, lng, recorded_at
    FROM delivery_location_logs
    WHERE order_id = ?
    ORDER BY id ASC
    LIMIT 200
  `).all(orderId);

  const distanceKm = calculateDistanceKm(
    order.delivery_lat,
    order.delivery_lng,
    order.customer_lat,
    order.customer_lng
  );

  return {
    order,
    distance_km: distanceKm,
    trail,
  };
}

module.exports = {
  calculateDistanceKm,
  estimateEtaMinutes,
  subscribeOrderStream,
  broadcastTrackingUpdate,
  getOrderTrackingSnapshot,
};
