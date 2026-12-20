import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Bookmark,
  Compass,
  Info,
  List,
  Map as MapIcon,
  SlidersHorizontal,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import {
  MOCK_TRIP_PLANS,
  mockPenghuTripPlan,
  mockTainanTripPlan,
} from '../schema/mockTripData';
import {
  countTravelers,
  TripInputSchema,
  type TripInput,
  type TripPlanResult,
} from '../schema/trip';
import { BudgetOverview } from './components/BudgetOverview';
import { DayTimeline } from './components/DayTimeline';
import { ItineraryHeaderCard } from './components/ItineraryHeaderCard';
import { MapTabView } from './components/MapTabView';
import { NaturalLanguageBar } from './components/NaturalLanguageBar';
import { PrintSheet } from './components/PrintSheet';
import { SavedTripsModal } from './components/SavedTripsModal';
import { SurveyWizard, type SurveyStep } from './components/SurveyWizard';
import { TakeawayToolbar } from './components/TakeawayToolbar';
import {
  FIELD_FRIENDLY_LABELS,
  ORIGIN_LABELS,
  REGION_LABELS,
} from './constants/labels';
import {
  clampDateToTodayOrLater,
  engineMutations,
  getLocalTodayDateString,
  normalizeTemplateDates,
  sanitizeGroupCounts,
} from './lib/engineAdapter';
import { defaultGatewayClient } from './lib/gatewayClient';
import {
  defaultShareClient,
  deleteSavedPlan,
  loadActivePlanCache,
  loadSavedPlans,
  saveActivePlanCache,
  savePlanToOfflineList,
  type SavedTripEntry,
} from './lib/takeaway';
import type {
  GatewayClient,
  ParsedPartialTripInput,
  ShareClient,
  TripDraftInput,
  TripMutationHandlers,
} from './types/mutations';

function createEmptyCustomDraft(): TripDraftInput {
  return {
    origin: undefined,
    startDate: getLocalTodayDateString(),
    days: 1,
    destination: undefined,
    budgetPerPersonTwd: undefined,
    lodgingTier: undefined,
    roomCount: undefined,
    group: {
      adult: 0,
      collegeStudent: 0,
      senior65Plus: 0,
      child3To12: 0,
      infantUnder3: 0,
      disabled: 0,
      disabledCompanion: 0,
      offshoreResidentCount: 0,
    },
    passes: {
      tpassRegion: 'none',
    },
    preferredTransport: [],
    pace: undefined,
    avoidRainOutdoor: false,
  };
}

const BOTTOM_NAV_HINT_STORAGE_KEY = 'tw_trip_bottom_nav_hint_dismissed_v1';

function createQuickDefaultDraft(): TripDraftInput {
  const baseInput = structuredClone(mockPenghuTripPlan.input);
  return {
    ...baseInput,
    startDate: getLocalTodayDateString(),
  };
}

