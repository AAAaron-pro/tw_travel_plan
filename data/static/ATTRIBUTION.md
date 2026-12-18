# 靜態景點資料池來源與授權標示（`data/static/spots-pool.json`）

本專案之第 1 層靜態景點資料池由 `services/scripts/build-spot-pool.ts` 進行欄位正規化、確定性標籤分類與 `z.array(CuratedSpotSchema).parse()` 全量驗證後輸出。

## 1. 團隊精選景點（`source: "curated"`）
- **資料來源**：由專案團隊整理並校對之 `data/curated/` 精選景點清單。

## 2. 政府公開資訊人工整理種子（`source: "gov_open"`）
- **整理方式**：目前由 `services/scripts/build-spot-pool.ts` 內的 `GOV_OPEN_SEED_SPOTS` **依政府與各園區公開資訊人工整理**（尚未從 `data.gov.tw` 批次自動匯入）。
- **參考來源**：
  - 農業部林業及自然保育署「台灣山林悠遊網」（`recreation.forest.gov.tw/Forest/RA?typ_id=...`）：5 處國家森林遊樂區之專屬園區票價頁，標記為 `priceSource: "official"` 並附上各園區票價頁網址。
  - 各公立博物館／紀念園區、觀光夜市與常見離島體驗：未附上專屬官方票價頁網址者，一律標記為 `priceSource: "estimated_by_category"`，不與官方票價混用。
- **授權條款**：引用政府機關公開資訊部分適用 [政府資料開放授權條款－第 1 版（OGDL-Taiwan-1.0）](https://data.gov.tw/license)。

## 3. 交通部 TDX 運輸資料流通服務平臺（選用即時同步：`--live-tdx`）
- **資料來源**：TDX Tourism V2.1 觀光景點（`https://tdx.transportdata.tw/`）。
- **目前狀態**：`build-spot-pool.ts` 已內建符合免費限流（請求間隔 `>= 15 秒` ＋ HTTP 429 退避重試）之 `fetchTdxTourismBatch`，執行時加上 `--live-tdx` 與金鑰即可併入資料池；目前版本之 `spots-pool.json` 尚未併入即時抓取之 TDX 批次資料。

## 4. 價格來源說明
- `curated`：團隊人工整理校對之精選景點（`data/curated/`）
- `official`：已核對官方園區票價頁並附上 `priceSourceUrl`
- `estimated_by_category`：依景點／體驗／小吃類別之確定性規則推估，前端介面顯示時須標註為「估計」
