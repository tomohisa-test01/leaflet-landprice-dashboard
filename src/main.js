import L from './leaflet-global.js';
import 'leaflet.markercluster';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import { feature } from 'topojson-client';
import {
  Chart, BarController, BarElement, LineController, LineElement, PointElement, ScatterController,
  CategoryScale, LinearScale, LogarithmicScale, Tooltip, Legend,
} from 'chart.js';
import './style.css';

Chart.register(
  BarController, BarElement, LineController, LineElement, PointElement, ScatterController,
  CategoryScale, LinearScale, LogarithmicScale, Tooltip, Legend,
);

// ================================================================ 定数・書式
const BASE = import.meta.env.BASE_URL;

// 用途（カテゴリ）: 固定順の 3 色 + その他はグレー
const USES = [
  { key: 'res', codes: [0], label: '住宅地', color: '#2a78d6' },
  { key: 'com', codes: [5], label: '商業地', color: '#eb6834' },
  { key: 'ind', codes: [9], label: '工業地', color: '#1baf7a' },
  { key: 'oth', codes: [3, 13, 99], label: 'その他', color: '#898781', note: '宅地見込地・林地' },
];
const USE_BY_CODE = new Map(USES.flatMap((u) => u.codes.map((c) => [c, u])));
const USE_NAME = { 0: '住宅地', 5: '商業地', 9: '工業地', 3: '宅地見込地', 13: '林地' };

// 塗り分け: 価格（量）= 青の単色ランプ、変動率（正負）= 青↔赤の発散ランプ（中央はグレー）
const SEQ_BLUE = ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#256abf', '#184f95', '#0d366b'];
const DIVERGING = [
  { lt: -5, color: '#1c5cab', label: '−5%未満' },
  { lt: -2, color: '#6da7ec', label: '−5〜−2%' },
  { lt: -0.5, color: '#b7d3f6', label: '−2〜−0.5%' },
  { lt: 0.5, color: '#f0efec', label: '−0.5〜+0.5%' },
  { lt: 2, color: '#f6c4c3', label: '+0.5〜+2%' },
  { lt: 5, color: '#ee8c8b', label: '+2〜+5%' },
  { lt: Infinity, color: '#c93a39', label: '+5%以上' },
];
const NO_DATA = '#f0efec';

const PRICE_BANDS = [
  { max: 50000, label: '〜5万', short: '〜5' },
  { max: 100000, label: '5〜10万', short: '5〜10' },
  { max: 200000, label: '10〜20万', short: '10〜20' },
  { max: 500000, label: '20〜50万', short: '20〜50' },
  { max: 1000000, label: '50〜100万', short: '50〜100' },
  { max: 3000000, label: '100〜300万', short: '100〜300' },
  { max: Infinity, label: '300万〜', short: '300〜' },
];

