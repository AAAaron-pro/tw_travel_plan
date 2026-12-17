import { lazy, Suspense, useEffect, useState } from 'react';
import {
  Compass,
  List,
  Loader2,
  Map as MapIcon,
  MapPin,
  SlidersHorizontal,
} from 'lucide-react';
import {
  MOCK_TRIP_PLANS,
  mockPenghuTripPlan,
  mockTainanTripPlan,
} from '../schema/mockTripData';
import type { TripInput, TripPlanResult } from '../schema/trip';
import { BudgetOverview } from './components/BudgetOverview';
import { DayTimeline } from './components/DayTimeline';
import { NaturalLanguageBar } from './components/NaturalLanguageBar';
import { PrintSheet } from './components/PrintSheet';
import { SurveyWizard } from './components/SurveyWizard';
import { TakeawayToolbar } from './components/TakeawayToolbar';
import { defaultGatewayClient } from './lib/gatewayClient';
import {
  engineMutations,
  getDefaultFutureStartDate,
  sanitizeGroupCounts,
} from './lib/engineAdapter';
import {
  defaultShareClient,
  loadActivePlanCache,
  saveActivePlanCache,
  savePlanToOfflineList,
} from './lib/takeaway';
import type {
  GatewayClient,
  ParsedPartialTripInput,
  ShareClient,
  TripMutationHandlers,
} from './types/mutations';

// 動態載入國土測繪中心 WMTS + Leaflet 地圖，避免阻塞首屏載入
const LazyTaiwanMap = lazy(() => import('./components/TaiwanMap'));

export interface AppProps {
  mutations?: TripMutationHandlers;
  gatewayClient?: GatewayClient;
  shareClient?: ShareClient;
  initialView?: 'survey' | 'dashboard';
  initialPlan?: TripPlanResult;
  initialDegraded?: boolean;
}

