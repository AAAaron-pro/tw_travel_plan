# 漸進式反問客製化與三層資料池計畫書（v4 修訂版）

> [!IMPORTANT]
> 開工前請先讀 `AGENTS.md` 與 `.agents/skills/tw-trip-contract/SKILL.md`，依任務逐項執行。本計畫一律**向下相容擴充**，不改壞現有合約與已完成的計價基礎。
>
> **v4 相對 v3 的主要修正**
> 1. Google Places 改成只長期保存 place ID，經緯度最多快取 30 天，其他欄位不落地（v3 的「SQLite 永久快取」違反 Google Maps Platform 條款）。
> 2. 查店家、網頁搜尋移到 Cloudflare Worker（`services/worker/`），金鑰放 Worker Secrets，不再依賴自家主機開機；主機（或之後的 Workers AI）只負責潤飾問句。
> 3. 費用控管改成兩層：Google Cloud 主控台配額是真正的硬上限，Worker 計數只是提早切換的軟上限；並註明 Places API 必須綁卡開計費。
> 4. 靜態資料池用類別推估的價位一律標「估計」，與有來源的價格分開；補上 OSM 與政府開放資料的授權標示。
> 5. 拿掉 DuckDuckGo（沒有正式 API），第 3 層只用 Tavily。
> 6. 合約修正：選項值依 `fieldKey` 做型別檢查、補上 `group` 選項、必去點上限 3 個且分「庫內 ID／庫外完整資料」、配平卡改用總額＋分身分拆帳。
> 7. Task 4 依賴的 `engine/planner.ts` 只存在於 PR #6，改列為前置任務，不再寫成四線平行。
> 8. 「85% 命中」改為目標值，上線後實測；第六節進度更新（PR #1 已合併，計畫書改由 Cloudflare Pages 連 Git 發布）。

**目標**：解決「在地景點、美食價位資訊不足」與「旅客一開始講得太模糊」兩個缺口。旅客只要先給粗略想法，或挑 1～3 個必去景點（含高消費體驗或私房新店），系統用 2～3 輪選項卡補齊條件；超支時由引擎算出幾個「保住必去點」的取捨方案（例如住平價民宿、空檔排免費景點，換來保住高單價體驗），排出貼合喜好又不超支的行程。

**架構**：
- **供給端（三層資料池）**
  - 第 1 層：離線整合政府開放資料與 OpenStreetMap，做成約 1,500 筆帶標籤的靜態資料池，0 成本、不需連線。
  - 第 2 層：Cloudflare Worker 代查 Google Places API，最小欄位遮罩，只長期保存 place ID。
  - 第 3 層：Worker 代查 Tavily 網頁搜尋，抽出有來源網址的套裝活動價格；查不到就交給反問卡問旅客。
- **需求端**：`engine/` 用確定性規則算出資訊缺口與 2～3 張預算取捨方案卡；問句可選擇交給語言模型潤飾，模型不可用時直接用規則版題卡。

**技術**：`TypeScript (strict)`、`Zod`、`React 19`、`Cloudflare Workers + KV`、`Google Places API (New)`、`Tavily Search API`、`Vitest`；問句潤飾沿用 `FastAPI` 閘道，或改用 Workers AI（待決定，見第七節）。

---

## 一、需求與預設假設

### 1. 核心範圍
- **必去景點（1～3 個）**：旅客從資料池勾選，或用口語點名 1～3 個最想去的景點／付費體驗；排程與預算配平時這些點鎖定不刪。
- **三層資料池**：補足 TDX 缺少的餐廳小吃、商業體驗價格與公休日。
- **2～3 輪反問選項卡**：不逼旅客一次填完整張表單，也不做沒有上限的聊天。每輪依「最影響金額與動線的缺口」出 1～3 張選項卡，觸控熱區至少 44px，並提供「其他幫我配，直接看行程」略過鈕。
- **超支時的取捨方案**：「交通＋必去高消費點＋原住宿」超過預算時，`engine/` 算出 2～3 張方案卡讓旅客挑；預算低於最低可行花費時，直接列出最低門檻。
- **不做的事**：
  - 不讓模型憑記憶編造店家地址、營業時間、票價或折扣數字。
  - 前端不放任何 API 金鑰。
  - 不要求任何人的電腦 24 小時開機，網站才能用。

