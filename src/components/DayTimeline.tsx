import { useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  ArrowDown,
  ArrowUp,
  Bike,
  Bus,
  Car,
  Clock,
  ExternalLink,
  Home,
  MapPin,
  Plane,
  Plus,
  RefreshCw,
  Ship,
  SlidersHorizontal,
  TrainFront,
  Trash2,
  Umbrella,
  Undo2,
  Waves,
} from 'lucide-react';
import type {
  DayPlan,
  DayStop,
  TransportLeg,
  TransportPreference,
} from '../../schema/trip';
import { SPOT_TAG_LABELS, TRANSPORT_LABELS, WEEKDAY_NAMES } from '../constants/labels';

export type TimelineEntry =
  | { kind: 'leg'; key: string; leg: TransportLeg; legIndex: number }
  | { kind: 'stop'; key: string; stop: DayStop; stopIndex: number };

function toMinutes(hhmm?: string): number | null {
  if (!hhmm) return null;
  const parts = hhmm.split(':');
  if (parts.length !== 2) return null;
  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function isOvernightLeg(leg: TransportLeg): boolean {
  return leg.discountNotes.some((note) => note.includes('前一晚出發'));
}

export function buildInterleavedTimeline(
  stops: DayStop[],
  legs: TransportLeg[]
): TimelineEntry[] {
  if (stops.length === 0) {
    return legs.map((leg, legIndex) => ({
      kind: 'leg',
      key: `leg-${leg.mode}-${leg.from}-${leg.to}-${legIndex}`,
      leg,
      legIndex,
    }));
  }

  const slotCount = stops.length + 1;
  const slots: Array<Array<{ leg: TransportLeg; legIndex: number }>> =
    Array.from({ length: slotCount }, () => []);
  const stopNames = new Set(stops.map((s) => s.spot.name));
  const matchedAdjacentSlots = new Set<number>();
  const firstStart = toMinutes(stops[0].startTime);
  const lastEnd = toMinutes(stops[stops.length - 1].endTime);

  legs.forEach((leg, legIndex) => {
    let slot: number | null = null;

    // 1. 相鄰兩站精確起訖站名配對（優先填入尚未配對的區間）
    let firstAdjacentMatch: number | null = null;
    for (let i = 0; i < stops.length - 1; i++) {
      if (leg.from === stops[i].spot.name && leg.to === stops[i + 1].spot.name) {
        if (!matchedAdjacentSlots.has(i + 1)) {
          slot = i + 1;
          matchedAdjacentSlots.add(i + 1);
          break;
        }
        if (firstAdjacentMatch === null) {
          firstAdjacentMatch = i + 1;
        }
      }
    }
    if (slot === null && firstAdjacentMatch !== null) {
      slot = firstAdjacentMatch;
    }

    // 2. 去程、回程或單端站名配對
    if (slot === null) {
      if (leg.to === stops[0].spot.name && !stopNames.has(leg.from)) {
        slot = 0;
      } else if (
        leg.from === stops[stops.length - 1].spot.name &&
        !stopNames.has(leg.to)
      ) {
        slot = stops.length;
      } else if (isOvernightLeg(leg)) {
        slot = 0;
      } else {
        const fromIdx = stops.findIndex(
          (s, idx) => idx < stops.length - 1 && s.spot.name === leg.from
        );
        if (fromIdx !== -1) {
          slot = fromIdx + 1;
        } else {
          const toIdx = stops.findIndex(
            (s, idx) => idx > 0 && s.spot.name === leg.to
          );
          if (toIdx !== -1) {
            slot = toIdx;
          }
        }
      }
    }

    // 3. 依出發／抵達時刻安插至對應區間（含前一晚出發的夜航船）
    if (slot === null) {
      const legDep = toMinutes(leg.departureTime);
      if (legDep !== null) {
        const legArr = leg.arrivalTime
          ? toMinutes(leg.arrivalTime)
          : legDep + leg.estimatedMinutes;
        if (
          leg.arrivalTime &&
          legArr !== null &&
          legArr < legDep &&
          firstStart !== null &&
          legArr <= firstStart
        ) {
          slot = 0;
        } else if (firstStart !== null && legDep < firstStart) {
          slot = 0;
        } else if (lastEnd !== null && legDep >= lastEnd) {
          slot = stops.length;
        } else {
          let timeSlot: number | null = null;
          for (let k = 1; k < stops.length; k++) {
            const stopStart = toMinutes(stops[k].startTime);
            if (stopStart !== null && legDep < stopStart) {
              timeSlot = k;
              break;
            }
          }
          slot = timeSlot ?? stops.length;
        }
      }
    }

    // 4. 無站名配對亦無時刻時，依原本順序填入對應空隙
    if (slot === null) {
      slot = Math.min(legIndex, stops.length);
    }

    slots[slot].push({ leg, legIndex });
  });

  const pushSortedLegs = (
    target: TimelineEntry[],
    bucket: Array<{ leg: TransportLeg; legIndex: number }>
  ) => {
    const sorted = [...bucket].sort((a, b) => {
      const overnightDiff = Number(isOvernightLeg(b.leg)) - Number(isOvernightLeg(a.leg));
      if (overnightDiff !== 0) return overnightDiff;
      const aDep = toMinutes(a.leg.departureTime);
      const bDep = toMinutes(b.leg.departureTime);
      if (aDep !== null && bDep !== null && aDep !== bDep) {
        return aDep - bDep;
      }
      return a.legIndex - b.legIndex;
    });
    for (const item of sorted) {
      target.push({
        kind: 'leg',
        key: `leg-${item.leg.mode}-${item.leg.from}-${item.leg.to}-${item.legIndex}`,
        leg: item.leg,
        legIndex: item.legIndex,
      });
    }
  };

  const result: TimelineEntry[] = [];
  pushSortedLegs(result, slots[0]);
  stops.forEach((stop, stopIndex) => {
    result.push({
      kind: 'stop',
      key: stop.stopId,
      stop,
      stopIndex,
    });
    pushSortedLegs(result, slots[stopIndex + 1]);
  });

  return result;
}

interface DayTimelineProps {
  days: DayPlan[];
  activeDay: DayPlan;
  highlightedStopId?: string | null;
  feedbackMessage?: string | null;
  /** 同一則訊息已由別的區塊播報時設為 false，避免讀屏念兩次 */
  announceFeedback?: boolean;
  onUndo?: () => void;
  isReadOnlyShare?: boolean;
  onSelectDay: (dayIndex: number) => void;
  onFocusStop?: (stopId: string) => void;
  onReplaceStop: (dayIndex: number, stopId: string) => void;
  onMoveStop: (dayIndex: number, stopId: string, direction: 'up' | 'down') => void;
  onRemoveStop: (dayIndex: number, stopId: string) => void;
  onOpenAddStop?: () => void;
  onToggleStopRainBackup: (dayIndex: number, stopId: string) => void;
  onToggleDayRainBackup: (dayIndex: number, enableBackup: boolean) => void;
}

function TransportModeIcon({ mode }: { mode: TransportPreference }) {
  switch (mode) {
    case 'domestic_air':
      return <Plane size={16} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />;
    case 'ferry':
      return <Ship size={16} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />;
    case 'taiwan_tourist_shuttle':
      return <Bus size={16} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />;
    case 'rental_car':
      return <Car size={16} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />;
    case 'scooter':
    case 'youbike':
      return <Bike size={16} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />;
    case 'hsr':
    case 'tra':
    default:
      return <TrainFront size={16} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />;
  }
}

const CATEGORY_LABELS: Record<'sightseeing' | 'food' | 'indoor_backup' | 'lodging', string> = {
  sightseeing: '順路景點',
  food: '在地美食',
  indoor_backup: '室內雨備',
  lodging: '旅宿休息',
};

function isDesktopViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(min-width: 1024px)').matches;
}

