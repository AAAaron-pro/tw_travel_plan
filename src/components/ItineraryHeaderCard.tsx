import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { countTravelers, type TripPlanResult } from '../../schema/trip';
import { ORIGIN_LABELS, tripLabel } from '../constants/labels';
import { SpotPhoto } from './SpotPhoto';

interface ItineraryHeaderCardProps {
  plan: TripPlanResult;
  onEditConditions: () => void;
  actionSlot?: ReactNode;
}

const toMonthDay = (isoDate: string) => {
  const [, month, date] = isoDate.split('-').map(Number);
  return `${month}/${date}`;
};

export function ItineraryHeaderCard({
  plan,
  onEditConditions,
  actionSlot,
}: ItineraryHeaderCardProps) {
  const firstDate = toMonthDay(plan.days[0]?.date ?? plan.input.startDate);
  const lastDate = toMonthDay(plan.days[plan.days.length - 1]?.date ?? plan.input.startDate);

  // 整趟最熱門、有照片的景點當主圖
  const cover = plan.days
    .flatMap((d) => d.stops.map((s) => s.spot))
    .filter((s) => s.photoUrl && s.category !== 'food')
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))[0];

  return (
    <section aria-label="行程總覽與行前提醒">
      {cover && (
        <SpotPhoto
          spot={cover}
          className="-mx-5 -mt-6 mb-5 block aspect-square w-[calc(100%+2.5rem)] max-w-none sm:mx-0 sm:mt-0 sm:aspect-[21/10] sm:w-full"
        />
      )}
      <div className="tabular-nums flex flex-wrap items-center gap-x-4 text-sm text-[var(--text-secondary)]">
        <span>{firstDate === lastDate ? firstDate : `${firstDate} – ${lastDate}`}</span>
        <span>{countTravelers(plan.input.group)} 人</span>
        <span>從{ORIGIN_LABELS[plan.input.origin]}出發</span>
        <button
          type="button"
          onClick={onEditConditions}
          className="tactile-btn font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--accent-sage-decor)] underline-offset-4"
        >
          改條件
        </button>
      </div>

      <h2 className={`trip-title ${plan.input.route ? 'trip-title--route' : ''} font-display text-[var(--accent-primary-deep)]`}>
        {tripLabel(plan.input)}
        <span className="sr-only"> {plan.input.days} 天行程</span>
      </h2>

      {actionSlot && <div className="mt-6">{actionSlot}</div>}

      {plan.reviewWarnings.length > 0 && (
        <ul className="mt-6 border-t border-[var(--border-strong)]">
          {plan.reviewWarnings.map((warning, idx) => (
            <li
              key={`${warning.code}-${idx}`}
              className={`flex items-start gap-2.5 border-b border-[var(--border-strong)] py-3 text-sm leading-relaxed ${
                warning.severity === 'red'
                  ? 'text-[var(--status-red-text)]'
                  : warning.severity === 'amber'
                    ? 'text-[var(--status-amber-text)]'
                    : 'text-[var(--status-info-text)]'
              }`}
            >
              <AlertTriangle
                size={17}
                strokeWidth={1.5}
                className="mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <span className="tabular-nums">{warning.message}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
