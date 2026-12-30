import { useEffect, useRef } from 'react';
import { Waves } from 'lucide-react';
import { countTravelers, type TripPlanResult } from '../../schema/trip';
import { WEEKDAY_NAMES } from '../constants/labels';
import { getLocalTodayDateString } from '../lib/engineAdapter';

interface TripRailProps {
  plan: TripPlanResult;
  /** 目前看的是哪一天；在花費或填條件畫面時為 null */
  activeDayIndex: number | null;
  isBudgetActive: boolean;
  onSelectDay: (dayIndex: number) => void;
  onOpenBudget: () => void;
}

const ACTIVE = 'bg-[var(--accent-primary)] text-white';
const IDLE = 'text-white hover:bg-white/10';

export function TripRail({
  plan,
  activeDayIndex,
  isBudgetActive,
  onSelectDay,
  onOpenBudget,
}: TripRailProps) {
  const today = getLocalTodayDateString();
  const activeRef = useRef<HTMLButtonElement>(null);
  const perPersonTwd = Math.round(
    plan.budget.discountedTotalTwd / Math.max(1, countTravelers(plan.input.group))
  );

  // 天數多時把選到的那天捲進畫面
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [activeDayIndex]);

  return (
    <nav
      aria-label="天數與花費"
      className="trip-rail no-print fixed inset-x-0 bottom-0 z-[1200] flex bg-[var(--accent-primary-deep)] text-white"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="no-scrollbar flex min-w-0 flex-1 overflow-x-auto">
        {plan.days.map((day) => {
          const isActive = day.dayIndex === activeDayIndex;
          const [, month, date] = day.date.split('-').map(Number);
          const hasSeaAlert = day.seaRisk !== undefined && day.seaRisk.level !== 'green';
          return (
            <button
              key={day.dayIndex}
              ref={isActive ? activeRef : undefined}
              type="button"
              aria-pressed={isActive}
              aria-label={`第 ${day.dayIndex} 天，${day.date === today ? '今天，' : ''}${month}/${date} 週${WEEKDAY_NAMES[day.weekday]}${hasSeaAlert ? '，海象注意' : ''}`}
              onClick={() => onSelectDay(day.dayIndex)}
              className={`tactile-btn tabular-nums relative flex h-[68px] min-w-[60px] flex-1 flex-col items-center justify-center leading-none ${isActive ? ACTIVE : IDLE}`}
            >
              <span className="text-[24px] font-bold">{date}</span>
              <span className="mt-1.5 text-xs">
                {day.date === today ? '今天' : `週${WEEKDAY_NAMES[day.weekday]}`}
              </span>
              {hasSeaAlert && (
                <Waves
                  size={13}
                  strokeWidth={1.5}
                  className="absolute right-1.5 top-1.5"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        aria-pressed={isBudgetActive}
        onClick={onOpenBudget}
        className={`tactile-btn tabular-nums flex h-[68px] w-[128px] shrink-0 flex-col items-center justify-center border-l border-[var(--accent-sage-decor)] leading-none sm:w-[200px] ${isBudgetActive ? ACTIVE : IDLE}`}
      >
        <span className="text-[19px] font-bold">
          {perPersonTwd.toLocaleString('zh-TW')} 元
        </span>
        <span className="mt-1.5 text-xs">每人約，看花費</span>
      </button>
    </nav>
  );
}
