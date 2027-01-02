import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bike,
  Bus,
  Car,
  ExternalLink,
  Footprints,
  Map as MapIcon,
  Navigation,
  Plane,
  Plus,
  RefreshCw,
  Ship,
  SlidersHorizontal,
  TrainFront,
  Trash2,
  Umbrella,
  Waves,
} from 'lucide-react';
import { bookingLinks } from '../lib/bookingLinks';
import {
  isFarByBus,
  isWalk,
  LEG_OPTION_LABELS,
  legDirectionsUrl,
  legLabel,
  optionDirectionsUrl,
  RAIL_SITE,
} from '../lib/legDirections';
import { SpotPhoto } from './SpotPhoto';
import { DayForecast } from './DayForecast';
import type {
  DayPlan,
  DayStop,
  Stay,
  TransportLeg,
  TransportPreference,
  TripInput,
} from '../../schema/trip';
import { adviseLeg, METRO_REGIONS } from '../../engine/legOptions';
import { openHoursText } from '../../engine/openHours';
import { STAY_BACK_NOTE, STAY_OUT_NOTE, staySpot, WALK_NOTE } from '../../engine/planner';
import { spotKind } from '../lib/spotKind';
import type { MapLodging } from '../lib/mapLodging';
import { SPOT_TAG_LABELS, WEEKDAY_NAMES } from '../constants/labels';

const LazyTaiwanMap = lazy(() => import('./TaiwanMap'));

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
  activeDay: DayPlan;
  group: TripInput['group'];
  highlightedStopId?: string | null;
  isReadOnlyShare?: boolean;
  /** 昨晚和今晚選定的住處 */
  lastNight?: Stay;
  tonight?: Stay;
  mapLodgings?: MapLodging[];
  /** 排在第一站前面，放早餐建議 */
  morningSlot?: ReactNode;
  onFocusStop?: (stopId: string | null) => void;
  onOpenMap?: () => void;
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

export function isDesktopViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(min-width: 1024px)').matches;
}

const formatTwd = (amount: number) => `NT$ ${amount.toLocaleString('zh-TW')}`;

const ROW = 'grid grid-cols-[62px_minmax(0,1fr)] gap-x-4 sm:grid-cols-[104px_minmax(0,1fr)] sm:gap-x-6';
const TEXT_ACTION =
  'tactile-btn inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4 hover:decoration-[var(--accent-primary)]';
const EDIT_ACTION =
  'tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-strong)] px-3 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)]';

const HIGHLIGHTS_SHOWN = 4;
const Highlights = ({ items }: { items: NonNullable<DayStop['spot']['highlights']> }) => (
  <dl className="tabular-nums">
    {items.map(({ name, note }) => (
      <div key={name} className="border-b border-[var(--border-subtle)] py-2">
        <dt className="text-[15px] font-semibold text-[var(--text-primary)]">{name}</dt>
        <dd className="text-sm leading-relaxed text-[var(--text-secondary)]">{note}</dd>
      </div>
    ))}
  </dl>
);

