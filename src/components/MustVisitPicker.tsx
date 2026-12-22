import { useEffect, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { CuratedSpot, MustVisitRef, RegionCode } from '../../schema/trip';
import { REGION_LABELS } from '../constants/labels';
import { ensureRegionSpots, searchRegionSpots } from '../lib/engineAdapter';

export const MAX_MUST_VISIT = 3;
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

interface MustVisitPickerProps {
  destination: RegionCode;
  value: MustVisitRef[];
  onChange: (next: MustVisitRef[]) => void;
}

const refId = (ref: MustVisitRef) => (ref.kind === 'external' ? ref.spot.id : ref.spotId);

function describe(spot: CuratedSpot): string {
  const closed = spot.closedDays.map((d) => WEEKDAYS[d]).join('、');
  return [spot.area, closed && `週${closed}公休`].filter(Boolean).join('，');
}

export function MustVisitPicker({ destination, value, onChange }: MustVisitPickerProps) {
  const [keyword, setKeyword] = useState('');
  const [found, setFound] = useState<CuratedSpot[] | null>(null);
  const [pool, setPool] = useState<CuratedSpot[]>([]);

  useEffect(() => {
    let cancelled = false;
    void ensureRegionSpots(destination).then((spots) => {
      if (!cancelled) setPool(spots);
    });
    return () => {
      cancelled = true;
    };
  }, [destination]);

  useEffect(() => {
    let cancelled = false;
    void searchRegionSpots(destination, keyword).then((spots) => {
      if (!cancelled) setFound(spots);
    });
    return () => {
      cancelled = true;
    };
  }, [destination, keyword]);

  const query = keyword.trim();
  const pickedIds = new Set(value.map(refId));
  const candidates = found?.filter((s) => !pickedIds.has(s.id));
  const isFull = value.length >= MAX_MUST_VISIT;

  return (
    <>
      <p className="mb-3 text-sm text-[var(--text-secondary)]">
        不選也可以，最多 {MAX_MUST_VISIT} 個，會先排進行程。
      </p>
      {value.length > 0 && (
        <ul aria-label="已選的地方" className="mb-6 border-t border-[var(--border-strong)]">
          {value.map((ref) => {
            const id = refId(ref);
            const spot = ref.kind === 'external' ? ref.spot : pool.find((s) => s.id === id);
            const name = spot?.name ?? '已選的景點';
            return (
              <li
                key={id}
                className="flex items-center justify-between gap-4 border-b border-[var(--border-strong)] py-1"
              >
                <span className="min-w-0 py-2">
                  <span className="block text-[19px] font-bold leading-snug">{name}</span>
                  {spot && (
                    <span className="block text-xs text-[var(--text-secondary)]">
                      {describe(spot)}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  aria-label={`不去${name}`}
                  onClick={() => onChange(value.filter((r) => refId(r) !== id))}
                  className="tactile-btn flex shrink-0 items-center justify-center text-[var(--accent-primary-deep)]"
                >
                  <X size={18} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {isFull ? (
        <p role="status" className="text-sm text-[var(--text-secondary)]">
          已選滿 {MAX_MUST_VISIT} 個。其他想去的，排好行程後可以按「編輯行程」再加。
        </p>
      ) : (
        <>
          <div className="relative">
            <Search
              size={18}
              strokeWidth={1.5}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="搜尋一定要去的地方"
              placeholder="輸入景點、店名或鄉鎮"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              // 在搜尋框按 Enter 不要直接送出整張表單
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault();
              }}
              className="tactile-field h-[52px] w-full pr-3 pl-10 text-base"
            />
          </div>
          <h4 className="mt-5 border-b border-[var(--border-strong)] pb-2 text-sm text-[var(--text-secondary)]">
            {query ? '搜尋結果' : `${REGION_LABELS[destination]}的熱門景點`}
          </h4>
          {!candidates ? (
            <p className="py-3 text-sm text-[var(--text-secondary)]">正在找景點…</p>
          ) : candidates.length === 0 ? (
            <p role="status" className="py-3 text-sm text-[var(--text-secondary)]">
              找不到「{query}」，換個名稱或鄉鎮試試。目前只能選我們有收錄的地方。
            </p>
          ) : (
            <ul>
              {candidates.map((spot) => (
                <li key={spot.id}>
                  <button
                    type="button"
                    aria-label={`一定要去${spot.name}`}
                    onClick={() => {
                      onChange([...value, { kind: 'library', spotId: spot.id }]);
                      setKeyword('');
                    }}
                    className="tactile-btn flex w-full items-center justify-between gap-4 border-b border-[var(--border-strong)] px-3 py-3 text-left hover:bg-[var(--bg-muted)] hover:text-[var(--accent-primary-deep)]"
                  >
                    <span className="min-w-0">
                      <span className="block font-bold leading-snug">{spot.name}</span>
                      <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">
                        {describe(spot)}
                      </span>
                    </span>
                    <Plus size={18} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
