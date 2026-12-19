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