### 2. 費用、條款與安全
- **Google Places 費用控管（兩層）**：
  - Places API 必須在 Google Cloud 專案**綁卡開啟計費**才能用；「0 元」只能靠額度控管做到，不是平台保證。
  - **硬上限**：在 Google Cloud 主控台為 Places API 設定每日請求配額，再加一個預算警示。這是唯一真正擋得住的上限。
  - **軟上限**：Worker 在 KV 記錄當月呼叫次數，到 `GOOGLE_PLACES_MONTHLY_SOFT_LIMIT` 就改走第 3 層與反問卡。KV 不是原子計數，同時多人查詢時可能少算，所以它只負責提早切換，不能當硬上限。
  - 營業時間、價位等級屬於較高的計費等級。上限數字要先到 Google 官方定價頁確認該等級的免費額度再設定，不在本文件寫死。
- **Google Places 快取規則**（依 Google Maps Platform 政策）：
  - place ID 可以無限期保存。
  - 經緯度最多快取 30 個連續日曆天，KV 設 `expirationTtl` 29 天留緩衝。
  - 店名、營業時間、價位等級等其他欄位**不存進 KV 或任何資料庫**，每次需要時用 place ID 重新查（Place Details，同樣用最小欄位遮罩）。
  - 不可用 Google 資料衍生新內容，例如不能拿 Google 的經緯度做區域範圍分析。
- **Google 資料的標示**：不在 Google 地圖上顯示 Places 資料時，要在同一個區塊內標示「Google Maps」（不翻譯、不換行、加 `translate="no"`），並用框線或底色把它跟其他資料分開。
- **最小欄位遮罩**：Text Search 只取 `places.id,places.displayName,places.location,places.regularOpeningHours,places.priceLevel,places.googleMapsUri`，不抓評論、照片。
- **金鑰位置**：Google 與 Tavily 金鑰只放在 Worker Secrets（`wrangler secret put` 或 Cloudflare 後台），不進 repo、不進前端、不放任何人的電腦。
- **離線降級**：Worker 或模型逾時（10 秒）、回 `HTTP 429` 或額度用完時，前端退回「靜態資料池＋規則版反問卡＋確定性預算配平」，核心流程照樣能用。

---

## 二、決策紀錄

| 決策項目 | 定案做法 | 曾考慮的替代方案 | 理由 |
| :--- | :--- | :--- | :--- |
| 反問互動形式 | 選項卡，2～3 輪定案；規則出題，模型潤飾（選用） | 自由多輪聊天；純前端固定精靈 | 手機點選比打字順手；限制回合數；模型不可用也能照常運作。 |
| 必去景點來源 | 資料池勾選＋口語點名＋Worker 查庫外新店 | 只能勾庫內；旅客自己填名稱與金額 | 庫內點有精準座標與公休資料，庫外點保留彈性。 |
| 外部資料放哪 | **Cloudflare Worker**（`services/worker/`） | v3：放在自家主機閘道 | 查店家不需要模型；Worker 不用開電腦、金鑰集中在 Secrets，也符合 `services/` 原本的 Worker＋KV 規劃。 |
| Google 快取 | 只長期存 place ID；經緯度 ≤ 30 天；其他欄位即查即用 | v3：SQLite 永久快取全部欄位 | 依 Google Maps Platform 政策，其他欄位沒有快取例外。 |
| 第 3 層搜尋 | 只用 Tavily | Tavily＋DuckDuckGo | DuckDuckGo 沒有正式搜尋 API，爬蟲套件不穩且有條款風險。 |
| 超支處理 | 引擎算 2～3 張「保住必去點」方案卡讓旅客挑 | 固定順序硬砍住宿；預算比例滑桿 | 「住便宜一點換浮潛和海鮮大餐」是個人取捨，算出明確差價讓旅客一鍵決定。 |

---

## 三、架構圖

