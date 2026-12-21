# 精選景點與美食資料庫（`data/curated/`）

- **主導建置**：**路線情報員**（先以腳本從 TDX 觀光 V2.1 產出初稿骨架）
- **共同校對分工**：由 **架構師**、**路線情報員**、**優惠精算師**、**介面設計師** 各認領 1–2 個熟悉縣市／離島補齊公休日（`closedDays`）、室內雨備屬性（`isIndoor`）、無障礙友善度與避雷備註。
- **資料合約**：每筆景點資料必須符合 `schema/trip.ts` 中的 `CuratedSpot` 型別定義。

## 政府開放資料補充出處標示（`gov_open.ts`）

`data/curated/gov_open.ts` 由 `services/scripts/build-gov-open-spots.ts` 自動產生，來源如下：

- **資料集名稱**：
  1. [景點 - 觀光資訊資料庫](https://data.gov.tw/dataset/7777)（觀光資料標準 V2.1—景點 JSON）
  2. [餐飲 - 觀光資訊資料庫](https://data.gov.tw/dataset/7779)（觀光資料標準 V2.1—餐飲 JSON）
- **提供機關**：交通部觀光署
- **授權條款**：政府資料開放授權條款第 1 版
- **保守預設說明**：原始資料沒有固定休館日時，`closedDays` 設為 `[]` 且 `hoursVerified: false`；非明確寫「免費」的項目依分類估價並標示 `priceSource: 'estimated_by_category'`；`wheelchairAndStrollerFriendly` 保守設為 `false`。

## 全台 22 區懶載入資料集出處標示（`data/regions/`）

`data/regions/*.json` 由 `services/scripts/build-all-regions.ts` 自動產生（`data/regions/index.ts` 提供 `loadSpotsByRegion` 動態載入），依優先序整合以下四個合法來源（57 筆手工精選景點維持最高優先、不被覆蓋）：

1. **交通部觀光署「觀光資訊資料庫 V2.1」**
   - 資料集：[景點（7777）](https://data.gov.tw/dataset/7777)、[餐飲（7779）](https://data.gov.tw/dataset/7779)
   - 授權條款：政府資料開放授權條款第 1 版（OGDL-Taiwan-1.0）
   - 標示：`source: 'gov_open'`

2. **農業部農村發展及水土保持署「取得許可登記證之休閒農場名錄」**
   - 端點：`https://data.moa.gov.tw/Service/OpenData/ODwsv/ODwsvQualityFarm.aspx`
   - 授權條款：政府資料開放授權條款第 1 版（OGDL-Taiwan-1.0）
   - 標示：`source: 'gov_open'`

3. **文化部文化資產局「國家文化資產網 OpenData v2」**
   - 端點：古蹟 `https://data.boch.gov.tw/opendata/v2/assetsCase/1.1.json`、歷史建築 `https://data.boch.gov.tw/opendata/v2/assetsCase/1.2.json`
   - 授權條款：政府資料開放授權條款第 1 版（OGDL-Taiwan-1.0）
   - 標示：`source: 'gov_open'`

4. **OpenStreetMap（Overpass API）**
   - 來源：`https://overpass-api.de/api/interpreter`（部分地區備援使用既有 `data/static/spots-pool.json` 內之真實 OSM 紀錄）
   - 授權條款：Open Database License（ODbL）1.0 — **© OpenStreetMap contributors**（<https://www.openstreetmap.org/copyright>）
   - 標示：`source: 'osm'`
   - 說明：OSM 紀錄多無門票價格與完整營業時間，價格採分類估計（`priceSource: 'estimated_by_category'`）、`hoursVerified: false`。
