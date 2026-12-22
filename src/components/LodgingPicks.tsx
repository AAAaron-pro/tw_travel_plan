import { useEffect, useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { loadLodgingByRegion } from '../../data/lodging';
import { pickLodging, type LodgingPick } from '../../engine/lodging';
import { regionOfDay, type DayPlan, type LodgingPlace, type RegionCode, type TripPlanResult } from '../../schema/trip';

interface LodgingPicksProps {
  input: TripPlanResult['input'];
  day: DayPlan;
  nextDay?: DayPlan;
}

const describe = (p: LodgingPick) =>
  [
    p.kind === 'homestay' ? '民宿' : '旅館',
    p.stars ? `${p.stars} 星` : '',
    p.taiwanHost ? '好客民宿' : '',
    p.distanceKm < 1 ? '離最後一站不到 1 公里' : `離最後一站約 ${Math.round(p.distanceKm)} 公里`,
  ].filter(Boolean);

const priceRange = (p: LodgingPick) =>
  p.lowTwd === p.highTwd
    ? p.lowTwd.toLocaleString('zh-TW')
    : `${p.lowTwd.toLocaleString('zh-TW')}–${p.highTwd.toLocaleString('zh-TW')}`;

export function LodgingPicks({ input, day, nextDay }: LodgingPicksProps) {
  const { lodgingTier, roomCount } = input;
  const destination = regionOfDay(input, day.dayIndex);
  const isNeeded = lodgingTier !== 'none' && nextDay !== undefined;
  const [loaded, setLoaded] = useState<{ region: RegionCode; places: LodgingPlace[] | null }>();

  useEffect(() => {
    if (!isNeeded) return undefined;
    let isCurrent = true;
    loadLodgingByRegion(destination)
      .catch(() => null)
      .then((places) => {
        if (isCurrent) setLoaded({ region: destination, places });
      });
    return () => {
      isCurrent = false;
    };
  }, [destination, isNeeded]);

  const places = loaded?.region === destination ? loaded.places : undefined;
  const { picks, tierMatched } = useMemo(
    () => pickLodging(places ?? [], destination, day, nextDay, lodgingTier, roomCount),
    [places, destination, day, nextDay, lodgingTier, roomCount]
  );

  if (!isNeeded || places === undefined) return null;

  return (
    <section aria-labelledby="lodging-title" className="no-print mt-12">
      <h3
        id="lodging-title"
        className="text-[22px] font-bold leading-tight text-[var(--text-primary)]"
      >
        今晚住附近
      </h3>
      {picks.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          {places === null
            ? '旅宿名單讀不到，連上網路後重新整理再看。'
            : '最後一站 15 公里內沒有找到合法旅宿，可以往市區找。'}
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            {tierMatched ? '' : '附近沒有你選的價位，先列其他價位。'}
            價格是業者登記的每晚房價，實際以訂房當天為準，總花費仍用估價計算。
          </p>
          <ul className="mt-4 border-b border-[var(--border-strong)]">
            {picks.map((p) => (
              <li
                key={`${p.town}-${p.name}`}
                className="flex flex-wrap items-baseline justify-between gap-x-6 border-t border-[var(--border-strong)] py-4"
              >
                <div className="min-w-0">
                  <a
                    href={p.mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${p.name}，在 Google 地圖看評價與照片`}
                    className="tactile-btn inline-flex min-h-[44px] items-center gap-1.5 text-[17px] font-bold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4 hover:decoration-[var(--accent-primary)]"
                  >
                    {p.name}
                    <ExternalLink size={13} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                  </a>
                  <p className="tabular-nums flex flex-wrap gap-x-3 text-sm text-[var(--text-secondary)]">
                    {describe(p).map((text) => (
                      <span key={text}>{text}</span>
                    ))}
                  </p>
                  {p.intro && (
                    <p className="mt-1 max-w-[34em] text-[15px] leading-relaxed text-[var(--text-primary)]">
                      {p.intro}
                    </p>
                  )}
                  {(p.amenities || p.website) && (
                    <p className="flex flex-wrap items-baseline gap-x-3 text-sm text-[var(--text-secondary)]">
                      {p.amenities && <span>{p.amenities.join('、')}</span>}
                      {p.website && (
                        <a
                          href={p.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`${p.name}的官網`}
                          className="tactile-btn inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4"
                        >
                          官網
                          <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                        </a>
                      )}
                    </p>
                  )}
                </div>
                <p className="tabular-nums text-[15px] font-semibold text-[var(--text-primary)]">
                  NT$ {priceRange(p)}
                </p>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-[var(--text-secondary)]">資料來源：交通部觀光署開放資料，介紹是業者自己寫的</p>
        </>
      )}
    </section>
  );
}
