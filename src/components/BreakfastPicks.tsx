import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { BreakfastPick } from '../../engine/stay';
import { breakfastHome } from '../../engine/stay';
import { openHoursText } from '../../engine/openHours';
import type { CuratedSpot, TripPlanResult } from '../../schema/trip';

interface BreakfastPicksProps {
  plan: TripPlanResult;
  dayIndex: number;
  findBreakfast: (plan: TripPlanResult, dayIndex: number) => Promise<BreakfastPick[]>;
  onAdd: (spot: CuratedSpot) => void;
}

const LINK =
  'tactile-btn inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4';

/** 昨晚選了住處才出現：附近早上吃得到的店，按一下排成第一站 */
export function BreakfastPicks({ plan, dayIndex, findBreakfast, onAdd }: BreakfastPicksProps) {
  const home = breakfastHome(plan, dayIndex);
  const [found, setFound] = useState<{ plan: TripPlanResult; dayIndex: number; picks: BreakfastPick[] }>();

  const isNeeded = home !== undefined;
  useEffect(() => {
    if (!isNeeded) return undefined;
    let isCurrent = true;
    findBreakfast(plan, dayIndex)
      .catch(() => [])
      .then((picks) => {
        if (isCurrent) setFound({ plan, dayIndex, picks });
      });
    return () => {
      isCurrent = false;
    };
  }, [isNeeded, plan, dayIndex, findBreakfast]);

  if (!home || found?.plan !== plan || found.dayIndex !== dayIndex) return null;
  const { picks } = found;
  const weekday = plan.days.find((d) => d.dayIndex === dayIndex)!.weekday;

  return (
    <section aria-labelledby="breakfast-title" className="no-print mb-8">
      <h3 id="breakfast-title" className="text-[19px] font-bold text-[var(--text-primary)]">
        從{home.name}出發，早餐吃這附近
      </h3>
      <p className="mt-1 text-sm text-[var(--text-secondary)]">
        {picks.length > 0 ? '住宿有附早餐就不用加。' : '我們的名單裡，附近沒有確定早上會開的店。'}
      </p>
      {picks.length > 0 && (
        <ul className="mt-2">
          {picks.map(({ spot, distanceKm, isKnownOpen }) => (
            <li
              key={spot.id}
              className="flex flex-wrap items-center justify-between gap-x-6 border-t border-[var(--border-subtle)] py-2"
            >
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-[var(--text-primary)]">{spot.name}</p>
                <p className="tabular-nums text-sm text-[var(--text-secondary)]">
                  離住處約 {Math.max(100, Math.round(distanceKm * 10) * 100).toLocaleString('zh-TW')} 公尺，
                  {isKnownOpen ? `營業 ${openHoursText(spot, weekday)}` : '營業時間沒有登記，去之前先查'}
                </p>
              </div>
              <button type="button" onClick={() => onAdd(spot)} aria-label={`把${spot.name}排成第一站`} className={LINK}>
                排成第一站
              </button>
            </li>
          ))}
        </ul>
      )}
      <a
        href={`https://www.google.com/maps/search/${encodeURIComponent('早餐')}/@${home.lat},${home.lng},16z`}
        target="_blank"
        rel="noopener noreferrer"
        className={LINK}
      >
        在 Google 地圖找{picks.length > 0 ? '更多' : ''}早餐
        <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
      </a>
    </section>
  );
}
