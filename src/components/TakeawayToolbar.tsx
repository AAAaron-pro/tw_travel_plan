import { useEffect, useState } from 'react';
import {
  Bookmark,
  CalendarPlus,
  Check,
  ChevronRight,
  Copy,
  Navigation,
  Printer,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { DayPlan, TripPlanResult } from '../../schema/trip';
import {
  deleteSavedPlan,
  loadSavedPlans,
  savePlanToOfflineList,
  triggerIcsDownload,
  type SavedTripEntry,
} from '../lib/takeaway';
import type { ShareClient } from '../types/mutations';

interface TakeawayToolbarProps {
  plan: TripPlanResult;
  activeDay: DayPlan;
  shareClient: ShareClient;
  isReadOnlyShare?: boolean;
  isSheetOpen?: boolean;
  onSheetOpenChange?: (open: boolean) => void;
  onLoadSavedPlan: (plan: TripPlanResult) => void;
  onCopySharedToLocal?: () => void;
}

export function TakeawayToolbar({
  plan,
  activeDay,
  shareClient,
  isReadOnlyShare = false,
  isSheetOpen: controlledSheetOpen,
  onSheetOpenChange,
  onLoadSavedPlan,
  onCopySharedToLocal,
}: TakeawayToolbarProps) {
  const [savedEntries, setSavedEntries] = useState<SavedTripEntry[]>(() =>
    loadSavedPlans()
  );
  const [internalSheetOpen, setInternalSheetOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const isSheetOpen = controlledSheetOpen ?? internalSheetOpen;
  const setSheetOpen = (next: boolean) => {
    if (next) {
      setSavedEntries(loadSavedPlans());
    }
    setInternalSheetOpen(next);
    onSheetOpenChange?.(next);
  };

  useEffect(() => {
    if (!isSheetOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSheetOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  const handleSaveOffline = () => {
    const next = savePlanToOfflineList(plan);
    setSavedEntries(next);
    setStatusNotice('已存入手機／瀏覽器離線清單，海邊沒訊號也能隨時打開查看！');
  };

  const handleShare = async () => {
    if (isSharing) return;
    setIsSharing(true);
    setStatusNotice(null);
    try {
      const res = await shareClient.createReadOnlyShare(plan);
      setShareUrl(res.shareUrl);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(res.shareUrl).catch(() => undefined);
      }
      setStatusNotice(
        res.storageMode === 'firestore'
          ? '已產生雲端免登入唯讀連結並複製，傳給旅伴點開就能看！'
          : '已產生免登入唯讀分享連結並複製，傳給旅伴點開就能看！'
      );
    } catch (err) {
      setStatusNotice(
        err instanceof Error ? err.message : '分享連結建立失敗，請稍後再試。'
      );
    } finally {
      setIsSharing(false);
    }
  };

  const handleCopyShareUrl = async () => {
    if (!shareUrl) return;
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(shareUrl).catch(() => undefined);
    }
    setStatusNotice('已複製分享網址到剪貼簿！');
  };

  return (
    <div aria-label="免登入外帶與分享工具列" className="no-print">
      {/* 唯讀分享模式提示橫條 */}
      {isReadOnlyShare && (
        <div className="mb-3 flex flex-col justify-between gap-3 border-l-2 border-[var(--text-primary)] bg-[var(--bg-subtle)] px-4 py-3 sm:flex-row sm:items-center">
          <div className="text-sm text-[var(--text-primary)]">
            <strong className="font-semibold">旅伴唯讀分享模式：</strong>
            <span>目前檢視的是旅伴排好的行程，不會改動到對方的原稿。</span>
          </div>
          {onCopySharedToLocal && (
            <button
              type="button"
              onClick={onCopySharedToLocal}
              className="tactile-btn inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
            >
              <Copy size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>複製到我的裝置微調</span>
            </button>
          )}
        </div>
      )}

      {/* 拆除幽靈外框盒：2 顆俐落 6px 矩形主次動作直接融入頂部總覽帶 */}
      <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
        <a
          href={activeDay.googleMapsRouteUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="tactile-btn inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-3 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-primary-hover)] sm:px-4"
        >
          <Navigation size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="tabular-nums">第 {activeDay.dayIndex} 天 Google 路線</span>
        </a>

        <button
          type="button"
          aria-expanded={isSheetOpen}
          aria-haspopup="dialog"
          onClick={() => setSheetOpen(true)}
          className="tactile-btn tabular-nums inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] sm:px-4"
        >
          <Share2 size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>外帶與分享（{savedEntries.length}）</span>
        </button>
      </div>

      {statusNotice && !isSheetOpen && (
        <div
          role="status"
          aria-live="polite"
          className="mt-2.5 flex items-center gap-1.5 text-xs text-[var(--status-green-text)]"
        >
          <Check size={14} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* 潔淨純白 Sheet（外帶工具＋離線行程夾，零膠囊、10px 圓角） */}
      {isSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 p-0 sm:items-center sm:p-4"
          onClick={() => setSheetOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="外帶與分享選單"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl sm:rounded-[var(--radius-card)]"
            style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
              <div>
                <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
                  外帶與分享
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  免登入即可帶走離線行程、行事曆或傳給旅伴
                </p>
              </div>
              <button
                type="button"
                aria-label="關閉外帶與分享選單"
                onClick={() => setSheetOpen(false)}
                className="tactile-btn inline-flex items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
              >
                <X size={18} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-5 p-5">
              <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => {
                    triggerIcsDownload(plan);
                    setStatusNotice(
                      '已下載 .ics 行事曆檔，可直接匯入 Apple／Google 行事曆！'
                    );
                  }}
                  className="tactile-btn flex w-full items-center justify-between px-4 py-3 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <span className="flex items-center gap-3 text-[15px] font-medium text-[var(--text-primary)]">
                    <CalendarPlus
                      size={18}
                      strokeWidth={1.5}
                      className="text-[var(--text-secondary)]"
                      aria-hidden="true"
                    />
                    <span>下載 .ics 行事曆</span>
                  </span>
                  <ChevronRight
                    size={16}
                    strokeWidth={1.5}
                    className="text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSheetOpen(false);
                    window.print();
                  }}
                  className="tactile-btn flex w-full items-center justify-between px-4 py-3 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <span className="flex items-center gap-3 text-[15px] font-medium text-[var(--text-primary)]">
                    <Printer
                      size={18}
                      strokeWidth={1.5}
                      className="text-[var(--text-secondary)]"
                      aria-hidden="true"
                    />
                    <span>列印行程單</span>
                  </span>
                  <ChevronRight
                    size={16}
                    strokeWidth={1.5}
                    className="text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  onClick={handleSaveOffline}
                  className="tactile-btn flex w-full items-center justify-between px-4 py-3 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <span className="flex items-center gap-3 text-[15px] font-medium text-[var(--text-primary)]">
                    <Bookmark
                      size={18}
                      strokeWidth={1.5}
                      className="text-[var(--text-secondary)]"
                      aria-hidden="true"
                    />
                    <span>離線收藏</span>
                  </span>
                  <ChevronRight
                    size={16}
                    strokeWidth={1.5}
                    className="text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  disabled={isSharing}
                  aria-busy={isSharing}
                  onClick={handleShare}
                  className="tactile-btn flex w-full items-center justify-between px-4 py-3 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <span className="flex items-center gap-3 text-[15px] font-medium text-[var(--text-primary)]">
                    <Share2
                      size={18}
                      strokeWidth={1.5}
                      className="text-[var(--text-secondary)]"
                      aria-hidden="true"
                    />
                    <span>{isSharing ? '產生分享連結中…' : '分享給旅伴'}</span>
                  </span>
                  <ChevronRight
                    size={16}
                    strokeWidth={1.5}
                    className="text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                </button>
              </div>

              {(statusNotice || shareUrl) && (
                <div
                  role="status"
                  aria-live="polite"
                  className="border-l-2 border-[var(--status-green-text)] bg-[var(--status-green-bg)] px-4 py-3 text-xs text-[var(--status-green-text)]"
                >
                  {statusNotice && (
                    <div className="flex items-center gap-1.5 font-medium">
                      <Check size={15} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                      <span>{statusNotice}</span>
                    </div>
                  )}
                  {shareUrl && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        aria-label="唯讀分享連結"
                        value={shareUrl}
                        className="tactile-field flex-1 px-3 py-1.5 text-xs text-[var(--text-primary)]"
                      />
                      <button
                        type="button"
                        onClick={handleCopyShareUrl}
                        className="tactile-btn inline-flex items-center gap-1 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-semibold text-white"
                      >
                        <Copy size={14} strokeWidth={1.5} aria-hidden="true" />
                        <span>複製網址</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                <div className="tabular-nums border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)]">
                  離線行程夾（{savedEntries.length}）
                </div>
                {savedEntries.length === 0 ? (
                  <p className="px-4 py-4 text-xs text-[var(--text-secondary)]">
                    目前還沒有收藏離線行程。點一下上方「離線收藏」，就算在離島海邊沒網路也能隨時打開看！
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {savedEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-center justify-between gap-2 px-4 py-3"
                      >
                        <div>
                          <div className="tabular-nums text-sm font-medium text-[var(--text-primary)]">
                            {entry.label}
                          </div>
                          <div className="tabular-nums text-xs text-[var(--text-secondary)]">
                            全團 NT${' '}
                            {entry.plan.budget.discountedTotalTwd.toLocaleString('zh-TW')}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onLoadSavedPlan(entry.plan);
                              setSheetOpen(false);
                            }}
                            className="tactile-btn rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
                          >
                            打開行程
                          </button>
                          <button
                            type="button"
                            aria-label={`刪除離線行程 ${entry.label}`}
                            onClick={() => setSavedEntries(deleteSavedPlan(entry.id))}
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
        </div>
      )}
    </div>
  );
}
