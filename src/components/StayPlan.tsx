import type { Stay, TripPlanResult } from '../../schema/trip';
import { regionOfDay, stayOfDay, tripSegments } from '../../schema/trip';
import { REGION_LABELS } from '../constants/labels';

interface StayPlanProps {
  plan: TripPlanResult;
  activeDayIndex: number;
  onSelectNight: (dayIndex: number) => void;
}

/** 住兩晚以上才列：一眼看出每晚住哪、哪一晚還沒選 */
export function StayPlan({ plan, activeDayIndex, onSelectNight }: StayPlanProps) {
  const nights = plan.days.slice(0, -1);
  if (nights.length < 2) return null;
  const isMultiRegion = tripSegments(plan.input).length > 1;
  const nameOf = (stay: Stay | undefined) => stay?.name ?? '還沒選';
  return (
    <ol aria-label="每晚住哪" className="mt-4 border-b border-[var(--border-subtle)]">
      {nights.map((day) => {
        const stay = stayOfDay(plan.input, day.dayIndex);
        const [, month, date] = day.date.split('-').map(Number);
        const isActive = day.dayIndex === activeDayIndex;
        return (
          <li key={day.dayIndex} className="border-t border-[var(--border-subtle)]">
            <button
              type="button"
              aria-current={isActive ? 'true' : undefined}
              onClick={() => onSelectNight(day.dayIndex)}
              className="tactile-btn tabular-nums flex min-h-[44px] w-full items-baseline gap-x-4 py-2.5 text-left text-[15px]"
            >
              <span className={`shrink-0 ${isActive ? 'font-bold text-[var(--accent-primary-deep)]' : 'text-[var(--text-secondary)]'}`}>
                第 {day.dayIndex} 晚 {month}/{date}
                {isMultiRegion && ` ${REGION_LABELS[regionOfDay(plan.input, day.dayIndex)]}`}
              </span>
              <span className={`min-w-0 ${stay ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
                {nameOf(stay)}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
