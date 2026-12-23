import { useCallback, useRef, useState } from 'react';
import {
  Bookmark,
  CalendarPlus,
  Check,
  ChevronRight,
  Copy,
  FileDown,
  Image,
  Printer,
  Share2,
  X,
} from 'lucide-react';
import type { TripPlanResult } from '../../schema/trip';
import {
  savePlanToOfflineList,
  triggerIcsDownload,
  triggerTripFileDownload,
  type SavedTripEntry,
} from '../lib/takeaway';
import { useModalA11y } from '../lib/useModalA11y';
import type { ShareClient } from '../types/mutations';
import { TripPosterDialog } from './TripPosterDialog';

interface TakeawayToolbarProps {
  plan: TripPlanResult;
  shareClient: ShareClient;
  isReadOnlyShare?: boolean;
  onSavedTripsChange?: (entries: SavedTripEntry[]) => void;
  onCopySharedToLocal?: () => void;
}

export function TakeawayToolbar({
  plan,
  shareClient,
  isReadOnlyShare = false,
  onSavedTripsChange,
  onCopySharedToLocal,
}: TakeawayToolbarProps) {
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isPosterOpen, setIsPosterOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const exportDialogRef = useRef<HTMLDivElement>(null);

  const handleCloseExport = useCallback(() => {
    setIsExportOpen(false);
  }, []);

  const handleClosePoster = useCallback(() => setIsPosterOpen(false), []);

  useModalA11y(isExportOpen, exportDialogRef, handleCloseExport);

  const handleSaveOffline = () => {
    const next = savePlanToOfflineList(plan);
    if (!next) {
      setStatusNotice('儲存空間滿了，這份行程沒有收藏成功。請先刪掉舊的收藏，或按「匯出與分享」下載行程檔。');
      return;
    }
    onSavedTripsChange?.(next);
    setStatusNotice('已加入我的收藏，沒訊號也能從右上角「收藏」打開！');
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
    <div aria-label="行程結果外帶與收藏操作列" className="no-print">
      {/* 唯讀分享模式提示橫條 */}
      {isReadOnlyShare && (
        <div className="mb-3 flex flex-col justify-between gap-3 bg-[var(--accent-soft)] px-4 py-3 sm:flex-row sm:items-center">
          <div className="text-sm text-[var(--accent-primary-deep)]">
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

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={handleSaveOffline}
          className="tactile-btn inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
        >
          <Bookmark size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>加入收藏</span>
        </button>

        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setIsPosterOpen(true)}
          className="tactile-btn inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-control)] border border-[var(--accent-primary)] px-5 text-sm font-semibold text-[var(--accent-primary-deep)] hover:bg-[var(--accent-soft)]"
        >
          <Image size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>做成行程圖</span>
        </button>

        <button
          type="button"
          aria-expanded={isExportOpen}
          aria-haspopup="dialog"
          onClick={() => setIsExportOpen(true)}
          className="tactile-btn inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-control)] border border-[var(--accent-primary)] px-5 text-sm font-semibold text-[var(--accent-primary-deep)] hover:bg-[var(--accent-soft)]"
        >
          <Share2 size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>匯出與分享</span>
        </button>
      </div>

      {statusNotice && !isExportOpen && (
        <div
          role="status"
          aria-live="polite"
          className="mt-2.5 flex items-center gap-1.5 text-xs text-[var(--status-green-text)]"
        >
          <Check size={14} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      )}

      {isPosterOpen && <TripPosterDialog plan={plan} onClose={handleClosePoster} />}

      {/* 純粹的「匯出與分享」彈窗：僅含下載 .ics、列印行程單與分享給旅伴 */}
      {isExportOpen && (
        <div
          className="fixed inset-0 z-[1300] flex items-end justify-center bg-[#171a18]/30 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => setIsExportOpen(false)}
        >
          <div
            ref={exportDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="匯出與分享選單"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] shadow-xl focus:outline-none sm:rounded-[28px]"
            style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-4">
              <div>
                <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
                  匯出與分享
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  免登入即可匯出行事曆、列印紙本或傳給旅伴
                </p>
              </div>
              <button
                type="button"
                aria-label="關閉匯出與分享選單"
                onClick={() => setIsExportOpen(false)}
                className="tactile-btn inline-flex items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:bg-[var(--bg-subtle)]"
              >
                <X size={18} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-5 p-5 sm:p-6">
              <div className="morandi-card overflow-hidden divide-y divide-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => {
                    triggerIcsDownload(plan);
                    setStatusNotice(
                      '已下載 .ics 行事曆檔，可直接匯入 Apple／Google 行事曆！'
                    );
                  }}
                  className="tactile-btn flex w-full items-center justify-between px-4 py-3.5 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <span className="flex items-center gap-3 text-[15px] font-medium text-[var(--text-primary)]">
                    <CalendarPlus
                      size={18}
                      strokeWidth={1.5}
                      className="text-[var(--accent-primary-deep)]"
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
                    triggerTripFileDownload(plan);
                    setStatusNotice(
                      '已下載行程檔，之後從右上角「收藏」匯入，就能接著調整！'
                    );
                  }}
                  className="tactile-btn flex w-full items-center justify-between px-4 py-3.5 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <span className="flex items-center gap-3 text-[15px] font-medium text-[var(--text-primary)]">
                    <FileDown
                      size={18}
                      strokeWidth={1.5}
                      className="text-[var(--accent-primary-deep)]"
                      aria-hidden="true"
                    />
                    <span>下載行程檔（可再匯入調整）</span>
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
                    setIsExportOpen(false);
                    window.print();
                  }}
                  className="tactile-btn flex w-full items-center justify-between px-4 py-3.5 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <span className="flex items-center gap-3 text-[15px] font-medium text-[var(--text-primary)]">
                    <Printer
                      size={18}
                      strokeWidth={1.5}
                      className="text-[var(--accent-primary-deep)]"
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
                  disabled={isSharing}
                  aria-busy={isSharing}
                  onClick={handleShare}
                  className="tactile-btn flex w-full items-center justify-between px-4 py-3.5 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <span className="flex items-center gap-3 text-[15px] font-medium text-[var(--text-primary)]">
                    <Share2
                      size={18}
                      strokeWidth={1.5}
                      className="text-[var(--accent-primary-deep)]"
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
                  className="rounded-[20px] border border-[#cfe0d3] bg-[var(--status-green-bg)] px-4 py-3.5 text-xs text-[var(--status-green-text)]"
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
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
