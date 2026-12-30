import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Undo2, X } from 'lucide-react';
import { mockPenghuTripPlan } from '../schema/mockTripData';
import {
  countTravelers,
  regionOfDay,
  stayOfDay,
  type CuratedSpot,
  type BudgetTradeoffOption,
  type ClarificationOption,
  type ClarificationQuestion,
  type TripInput,
  type TripPlanResult,
} from '../schema/trip';
import type { UnresolvedSpotCostInput } from '../engine/clarifier';
import type { LodgingPick } from '../engine/lodging';
import type { StayPlace } from '../engine/stay';
import { AddStopModal } from './components/AddStopModal';
import { BreakfastPicks } from './components/BreakfastPicks';
import { BudgetOverview } from './components/BudgetOverview';
import { BudgetTradeoffCards } from './components/BudgetTradeoffCards';
import { ClarificationCards } from './components/ClarificationCards';
import { DayTimeline, isDesktopViewport } from './components/DayTimeline';
import { ExpenseLedger } from './components/ExpenseLedger';
import { ItineraryHeaderCard } from './components/ItineraryHeaderCard';
import { LodgingPicks } from './components/LodgingPicks';
import { LiveWeatherCard } from './components/LiveWeatherCard';
import { MapTabView } from './components/MapTabView';
import { PrintSheet } from './components/PrintSheet';
import { SavedTripsModal } from './components/SavedTripsModal';
import { SurveyWizard } from './components/SurveyWizard';
import { TakeawayToolbar } from './components/TakeawayToolbar';
import { TodayPanel } from './components/TodayPanel';
import { TripPosterDialog } from './components/TripPosterDialog';
import { TripRail } from './components/TripRail';
import {
  applyClarificationAnswersToInput,
  canKeepStops,
  describeLateDay,
  engineMutations,
  ensureTripSpots,
  getDefaultFutureStartDate,
  getLocalTodayDateString,
  isPastLocalDate,
  keepPlanStops,
} from './lib/engineAdapter';
import { tripLabel } from './constants/labels';
import { mapLodgings } from './lib/mapLodging';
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
    // 留空才會問到；先填今天的話，表單會當成已經選好而跳過
    startDate: '',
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
      tripFocus: ['any'],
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
    tripFocus: ['any'],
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

const QUIET_LINK =
  'tactile-btn font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4 hover:decoration-[var(--accent-primary)]';

export type DashboardTab = 'itinerary' | 'budget' | 'map';

export interface AppProps {
  mutations?: TripMutationHandlers;
  shareClient?: ShareClient;
  initialView?: 'survey' | 'dashboard';
  initialPlan?: TripPlanResult;
  initialUnresolvedSpots?: UnresolvedSpotCostInput[];
}

const todayIndexOf = (plan: TripPlanResult) => {
  const today = getLocalTodayDateString();
  return plan.days.find((d) => d.date === today)?.dayIndex;
};
const isTravelling = (plan: TripPlanResult) => todayIndexOf(plan) !== undefined;
/** 旅途中先看今天，其他時候從第 1 天看起 */
const firstDayToShow = (plan: TripPlanResult | null) => (plan && todayIndexOf(plan)) ?? 1;