```mermaid
flowchart TD
    U["旅客輸入粗略想法／挑 1~3 個必去點"] --> R1["第 1 層：靜態資料池（約 1,500 筆，前端直接讀）"]
    R1 -->|"庫內命中"| GAP["缺口分析與確定性預算試算（engine/）"]
    R1 -->|"庫外私房店／新景點"| W["Cloudflare Worker：POST /api/resolve-spot"]

    W -->|"KV 有 place ID"| PD["Place Details（最小欄位，即查即用）"]
    W -->|"KV 沒有且未達軟上限"| GP["第 2 層：Places Text Search（最小欄位）"]
    GP -->|"只存 place ID；經緯度 TTL 29 天"| KV["Workers KV"]
    W -->|"沒有價格或已達軟上限"| WS["第 3 層：Tavily 搜尋，只採用原文出現的價格＋來源網址"]
    PD --> GAP
    GP --> GAP
    WS --> GAP

    GAP -->|"缺硬條件／缺空檔風格／庫外點缺價格"| Q["規則出題 2~3 輪（模型潤飾為選用）"]
    Q -->|"旅客點選選項卡"| GAP
    GAP -->|"總價超預算"| B["引擎試算 2~3 張保住必去點的方案卡"]
    B -->|"旅客選定方案"| FINAL["完整 TripPlanResult（含分帳、地圖、雨備、匯出）"]
    GAP -->|"預算內且條件齊全"| FINAL
```

---

## 四、合約擴充設計（`schema/trip.ts`）

所有新欄位對既有 `TripInput`、`CuratedSpot` 都是**選填或列舉擴充**，舊的 mock 資料不改也要通過驗證。以下程式碼已在本 repo 用 Zod 4 實際編譯並測過行為。

