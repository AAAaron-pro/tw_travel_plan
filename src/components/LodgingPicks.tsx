import { useEffect, useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { loadLodgingByRegion } from '../../data/lodging';
import { pickLodging, type LodgingPick } from '../../engine/lodging';
import { countTravelers, LODGING_FEATURES, regionOfDay, type LodgingFeature, type DayPlan, type IdentityCounts, type LodgingPlace, type RegionCode, type TripPlanResult } from '../../schema/trip';

interface LodgingPicksProps {
  input: TripPlanResult['input'];
  day: DayPlan;
  nextDay?: DayPlan;
}

const PAGE = 6;

const describe = (p: LodgingPick) =>
  [
    p.kind === 'homestay' ? '民宿' : '旅館',
    p.stars ? `${p.stars} 星` : '',
    p.taiwanHost ? '好客民宿' : '',
    p.distanceKm < 1 ? '離最後一站不到 1 公里' : `離最後一站約 ${Math.round(p.distanceKm)} 公里`,
  ].filter(Boolean);

/** 開訂房網站查當晚的房價，日期和人數都帶好 */
const roomPriceUrl = (p: LodgingPick, checkin: string, checkout: string, group: IdentityCounts, rooms = 1) => {
  const children = group.child3To12 + group.infantUnder3;
  const query = new URLSearchParams({
    ss: `${p.name} ${p.city}`,
    checkin,
    checkout,
    group_adults: String(countTravelers(group) - children),
    group_children: String(children),
    no_rooms: String(rooms),
  });
  return `https://www.booking.com/searchresults.zh-tw.html?${query}`;
};

export function LodgingPicks({ input, day, nextDay }: LodgingPicksProps) {
  const { lodgingTier, roomCount } = input;
  const destination = regionOfDay(input, day.dayIndex);
  const isNeeded = lodgingTier !== 'none' && nextDay !== undefined;
  const [loaded, setLoaded] = useState<{ region: RegionCode; places: LodgingPlace[] | null }>();

  const [feature, setFeature] = useState<LodgingFeature>();
  const [shown, setShown] = useState(PAGE);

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

  const counts = LODGING_FEATURES.map((name) => ({
    name,
    count: picks.filter((p) => p.features?.includes(name)).length,
  })).filter((f) => f.count > 0);
  // 換一天後附近可能沒有原本選的特色
  const active = counts.some((f) => f.name === feature) ? feature : undefined;
  const matched = active ? picks.filter((p) => p.features?.includes(active)) : picks;
  const choose = (next?: LodgingFeature) => {
    setFeature(next);
    setShown(PAGE);
  };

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
            登記價是業者報給觀光署的牌價，實際常有落差，訂之前按「查當晚房價」看真正的價格。總花費用估價計算。
          </p>
          {counts.length > 0 && (
            <div role="group" aria-label="依特色挑住宿" className="mt-3 flex flex-wrap gap-x-5">
              {[{ name: undefined, count: picks.length }, ...counts].map(({ name, count }) => (
                <button
                  key={name ?? 'all'}
                  type="button"
                  aria-pressed={active === name}
                  onClick={() => choose(name)}
                  className={`tactile-btn tabular-nums min-h-[44px] min-w-[44px] text-[15px] underline-offset-8 ${
                    active === name
                      ? 'font-bold text-[var(--accent-primary-deep)] underline decoration-2'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {name ?? '全部'} {count}
                </button>
              ))}
            </div>
          )}
          <ul className="mt-4 border-b border-[var(--border-strong)]">
            {matched.slice(0, shown).map((p) => (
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
                  {p.features && (
                    <p className="text-[15px] font-semibold text-[var(--text-primary)]">{p.features.join('、')}</p>
                  )}
                  {p.intro && (
                    <p className="mt-1 max-w-[34em] text-[15px] leading-relaxed text-[var(--text-primary)]">
                      {p.intro}
                    </p>
                  )}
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
                      <a
                        href={roomPriceUrl(p, day.date, nextDay.date, input.group, roomCount)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`在 Booking.com 查${p.name}當晚房價`}
                        className="tactile-btn inline-flex min-h-[44px] items-center gap-1.5 font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4"
                      >
                        查當晚房價
                        <ExternalLink size={13} strokeWidth={1.5} aria-hidden="true" />
                      </a>
                    </p>
                </div>
                <p className="tabular-nums text-[15px] font-semibold text-[var(--text-primary)]">
                  登記價 NT$ {p.lowTwd.toLocaleString('zh-TW')} 起
                </p>
              </li>
            ))}
          </ul>
          {matched.length > shown && (
            <button
              type="button"
              onClick={() => setShown(shown + PAGE)}
              className="tactile-btn tabular-nums mt-2 min-h-[44px] font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4"
            >
              再看幾間（還有 {matched.length - shown} 間）
            </button>
          )}
          <p className="mt-2 text-xs text-[var(--text-secondary)]">資料來源：交通部觀光署開放資料，介紹是業者自己寫的</p>
        </>
      )}
    </section>
  );
}
