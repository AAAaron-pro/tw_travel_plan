import { useEffect, useRef, useState } from 'react';
import { MapPin, Plus, Search, X } from 'lucide-react';
import type { TripPlanResult } from '../../schema/trip';
import { SPOT_TAG_LABELS } from '../constants/labels';
import { useModalA11y } from '../lib/useModalA11y';
import type { AddStopCandidate } from '../types/mutations';

// 按一下等於搜尋這個玩法的標籤
const QUICK_SEARCHES = (
  ['diy_experience', 'water_sports', 'adventure', 'exhibition'] as const
).map((tag) => SPOT_TAG_LABELS[tag]);

interface AddStopModalProps {
  plan: TripPlanResult;
  dayIndex: number;
  onSearch: (
    plan: TripPlanResult,
    dayIndex: number,
    keyword: string
  ) => Promise<AddStopCandidate[]>;
  onAdd: (spotId: string) => void;
  onClose: () => void;
}

export function AddStopModal({ plan, dayIndex, onSearch, onAdd, onClose }: AddStopModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [keyword, setKeyword] = useState('');
  const [candidates, setCandidates] = useState<AddStopCandidate[] | null>(null);
  useModalA11y(true, dialogRef, onClose);

  useEffect(() => {
    let cancelled = false;
    void onSearch(plan, dayIndex, keyword).then((found) => {
      if (!cancelled) setCandidates(found);
    });
    return () => {
      cancelled = true;
    };
  }, [plan, dayIndex, keyword, onSearch]);

  const query = keyword.trim();
  const hasSeparateIslands = ['penghu', 'matsu'].includes(plan.input.destination);

  return (
    <div
      className="no-print fixed inset-0 z-[1300] flex items-end justify-center bg-[#171a18]/30 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`第 ${dayIndex} 天加景點`}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] shadow-xl focus:outline-none sm:rounded-[28px]"
        style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)]">
              <MapPin size={17} strokeWidth={1.5} aria-hidden="true" />
            </span>
            <div>
              <h2 className="tabular-nums text-[17px] font-semibold text-[var(--text-primary)]">
                第 {dayIndex} 天加景點
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                點一下就會排進最順路的位置
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="關閉加景點選單"
            onClick={onClose}
            className="tactile-btn inline-flex items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 p-5 sm:p-6">
          <div className="relative">
            <Search
              size={16}
              strokeWidth={1.5}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="搜尋景點名稱或鄉鎮"
              placeholder="搜尋景點名稱或鄉鎮"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              className="tactile-field w-full pl-10 pr-3 text-base text-[var(--text-primary)] sm:text-sm"
            />
          </div>

          <div role="group" aria-label="想找哪種玩法" className="flex flex-wrap gap-x-5">
            {QUICK_SEARCHES.map((label) => (
              <button
                key={label}
                type="button"
                aria-pressed={query === label}
                onClick={() => {
                  setCandidates(null);
                  setKeyword(query === label ? '' : label);
                }}
                className={`tactile-btn text-sm font-semibold underline underline-offset-4 ${
                  query === label
                    ? 'text-[var(--accent-primary-deep)] decoration-2'
                    : 'text-[var(--text-secondary)] decoration-[var(--border-strong)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            {query ? '搜尋結果' : '附近熱門、當天有開'}
          </h3>

          {candidates === null ? (
            <p className="text-sm text-[var(--text-secondary)]">正在找景點…</p>
          ) : candidates.length === 0 ? (
            <p role="status" className="text-sm leading-relaxed text-[var(--text-secondary)]">
              {query
                ? `找不到還沒排進行程的「${query}」，換個名稱或鄉鎮試試。`
                : '附近沒有其他當天有開的景點，可以直接搜尋名稱或鄉鎮。'}
              {hasSeparateIslands && '要搭船過去的島，請排在別天。'}
            </p>
          ) : (
            <ul className="morandi-card divide-y divide-[var(--border-subtle)] overflow-hidden">
              {candidates.map(({ spot, nearestKm, isClosed, hours }) => {
                const tags = [...new Set(spot.tags ?? [])]
                  .map((tag) => SPOT_TAG_LABELS[tag])
                  .filter(Boolean)
                  .slice(0, 3);
                const place = [
                  spot.area,
                  nearestKm !== undefined && `離當天最近的景點 ${nearestKm.toFixed(1)} 公里`,
                  !isClosed && hours && `當天營業 ${hours}`,
                ].filter(Boolean);
                return (
                  <li key={spot.id}>
                    <button
                      type="button"
                      onClick={() => onAdd(spot.id)}
                      className="tactile-btn flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[var(--bg-subtle)] sm:px-5"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                          {spot.name}
                          {isClosed && (
                            <span className="rounded-full bg-[var(--status-red-bg)] px-2.5 py-0.5 text-xs text-[var(--status-red-text)]">
                              當天公休
                            </span>
                          )}
                        </span>
                        {place.length > 0 && (
                          <span className="tabular-nums mt-0.5 block text-xs text-[var(--text-secondary)]">
                            {place.join(' · ')}
                          </span>
                        )}
                        {(spot.isActivity || spot.isLocalPick || spot.tags?.includes('exhibition')) && spot.tips && (
                          <span className="mt-1 block whitespace-pre-line text-xs leading-relaxed text-[var(--text-primary)]">
                            {spot.tips}
                          </span>
                        )}
                        {tags.length > 0 && (
                          <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">
                            {tags.join('、')}
                          </span>
                        )}
                      </span>
                      <Plus
                        size={18}
                        strokeWidth={1.5}
                        className="shrink-0 text-[var(--accent-primary-deep)]"
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