const INK = '#0b0b0b', INK2 = '#52514e', MUTED = '#898781', GRID = '#e1e0d9', AXIS = '#c3c2b7';
const BAR = '#2a78d6', BAR_ACTIVE = '#0d366b';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nf = new Intl.NumberFormat('ja-JP');
const yen = (p) => (p >= 10000 ? `${(p / 10000).toLocaleString('ja-JP', { maximumFractionDigits: p >= 1e6 ? 0 : 1 })}万円/㎡` : `${nf.format(p)}円/㎡`);
const pct = (v, d = 1) => (v == null || Number.isNaN(v) ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`);
const people = (n) => (n == null ? '–' : n >= 10000 ? `${(n / 10000).toLocaleString('ja-JP', { maximumFractionDigits: 1 })}万人/日` : `${nf.format(n)}人/日`);
const median = (arr) => {
  if (!arr.length) return null;
  const s = Float64Array.from(arr).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

// ================================================================ 状態
const S = {
  points: [], munis: [], stations: [], prefs: [],
  histFrom: 2016, year: 2026, paxYears: [2011, 2024],
  attrMask: null, // 用途・価格帯・駅距離・変動率の条件を満たすか（地域条件を除く）
  filtered: [], // 地域条件も含めて満たす地点
  markers: [], muniLayers: new Map(), grid: new Map(),
  selectedStation: null,
};

// ================================================================ 地図
const JAPAN = L.latLngBounds([30.8, 129.3], [45.6, 145.9]); // 初期表示（本州・北海道・九州・四国）
const map = L.map('map', { preferCanvas: true }).fitBounds(JAPAN);
if (import.meta.env.DEV) Object.assign(window, { __map: map, __S: S }); // 開発時のデバッグ用
const gsiAttr = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>';
const baseLayers = {
  '地理院 淡色地図': L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', { attribution: gsiAttr, maxZoom: 18 }),
  '地理院 標準地図': L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png', { attribution: gsiAttr, maxZoom: 18 }),
  OpenStreetMap: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors', maxZoom: 19,
  }),
};
baseLayers['地理院 淡色地図'].addTo(map);

// 重なり順: 塗り分け(350) < 地価ポイント(overlay 400) < 駅(450) < 駅周辺の円(460)
map.createPane('choropleth').style.zIndex = 350;
map.createPane('stations').style.zIndex = 450;
map.createPane('analysis').style.zIndex = 460;
map.getPane('analysis').style.pointerEvents = 'none';

const choroLayer = L.geoJSON(null, {
  pane: 'choropleth',
  renderer: L.canvas({ pane: 'choropleth', tolerance: 0 }),
  style: () => ({ weight: 0.5, color: '#ffffff', fillColor: NO_DATA, fillOpacity: 0.7 }),
  onEachFeature(f, layer) {
    S.muniLayers.set(f.properties.idx, layer);
    layer.on({
      mouseover: (e) => { e.target.setStyle({ weight: 2, color: INK }); e.target.bringToFront(); },
      mouseout: (e) => e.target.setStyle({ weight: 0.5, color: '#ffffff' }),
      click: () => selectMuni(f.properties.idx),
    });
  },
});
const pointLayer = L.markerClusterGroup({
  showCoverageOnHover: false,
  maxClusterRadius: 50,
  disableClusteringAtZoom: 15,
  iconCreateFunction(cluster) {
    const n = cluster.getChildCount();
    const size = n < 10 ? 28 : n < 100 ? 34 : n < 1000 ? 40 : 48;
    return L.divIcon({ html: `<span>${n >= 1000 ? `${(n / 1000).toFixed(1)}k` : n}</span>`, className: 'pt-cluster', iconSize: [size, size] });
  },
});
const stationRenderer = L.canvas({ pane: 'stations' });
const stationLayer = L.layerGroup();
const analysisLayer = L.layerGroup().addTo(map);
const analysisRenderer = L.svg({ pane: 'analysis' }); // 地図の移動と同時に描くため SVG で描画

choroLayer.addTo(map);
pointLayer.addTo(map);
stationLayer.addTo(map);

L.control.layers(baseLayers, {
  '市区町村の塗り分け': choroLayer,
  '地価公示の地点（クラスタ表示）': pointLayer,
  '駅（円の大きさ＝乗降客数）': stationLayer,
}, { collapsed: true }).addTo(map);
L.control.scale({ imperial: false }).addTo(map);

// ---------------------------------------------------------------- 凡例（折りたたみ式）
const legend = L.control({ position: 'bottomright' });
legend.onAdd = () => {
  const div = L.DomUtil.create('div', 'legend');
  if (window.innerWidth < 820) div.classList.add('collapsed');
  div.innerHTML = '<button type="button" class="legend-toggle">凡例</button><div class="legend-body"></div>';
  const btn = div.querySelector('.legend-toggle');
  const sync = () => btn.setAttribute('aria-expanded', String(!div.classList.contains('collapsed')));
  btn.addEventListener('click', () => { div.classList.toggle('collapsed'); sync(); });
  sync();
  L.DomEvent.disableClickPropagation(div);
  L.DomEvent.disableScrollPropagation(div);
  return div;
};
legend.addTo(map);
let choroClasses = [];

function renderLegend() {
  const body = document.querySelector('.legend-body');
  let html = '';
  if (map.hasLayer(pointLayer) || pointsWanted) {
    html += '<div class="legend-block"><div class="legend-title">地価公示の地点（用途）</div>';
    html += USES.map((u) => `<div class="legend-row"><i class="dot" style="background:${u.color}"></i>${u.label}${u.note ? `<span class="muted">（${u.note}）</span>` : ''}</div>`).join('');
    html += '</div>';
  }
  if (map.hasLayer(stationLayer)) {
    html += '<div class="legend-block"><div class="legend-title">駅の乗降客数（2024年度）</div><div class="legend-row station-sizes">';
    html += [10000, 100000, 1000000].map((n) => {
      const r = stationRadius(n);
      return `<span><i class="ring" style="width:${r * 2}px;height:${r * 2}px"></i>${n >= 1e6 ? '100万' : `${n / 10000}万`}</span>`;
    }).join('');
    html += '</div><div class="legend-row small muted">ズームすると小さい駅も表示</div></div>';
  }
  if (map.hasLayer(choroLayer) && choroClasses.length) {
    const title = $('choroMetric').value === 'chg' ? '市区町村の平均変動率' : '市区町村の価格中央値（円/㎡）';
    html += `<div class="legend-block"><div class="legend-title">${title}</div>`;
    html += choroClasses.map((c) => `<div class="legend-row"><i class="sq" style="background:${c.color}"></i>${c.label}</div>`).join('');
    html += `<div class="legend-row"><i class="sq" style="background:${NO_DATA};opacity:.4"></i>地点なし</div></div>`;
  }
  body.innerHTML = html;
}
map.on('overlayadd overlayremove', renderLegend);

// ================================================================ データ読み込み
function setStatus(text, isError = false) {
  const el = $('status');
  el.hidden = !text;
  el.textContent = text || '';
  el.classList.toggle('error', isError);
}

async function loadAll() {
  setStatus('データを読み込み中…（約2MB）');
  const get = async (name) => {
    const r = await fetch(`${BASE}data/${name}`);
    if (!r.ok) throw new Error(`${name} の読み込みに失敗しました (${r.status})`);
    return r.json();
  };
  const [lp, st, topo] = await Promise.all([get('landprices.json'), get('stations.json'), get('municipalities.topojson')]);

  S.year = lp.year;
  S.histFrom = lp.histFrom;
  S.munis = lp.munis.map((m, idx) => ({ ...m, idx }));
  const fi = Object.fromEntries(lp.fields.map((f, i) => [f, i]));
  S.points = lp.rows.map((r, i) => {
    const p = { i };
    for (const [k, j] of Object.entries(fi)) p[k] = r[j];
    p.useGroup = USE_BY_CODE.get(p.use) ?? USES[3];
    return p;
  });

  S.paxYears = st.years;
  const si = Object.fromEntries(st.fields.map((f, i) => [f, i]));
  S.stations = st.rows.map((r, i) => {
    const s = { i };
    for (const [k, j] of Object.entries(si)) s[k] = r[j];
    s.latest = s.pax[s.pax.length - 1];
    return s;
  }).filter((s) => s.latest > 0);

  // 都道府県の一覧（市区町村コード順）
  const prefMap = new Map();
  for (const m of S.munis) if (!prefMap.has(m.pref)) prefMap.set(m.pref, m.code.slice(0, 2));
  S.prefs = [...prefMap.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([name]) => name);
  $('pref').insertAdjacentHTML('beforeend', S.prefs.map((p) => `<option>${esc(p)}</option>`).join(''));

  // 市区町村ポリゴン（データ側の市区町村番号を付けておく）
  const codeToIdx = new Map(S.munis.map((m) => [m.code, m.idx]));
  const fc = feature(topo, topo.objects.municipalities);
  fc.features.forEach((f) => { f.properties.idx = codeToIdx.get(f.properties.N03_007); });
  choroLayer.addData(fc);

  buildGrid();
  buildMarkers();
  setStatus('');
}

// 駅周辺の集計を速くするための格子インデックス（約2km四方）
const CELL = 0.02;
const cellKey = (lat, lon) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;
function buildGrid() {
  for (const p of S.points) {
    const k = cellKey(p.lat, p.lon);
    if (!S.grid.has(k)) S.grid.set(k, []);
    S.grid.get(k).push(p);
  }
}
function pointsWithin(lat, lon, meters, mask) {
  const out = [];
  const dLat = meters / 110570, dLon = meters / (111320 * Math.cos((lat * Math.PI) / 180));
  const r0 = Math.floor((lat - dLat) / CELL), r1 = Math.floor((lat + dLat) / CELL);
  const c0 = Math.floor((lon - dLon) / CELL), c1 = Math.floor((lon + dLon) / CELL);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    for (const p of S.grid.get(`${r}:${c}`) ?? []) {
      if (mask && !mask[p.i]) continue;
      const dy = (p.lat - lat) * 110570, dx = (p.lon - lon) * 111320 * Math.cos((lat * Math.PI) / 180);
      if (dx * dx + dy * dy <= meters * meters) out.push(p);
    }
  }
  return out;
}

// ================================================================ マーカー
function pointPopup(p) {
  const m = S.munis[p.muni];
  const tsubo = Math.round((p.price * 3.30579) / 1000) * 1000;
  return `
    <div class="popup">
      <div class="popup-head"><span class="tag" style="background:${p.useGroup.color}">${USE_NAME[p.use] ?? 'その他'}</span>${esc(p.label)}</div>
      <div class="popup-price">${yen(p.price)} <span class="muted">（坪 約${(tsubo / 10000).toLocaleString('ja-JP', { maximumFractionDigits: 0 })}万円）</span></div>
      <dl>
        <dt>対前年</dt><dd>${pct(p.chg)}</dd>
        <dt>所在</dt><dd>${esc(p.address)}</dd>
        <dt>市区町村</dt><dd>${esc(m?.pref ?? '')} ${esc(m?.name ?? '')}</dd>
        <dt>地積</dt><dd>${nf.format(p.area)}㎡</dd>
        <dt>利用現況</dt><dd>${esc(p.current)}</dd>
        <dt>最寄り駅</dt><dd>${esc(p.station)}（${p.stationDist ? `${nf.format(p.stationDist)}m` : '近接'}）</dd>
        <dt>用途地域</dt><dd>${esc(p.zoning || '指定なし')}${p.far ? `（建蔽率${p.bcr}%・容積率${p.far}%）` : ''}</dd>
      </dl>
    </div>`;
}

function buildMarkers() {
  S.markers = S.points.map((p) => {
    const m = L.circleMarker([p.lat, p.lon], {
      radius: 6, color: '#ffffff', weight: 1.5, fillColor: p.useGroup.color, fillOpacity: 0.95,
    });
    m.bindPopup(() => pointPopup(p), { maxWidth: 320 });
    m.bindTooltip(() => `${esc(p.label)}　${yen(p.price)}`, { direction: 'top' });
    return m;
  });
}

// 駅: 乗降客数の対数で円の大きさを決める。ズームが小さいときは大きな駅だけ表示
const stationRadius = (n) => 3 + 2.6 * Math.log10(n / 1000 + 1);
const stationThreshold = (z) => (z < 7 ? 500000 : z < 9 ? 150000 : z < 12 ? 50000 : z < 14 ? 10000 : 0);
const stationScale = (z) => (z <= 10 ? 0.65 : z <= 12 ? 0.85 : 1); // 広域では円を小さくして重なりを減らす
const stationMarkers = new Map();
function stationMarker(s) {
  if (!stationMarkers.has(s.i)) {
    const m = L.circleMarker([s.lat, s.lon], {
      renderer: stationRenderer, pane: 'stations', radius: stationRadius(s.latest),
      color: INK, weight: 1.5, fillColor: '#ffffff', fillOpacity: 0.75,
    });
    m.bindTooltip(() => `${esc(s.name)}駅　${people(s.latest)}`, { direction: 'top' });
    m.on('click', () => selectStation(s));
    stationMarkers.set(s.i, m);
  }
  return stationMarkers.get(s.i);
}
function renderStations() {
  const z = map.getZoom();
  const t = stationThreshold(z), k = stationScale(z);
  stationLayer.clearLayers();
  for (const s of S.stations) {
    if (s.latest < t) continue;
    stationLayer.addLayer(stationMarker(s).setRadius(stationRadius(s.latest) * k));
  }
  highlightStation();
}
function highlightStation() {
  for (const [i, m] of stationMarkers) {
    const sel = S.selectedStation?.i === i;
    m.setStyle({ fillColor: sel ? INK : '#ffffff', weight: sel ? 2.5 : 1.5 });
  }
}
// 地価の地点は広域では塗り分けを覆ってしまうため、ズーム 8 以上でだけ表示する（縮尺依存の表示切替）
const POINT_MIN_ZOOM = 8;
let pointsWanted = true;
let gating = false;
map.on('overlayadd overlayremove', (e) => {
  if (e.layer === pointLayer && !gating) pointsWanted = e.type === 'overlayadd';
});
function gatePoints() {
  gating = true;
  const show = pointsWanted && map.getZoom() >= POINT_MIN_ZOOM;
  if (show && !map.hasLayer(pointLayer)) map.addLayer(pointLayer);
  if (!show && map.hasLayer(pointLayer)) map.removeLayer(pointLayer);
  gating = false;
  $('zoomHint').hidden = !(pointsWanted && map.getZoom() < POINT_MIN_ZOOM);
  renderLegend();
}
map.on('zoomend', () => {
  gatePoints();
  renderStations();
  // ズームインしたら塗り分けを薄くし、地点と背景地図を読みやすくする
  map.getPane('choropleth').style.opacity = map.getZoom() >= 11 ? 0.35 : 1;
});

// ================================================================ フィルタ
function initControls() {
  $('uses').innerHTML = USES.map((u) => `
    <label class="chip"><input type="checkbox" value="${u.key}" checked />
      <i class="dot" style="background:${u.color}"></i>${u.label}</label>`).join('');
  $('priceBand').insertAdjacentHTML('beforeend', PRICE_BANDS.map((b, i) => `<option value="${i}">${b.label}</option>`).join(''));
}

function currentFilters() {
  return {
    pref: $('pref').value,
    muni: $('muni').value === '' ? null : Number($('muni').value),
    uses: new Set([...document.querySelectorAll('#uses input:checked')].map((c) => c.value)),
    band: $('priceBand').value === '' ? null : Number($('priceBand').value),
    dist: Number($('stationDist').value) || null,
    chg: $('chgDir').value,
  };
}

function applyFilters() {
  const t0 = performance.now();
  const f = currentFilters();
  const lo = f.band == null ? 0 : f.band === 0 ? 0 : PRICE_BANDS[f.band - 1].max;
  const hi = f.band == null ? Infinity : PRICE_BANDS[f.band].max;
  S.attrMask = new Uint8Array(S.points.length);
  S.filtered = [];
  S.inPref = [];
  for (const p of S.points) {
    const ok = f.uses.has(p.useGroup.key) &&
      p.price >= lo && p.price < hi &&
      (!f.dist || p.stationDist <= f.dist) &&
      (!f.chg || (f.chg === 'up' ? p.chg > 0 : f.chg === 'down' ? p.chg < 0 : p.chg === 0));
    if (!ok) continue;
    S.attrMask[p.i] = 1;
    const m = S.munis[p.muni];
    if (f.pref && m.pref !== f.pref) continue;
    S.inPref.push(p);
    if (f.muni != null && p.muni !== f.muni) continue;
    S.filtered.push(p);
  }

  pointLayer.clearLayers();
  pointLayer.addLayers(S.filtered.map((p) => S.markers[p.i]));
  updateChoropleth();
  renderKpis();
  renderCharts();
  renderStationPanel();
  requestAnimationFrame(() => {
    $('perf').textContent = `${nf.format(S.filtered.length)}地点を ${Math.round(performance.now() - t0)}ms で反映`;
  });
}

function fillMuniOptions() {
  const pref = $('pref').value;
  const sel = $('muni');
  sel.disabled = !pref;
  const used = new Set(S.points.map((p) => p.muni));
  const list = S.munis.filter((m) => m.pref === pref && used.has(m.idx)).sort((a, b) => a.code.localeCompare(b.code));
  sel.innerHTML = '<option value="">すべて</option>' + list.map((m) => `<option value="${m.idx}">${esc(m.name)}</option>`).join('');
}

function fitToFiltered() {
  if (!S.filtered.length) return;
  // 離島（東京都の小笠原など）に引っ張られないよう、緯度・経度それぞれ上下 2% を除いた範囲に合わせる
  const q = (arr, t) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(t * (arr.length - 1))))];
  const lats = S.filtered.map((p) => p.lat).sort((a, b) => a - b);
  const lons = S.filtered.map((p) => p.lon).sort((a, b) => a - b);
  const t = S.filtered.length >= 50 ? 0.02 : 0;
  const b = L.latLngBounds([q(lats, t), q(lons, t)], [q(lats, 1 - t), q(lons, 1 - t)]);
  map.fitBounds(b, { padding: [24, 24], maxZoom: 13 });
}

function selectMuni(idx) {
  const m = S.munis[idx];
  if (!m) return;
  if ($('pref').value !== m.pref) {
    $('pref').value = m.pref;
    fillMuniOptions();
  }
  $('muni').value = String(idx);
  if ($('muni').value === '') return; // 地価公示の地点がない市区町村
  applyFilters();
  const layer = S.muniLayers.get(idx);
  if (layer) map.fitBounds(layer.getBounds(), { padding: [24, 24], maxZoom: 13 });
}

// ================================================================ 塗り分け
function quantileClasses(values) {
  const v = values.slice().sort((a, b) => a - b);
  const maxes = [];
  for (let i = 1; i <= SEQ_BLUE.length; i++) {
    const x = v[Math.min(v.length - 1, Math.ceil((i / SEQ_BLUE.length) * v.length) - 1)];
    if (!maxes.length || x > maxes[maxes.length - 1]) maxes.push(x);
  }
  const short = (p) => (p >= 10000 ? `${Math.round(p / 1000) / 10}万` : nf.format(Math.round(p)));
  return maxes.map((max, i) => ({
    max,
    color: SEQ_BLUE[maxes.length === 1 ? 3 : Math.round((i / (maxes.length - 1)) * (SEQ_BLUE.length - 1))],
    label: i === 0 ? `〜${short(max)}` : `${short(maxes[i - 1])}〜${short(max)}`,
  }));
}

function muniStats(points) {
  const by = new Map();
  for (const p of points) {
    if (!by.has(p.muni)) by.set(p.muni, []);
    by.get(p.muni).push(p);
  }
  const out = new Map();
  for (const [idx, ps] of by) out.set(idx, { n: ps.length, median: median(ps.map((p) => p.price)), chg: mean(ps.map((p) => p.chg)) });
  return out;
}

function updateChoropleth() {
  const metric = $('choroMetric').value;
  // 塗り分けは地域条件を外して全国の文脈を残し、選択外の地域を薄くする
  const stats = muniStats(S.points.filter((p) => S.attrMask[p.i]));
  const valueOf = (st) => (metric === 'chg' ? st.chg : st.median);
  choroClasses = metric === 'chg' ? DIVERGING : quantileClasses([...stats.values()].map(valueOf));
  const f = currentFilters();
  for (const [idx, layer] of S.muniLayers) {
    const m = S.munis[idx];
    const st = stats.get(idx);
    let color = NO_DATA;
    if (st) {
      const v = valueOf(st);
      color = metric === 'chg' ? DIVERGING.find((c) => v < c.lt).color : choroClasses.find((c) => v <= c.max).color;
    }
    const outside = (f.pref && m?.pref !== f.pref) || (f.muni != null && idx !== f.muni);
    layer.setStyle({ fillColor: color, fillOpacity: !st ? 0.3 : outside ? 0.2 : 0.75 });
    const tip = m ? `${m.pref} ${m.name}<br>${st ? `${st.n}地点・中央値 ${yen(st.median)}・平均変動率 ${pct(st.chg)}` : '地価公示の地点なし（条件内）'}` : '';
    if (layer.getTooltip()) layer.setTooltipContent(tip);
    else layer.bindTooltip(tip, { sticky: true });
  }
  renderLegend();
}

// ================================================================ KPI
function renderKpis() {
  const ps = S.filtered;
  $('kpiCount').textContent = nf.format(ps.length);
  $('kpiMedian').textContent = ps.length ? yen(median(ps.map((p) => p.price))) : '–';
  $('kpiChg').textContent = pct(mean(ps.map((p) => p.chg)));
  $('kpiUp').textContent = ps.length ? `${Math.round((ps.filter((p) => p.chg > 0).length / ps.length) * 100)}%` : '–';
}

// ================================================================ グラフ
const axisX = { grid: { display: false }, ticks: { color: MUTED, maxRotation: 0, autoSkipPadding: 10 }, border: { color: AXIS } };
const axisY = { grid: { color: GRID }, ticks: { color: MUTED }, border: { display: false } };
const base = {
  responsive: true, maintainAspectRatio: false, animation: { duration: 200 },
  plugins: { legend: { display: false }, tooltip: { displayColors: false } },
};

const trendChart = new Chart($('trendChart'), {
  type: 'line',
  data: { labels: [], datasets: [] },
  options: {
    ...base,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: true, position: 'top', align: 'start', labels: { usePointStyle: true, pointStyle: 'line', boxWidth: 18, color: INK2 } },
      tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.parsed.y.toFixed(1)}` } },
    },
    scales: { x: axisX, y: { ...axisY, ticks: { color: MUTED, callback: (v) => v } } },
    elements: { line: { borderWidth: 2, tension: 0.25 }, point: { radius: 0, hoverRadius: 4, hitRadius: 8 } },
  },
});

