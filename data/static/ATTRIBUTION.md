# 靜態景點資料池來源與授權標示（`data/static/spots-pool.json`）

本專案之第 1 層靜態景點資料池由 `services/scripts/build-spot-pool.ts` 進行欄位正規化、確定性標籤分類與 `z.array(CuratedSpotSchema).parse()` 全量驗證後輸出（目前共 **645 筆**）。

## 1. OpenStreetMap（`source: "osm"`，共 401 筆）
- **資料來源**：`© OpenStreetMap contributors`，於 `2026-12-19` 由 `services/scripts/build-spot-pool.ts` 的 `fetchOsmOverpassSpots()` 透過 Overpass API（`https://overpass-api.de/api/interpreter`，帶 `User-Agent` 並採區域限速查詢）實際抓取台灣各旅遊區具中文名稱的真實節點與物件（ID 保留原始 `osm-node-<id>` / `osm-way-<id>`；與觀光署開放資料同名之 10 筆已於 2026-12-21 同步時依來源優先序去重）。
- **授權條款**：[Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/)
- **標示與分享義務**：
  - 使用本資料池之網頁介面與文件須標示 `© OpenStreetMap contributors`。
  - 任何基於本 OSM 衍生資料庫所製作之修改或擴充版本，皆須維持以相同 ODbL 授權條款公開分享。

## 2. 團隊精選景點（`data/curated/`，共 59 筆）
- **資料來源**：專案團隊整理並校對之 `data/curated/` 精選景點清單（含 `source: "curated"` 54 筆、`source: "tdx_v2"` 5 筆）。

- 另有體驗活動 148 筆（`experiences.ts`）：人工查店家網站、觀光單位與報導，座標取自店家網頁或查自 OpenStreetMap Nominatim（`© OpenStreetMap contributors`，ODbL 1.0）。
- 展覽由網頁直接讀[文化部展覽資訊](https://cloud.culture.tw/)（政府資料開放授權條款第 1 版），不存檔。

- 另有在地店家與私房點 734 筆、逛街清單 62 區（`local_picks.json`）：介紹自行撰寫，每筆附查證網頁；座標取自 [Overture Maps](https://docs.overturemaps.org/attribution/) 地點資料（Meta、Microsoft 等，CDLA Permissive 2.0；Foursquare，Apache 2.0），少數查自 OpenStreetMap Nominatim（`© OpenStreetMap contributors`，ODbL 1.0）。

## 3. 政府開放資料與公開資訊（`source: "gov_open"`，共 185 筆）
- **資料來源**：
  - 觀光署開放資料轉換景點（PR #36 `data/curated/gov_open.ts`）：由 `services/scripts/build-gov-open-spots.ts` 轉換併入。
  - 政府公開資訊人工整理種子（`services/scripts/build-spot-pool.ts` 內的 `GOV_OPEN_SEED_SPOTS`）：依政府與各園區公開資訊人工整理（含 5 處國家森林遊樂區「台灣山林悠遊網」專屬園區票價頁 `recreation.forest.gov.tw/Forest/RA?typ_id=...`）。
- **授權條款**：適用 [政府資料開放授權條款－第 1 版（OGDL-Taiwan-1.0）](https://data.gov.tw/license)。

## 4. 交通部 TDX 運輸資料流通服務平臺（選用即時同步：`--live-tdx`）
- **資料來源**：TDX Tourism V2.1 觀光景點（`https://tdx.transportdata.tw/`）。
- **目前狀態**：`build-spot-pool.ts` 已內建符合免費限流（請求間隔 `>= 15 秒` ＋ HTTP 429 退避重試）之 `fetchTdxTourismBatch`，本機執行時帶入 `TDX_CLIENT_ID`、`TDX_CLIENT_SECRET` 並加上 `--live-tdx` 即可併入真實 TDX 觀光批次資料。

## 旅宿名單（`data/lodging/`，共 15,660 筆）
- **資料來源**：交通部觀光署[「旅館民宿 - 觀光資訊資料庫」](https://data.gov.tw/dataset/7780)，2026-12-22 版，由 `services/scripts/build-lodging.ts` 產生；沒有登記房價，或房價低於 500 元、高於 60,000 元的不收。介紹摘自同一份資料的業者說明（只取第一句寫到事實的），設施與官網欄位同源。
- **授權條款**：[政府資料開放授權條款－第 1 版](https://data.gov.tw/license)。
- **房價**：業者登記的最低與最高房價，不是即時房價。

## 台鐵時刻表（`data/static/rail-timetable.json`）
- **資料來源**：[台鐵開放資料「鐵路時刻表」](https://data.gov.tw/dataset/6138)，由 `services/scripts/build-rail-timetable.ts` 取沒有國定假日的一週，只留 18 個主要車站。
- **授權條款**：[政府資料開放授權條款－第 1 版](https://data.gov.tw/license)。
- **高鐵**：[TDX 運輸資料流通服務](https://tdx.transportdata.tw/)的高鐵定期時刻表，同一支腳本抓取，要設會員金鑰。

## 5. 價格來源說明
- `curated`：團隊人工整理校對之精選景點（`data/curated/`，57 筆）
- `official`：已核對官方票價頁並附上 `priceSourceUrl`（5 筆，皆為農業部林業及自然保育署「台灣山林悠遊網」國家森林遊樂區園區頁）
- `estimated_by_category`：依景點／體驗／小吃類別之確定性規則推估，前端介面顯示時須標註為「估計」（583 筆）
