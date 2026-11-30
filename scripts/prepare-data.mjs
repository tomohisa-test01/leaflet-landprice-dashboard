// 国土数値情報（地価公示・駅別乗降客数）と市区町村境界を取得し、ブラウザ向けの軽量 JSON に変換する
// 使い方: npm run prepare-data
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { buildIndex, locate } from './spatial.mjs';

const SOURCES = {
  L01: {
    url: 'https://nlftp.mlit.go.jp/ksj/gml/data/L01/L01-26/L01-26_GML.zip',
    zip: 'raw/L01/L01-26_GML.zip',
    file: 'raw/L01/L01-26_GML/L01-26.geojson',
  },
  S12: {
    url: 'https://nlftp.mlit.go.jp/ksj/gml/data/S12/S12-25/S12-25_GML.zip',
    zip: 'raw/S12/S12-25_GML.zip',
    file: 'raw/S12/S12-25_GML/UTF-8/S12-25_NumberOfPassengers.geojson',
  },
  N03: {
    url: 'https://raw.githubusercontent.com/smartnews-smri/japan-topography/main/data/municipality/topojson/s0010/N03-21_210101.json',
    file: 'raw/N03/N03-21_210101.topojson',
  },
};

const sh = (cmd) => execSync(cmd, { stdio: 'inherit' });

// ------------------------------------------------------------ 1. ダウンロード
for (const [key, s] of Object.entries(SOURCES)) {
  mkdirSync(`raw/${key}`, { recursive: true });
  if (existsSync(s.file)) continue;
  console.log(`download ${key}`);
  if (s.zip) {
    sh(`curl -sL -o ${s.zip} ${s.url}`);
    sh(`unzip -o -q ${s.zip} -d raw/${key}`);
  } else {
    sh(`curl -sL -o ${s.file} ${s.url}`);
  }
}

// ------------------------------------------------------------ 2. 市区町村境界
// 同じ市区町村コードの飛び地・離島を 1 地物にまとめ、属性を絞って TopoJSON で出力（ブラウザ表示用）
// 同じものを GeoJSON でも出して、地点の市区町村割り当て（空間結合）に使う
const MS = 'npx mapshaper raw/N03/N03-21_210101.topojson -filter "N03_007 != null" ' +
  '-dissolve N03_007 copy-fields=N03_001,N03_003,N03_004 -rename-layers municipalities';
sh(`${MS} -simplify 60% keep-shapes -o format=topojson quantization=100000 public/data/municipalities.topojson`);
sh(`${MS} -o format=geojson raw/N03/municipalities.geojson`);

const muniGeo = JSON.parse(readFileSync('raw/N03/municipalities.geojson', 'utf8'));
const munis = muniGeo.features.map((f) => {
  const p = f.properties;
  // 政令市の区は「札幌市中央区」、郡部は町村名のみ
  const name = p.N03_003 && p.N03_003.endsWith('市') && p.N03_004?.endsWith('区') ? `${p.N03_003}${p.N03_004}` : p.N03_004 || p.N03_003;
  return { code: p.N03_007, pref: p.N03_001, name };
});
const muniIndex = buildIndex(muniGeo.features, (f, i) => i);
const muniOf = (lon, lat) => locate(lon, lat, muniIndex, 5); // 境界の簡略化で海側にはみ出した地点は 5km 以内の最寄りに寄せる

// ------------------------------------------------------------ 3. 地価公示（L01）
const USE = { '000': 0, '005': 5, '009': 9, '003': 3, '013': 13 };
const HIST_FROM = 2016; // 推移グラフ用に 2016〜2025 年の価格を持つ（2026 年は当年価格）
const histKey = (y) => `L01_${String(y - 1921).padStart(3, '0')}`;
const l01 = JSON.parse(readFileSync(SOURCES.L01.file, 'utf8'));
let unmatched = 0;
const rows = l01.features.map((f) => {
  const p = f.properties;
  const [lon, lat] = f.geometry.coordinates;
  const m = muniOf(lon, lat);
  if (m == null) unmatched++;
  const useCode = USE[p.L01_002] ?? 99;
  const label = `${p.L01_024}${useCode === 0 ? '' : useCode}-${Number(p.L01_003)}`;
  const hist = [];
  for (let y = HIST_FROM; y <= 2025; y++) hist.push(p[histKey(y)] || 0);
  return [
    +lat.toFixed(5), +lon.toFixed(5), p.L01_008, p.L01_009, useCode, m ?? -1,
    label, p.L01_025.replace(/　/g, ' '), p.L01_027, p.L01_028, p.L01_048, p.L01_050,
    p.L01_051 === '_' ? '' : p.L01_051, p.L01_058, p.L01_057, hist,
  ];
});
writeFileSync('public/data/landprices.json', JSON.stringify({
  year: 2026,
  histFrom: HIST_FROM,
  fields: ['lat', 'lon', 'price', 'chg', 'use', 'muni', 'label', 'address', 'area', 'current', 'station', 'stationDist', 'zoning', 'far', 'bcr', 'hist'],
  munis,
  rows,
}));
console.log(`L01: ${rows.length} points (municipality unmatched: ${unmatched})`);

// ------------------------------------------------------------ 4. 駅別乗降客数（S12）
// 路線ごとの駅を「グループコード（同名・300m 以内）」で 1 駅にまとめ、年ごとの乗降客数を合算する。
// 乗換駅では代表の 1 路線にだけ値が入っている（重複コード=1 かつ データ有無=1 の行のみ合算）。
const Y0 = 2011, Y1 = 2024;
const s12 = JSON.parse(readFileSync(SOURCES.S12.file, 'utf8'));
const groups = new Map();
for (const f of s12.features) {
  const p = f.properties;
  const g = groups.get(p.S12_001g) ?? { name: p.S12_001, ops: new Set(), lines: new Set(), xs: 0, ys: 0, n: 0, pax: Array(Y1 - Y0 + 1).fill(null) };
  g.ops.add(p.S12_002);
  g.lines.add(p.S12_003);
  for (const [x, y] of f.geometry.coordinates) { g.xs += x; g.ys += y; g.n++; }
  for (let y = Y0; y <= Y1; y++) {
    const base = 6 + (y - Y0) * 4;
    const k = (n) => `S12_${String(n).padStart(3, '0')}`;
    if (p[k(base)] === 1 && p[k(base + 1)] === 1) {
      const i = y - Y0;
      g.pax[i] = (g.pax[i] ?? 0) + p[k(base + 3)];
    }
  }
  groups.set(p.S12_001g, g);
}
const stations = [...groups.values()].map((g) => {
  const lon = g.xs / g.n, lat = g.ys / g.n;
  return [g.name, +lat.toFixed(5), +lon.toFixed(5), [...g.ops].join('・'), [...g.lines].join('・'), g.pax, muniOf(lon, lat) ?? -1];
});
writeFileSync('public/data/stations.json', JSON.stringify({
  years: [Y0, Y1],
  fields: ['name', 'lat', 'lon', 'operators', 'lines', 'pax', 'muni'],
  rows: stations,
}));
console.log(`S12: ${s12.features.length} line-stations -> ${stations.length} stations (with ${Y1} data: ${stations.filter((s) => s[5][Y1 - Y0] != null).length})`);