const bandChart = new Chart($('bandChart'), {
  type: 'bar',
  data: { labels: PRICE_BANDS.map((b) => b.short), datasets: [{ data: [], backgroundColor: BAR, hoverBackgroundColor: BAR_ACTIVE, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 36 }] },
  options: {
    ...base,
    plugins: { ...base.plugins, tooltip: { displayColors: false, callbacks: { title: (c) => `${PRICE_BANDS[c[0].dataIndex].label}円/㎡`, label: (c) => `${nf.format(c.parsed.y)}地点` } } },
    scales: {
      x: { ...axisX, ticks: { color: MUTED, autoSkip: false, maxRotation: 0, font: { size: 10 } } },
      y: { ...axisY, beginAtZero: true, ticks: { color: MUTED, precision: 0 } },
    },
    onHover: (ev, els) => { ev.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
    onClick: (_e, els) => {
      if (!els.length) return;
      const v = String(els[0].index);
      $('priceBand').value = $('priceBand').value === v ? '' : v;
      applyFilters();
    },
  },
});

const rankChart = new Chart($('rankChart'), {
  type: 'bar',
  data: { labels: [], datasets: [{ data: [], backgroundColor: BAR, hoverBackgroundColor: BAR_ACTIVE, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 22 }] },
  options: {
    ...base,
    indexAxis: 'y',
    scales: {
      x: { ...axisY, beginAtZero: true },
      y: { grid: { display: false }, ticks: { color: INK2, autoSkip: false }, border: { color: AXIS } },
    },
    plugins: { ...base.plugins, tooltip: { displayColors: false, callbacks: { label: (c) => rankChart.$meta[c.dataIndex] } } },
    onHover: (ev, els) => { ev.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
    onClick: (_e, els) => { if (els.length) selectMuni(rankChart.$idx[els[0].index]); },
  },
});

const scatterChart = new Chart($('scatterChart'), {
  type: 'scatter',
  data: { datasets: [{ data: [], backgroundColor: 'rgba(42,120,214,0.55)', borderColor: '#ffffff', borderWidth: 0.5, pointRadius: 3.5, pointHoverRadius: 6, hitRadius: 4 }] },
  options: {
    ...base,
    animation: false,
    scales: {
      x: { type: 'logarithmic', grid: { color: GRID }, border: { color: AXIS }, title: { display: true, text: '乗降客数（人/日・2024年度）', color: MUTED },
        ticks: { color: MUTED, maxRotation: 0, autoSkip: false, callback: (v) => ([1000, 10000, 100000, 1000000].includes(v) ? (v >= 10000 ? `${v / 10000}万` : nf.format(v)) : '') } },
      y: { type: 'logarithmic', grid: { color: GRID }, border: { display: false }, title: { display: true, text: '周辺地価の中央値（円/㎡）', color: MUTED },
        ticks: { color: MUTED, callback: (v) => ([10000, 100000, 1000000, 10000000].includes(v) ? `${v / 10000}万` : '') } },
    },
    plugins: {
      ...base.plugins,
      tooltip: {
        displayColors: false,
        callbacks: {
          title: (c) => `${c[0].raw.s.name}駅`,
          label: (c) => [`乗降客数 ${people(c.raw.x)}`, `周辺${c.raw.n}地点の中央値 ${yen(c.raw.y)}`],
        },
      },
    },
    onHover: (ev, els) => { ev.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
    onClick: (_e, els) => {
      if (!els.length) return;
      const s = scatterChart.data.datasets[0].data[els[0].index].s;
      selectStation(s, true);
    },
  },
});

function trendSeries(points) {
  const years = [];
  for (let y = S.histFrom; y <= S.year; y++) years.push(y);
  const priceAt = (p, y) => (y === S.year ? p.price : p.hist[y - S.histFrom]);
  return {
    labels: years.map(String),
    series: USES.slice(0, 3).map((u) => {
      const ps = points.filter((p) => p.useGroup === u);
      let idx = 100;
      const data = [100];
      for (let y = S.histFrom + 1; y <= S.year; y++) {
        const ratios = [];
        for (const p of ps) {
          const a = priceAt(p, y - 1), b = priceAt(p, y);
          if (a > 0 && b > 0) ratios.push(b / a);
        }
        if (!ratios.length) { data.push(null); continue; }
        idx *= mean(ratios);
        data.push(+idx.toFixed(2));
      }
      return { u, data, n: ps.length };
    }).filter((s) => s.n > 0),
  };
}

function renderCharts() {
  // 推移（用途別）
  const t = trendSeries(S.filtered);
  trendChart.data.labels = t.labels;
  trendChart.data.datasets = t.series.map(({ u, data }) => ({ label: u.label, data, borderColor: u.color, backgroundColor: u.color }));
  trendChart.update();

  // 価格帯
  const bandIdx = $('priceBand').value;
  bandChart.data.datasets[0].data = PRICE_BANDS.map((b, i) => S.filtered.filter((p) => p.price < b.max && (i === 0 || p.price >= PRICE_BANDS[i - 1].max)).length);
  bandChart.data.datasets[0].backgroundColor = PRICE_BANDS.map((_, i) => (bandIdx !== '' && String(i) === bandIdx ? BAR_ACTIVE : BAR));
  bandChart.update();

  // 市区町村ランキング（都道府県内。地点が3つ以上の市区町村）
  const metric = $('choroMetric').value;
  const stats = [...muniStats(S.inPref).entries()].filter(([, s]) => s.n >= 3);
  stats.sort((a, b) => (metric === 'chg' ? b[1].chg - a[1].chg : b[1].median - a[1].median));
  const top = stats.slice(0, 10);
  const scope = $('pref').value || '全国';
  $('rankTitle').innerHTML = `市区町村 上位10 <span class="muted small">（${esc(scope)}・${metric === 'chg' ? '平均変動率' : '価格の中央値'}。クリックで絞り込み）</span>`;
  const label = (idx) => {
    const m = S.munis[idx];
    return $('pref').value ? m.name : `${m.name}（${m.pref.replace(/[都府県]$/, '')}）`;
  };
  rankChart.data.labels = top.map(([idx]) => label(idx));
  rankChart.data.datasets[0].data = top.map(([, s]) => (metric === 'chg' ? +s.chg.toFixed(2) : s.median));
  rankChart.data.datasets[0].backgroundColor = top.map(([idx]) => (Number($('muni').value) === idx && $('muni').value !== '' ? BAR_ACTIVE : BAR));
  rankChart.$idx = top.map(([idx]) => idx);
  rankChart.$meta = top.map(([, s]) => (metric === 'chg' ? `平均変動率 ${pct(s.chg, 2)}（${s.n}地点）` : `中央値 ${yen(s.median)}（${s.n}地点）`));
  rankChart.options.scales.x.ticks.callback = metric === 'chg' ? (v) => `${v}%` : (v) => (v >= 10000 ? `${v / 10000}万` : v);
  rankChart.update();

  renderScatter();
}

// 駅の乗降客数 × 半径内の地価中央値（地域条件の都道府県内の駅。地点3つ以上の駅のみ）
function renderScatter() {
  const radius = Number($('radius').value);
  const pref = $('pref').value;
  const data = [];
  for (const s of S.stations) {
    if (pref && S.munis[s.muni]?.pref !== pref) continue;
    const ps = pointsWithin(s.lat, s.lon, radius, S.attrMask);
    if (ps.length < 3) continue;
    data.push({ x: s.latest, y: median(ps.map((p) => p.price)), n: ps.length, s });
  }
  const sel = S.selectedStation?.i;
  const ds = scatterChart.data.datasets[0];
  ds.data = data;
  ds.backgroundColor = data.map((d) => (d.s.i === sel ? INK : 'rgba(42,120,214,0.55)'));
  ds.pointRadius = data.map((d) => (d.s.i === sel ? 6 : 3.5));
  $('scatterTitle').innerHTML = `駅の乗降客数と周辺地価 <span class="muted small">（${esc(pref || '全国')}・半径${radius >= 1000 ? `${radius / 1000}km` : `${radius}m`}・${nf.format(data.length)}駅）</span>`;
  scatterChart.update();
}

// ================================================================ 駅周辺分析
let paxChart = null;
function selectStation(s, pan = false) {
  S.selectedStation = s;
  highlightStation();
  if (pan) map.setView([s.lat, s.lon], Math.max(map.getZoom(), 14));
  renderStationPanel();
  renderScatter();
}

function renderStationPanel() {
  const s = S.selectedStation;
  analysisLayer.clearLayers();
  if (!s) return;
  const radius = Number($('radius').value);
  analysisLayer.addLayer(L.circle([s.lat, s.lon], {
    radius, pane: 'analysis', renderer: analysisRenderer, color: INK, weight: 2.5, dashArray: '8 6', fill: true, fillColor: INK, fillOpacity: 0.06,
  }));
  const ps = pointsWithin(s.lat, s.lon, radius, S.attrMask);
  const [y0, y1] = S.paxYears;
  const pax = s.pax;
  const prev = pax[pax.length - 2], pre = pax[2019 - y0];
  const byUse = USES.map((u) => ({ u, n: ps.filter((p) => p.useGroup === u).length })).filter((x) => x.n);
  const m = S.munis[s.muni];
  $('stationBody').innerHTML = `
    <div class="st-head">
      <div><div class="st-name">${esc(s.name)}駅</div><div class="muted small">${esc(m?.pref ?? '')} ${esc(m?.name ?? '')}・${esc(s.operators)}</div></div>
      <button type="button" class="ghost small-btn" id="stClose" aria-label="駅の選択を解除">解除</button>
    </div>
    <div class="st-kpis">
      <div><span class="kpi-label">乗降客数（${y1}年度）</span><b>${people(s.latest)}</b>
        <span class="muted small">前年比 ${prev ? pct(((s.latest - prev) / prev) * 100) : '–'}・2019年度比 ${pre ? pct(((s.latest - pre) / pre) * 100) : '–'}</span></div>
      <div><span class="kpi-label">半径内の地価（条件内 ${ps.length}地点）</span><b>${ps.length ? yen(median(ps.map((p) => p.price))) : '–'}</b>
        <span class="muted small">平均変動率 ${pct(mean(ps.map((p) => p.chg)))}</span></div>
    </div>
    ${byUse.length ? `<div class="st-uses">${byUse.map(({ u, n }) => `<span><i class="dot" style="background:${u.color}"></i>${u.label} ${n}</span>`).join('')}</div>` : ''}
    <div class="kpi-label">乗降客数の推移（人/日）</div>
    <div class="mini-chart"><canvas id="paxChart"></canvas></div>`;
  $('stClose').addEventListener('click', () => {
    S.selectedStation = null;
    highlightStation();
    $('stationBody').innerHTML = '<p class="hint">地図上の駅（白い丸）か、散布図の点をクリックすると、駅の乗降客数の推移と、半径内の地価を集計します。</p>';
    analysisLayer.clearLayers();
    renderScatter();
  });
  paxChart?.destroy();
  const labels = pax.map((_, i) => `${String(y0 + i).slice(2)}`);
  paxChart = new Chart($('paxChart'), {
    type: 'bar',
    data: { labels, datasets: [{ data: pax, backgroundColor: pax.map((_, i) => (i === pax.length - 1 ? BAR_ACTIVE : BAR)), borderRadius: 3, borderSkipped: 'start' }] },
    options: {
      ...base,
      plugins: { ...base.plugins, tooltip: { displayColors: false, callbacks: { title: (c) => `${y0 + c[0].dataIndex}年度`, label: (c) => (c.raw == null ? 'データなし' : people(c.raw)) } } },
      scales: {
        x: { ...axisX, ticks: { color: MUTED, maxRotation: 0, autoSkip: true, autoSkipPadding: 4, font: { size: 10 } } },
        y: { ...axisY, beginAtZero: true, ticks: { color: MUTED, maxTicksLimit: 4, callback: (v) => (v >= 10000 ? `${v / 10000}万` : nf.format(v)) } },
      },
    },
  });
}

// ================================================================ イベント
function bindEvents() {
  $('pref').addEventListener('change', () => {
    fillMuniOptions();
    applyFilters();
    if ($('pref').value) fitToFiltered();
    else map.fitBounds(JAPAN);
  });
  $('muni').addEventListener('change', () => {
    if ($('muni').value === '') { applyFilters(); fitToFiltered(); return; }
    selectMuni(Number($('muni').value));
  });
  $('uses').addEventListener('change', applyFilters);
  ['priceBand', 'stationDist', 'chgDir'].forEach((id) => $(id).addEventListener('change', applyFilters));
  $('choroMetric').addEventListener('change', () => { updateChoropleth(); renderCharts(); });
  $('radius').addEventListener('change', () => { renderStationPanel(); renderScatter(); });
  $('reset').addEventListener('click', () => {
    $('pref').value = '';
    fillMuniOptions();
    document.querySelectorAll('#uses input').forEach((c) => { c.checked = true; });
    ['priceBand', 'stationDist', 'chgDir'].forEach((id) => { $(id).value = ''; });
    applyFilters();
    map.fitBounds(JAPAN);
  });
}

// ================================================================ 起動
(async () => {
  initControls();
  try {
    await loadAll();
  } catch (err) {
    console.error(err);
    setStatus(err.message, true);
    return;
  }
  bindEvents();
  gatePoints();
  applyFilters();
  renderStations();
})();

if (import.meta.env.DEV) Object.assign(window, { __charts: { trendChart, bandChart, rankChart, scatterChart } }); // 開発時のデバッグ用
