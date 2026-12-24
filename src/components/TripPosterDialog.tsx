import { useEffect, useRef, useState } from 'react';
import { Download, ImagePlus, Share2, X } from 'lucide-react';
import type { TripPlanResult } from '../../schema/trip';
import { downloadBlob } from '../lib/takeaway';
import { POSTER_H, POSTER_STYLES, POSTER_W, renderPosters, type PosterPage, type PosterStyleId } from '../lib/tripPoster';
import { useModalA11y } from '../lib/useModalA11y';

interface TripPosterDialogProps {
  plan: TripPlanResult;
  onClose: () => void;
}

export function TripPosterDialog({ plan, onClose }: TripPosterDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<PosterStyleId>('ticket');
  const [ownPhotos, setOwnPhotos] = useState<File[]>([]);
  const [pages, setPages] = useState<(PosterPage & { url: string })[]>([]);
  const [error, setError] = useState('');
  useModalA11y(true, dialogRef, onClose);

  useEffect(() => {
    let isStale = false;
    let urls: string[] = [];
    setPages([]);
    setError('');
    renderPosters(plan, style, ownPhotos)
      .then((rendered) => {
        if (isStale) return;
        const next = rendered.map((p) => ({ ...p, url: URL.createObjectURL(p.file) }));
        urls = next.map((p) => p.url);
        setPages(next);
      })
      .catch(() => {
        if (!isStale) setError('圖片沒有做成功，請換一種風格再試。');
      });
    return () => {
      isStale = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [plan, style, ownPhotos]);

  const files = pages.map((p) => p.file);
  const canShare = files.length > 0 && Boolean(navigator.canShare?.({ files }));

  const handleShare = async () => {
    try {
      await navigator.share({ files });
    } catch (err) {
      // 使用者自己關掉分享選單不算失敗
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError('這台裝置沒辦法直接分享，請改用「全部存下來」。');
      }
    }
  };

  const handleDownloadAll = async () => {
    for (const file of files) {
      downloadBlob(file, file.name);
      // 連續下載太快，瀏覽器會漏掉後面幾張
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  };

  const mainButton =
    'tactile-btn inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[var(--radius-control)] px-5 text-sm font-semibold disabled:opacity-50';
  const primary = `${mainButton} bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-primary-hover)]`;
  const secondary = `${mainButton} border border-[var(--accent-primary)] text-[var(--accent-primary-deep)] hover:bg-[var(--accent-soft)]`;

  return (
    <div
      className="no-print fixed inset-0 z-[1300] flex items-end justify-center bg-[#171a18]/40 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="做成行程圖"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[96dvh] w-full max-w-5xl flex-col bg-[var(--bg-canvas)] focus:outline-none"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="flex items-center justify-between gap-4 px-5 pt-4 sm:px-8 sm:pt-6">
          <h2 className="font-display text-2xl text-[var(--text-primary)]">做成行程圖</h2>
          <button
            type="button"
            aria-label="關閉行程圖"
            onClick={onClose}
            className="tactile-btn -mr-3 inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[var(--text-primary)]"
          >
            <X size={20} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <fieldset className="px-5 sm:px-8">
          <legend className="sr-only">風格</legend>
          <div className="flex flex-wrap gap-x-4 sm:gap-x-6">
            {POSTER_STYLES.map((s) => (
              <label
                key={s.id}
                className="inline-flex min-h-[44px] cursor-pointer items-center text-sm text-[var(--text-secondary)] sm:text-[15px] has-[:checked]:font-semibold has-[:checked]:text-[var(--accent-primary)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent-primary)]"
              >
                <input
                  type="radio"
                  name="poster-style"
                  value={s.id}
                  checked={style === s.id}
                  onChange={() => setStyle(s.id)}
                  className="sr-only"
                />
                <span className={style === s.id ? 'border-b-2 border-current pb-0.5' : 'border-b-2 border-transparent pb-0.5'}>
                  {s.label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {style === 'magazine' && (
          <div className="px-5 pb-1 sm:px-8">
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold text-[var(--text-primary)] underline underline-offset-4 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent-primary)]">
              <ImagePlus size={18} strokeWidth={1.5} aria-hidden="true" />
              {ownPhotos.length > 0 ? `換照片（已放 ${ownPhotos.length} 張）` : '放自己的照片'}
              <input
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                onChange={(e) => {
                  const chosen = Array.from(e.target.files ?? []);
                  if (chosen.length > 0) setOwnPhotos(chosen);
                }}
              />
            </label>
            <p className="text-xs text-[var(--text-secondary)]">
              第一張當封面，其他照順序放到每一天。照片只留在你的裝置，不會上傳。
            </p>
          </div>
        )}

        <div
          tabIndex={0}
          role="region"
          aria-label="行程圖預覽，可以左右捲動"
          aria-busy={pages.length === 0 && !error}
          className="flex min-h-0 flex-1 snap-x gap-4 overflow-x-auto bg-[var(--bg-muted)] px-5 py-5 sm:px-8"
        >
          {pages.length === 0 && (
            <p role="status" className="flex h-[min(56dvh,560px)] w-full items-center justify-center text-sm text-[var(--text-secondary)]">
              {error || '正在畫圖，第一次要先下載字體…'}
            </p>
          )}
          {pages.map(({ label, file, url }) => (
            <figure key={url} className="flex shrink-0 snap-center flex-col items-center">
              <img
                src={url}
                width={POSTER_W}
                height={POSTER_H}
                alt={`${label}行程圖`}
                className="h-[min(52dvh,560px)] w-auto max-w-none"
              />
              <button
                type="button"
                aria-label={`存${label}這張`}
                onClick={() => downloadBlob(file, file.name)}
                className="tactile-btn min-h-[44px] px-3 text-sm text-[var(--text-primary)] underline underline-offset-4"
              >
                存這張
              </button>
            </figure>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 px-5 py-4 sm:px-8">
          {canShare && (
            <button type="button" onClick={handleShare} className={primary}>
              <Share2 size={16} strokeWidth={1.5} aria-hidden="true" />
              分享圖片
            </button>
          )}
          <button
            type="button"
            disabled={files.length === 0}
            onClick={handleDownloadAll}
            className={canShare ? secondary : primary}
          >
            <Download size={16} strokeWidth={1.5} aria-hidden="true" />
            {files.length > 0 ? `全部存下來（${files.length} 張）` : '全部存下來'}
          </button>
          {error && pages.length > 0 && (
            <p role="alert" className="text-sm text-[var(--status-red-text)]">{error}</p>
          )}
        </div>
      </div>
    </div>
  );
}
