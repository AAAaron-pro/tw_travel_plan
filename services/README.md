# 外部資料與閘道串接層（`services/`）

- **專屬維護角色**：**路線情報員**
- **用途**：封裝 Cloudflare Worker（TDX Token / 海象 / 開停航 KV 快取）串接、靜態 JSON 預抓腳本，以及向自架 **主機** 閘道發送請求與 10 秒逾時／HTTP 429 靜默退回機制。
- **邊界提醒**：禁止在前端程式碼放入 TDX `Client Secret` 或中央氣象署 API Key；所有從 **主機** 回傳的資料進入引擎前必須經過 `schema/trip.ts` 的 Zod 驗證。

## 目錄結構

- `services/proxy-worker/`：Cloudflare Worker + KV 共用快取代理（`/api/health`、`/api/weather`、`/api/marine`、`/api/air`、`/api/rail-live`）
- `services/scripts/`：TDX 慢速靜態同步（請求間隔 `>= 15000ms` 與 429 退避）、5 區校對初稿產生器、政府辦公日曆表同步
- `services/ai-client/`：自架主機雙任務客戶端（`parseNaturalQuery`、`fetchAiSummary`）與 Zod 安全降級

## Cloudflare Worker 部署步驟（`services/proxy-worker/`）

> 注意：因團隊鎖定根目錄 `package.json` 與 `package-lock.json`，請使用 `npx wrangler` 執行，不要在專案內安裝 `wrangler` 套件。

1. **登入 Cloudflare 帳號**
   ```bash
   cd services/proxy-worker
   npx wrangler login
   ```
2. **建立 KV Namespace 並設定 `wrangler.toml`**
   ```bash
   npx wrangler kv namespace create CACHE_KV
   ```
   將回傳的 32 碼 KV Namespace `id` 填入 `services/proxy-worker/wrangler.toml` 的 `[[kv_namespaces]]` 區塊，並確認 `[vars]` 內的 `ALLOWED_ORIGINS` 包含前端 GitHub Pages 網域（嚴禁使用 `*`）。
3. **部署 Worker 並設定 3 個 Secrets**（切勿把金鑰寫入程式碼或提交進 Git）
   ```bash
   npx wrangler deploy
   npx wrangler secret put TDX_CLIENT_ID
   npx wrangler secret put TDX_CLIENT_SECRET
   npx wrangler secret put CWA_API_KEY
   ```
4. **驗證上線端點與 KV 快取**
   ```bash
   # 健康檢查
   curl "https://<your-worker>.workers.dev/api/health"

   # 天氣＋潮汐＋海象風險（KV 3 小時；第二次呼叫 source 會變為 cache）
   curl -H "Origin: https://aaaaron-pro.github.io" \
     "https://<your-worker>.workers.dev/api/weather?region=penghu"

   # 離島海運（吃 region 參數；TDX 查無資料或異常時自動回傳 data/ferry-fallback.json）
   curl -H "Origin: https://aaaaron-pro.github.io" \
     "https://<your-worker>.workers.dev/api/marine?region=xiaoliuqiu"

   # 國內線即時航班（機場代碼採白名單：TSA, MZG, KNH, LZN 等）
   curl -H "Origin: https://aaaaron-pro.github.io" \
     "https://<your-worker>.workers.dev/api/air?airport=MZG"

   # 雙鐵即時動態（hsr / tra 車站代碼採白名單）
   curl -H "Origin: https://aaaaron-pro.github.io" \
     "https://<your-worker>.workers.dev/api/rail-live?mode=hsr&station=1000"
   ```

## 網站自己的天氣端點（`functions/api/weather.ts`）

網站只用到天氣，所以由 Cloudflare Pages 專案直接提供 `/api/weather`，程式沿用 `services/proxy-worker/`，推到 `main` 就跟著網站一起部署，不必另外部署 Worker。Pages 專案的 Settings 要有：

- KV 綁定 `CACHE_KV`（氣象資料快取 3 小時）
- 密鑰 `CWA_API_KEY`（中央氣象署授權碼，類型選 Secret）
- 環境變數 `VITE_LIVE_DATA_URL` = `https://tw-travel-plan.pages.dev`

少了密鑰會回 503，網站只是不顯示天氣。上面那個獨立 Worker 只剩舊網址在用。

前端讀取的網址是 `VITE_LIVE_DATA_URL`（公開網址，不是金鑰），設在 Cloudflare Pages 專案的環境變數；舊網址用的那份在 `.github/workflows/deploy.yml`；本機沒設定時不顯示天氣。
