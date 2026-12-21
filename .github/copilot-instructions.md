# GitHub Copilot / 編輯器團隊協作指引

請務必同時遵循專案根目錄 `AGENTS.md` 與 `.agents/skills/tw-trip-contract/SKILL.md`：

- **先通報優先事項**：開工前照 `AGENTS.md` 第 0 節，讀最新 `main` 上 `docs/plans/progress.html` 的「一、先做這些」，把使用者角色負責的 P0、P1 告訴他再開工。

- **目錄隔離**：依目前任務所屬角色（架構師／路線情報員／優惠精算師／介面設計師），只修改該角色允許的目錄（`schema/`、`services/`＋`data/`、`engine/`、`src/`），嚴禁未協調修改共用 `schema/trip.ts` 或他人目錄。
- **依賴鎖定**：已預裝 `leaflet`、`react-leaflet`、`zod`、`lucide-react`、`vite-plugin-pwa`、`jsdom`、`@testing-library/react`、`@testing-library/dom`；非架構師分支不可改動 `package.json` 與 `package-lock.json`。
- **Git 流程**：倉庫已啟用 `protect-main`，禁止建議或執行直推 `main` 或 `--force`；一律開 `feat/<角色>-<主題>` 分支並發起 Pull Request。
- **前端規範**：配色由介面設計師決定（推薦參考 Warm Tactile `#f4f4f0`／深赭 `#b45309`），文字對底色至少 4.5:1（亮赭 `#d97706` 不能當按鈕底色）、零巢狀、禁用原始 Emoji 改用 `lucide-react` SVG、`tabular-nums`、`44px` 觸控熱區，以及自然台灣繁體中文口語。
- **合併前檢查**：送出 PR 前確認 `npm run typecheck`、`npx vitest run`、`npm run build` 全數通過。