export function DayTimeline({
  activeDay,
  group,
  highlightedStopId,
  isReadOnlyShare = false,
  lastNight,
  tonight,
  mapLodgings,
  morningSlot,
  onFocusStop,
  onOpenMap,
  onReplaceStop,
  onMoveStop,
  onRemoveStop,
  onOpenAddStop,
  onToggleStopRainBackup,
  onToggleDayRainBackup,
}: DayTimelineProps) {
  // 桌機右側有固定地圖；手機則在點到的景點下面就地展開
  const [isDesktop, setIsDesktop] = useState<boolean>(isDesktopViewport);
  const [isEditAll, setIsEditAll] = useState<boolean>(isDesktopViewport);
  const [expandedStopId, setExpandedStopId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    const handleViewportChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches);
      setIsEditAll(event.matches);
    };
    mediaQuery.addEventListener?.('change', handleViewportChange);
    return () => {
      mediaQuery.removeEventListener?.('change', handleViewportChange);
    };
  }, []);

  const { stops, seaRisk } = activeDay;
  const hasDaySeaAlert = seaRisk && seaRisk.level !== 'green';
  const backupCapableStops = stops.filter((s) => Boolean(s.backupSpot));
  const allUsingBackup =
    backupCapableStops.length > 0 &&
    backupCapableStops.every((s) => Boolean(s.isUsingBackup));
  const timelineEntries = useMemo(
    () => buildInterleavedTimeline(stops, activeDay.legs),
    [stops, activeDay.legs]
  );
  const [, month, date] = activeDay.date.split('-').map(Number);

  return (
    <section aria-label="每日時間軸與微調">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 pb-6">
        <div>
          <h2 className="tabular-nums font-display text-[34px] leading-tight text-[var(--text-primary)] sm:text-[44px]">
            第 {activeDay.dayIndex} 天
          </h2>
          <p className="tabular-nums mt-1 text-sm text-[var(--text-secondary)]">
            {month}/{date} 週{WEEKDAY_NAMES[activeDay.weekday]}
            {stops.length > 1 &&
              `，${stops.length} 站，從${stops[0].spot.name}走到${stops[stops.length - 1].spot.name}`}
          </p>
          <DayForecast day={activeDay} />
        </div>
        <div className="no-print flex flex-wrap items-center gap-x-5">
          <a
            href={activeDay.googleMapsRouteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={TEXT_ACTION}
          >
            <Navigation size={15} strokeWidth={1.5} aria-hidden="true" />
            Google 路線
          </a>
          {onOpenMap && (
            <button type="button" onClick={onOpenMap} className={`${TEXT_ACTION} lg:hidden`}>
              <MapIcon size={15} strokeWidth={1.5} aria-hidden="true" />
              整天地圖
            </button>
          )}
          {!isReadOnlyShare && (
            <button
              type="button"
              aria-pressed={isEditAll}
              onClick={() => setIsEditAll((prev) => !prev)}
              className={TEXT_ACTION}
            >
              <SlidersHorizontal size={15} strokeWidth={1.5} aria-hidden="true" />
              {isEditAll ? '完成調整' : '編輯行程'}
            </button>
          )}
        </div>
      </div>

      {hasDaySeaAlert && (
        <div
          className={`mb-6 flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center ${
            seaRisk.level === 'red'
              ? 'bg-[var(--status-red-bg)] text-[var(--status-red-text)]'
              : seaRisk.level === 'orange'
                ? 'bg-[var(--status-orange-bg)] text-[var(--status-orange-text)]'
                : 'bg-[var(--status-amber-bg)] text-[var(--status-amber-text)]'
          }`}
        >
          <div className="flex items-start gap-2.5 text-sm">
            <Waves size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <div className="tabular-nums font-semibold">
                海象
                {seaRisk.level === 'red'
                  ? '紅燈停航警戒'
                  : seaRisk.level === 'orange'
                    ? '橘燈，船班可能停開'
                    : '黃燈風浪提醒'}
                {seaRisk.waveHeightM !== undefined &&
                  `（預估浪高 ${seaRisk.waveHeightM} 公尺）`}
              </div>
              {seaRisk.warning && <p className="mt-0.5 leading-relaxed">{seaRisk.warning}</p>}
            </div>
          </div>

          {!isReadOnlyShare && backupCapableStops.length > 0 && (
            <button
              type="button"
              aria-pressed={allUsingBackup}
              onClick={() => onToggleDayRainBackup(activeDay.dayIndex, !allUsingBackup)}
              className="tactile-btn inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--radius-control)] border border-current bg-[var(--bg-surface)] px-4 text-sm font-semibold"
            >
              <Umbrella size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>{allUsingBackup ? '切回原訂戶外行程' : '一鍵切雨備'}</span>
            </button>
          )}
        </div>
      )}

      {morningSlot}

      <div className="border-b border-[var(--border-strong)]">
        {timelineEntries.map((entry, entryIndex) => {
          if (entry.kind === 'leg') {
            const { leg } = entry;
            const prev = timelineEntries[entryIndex - 1];
            const next = timelineEntries[entryIndex + 1];
            const stayAt = (note: string, stay?: Stay) =>
              stay && leg.discountNotes.includes(note) ? staySpot(stay) : undefined;
            const fromSpot = prev?.kind === 'stop' ? prev.stop.spot : stayAt(STAY_OUT_NOTE, lastNight);
            const toSpot = next?.kind === 'stop' ? next.stop.spot : stayAt(STAY_BACK_NOTE, tonight);
            // 夾在兩站之間的短程只寫怎麼去、多久，起訖站名留給讀屏
            const isBetweenStops = prev?.kind === 'stop' && next?.kind === 'stop';
            const directionsUrl = legDirectionsUrl(leg, fromSpot, toSpot);
            const advice = fromSpot && toSpot ? adviseLeg(leg, fromSpot, toSpot, group) : undefined;
            return (
              <div
                key={entry.key}
                data-timeline-kind="leg"
                className={`${ROW} text-sm text-[var(--text-secondary)] ${
                  isBetweenStops ? 'pb-5' : 'border-t border-[var(--border-strong)] py-5'
                }`}
              >
                <div className="tabular-nums pt-0.5">
                  {!isBetweenStops && leg.departureTime}
                </div>
                <div>
                  <div className="tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1.5">
                      {isWalk(leg) ? (
                        <Footprints size={16} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                      ) : (
                        <TransportModeIcon mode={leg.mode} />
                      )}
                      {leg.mode === 'taiwan_tourist_shuttle' && !isWalk(leg) && fromSpot
                        ? METRO_REGIONS.has(fromSpot.region)
                          ? '捷運或公車'
                          : '公車'
                        : legLabel(leg)}
                    </span>
                    <span
                      className={
                        isBetweenStops ? 'sr-only' : 'font-semibold text-[var(--text-primary)]'
                      }
                    >
                      {leg.train
                        ? `${leg.train.fromStation}站 → ${leg.train.toStation}站`
                        : `${leg.from} → ${leg.to}`}
                    </span>
                    <span>
                      {leg.train ? '' : '約 '}
                      {leg.estimatedMinutes} 分
                    </span>
                    {!isBetweenStops && leg.arrivalTime && <span>{leg.arrivalTime} 到</span>}
                    {leg.groupTotalFareTwd > 0 && (
                      <span className="font-semibold text-[var(--text-primary)]">
                        全團{isBetweenStops ? '約' : ''} {formatTwd(leg.groupTotalFareTwd)}
                      </span>
                    )}
                  </div>
                  {leg.discountNotes.length > Number(isWalk(leg)) && (
                    <p className="mt-1 leading-relaxed">
                      {leg.discountNotes.filter((n) => n !== WALK_NOTE).join('，')}
                    </p>
                  )}
                  {advice && (
                    <p className="tabular-nums mt-1 leading-relaxed">
                      <strong className="font-semibold text-[var(--text-primary)]">
                        {advice.switchTo ? `建議改${advice.switchTo.kind === 'taxi' ? '搭計程車' : '走路'}` : '建議照這樣去'}
                      </strong>
                      ：{advice.reason}
                    </p>
                  )}
                  {isFarByBus(leg, fromSpot, toSpot) && (
                    <p className="mt-1 leading-relaxed text-[var(--status-amber-text)]">
                      這段路比較遠，公車班次可能很少，先查好班次，不行就叫車或租車。
                    </p>
                  )}
                  {directionsUrl && (
                    <a
                      href={directionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`查路線：${leg.from}到${leg.to}`}
                      className={`${TEXT_ACTION} no-print mr-5`}
                    >
                      {leg.mode === 'taiwan_tourist_shuttle' && !isWalk(leg) ? '查公車怎麼搭' : '查路線'}
                      <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                    </a>
                  )}
                  {fromSpot && toSpot && advice?.alternatives.map((option) => (
                    <a
                      key={option.kind}
                      href={optionDirectionsUrl(option.kind, fromSpot, toSpot)}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`改${LEG_OPTION_LABELS[option.kind]}：${leg.from}到${leg.to}`}
                      className={`${TEXT_ACTION} tabular-nums no-print mr-5`}
                    >
                      {LEG_OPTION_LABELS[option.kind]}約 {option.minutes} 分
                      {option.groupFareTwd > 0 && `，全團約 ${formatTwd(option.groupFareTwd)}`}
                      <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                    </a>
                  ))}
                  {RAIL_SITE[leg.mode] && (
                    <a
                      href={RAIL_SITE[leg.mode]!.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${TEXT_ACTION} no-print mr-5`}
                    >
                      {RAIL_SITE[leg.mode]!.label}
                      <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                    </a>
                  )}
                  {leg.seaRisk?.warning && (
                    <p className="mt-1 text-[var(--status-amber-text)]">
                      船班提醒：{leg.seaRisk.warning}
                    </p>
                  )}
                  {leg.sourceUrl && (
                    <a
                      href={leg.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={TEXT_ACTION}
                    >
                      查看船班公告
                      <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            );
          }

          const { stop, stopIndex: index } = entry;
          const { spot } = stop;
          const isHighlighted = highlightedStopId === stop.stopId;
          const hours = openHoursText(spot, activeDay.weekday);
          const showActions = isEditAll || expandedStopId === stop.stopId;
          const tags = [
            ...new Set((spot.tags ?? []).filter((t) => Boolean(SPOT_TAG_LABELS[t]))),
          ].slice(0, spot.style ? 2 : 3);

          return (
            <div
              key={entry.key}
              data-timeline-kind="stop"
              className={`${ROW} border-t border-[var(--border-strong)] pt-6 pb-5`}
            >
              <div className="tabular-nums">
                <div className="text-[21px] font-bold leading-8 text-[var(--text-primary)] sm:text-[30px] sm:leading-10">
                  {stop.startTime}
                </div>
                <div className="text-sm text-[var(--text-secondary)]">第 {index + 1} 站</div>
                <div className="text-sm font-semibold text-[var(--accent-primary-deep)]">{spotKind(spot)}</div>
              </div>

              <article id={`stop-card-${stop.stopId}`} className="scroll-mt-24">
                <h3 className="font-display text-[24px] leading-8 sm:text-[32px] sm:leading-10">
                  <button
                    type="button"
                    aria-pressed={isHighlighted}
                    onClick={() => onFocusStop?.(isHighlighted ? null : stop.stopId)}
                    className={`tactile-btn text-left decoration-2 underline-offset-[6px] hover:underline ${
                      isHighlighted
                        ? 'text-[var(--accent-primary)] underline'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {spot.name}
                  </button>
                </h3>

                <SpotPhoto
                  spot={spot}
                  className={
                    spot.category === 'food'
                      ? 'mt-3 aspect-[3/2] w-3/5 sm:w-2/5'
                      : 'mt-3 aspect-[3/2] w-[calc(100%+1.25rem)] max-w-none sm:w-full'
                  }
                />

                <div className="tabular-nums mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[var(--text-secondary)]">
                  <span>停 {spot.stayMinutes} 分</span>
                  {hours && <span>當天營業 {hours}</span>}
                  <span className="font-semibold text-[var(--text-primary)]">
                    {spot.estimatedCostTwd === 0
                      ? spot.priceSource === 'estimated_by_category' ? '通常免門票' : '免門票'
                      : `每人約 ${formatTwd(spot.estimatedCostTwd)}`}
                  </span>
                  {spot.style && <span className="font-semibold text-[var(--text-primary)]">{spot.style}</span>}
                  {tags.map((tag) => (
                    <span key={tag}>{SPOT_TAG_LABELS[tag]}</span>
                  ))}
                  {spot.wheelchairAndStrollerFriendly && <span>無障礙／推車友善</span>}
                  {stop.isUsingBackup && (
                    <span className="font-semibold text-[var(--status-green-text)]">
                      已改走室內雨備
                    </span>
                  )}
                </div>

                {spot.tips && (
                  <p className="mt-3 max-w-prose whitespace-pre-line text-[15px] leading-relaxed text-[var(--text-primary)]">
                    {spot.tips}
                  </p>
                )}

                {spot.highlights && (
                  <div className="mt-4 max-w-prose">
                    <h4 className="text-[15px] font-bold text-[var(--text-primary)]">裡面可以逛</h4>
                    <Highlights items={spot.highlights.slice(0, HIGHLIGHTS_SHOWN)} />
                    {spot.highlights.length > HIGHLIGHTS_SHOWN && (
                      <details className="no-print">
                        <summary className="tactile-btn min-h-[44px] cursor-pointer py-3 text-sm font-semibold text-[var(--accent-primary-deep)]">
                          再看 {spot.highlights.length - HIGHLIGHTS_SHOWN} 個
                        </summary>
                        <Highlights items={spot.highlights.slice(HIGHLIGHTS_SHOWN)} />
                      </details>
                    )}
                  </div>
                )}

                {stop.backupSpot && (
                  <p className="mt-3 flex items-center gap-1.5 text-sm text-[var(--text-secondary)]">
                    <Umbrella size={14} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                    {stop.isUsingBackup
                      ? `原訂戶外行程：${stop.backupSpot.name}`
                      : `下雨改去：${stop.backupSpot.name}`}
                  </p>
                )}

                {isHighlighted && !isDesktop && (
                  <div className="map-sheet-enter no-print mt-4 h-[280px]">
                    <Suspense
                      fallback={
                        <p className="py-8 text-sm text-[var(--text-secondary)]">地圖載入中…</p>
                      }
                    >
                      <LazyTaiwanMap
                        day={activeDay}
                        lodgings={mapLodgings}
                        highlightedStopId={highlightedStopId}
                        onSelectStop={onFocusStop}
                      />
                    </Suspense>
                  </div>
                )}

                <div className="no-print mt-1 flex flex-wrap items-center gap-x-5">
                  <a
                    href={stop.googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={TEXT_ACTION}
                  >
                    看評價與照片
                    <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                  </a>
                  {bookingLinks(spot).map(({ label, url }) => (
                    <a
                      key={label}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={TEXT_ACTION}
                    >
                      {label}
                      <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                    </a>
                  ))}
                  {!isReadOnlyShare && !isEditAll && (
                    <button
                      type="button"
                      aria-expanded={showActions}
                      aria-label={`調整：${spot.name}`}
                      onClick={() =>
                        setExpandedStopId((prev) => (prev === stop.stopId ? null : stop.stopId))
                      }
                      className={TEXT_ACTION}
                    >
                      {showActions ? '收合' : '調整'}
                    </button>
                  )}
                </div>

                {!isReadOnlyShare && showActions && (
                  <div
                    role="group"
                    aria-label={`${spot.name}行程微調操作`}
                    className="no-print mt-2 flex flex-wrap items-center gap-2"
                  >
                    <button
                      type="button"
                      aria-label={`換順路點：${spot.name}`}
                      onClick={() => onReplaceStop(activeDay.dayIndex, stop.stopId)}
                      className={EDIT_ACTION}
                    >
                      <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />
                      換順路點
                    </button>
                    {stop.backupSpot && (
                      <button
                        type="button"
                        aria-pressed={Boolean(stop.isUsingBackup)}
                        aria-label={`切雨備：${spot.name}`}
                        onClick={() => onToggleStopRainBackup(activeDay.dayIndex, stop.stopId)}
                        className={EDIT_ACTION}
                      >
                        <Umbrella size={14} strokeWidth={1.5} aria-hidden="true" />
                        {stop.isUsingBackup ? '切回原點' : '切雨備'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={index === 0}
                      aria-label={`上移：${spot.name}`}
                      onClick={() => onMoveStop(activeDay.dayIndex, stop.stopId, 'up')}
                      className={EDIT_ACTION}
                    >
                      <ArrowUp size={14} strokeWidth={1.5} aria-hidden="true" />
                      上移
                    </button>
                    <button
                      type="button"
                      disabled={index === stops.length - 1}
                      aria-label={`下移：${spot.name}`}
                      onClick={() => onMoveStop(activeDay.dayIndex, stop.stopId, 'down')}
                      className={EDIT_ACTION}
                    >
                      <ArrowDown size={14} strokeWidth={1.5} aria-hidden="true" />
                      下移
                    </button>
                    <button
                      type="button"
                      aria-label={`刪除：${spot.name}`}
                      onClick={() => onRemoveStop(activeDay.dayIndex, stop.stopId)}
                      className={`${EDIT_ACTION} text-[var(--status-red-text)]`}
                    >
                      <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
                      刪除
                    </button>
                  </div>
                )}
              </article>
            </div>
          );
        })}

        {stops.length === 0 && (
          <p className="border-t border-[var(--border-strong)] py-10 text-[var(--text-secondary)]">
            這天還沒排景點，可以留著逛街或休息。
          </p>
        )}
      </div>

      {!isReadOnlyShare && onOpenAddStop && (
        <button
          type="button"
          onClick={onOpenAddStop}
          className="no-print tactile-btn mt-5 inline-flex min-h-[52px] items-center gap-2 text-[19px] font-bold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4 hover:decoration-[var(--accent-primary)]"
        >
          <Plus size={18} strokeWidth={1.5} aria-hidden="true" />
          加景點
        </button>
      )}
    </section>
  );
}
