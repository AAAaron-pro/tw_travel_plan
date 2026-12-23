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

## 體驗活動出處標示（`experiences.ts`，148 筆）

手作教室、水上活動、刺激體驗與私人展館，2026-12-22 逐家開店家網站、預約頁或觀光單位頁面查證。原本 180 筆，找不到近期營業證據、暫停中或體驗已停的 37 筆移除，另補 5 筆。

- 每筆都附 `sourceUrl`；價格出自店家或政府頁面的標 `official`（101 筆），其他頁面的標 `web_search`（11 筆），都附 `priceSourceUrl`；查不到的標估價（36 筆），`tips` 會寫明。
- `tips` 最後一行寫查證結果：87 筆有 2026 年的營業紀錄；其餘網頁還在，但沒看到 2026 年的日期，會請使用者先聯絡。
- `minPeople` 是要自己湊滿的人數（跟別人併團的不填），`openMonths` 是有開的月份；湊不滿或當月沒開就不自動排。
- 店家網頁有標位置的用店家的，其他用地址查自 OpenStreetMap Nominatim（**© OpenStreetMap contributors**，ODbL 1.0）；只查得到路段或村里的，`tips` 會寫「地圖位置是大概」。
- 說明文字自行撰寫，沒有抄錄來源頁，也沒有收錄 Klook、KKday 的內容。
- 沒有打電話確認是否營業，`hoursVerified` 一律是 `false`。
- `isActivity: true` 的只有使用者選了對應玩法才會自動排，一天最多一個；水上活動只在 4～10 月自動排。
- 展覽不存進資料庫：`src/lib/exhibitions.ts` 直接讀[文化部展覽資訊](https://cloud.culture.tw/)，只列行程當天有展的。

## 在地店家與逛街清單（`local_picks.json`，1,397 筆店家、62 區逛街清單）

政府名單裡沒有的餐廳、小吃、咖啡店、甜點、書店、選物店、小酒吧和私房景點，2026-12-23 逐家開網頁查證，由 `services/scripts/local-picks.ts` 轉成 `CuratedSpot`（`isLocalPick: true`）後併進 `data/regions/`。花蓮、台東有 304 筆是團隊自己挑的私房清單。

- 分類、挑店和查證規則在 [LOCAL_PICKS_RULES.md](LOCAL_PICKS_RULES.md)，交件前先跑 `services/scripts/check-local-picks.ts`。
- 每筆都附 `sources`；`why` 是看過網頁後自己寫的一句話，沒有抄錄原文，也不存 Google 評分或評論。
- 座標取自 Overture Maps 地點資料（CDLA Permissive 2.0／Apache 2.0），少數查自 OpenStreetMap Nominatim（ODbL 1.0，**© OpenStreetMap contributors**）；查不到座標的不收，不估。
- 只有 496 筆查得到營業時間（`openHours`）。其餘的吃喝店家依介紹給一個保守的 `planHours`（早餐店 6～11 點、宵夜 18～23 點等），只給排程抓順序，畫面不顯示；公休日沒查到的 892 筆，店家和室內景點會在 `tips` 寫明。
- 要溯溪、涉水、封閉中或有通行管制的點不收。
- `guides` 是老街、花市、商圈「裡面可以逛」的清單，掛在對應景點的 `highlights`。下午才開或早上就收的商圈加 `planHours`（照 `bestTime` 估的，只給排程抓順序）；景點自己有 `openHours` 時不套用。
- 改完這個檔要重跑 `build-all-regions.ts`，`services/scripts/local-picks.test.ts` 會檢查有沒有漏。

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
   - 來源：`https://overpass-api.de/api/interpreter`／`https://maps.mail.ru/osm/tools/overpass/api/interpreter`（部分地區備援使用既有 `data/static/spots-pool.json` 內之真實 OSM 紀錄）
   - 授權條款：**Open Database License（ODbL）1.0** — **© OpenStreetMap contributors**（<https://www.openstreetmap.org/copyright>）
   - **衍生資料庫同授權聲明（Share-Alike）**：凡包含 OpenStreetMap 資料之衍生資料庫（即本專案 `data/regions/*.json` 及重製／整合後之景點資料集），對外釋出時須同樣依 **ODbL 1.0** 授權條款釋出，並保留 **© OpenStreetMap contributors** 出處標示。
   - 標示：`source: 'osm'`
   - 說明：OSM 紀錄多無門票價格與完整營業時間，價格採分類估計（`priceSource: 'estimated_by_category'`）、`hoursVerified: false`。

## 熱門程度分數（`popularity`）計算公式

`CuratedSpot.popularity` 為 **0–100 整數**，由 `services/scripts/tag-classifier.ts` 的 `computeSpotPopularity()` 依**可驗證的原始資料欄位訊號**確定性計算，不硬編碼地標名稱、不憑主觀印象給分；並於 `engine/planner.ts` 取代舊版 `sourceTier()` 作為同分排序依據（無 `popularity` 欄位時自動回退舊來源層級）。

1. **基礎分（依來源與分類）**：
   - 手工精選（`curated`／`tdx_v2`）：**80**
   - 非精選餐飲（`category === 'food'`）：**20**
   - 交通部觀光署景點（`tourism`）：**50**
   - 農業部休閒農場（`moa_farm`）：**42**
   - OpenStreetMap 景點（`osm`）：**35**
   - 文化部文化資產（`boch`）：國定古蹟（`1.1.1`）**36**、縣市定古蹟（`1.1.*`）**28**、歷史建築 **22**；名稱含 `墓／碑／塚／塔／宗祠／家廟／公廳／牌坊／祖厝` 且非 `博物館／紀念館／公園／老街` 者 **-10**。
2. **跨來源交叉驗證加成（最強客觀訊號）**：
   - 被 2 個以上來源同時收錄（去重合併後 `crossSourceCount >= 2`）：**+12**
   - 同點於 OSM 具 `wikidata` 或 `wikipedia` 標記：**+12**
   - 同點於文資局屬國定古蹟（`1.1.1`）：**+8**
3. **觀光署結構化類別訊號**：
   - 含 `[10 溫泉, 16 國家森林遊樂區, 20 主題樂園, 22 老街, 23 鐵道]`：**+10**
   - 否則含 `[2 林業文化園區, 3 古蹟, 5 博物館, 6 商圈老街, 11/12 風景海岸, 24 生態瀑布]`：**+6**
   - 否則含 `[14 觀光工廠]`：**+2**（避免填表最完整的商業工廠壓過自然與文化地標）
4. **欄位完整度加分（上限 +12）**：
   - 圖片 ≥ 3 張（`+4`）或 ≥ 2 張（`+2`）、有交通資訊（`+3`）、有停車／設施（`+2`）、有獨立官網（`+4`）、簡介 ≥ 150 字（`+4`）或 ≥ 40 字（`+2`）、開放時間已驗證（`+3`）、有官方票價／費用說明（`+2`）；合計封頂 **+12**。
5. **OSM 顯著性與標籤豐富度**：
   - OSM 自身具 `wikidata` 或 `wikipedia`：**+18**
   - OSM `tourism` 為 `attraction／museum／theme_park／zoo／aquarium`：**+8**；`viewpoint`：**+5**
   - 標籤數 ≥ 4（`+4`）或 ≥ 2（`+2`）
6. **範圍裁切**：`Math.max(0, Math.min(100, Math.round(score)))`。

## 品質過濾與去重規則

- **無真名店家過濾**：`isGenericUnnamedSpot()` 排除僅含類別字之名稱（如 `咖啡廳`、`牛肉麵店`、`小吃店`、`早餐店`、`觀景台`、`涼亭`）；只剝除明確「縣市：」或「縣市＋空白」前綴，避免誤刪「羅東觀光夜市」「泰安溫泉區」等地標。
- **非景點機構過濾**：`isNonAttractionEntity()` 排除社區發展協會、一般農會／漁會、銀行／分行、公所／政府機關／警消／醫院／郵局、有限公司等；具備古蹟／歷史建築／博物館／州廳／日式宿舍等明確觀光價值者保留。
- **嚴格飲食標籤**：僅 `category === 'food'` 的項目可標註 `meal`、`street_food`、`afternoon_tea`。
- **正規化去重與訊號合併**：`isCrossSourceDuplicate()` 先做 NFKC 正規化、去括號附註與縣市／離島前綴（如「朝日溫泉（世界級海底溫泉）」與「綠島朝日溫泉」），並搭配「150m 內名稱 bigram 相似度 ≥ 0.45」或「25m 內同類別」判斷，合併時保留優先序高者並把跨來源訊號累加至 `popularity`。
