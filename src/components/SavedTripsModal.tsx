import { useRef } from 'react';
import { Bookmark, Trash2, X } from 'lucide-react';
import type { TripPlanResult } from '../../schema/trip';
import type { SavedTripEntry } from '../lib/takeaway';
import { useModalA11y } from '../lib/useModalA11y';

interface SavedTripsModalProps {
  isOpen: boolean;
  entries: SavedTripEntry[];
  onClose: () => void;
  onOpenTrip: (plan: TripPlanResult) => void;
  onDeleteTrip: (id: string) => void;
}

export function SavedTripsModal({
  isOpen,
  entries,
  onClose,
  onOpenTrip,
  onDeleteTrip,
}: SavedTripsModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y(isOpen, dialogRef, onClose);

  if (!isOpen) return null;

  return (
    <div
      className="no-print fixed inset-0 z-[1300] flex items-end justify-center bg-[#3b423b]/30 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="我的收藏離線行程夾"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] shadow-xl focus:outline-none sm:rounded-[28px]"
        style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E3ECE4] text-[#4E6B54]">
              <Bookmark size={17} strokeWidth={1.5} aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
                我的收藏
              </h2>
              <p className="tabular-nums text-xs text-[var(--text-secondary)]">
                離線行程夾（{entries.length}）
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="關閉我的收藏選單"
            onClick={onClose}
            className="tactile-btn inline-flex items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 sm:p-6">
          {entries.length === 0 ? (
            <div className="morandi-card flex flex-col items-center px-6 py-10 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#E3ECE4] text-[#4E6B54]">
                <Bookmark size={22} strokeWidth={1.5} aria-hidden="true" />
              </span>
              <p className="mt-4 text-sm font-semibold text-[var(--text-primary)]">
                目前還沒有收藏任何行程
              </p>
              <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-[var(--text-secondary)]">
                排好喜歡的目的地與天數後，在結果頁點一下「加入收藏」，就算海邊沒訊號也能隨時從這裡打開！
              </p>
            </div>
          ) : (
            <div className="morandi-card overflow-hidden divide-y divide-[var(--border-subtle)]">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="tabular-nums truncate text-sm font-semibold text-[var(--text-primary)]">
                      {entry.label}
                    </div>
                    <div className="tabular-nums mt-0.5 text-xs text-[var(--text-secondary)]">
                      全團 NT$ {entry.plan.budget.discountedTotalTwd.toLocaleString('zh-TW')}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onOpenTrip(entry.plan);
                        onClose();
                      }}
                      className="tactile-btn rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
                    >
                      打開行程
                    </button>
                    <button
                      type="button"
                      aria-label={`刪除離線行程 ${entry.label}`}
                      onClick={() => onDeleteTrip(entry.id)}
                      className="tactile-btn inline-flex items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[var(--status-red-text)] hover:bg-[var(--status-red-bg)]"
                    >
                      <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
