import { lazy, Suspense, useEffect, useState } from 'react';
import {
  Bookmark,
  Compass,
  List,
  Loader2,
  Map as MapIcon,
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
import {
  engineMutations,
  getDefaultFutureStartDate,
  sanitizeGroupCounts,
} from './lib/engineAdapter';
import { defaultGatewayClient } from './lib/gatewayClient';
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
  const [isTakeawaySheetOpen, setIsTakeawaySheetOpen] = useState<boolean>(false);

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
    setMobilePanel('list');
    setViewMode('dashboard');
  };

  const handleLoadTemplate = (template: TripPlanResult) => {
    const cloned = structuredClone(template);
    setPlan(cloned);
    setDraftInput(structuredClone(cloned.input));
    setSelectedDayIndex(1);
    setIsReadOnlyShare(false);
    setFeedbackMessage(null);
    setMobilePanel('list');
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
      enableBackup
        ? `第 ${dayIndex} 天已一鍵切換為室內雨備`
        : `第 ${dayIndex} 天已切回原訂戶外行程`,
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
    setFeedbackMessage(
      '已複製一份副本到你的裝置！現在可以自由替換景點、調順序或切換雨備。'
    );
  };

  return (
    <div
      className="min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      style={{ paddingBottom: 'calc(76px + env(safe-area-inset-bottom))' }}
    >
      {/* 頂部純白高不透明度黏性導覽（不透出下方殘影、極簡底線文字導覽） */}
      <header className="no-print sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-2.5 sm:px-6 lg:px-10">
          <div className="flex items-center gap-3">
            <Compass
              size={20}
              strokeWidth={1.5}
              className="shrink-0 text-[var(--text-primary)]"
              aria-hidden="true"
            />
            <h1 className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)] sm:text-base">
              台灣<span className="hidden sm:inline">國內與離島</span>旅遊規劃
            </h1>
          </div>

          {/* 桌機／橫向平板中央極簡底線導覽（零膠囊） */}
          <nav
            aria-label="主畫面模式切換"
            className="hidden items-center gap-7 lg:flex"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'survey'}
              onClick={() => setViewMode('survey')}
              className="editorial-tab inline-flex items-center gap-1.5 text-sm"
            >
              <SlidersHorizontal size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>填寫旅遊條件</span>
            </button>

            <button
              type="button"
              aria-pressed={viewMode === 'dashboard'}
              onClick={() => setViewMode('dashboard')}
              className="editorial-tab inline-flex items-center gap-1.5 text-sm"
            >
              <List size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>行程與分帳結果</span>
            </button>
          </nav>

          {/* 範本快選（純文字動作，零膠囊外框） */}
          <div
            role="group"
            aria-label="快速套用範本行程"
            className="flex items-center gap-3"
          >
            {MOCK_TRIP_PLANS.map((sample) => {
              const isPenghu = sample.input.destination === 'penghu';
              const label = isPenghu ? '澎湖 3 天範本' : '台南 2 天範本';
              return (
                <button
                  key={sample.input.destination}
                  type="button"
                  onClick={() =>
                    handleLoadTemplate(
                      isPenghu ? mockPenghuTripPlan : mockTainanTripPlan
                    )
                  }
                  className="tactile-btn tabular-nums inline-flex items-center px-1 text-xs font-medium text-[var(--text-secondary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--text-primary)]"
                >
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <main className="no-print">
        {viewMode === 'survey' ? (
          <div className="mx-auto flex max-w-4xl flex-col gap-8 px-4 pt-6 sm:px-6 lg:px-8">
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
          <div>
            {/* 全寬開放式純白總覽＋外帶帶（手機地圖模式時收起，讓地圖滿版呈現） */}
            <div className={mobilePanel === 'map' ? 'hidden lg:block' : 'block'}>
              <BudgetOverview
                plan={plan}
                isReadOnlyShare={isReadOnlyShare}
                onApplyWeekdayShift={handleApplyWeekdayShift}
                actionSlot={
                  <TakeawayToolbar
                    plan={plan}
                    activeDay={activeDay}
                    shareClient={shareClient}
                    isReadOnlyShare={isReadOnlyShare}
                    isSheetOpen={isTakeawaySheetOpen}
                    onSheetOpenChange={setIsTakeawaySheetOpen}
                    onLoadSavedPlan={(savedPlan) => {
                      setPlan(savedPlan);
                      setDraftInput(structuredClone(savedPlan.input));
                      setSelectedDayIndex(1);
                      setIsReadOnlyShare(false);
                      setFeedbackMessage('已載入離線收藏行程！');
                    }}
                    onCopySharedToLocal={handleCopySharedToLocal}
                  />
                }
              />
            </div>

            {/* 下方寬敞主工作區（max-w-7xl、寬闊欄距 gap-10） */}
            <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-10 lg:py-9">

              <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start lg:gap-10">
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
                  className={`lg:sticky lg:top-[84px] lg:col-span-5 ${
                    mobilePanel === 'list' ? 'hidden lg:block' : 'block'
                  }`}
                >
                  <Suspense
                    fallback={
                      <div className="flex h-[380px] items-center justify-center gap-2 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-sm text-[var(--text-secondary)] lg:h-[560px]">
                        <Loader2
                          size={18}
                          strokeWidth={1.5}
                          className="animate-spin text-[var(--text-primary)]"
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
          </div>
        )}
      </main>

      {/* 手機與直向平板貼底細線導覽列（移除浮動膠囊氣泡） */}
      <nav
        aria-label="行動版底部導覽列"
        className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <button
          type="button"
          aria-pressed={viewMode === 'survey'}
          onClick={() => setViewMode('survey')}
          className={`tactile-btn flex flex-col items-center justify-center gap-0.5 border-t-2 py-2 text-[11px] font-semibold ${
            viewMode === 'survey'
              ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-muted)]'
          }`}
        >
          <SlidersHorizontal size={18} strokeWidth={1.5} aria-hidden="true" />
          <span>規劃</span>
        </button>

        <button
          type="button"
          aria-pressed={viewMode === 'dashboard' && mobilePanel === 'list'}
          onClick={() => {
            setViewMode('dashboard');
            setMobilePanel('list');
          }}
          className={`tactile-btn flex flex-col items-center justify-center gap-0.5 border-t-2 py-2 text-[11px] font-semibold ${
            viewMode === 'dashboard' && mobilePanel === 'list'
              ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-muted)]'
          }`}
        >
          <List size={18} strokeWidth={1.5} aria-hidden="true" />
          <span>行程</span>
        </button>

        <button
          type="button"
          aria-pressed={viewMode === 'dashboard' && mobilePanel === 'map'}
          onClick={() => {
            setViewMode('dashboard');
            setMobilePanel('map');
          }}
          className={`tactile-btn flex flex-col items-center justify-center gap-0.5 border-t-2 py-2 text-[11px] font-semibold ${
            viewMode === 'dashboard' && mobilePanel === 'map'
              ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-muted)]'
          }`}
        >
          <MapIcon size={18} strokeWidth={1.5} aria-hidden="true" />
          <span>地圖</span>
        </button>

        <button
          type="button"
          aria-pressed={isTakeawaySheetOpen}
          onClick={() => {
            setViewMode('dashboard');
            setIsTakeawaySheetOpen(true);
          }}
          className={`tactile-btn flex flex-col items-center justify-center gap-0.5 border-t-2 py-2 text-[11px] font-semibold ${
            isTakeawaySheetOpen
              ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-muted)]'
          }`}
        >
          <Bookmark size={18} strokeWidth={1.5} aria-hidden="true" />
          <span>收藏</span>
        </button>
      </nav>

      {/* 列印專用全展開行程單 */}
      <PrintSheet plan={plan} />
    </div>
  );
}

export default App;