export function App({
  mutations = engineMutations,
  shareClient = defaultShareClient,
  initialView = 'survey',
  initialPlan,
  initialUnresolvedSpots = [],
}: AppProps = {}) {
  // 重開網頁時讓使用者接回上次的行程
  const [lastPlan] = useState<TripPlanResult | null>(() => loadActivePlanCache());
  // 正在旅途中：打開就直接看今天，不用再按一次
  const [resumedPlan] = useState<TripPlanResult | null>(() =>
    !initialPlan && initialView === 'survey' && !window.location.search && !window.location.hash && lastPlan && isTravelling(lastPlan)
      ? lastPlan
      : null
  );
  const [plan, setPlan] = useState<TripPlanResult | null>(() => {
    if (initialPlan) return structuredClone(initialPlan);
    if (initialView === 'dashboard') {
      return lastPlan ?? structuredClone(mockPenghuTripPlan);
    }
    return resumedPlan;
  });

  const [undoPlan, setUndoPlan] = useState<TripPlanResult | null>(null);
  // 使用者動過景點（或行程是匯入的）時，改日期或預算要保留景點，不整份重排
  const [hasManualEdits, setHasManualEdits] = useState<boolean>(resumedPlan !== null);
  const [keepStops, setKeepStops] = useState<boolean>(true);

  const [draftInput, setDraftInput] = useState<TripDraftInput>(() => {
    if (initialPlan) {
      return structuredClone(initialPlan.input);
    }
    if (resumedPlan) return structuredClone(resumedPlan.input);
    return createEmptyCustomDraft();
  });

  const [viewMode, setViewMode] = useState<'survey' | 'dashboard'>(
    resumedPlan ? 'dashboard' : initialView
  );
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

  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(() => firstDayToShow(plan));
  const [dashboardTab, setDashboardTab] = useState<DashboardTab>('itinerary');
  const [highlightedStopId, setHighlightedStopId] = useState<string | null>(null);
  const [shownLodging, setShownLodging] = useState<LodgingPick[]>([]);
  const [focusedLodgingKey, setFocusedLodgingKey] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [isReadOnlyShare, setIsReadOnlyShare] = useState<boolean>(false);
  const [savedEntries, setSavedEntries] = useState<SavedTripEntry[]>(() =>
    loadSavedPlans()
  );
  const [isSavedModalOpen, setIsSavedModalOpen] = useState<boolean>(false);
  const [isMemoirOpen, setIsMemoirOpen] = useState<boolean>(false);
  const closeMemoir = useCallback(() => setIsMemoirOpen(false), []);
  const [isAddStopOpen, setIsAddStopOpen] = useState<boolean>(false);
  const closeAddStop = useCallback(() => setIsAddStopOpen(false), []);
  const [clarificationRound, setClarificationRound] = useState<number>(1);
  const [isClarificationDismissed, setIsClarificationDismissed] =
    useState<boolean>(resumedPlan !== null);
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
        setSelectedDayIndex(firstDayToShow(shared));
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
  const planInput = plan?.input;
  useEffect(() => {
    if (planInput) void ensureTripSpots(planInput);
  }, [planInput]);

  // 自動把目前排好的行程快取至 localStorage 支援離線重開
  useEffect(() => {
    if (plan && !isReadOnlyShare) {
      saveActivePlanCache(plan);
    }
  }, [plan, isReadOnlyShare]);

  const activeDay = plan
    ? (plan.days.find((d) => d.dayIndex === selectedDayIndex) ?? plan.days[0])
    : null;

  const activeDayIndex = activeDay?.dayIndex ?? 1;
  const tonight = plan ? stayOfDay(plan.input, activeDayIndex) : undefined;
  const lastNight = plan ? stayOfDay(plan.input, activeDayIndex - 1) : undefined;
  const lodgingPins = useMemo(
    () => mapLodgings(shownLodging, tonight, lastNight),
    [shownLodging, tonight, lastNight]
  );
  const chosenPins = useMemo(() => mapLodgings([], tonight, lastNight), [tonight, lastNight]);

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
    return fn(plan.input, undefined, plan.days);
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

  const handleRescue = (title: string, next: TripPlanResult) => {
    commitEdit(next);
    setHighlightedStopId(null);
    setFeedbackMessage(`今天改成「${title}」，時間都重新算好了。`);
  };

  const canKeepDraftStops =
    plan !== null && !isReadOnlyShare && canKeepStops(draftInput, plan.input);

  const handleSubmitSurvey = async (validInput: TripInput) => {
    const generated = await mutations.generatePlan(validInput, {
      modeUsed: 'rule_only',
    });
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

  const handleSetStay = (nights: number[], place: StayPlace | null) => {
    if (!plan) return;
    const nextPlan = (mutations.setStay ?? engineMutations.setStay)(plan, nights, place);
    commitEdit(nextPlan);
    setDraftInput(structuredClone(nextPlan.input));
    setFocusedLodgingKey(null);
    const orderOf = (p: TripPlanResult) => p.days.map((d) => d.stops.map((s) => s.stopId).filter((id) => !id.includes('-breakfast-')).join());
    const [before, after] = [orderOf(plan), orderOf(nextPlan)];
    const reordered = after.flatMap((order, i) => (order === before[i] ? [] : [i + 1]));
    const label = `第 ${nights.join('、')} 晚`;
    applyPriceFeedback(
      `${place ? `${label}先住「${place.name}」` : `已取消${label}的住處`}，前後兩天的交通重算好了${
        reordered.length > 0 ? `，第 ${reordered.join('、')} 天換了順序比較順路` : ''
      }`,
      plan.budget.discountedTotalTwd,
      nextPlan.budget.discountedTotalTwd
    );
  };

  const handleSelectNight = (dayIndex: number) => {
    setSelectedDayIndex(dayIndex);
    setHighlightedStopId(null);
    setFocusedLodgingKey(null);
    // 每天的行程長度不同，換天後要捲回住宿這一段
    window.requestAnimationFrame?.(() =>
      document.getElementById('lodging-title')?.scrollIntoView?.({ block: 'start' })
    );
  };

  const handleSelectLodging = (key: string) => {
    setHighlightedStopId(null);
    setFocusedLodgingKey(key);
    if (isDesktopViewport()) {
      document.getElementById(`lodging-${key}`)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleAddBreakfast = (spot: CuratedSpot) => {
    if (!plan || !activeDay) return;
    const nextPlan = (mutations.addBreakfast ?? engineMutations.addBreakfast)(plan, activeDay.dayIndex, spot);
    commitEdit(nextPlan);
    const first = nextPlan.days.find((d) => d.dayIndex === activeDay.dayIndex)?.stops[0];
    applyPriceFeedback(
      `第 ${activeDay.dayIndex} 天 ${first?.startTime} 先去「${spot.name}」吃早餐`,
      plan.budget.discountedTotalTwd,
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
    if (nextSaved) setSavedEntries(nextSaved);
    saveActivePlanCache(plan);
    setIsReadOnlyShare(false);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    setFeedbackMessage(
      nextSaved
        ? '已複製一份副本到你的裝置！現在可以自由替換景點、調順序或切換雨備。'
        : '現在可以調整這份行程，但儲存空間滿了，沒有收藏到。改好後請按「匯出與分享」下載行程檔。'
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
    setPlan(cloned);
    setDraftInput(structuredClone(cloned.input));
    setSelectedDayIndex(firstDayToShow(cloned));
    setIsReadOnlyShare(false);
    setFeedbackMessage(
      isPastLocalDate(cloned.input.startDate)
        ? `${message}出發日已經過了，按「改條件」改日期，景點會照樣保留。`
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

  const handleSelectDay = (dayIndex: number) => {
    setSelectedDayIndex(dayIndex);
    setHighlightedStopId(null);
    setFocusedLodgingKey(null);
    setViewMode('dashboard');
    if (dashboardTab === 'budget') setDashboardTab('itinerary');
    if (viewMode === 'dashboard' && dashboardTab === 'itinerary') {
      document.getElementById('day-timeline')?.scrollIntoView?.({ block: 'start' });
    }
  };

  const handleSelectStopOnMap = (stopId: string) => {
    setFocusedLodgingKey(null);
    setHighlightedStopId(stopId);
    // 桌機的日程就在地圖旁邊，捲到那一站
    if (isDesktopViewport()) {
      document
        .getElementById(`stop-card-${stopId}`)
        ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
  };

  const isBudgetView = dashboardTab === 'budget';
  const hasStarted = plan !== null && plan.input.startDate <= getLocalTodayDateString();
  // 換了行程就換一本帳
  const ledger = plan && isBudgetView && <ExpenseLedger key={`${plan.input.startDate}-${plan.input.destination}`} plan={plan} />;
  const isMapView = dashboardTab === 'map';

  return (
    <div
      ref={appRootRef}
      className="min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      style={{
        paddingBottom: plan
          ? 'calc(68px + env(safe-area-inset-bottom))'
          : 'env(safe-area-inset-bottom)',
      }}
    >
      <header className="no-print sticky top-0 z-[1200] border-b border-[var(--border-strong)] bg-[var(--bg-canvas)]">
        <div className="flex h-16 items-center justify-between gap-3 px-5 sm:px-10 xl:px-16">
          <h1 className="text-base font-bold">
            <button
              type="button"
              onClick={() => setViewMode('survey')}
              className="tactile-btn text-left"
            >
              台灣旅遊規劃
            </button>
          </h1>
          <button
            type="button"
            aria-expanded={isSavedModalOpen}
            aria-haspopup="dialog"
            onClick={handleOpenSavedModal}
            className="tactile-btn tabular-nums text-sm font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4"
          >
            收藏{savedEntries.length > 0 && ` ${savedEntries.length}`}
          </button>
        </div>
      </header>

      {window.location.hostname.endsWith('.github.io') && (
        <p className="no-print border-b border-[var(--border-subtle)] px-5 py-3 text-sm leading-relaxed sm:px-10 xl:px-16">
          網站搬到{' '}
          <a href="https://tw-travel-plan.pages.dev/" className="font-semibold text-[var(--accent-primary-deep)] underline underline-offset-4">
            tw-travel-plan.pages.dev
          </a>
          ，舊網址之後會停用。收藏不會自動搬過去：打開行程按「匯出與分享」下載行程檔，再到新網址匯入。
        </p>
      )}

      <main className="no-print">
        {viewMode === 'survey' || !plan || !activeDay ? (
          <div className="px-5 pt-6 sm:px-10 sm:pt-10 xl:px-16">
            <h2 className="sr-only">下一站，去哪玩？</h2>
            {!plan && (
              <div className="mb-8 flex flex-wrap items-center gap-x-5 text-sm sm:mb-12">
                {lastPlan && (
                  <button
                    type="button"
                    onClick={() => handleOpenSavedTrip(lastPlan, '已接回上次的行程！')}
                    className={`${QUIET_LINK} tabular-nums`}
                  >
                    繼續上次：{tripLabel(lastPlan.input)} {lastPlan.input.days} 天
                  </button>
                )}
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={handleOpenSavedModal}
                  className={QUIET_LINK}
                >
                  匯入以前的行程
                </button>
                <section
                  aria-label="範例行程快速體驗"
                  className="flex flex-wrap items-center gap-x-3 text-[var(--text-secondary)]"
                >
                  <span>試看範例</span>
                  {examplePresetButtons.map((item) => (
                    <button
                      key={item.region}
                      type="button"
                      disabled={loadingExample !== null}
                      onClick={() => {
                        void handleRunExample(item.region);
                      }}
                      className={`${QUIET_LINK} tabular-nums`}
                    >
                      {loadingExample === item.region ? '產生中…' : item.label}
                    </button>
                  ))}
                </section>
              </div>
            )}

            {plan && !isReadOnlyShare && (
              <div className="mb-6 max-w-2xl bg-[var(--accent-soft)] px-4 py-2 text-sm text-[var(--accent-primary-deep)]">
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
              onChange={handleFormChange}
              onSubmit={handleSubmitSurvey}
            />
          </div>
        ) : (
          <div
            className={isBudgetView ? '' : 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,42vw)]'}
          >
            <div
              className={
                isMapView
                  ? 'hidden px-10 pt-10 pb-16 lg:block xl:px-16'
                  : 'px-5 pt-5 pb-16 sm:px-10 sm:pt-10 xl:px-16'
              }
            >
              <div className={isBudgetView ? 'hidden' : 'space-y-12'}>
                <TodayPanel
                  plan={plan}
                  selectedDayIndex={activeDay.dayIndex}
                  isReadOnly={isReadOnlyShare}
                  onSelectDay={handleSelectDay}
                  onApply={handleRescue}
                  onOpenLedger={() => setDashboardTab('budget')}
                  onOpenMemoir={() => setIsMemoirOpen(true)}
                />
                <ItineraryHeaderCard
                  plan={plan}
                  onEditConditions={() => setViewMode('survey')}
                  actionSlot={
                    <TakeawayToolbar
                      plan={plan}
                      shareClient={shareClient}
                      isReadOnlyShare={isReadOnlyShare}
                      onSavedTripsChange={setSavedEntries}
                      onCopySharedToLocal={handleCopySharedToLocal}
                    />
                  }
                />

                <div id="day-timeline" className="scroll-mt-24">
                  <DayTimeline
                    activeDay={activeDay}
                    group={plan.input.group}
                    highlightedStopId={highlightedStopId}
                    isReadOnlyShare={isReadOnlyShare}
                    lastNight={lastNight}
                    tonight={tonight}
                    mapLodgings={chosenPins}
                    morningSlot={
                      !isReadOnlyShare && (
                        <BreakfastPicks
                          plan={plan}
                          dayIndex={activeDay.dayIndex}
                          findBreakfast={mutations.findBreakfast ?? engineMutations.findBreakfast}
                          onAdd={handleAddBreakfast}
                        />
                      )
                    }
                    onFocusStop={setHighlightedStopId}
                    onOpenMap={() => setDashboardTab('map')}
                    onReplaceStop={handleReplaceStop}
                    onMoveStop={handleMoveStop}
                    onRemoveStop={handleRemoveStop}
                    onOpenAddStop={() => setIsAddStopOpen(true)}
                    onToggleStopRainBackup={handleToggleStopRainBackup}
                    onToggleDayRainBackup={handleToggleDayRainBackup}
                  />
                  <LodgingPicks
                    plan={plan}
                    day={activeDay}
                    isReadOnly={isReadOnlyShare}
                    focusedKey={focusedLodgingKey}
                    onShownChange={setShownLodging}
                    onSetStay={handleSetStay}
                    onSelectNight={handleSelectNight}
                  />
                </div>

                <p className="no-print text-xs leading-relaxed text-[var(--text-secondary)]">
                  景點介紹與照片：交通部觀光署、文化部開放資料，照片由各單位提供。部分店家資料 &copy; OpenStreetMap contributors、Overture Maps Foundation。
                </p>

                <LiveWeatherCard
                  region={regionOfDay(plan.input, activeDay.dayIndex)}
                  startDate={plan.input.startDate}
                  days={plan.input.days}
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

              <div className={isBudgetView ? 'mx-auto max-w-5xl space-y-12' : 'hidden'}>
                {/* 出發後最常用的是記帳，放前面；出發前先看預估 */}
                {!isReadOnlyShare && hasStarted && ledger}
                <BudgetOverview
                  plan={plan}
                  isReadOnlyShare={isReadOnlyShare}
                  onApplyWeekdayShift={handleApplyWeekdayShift}
                />

                {!isReadOnlyShare && !hasStarted && ledger}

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

            <aside
              aria-label="互動路線地圖欄"
              className={
                isBudgetView
                  ? 'hidden'
                  : `lg:sticky lg:top-16 lg:block lg:self-start ${isMapView ? 'block' : 'hidden'}`
              }
            >
              <MapTabView
                activeDay={activeDay}
                highlightedStopId={highlightedStopId}
                onSelectStop={handleSelectStopOnMap}
                onClearSelection={() => {
                  setHighlightedStopId(null);
                  setFocusedLodgingKey(null);
                }}
                onViewStopInItinerary={handleViewStopInItinerary}
                lodgings={lodgingPins}
                focusedLodgingKey={focusedLodgingKey}
                onSelectLodging={handleSelectLodging}
                onChooseLodging={
                  isReadOnlyShare
                    ? undefined
                    : ({ pick }) => pick && handleSetStay([activeDay.dayIndex], pick)
                }
              />
            </aside>
          </div>
        )}
      </main>

      <footer className="no-print border-t border-[var(--border-subtle)] px-5 py-6 text-xs leading-relaxed text-[var(--text-secondary)] sm:px-10 xl:px-16">
        <p>&copy; 2026 台灣旅遊規劃，保留所有權利。排程規則、分類標籤、版面設計和我們自己寫的介紹，請勿轉載或大量擷取；自己排的行程和行程圖歡迎分享。</p>
        <p>
          政府開放資料、地圖、照片和其他來源的資料，依各自的授權使用。{' '}
          <a href={`${import.meta.env.BASE_URL}osm-spots.json`} download className="underline underline-offset-4">
            下載 OpenStreetMap 景點資料（ODbL 授權）
          </a>
        </p>
      </footer>

      {plan && viewMode === 'dashboard' && feedbackMessage && (
        <div
          // 手機看整天地圖時讓位給景點預覽卡
          className={`${isMapView ? 'hidden lg:flex' : 'flex'} no-print fixed inset-x-3 z-[1190] mx-auto max-w-xl items-center gap-1 rounded-[var(--radius-control)] border border-[var(--accent-sage-decor)] bg-[var(--bg-surface)] pl-4 text-sm lg:right-auto lg:left-10 xl:left-16`}
          style={{ bottom: 'calc(80px + env(safe-area-inset-bottom))' }}
        >
          <div
            // 同一則訊息已由預算方案區播報時不重複念
            role={feedbackMessage === tradeoffFeedback ? undefined : 'status'}
            className="tabular-nums min-w-0 flex-1 py-3"
          >
            {feedbackMessage}
          </div>
          {undoPlan && !isReadOnlyShare && (
            <button
              type="button"
              onClick={handleUndo}
              className="tactile-btn inline-flex shrink-0 items-center gap-1.5 px-2 font-semibold text-[var(--accent-primary-deep)] underline underline-offset-4"
            >
              <Undo2 size={14} strokeWidth={1.5} aria-hidden="true" />
              復原
            </button>
          )}
          <button
            type="button"
            aria-label="關閉提示"
            onClick={() => setFeedbackMessage(null)}
            className="tactile-btn inline-flex shrink-0 items-center justify-center"
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      )}

      {plan && activeDay && (
        <TripRail
          plan={plan}
          activeDayIndex={
            viewMode === 'dashboard' && !isBudgetView ? activeDay.dayIndex : null
          }
          isBudgetActive={viewMode === 'dashboard' && isBudgetView}
          onSelectDay={handleSelectDay}
          onOpenBudget={() => {
            setViewMode('dashboard');
            setDashboardTab('budget');
          }}
        />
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

      {plan && isMemoirOpen && <TripPosterDialog plan={plan} title="做成回憶錄" initialStyle="journal" onClose={closeMemoir} />}

      {/* 列印專用全展開行程單 */}
      {plan && <PrintSheet plan={plan} />}
    </div>
  );
}

export default App;
