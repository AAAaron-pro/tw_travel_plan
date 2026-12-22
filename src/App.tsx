import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  FileUp,
  History,
  Bookmark,
  Compass,
  List,
  Map as MapIcon,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import { mockPenghuTripPlan } from '../schema/mockTripData';
import {
  countTravelers,
  type BudgetTradeoffOption,
  type ClarificationOption,
  type ClarificationQuestion,
  type TripInput,
  type TripPlanResult,
} from '../schema/trip';
import type { UnresolvedSpotCostInput } from '../engine/clarifier';
import { AddStopModal } from './components/AddStopModal';
import { BudgetOverview } from './components/BudgetOverview';
import { BudgetTradeoffCards } from './components/BudgetTradeoffCards';
import { ClarificationCards } from './components/ClarificationCards';
import { DayTimeline } from './components/DayTimeline';
import { ItineraryHeaderCard } from './components/ItineraryHeaderCard';
import { MapTabView } from './components/MapTabView';
import { PrintSheet } from './components/PrintSheet';
import { SavedTripsModal } from './components/SavedTripsModal';
import { SurveyWizard, type SurveyStep } from './components/SurveyWizard';
import { TakeawayToolbar } from './components/TakeawayToolbar';
import {
  applyClarificationAnswersToInput,
  canKeepStops,
  describeLateDay,
  engineMutations,
  ensureRegionSpots,
  getDefaultFutureStartDate,
  getLocalTodayDateString,
  isPastLocalDate,
  keepPlanStops,
} from './lib/engineAdapter';
import { REGION_LABELS } from './constants/labels';
import {
  defaultShareClient,
  deleteSavedPlan,
  loadActivePlanCache,
  loadSavedPlans,
  parseTripFile,
  saveActivePlanCache,
  savePlanToOfflineList,
  type SavedTripEntry,
} from './lib/takeaway';
import type {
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

function createExampleTripInput(region: 'penghu' | 'tainan'): TripInput {
  const startDate = getDefaultFutureStartDate(14);
  if (region === 'penghu') {
    return {
      origin: 'taipei_keelung',
      destination: 'penghu',
      startDate,
      days: 3,
      budgetPerPersonTwd: 12000,
      lodgingTier: 'standard',
      roomCount: 2,
      group: {
        adult: 2,
        collegeStudent: 1,
        senior65Plus: 1,
        child3To12: 0,
        infantUnder3: 0,
        disabled: 0,
        disabledCompanion: 0,
        offshoreResidentCount: 0,
      },
      passes: { tpassRegion: 'none' },
      preferredTransport: ['domestic_air', 'scooter'],
      pace: 'balanced',
      avoidRainOutdoor: false,
    };
  }
  return {
    origin: 'taipei_keelung',
    destination: 'tainan',
    startDate,
    days: 2,
    budgetPerPersonTwd: 8000,
    lodgingTier: 'standard',
    roomCount: 1,
    group: {
      adult: 2,
      collegeStudent: 0,
      senior65Plus: 0,
      child3To12: 0,
      infantUnder3: 0,
      disabled: 0,
      disabledCompanion: 0,
      offshoreResidentCount: 0,
    },
    passes: { tpassRegion: 'none' },
    preferredTransport: ['hsr', 'taiwan_tourist_shuttle'],
    pace: 'balanced',
    avoidRainOutdoor: false,
  };
}

const EXAMPLE_PRESET_SPECS: ReadonlyArray<{
  region: 'penghu' | 'tainan';
  name: string;
}> = [
  { region: 'penghu', name: '澎湖' },
  { region: 'tainan', name: '台南' },
];

export type DashboardTab = 'itinerary' | 'budget' | 'map';

export interface AppProps {
  mutations?: TripMutationHandlers;
  shareClient?: ShareClient;
  initialView?: 'survey' | 'dashboard';
  initialPlan?: TripPlanResult;
  initialUnresolvedSpots?: UnresolvedSpotCostInput[];
}

export function App({
  mutations = engineMutations,
  shareClient = defaultShareClient,
  initialView = 'survey',
  initialPlan,
  initialUnresolvedSpots = [],
}: AppProps = {}) {
  const [plan, setPlan] = useState<TripPlanResult | null>(() => {
    if (initialPlan) return structuredClone(initialPlan);
    if (initialView === 'dashboard') {
      return loadActivePlanCache() ?? structuredClone(mockPenghuTripPlan);
    }
    return null;
  });

  // 重開網頁時讓使用者接回上次的行程
  const [lastPlan] = useState<TripPlanResult | null>(() => loadActivePlanCache());
  const [undoPlan, setUndoPlan] = useState<TripPlanResult | null>(null);
  // 使用者動過景點（或行程是匯入的）時，改日期或預算要保留景點，不整份重排
  const [hasManualEdits, setHasManualEdits] = useState<boolean>(false);
  const [keepStops, setKeepStops] = useState<boolean>(true);

  const [draftInput, setDraftInput] = useState<TripDraftInput>(() => {
    if (initialPlan) {
      return structuredClone(initialPlan.input);
    }
    return createEmptyCustomDraft();
  });

  const [viewMode, setViewMode] = useState<'survey' | 'dashboard'>(initialView);
  const [surveyStep, setSurveyStep] = useState<SurveyStep>(1);
  const [loadingExample, setLoadingExample] = useState<'penghu' | 'tainan' | null>(null);

  const examplePresetButtons = useMemo(
    () =>
      EXAMPLE_PRESET_SPECS.map((spec) => {
        const sample = createExampleTripInput(spec.region);
        return {
          region: spec.region,
          label: `${spec.name} ${sample.days} 天`,
        };
      }),
    []
  );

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
  const [isAddStopOpen, setIsAddStopOpen] = useState<boolean>(false);
  const closeAddStop = useCallback(() => setIsAddStopOpen(false), []);
  const [clarificationRound, setClarificationRound] = useState<number>(1);
  const [isClarificationDismissed, setIsClarificationDismissed] =
    useState<boolean>(false);
  const [unresolvedSpots, setUnresolvedSpots] = useState<UnresolvedSpotCostInput[]>(
    () => [...initialUnresolvedSpots]
  );
  const [appliedTradeoffOptionId, setAppliedTradeoffOptionId] = useState<
    string | null
  >(null);
  const [tradeoffFeedback, setTradeoffFeedback] = useState<string | null>(null);
  const [isRecalculatingProgressive, setIsRecalculatingProgressive] =
    useState<boolean>(false);
  const [planTransitionId, setPlanTransitionId] = useState<number>(0);

  const appRootRef = useRef<HTMLDivElement | null>(null);
  const activePageKey =
    viewMode === 'survey' ? 'survey' : `dashboard:${dashboardTab}`;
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
    if (typeof window === 'undefined') return;
    let cancelled = false;
    const loadFromUrl = () => {
      const { search, hash } = window.location;
      if (!search && !hash) return;
      shareClient.loadSharedPlan(`${search}${hash}`).then((shared) => {
        if (cancelled || !shared) return;
        setPlan(shared);
        setUndoPlan(null);
        setDraftInput(structuredClone(shared.input));
        setSelectedDayIndex(1);
        setIsReadOnlyShare(true);
        setDashboardTab('itinerary');
        setViewMode('dashboard');
      });
    };
    loadFromUrl();
    // 已開著網頁時再點分享連結只會換 #，不會重新載入
    window.addEventListener('hashchange', loadFromUrl);
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', loadFromUrl);
    };
  }, [shareClient]);

  // 匯入、收藏或分享的行程沒經過產生步驟，先載好那一區的景點，「換順路點」才有得挑
  const planDestination = plan?.input.destination;
  useEffect(() => {
    if (planDestination) void ensureRegionSpots(planDestination);
  }, [planDestination]);

  // 自動把目前排好的行程快取至 localStorage 支援離線重開
  useEffect(() => {
    if (plan && !isReadOnlyShare) {
      saveActivePlanCache(plan);
    }
  }, [plan, isReadOnlyShare]);

  const activeDay = plan
    ? (plan.days.find((d) => d.dayIndex === selectedDayIndex) ?? plan.days[0])
    : null;

  const resetProgressiveState = () => {
    setClarificationRound(1);
    setIsClarificationDismissed(false);
    setAppliedTradeoffOptionId(null);
    setTradeoffFeedback(null);
  };

  const clarificationQuestions = useMemo(() => {
    if (!plan || isReadOnlyShare || isClarificationDismissed) return [];
    const fn =
      mutations.getClarificationQuestions ??
      engineMutations.getClarificationQuestions;
    const planSpots = plan.days.flatMap((d) =>
      d.stops.flatMap((s) => (s.backupSpot ? [s.spot, s.backupSpot] : [s.spot]))
    );
    return fn(plan.input, {
      unresolvedSpots,
      fallbackSpots: planSpots,
      round: clarificationRound,
      baseDateStr: getLocalTodayDateString(),
    });
  }, [
    plan,
    isReadOnlyShare,
    isClarificationDismissed,
    mutations.getClarificationQuestions,
    unresolvedSpots,
    clarificationRound,
  ]);

  const budgetTradeoffProposal = useMemo(() => {
    if (!plan || isReadOnlyShare) return null;
    const fn =
      mutations.proposeBudgetTradeoffs ??
      engineMutations.proposeBudgetTradeoffs;
    return fn(plan.input);
  }, [plan, isReadOnlyShare, mutations.proposeBudgetTradeoffs]);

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

  const handleFormChange = (nextInput: TripDraftInput) => {
    setDraftInput(nextInput);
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

  // 重算後的行程要不要套回使用者排好的景點
  const withStops = (next: TripPlanResult, wantKeep: boolean): TripPlanResult =>
    plan && wantKeep && canKeepStops(next.input, plan.input)
      ? keepPlanStops(next, plan)
      : next;

  const commitEdit = (next: TripPlanResult) => {
    if (next === plan) return;
    setUndoPlan(plan);
    setPlan(next);
    setHasManualEdits(true);
  };

  const handleUndo = () => {
    if (!undoPlan) return;
    setPlan(undoPlan);
    setDraftInput(structuredClone(undoPlan.input));
    setUndoPlan(null);
    setHighlightedStopId(null);
    setAppliedTradeoffOptionId(null);
    setTradeoffFeedback(null);
    setFeedbackMessage('已復原上一步。');
  };

  const canKeepDraftStops =
    plan !== null && !isReadOnlyShare && canKeepStops(draftInput, plan.input);

  const handleSubmitSurvey = async (validInput: TripInput) => {
    const generated = await mutations.generatePlan(validInput, {
      modeUsed: 'rule_only',
    });
    setSurveyStep(1);
    const isKeeping =
      keepStops && !isReadOnlyShare && plan !== null && canKeepStops(validInput, plan.input);
    if (isKeeping) {
      const kept = keepPlanStops(generated, plan);
      const closedCount = kept.reviewWarnings.filter((w) => w.code === 'CLOSED_DAY').length;
      setPlan(kept);
      setUndoPlan(plan);
      setFeedbackMessage(
        closedCount > 0
          ? `已更新條件並保留景點。有 ${closedCount} 個景點當天公休，可以按「調整」換順路點。`
          : '已更新日期、人數與費用，景點照原本的安排保留。'
      );
    } else {
      setPlan(generated);
      setUndoPlan(null);
      setHasManualEdits(false);
      setFeedbackMessage(null);
    }
    setSelectedDayIndex(1);
    setSeenNavTabs({ budget: false, map: false });
    setIsReadOnlyShare(false);
    resetProgressiveState();
    setDashboardTab('itinerary');
    setViewMode('dashboard');
    setPlanTransitionId((prev) => prev + 1);
  };

  const handleRunExample = async (region: 'penghu' | 'tainan') => {
    if (loadingExample) return;
    setLoadingExample(region);
    try {
      const exampleInput = createExampleTripInput(region);
      const generated = await mutations.generatePlan(exampleInput, {
        modeUsed: 'rule_only',
      });
      setPlan(generated);
      setUndoPlan(null);
      setHasManualEdits(false);
      setDraftInput(structuredClone(generated.input));
      setSelectedDayIndex(1);
      setSeenNavTabs({ budget: false, map: false });
      setIsReadOnlyShare(false);
      setFeedbackMessage(null);
      resetProgressiveState();
      setDashboardTab('itinerary');
      setViewMode('dashboard');
      setPlanTransitionId((prev) => prev + 1);
    } finally {
      setLoadingExample(null);
    }
  };

  const handleReplaceStop = (dayIndex: number, stopId: string) => {
    if (!plan) return;
    const prevTotal = plan.budget.discountedTotalTwd;
    const nextPlan = mutations.replaceStop(plan, dayIndex, stopId);
    if (nextPlan === plan) {
      setFeedbackMessage('附近 25 公里內沒有其他當天有開的景點可以換。');
      return;
    }
    const updatedStop = nextPlan.days
      .find((d) => d.dayIndex === dayIndex)
      ?.stops.find((s) => s.stopId === stopId);
    commitEdit(nextPlan);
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
    commitEdit(nextPlan);
    setHighlightedStopId(stopId);
    setFeedbackMessage(
      direction === 'up' ? '已將景點順序往前調動。' : '已將景點順序往後調動。'
    );
  };

  const handleRemoveStop = (dayIndex: number, stopId: string) => {
    if (!plan) return;
    const prevTotal = plan.budget.discountedTotalTwd;
    const nextPlan = mutations.removeStop(plan, dayIndex, stopId);
    commitEdit(nextPlan);
    setHighlightedStopId(null);
    applyPriceFeedback(
      '已移除所選景點',
      prevTotal,
      nextPlan.budget.discountedTotalTwd
    );
  };

  const handleAddStop = (dayIndex: number, spotId: string) => {
    if (!plan) return;
    closeAddStop();
    const nextPlan = (mutations.addStop ?? engineMutations.addStop)(plan, dayIndex, spotId);
    const day = nextPlan.days.find((d) => d.dayIndex === dayIndex);
    const stops = day?.stops ?? [];
    const position = stops.findIndex((s) => s.spot.id === spotId);
    if (!day || nextPlan === plan || position < 0) {
      setFeedbackMessage('這個景點加不進來，請換一個試試。');
      return;
    }
    commitEdit(nextPlan);
    setHighlightedStopId(stops[position].stopId);
    const lateNotice = describeLateDay(day);
    setFeedbackMessage(
      `已加入「${stops[position].spot.name}」，排在第 ${position + 1} 站${lateNotice ? `。${lateNotice}` : ''}`
    );
  };

  const handleToggleStopRainBackup = (dayIndex: number, stopId: string) => {
    if (!plan) return;
    const prevTotal = plan.budget.discountedTotalTwd;
    const nextPlan = mutations.toggleStopRainBackup(plan, dayIndex, stopId);
    const updatedStop = nextPlan.days
      .find((d) => d.dayIndex === dayIndex)
      ?.stops.find((s) => s.stopId === stopId);
    commitEdit(nextPlan);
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
    commitEdit(nextPlan);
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
    const nextPlan = withStops(
      mutations.applyWeekdayShift(plan, suggestedDate),
      hasManualEdits
    );
    setUndoPlan(plan);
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

  const handleOpenSavedTrip = (
    savedPlan: TripPlanResult,
    message = '已載入離線收藏行程！'
  ) => {
    const cloned = structuredClone(savedPlan);
    setUndoPlan(isReadOnlyShare ? null : plan);
    setHasManualEdits(true);
    setKeepStops(true);
    setSurveyStep(1);
    setPlan(cloned);
    setDraftInput(structuredClone(cloned.input));
    setSelectedDayIndex(1);
    setSeenNavTabs({ budget: false, map: false });
    setIsReadOnlyShare(false);
    setFeedbackMessage(
      isPastLocalDate(cloned.input.startDate)
        ? `${message}出發日已經過了，到「規劃」改日期，景點會照樣保留。`
        : message
    );
    resetProgressiveState();
    // 排好的行程不再問偏好：回答後會整份重排，洗掉原本的景點
    setIsClarificationDismissed(true);
    setDashboardTab('itinerary');
    setViewMode('dashboard');
    setPlanTransitionId((prev) => prev + 1);
  };

  const handleImport = async (
    source: { fileText: string } | { link: string }
  ): Promise<boolean> => {
    let imported: TripPlanResult | null = null;
    if ('fileText' in source) {
      imported = parseTripFile(source.fileText);
    } else {
      const queryStart = source.link.search(/[?#]/);
      if (queryStart >= 0) {
        imported = await shareClient.loadSharedPlan(source.link.slice(queryStart));
      }
    }
    if (!imported) return false;
    if (window.location.search || window.location.hash) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    handleOpenSavedTrip(imported, '已匯入行程，可以直接調整景點！');
    return true;
  };

  const handleAnswerClarification = async (
    question: ClarificationQuestion,
    selectedOptions: ClarificationOption[]
  ) => {
    if (!plan || selectedOptions.length === 0 || isRecalculatingProgressive) {
      return;
    }
    setIsRecalculatingProgressive(true);
    try {
      const prevTotal = plan.budget.discountedTotalTwd;
      const updatedInput = applyClarificationAnswersToInput(
        plan.input,
        selectedOptions
      );
      if (question.kind === 'spot_price_tier' && question.targetSpotId) {
        setUnresolvedSpots((prev) =>
          prev.filter((item) => item.spotId !== question.targetSpotId)
        );
      }
      const nextPlan = withStops(
        await mutations.generatePlan(updatedInput, { modeUsed: plan.modeUsed }),
        hasManualEdits
      );
      setUndoPlan(plan);
      setPlan(nextPlan);
      setDraftInput(structuredClone(nextPlan.input));
      setClarificationRound((prev) => Math.min(3, prev + 1));
      setAppliedTradeoffOptionId(null);
      setTradeoffFeedback(null);
      const answeredLabel = selectedOptions.map((opt) => opt.label).join('、');
      applyPriceFeedback(
        `已套用偏好「${answeredLabel}」並更新排程`,
        prevTotal,
        nextPlan.budget.discountedTotalTwd
      );
    } finally {
      setIsRecalculatingProgressive(false);
    }
  };

  const handleApplyBudgetTradeoff = async (option: BudgetTradeoffOption) => {
    if (!plan || isRecalculatingProgressive) return;
    setIsRecalculatingProgressive(true);
    try {
      const prevTotal = plan.budget.discountedTotalTwd;
      const applyFn =
        mutations.applyBudgetTradeoff ?? engineMutations.applyBudgetTradeoff;
      const nextPlan = withStops(
        await applyFn(plan, option),
        // 「多排免費景點」就是要換景點，不能套回原本的
        hasManualEdits && !option.patch.preferFreeSideSpots
      );
      setUndoPlan(plan);
      setPlan(nextPlan);
      setDraftInput(structuredClone(nextPlan.input));
      setAppliedTradeoffOptionId(option.optionId);
      const nextTotal = nextPlan.budget.discountedTotalTwd;
      const diff = prevTotal - nextTotal;
      const message =
        diff > 0
          ? `已套用「${option.title}」，全團總計更新為 NT$ ${nextTotal.toLocaleString('zh-TW')}（省下 NT$ ${diff.toLocaleString('zh-TW')}）。`
          : `已套用「${option.title}」，全團總計更新為 NT$ ${nextTotal.toLocaleString('zh-TW')}。`;
      setTradeoffFeedback(message);
      setFeedbackMessage(message);
    } finally {
      setIsRecalculatingProgressive(false);
    }
  };

  const handleAdjustBudgetToFloor = async (budgetPerPersonTwd: number) => {
    if (!plan || isRecalculatingProgressive) return;
    setIsRecalculatingProgressive(true);
    try {
      const updatedInput: TripInput = {
        ...plan.input,
        budgetPerPersonTwd,
      };
      const nextPlan = withStops(
        await mutations.generatePlan(updatedInput, { modeUsed: plan.modeUsed }),
        hasManualEdits
      );
      setUndoPlan(plan);
      setPlan(nextPlan);
      setDraftInput(structuredClone(nextPlan.input));
      setAppliedTradeoffOptionId(null);
      setTradeoffFeedback(
        `已將每人預算調整為 NT$ ${budgetPerPersonTwd.toLocaleString('zh-TW')}，行程目前符合預算。`
      );
    } finally {
      setIsRecalculatingProgressive(false);
    }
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
            {surveyStep === 1 && (
              <div className="flex flex-col gap-3.5 sm:gap-4">
                <h2 className="pt-4 pb-1 text-center text-[28px] font-bold leading-[1.2] tracking-[-0.02em] text-[var(--text-primary)] sm:pt-6 sm:text-[34px] md:text-[38px]">
                  下一站，去哪玩？
                </h2>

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
                  {examplePresetButtons.map((item) => (
                    <button
                      key={item.region}
                      type="button"
                      disabled={loadingExample !== null}
                      onClick={() => {
                        void handleRunExample(item.region);
                      }}
                      className="tactile-btn tabular-nums inline-flex items-center whitespace-nowrap rounded-full border border-transparent bg-[#F0ECE2] px-3.5 py-1.5 text-xs font-medium text-[#3B423B] hover:bg-[#E4ECE6] hover:text-[#3E5944]"
                    >
                      {loadingExample === item.region ? '產生中…' : item.label}
                    </button>
                  ))}
                </section>

                <div className="flex flex-wrap items-center justify-center gap-2">
                  {lastPlan && !plan && (
                    <button
                      type="button"
                      onClick={() => handleOpenSavedTrip(lastPlan, '已接回上次的行程！')}
                      className="tactile-btn tabular-nums inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[var(--accent-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
                    >
                      <History size={15} strokeWidth={1.5} aria-hidden="true" />
                      <span>
                        繼續上次：{REGION_LABELS[lastPlan.input.destination]}{' '}
                        {lastPlan.input.days} 天
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={handleOpenSavedModal}
                    className="tactile-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-sm font-semibold text-[#4E6B54] hover:border-[var(--accent-primary)]"
                  >
                    <FileUp size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>匯入以前的行程</span>
                  </button>
                </div>
              </div>
            )}

            {plan && !isReadOnlyShare && (
              <div className="rounded-[18px] bg-[var(--accent-soft)] px-4 py-2 text-sm text-[var(--accent-primary-deep)]">
                {canKeepDraftStops ? (
                  <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      checked={keepStops}
                      onChange={(e) => setKeepStops(e.target.checked)}
                      className="h-5 w-5 shrink-0 accent-[var(--accent-primary)]"
                    />
                    <span>保留目前排好的景點，只更新日期、人數、預算和住宿</span>
                  </label>
                ) : (
                  <p className="py-2.5">
                    出發地、目的地、天數、交通或步調改了，送出後會重新排景點。
                  </p>
                )}
              </div>
            )}

            <SurveyWizard
              value={draftInput}
              missingFields={[]}
              activeStep={surveyStep}
              onStepChange={(next) => {
                setSurveyStep(next);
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
              <div
                className={
                  dashboardTab === 'itinerary'
                    ? 'block space-y-6'
                    : 'hidden space-y-6 lg:block'
                }
              >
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

                {clarificationQuestions.length > 0 && (
                  <ClarificationCards
                    questions={clarificationQuestions}
                    round={clarificationRound}
                    isBusy={isRecalculatingProgressive}
                    onSubmitAnswer={handleAnswerClarification}
                    onDismiss={() => setIsClarificationDismissed(true)}
                  />
                )}
              </div>

              <div
                className={
                  dashboardTab === 'budget'
                    ? 'block space-y-6'
                    : 'hidden space-y-6 lg:block'
                }
              >
                <BudgetOverview
                  plan={plan}
                  isReadOnlyShare={isReadOnlyShare}
                  onApplyWeekdayShift={handleApplyWeekdayShift}
                />

                {!isReadOnlyShare && (
                  <BudgetTradeoffCards
                    proposal={budgetTradeoffProposal}
                    totalTravelers={countTravelers(plan.input.group)}
                    appliedOptionId={appliedTradeoffOptionId}
                    feedbackMessage={tradeoffFeedback}
                    isBusy={isRecalculatingProgressive}
                    onApplyOption={handleApplyBudgetTradeoff}
                    onAdjustBudgetToFloor={handleAdjustBudgetToFloor}
                  />
                )}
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
                    announceFeedback={feedbackMessage !== tradeoffFeedback}
                    onUndo={undoPlan ? handleUndo : undefined}
                    isReadOnlyShare={isReadOnlyShare}
                    onSelectDay={(dayIdx) => {
                      setSelectedDayIndex(dayIdx);
                      setHighlightedStopId(null);
                    }}
                    onFocusStop={setHighlightedStopId}
                    onReplaceStop={handleReplaceStop}
                    onMoveStop={handleMoveStop}
                    onRemoveStop={handleRemoveStop}
                    onOpenAddStop={() => setIsAddStopOpen(true)}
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
        onImport={handleImport}
      />

      {plan && activeDay && isAddStopOpen && (
        <AddStopModal
          plan={plan}
          dayIndex={activeDay.dayIndex}
          onSearch={mutations.findSpotsToAdd ?? engineMutations.findSpotsToAdd}
          onAdd={(spotId) => handleAddStop(activeDay.dayIndex, spotId)}
          onClose={closeAddStop}
        />
      )}

      {/* 列印專用全展開行程單 */}
      {plan && <PrintSheet plan={plan} />}
    </div>
  );
}

export default App;