```typescript
// 1. 景點風格標籤
export const SpotTagSchema = z.enum([
  'seafood',          // 在地海鮮
  'night_market',     // 夜市銅板小吃
  'ocean_view',       // 看海沙灘
  'nature_walk',      // 步道自然景觀
  'culture_history',  // 古蹟老街博物館
  'paid_experience',  // 高單價體驗（浮潛、賞鯨、SUP、湯屋等）
  'indoor_ac',        // 室內冷氣／雨備
  'easy_walk',        // 少走路（長輩幼兒友善）
  'free_spot',        // 免費景點
]);
export type SpotTag = z.infer<typeof SpotTagSchema>;

// 2. 價格來源：介面依此決定要不要標「估計」
export const PriceSourceSchema = z.enum([
  'curated',               // 人工整理（缺省值，相容舊資料）
  'official',              // 官方公告票價
  'estimated_by_category', // 依類別推估，介面必須標「估計」
  'google_price_level',    // 由 Google 價位等級換算的區間，介面標「約」並附 Google Maps 標示
  'web_search',            // 網頁原文出現的價格，必附 priceSourceUrl
  'user_input',            // 旅客在反問卡自己選的價位
]);

// 3. CuratedSpotSchema 擴充（全部選填）
//   source: 列舉加上 'gov_open' | 'osm' | 'google_places' | 'web_search' | 'user_input'
//   tags?: SpotTag[]
//   priceSource?: PriceSource      // 缺省視為 'curated'
//   priceSourceUrl?: HttpUrl       // priceSource 為 'official' 或 'web_search' 時必填（用 superRefine 檢查）
//   hoursVerified?: boolean        // 庫外點沒有營業時段資料時設 false，closedDays 留空，審核器提醒「營業時間未確認」
//   googlePlaceId?: string         // 只有這個 Google 欄位可以長期保存

// 4. 必去點：庫內只存 ID，庫外才帶完整資料
export const MustVisitRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('library'), spotId: z.string().min(1) }),
  z.object({ kind: z.literal('external'), spot: CuratedSpotSchema }),
]);

// TripInputSchema 新增：
//   mustVisit: z.array(MustVisitRefSchema).max(3).optional()
//   preferredTags: z.array(SpotTagSchema).min(1).optional()

// 5. 反問選項：value 的型別跟著 fieldKey 走
const ClarificationOptionBase = {
  optionId: z.string().min(1),
  label: z.string().min(1),               // 例：「銅板小吃（每人 150 元內）」
  description: z.string().min(1).optional(),
};
const option = <K extends string, V extends z.ZodType>(fieldKey: K, value: V) =>
  z.object({ ...ClarificationOptionBase, fieldKey: z.literal(fieldKey), value });

export const ClarificationOptionSchema = z.discriminatedUnion('fieldKey', [
  option('origin', OriginRegionSchema),
  option('destination', RegionCodeSchema),
  option('startDate', calendarDateSchema('出發日期格式須為 YYYY-MM-DD')),
  option('days', TripInputSchema.shape.days),
  option('group', IdentityCountsSchema),
  option('budgetPerPersonTwd', TripInputSchema.shape.budgetPerPersonTwd),
  option('lodgingTier', LodgingTierSchema),
  option('preferredTransport', TripInputSchema.shape.preferredTransport),
  option('pace', TripInputSchema.shape.pace),
  option('preferredTags', z.array(SpotTagSchema).min(1)),
  // 庫外點缺價格時用：引擎把答案寫回該點的 estimatedCostTwd，priceSource 設為 'user_input'
  option('spotCost', z.object({ spotId: z.string().min(1), estimatedCostTwd: z.number().int().min(0) })),
]);

export const ClarificationQuestionSchema = z.object({
  questionId: z.string().min(1),
  round: z.number().int().min(1).max(3),
  kind: z.enum(['missing_core', 'spot_price_tier', 'style_preference']),
  prompt: z.string().min(1).max(120),     // 台灣日常口語
  multiSelect: z.boolean(),
  targetSpotId: z.string().min(1).optional(),
  options: z.array(ClarificationOptionSchema).min(2).max(5),
});
export type ClarificationQuestion = z.infer<typeof ClarificationQuestionSchema>;

// 6. 預算取捨方案卡：用總額＋分身分拆帳，避免有小孩、長輩時「每人」有歧義
export const BudgetTradeoffOptionSchema = z.object({
  optionId: z.string().min(1),
  title: z.string().min(1),               // 例：「住平價民宿＋空檔排免費看海點」
  summary: z.string().min(1),             // 由引擎用模板產生，數字來自下列欄位
  projectedTotalTwd: z.number().int().min(0),
  savedTotalTwd: z.number().int().min(0),
  projectedPerIdentity: z.array(IdentityCostShareSchema).min(1),
  fitsBudget: z.boolean(),
  keptMustVisitIds: z.array(z.string().min(1)),
  patch: z.object({
    lodgingTier: LodgingTierSchema.optional(),
    preferredTransport: TripInputSchema.shape.preferredTransport.optional(),
    startDate: calendarDateSchema('建議日期格式須為 YYYY-MM-DD').optional(),
    preferFreeSideSpots: z.boolean().optional(),
  }),
});
export type BudgetTradeoffOption = z.infer<typeof BudgetTradeoffOptionSchema>;

export const BudgetTradeoffProposalSchema = z.object({
  isOverBudget: z.boolean(),
  currentProjectedTotalTwd: z.number().int().min(0),
  budgetTotalTwd: z.number().int().min(0),           // 換算方式須與 BudgetBreakdown.isOverBudget 相同
  // 最低可行花費 = 最便宜可行交通 + 必去點消費 + 平價住宿（一日遊為 0），其餘時段全排 0 元景點
  minimumFeasibleTotalTwd: z.number().int().min(0),
  belowPhysicalFloor: z.boolean(),
  options: z.array(BudgetTradeoffOptionSchema).max(3),
});
export type BudgetTradeoffProposal = z.infer<typeof BudgetTradeoffProposalSchema>;
```

---

## 五、分工與任務

所有任務遵守 `.github/CODEOWNERS` 與分支前綴規定；非 `feat/ui-`、`feat/fare-engine-`、`feat/route-intel-`、`feat/arch-` 開頭的分支，CI 會直接失敗。非架構師分支不可改 `schema/`、`gateway/` 與根目錄 `package.json`。

