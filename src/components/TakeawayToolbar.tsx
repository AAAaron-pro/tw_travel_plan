import { useState } from 'react';
import {
  Bookmark,
  CalendarPlus,
  Check,
  Copy,
  FolderOpen,
  Navigation,
  Printer,
  Share2,
  Trash2,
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
  onLoadSavedPlan: (plan: TripPlanResult) => void;
  onCopySharedToLocal?: () => void;
}

export function TakeawayToolbar({
  plan,
  activeDay,
  shareClient,
  isReadOnlyShare = false,
  onLoadSavedPlan,
  onCopySharedToLocal,
}: TakeawayToolbarProps) {
  const [savedEntries, setSavedEntries] = useState<SavedTripEntry[]>(() =>
    loadSavedPlans()
  );
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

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
    <section
      aria-label="免登入外帶與分享工具列"
      className="no-print rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      {/* 唯讀分享模式提示橫條（旅伴一鍵複製副本微調） */}
      {isReadOnlyShare && (
        <div className="flex flex-col justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--status-amber-bg)] px-4 py-3.5 sm:flex-row sm:items-center sm:px-6">
          <div className="text-sm text-[var(--status-amber-text)]">
            <strong className="font-semibold">旅伴唯讀分享模式：</strong>
            <span>目前檢視的是旅伴排好的行程，不會改動到對方的原稿。</span>
          </div>
          {onCopySharedToLocal && (
            <button
              type="button"
              onClick={onCopySharedToLocal}
              className="tactile-btn inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
            >
              <Copy size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>複製到我的裝置微調</span>
            </button>
          )}
        </div>
      )}

      {/* 五大外帶動作列（最小熱區 44px、間距 >= 8px） */}
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-3.5 sm:px-6">
        <a
          href={activeDay.googleMapsRouteUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="tactile-btn inline-flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-primary-hover)] sm:text-sm"
        >
          <Navigation size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="tabular-nums">第 {activeDay.dayIndex} 天 Google 多點路線</span>
        </a>

        <button
          type="button"
          onClick={() => {
            triggerIcsDownload(plan);
            setStatusNotice('已下載 .ics 行事曆檔，可直接匯入 Apple／Google 行事曆！');
          }}
          className="tactile-btn inline-flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] sm:text-sm"
        >
          <CalendarPlus size={16} strokeWidth={1.5} className="text-[var(--accent-primary)]" aria-hidden="true" />
          <span>下載 .ics 行事曆</span>
        </button>

        <button
          type="button"
          onClick={() => window.print()}
          className="tactile-btn inline-flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] sm:text-sm"
        >
          <Printer size={16} strokeWidth={1.5} className="text-[var(--accent-primary)]" aria-hidden="true" />
          <span>列印行程單</span>
        </button>

        <button
          type="button"
          onClick={handleSaveOffline}
          className="tactile-btn inline-flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] sm:text-sm"
        >
          <Bookmark size={16} strokeWidth={1.5} className="text-[var(--accent-primary)]" aria-hidden="true" />
          <span>離線收藏</span>
        </button>

        <button
          type="button"
          disabled={isSharing}
          aria-busy={isSharing}
          onClick={handleShare}
          className="tactile-btn inline-flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] sm:text-sm"
        >
          <Share2 size={16} strokeWidth={1.5} className="text-[var(--accent-primary)]" aria-hidden="true" />
          <span>{isSharing ? '產生連結中…' : '分享給旅伴'}</span>
        </button>

        <button
          type="button"
          aria-expanded={isDrawerOpen}
          onClick={() => {
            setSavedEntries(loadSavedPlans());
            setIsDrawerOpen((prev) => !prev);
          }}
          className="tactile-btn tabular-nums ml-auto inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <FolderOpen size={15} strokeWidth={1.5} aria-hidden="true" />
          <span>離線行程夾（{savedEntries.length}）</span>
        </button>
      </div>

      {/* 狀態與分享短連結列 */}
      {(statusNotice || shareUrl) && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3 text-xs text-[var(--text-primary)] sm:flex-row sm:items-center sm:justify-between sm:px-6"
        >
          <span className="inline-flex items-center gap-1.5">
            <Check size={15} strokeWidth={1.5} className="shrink-0 text-[var(--status-green-text)]" aria-hidden="true" />
            <span>{statusNotice}</span>
          </span>

          {shareUrl && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                aria-label="唯讀分享連結"
                value={shareUrl}
                className="tactile-field max-w-[240px] px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={handleCopyShareUrl}
                className="tactile-btn inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--accent-soft)]"
              >
                <Copy size={14} strokeWidth={1.5} aria-hidden="true" />
                <span>複製網址</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* 已收藏的離線行程抽屜 */}
      {isDrawerOpen && (
        <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
          {savedEntries.length === 0 ? (
            <p className="px-4 py-4 text-xs text-[var(--text-secondary)] sm:px-6">
              目前還沒有收藏離線行程。點一下上方「離線收藏」，就算在離島海邊沒網路也能隨時打開看！
            </p>
          ) : (
            savedEntries.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6"
              >
                <div>
                  <div className="tabular-nums text-sm font-medium text-[var(--text-primary)]">
                    {entry.label}
                  </div>
                  <div className="tabular-nums text-xs text-[var(--text-secondary)]">
                    全團 NT$ {entry.plan.budget.discountedTotalTwd.toLocaleString('zh-TW')}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onLoadSavedPlan(entry.plan);
                      setIsDrawerOpen(false);
                    }}
                    className="tactile-btn rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-text)]"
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
            ))
          )}
        </div>
      )}
    </section>
  );
}
