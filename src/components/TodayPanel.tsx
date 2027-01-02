import { useEffect, useMemo, useState } from 'react';
import { AlarmClock, Armchair, Clock, Images, Navigation, ReceiptText, Umbrella } from 'lucide-react';
import { openHoursText } from '../../engine/openHours';
import { hhMmToMinutes, localTransport, minutesToHhMm, STAY_BACK_NOTE, staySpot } from '../../engine/planner';
import { dayProgress, rescueDay, spanText, type Situation } from '../../engine/today';
import { stayOfDay, type TripPlanResult } from '../../schema/trip';
import { getLocalTodayDateString } from '../lib/engineAdapter';
import { legLabel, navigateMode, navigateUrl, routeMapUrl } from '../lib/legDirections';

interface TodayPanelProps {
  plan: TripPlanResult;
  selectedDayIndex: number;
  isReadOnly: boolean;
  onSelectDay: (dayIndex: number) => void;
  onApply: (title: string, plan: TripPlanResult) => void;
  onOpenLedger: () => void;
  onOpenMemoir: () => void;
}

/** 半分鐘更新一次；手機鎖住再打開時馬上更新 */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return now;
}

const KINDS = [
  { kind: 'overslept', label: '晚起了', Icon: AlarmClock },
  { kind: 'late', label: '會晚到', Icon: Clock },
  { kind: 'tired', label: '累了', Icon: Armchair },
  { kind: 'rain', label: '下雨了', Icon: Umbrella },
] as const;
type Kind = (typeof KINDS)[number]['kind'];

const DELAYS = [30, 60, 90, 120];
const PRIMARY =
  'tactile-btn flex min-h-[56px] w-full items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-5 text-[17px] font-bold text-white hover:bg-[var(--accent-primary-hover)] sm:w-auto sm:max-w-md';
const TOGGLE =
  'tactile-btn tabular-nums inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] border px-3 text-[15px] font-semibold';
const ON = 'border-[var(--accent-primary-deep)] bg-[var(--accent-primary-deep)] text-white';
const OFF = 'border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]';