### Task 0（前置）：拆分並對齊 PR #6
- **負責**：PR #6 作者，依目錄拆給各角色。
- **內容**：
  - 依審查意見把 PR #6 拆成 `feat/fare-engine-*`（`engine/`）、`feat/route-intel-*`（`services/`、`data/`）、`feat/ui-*`（`src/`）三個分支。
  - 改用新版欄位：`disabled`＋`disabledCompanion`、`offshoreResidentCount`，並補上 `roundingRemainderTwd`。
  - 三項檢查全綠才合併。
- **為什麼是前置**：Task 2 要沿用 `data/curated/` 的景點、Task 4 要改 `engine/planner.ts`，這些目前都只存在於 PR #6，main 上的 `engine/`、`data/curated/` 只有 README。

### Task 1：【架構師】擴充合約與測試
- **分支**：`feat/arch-v3-progressive-contract`
- **檔案**：`schema/trip.ts`、`schema/mockTripData.ts`、`schema/trip.test.ts`、`tsconfig*.json`

**Step 1：先寫會失敗的測試（`schema/trip.test.ts`）**
- 舊 mock 不改仍通過。
- `mustVisit` 第 4 個被拒；`{ kind: 'external', spot: {} }` 被拒。
- `fieldKey: 'days'` 配字串 `value` 被拒；`fieldKey: 'spotCost'` 配 `{ spotId, estimatedCostTwd }` 通過。
- `priceSource: 'web_search'` 缺 `priceSourceUrl` 被拒。
- 取捨方案範例：

```typescript
it('預算取捨方案用總額＋分身分拆帳，且舊版資料仍通過', () => {
  const proposal = BudgetTradeoffProposalSchema.parse({
    isOverBudget: true,
    currentProjectedTotalTwd: 17800,
    budgetTotalTwd: 14000,
    minimumFeasibleTotalTwd: 12400,
    belowPhysicalFloor: false,
    options: [
      {
        optionId: 'downgrade-lodging-free-spots',
        title: '改住平價民宿＋空檔配免費海灘老街',
        summary: '保住七美浮潛，住宿改平價並搭配免費海景與銅板小吃，兩人合計 13,500 元',
        projectedTotalTwd: 13500,
        savedTotalTwd: 4300,
        projectedPerIdentity: [
          { identity: 'adult', count: 2, transportPerPersonTwd: 3200, lodgingPerPersonTwd: 1800,
            activityPerPersonTwd: 1750, totalPerPersonTwd: 6750, appliedDiscounts: [] },
        ],
        fitsBudget: true,
        keptMustVisitIds: ['penghu-qimei-snorkel'],
        patch: { lodgingTier: 'budget', preferFreeSideSpots: true },
      },
    ],
  });
  expect(proposal.options[0].fitsBudget).toBe(true);
});
```

**Step 2**：跑 `npx vitest run schema/trip.test.ts`，確認紅燈（`BudgetTradeoffProposalSchema is not defined`）。

**Step 3**：依第四節擴充 `schema/trip.ts`，在 `schema/mockTripData.ts` 為精選景點補上示範 `tags`。根目錄 `tsconfig` 排除 `services/worker/`，Worker 用它自己的型別設定，避免根目錄 typecheck 要求安裝 Workers 型別。

**Step 4**：跑 `npm run typecheck`、`npx vitest run`、`npm run build`，全綠才發 PR。

### Task 2：【路線情報員】第 1 層靜態資料池
- **分支**：`feat/route-intel-spot-pool`（只改 `services/`、`data/`）
- **檔案**：`services/scripts/build-spot-pool.ts`、`data/static/spots-pool.json`、`data/static/ATTRIBUTION.md`

**Step 1：多源整合（`services/scripts/build-spot-pool.ts`）**
1. TDX 觀光 V2.1（請求間隔 ≥ 15 秒，含 HTTP 429 退避重試）。
2. 政府資料開放平台：國家森林遊樂區門票、博物館休館日與票價、全台觀光夜市清單。
3. OpenStreetMap Overpass：各旅遊區有中文 `name`，且有 `opening_hours` 或標籤較完整的 `amenity=restaurant|cafe|marketplace`、海灘、步道。

