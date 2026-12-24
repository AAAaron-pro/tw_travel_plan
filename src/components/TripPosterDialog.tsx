import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, ImagePlus, RefreshCw, Share2, X } from 'lucide-react';
import type { TripPlanResult } from '../../schema/trip';
import type { TapPoint } from '../lib/cutout';
import { COLLAGE_STYLES, COLLAGE_THEMES } from '../lib/collage';
import { cleanWord } from '../lib/posterWords';
import { downloadBlob } from '../lib/takeaway';
import {
  isCollage, MAX_SHOTS, needsSubject, placePhotos, POSTER_H, POSTER_STYLES, POSTER_W, renderPosters, wordIdeas,
  type PosterPage, type PosterStyleId,
} from '../lib/tripPoster';
import { useModalA11y } from '../lib/useModalA11y';
import { CollagePhotos } from './CollagePhotos';
import { SubjectPicker } from './SubjectPicker';

interface TripPosterDialogProps {
  plan: TripPlanResult;
  onClose: () => void;
}

const NO_TAPS: TapPoint[] = [];
const NO_PLACES: number[] = [];
const STYLE_GROUPS = [
  { name: '拼貼', styles: COLLAGE_STYLES },
  { name: '海報', styles: POSTER_STYLES },
];

export function TripPosterDialog({ plan, onClose }: TripPosterDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<PosterStyleId>('ticket');
  const [ownPhotos, setOwnPhotos] = useState<File[]>([]);
  const [taps, setTaps] = useState<TapPoint[][]>([]);
  const [customWord, setCustomWord] = useState('');
  const [theme, setTheme] = useState(0);
  /** 拼貼時每張照片放第幾站；還在讀拍攝時間時是 null */
  const [places, setPlaces] = useState<number[] | null>(NO_PLACES);
  const [notice, setNotice] = useState('');
  const [pages, setPages] = useState<(PosterPage & { url: string })[]>([]);
  const [isDrawing, setIsDrawing] = useState(true);
  const [error, setError] = useState('');
  useModalA11y(true, dialogRef, onClose);

  const isPhotoStyle = needsSubject(style);
  const collage = isCollage(style) ? style : null;
  // 其他風格用不到，免得位置一變就重畫
  const collagePlaces = collage ? places : NO_PLACES;
  const ideas = useMemo(() => wordIdeas(plan, style), [plan, style]);
  const word = customWord || ideas[0];
  const photosUsed = ownPhotos.slice(0, plan.days.length + 1);

  useEffect(() => {
    let isStale = false;
    let urls: string[] = [];
    setPages([]);
    setError('');
    setIsDrawing(true);
    if (!collagePlaces) return undefined;
    renderPosters(plan, style, collage ? { photos: ownPhotos, theme, places: collagePlaces } : { photos: ownPhotos, taps, word })
      .then((rendered) => {
        if (isStale) return;
        const next = rendered.map((p) => ({ ...p, url: URL.createObjectURL(p.file) }));
        urls = next.map((p) => p.url);
        setPages(next);
      })
      .catch(() => {
        if (!isStale) setError('圖片沒有做成功，請換一種風格再試。');
      })
      .finally(() => {
        if (!isStale) setIsDrawing(false);
      });
    return () => {
      isStale = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [plan, style, collage, ownPhotos, taps, word, theme, collagePlaces]);

  const handlePhotos = async (chosen: File[]) => {
    if (chosen.length === 0) return;
    // 拼貼是一直加，其他風格是整組換掉
    const added = collage ? [...ownPhotos, ...chosen] : chosen;
    const kept = added.slice(0, MAX_SHOTS);
    setNotice(added.length > MAX_SHOTS ? `一次最多放 ${MAX_SHOTS} 張，後面 ${added.length - MAX_SHOTS} 張先沒放。` : '');
    setOwnPhotos(kept);
    setTaps([]);
    setPlaces(null);
    // 讀不到拍攝時間也沒關係，就照順序放
    const auto = await placePhotos(plan, kept).catch(() => kept.map((_, i) => i));
    const manual = collage ? (places ?? []) : [];
    setPlaces(auto.map((at, i) => manual[i] ?? at));
  };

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
          {STYLE_GROUPS.map((group) => (
            <div key={group.name} className="flex gap-x-4 sm:gap-x-6">
              <span className="flex min-h-[44px] shrink-0 items-center self-start text-sm text-[var(--text-secondary)]">{group.name}</span>
              <div className="flex flex-wrap gap-x-4 sm:gap-x-6">
                {group.styles.map((s) => (
                  <label
                    key={s.id}
                    className="inline-flex min-h-[44px] cursor-pointer items-center text-sm text-[var(--text-primary)] sm:text-[15px] has-[:checked]:font-semibold has-[:checked]:text-[var(--accent-primary)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent-primary)]"
                  >
                    <input
                      type="radio"
                      name="poster-style"
                      value={s.id}
                      checked={style === s.id}
                      onChange={() => {
                        setStyle(s.id);
                        setCustomWord('');
                        setTheme(0);
                      }}
                      className="sr-only"
                    />
                    <span className={style === s.id ? 'border-b-2 border-current pb-0.5' : 'border-b-2 border-transparent pb-0.5'}>
                      {s.label}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </fieldset>

        <div className={`flex min-h-0 flex-1 flex-col overflow-y-auto ${isPhotoStyle || collage ? 'md:flex-row md:overflow-hidden' : ''}`}>
          {(style === 'magazine' || isPhotoStyle || collage) && (
            <div className={`shrink-0 px-5 pb-3 sm:px-8 ${isPhotoStyle || collage ? 'md:w-80 md:overflow-y-auto md:pr-5' : ''}`}>
              {collage && (
                <fieldset>
                  <legend className="sr-only">配色</legend>
                  <div className="-mx-1.5 flex">
                    {COLLAGE_THEMES[collage].map((t, i) => (
                      <label
                        key={t.name}
                        className="flex min-h-[44px] flex-1 cursor-pointer flex-col items-center gap-1 px-1.5 py-1 text-xs text-[var(--text-secondary)] has-[:checked]:font-semibold has-[:checked]:text-[var(--accent-primary)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent-primary)]"
                      >
                        <input type="radio" name="collage-theme" checked={theme === i} onChange={() => setTheme(i)} className="sr-only" />
                        <span
                          className={`h-7 w-full border ${theme === i ? 'border-2 border-[var(--accent-primary)]' : 'border-[var(--text-secondary)]'}`}
                          style={{ background: t.swatch }}
                        />
                        {t.name}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
                <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold text-[var(--text-primary)] underline underline-offset-4 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent-primary)]">
                  <ImagePlus size={18} strokeWidth={1.5} aria-hidden="true" />
                  {ownPhotos.length === 0 ? '放自己的照片' : collage ? `再加照片（已放 ${ownPhotos.length} 張）` : `換照片（已放 ${ownPhotos.length} 張）`}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="sr-only"
                    onChange={(e) => {
                      void handlePhotos(Array.from(e.target.files ?? []));
                      // 清掉才能再選同一張
                      e.target.value = '';
                    }}
                  />
                </label>
                {isPhotoStyle && (
                  <div className="flex min-w-0 items-center gap-2">
                    <label htmlFor="poster-word" className="shrink-0 text-sm font-semibold text-[var(--text-primary)]">
                      大字
                    </label>
                    <input
                      key={word}
                      id="poster-word"
                      defaultValue={word}
                      maxLength={20}
                      autoCapitalize="characters"
                      autoComplete="off"
                      spellCheck={false}
                      title="英文或數字，空格會換行"
                      onBlur={(e) => {
                        const typed = cleanWord(e.target.value);
                        e.target.value = typed || ideas[0];
                        setCustomWord(typed);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                      className="min-h-[44px] w-44 min-w-0 shrink border-b border-[var(--text-primary)] bg-transparent text-base uppercase text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => setCustomWord(ideas[(ideas.indexOf(word) + 1) % ideas.length])}
                      className="tactile-btn inline-flex min-h-[44px] shrink-0 items-center gap-1.5 px-1 text-sm text-[var(--text-primary)] underline underline-offset-4"
                    >
                      <RefreshCw size={16} strokeWidth={1.5} aria-hidden="true" />
                      換一個
                    </button>
                  </div>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                {collage ? '照拍攝時間放到當時在逛的那一站，也可以自己改。' : '第一張當封面，其他照順序放到每一天。'}照片只留在你的裝置，不會上傳。
                {isPhotoStyle && photosUsed.length > 0 && '點一下照片裡的主角，漏掉的地方再點一下補上。'}
              </p>
              {notice && collage && <p role="status" className="mt-1 text-xs text-[var(--status-red-text)]">{notice}</p>}
              {collage && ownPhotos.length > 0 && places && (
                <CollagePhotos
                  plan={plan}
                  files={ownPhotos}
                  places={places}
                  onPlace={(i, at) => setPlaces(places.map((p, k) => (k === i ? at : p)))}
                  onRemove={(i) => {
                    setOwnPhotos(ownPhotos.filter((_, k) => k !== i));
                    setPlaces(places.filter((_, k) => k !== i));
                    setNotice('');
                  }}
                />
              )}
              {isPhotoStyle && photosUsed.length > 0 && (
                <div className="mt-3 flex snap-x gap-4 overflow-x-auto md:flex-col md:gap-2 md:overflow-x-visible">
                  {photosUsed.map((file, i) => (
                    <SubjectPicker
                      key={`${i}-${file.name}-${file.lastModified}`}
                      file={file}
                      number={i + 1}
                      taps={taps[i] ?? NO_TAPS}
                      onChange={(next) => setTaps((all) => photosUsed.map((_, k) => (k === i ? next : (all[k] ?? NO_TAPS))))}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          <div
            tabIndex={0}
            role="region"
            aria-label="行程圖預覽，可以左右捲動"
            aria-busy={isDrawing}
            className="flex min-w-0 flex-1 shrink-0 snap-x gap-4 overflow-x-auto bg-[var(--bg-muted)] px-5 py-5 sm:px-8 md:shrink"
          >
            {pages.length === 0 && (
              <p role="status" className="flex h-[min(56dvh,560px)] w-full items-center justify-center text-sm text-[var(--text-secondary)]">
                {error ||
                  (isDrawing
                    ? `正在畫圖，第一次要先下載${isPhotoStyle ? '去背工具和' : collage && ownPhotos.length > 0 ? '找人像的工具和' : ''}字體…`
                    : collage
                      ? '放幾張這趟的照片，會幫你排到每一站。'
                      : '這個風格要用照片做，先放一張有主角的照片，人、動物、燈塔都可以。')}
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
