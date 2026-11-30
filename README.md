# 地価×駅乗降客数 ダッシュボード（Leaflet 検証）

業務データに近い公開データ（国土数値情報）で、Leaflet の地図ダッシュボードを検証するためのサンプルです。
地価公示（全国 25,565 地点）と駅別乗降客数（9,081 駅）を重ね、「駅の利用者数と周辺地価」の関係を見られるようにしています。

## 機能

| 機能 | 内容 |
|---|---|
| 地価公示の地点 | 用途（住宅地・商業地・工業地・その他）で色分け、クラスタ表示。ズーム 8 以上でだけ表示（広域では塗り分けを優先） |
| 駅 | 乗降客数（2024年度）で円の大きさを変え、ズームに応じて小さい駅まで表示 |
| 市区町村の塗り分け | 価格の中央値（単色・分位 7 段階）／平均変動率（上昇＝赤・下落＝青の発散配色）を切り替え。クリックで絞り込み |
| 絞り込み | 都道府県・市区町村・用途・価格帯・最寄り駅距離・変動率の向き。反映時間を画面右上に表示 |
| 集計・グラフ | KPI 4 種、用途別の地価推移（2016=100）、価格帯別の地点数、市区町村ランキング、駅の乗降客数×周辺地価の散布図 |
| 駅周辺分析 | 駅（地図または散布図）をクリックすると、半径 500m/1km/2km 内の地価と、乗降客数の推移（2011〜2024年度）を表示 |

## データの作り方

`npm run prepare-data` で、国土数値情報をダウンロードしてブラウザ向けの JSON に変換します（`scripts/prepare-data.mjs`）。

- 地価公示: 必要な属性と 2016〜2026 年の価格推移だけを残し、列形式の JSON に変換（`public/data/landprices.json`）
- 駅別乗降客数: 路線ごとの駅を「グループコード（同名・300m 以内）」で 1 駅にまとめ、年度ごとの乗降客数を合算（`public/data/stations.json`）
- 市区町村境界: 簡略版 TopoJSON をさらに軽量化。地価の地点と駅は、行政区域コードではなく位置（ポリゴン内判定）で市区町村に割り当て（`public/data/municipalities.topojson`）

## 構成

- Vite 8 + 素の JavaScript、Leaflet 1.9 / leaflet.markercluster / Chart.js 4 / topojson-client
- GitHub Actions で GitHub Pages にデプロイ（`.github/workflows/deploy.yml`）

```bash
npm install
npm run dev           # http://localhost:5173
npm run build
npm run prepare-data  # データを再生成（通常は不要）
```

## 出典・注意

- 「国土数値情報（地価公示データ 2026年、駅別乗降客数データ 2011〜2024年度、行政区域データ 2021年）」（国土交通省）を加工して作成。CC BY 4.0
- 市区町村境界は [smartnews-smri/japan-topography](https://github.com/smartnews-smri/japan-topography) の簡略版（国土数値情報 行政区域 2021年）を利用
- 背景地図: [地理院タイル](https://maps.gsi.go.jp/development/ichiran.html)、© [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
- 乗降客数は同名かつ 300m 以内の駅を合算しているため、事業者間の乗換客を含みます。元データには年度間で不自然な値もあります（例: 京王線新宿駅の 2023 年度）
- 市区町村は 2021 年 1 月時点の区割りです（浜松市は再編前の区）

Leaflet の動作検証用で、不動産の評価・判断には使わないでください。