**Step 2：確定性分類規則**
- 名稱或描述含「浮潛／潛水／賞鯨／SUP／遊艇／包船／飛行傘／湯屋」→ `paid_experience`，價格依項目對照表填入，標 `estimated_by_category`。
- 夜市攤商、小吃、冰店、豆花、牛肉湯 → `night_market` 或 `seafood`，預設 100～250 元，標 `estimated_by_category`。
- 海灘、步道、老街、公園、觀景台且沒有門票字樣 → `free_spot`，`estimatedCostTwd = 0`。
- 博物館、美術館、室內展館、百貨、水族館 → `isIndoor = true`，加 `indoor_ac`。
- 有官方票價的標 `official` 並附 `priceSourceUrl`；**不可把推估值寫成 `official`**。

**Step 3：驗證與授權**
- 輸出前用 `z.array(CuratedSpotSchema).parse()` 全量驗證，寫入 `data/static/spots-pool.json`。
- `ATTRIBUTION.md` 註明 OSM（ODbL，衍生資料庫須以相同授權分享）與政府資料開放授權條款；介面頁尾的來源標示由 Task 5 處理。
- 跑 `npm run typecheck`、`npx vitest run services/`，並用 `git diff --stat origin/main` 確認只動到 `services/`、`data/`。

### Task 3：【路線情報員】Worker 查點服務（第 2、3 層）
- **分支**：`feat/route-intel-spot-resolver`（只改 `services/`）
- **檔案**：`services/worker/`（自帶 `package.json`、`wrangler.toml`、原始碼與測試）、`services/spotResolverClient.ts`、`services/__tests__/spotResolverClient.test.ts`

**Step 1：`POST /api/resolve-spot`**
- 先查 KV 有沒有這個查詢（店名＋地區正規化後）的 place ID：
  - 有：用 Place Details 即時取欄位。
  - 沒有，且未達軟上限：打 Text Search（`https://places.googleapis.com/v1/places:searchText`，`regionCode: "TW"`、`languageCode: "zh-TW"`），只把 place ID（不過期）與經緯度（TTL 29 天）寫進 KV。
- 欄位換算（只在當次請求中使用，不落地）：
  - `regularOpeningHours.periods` → 推算每週固定公休日填入 `closedDays`；沒有營業時段資料時 `closedDays = []`、`hoursVerified = false`。
  - `priceLevel` → `estimatedCostTwd`：`INEXPENSIVE` 150、`MODERATE` 500、`EXPENSIVE` 1,200、`VERY_EXPENSIVE` 2,000，`priceSource: 'google_price_level'`。
- 套裝體驗沒有價格，或已達軟上限：改查 Tavily（`https://api.tavily.com/search`，沒設金鑰就略過），只採用原文片段裡逐字出現的新台幣數字，並附來源網址。
- 仍沒有價格：回 `needsPriceTier: true`，交給反問卡。

**Step 2：部署與安全**
- 金鑰用 Worker Secrets；CORS 只允許網站正式網域。
- 用 Cloudflare Workers 連 Git 部署，根目錄設 `services/worker`。跟計畫書網站同一套流程，不需 GitHub Actions 權杖，也不動根目錄依賴檔。

**Step 3：前端 `searchAndResolveSpot(keyword, region)`（`services/spotResolverClient.ts`）**
1. 先在本地模糊比對：`data/curated/` 優先，其次 `data/static/spots-pool.json`。
2. 本地找不到，再呼叫 Worker（10 秒逾時）；回傳 `needsPriceTier: true` 時一併帶回反問訊號。
3. Worker 逾時或回 `429/502` 時，靜默回傳本地同區、同標籤的候選清單，不跳錯誤視窗。

**Step 4：測試**（全部用假的 fetch，不連外網）
- 同一店名＋地區查第二次，不再呼叫 Text Search。
- 達軟上限時不呼叫 Google，改走 Tavily 或回 `needsPriceTier`。
- 只有 place ID 與經緯度被寫入 KV，且經緯度有 TTL。
- 送出的 Header 含最小 `X-Goog-FieldMask`；`priceLevel` 換算正確。
- Tavily 原文找不到數字時回 `needsPriceTier`。