export function App({
  mutations = engineMutations,
  gatewayClient = defaultGatewayClient,
  shareClient = defaultShareClient,
  initialView = 'survey',
  initialPlan,
  initialDegraded = false,
}: AppProps = {}) {
  const [plan, setPlan] = useState<TripPlanResult>(() => {
    if (initialPlan) return structuredClone(initialPlan);
    const cached = loadActivePlanCache();
    return cached ?? structuredClone(mockPenghuTripPlan);
  });

  const [draftInput, setDraftInput] = useState<TripInput>(() => {
    if (initialPlan) {
      return structuredClone(initialPlan.input);
    }
    const baseInput = structuredClone(mockPenghuTripPlan.input);
    return {
      ...baseInput,
      startDate: getDefaultFutureStartDate(7),
    };
  });
  const [viewMode, setViewMode] = useState<'survey' | 'dashboard'>(initialView);
  const [surveyStep, setSurveyStep] = useState<1 | 2 | 3>(1);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [modePreference, setModePreference] =
    useState<'ai_assisted' | 'rule_only'>('rule_only');

  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(1);
  const [mobilePanel, setMobilePanel] = useState<'list' | 'map'>('list');
  const [highlightedStopId, setHighlightedStopId] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [isReadOnlyShare, setIsReadOnlyShare] = useState<boolean>(false);

  // 若網址帶有 ?share= 或 ?snapshot=，自動載入旅伴分享的唯讀行程並切換至結果頁
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.search) return;
    let cancelled = false;
    shareClient.loadSharedPlan(window.location.search).then((shared) => {
      if (cancelled || !shared) return;
      setPlan(shared);
      setDraftInput(structuredClone(shared.input));
      setSelectedDayIndex(1);
      setIsReadOnlyShare(true);
      setViewMode('dashboard');
    });
    return () => {
      cancelled = true;
    };
  }, [shareClient]);

  // 自動把目前排好的行程快取至 localStorage 支援離線重開
  useEffect(() => {
    if (!isReadOnlyShare) {
      saveActivePlanCache(plan);
    }
  }, [plan, isReadOnlyShare]);

  const activeDay =
    plan.days.find((d) => d.dayIndex === selectedDayIndex) ?? plan.days[0];

  const applyPriceFeedback = (
    actionLabel: string,
    prevTotal: number,
    nextTotal: number
  ) => {
    const diff = nextTotal - prevTotal;
    if (diff === 0) {
      setFeedbackMessage(
        `${actionLabel}，全團優惠後總計維持 NT$ ${nextTotal.toLocaleString('zh-TW')}。`
      );
    } else if (diff < 0) {
      setFeedbackMessage(
        `${actionLabel}，全團總計更新為 NT$ ${nextTotal.toLocaleString('zh-TW')}（再省 NT$ ${Math.abs(diff).toLocaleString('zh-TW')}）。`
      );
    } else {
      setFeedbackMessage(
        `${actionLabel}，全團總計更新為 NT$ ${nextTotal.toLocaleString('zh-TW')}（+NT$ ${diff.toLocaleString('zh-TW')}）。`
      );
    }
  };

  const handleApplyParsedFromGateway = (
    parsed: ParsedPartialTripInput,
    nextMissing: string[]
  ) => {
    setDraftInput((prev) => {
      const mergedGroup = parsed.group
        ? sanitizeGroupCounts({
            adult: parsed.group.adult ?? prev.group.adult,
            collegeStudent: parsed.group.collegeStudent ?? prev.group.collegeStudent,
            senior65Plus: parsed.group.senior65Plus ?? prev.group.senior65Plus,
            child3To12: parsed.group.child3To12 ?? prev.group.child3To12,
            infantUnder3: parsed.group.infantUnder3 ?? prev.group.infantUnder3,
            disabled: parsed.group.disabled ?? prev.group.disabled,
            disabledCompanion:
              parsed.group.disabledCompanion ?? prev.group.disabledCompanion,
            offshoreResidentCount:
              parsed.group.offshoreResidentCount ?? prev.group.offshoreResidentCount,
          })
        : prev.group;

      return {
        ...prev,
        origin: parsed.origin ?? prev.origin,
        destination: parsed.destination ?? prev.destination,
        startDate: parsed.startDate ?? prev.startDate,
        days: parsed.days ?? prev.days,
        budgetPerPersonTwd: parsed.budgetPerPersonTwd ?? prev.budgetPerPersonTwd,
        lodgingTier: parsed.lodgingTier ?? prev.lodgingTier,
        roomCount: parsed.roomCount ?? prev.roomCount,
        group: mergedGroup,
        passes: parsed.passes
          ? {
              seniorCardCounty:
                parsed.passes.seniorCardCounty ?? prev.passes.seniorCardCounty,
              tpassRegion: parsed.passes.tpassRegion ?? prev.passes.tpassRegion,
            }
          : prev.passes,
        preferredTransport:
          parsed.preferredTransport && parsed.preferredTransport.length > 0
            ? parsed.preferredTransport
            : prev.preferredTransport,
        pace: parsed.pace ?? prev.pace,
        avoidRainOutdoor: parsed.avoidRainOutdoor ?? prev.avoidRainOutdoor,
      };
    });

    setMissingFields(nextMissing);
    if (nextMissing.length > 0) {
      const first = nextMissing[0];
      if (first === 'group') {
        setSurveyStep(2);
      } else if (first === 'preferredTransport' || first === 'pace') {
        setSurveyStep(3);
      } else {
        setSurveyStep(1);
      }
    }
  };

  const handleFormChange = (nextInput: TripInput, clearedField?: string) => {
    setDraftInput(nextInput);
    if (clearedField && missingFields.includes(clearedField)) {
      setMissingFields((prev) => prev.filter((f) => f !== clearedField));
    }
  };

  const handleSubmitSurvey = async (validInput: TripInput) => {
    const generated = await mutations.generatePlan(validInput, {
      modeUsed: modePreference,
    });
    setPlan(generated);
    setSelectedDayIndex(1);
    setIsReadOnlyShare(false);
    setFeedbackMessage(null);
    setViewMode('dashboard');
  };

  const handleLoadTemplate = (template: TripPlanResult) => {
    const cloned = structuredClone(template);
    setPlan(cloned);
    setDraftInput(structuredClone(cloned.input));
    setSelectedDayIndex(1);
    setIsReadOnlyShare(false);
    setFeedbackMessage(null);
    setViewMode('dashboard');
  };

  const handleReplaceStop = (dayIndex: number, stopId: string) => {
    const prevTotal = plan.budget.discountedTotalTwd;
    const nextPlan = mutations.replaceStop(plan, dayIndex, stopId);
    const updatedStop = nextPlan.days
      .find((d) => d.dayIndex === dayIndex)
      ?.stops.find((s) => s.stopId === stopId);
    setPlan(nextPlan);
    setHighlightedStopId(stopId);
    applyPriceFeedback(
      updatedStop ? `已換成順路點「${updatedStop.spot.name}」` : '已更換順路景點',
      prevTotal,
      nextPlan.budget.discountedTotalTwd
    );
  };

  const handleMoveStop = (
    dayIndex: number,
    stopId: string,
    direction: 'up' | 'down'
  ) => {
    const nextPlan = mutations.moveStop(plan, dayIndex, stopId, direction);
    setPlan(nextPlan);
    setHighlightedStopId(stopId);
    setFeedbackMessage(
      direction === 'up' ? '已將景點順序往前調動。' : '已將景點順序往後調動。'
    );
  };

  const handleRemoveStop = (dayIndex: number, stopId: string) => {
    const prevTotal = plan.budget.discountedTotalTwd;
    const nextPlan = mutations.removeStop(plan, dayIndex, stopId);
    setPlan(nextPlan);
    setHighlightedStopId(null);
    applyPriceFeedback(
      '已移除所選景點',
      prevTotal,
      nextPlan.budget.discountedTotalTwd
    );
  };

  const handleToggleStopRainBackup = (dayIndex: number, stopId: string) => {
    const prevTotal = plan.budget.discountedTotalTwd;
    const nextPlan = mutations.toggleStopRainBackup(plan, dayIndex, stopId);
    const updatedStop = nextPlan.days
      .find((d) => d.dayIndex === dayIndex)
      ?.stops.find((s) => s.stopId === stopId);
    setPlan(nextPlan);
    setHighlightedStopId(stopId);
    applyPriceFeedback(
      updatedStop?.isUsingBackup
        ? `已切換至室內雨備「${updatedStop.spot.name}」`
        : `已切回原訂景點「${updatedStop?.spot.name ?? ''}」`,
      prevTotal,
      nextPlan.budget.discountedTotalTwd
    );
  };

  const handleToggleDayRainBackup = (dayIndex: number, enableBackup: boolean) => {
    const prevTotal = plan.budget.discountedTotalTwd;
    const nextPlan = mutations.toggleDayRainBackup(plan, dayIndex, enableBackup);
    setPlan(nextPlan);
    applyPriceFeedback(
      enableBackup ? `第 ${dayIndex} 天已一鍵切換為室內雨備` : `第 ${dayIndex} 天已切回原訂戶外行程`,
      prevTotal,
      nextPlan.budget.discountedTotalTwd
    );
  };

  const handleApplyWeekdayShift = (suggestedDate: string) => {
    const prevTotal = plan.budget.discountedTotalTwd;
    const nextPlan = mutations.applyWeekdayShift(plan, suggestedDate);
    setPlan(nextPlan);
    setDraftInput(structuredClone(nextPlan.input));
    applyPriceFeedback(
      `已改為平日 ${suggestedDate} 出發`,
      prevTotal,
      nextPlan.budget.discountedTotalTwd
    );
  };

  const handleCopySharedToLocal = () => {
    savePlanToOfflineList(plan, '旅伴分享副本（可自由微調）');
    saveActivePlanCache(plan);
    setIsReadOnlyShare(false);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    setFeedbackMessage('已複製一份副本到你的裝置！現在可以自由替換景點、調順序或切換雨備。');
  };

  return (
    <div
      className="min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      style={{ paddingBottom: 'calc(28px + env(safe-area-inset-bottom))' }}
    >
      {/* 頂部導覽列（列印時隱藏） */}
      <header className="no-print border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--accent-primary)]">
              <Compass size={22} strokeWidth={1.5} aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
                台灣國內與離島旅遊規劃
              </h1>
              <p className="text-xs text-[var(--text-secondary)] sm:text-sm">
                雙鐵航班對時 · 同團混搭優惠精算 · 海象室內雨備一鍵切
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={viewMode === 'survey'}
              onClick={() => setViewMode('survey')}
              className={`tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border px-3.5 py-2 text-xs font-semibold sm:text-sm ${
                viewMode === 'survey'
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <SlidersHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>填寫旅遊條件</span>
            </button>

            <button
              type="button"
              aria-pressed={viewMode === 'dashboard'}
              onClick={() => setViewMode('dashboard')}
              className={`tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border px-3.5 py-2 text-xs font-semibold sm:text-sm ${
                viewMode === 'dashboard'
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <MapPin size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>行程與分帳結果</span>
            </button>

            <div
              role="group"
              aria-label="快速套用範本行程"
              className="flex flex-wrap items-center gap-2"
            >
              {MOCK_TRIP_PLANS.map((sample) => {
                const isPenghu = sample.input.destination === 'penghu';
                const label = isPenghu ? '澎湖 3 天範本' : '台南 2 天範本';
                return (
                  <button
                    key={sample.input.destination}
                    type="button"
                    onClick={() =>
                      handleLoadTemplate(isPenghu ? mockPenghuTripPlan : mockTainanTripPlan)
                    }
                    className="tactile-btn tabular-nums inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </header>

      {/* 螢幕主內容區（列印時切換為潔淨 PrintSheet） */}
      <main className="no-print mx-auto max-w-6xl px-4 pt-5 sm:px-6">
        {viewMode === 'survey' ? (
          <div className="mx-auto flex max-w-4xl flex-col gap-5">
            <NaturalLanguageBar
              gatewayClient={gatewayClient}
              initialDegraded={initialDegraded}
              missingFields={missingFields}
              onApplyParsed={handleApplyParsedFromGateway}
              onModeChange={setModePreference}
            />

            <SurveyWizard
              value={draftInput}
              missingFields={missingFields}
              activeStep={surveyStep}
              onStepChange={setSurveyStep}
              onChange={handleFormChange}
              onSubmit={handleSubmitSurvey}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {/* 預算總覽 + 150 字導讀 + 改平日建議 + AA 分帳抽屜 */}
            <BudgetOverview
              plan={plan}
              isReadOnlyShare={isReadOnlyShare}
              onApplyWeekdayShift={handleApplyWeekdayShift}
            />

            {/* 外帶工具列：Google Maps 路線、.ics、列印、離線收藏、Firestore 免登入唯讀分享 */}
            <TakeawayToolbar
              plan={plan}
              activeDay={activeDay}
              shareClient={shareClient}
              isReadOnlyShare={isReadOnlyShare}
              onLoadSavedPlan={(savedPlan) => {
                setPlan(savedPlan);
                setDraftInput(structuredClone(savedPlan.input));
                setSelectedDayIndex(1);
                setIsReadOnlyShare(false);
                setFeedbackMessage('已載入離線收藏行程！');
              }}
              onCopySharedToLocal={handleCopySharedToLocal}
            />

            {/* 手機與直向平板（< 1024px）「列表 / 地圖」切換器，避免地圖擠壓閱讀空間 */}
            <div
              role="group"
              aria-label="行動版列表與地圖檢視切換"
              className="flex items-center gap-2 lg:hidden"
            >
              <button
                type="button"
                aria-pressed={mobilePanel === 'list'}
                onClick={() => setMobilePanel('list')}
                className={`tactile-btn flex flex-1 items-center justify-center gap-2 rounded-[var(--radius-control)] border px-4 py-2.5 text-sm font-semibold ${
                  mobilePanel === 'list'
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                }`}
              >
                <List size={17} strokeWidth={1.5} aria-hidden="true" />
                <span>時間軸列表</span>
              </button>

              <button
                type="button"
                aria-pressed={mobilePanel === 'map'}
                onClick={() => setMobilePanel('map')}
                className={`tactile-btn flex flex-1 items-center justify-center gap-2 rounded-[var(--radius-control)] border px-4 py-2.5 text-sm font-semibold ${
                  mobilePanel === 'map'
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                }`}
              >
                <MapIcon size={17} strokeWidth={1.5} aria-hidden="true" />
                <span>路線地圖</span>
              </button>
            </div>

            {/* 平板橫向與桌機（>= 1024px）採左時間軸＋右地圖並列雙欄 */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              <div
                className={`lg:col-span-7 ${
                  mobilePanel === 'map' ? 'hidden lg:block' : 'block'
                }`}
              >
                <DayTimeline
                  days={plan.days}
                  activeDay={activeDay}
                  highlightedStopId={highlightedStopId}
                  feedbackMessage={feedbackMessage}
                  isReadOnlyShare={isReadOnlyShare}
                  onSelectDay={(dayIdx) => {
                    setSelectedDayIndex(dayIdx);
                    setHighlightedStopId(null);
                  }}
                  onFocusStop={setHighlightedStopId}
                  onReplaceStop={handleReplaceStop}
                  onMoveStop={handleMoveStop}
                  onRemoveStop={handleRemoveStop}
                  onToggleStopRainBackup={handleToggleStopRainBackup}
                  onToggleDayRainBackup={handleToggleDayRainBackup}
                />
              </div>

              <aside
                aria-label="互動路線地圖欄"
                className={`lg:sticky lg:top-5 lg:col-span-5 ${
                  mobilePanel === 'list' ? 'hidden lg:block' : 'block'
                }`}
              >
                <Suspense
                  fallback={
                    <div className="flex h-[360px] items-center justify-center gap-2 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-sm text-[var(--text-secondary)] lg:h-[520px]">
                      <Loader2
                        size={18}
                        strokeWidth={1.5}
                        className="animate-spin text-[var(--accent-primary)]"
                        aria-hidden="true"
                      />
                      <span>載入內政部國土測繪中心電子地圖中…</span>
                    </div>
                  }
                >
                  <LazyTaiwanMap
                    day={activeDay}
                    highlightedStopId={highlightedStopId}
                    onSelectStop={(stopId) => {
                      setHighlightedStopId(stopId);
                      setMobilePanel('list');
                    }}
                  />
                </Suspense>
              </aside>
            </div>
          </div>
        )}
      </main>

      {/* 列印專用全展開行程單 */}
      <PrintSheet plan={plan} />
    </div>
  );
}

export default App;
