import { useEffect, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { CuratedSpot, MustVisitRef, RegionCode } from '../../schema/trip';
import { REGION_LABELS, WEEKDAY_NAMES } from '../constants/labels';
import { SPOT_KINDS, spotKind } from '../lib/customSpot';
import { ensureRegionSpots, searchRegionSpots } from '../lib/engineAdapter';
import { CustomSpotForm } from './CustomSpotForm';

// 一天大約排得下的站數，超過就先提醒
const STOPS_PER_DAY = 4;

interface MustVisitPickerProps {
  regions: RegionCode[];
  days?: number;
  value: MustVisitRef[];
  onChange: (next: MustVisitRef[]) => void;
}

const refId = (ref: MustVisitRef) => (ref.kind === 'external' ? ref.spot.id : ref.spotId);

function describeSpot(spot: CuratedSpot): string {
  const closed = spot.closedDays.map((d) => WEEKDAY_NAMES[d]).join('、');
  return [spotKind(spot), spot.area, closed && `週${closed}公休`].filter(Boolean).join('，');
}

// 跨縣市時各縣市輪流列，不會整排都是同一個縣市
const interleave = (lists: CuratedSpot[][]) =>
  Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) =>
    lists.flatMap((l) => l.slice(i, i + 1))
  ).flat();

export function MustVisitPicker({ regions, days, value, onChange }: MustVisitPickerProps) {
  const regionKey = regions.join(',');
  const [keyword, setKeyword] = useState('');
  const [found, setFound] = useState<CuratedSpot[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [pool, setPool] = useState<CuratedSpot[]>([]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all(regionKey.split(',').map((r) => ensureRegionSpots(r as RegionCode))).then((pools) => {
      if (!cancelled) setPool(pools.flat());
    });
    return () => {
      cancelled = true;
    };
  }, [regionKey]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      regionKey.split(',').map((r) => searchRegionSpots(r as RegionCode, keyword))
    ).then((lists) => {
      if (!cancelled) setFound(interleave(lists));
    });
    return () => {
      cancelled = true;
    };
  }, [regionKey, keyword]);

  const describe = (spot: CuratedSpot) =>
    regions.length > 1 ? `${REGION_LABELS[spot.region]}，${describeSpot(spot)}` : describeSpot(spot);

  const query = keyword.trim();
  const pickedIds = new Set(value.map(refId));
  const candidates = found?.filter((s) => !pickedIds.has(s.id));
  const picked = value.map((ref) => ({
    id: refId(ref),
    spot: ref.kind === 'external' ? ref.spot : pool.find((s) => s.id === refId(ref)),
  }));
  const groups = [...SPOT_KINDS, undefined]
    .map((kind) => ({ kind, items: picked.filter(({ spot }) => (spot ? spotKind(spot) : undefined) === kind) }))
    .filter(({ items }) => items.length > 0);
  const tooMany = days !== undefined && value.length > days * STOPS_PER_DAY;

  return (
    <>
      <p className="mb-3 text-sm text-[var(--text-secondary)]">
        不選也可以，數量不限，會先排進行程。清單上沒有的地方可以自己加。
      </p>
      {groups.map(({ kind, items }) => (
        <section key={kind ?? 'unknown'} className="mb-5">
          <h4 className="tabular-nums border-b border-[var(--border-strong)] pb-2 text-sm font-semibold text-[var(--text-secondary)]">
            {kind ?? '讀取中'} {items.length} 個
          </h4>
          <ul aria-label={`已選的${kind ?? '地方'}`}>
            {items.map(({ id, spot }) => {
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
                        {spot.source === 'user_input' && '，自己加的'}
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
        </section>
      ))}
      {tooMany && (
        <p role="status" className="mb-4 text-sm font-semibold text-[var(--status-red-text)]">
          選了 {value.length} 個地方，{days} 天大約排得下 {days * STOPS_PER_DAY} 個。排不進去的會列出來，可以多排幾天。
        </p>
      )}

      {adding ? (
        <CustomSpotForm
          regions={regions}
          pool={pool}
          initialName={query}
          onAdd={(spot) => {
            onChange([...value.filter((r) => refId(r) !== spot.id), { kind: 'external', spot }]);
            setAdding(false);
            setKeyword('');
          }}
          onCancel={() => setAdding(false)}
        />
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
            {query ? '搜尋結果' : `${regions.map((r) => REGION_LABELS[r]).join('、')}的熱門景點`}
          </h4>
          {!candidates ? (
            <p className="py-3 text-sm text-[var(--text-secondary)]">正在找景點…</p>
          ) : candidates.length === 0 ? (
            <p role="status" className="py-3 text-sm text-[var(--text-secondary)]">
              找不到「{query}」，可以換個名稱，或自己加。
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
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="tactile-btn mt-3 inline-flex items-center gap-2 font-semibold text-[var(--accent-primary-deep)] underline underline-offset-4"
          >
            <Plus size={18} strokeWidth={1.5} aria-hidden="true" />
            {query ? `自己加「${query}」` : '找不到？自己加一個地方'}
          </button>
        </>
      )}
    </>
  );
}