### Task 4：【優惠精算師】必去點鎖定、出題器與預算配平
- **分支**：`feat/fare-engine-progressive-budget`（只改 `engine/`），**在 Task 0 合併後開工**
- **檔案**：`engine/clarifier.ts`、`engine/budgetBalancer.ts`、`engine/planner.ts`、`engine/__tests__/progressivePlanner.test.ts`

**Step 1：出題器 `buildClarificationQuestions(partialInput, unresolvedSpots, regionSpotPool)`**
- **優先 1（庫外點缺價格）**：出 `spot_price_tier` 題卡，選項為免費 0 元／銅板小吃 150 元／聚餐或體驗 600 元／高單價大餐或活動 1,200 元，選項用 `spotCost`。
- **優先 2（缺高影響硬條件）**：缺 `origin`、`startDate`（決定平假日房價差）、`days` 或 `group` 時，挑最關鍵的 2 題出單選卡。
- **優先 3（空檔風格）**：必去點佔不到總時段一半且 `preferredTags` 為空時，統計當地資料池數量最多的 4 種標籤，出 1 張可複選的風格卡。
- 每輪最多 3 題，最多 3 輪；第 3 輪後不再追問，未填欄位套用預設值（`pace: 'balanced'`、`lodgingTier: 'standard'`）。

**Step 2：配平 `proposeBudgetTradeoffs(input, candidateSpots, holidays)`**
1. 鎖定 `mustVisit`，不得從行程剔除，先算目前設定下的總花費與分身分拆帳。
2. 未超支：回傳 `isOverBudget: false, options: []`。
3. 超支時平行試算，只收真的能省錢的方案：
   - **方案 A（省住宿＋配免費／銅板順路點）**：`lodgingTier` 降為 `budget`，非必去時段只挑 `estimatedCostTwd <= 150` 或 `free_spot` 的順路點。
   - **方案 B（省長途交通）**：目的地可搭船或台鐵時（如澎湖飛機改布袋船、本島高鐵改台鐵），試算改搭平價運具、住宿等級不變的總價。
   - **方案 C（挪平日）**：跨週五、六或連假時，結合既有 `weekdayShiftSavingHint` 試算挪到平日出發的總價。
4. 算出 `minimumFeasibleTotalTwd`；連這個數字都超過預算時設 `belowPhysicalFloor = true`。
5. 分身分拆帳沿用現有的身分優惠與尾差規則。

**Step 3：必去點優先排程（`engine/planner.ts`）**
- 先依各點的公休日與地理位置，把必去點分配到不同天的主時段；再依 `preferredTags` 與剩餘預算補滿順路景點與用餐點。

**Step 4：測試**
1. 每人預算 6,500 元、台北去澎湖 3 天、必去七美浮潛（1,200 元）＋海鮮餐（900 元），原選標準住宿超支 → 產出「改平價民宿」方案，且保住兩個必去點。
2. 每人預算 1,200 元、台北飛澎湖 3 天＋浮潛 → `belowPhysicalFloor === true`，回傳正確最低門檻且不崩潰。
3. 套用任何方案後，`Σ(count × totalPerPersonTwd) + roundingRemainderTwd === discountedTotalTwd` 依然成立。
- 跑 `npx vitest run engine/` 與 `npm run typecheck`。

### Task 5：【介面設計師】反問選項卡與方案卡介面
- **分支**：`feat/ui-progressive-customizer`（只改 `src/`）
- **檔案**：`src/components/QuickAnchorPicker.tsx`、`src/components/ClarificationCards.tsx`、`src/components/BudgetTradeoffCards.tsx`、`src/App.tsx`、`src/__tests__/progressiveFlow.test.tsx`（開頭加 `// @vitest-environment jsdom`）

**Step 1：快速入口（`QuickAnchorPicker.tsx`）**
- 首屏只放「一句話說你想怎麼玩（或選目的地＋預算）」＋「挑 1～3 個最想去的點」，每個點顯示價格標籤（`免費`、`約 150 元`、`高消費體驗 1,200 元`），並可搜尋庫外店家。
- 保留「直接填完整表單」切換鈕。