export function DayTimeline({
  days,
  activeDay,
  highlightedStopId,
  feedbackMessage,
  announceFeedback = true,
  onUndo,
  isReadOnlyShare = false,
  onSelectDay,
  onFocusStop,
  onReplaceStop,
  onMoveStop,
  onRemoveStop,
  onOpenAddStop,
  onToggleStopRainBackup,
  onToggleDayRainBackup,
}: DayTimelineProps) {
  // 桌機寬螢幕預設展開各站微調列，手機直向則維持收合以保持排版精簡
  const [isEditAll, setIsEditAll] = useState<boolean>(isDesktopViewport);
  const [expandedStopId, setExpandedStopId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    const handleViewportChange = (event: MediaQueryListEvent) => {
      setIsEditAll(event.matches);
    };
    mediaQuery.addEventListener?.('change', handleViewportChange);
    return () => {
      mediaQuery.removeEventListener?.('change', handleViewportChange);
    };
  }, []);

  const hasDaySeaAlert =
    activeDay.seaRisk &&
    (activeDay.seaRisk.level === 'amber' || activeDay.seaRisk.level === 'red');
  const backupCapableStops = activeDay.stops.filter((s) => Boolean(s.backupSpot));
  const allUsingBackup =
    backupCapableStops.length > 0 &&
    backupCapableStops.every((s) => Boolean(s.isUsingBackup));
  const timelineEntries = useMemo(
    () => buildInterleavedTimeline(activeDay.stops, activeDay.legs),
    [activeDay.stops, activeDay.legs]
  );

  return (
    <section aria-label="每日時間軸與微調" className="flex flex-col gap-5">
      {/* 標題與柔和天數膠囊分頁（直接落於奶油底上，避免巢狀包覆） */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[20px] font-semibold tracking-wide text-[var(--text-primary)]">
              每日動線與時刻
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              點選序號圓點可標亮地圖位置，點卡片右下方可微調順路點與雨備
            </p>
          </div>
          {!isReadOnlyShare && (
            <button
              type="button"
              aria-pressed={isEditAll}
              onClick={() => setIsEditAll((prev) => !prev)}
              className={`tactile-btn inline-flex shrink-0 items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold ${
                isEditAll
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]'
              }`}
            >
              <SlidersHorizontal size={14} strokeWidth={1.5} aria-hidden="true" />
              <span>{isEditAll ? '完成調整' : '編輯行程'}</span>
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="切換旅遊天數"
          className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1"
        >
          {days.map((day) => {
            const isSelected = day.dayIndex === activeDay.dayIndex;
            const isSeaAlert =
              day.seaRisk &&
              (day.seaRisk.level === 'amber' || day.seaRisk.level === 'red');
            return (
              <button
                key={day.dayIndex}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  setExpandedStopId(null);
                  onSelectDay(day.dayIndex);
                }}
                className={`tactile-btn tabular-nums inline-flex shrink-0 items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold sm:text-sm ${
                  isSelected
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white shadow-sm'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:bg-[var(--accent-soft)]'
                }`}
              >
                <span>
                  第 {day.dayIndex} 天 · {day.date.slice(5).replace('-', '/')} (
                  {WEEKDAY_NAMES[day.weekday]})
                </span>
                {isSeaAlert && (
                  <Waves
                    size={14}
                    strokeWidth={1.5}
                    className={
                      isSelected ? 'shrink-0 text-white' : 'shrink-0 text-[var(--status-amber-text)]'
                    }
                    aria-label="海象注意"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 微調即時回饋橫條 */}
      {feedbackMessage && (
        <div className="flex items-center justify-between gap-3 rounded-[18px] border border-[#cfe0d3] bg-[var(--status-green-bg)] px-5 py-2 text-xs font-medium text-[var(--status-green-text)] sm:text-sm">
          <div role={announceFeedback ? 'status' : undefined} className="tabular-nums py-1.5">
            {feedbackMessage}
          </div>
          {onUndo && !isReadOnlyShare && (
            <button
              type="button"
              onClick={onUndo}
              className="tactile-btn inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3 font-semibold underline underline-offset-4"
            >
              <Undo2 size={14} strokeWidth={1.5} aria-hidden="true" />
              <span>復原</span>
            </button>
          )}
        </div>
      )}

      {/* 海象黃紅燈橫幅 + 常駐一鍵切換雨備 */}
      {hasDaySeaAlert && activeDay.seaRisk && (
        <div
          className={`flex flex-col justify-between gap-3 rounded-[20px] border px-5 py-4 sm:flex-row sm:items-center ${
            activeDay.seaRisk.level === 'red'
              ? 'border-[#e7c7c4] bg-[var(--status-red-bg)] text-[var(--status-red-text)]'
              : 'border-[#ebd8bc] bg-[var(--status-amber-bg)] text-[var(--status-amber-text)]'
          }`}
        >
          <div className="flex items-start gap-2.5 text-sm">
            <Waves size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <div className="tabular-nums font-semibold">
                海象{activeDay.seaRisk.level === 'red' ? '紅燈停航警戒' : '黃燈風浪提醒'}
                {activeDay.seaRisk.waveHeightM !== undefined &&
                  `（預估浪高 ${activeDay.seaRisk.waveHeightM} 公尺）`}
              </div>
              {activeDay.seaRisk.warning && (
                <p className="mt-0.5 text-xs leading-relaxed opacity-90">
                  {activeDay.seaRisk.warning}
                </p>
              )}
            </div>
          </div>

          {!isReadOnlyShare && backupCapableStops.length > 0 && (
            <button
              type="button"
              aria-pressed={allUsingBackup}
              onClick={() => onToggleDayRainBackup(activeDay.dayIndex, !allUsingBackup)}
              className="tactile-btn inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--radius-control)] border border-current bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              <Umbrella size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>{allUsingBackup ? '切回原訂戶外行程' : '一鍵切雨備'}</span>
            </button>
          )}
        </div>
      )}

      {/* 韓系垂直時間軸（左側細軸線 + 依動線交錯排列的交通與景點圓角卡片） */}
      <div className="relative space-y-4">
        <div
          aria-hidden="true"
          className="absolute top-6 bottom-6 left-[17px] w-[2px] bg-[var(--border-subtle)]"
        />

        {timelineEntries.map((entry) => {
          if (entry.kind === 'leg') {
            const { leg } = entry;
            return (
              <div
                key={entry.key}
                data-timeline-kind="leg"
                className="relative flex items-start gap-3.5 sm:gap-4"
              >
                <span className="relative z-10 mt-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--accent-oat)] bg-[var(--accent-oat-soft)] text-[var(--accent-oat-text)] shadow-xs">
                  <TransportModeIcon mode={leg.mode} />
                </span>

                <div className="flex-1 rounded-[20px] border border-[var(--border-subtle)] bg-[#F4F0E8] px-4 py-3.5 sm:px-5">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-full bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-oat-text)]">
                          {TRANSPORT_LABELS[leg.mode]}
                        </span>
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {leg.from} → {leg.to}
                        </span>
                      </div>
                      {leg.discountNotes.length > 0 && (
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          {leg.discountNotes.join(' · ')}
                        </p>
                      )}
                      {leg.seaRisk?.warning && (
                        <p className="tabular-nums mt-1 text-xs font-medium text-[var(--status-amber-text)]">
                          船班提醒：{leg.seaRisk.warning}
                        </p>
                      )}
                    </div>

                    <div className="tabular-nums flex flex-wrap items-center gap-2.5 text-xs sm:text-sm">
                      {leg.departureTime && leg.arrivalTime ? (
                        <span className="rounded-full bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-primary)]">
                          {leg.departureTime}–{leg.arrivalTime} · {leg.estimatedMinutes} 分
                        </span>
                      ) : (
                        <span className="rounded-full bg-[var(--bg-surface)] px-3 py-1 text-xs text-[var(--text-secondary)]">
                          預估車程 {leg.estimatedMinutes} 分鐘
                        </span>
                      )}
                      {leg.groupTotalFareTwd > 0 && (
                        <span className="font-semibold text-[var(--text-primary)]">
                          全團 NT$ {leg.groupTotalFareTwd.toLocaleString('zh-TW')}
                        </span>
                      )}
                      {leg.sourceUrl && (
                        <a
                          href={leg.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="tactile-btn inline-flex items-center gap-1 px-1.5 text-xs font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--accent-primary)]"
                        >
                          <span>查看船班公告</span>
                          <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          }

          const { stop, stopIndex: index } = entry;
          const isHighlighted = highlightedStopId === stop.stopId;
          const isFirst = index === 0;
          const isLast = index === activeDay.stops.length - 1;
          const showActions = isEditAll || expandedStopId === stop.stopId;

          return (
            <div
              key={entry.key}
              data-timeline-kind="stop"
              className="relative flex items-start gap-3 sm:gap-4"
            >
                {/* 時間軸序號圓點（44x44px 觸控熱區，對齊垂直細線） */}
                <button
                  type="button"
                  aria-label={`在地圖標亮第 ${index + 1} 站：${stop.spot.name}`}
                  onClick={() => onFocusStop?.(stop.stopId)}
                  className="tactile-btn relative z-10 -ml-1 mt-3 inline-flex shrink-0 items-center justify-center rounded-full p-1"
                >
                  <span
                    className={`tabular-nums inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-[var(--bg-canvas)] text-xs font-bold text-white shadow-sm ${
                      isHighlighted
                        ? 'bg-[var(--accent-rose-text)]'
                        : 'bg-[var(--accent-primary)]'
                    }`}
                  >
                    {index + 1}
                  </span>
                </button>

                {/* 純白奶油圓角行程卡 */}
                <article
                  id={`stop-card-${stop.stopId}`}
                  className={`morandi-card flex-1 px-5 py-5 transition-all duration-150 sm:px-6 sm:py-6 ${
                    isHighlighted
                      ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-soft)]'
                      : ''
                  }`}
                >
                  {/* 低飽和莫蘭迪膠囊標籤列（時間、分類、門票與狀態） */}
                  <div className="tabular-nums flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent-primary-deep)]">
                      <Clock size={12} strokeWidth={1.5} aria-hidden="true" />
                      <span>
                        {stop.startTime}–{stop.endTime} · 停留 {stop.spot.stayMinutes} 分
                      </span>
                    </span>

                    <span className="inline-flex items-center rounded-full bg-[var(--accent-oat-soft)] px-3 py-1 text-xs font-medium text-[var(--accent-oat-text)]">
                      {CATEGORY_LABELS[stop.spot.category]}
                    </span>

                    <span
                      className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ${
                        stop.spot.estimatedCostTwd === 0
                          ? 'bg-[var(--status-green-bg)] text-[var(--status-green-text)]'
                          : 'bg-[var(--accent-rose-soft)] text-[var(--accent-rose-text)]'
                      }`}
                    >
                      {stop.spot.estimatedCostTwd === 0
                        ? '免門票'
                        : `預估每人 NT$ ${stop.spot.estimatedCostTwd.toLocaleString('zh-TW')}`}
                    </span>

                    {stop.isUsingBackup && (
                      <span className="inline-flex items-center rounded-full bg-[var(--status-green-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-green-text)]">
                        已啟用室內雨備
                      </span>
                    )}
                  </div>

                  {/* 景點名稱與輔助特性 */}
                  <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h3 className="text-[17px] font-semibold tracking-wide text-[var(--text-primary)] sm:text-[18px]">
                        {stop.spot.name}
                      </h3>

                      {(() => {
                        const visibleTags = [
                          ...new Set(
                            (stop.spot.tags ?? []).filter((t) => Boolean(SPOT_TAG_LABELS[t]))
                          ),
                        ].slice(0, 3);
                        if (visibleTags.length === 0) return null;
                        return (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {visibleTags.map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]"
                              >
                                {SPOT_TAG_LABELS[tag]}
                              </span>
                            ))}
                          </div>
                        );
                      })()}

                      {(stop.spot.isIndoor || stop.spot.wheelchairAndStrollerFriendly) && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                          {stop.spot.isIndoor && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5">
                              <Home size={12} strokeWidth={1.5} aria-hidden="true" />
                              <span>室內空間</span>
                            </span>
                          )}
                          {stop.spot.wheelchairAndStrollerFriendly && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5">
                              <Accessibility size={12} strokeWidth={1.5} aria-hidden="true" />
                              <span>無障礙／推車友善</span>
                            </span>
                          )}
                        </div>
                      )}

                      {stop.spot.tips && (
                        <p className="mt-2.5 max-w-prose text-[13px] leading-relaxed text-[var(--text-secondary)]">
                          {stop.spot.tips}
                        </p>
                      )}

                      {stop.backupSpot && (
                        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-3 py-1 text-xs text-[var(--text-secondary)]">
                          <Umbrella size={13} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                          <span>
                            {stop.isUsingBackup
                              ? `原訂戶外行程：${stop.backupSpot.name}`
                              : `配對室內雨備：${stop.backupSpot.name}`}
                          </span>
                        </p>
                      )}
                    </div>

                    {/* 右側柔和文字動作 */}
                    <div className="no-print flex shrink-0 flex-wrap items-center gap-2 self-start">
                      <a
                        href={stop.googleMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="tactile-btn inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary-deep)]"
                      >
                        <MapPin size={14} strokeWidth={1.5} aria-hidden="true" />
                        <span>看 Google 評價與照片</span>
                        <ExternalLink size={12} strokeWidth={1.5} aria-hidden="true" />
                      </a>

                      {!isReadOnlyShare && !isEditAll && (
                        <button
                          type="button"
                          aria-expanded={expandedStopId === stop.stopId}
                          aria-label={`調整：${stop.spot.name}`}
                          onClick={() =>
                            setExpandedStopId((prev) =>
                              prev === stop.stopId ? null : stop.stopId
                            )
                          }
                          className="tactile-btn inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary-deep)]"
                        >
                          <SlidersHorizontal size={13} strokeWidth={1.5} aria-hidden="true" />
                          <span>{expandedStopId === stop.stopId ? '收合' : '調整'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 展開後的柔和圓角 44px 微調按鈕群 */}
                  {!isReadOnlyShare && showActions && (
                    <div
                      role="group"
                      aria-label={`${stop.spot.name}行程微調操作`}
                      className="no-print mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-4"
                    >
                      <button
                        type="button"
                        aria-label={`換順路點：${stop.spot.name}`}
                        onClick={() => onReplaceStop(activeDay.dayIndex, stop.stopId)}
                        className="tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-medium text-[var(--accent-primary-deep)] hover:border-[var(--accent-primary)]"
                      >
                        <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />
                        <span>換順路點</span>
                      </button>

                      <button
                        type="button"
                        disabled={isFirst}
                        aria-label={`上移：${stop.spot.name}`}
                        onClick={() => onMoveStop(activeDay.dayIndex, stop.stopId, 'up')}
                        className="tactile-btn inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                      >
                        <ArrowUp size={14} strokeWidth={1.5} aria-hidden="true" />
                        <span>上移</span>
                      </button>

                      <button
                        type="button"
                        disabled={isLast}
                        aria-label={`下移：${stop.spot.name}`}
                        onClick={() => onMoveStop(activeDay.dayIndex, stop.stopId, 'down')}
                        className="tactile-btn inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                      >
                        <ArrowDown size={14} strokeWidth={1.5} aria-hidden="true" />
                        <span>下移</span>
                      </button>

                      {stop.backupSpot && (
                        <button
                          type="button"
                          aria-pressed={Boolean(stop.isUsingBackup)}
                          aria-label={`切雨備：${stop.spot.name}`}
                          onClick={() =>
                            onToggleStopRainBackup(activeDay.dayIndex, stop.stopId)
                          }
                          className={`tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border px-3.5 py-2 text-xs font-medium ${
                            stop.isUsingBackup
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary-deep)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                          }`}
                        >
                          <Umbrella size={14} strokeWidth={1.5} aria-hidden="true" />
                          <span>{stop.isUsingBackup ? '切回原點' : '切雨備'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        aria-label={`刪除：${stop.spot.name}`}
                        onClick={() => onRemoveStop(activeDay.dayIndex, stop.stopId)}
                        className="tactile-btn inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--status-red-text)] hover:bg-[var(--status-red-bg)]"
                      >
                        <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
                        <span>刪除</span>
                      </button>
                    </div>
                  )}
                </article>
              </div>
            );
        })}

        {activeDay.stops.length === 0 && (
          <div className="morandi-card ml-12 px-6 py-12 text-center text-sm text-[var(--text-secondary)]">
            當天暫無安排固定景點，可保留彈性逛街或回飯店休息。
          </div>
        )}
      </div>

      {!isReadOnlyShare && onOpenAddStop && (
        <button
          type="button"
          onClick={onOpenAddStop}
          className="no-print tactile-btn ml-12 inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-sm font-semibold text-[var(--accent-primary-deep)] hover:border-[var(--accent-primary)]"
        >
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>加景點</span>
        </button>
      )}
    </section>
  );
}