/** 旅途當天：現在在哪、下一站怎麼去，計畫有變時給算好的選擇；玩完之後換成做回憶錄 */
export function TodayPanel({ plan, selectedDayIndex, isReadOnly, onSelectDay, onApply, onOpenLedger, onOpenMemoir }: TodayPanelProps) {
  const now = useNow();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const day = plan.days.find((d) => d.date === getLocalTodayDateString(now));
  const [kind, setKind] = useState<Kind | null>(null);
  const [delay, setDelay] = useState(DELAYS[0]);
  const [leaveOffset, setLeaveOffset] = useState(0);

  const firstLeave = Math.ceil((nowMin + 15) / 30) * 30;
  const situation = useMemo((): Situation | null => {
    if (!kind) return null;
    if (kind === 'late') return { kind, minutes: delay };
    if (kind === 'overslept') return { kind, leaveAt: firstLeave + leaveOffset };
    return { kind };
  }, [kind, delay, firstLeave, leaveOffset]);
  const dayIndex = day?.dayIndex;
  const rescue = useMemo(
    () => (situation && dayIndex !== undefined ? rescueDay(plan, dayIndex, nowMin, situation) : null),
    [plan, dayIndex, nowMin, situation]
  );

  const isOver = plan.days[plan.days.length - 1].date < getLocalTodayDateString(now);
  if (isOver) {
    return (
      <section aria-labelledby="memoir-title" className="no-print border-b border-[var(--border-strong)] pb-8">
        <h2 id="memoir-title" className="font-display text-[34px] leading-tight text-[var(--text-primary)] sm:text-[44px]">
          這趟玩完了
        </h2>
        <p className="mt-3 text-[15px] leading-relaxed text-[var(--text-secondary)]">
          從相簿選這幾天的照片，照拍攝時間排到每一站，做成回憶錄。照片只留在你的裝置。
        </p>
        <button type="button" aria-haspopup="dialog" onClick={onOpenMemoir} className={`mt-5 ${PRIMARY}`}>
          <Images size={20} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
          做成回憶錄
        </button>
      </section>
    );
  }
  if (!day || day.stops.length === 0) return null;
  if (selectedDayIndex !== day.dayIndex) {
    return (
      <button
        type="button"
        onClick={() => onSelectDay(day.dayIndex)}
        className="tactile-btn no-print text-[15px] font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4"
      >
        回到今天的行程
      </button>
    );
  }

  const { current, next, leg, isOnTheWay, visitedCount } = dayProgress(day, nowMin);
  const modes = localTransport(plan.input);
  const tonight = stayOfDay(plan.input, day.dayIndex);
  const isGoingHome = !next && leg?.discountNotes.includes(STAY_BACK_NOTE);
  const stationName = (name: string) => (leg?.mode === 'hsr' ? `高鐵${name}站` : `${name}車站`);
  const railStation = leg?.train && !isOnTheWay ? stationName(leg.train.fromStation) : undefined;
  const target = railStation ?? next?.spot ?? (isGoingHome && tonight ? staySpot(tonight) : undefined);
  const targetName = railStation ?? next?.spot.name ?? (isGoingHome ? tonight?.name : undefined);
  // 路線圖的起點：剛下車的車站、上一站，或昨晚的住處；第一天從家裡出發就不知道
  const lastNight = stayOfDay(plan.input, day.dayIndex - 1);
  const start = leg?.train && isOnTheWay
    ? stationName(leg.train.toStation)
    : day.stops.find((s) => s.spot.name === leg?.from)?.spot ?? (lastNight && lastNight.name === leg?.from ? staySpot(lastNight) : undefined);
  const travelMode = navigateMode(leg?.train ? undefined : leg, modes);
  const isByRoad = leg?.mode !== 'domestic_air' && leg?.mode !== 'ferry';
  const routeMap = start && target && isByRoad && navigator.onLine ? routeMapUrl(start, target, travelMode) : null;
  // 車已經到站，剩下的就是從車站過去
  const hasArrived = isOnTheWay && leg?.arrivalTime !== undefined && hhMmToMinutes(leg.arrivalTime) <= nowMin;
  const isDone = !next && !current && (!leg || hasArrived);
  const heading = next?.spot.name ?? (isDone ? '今天走完了' : (targetName ?? (isOnTheWay ? '回家路上' : '準備回家')));
  const label = next
    ? isOnTheWay ? '正在前往' : visitedCount === 0 ? '第一站' : '下一站'
    : isDone ? '今天' : '接下來';
  const tomorrow = plan.days.find((d) => d.dayIndex === day.dayIndex + 1)?.stops[0];
  const hours = next && openHoursText(next.spot, day.weekday);
  const minutesLeft = leg?.departureTime ? hhMmToMinutes(leg.departureTime) - nowMin : undefined;
  const kinds = KINDS.filter((k) => k.kind !== 'overslept' || visitedCount <= 1 || nowMin < 12 * 60);
  const toggleKind = (value: Kind) => {
    setKind(kind === value ? null : value);
    setDelay(DELAYS[0]);
    setLeaveOffset(0);
  };

  return (
    <section aria-labelledby="today-title" className="no-print tabular-nums border-b border-[var(--border-strong)] pb-8">
      <p className="text-sm text-[var(--text-secondary)]">
        現在 {minutesToHhMm(nowMin)}
        {current && `，在${current.spot.name}待到 ${current.endTime}`}
      </p>
      <h2 id="today-title" className="mt-4">
        <span className="block text-[15px] font-bold text-[var(--accent-primary)]">{label}</span>
        <span className="mt-1 block font-display text-[34px] leading-tight text-[var(--text-primary)] sm:text-[44px]">
          {heading}
        </span>
      </h2>
      <div className="mt-3 space-y-1 text-[15px] leading-relaxed text-[var(--text-primary)]">
        {leg?.departureTime && !hasArrived && (
          <p>
            <strong>{leg.departureTime} {leg.train ? `在${leg.train.fromStation}上車` : '出發'}</strong>
            {minutesLeft !== undefined && minutesLeft > 0 && `，還有 ${spanText(minutesLeft)}`}
          </p>
        )}
        {leg && !hasArrived && (
          <p>
            {legLabel(leg)}約 {spanText(leg.estimatedMinutes)}
            {leg.arrivalTime && `，${leg.arrivalTime} 到${leg.train ? leg.train.toStation : ''}`}
          </p>
        )}
        {next && (
          <p className="text-[var(--text-secondary)]">
            {next.startTime} 開始，待到 {next.endTime}
            {hours && `；今天營業 ${hours}`}
          </p>
        )}
        {!next && tomorrow && (
          <p className="text-[var(--text-secondary)]">明天 {tomorrow.startTime} 從{tomorrow.spot.name}開始</p>
        )}
      </div>
      {routeMap && !isDone && (
        <iframe
          title={`到${targetName}的路線圖`}
          src={routeMap}
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          className="mt-5 block h-[300px] w-full border border-[var(--border-strong)]"
        />
      )}
      {target && !isDone && (
        <a
          href={navigateUrl(target, travelMode)}
          target="_blank"
          rel="noopener noreferrer"
          className={`mt-5 ${PRIMARY}`}
        >
          <Navigation size={20} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">導航到{targetName}</span>
        </a>
      )}
      {!isReadOnly && (
        <button
          type="button"
          onClick={onOpenLedger}
          className="tactile-btn mt-2 inline-flex items-center gap-1.5 text-[15px] font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4"
        >
          <ReceiptText size={17} strokeWidth={1.5} aria-hidden="true" />
          記一筆花費
        </button>
      )}

      {!isReadOnly && (next || current) && (
        <div className="mt-8">
          <h3 className="text-[19px] font-bold text-[var(--text-primary)]">計畫有變？</h3>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {kinds.map(({ kind: value, label: text, Icon }) => (
              <button
                key={value}
                type="button"
                aria-expanded={kind === value}
                aria-controls="rescue-options"
                onClick={() => toggleKind(value)}
                className={`${TOGGLE} min-h-[52px] ${kind === value ? ON : OFF}`}
              >
                <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
                {text}
              </button>
            ))}
          </div>

          <div id="rescue-options">
            {(kind === 'late' || kind === 'overslept') && (
              <fieldset className="mt-5">
                <legend className="text-[15px] font-semibold text-[var(--text-primary)]">
                  {kind === 'late' ? '大概會晚多久？' : '幾點可以出門？'}
                </legend>
                <div className="mt-2 grid grid-cols-4 gap-2 sm:flex">
                  {DELAYS.map((minutes, i) => {
                    const isOn = kind === 'late' ? delay === minutes : leaveOffset === i * 30;
                    return (
                      <button
                        key={minutes}
                        type="button"
                        aria-pressed={isOn}
                        onClick={() => (kind === 'late' ? setDelay(minutes) : setLeaveOffset(i * 30))}
                        className={`${TOGGLE} px-1 text-sm sm:px-4 ${isOn ? ON : OFF}`}
                      >
                        {kind === 'late' ? `${minutes} 分` : minutesToHhMm(firstLeave + i * 30)}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {rescue?.message && (
              <p role="status" className="mt-5 text-[15px] leading-relaxed text-[var(--text-primary)]">
                {rescue.message}
              </p>
            )}
            {rescue && rescue.options.length > 0 && (
              <ul aria-label="可以這樣改" className="mt-5 border-t border-[var(--border-strong)]">
                {rescue.options.map((option) => (
                  <li
                    key={option.id}
                    className="flex items-start justify-between gap-4 border-b border-[var(--border-strong)] py-4"
                  >
                    <div className="min-w-0">
                      <p className="text-[17px] font-bold leading-snug text-[var(--text-primary)]">{option.title}</p>
                      <ul className="mt-1.5 space-y-0.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                        {option.points.map((point) => (
                          <li key={point}>{point}</li>
                        ))}
                      </ul>
                    </div>
                    <button
                      type="button"
                      aria-label={`選「${option.title}」`}
                      onClick={() => {
                        setKind(null);
                        onApply(option.title, option.plan);
                      }}
                      className={`${TOGGLE} shrink-0 ${OFF}`}
                    >
                      選這個
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
