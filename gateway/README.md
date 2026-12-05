# 自架推論主機雙任務 FastAPI 閘道（`gateway/`）

- **專屬維護角色**：**架構師**（部署於自架 **主機**）
- **架構定位**：提供 `POST /api/parse-input`（口語轉 `TripInput` JSON + `missingFields`）與 `POST /api/summarize`（依據確定性計算結果產出 <= 150 字台灣口語導讀）。不開放多輪自由聊天，也不讓小模型編造時刻、票價與折扣。

## 安全與連線規範

1. **Ollama 僅限本機迴路存取**：預設連線 `http://127.0.0.1:11434`（模型 `qwen3.5:4b`、`options.num_ctx=4096`），啟動時會驗證主機名稱僅能為 `127.0.0.1`、`localhost` 或 `::1`，嚴禁對外網暴露 `11434` Port。
2. **併發保護與佇列上限**：`ConcurrencyGuard` 強制 `Semaphore(1)` 單一推理併發＋最多 3 筆排隊等待，第 5 筆同時連線會立即回傳 `HTTP 429` JSON，讓前端無縫退回純表單與確定性引擎。排隊超過 5 秒也視同排隊滿（429）；輪到時若旅客已離線就略過推論。
   - **導讀防捏造**：請求一律帶 `think: false`，並移除 `<think>` 文字；導讀超過 150 字時切在最後一個句號。導讀裡只要出現輸入 JSON 沒有的數字，整段作廢回 `502`，前端改用規則版文案。
3. **單一 IP 滑動視窗限流與輸入上限**：預設每 IP 每 60 秒最多 20 次請求（超過回傳 `HTTP 429` + `Retry-After`）；`POST /api/parse-input` 限制 500 字以內。`TRUST_PROXY_HEADERS` 預設為 `true`：只有來自本機（`127.0.0.1`／`::1`）的連線（也就是 cloudflared）才會改讀 `CF-Connecting-IP` 當旅客 IP，外部直連無法偽造；若沒有走 cloudflared 想關掉，設 `TRUST_PROXY_HEADERS=false`。
4. **環境變數控制 CORS**：透過 `CORS_ORIGINS`（逗號分隔）注入允許的前端網域（如 GitHub Pages 網域 `https://<your-org-or-user>.github.io` 與本機開發網域），明確禁止萬用字元 `*`。
5. **Cloudflare Turnstile（預留規格、本階段未實作）**：目前程式碼尚未啟用 Turnstile 驗證；未來正式上線若遇到高頻自動化流量，可於 `POST /api/*` 前置加入 Turnstile Token 驗證中介層。

## 本機啟動與測試指令

```bash
# 安裝依賴
pip install -r gateway/requirements.txt

# 啟動閘道（僅監聽本機，搭配 cloudflared 走 HTTPS 對外提供服務）
CORS_ORIGINS="https://your-account.github.io,http://localhost:5173" \
  uvicorn gateway.main:app --host 127.0.0.1 --port 8000

# 執行單元測試（以 httpx.MockTransport 模擬 127.0.0.1:11434）
pytest gateway/test_main.py -v
```

## 主機首次安裝（Windows，照順序做）

以下指令都在主機的 PowerShell 執行。每裝完一個工具，**開一個新的 PowerShell 視窗**再往下做，新指令才找得到。

1. **確認硬體**：`nvidia-smi` 有顯示 NVIDIA 顯示卡、顯示記憶體 6 GB 以上最理想；沒有獨立顯卡也能跑，但只能用 CPU，回應會慢很多（見第 6 步）。
2. **安裝工具**：
   ```powershell
   winget install Git.Git Python.Python.3.12 Ollama.Ollama Cloudflare.cloudflared
   ```
3. **下載模型並試跑**（約 3.3 GB）：
   ```powershell
   ollama pull qwen3.5:4b
   ollama run qwen3.5:4b "用一句話介紹澎湖"
   ollama ps   # PROCESSOR 欄顯示 100% GPU 代表有用到顯示卡
   ```
   Ollama 預設只聽 `127.0.0.1:11434`，**不要**設定 `OLLAMA_HOST=0.0.0.0`，否則模型會直接暴露在網路上。
4. **下載程式碼並安裝閘道依賴**：
   ```powershell
   git clone https://github.com/AAAaron-pro/tw_travel_plan.git
   cd tw_travel_plan
   py -m venv .venv
   .\.venv\Scripts\pip install -r gateway\requirements.txt
   ```
   之後更新程式碼：`git pull`。
5. **啟動閘道**（這個視窗要一直開著）：
   ```powershell
   $env:CORS_ORIGINS = "https://aaaaron-pro.github.io,http://localhost:5173"
   .\.venv\Scripts\uvicorn gateway.main:app --host 127.0.0.1 --port 8000
   ```
6. **測試**（另開一個視窗）：
   ```powershell
   Invoke-RestMethod http://127.0.0.1:8000/health
   Invoke-RestMethod http://127.0.0.1:8000/api/parse-input -Method Post -ContentType "application/json; charset=utf-8" -Body '{"text":"我們4個大人下個月從台北去澎湖玩3天"}'
   ```
   第二個指令若回 `504`（模型逾時），代表模型在這台跑太慢：先在第 5 步啟動前加 `$env:OLLAMA_TIMEOUT_SECONDS = "30"` 再試。
7. **對外開放給前端**（另開一個視窗）：
   ```powershell
   cloudflared tunnel --url http://127.0.0.1:8000
   ```
   畫面會給一個 `https://xxx.trycloudflare.com` 網址，前端就連這個。這個網址每次重開都會變，只適合測試；要固定網址，需要在 Cloudflare 上有自己的網域並建立具名通道。
8. **長時間開著**：Windows 電源設定改成「永不睡眠」。Ollama 開機會自己啟動，閘道（第 5 步）和 cloudflared（第 7 步）重開機後要再手動開。