**Step 2：反問選項卡（`ClarificationCards.tsx`）**
- Warm Tactile 單層平鋪（`#f4f4f0` 底、`#ffffff` 面、1px `#e2e1db` 分隔線），不用巢狀卡片與原始 Emoji，圖示一律 `lucide-react` 1.5px。
- 選項熱區 ≥ 44px × 44px、間距 ≥ 8px；標示進度（例：「細節確認 1 / 2」），附「其他幫我配，直接看行程」略過鈕。

**Step 3：方案卡（`BudgetTradeoffCards.tsx`）**
- 金額一律 `tabular-nums`；每張卡顯示總額與各身分金額、保住了哪些必去點、調整了哪一項（住宿改平價／改搭船／挪平日）。點一下就套用 `patch`。
- `belowPhysicalFloor === true` 時，用口語說明最低可行金額明細，提供「把預算調到 X 元」與「重新挑必去點」兩顆按鈕。

**Step 4：價格與來源標示**
- `estimated_by_category` 標「估計」、`google_price_level` 標「約」；`hoursVerified === false` 時標「營業時間未確認」。
- Google 來源的區塊加「Google Maps」標示並與其他內容分隔；`web_search` 附來源連結；頁尾標示 OSM 與政府開放資料來源。

**Step 5：測試**
- `jsdom` 元件測試：Worker 與模型都離線時，退回規則題卡並順利產出行程。
- 跑 `npm run typecheck`、`npx vitest run`、`npm run build`。

### 選用：【架構師】問句潤飾
- **分支**：`feat/arch-rephrase-questions`
- **內容**：
  - 提供 `POST /api/rephrase-questions`，把規則題卡改寫成自然口語。
  - 沿用 `find_ungrounded_numbers`：模型改動任何金額或數字，就退回原始題目。
  - 測試：模型輸出選項裡不存在的金額時，回傳原題。
- **前提**：等第七節第 1 點決定由誰跑模型後再做；沒做也不影響其他任務。

---

## 六、推進順序

目前狀態：PR #1～#5、#7～#9 已合併；計畫書網站已改由 Cloudflare Pages 連 Git 發布；PR #6 已留審查意見，等作者拆分。

1. **同時開始**：Task 0（PR #6 拆分）與 Task 1（合約）。
2. **Task 1 合併後**：Task 2、Task 3、Task 5 平行進行。Task 5 可先用 mock 資料開發。
3. **Task 0 合併後**：Task 4 開工。
4. **合流實測**：
   - 線上模式：查庫外新店、低預算保高消費點。
   - 離線模式：只靠靜態資料池、規則反問與配平。
   - 兩種模式都要順利產出行程。
5. **上線後一個月**：用 Worker 呼叫次數回推靜態資料池的實際命中率（目標 85%，非保證），再決定要不要擴充資料池或調整軟上限。

---

## 七、待決定事項

1. **問句潤飾由誰跑模型**：自家主機的 Ollama（要開機），或改用 Cloudflare Workers AI（不用開機，要重寫閘道並重測準確度），或不做（規則題卡照樣可用）。
   - **已決定（2026-12-18）**：先不做。
2. **Google 來源資料能否進匯出檔與 localStorage**：Google 條款對其他欄位沒有快取例外。Task 5 做行程匯出前要先決定：匯出時是否只保留 place ID＋`googleMapsUri` 連結，不寫入店名、營業時間等欄位。
   - **已決定（2026-12-18）**：第 2 層先不接 Google Places，查不到的必去點直接走反問卡，本項暫不適用。
3. **Google 免費額度數字**：營業時間、價位等級屬於哪個計費等級、每月免費額度多少，以 Google 官方定價頁為準，確認後再設定主控台配額與 `GOOGLE_PLACES_MONTHLY_SOFT_LIMIT`。
   - **已決定（2026-12-18）**：同上，暫不適用。
4. **Tavily 結果能快取多久**：依 Tavily 服務條款決定 KV 的 TTL；確認前不快取搜尋結果。
5. **價位對照數字**：反問卡的 0／150／600／1,200 元與 `priceLevel` 換算表是初始值，上線後依實際行情由優惠精算師調整。