export type DashboardTab = 'itinerary' | 'budget' | 'map';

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
  const [plan, setPlan] = useState<TripPlanResult | null>(() => {
    if (initialPlan) return structuredClone(initialPlan);
    if (initialView === 'dashboard') {
      return loadActivePlanCache() ?? structuredClone(mockPenghuTripPlan);
    }
    return null;
  });

  const [draftInput, setDraftInput] = useState<TripDraftInput>(() => {
    if (initialPlan) {
      return structuredClone(initialPlan.input);
    }
    return createEmptyCustomDraft();
  });

  const [viewMode, setViewMode] = useState<'survey' | 'dashboard'>(initialView);
  const [surveyStep, setSurveyStep] = useState<SurveyStep>(1);
  const [isQuickBarExpanded, setIsQuickBarExpanded] = useState<boolean>(false);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [quickStatusBanner, setQuickStatusBanner] = useState<string | null>(null);
  const [modePreference, setModePreference] =
    useState<'ai_assisted' | 'rule_only'>('rule_only');

  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(1);
  const [dashboardTab, setDashboardTab] = useState<DashboardTab>('itinerary');
  const [seenNavTabs, setSeenNavTabs] = useState<{
    budget: boolean;
    map: boolean;
  }>({ budget: false, map: false });
  const [hasDismissedNavHint, setHasDismissedNavHint] = useState<boolean>(() => {
    try {
      return (
        typeof window !== 'undefined' &&
        window.localStorage?.getItem(BOTTOM_NAV_HINT_STORAGE_KEY) === '1'
      );
    } catch {
      return false;
    }
  });
  const [highlightedStopId, setHighlightedStopId] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [isReadOnlyShare, setIsReadOnlyShare] = useState<boolean>(false);
  const [savedEntries, setSavedEntries] = useState<SavedTripEntry[]>(() =>
    loadSavedPlans()
  );
  const [isSavedModalOpen, setIsSavedModalOpen] = useState<boolean>(false);
  const [planTransitionId, setPlanTransitionId] = useState<number>(0);

  const appRootRef = useRef<HTMLDivElement | null>(null);
  const activePageKey = viewMode === 'survey' ? 'survey' : `dashboard:${dashboardTab}`;
  const prevNavigationRef = useRef<{ pageKey: string; transitionId: number }>({
    pageKey: activePageKey,
    transitionId: 0,
  });
  const skipNextScrollTopRef = useRef<boolean>(false);

  // 生成／載入行程或切換分頁後，待新畫面完成渲染立即捲回最頂端（首次載入不觸發）
  useEffect(() => {
    const prev = prevNavigationRef.current;
    if (prev.pageKey === activePageKey && prev.transitionId === planTransitionId) {
      return;
    }
    prevNavigationRef.current = {
      pageKey: activePageKey,
      transitionId: planTransitionId,
    };

    if (skipNextScrollTopRef.current) {
      skipNextScrollTopRef.current = false;
      return;
    }

    const resetScrollToTop = () => {
      if (typeof window !== 'undefined') {
        window.scrollTo?.({ top: 0, behavior: 'auto' });
      }
      if (typeof document !== 'undefined') {
        if (document.documentElement) {
          document.documentElement.scrollTop = 0;
        }
        if (document.body) {
          document.body.scrollTop = 0;
        }
      }
      let container: HTMLElement | null = appRootRef.current;
      while (container) {
        if (container.scrollTop > 0) {
          container.scrollTo?.({ top: 0, behavior: 'auto' });
          container.scrollTop = 0;
        }
        container = container.parentElement;
      }
    };

    resetScrollToTop();
    let rafId: number | undefined;
    if (
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function'
    ) {
      rafId = window.requestAnimationFrame(resetScrollToTop);
    }
    return () => {
      if (
        rafId !== undefined &&
        typeof window !== 'undefined' &&
        typeof window.cancelAnimationFrame === 'function'
      ) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [activePageKey, planTransitionId]);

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
    if (plan && !isReadOnlyShare) {
      saveActivePlanCache(plan);
    }
  }, [plan, isReadOnlyShare]);

  const activeDay = plan
    ? (plan.days.find((d) => d.dayIndex === selectedDayIndex) ?? plan.days[0])
    : null;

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
      const quickBase = createQuickDefaultDraft();
      const base: TripDraftInput = {
        ...quickBase,
        ...prev,
        origin:
          prev.origin ?? (nextMissing.includes('origin') ? undefined : quickBase.origin),
        destination: prev.destination ?? quickBase.destination,
        budgetPerPersonTwd: prev.budgetPerPersonTwd ?? quickBase.budgetPerPersonTwd,
        lodgingTier: prev.lodgingTier ?? quickBase.lodgingTier,
        roomCount: prev.roomCount ?? quickBase.roomCount,
        preferredTransport:
          prev.preferredTransport.length > 0
            ? prev.preferredTransport
            : quickBase.preferredTransport,
        pace: prev.pace ?? quickBase.pace,
      };
      const prevTotal = countTravelers(prev.group);
      const zeroGroup = createEmptyCustomDraft().group;
      const mergedGroup = parsed.group
        ? (() => {
            const seed = prevTotal > 0 ? prev.group : zeroGroup;
            const nextGroup = sanitizeGroupCounts({
              adult: parsed.group.adult ?? seed.adult,
              collegeStudent: parsed.group.collegeStudent ?? seed.collegeStudent,
              senior65Plus: parsed.group.senior65Plus ?? seed.senior65Plus,
              child3To12: parsed.group.child3To12 ?? seed.child3To12,
              infantUnder3: parsed.group.infantUnder3 ?? seed.infantUnder3,
              disabled: parsed.group.disabled ?? seed.disabled,
              disabledCompanion:
                parsed.group.disabledCompanion ?? seed.disabledCompanion,
              offshoreResidentCount:
                parsed.group.offshoreResidentCount ?? seed.offshoreResidentCount,
            });
            return countTravelers(nextGroup) === 0 && !nextMissing.includes('group')
              ? quickBase.group
              : nextGroup;
          })()
        : prevTotal > 0
          ? prev.group
          : nextMissing.includes('group')
            ? zeroGroup
            : quickBase.group;

      return {
        ...base,
        origin: parsed.origin ?? base.origin,
        destination: parsed.destination ?? base.destination,
        startDate: clampDateToTodayOrLater(parsed.startDate ?? base.startDate),
        days: parsed.days ?? base.days,
        budgetPerPersonTwd: parsed.budgetPerPersonTwd ?? base.budgetPerPersonTwd,
        lodgingTier: parsed.lodgingTier ?? base.lodgingTier,
        roomCount: parsed.roomCount ?? base.roomCount,
        group: mergedGroup,
        passes: parsed.passes
          ? {
              seniorCardCounty:
                parsed.passes.seniorCardCounty ?? base.passes.seniorCardCounty,
              tpassRegion: parsed.passes.tpassRegion ?? base.passes.tpassRegion,
            }
          : base.passes,
        preferredTransport:
          parsed.preferredTransport && parsed.preferredTransport.length > 0
            ? parsed.preferredTransport
            : base.preferredTransport,
        pace: parsed.pace ?? base.pace,
        avoidRainOutdoor: parsed.avoidRainOutdoor ?? base.avoidRainOutdoor,
      };
    });

    setMissingFields(nextMissing);
    if (nextMissing.length > 0) {
      const first = nextMissing[0];
      if (first === 'group' || first === 'passes') {
        setSurveyStep(2);
      } else if (['budgetPerPersonTwd', 'lodgingTier', 'roomCount'].includes(first)) {
        setSurveyStep(3);
      } else if (first === 'preferredTransport' || first === 'pace') {
        setSurveyStep(4);
      } else {
        setSurveyStep(1);
      }

      const missingNames = nextMissing
        .map((key) => FIELD_FRIENDLY_LABELS[key] ?? key)
        .join('、');
      setQuickStatusBanner(
        `已經幫你帶入聽懂的條件囉！還差「${missingNames}」幫我們在下方標亮處點選補齊即可。`
      );
      setIsQuickBarExpanded(false);
    } else {
      setQuickStatusBanner(null);
    }
  };

  const handleFormChange = (nextInput: TripDraftInput, clearedField?: string) => {
    setDraftInput(nextInput);
    if (clearedField && missingFields.includes(clearedField)) {
      const nextMissing = missingFields.filter((f) => f !== clearedField);
      setMissingFields(nextMissing);
      if (nextMissing.length === 0) {
        setQuickStatusBanner(null);
      }
    }
  };

  const handleQuickGenerate = () => {
    const fallback = createQuickDefaultDraft();
    const candidate: TripInput = {
      ...fallback,
      ...draftInput,
      origin: draftInput.origin ?? fallback.origin!,
      destination: draftInput.destination ?? fallback.destination!,
      startDate: clampDateToTodayOrLater(
        draftInput.startDate || fallback.startDate
      ),
      budgetPerPersonTwd:
        draftInput.budgetPerPersonTwd ?? fallback.budgetPerPersonTwd!,
      lodgingTier: draftInput.lodgingTier ?? fallback.lodgingTier!,
      roomCount: draftInput.roomCount ?? fallback.roomCount,
      group:
        countTravelers(draftInput.group) > 0
          ? draftInput.group
          : fallback.group,
      preferredTransport:
        draftInput.preferredTransport.length > 0
          ? draftInput.preferredTransport
          : fallback.preferredTransport,
      pace: draftInput.pace ?? fallback.pace!,
    };
    const parsed = TripInputSchema.safeParse(candidate);
    if (parsed.success) {
      void handleSubmitSurvey(parsed.data);
    }
  };

  const dismissNavHint = () => {
    setHasDismissedNavHint(true);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage?.setItem(BOTTOM_NAV_HINT_STORAGE_KEY, '1');
      }
    } catch {
      // 忽略無痕模式寫入限制
    }
  };

  const handleSubmitSurvey = async (validInput: TripInput) => {
    const generated = await mutations.generatePlan(validInput, {
      modeUsed: modePreference,
    });
    setPlan(generated);
    setSelectedDayIndex(1);
    setSeenNavTabs({ budget: false, map: false });
    setIsReadOnlyShare(false);
    setFeedbackMessage(null);
    setQuickStatusBanner(null);
    setDashboardTab('itinerary');
    setViewMode('dashboard');
    setPlanTransitionId((prev) => prev + 1);
  };

  const handleLoadTemplate = (template: TripPlanResult) => {
    const cloned = normalizeTemplateDates(template);
    setPlan(cloned);
    setDraftInput(structuredClone(cloned.input));
    setSelectedDayIndex(1);
    setSeenNavTabs({ budget: false, map: false });
    setIsReadOnlyShare(false);
    setFeedbackMessage(null);
    setDashboardTab('itinerary');
    setViewMode('dashboard');
    setPlanTransitionId((prev) => prev + 1);
  };

  const handleReplaceStop = (dayIndex: number, stopId: string) => {
    if (!plan) return;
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
    if (!plan) return;
    const nextPlan = mutations.moveStop(plan, dayIndex, stopId, direction);
    setPlan(nextPlan);
    setHighlightedStopId(stopId);
    setFeedbackMessage(
      direction === 'up' ? '已將景點順序往前調動。' : '已將景點順序往後調動。'
    );
  };

  const handleRemoveStop = (dayIndex: number, stopId: string) => {
    if (!plan) return;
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
    if (!plan) return;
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
    if (!plan) return;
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
    if (!plan) return;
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
    if (!plan) return;
    const nextSaved = savePlanToOfflineList(plan, '旅伴分享副本（可自由微調）');
    setSavedEntries(nextSaved);
    saveActivePlanCache(plan);
    setIsReadOnlyShare(false);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    setFeedbackMessage(
      '已複製一份副本到你的裝置！現在可以自由替換景點、調順序或切換雨備。'
    );
  };

  const handleOpenSavedModal = () => {
    setSavedEntries(loadSavedPlans());
    setIsSavedModalOpen(true);
  };

  const handleOpenSavedTrip = (savedPlan: TripPlanResult) => {
    const cloned = structuredClone(savedPlan);
    setPlan(cloned);
    setDraftInput(structuredClone(cloned.input));
    setSelectedDayIndex(1);
    setSeenNavTabs({ budget: false, map: false });
    setIsReadOnlyShare(false);
    setFeedbackMessage('已載入離線收藏行程！');
    setDashboardTab('itinerary');
    setViewMode('dashboard');
    setPlanTransitionId((prev) => prev + 1);
  };

  const handleViewStopInItinerary = (stopId: string) => {
    setHighlightedStopId(stopId);
    skipNextScrollTopRef.current = true;
    setDashboardTab('itinerary');
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        document
          .getElementById(`stop-card-${stopId}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  };

  const draftTotalPeople = countTravelers(draftInput.group);
  const draftSummaryLabel = `${
    draftInput.origin ? ORIGIN_LABELS[draftInput.origin] : '尚未選擇出發地'
  } → ${
    draftInput.destination ? REGION_LABELS[draftInput.destination] : '尚未選擇目的地'
  } · ${draftInput.startDate} · ${draftInput.days} 天 · ${
    draftTotalPeople === 0 ? '尚未選擇人數' : `共 ${draftTotalPeople} 人`
  }`;

  const isMobileMapTab =
    Boolean(plan) && viewMode === 'dashboard' && dashboardTab === 'map';

  return (
    <div
      ref={appRootRef}
      className="min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      style={{
        paddingBottom: plan
          ? isMobileMapTab
            ? 'calc(72px + env(safe-area-inset-bottom))'
            : 'calc(84px + env(safe-area-inset-bottom))'
          : 'calc(28px + env(safe-area-inset-bottom))',
      }}
    >
      {/* 韓系奶油磨砂黏性導覽列（右側放純粹「收藏」按鈕，排完行程後才呈現結果切換） */}
      <header className="no-print sticky top-0 z-[1200] border-b border-[var(--border-subtle)] bg-[#F9F7F2]/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-10">
          <button
            type="button"
            onClick={() => {
              setViewMode('survey');
              setSurveyStep(1);
              setIsQuickBarExpanded(false);
              setQuickStatusBanner(null);
            }}
            className="tactile-btn inline-flex items-center gap-3 rounded-2xl px-1 text-left"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-primary-deep)]">
              <Compass size={19} strokeWidth={1.5} aria-hidden="true" />
            </span>
            <h1 className="text-[15px] font-semibold tracking-wide text-[var(--text-primary)] sm:text-base">
              台灣<span className="hidden sm:inline">國內與離島</span>旅遊規劃
            </h1>
          </button>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* 桌機／橫向平板雙模式膠囊導覽 */}
            <nav
              aria-label="主畫面模式切換"
              className="hidden items-center gap-2 lg:flex"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'survey'}
                onClick={() => setViewMode('survey')}
                className="editorial-tab inline-flex items-center gap-2 px-4 text-sm"
              >
                <SlidersHorizontal size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>填寫旅遊條件</span>
              </button>

              {plan && (
                <>
                  <button
                    type="button"
                    aria-pressed={viewMode === 'dashboard' && dashboardTab !== 'map'}
                    onClick={() => {
                      setViewMode('dashboard');
                      if (dashboardTab === 'map') {
                        setDashboardTab('itinerary');
                      }
                    }}
                    className="editorial-tab inline-flex items-center gap-2 px-4 text-sm"
                  >
                    <List size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>行程與分帳結果</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={viewMode === 'dashboard' && dashboardTab === 'map'}
                    onClick={() => {
                      setViewMode('dashboard');
                      setDashboardTab('map');
                    }}
                    className="editorial-tab inline-flex items-center gap-2 px-4 text-sm"
                  >
                    <MapIcon size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>路線地圖</span>
                  </button>
                </>
              )}
            </nav>

            {/* 頂部標題列右上角「收藏」小按鈕 */}
            <button
              type="button"
              aria-expanded={isSavedModalOpen}
              aria-haspopup="dialog"
              onClick={handleOpenSavedModal}
              className="tactile-btn tabular-nums inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[#4E6B54] hover:border-[var(--accent-primary)] hover:bg-[#EDF2EE] sm:px-4 sm:text-sm"
            >
              <Bookmark size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>收藏</span>
              {savedEntries.length > 0 && (
                <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#E3ECE4] px-1.5 text-[11px] font-bold text-[#4E6B54]">
                  {savedEntries.length}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="no-print">
        {viewMode === 'survey' || !plan || !activeDay ? (
          <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 pt-5 sm:gap-7 sm:px-6 sm:pt-8">
            {/* 第 2–4 層填寫時收合上方大搜尋欄，改於右上角提供「改用一句話快速填」切換 */}
            {surveyStep > 1 && (
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setIsQuickBarExpanded((prev) => !prev)}
                  className="tactile-btn inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--accent-primary-deep)] hover:border-[var(--accent-primary)] hover:bg-[#EDF2EE]"
                >
                  <Sparkles size={14} strokeWidth={1.5} aria-hidden="true" />
                  <span>
                    {isQuickBarExpanded ? '收起快速輸入' : '改用一句話快速填'}
                  </span>
                </button>
              </div>
            )}

            {/* 極簡俐落上半部：單行置中標題＋單行橢圓搜尋列＋淡暖底範例捷徑 */}
            {(surveyStep === 1 || isQuickBarExpanded) && (
              <div className="flex flex-col gap-3.5 sm:gap-4">
                {surveyStep === 1 && (
                  <h2 className="pt-4 pb-1 text-center text-[28px] font-bold leading-[1.2] tracking-[-0.02em] text-[var(--text-primary)] sm:pt-6 sm:text-[34px] md:text-[38px]">
                    下一站，去哪玩？
                  </h2>
                )}

                <NaturalLanguageBar
                  gatewayClient={gatewayClient}
                  initialDegraded={initialDegraded}
                  missingFields={missingFields}
                  summaryLabel={draftSummaryLabel}
                  onApplyParsed={handleApplyParsedFromGateway}
                  onModeChange={setModePreference}
                  onQuickGenerate={handleQuickGenerate}
                />

                {surveyStep === 1 && (
                  <section
                    aria-label="範例行程快速體驗"
                    className="flex flex-wrap items-center justify-center gap-2 pt-0.5"
                  >
                    <span className="inline-flex items-center gap-1 pr-0.5 text-xs font-medium text-[var(--text-secondary)]">
                      <BookOpen
                        size={14}
                        strokeWidth={1.5}
                        className="text-[var(--accent-primary)]"
                        aria-hidden="true"
                      />
                      <span>試看範例</span>
                    </span>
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
                          className="tactile-btn inline-flex items-center rounded-full border border-transparent bg-[#F0ECE2] px-3.5 py-1.5 text-xs font-medium text-[#3B423B] hover:bg-[#E4ECE6] hover:text-[#3E5944]"
                        >
                          {label}
                        </button>
                      );
                    })}
                  </section>
                )}
              </div>
            )}

            {/* 分隔線銜接下方直接展開之四步驟自訂條件表單 */}
            {surveyStep === 1 && (
              <div className="flex items-center gap-3 pt-2">
                <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  或一步步自訂條件
                </span>
                <div className="h-px flex-1 bg-[var(--border-subtle)]" />
              </div>
            )}

            {quickStatusBanner && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-start gap-2.5 rounded-xl border border-[var(--accent-rose)] bg-[var(--accent-rose-soft)] px-4 py-3 text-sm text-[var(--accent-rose-text)]"
              >
                <Info
                  size={18}
                  strokeWidth={1.5}
                  className="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{quickStatusBanner}</span>
              </div>
            )}

            <SurveyWizard
              value={draftInput}
              missingFields={missingFields}
              activeStep={surveyStep}
              onStepChange={(next) => {
                setSurveyStep(next);
                if (next > 1) {
                  setIsQuickBarExpanded(false);
                }
              }}
              onChange={handleFormChange}
              onSubmit={handleSubmitSurvey}
            />
          </div>
        ) : (
          <div>
            {/* 結果頁頂部：行程分頁顯示體驗總覽卡、分帳分頁顯示預算明細卡（桌機地圖模式隱藏上方卡片以放大 1/3 + 2/3 地圖工作區） */}
            <div
              className={
                dashboardTab === 'map'
                  ? 'hidden'
                  : 'mx-auto max-w-7xl space-y-6 px-4 pt-6 sm:px-6 lg:px-10'
              }
            >
              <div className={dashboardTab === 'itinerary' ? 'block' : 'hidden lg:block'}>
                <ItineraryHeaderCard
                  plan={plan}
                  actionSlot={
                    <TakeawayToolbar
                      plan={plan}
                      activeDay={activeDay}
                      shareClient={shareClient}
                      isReadOnlyShare={isReadOnlyShare}
                      onSavedTripsChange={setSavedEntries}
                      onCopySharedToLocal={handleCopySharedToLocal}
                    />
                  }
                />
              </div>

              <div className={dashboardTab === 'budget' ? 'block' : 'hidden lg:block'}>
                <BudgetOverview
                  plan={plan}
                  isReadOnlyShare={isReadOnlyShare}
                  onApplyWeekdayShift={handleApplyWeekdayShift}
                />
              </div>
            </div>

            {/* 下方韓系垂直時間軸（「行程」）＋ 響應式地圖探索頁（「地圖」：手機滿版＋桌機 1/3 左清單與 2/3 右地圖） */}
            <div
              className={
                dashboardTab === 'map'
                  ? 'mx-auto max-w-7xl px-3 pt-3 pb-2 sm:px-6 lg:px-10 lg:py-6'
                  : 'mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-10 lg:py-8'
              }
            >
              <div className="flex flex-col gap-8 lg:gap-10">
                <div
                  className={
                    dashboardTab === 'itinerary'
                      ? 'block'
                      : dashboardTab === 'map'
                        ? 'hidden'
                        : 'hidden lg:block'
                  }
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
                  className={dashboardTab === 'map' ? 'block' : 'hidden lg:block'}
                >
                  <MapTabView
                    days={plan.days}
                    activeDay={activeDay}
                    highlightedStopId={highlightedStopId}
                    isDedicatedMapView={dashboardTab === 'map'}
                    onSelectDay={(dayIdx) => {
                      setSelectedDayIndex(dayIdx);
                      setHighlightedStopId(null);
                    }}
                    onSelectStop={(stopId) => setHighlightedStopId(stopId)}
                    onClearSelection={() => setHighlightedStopId(null)}
                    onViewStopInItinerary={handleViewStopInItinerary}
                  />
                </aside>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* 首次生成行程後的一次性輕量導覽提示氣泡（浮於分帳與地圖分頁上方，點擊即永久消失） */}
      {plan &&
        viewMode === 'dashboard' &&
        dashboardTab === 'itinerary' &&
        !hasDismissedNavHint &&
        !isSavedModalOpen && (
          <div
            role="status"
            aria-live="polite"
            data-testid="bottom-nav-guide-bubble"
            className="nav-tooltip-enter no-print fixed right-3 z-[1210] lg:hidden"
            style={{ bottom: 'calc(76px + env(safe-area-inset-bottom))' }}
          >
            <div className="relative flex items-center gap-2 rounded-full bg-[#2E4634] pl-4 pr-0 text-xs font-medium text-white shadow-[0_8px_24px_rgba(46,70,52,0.28)]">
              <button
                type="button"
                onClick={dismissNavHint}
                className="tactile-btn inline-flex min-h-[44px] items-center py-2 text-left"
              >
                點這裡切換分帳與地圖
              </button>
              <button
                type="button"
                aria-label="關閉導覽提示"
                onClick={dismissNavHint}
                className="tactile-btn inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-white/90 hover:bg-white/15 hover:text-white"
              >
                <X size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <span
                aria-hidden="true"
                className="absolute -bottom-1.5 right-20 h-3 w-3 rotate-45 bg-[#2E4634]"
              />
            </div>
          </div>
        )}

      {/* 手機與直向平板底部導覽列：尚未生成行程前隱藏，生成後純白底＋柔和陰影由下往上滑入 */}
      {plan && (
        <nav
          aria-label="行動版底部導覽列"
          className="no-print bottom-nav-enter fixed inset-x-0 bottom-0 z-[1200] grid grid-cols-4 border-t border-[var(--border-subtle)] bg-white shadow-[0_-4px_16px_rgba(0,0,0,0.06)] lg:hidden"
          style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          <button
            type="button"
            aria-pressed={viewMode === 'survey' && !isSavedModalOpen}
            onClick={() => {
              dismissNavHint();
              setIsSavedModalOpen(false);
              setViewMode('survey');
            }}
            className={`tactile-btn flex flex-col items-center justify-center gap-0.5 border-t-2 py-1.5 text-[11px] ${
              viewMode === 'survey' && !isSavedModalOpen
                ? 'border-[#4F6F56] font-bold text-[#4F6F56]'
                : 'border-transparent font-medium text-[#455046]'
            }`}
          >
            <span
              className={`inline-flex items-center justify-center rounded-full px-4 py-1 transition-colors duration-150 ${
                viewMode === 'survey' && !isSavedModalOpen
                  ? 'bg-[#E8EFE9]'
                  : 'bg-transparent'
              }`}
            >
              <SlidersHorizontal
                size={18}
                strokeWidth={viewMode === 'survey' && !isSavedModalOpen ? 1.85 : 1.6}
                aria-hidden="true"
              />
            </span>
            <span>規劃</span>
          </button>

          <button
            type="button"
            aria-pressed={
              viewMode === 'dashboard' &&
              dashboardTab === 'itinerary' &&
              !isSavedModalOpen
            }
            onClick={() => {
              dismissNavHint();
              setIsSavedModalOpen(false);
              setViewMode('dashboard');
              setDashboardTab('itinerary');
            }}
            className={`tactile-btn flex flex-col items-center justify-center gap-0.5 border-t-2 py-1.5 text-[11px] ${
              viewMode === 'dashboard' &&
              dashboardTab === 'itinerary' &&
              !isSavedModalOpen
                ? 'border-[#4F6F56] font-bold text-[#4F6F56]'
                : 'border-transparent font-medium text-[#455046]'
            }`}
          >
            <span
              className={`inline-flex items-center justify-center rounded-full px-4 py-1 transition-colors duration-150 ${
                viewMode === 'dashboard' &&
                dashboardTab === 'itinerary' &&
                !isSavedModalOpen
                  ? 'bg-[#E8EFE9]'
                  : 'bg-transparent'
              }`}
            >
              <List
                size={18}
                strokeWidth={
                  viewMode === 'dashboard' &&
                  dashboardTab === 'itinerary' &&
                  !isSavedModalOpen
                    ? 1.85
                    : 1.6
                }
                aria-hidden="true"
              />
            </span>
            <span>行程</span>
          </button>

          <button
            type="button"
            aria-pressed={
              viewMode === 'dashboard' &&
              dashboardTab === 'budget' &&
              !isSavedModalOpen
            }
            onClick={() => {
              dismissNavHint();
              setSeenNavTabs((prev) => ({ ...prev, budget: true }));
              setIsSavedModalOpen(false);
              setViewMode('dashboard');
              setDashboardTab('budget');
            }}
            className={`tactile-btn flex flex-col items-center justify-center gap-0.5 border-t-2 py-1.5 text-[11px] ${
              viewMode === 'dashboard' &&
              dashboardTab === 'budget' &&
              !isSavedModalOpen
                ? 'border-[#4F6F56] font-bold text-[#4F6F56]'
                : 'border-transparent font-medium text-[#455046]'
            }`}
          >
            <span
              className={`relative inline-flex items-center justify-center rounded-full px-4 py-1 transition-colors duration-150 ${
                viewMode === 'dashboard' &&
                dashboardTab === 'budget' &&
                !isSavedModalOpen
                  ? 'bg-[#E8EFE9]'
                  : 'bg-transparent'
              }`}
            >
              <Wallet
                size={18}
                strokeWidth={
                  viewMode === 'dashboard' &&
                  dashboardTab === 'budget' &&
                  !isSavedModalOpen
                    ? 1.85
                    : 1.6
                }
                aria-hidden="true"
              />
              {!seenNavTabs.budget && (
                <span
                  data-testid="unread-dot-budget"
                  aria-hidden="true"
                  className="absolute right-2.5 top-0.5 h-2 w-2 rounded-full bg-[#4F6F56] ring-2 ring-white"
                />
              )}
            </span>
            <span>分帳</span>
          </button>

          <button
            type="button"
            aria-pressed={
              viewMode === 'dashboard' &&
              dashboardTab === 'map' &&
              !isSavedModalOpen
            }
            onClick={() => {
              dismissNavHint();
              setSeenNavTabs((prev) => ({ ...prev, map: true }));
              setIsSavedModalOpen(false);
              setViewMode('dashboard');
              setDashboardTab('map');
            }}
            className={`tactile-btn flex flex-col items-center justify-center gap-0.5 border-t-2 py-1.5 text-[11px] ${
              viewMode === 'dashboard' &&
              dashboardTab === 'map' &&
              !isSavedModalOpen
                ? 'border-[#4F6F56] font-bold text-[#4F6F56]'
                : 'border-transparent font-medium text-[#455046]'
            }`}
          >
            <span
              className={`relative inline-flex items-center justify-center rounded-full px-4 py-1 transition-colors duration-150 ${
                viewMode === 'dashboard' &&
                dashboardTab === 'map' &&
                !isSavedModalOpen
                  ? 'bg-[#E8EFE9]'
                  : 'bg-transparent'
              }`}
            >
              <MapIcon
                size={18}
                strokeWidth={
                  viewMode === 'dashboard' &&
                  dashboardTab === 'map' &&
                  !isSavedModalOpen
                    ? 1.85
                    : 1.6
                }
                aria-hidden="true"
              />
              {!seenNavTabs.map && (
                <span
                  data-testid="unread-dot-map"
                  aria-hidden="true"
                  className="absolute right-2.5 top-0.5 h-2 w-2 rounded-full bg-[#4F6F56] ring-2 ring-white"
                />
              )}
            </span>
            <span>地圖</span>
          </button>
        </nav>
      )}

      {/* 純粹「我的收藏（離線行程夾）」彈窗 */}
      <SavedTripsModal
        isOpen={isSavedModalOpen}
        entries={savedEntries}
        onClose={() => setIsSavedModalOpen(false)}
        onOpenTrip={handleOpenSavedTrip}
        onDeleteTrip={(id) => setSavedEntries(deleteSavedPlan(id))}
      />

      {/* 列印專用全展開行程單 */}
      {plan && <PrintSheet plan={plan} />}
    </div>
  );
}

export default App;
