// 点 → ポリゴンの空間結合（ビルド時に使用）。ポリゴン内判定 + 一定距離内の最寄りへのフォールバック
const KM_LAT = 110.57;

export function buildIndex(features, idOf) {
  return features.filter((f) => f.geometry).map((f, i) => {
    const g = f.geometry;
    const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const poly of polygons) for (const [x, y] of poly[0]) {
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    return { id: idOf(f, features.indexOf(f)), polygons, bbox: [minX, minY, maxX, maxY] };
  });
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inPolygon = (x, y, poly) => inRing(x, y, poly[0]) && !poly.slice(1).some((h) => inRing(x, y, h));

function segDist(px, py, ax, ay, bx, by, kx) {
  const x1 = (ax - px) * kx, y1 = (ay - py) * KM_LAT, x2 = (bx - px) * kx, y2 = (by - py) * KM_LAT;
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / l2)) : 0;
  return Math.hypot(x1 + t * dx, y1 + t * dy);
}

/** ポリゴン内ならその id、外なら maxKm 以内の最寄りの id、どちらでもなければ null */
export function locate(x, y, index, maxKm) {
  for (const p of index) {
    const [a, b, c, d] = p.bbox;
    if (x >= a && x <= c && y >= b && y <= d && p.polygons.some((poly) => inPolygon(x, y, poly))) return p.id;
  }
  const kx = KM_LAT * Math.cos((y * Math.PI) / 180);
  let best = null, bestD = maxKm;
  for (const p of index) {
    const [a, b, c, d] = p.bbox;
    const bd = Math.hypot((x < a ? a - x : x > c ? x - c : 0) * kx, (y < b ? b - y : y > d ? y - d : 0) * KM_LAT);
    if (bd > bestD) continue;
    for (const poly of p.polygons) {
      const r = poly[0];
      for (let i = 1; i < r.length; i++) {
        const dd = segDist(x, y, r[i - 1][0], r[i - 1][1], r[i][0], r[i][1], kx);
        if (dd < bestD) { bestD = dd; best = p.id; }
      }
    }
  }
  return best;
}
