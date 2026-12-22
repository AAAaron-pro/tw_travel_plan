import { useRef, useState } from 'react';
import { Bookmark, FileUp, Trash2, X } from 'lucide-react';
import type { TripPlanResult } from '../../schema/trip';
import type { SavedTripEntry } from '../lib/takeaway';
import { useModalA11y } from '../lib/useModalA11y';

interface SavedTripsModalProps {
  isOpen: boolean;
  entries: SavedTripEntry[];
  onClose: () => void;
  onOpenTrip: (plan: TripPlanResult) => void;
  onDeleteTrip: (id: string) => void;
  /** 傳入行程檔內容或分享連結；成功回傳 true */
  onImport: (source: { fileText: string } | { link: string }) => Promise<boolean>;
}

export function SavedTripsModal({
  isOpen,
  entries,
  onClose,
  onOpenTrip,
  onDeleteTrip,
  onImport,
}: SavedTripsModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  useModalA11y(isOpen, dialogRef, onClose);

  const runImport = async (
    source: { fileText: string } | { link: string },
    errorMessage: string
  ) => {
    setImportError(null);
    if (await onImport(source)) {
      setLink('');
      onClose();
    } else {
      setImportError(errorMessage);
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    // 正常行程檔不到 200KB，擋掉誤選的大檔
    const fileText = file.size > 2_000_000 ? '' : await file.text();
    await runImport(
      { fileText },
      '這不是本網站的行程檔。請選從「匯出與分享」下載的 .json 檔（.ics 行事曆檔不能匯入）。'
    );
  };

  if (!isOpen) return null;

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
        aria-label="我的收藏離線行程夾"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] shadow-xl focus:outline-none sm:rounded-[28px]"
        style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)]">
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

        <div className="space-y-5 p-5 sm:p-6">
          <section aria-label="匯入以前排的行程">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              匯入以前排的行程
            </h3>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              aria-label="選擇行程檔"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void handleFile(file);
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="tactile-btn mt-2.5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-sm font-semibold text-[var(--accent-primary)] hover:border-[var(--accent-primary)]"
            >
              <FileUp size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>選擇行程檔</span>
            </button>
            <form
              className="mt-2.5 flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void runImport(
                  { link: link.trim() },
                  '讀不到這個連結的行程，請確認有複製完整網址。'
                );
              }}
            >
              <input
                type="text"
                aria-label="貼上分享連結"
                placeholder="或貼上分享連結"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                className="tactile-field min-h-[44px] min-w-0 flex-1 px-3 text-base text-[var(--text-primary)] sm:text-sm"
              />
              <button
                type="submit"
                disabled={!link.trim()}
                className="tactile-btn min-h-[44px] shrink-0 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-primary-hover)] disabled:opacity-50"
              >
                匯入
              </button>
            </form>
            {importError && (
              <p role="alert" className="mt-2 text-xs text-[var(--status-red-text)]">
                {importError}
              </p>
            )}
          </section>

          {entries.length === 0 ? (
            <div className="morandi-card flex flex-col items-center px-6 py-10 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)]">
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
