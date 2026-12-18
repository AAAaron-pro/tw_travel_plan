# 靜態景點資料池來源與授權標示（`data/static/spots-pool.json`）

本專案之第 1 層靜態景點資料池整合自以下公開資料來源，並由 `services/scripts/build-spot-pool.ts` 進行欄位正規化、確定性標籤分類與 Zod 全量驗證。

## 1. OpenStreetMap（OSM）
- **資料來源**：OpenStreetMap contributors（透過 Overpass API 擷取台灣各旅遊區具中文名稱與營業時間或完整標籤之餐廳、小吃、市集、海灘、步道與觀景台）
- **授權條款**：[Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/)
- **標示與分享義務**：
  - 依 ODbL 規定，使用本資料池之介面與文件須註明 `© OpenStreetMap contributors`。
  - 任何基於本 OSM 衍生資料庫所製作之修改或擴充版本，皆須維持以相同 ODbL 授權條款對外公開分享。

## 2. 政府資料開放平臺（`data.gov.tw`）
- **資料來源**：
  - 農業部林業及自然保育署（台灣森林悠遊網：國家森林遊樂區門票與開放資訊）
  - 文化部及各縣市公立博物館／美術館官方公告休館日與票價
  - 經濟部／各縣市政府觀光夜市清單
- **授權條款**：[政府資料開放授權條款－第 1 版（OGDL-Taiwan-1.0）](https://data.gov.tw/license)
- **標示原則**：有官方公告票價並附來源網址者標記為 `priceSource: "official"`；未公告單一固定價格者（例如夜市小吃）一律標記為 `priceSource: "estimated_by_category"`，不與官方定價混用。

## 3. 交通部 TDX 運輸資料流通服務平臺
- **資料來源**：TDX Tourism V2.1 觀光景點與合法旅宿資料（`https://tdx.transportdata.tw/`）
- **使用規範**：遵循 TDX 開放資料使用規範，離線批次同步強制維持請求間隔 `>= 15 秒` 與 HTTP 429 退避重試。

## 4. 價格來源說明
- `curated`：團隊人工整理校對之精選景點（`data/curated/`）
- `official`：官方網站或政府開放資料公告票價，並附上 `priceSourceUrl`
- `estimated_by_category`：依景點／體驗／小吃類別之確定性規則推估，前端介面顯示時須標註為「估計」
