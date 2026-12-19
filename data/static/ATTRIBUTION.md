# 靜態景點資料池來源與授權標示（`data/static/spots-pool.json`）

本專案之第 1 層靜態景點資料池由 `services/scripts/build-spot-pool.ts` 進行欄位正規化、確定性標籤分類與 `z.array(CuratedSpotSchema).parse()` 全量驗證後輸出（目前共 **489 筆**）。

## 1. OpenStreetMap（`source: "osm"`，共 411 筆）
- **資料來源**：`© OpenStreetMap contributors`，於 `2026-12-19` 由 `services/scripts/build-spot-pool.ts` 的 `fetchOsmOverpassSpots()` 透過 Overpass API（`https://overpass-api.de/api/interpreter`，帶 `User-Agent` 並採區域限速查詢）實際抓取台灣各旅遊區具中文名稱的真實節點與物件（涵蓋餐廳、咖啡館、市集、海灘、博物館、觀景台與景點；ID 保留原始 `osm-node-<id>` / `osm-way-<id>`）。
- **授權條款**：[Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/)
- **標示與分享義務**：
  - 使用本資料池之網頁介面與文件須標示 `© OpenStreetMap contributors`。
  - 任何基於本 OSM 衍生資料庫所製作之修改或擴充版本，皆須維持以相同 ODbL 授權條款公開分享。

## 2. 團隊精選景點（`data/curated/`，共 57 筆）
- **資料來源**：專案團隊整理並校對之 `data/curated/` 精選景點清單（含 `source: "curated"` 52 筆、`source: "tdx_v2"` 5 筆）。

## 3. 政府公開資訊人工整理種子（`source: "gov_open"`，共 21 筆）
- **整理方式**：由 `services/scripts/build-spot-pool.ts` 內的 `GOV_OPEN_SEED_SPOTS` **依政府與各園區公開資訊人工整理**（尚未從 `data.gov.tw` 批次自動匯入）。
- **票價標示原則**：
  - 5 處國家森林遊樂區（阿里山、太平山、池南、知本、墾丁）已核對農業部林業及自然保育署「台灣山林悠遊網」專屬園區票價頁（`recreation.forest.gov.tw/Forest/RA?typ_id=...`），標記為 `priceSource: "official"` 並附上該園區頁面網址。
  - 其餘 16 筆公立博物館／紀念園區、觀光夜市與常見離島體驗皆誠實標記為 `priceSource: "estimated_by_category"`，不與官方定價混用。
- **授權條款**：引用政府機關公開資訊部分適用 [政府資料開放授權條款－第 1 版（OGDL-Taiwan-1.0）](https://data.gov.tw/license)。

## 4. 交通部 TDX 運輸資料流通服務平臺（選用即時同步：`--live-tdx`）
- **資料來源**：TDX Tourism V2.1 觀光景點（`https://tdx.transportdata.tw/`）。
- **目前狀態**：`build-spot-pool.ts` 已內建符合免費限流（請求間隔 `>= 15 秒` ＋ HTTP 429 退避重試）之 `fetchTdxTourismBatch`，本機執行時帶入 `TDX_CLIENT_ID`、`TDX_CLIENT_SECRET` 並加上 `--live-tdx` 即可併入真實 TDX 觀光批次資料。

## 5. 價格來源說明
- `curated`：團隊人工整理校對之精選景點（`data/curated/`）
- `official`：已核對官方園區票價頁並附上 `priceSourceUrl`
- `estimated_by_category`：依景點／體驗／小吃類別之確定性規則推估，前端介面顯示時須標註為「估計」
