import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, ImagePlus, RefreshCw, Share2, X } from 'lucide-react';
import type { TripPlanResult } from '../../schema/trip';
import type { TapPoint } from '../lib/cutout';
import { COLLAGE_STYLES, COLLAGE_THEMES } from '../lib/collage';
import { pickPhotos, placeByTime } from '../lib/collageLayout';
import { cleanWord } from '../lib/posterWords';
import { downloadBlob } from '../lib/takeaway';
import {
  isCollage, MAX_SHOTS, needsSubject, photoTimes, POSTER_H, POSTER_STYLES, POSTER_W, renderPosters, stopSlots, wordIdeas,
  type PosterPage, type PosterStyleId,
} from '../lib/tripPoster';
import { monthDay } from '../lib/tripPosterData';
import { useModalA11y } from '../lib/useModalA11y';
import { CollagePhotos } from './CollagePhotos';
import { SubjectPicker } from './SubjectPicker';

interface TripPosterDialogProps {
  plan: TripPlanResult;
  title?: string;
  initialStyle?: PosterStyleId;
  onClose: () => void;
}

interface PoolPhoto {
  file: File;
  /** 拍攝時間，例如 2027-01-13T10:20 */
  time?: string;
}
/** 要用哪段時間的照片；day 是第幾天 */
interface Span {
  day: 'any' | 'trip' | number;
  from: string;
  to: string;
}
const WHOLE_DAY = { from: '00:00', to: '23:59' };
const ANY_TIME: Span = { day: 'any', ...WHOLE_DAY };
const WHOLE_TRIP: Span = { day: 'trip', ...WHOLE_DAY };

function rangeOf({ days }: TripPlanResult, { day, from, to }: Span) {
  if (day === 'any') return null;
  if (day === 'trip') return { from: `${days[0].date}T00:00`, to: `${days[days.length - 1].date}T23:59` };
  const { date } = days.find((d) => d.dayIndex === day)!;
  return { from: `${date}T${from}`, to: `${date}T${to}` };
}

const FIELD = 'block min-h-[44px] border-b border-[var(--text-primary)] bg-transparent text-base text-[var(--text-primary)]';
const NO_TAPS: TapPoint[] = [];
const NO_PLACES: number[] = [];
const STYLE_GROUPS = [
  { name: '拼貼', styles: COLLAGE_STYLES },
  { name: '海報', styles: POSTER_STYLES },
];

export function TripPosterDialog({ plan, title = '做成行程圖', initialStyle = 'ticket', onClose }: TripPosterDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<PosterStyleId>(initialStyle);
  const [ownPhotos, setOwnPhotos] = useState<File[]>([]);
  const [taps, setTaps] = useState<TapPoint[][]>([]);
  const [customWord, setCustomWord] = useState('');
  const [theme, setTheme] = useState(0);
  /** 拼貼時每張照片放第幾站；還在讀拍攝時間時是 null */
  const [places, setPlaces] = useState<number[] | null>(NO_PLACES);
  const [notice, setNotice] = useState('');
  /** 選過的全部照片；ownPhotos 是裡面真的放進圖的 */
  const [pool, setPool] = useState<PoolPhoto[]>([]);
  const [span, setSpan] = useState<Span>(ANY_TIME);
  const manualPlaces = useRef(new Map<File, number>());
  const [pages, setPages] = useState<(PosterPage & { url: string })[]>([]);
  const [isDrawing, setIsDrawing] = useState(true);
  const [error, setError] = useState('');
  useModalA11y(true, dialogRef, onClose);

  const [firstDate, lastDate] = [plan.days[0].date, plan.days[plan.days.length - 1].date].map(monthDay);
  const tripDates = firstDate === lastDate ? firstDate : `${firstDate}～${lastDate}`;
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

  /** 照選的時間範圍，從選過的照片裡挑出要放的 */
  const usePool = (next: PoolPhoto[], nextSpan: Span) => {
    const pick = pickPhotos(next.map((p) => p.time), stopSlots(plan), rangeOf(plan, nextSpan), MAX_SHOTS);
    const chosen = pick.picked.map((i) => next[i]);
    const auto = placeByTime(chosen.map((p) => p.time), stopSlots(plan));
    setPool(next);
    setSpan(nextSpan);
    setOwnPhotos(chosen.map((p) => p.file));
    setPlaces(chosen.map((p, i) => manualPlaces.current.get(p.file) ?? auto[i]));
    const left = [
      ...(pick.outside > 0 ? [`${pick.outside} 張不在這段時間`] : []),
      ...(pick.undated > 0 ? [`${pick.undated} 張沒有拍攝時間`] : []),
    ];
    setNotice(
      [
        ...(chosen.length === 0 ? ['這段時間沒有照片。'] : []),
        ...(left.length > 0 ? [`${left.join('、')}，先沒放。`] : []),
        ...(pick.extra > 0 ? [`照片太多，每一站輪流挑，先放 ${MAX_SHOTS} 張。`] : []),
      ].join(''),
    );
  };

  const handlePhotos = async (chosen: File[]) => {
    if (chosen.length === 0) return;
    setTaps([]);
    setPlaces(null);
    const times = await photoTimes(chosen);
    const added = chosen.map((file, i) => ({ file, time: times[i] }));
    // 拼貼是一直加，其他風格是整組換掉
    if (!collage) {
      const kept = added.slice(0, MAX_SHOTS);
      setPool(kept);
      setNotice('');
      setOwnPhotos(kept.map((p) => p.file));
      setPlaces(placeByTime(kept.map((p) => p.time), stopSlots(plan)));
      return;
    }
    const next = [...pool, ...added];
    // 相簿裡混到別天的照片時，先只用這趟的
    const trip = rangeOf(plan, WHOLE_TRIP)!;
    const isOurs = (p: PoolPhoto) => p.time !== undefined && p.time >= trip.from && p.time <= trip.to;
    const isMixed = next.some(isOurs) && next.some((p) => p.time !== undefined && !isOurs(p));
    usePool(next, span.day === 'any' && isMixed ? WHOLE_TRIP : span);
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
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[96dvh] w-full max-w-5xl flex-col bg-[var(--bg-canvas)] focus:outline-none"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="flex items-center justify-between gap-4 px-5 pt-4 sm:px-8 sm:pt-6">
          <h2 className="font-display text-2xl text-[var(--text-primary)]">{title}</h2>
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
                {collage ? `到相簿選 ${tripDates} 拍的照片，可以一次選很多張；會照拍攝時間放到當時在逛的那一站，也可以自己改。` : '第一張當封面，其他照順序放到每一天。'}照片只留在你的裝置，不會上傳。
                {isPhotoStyle && photosUsed.length > 0 && '點一下照片裡的主角，漏掉的地方再點一下補上。'}
              </p>
              {collage && pool.some((p) => p.time) && (
                <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-2">
                  <label className="min-w-0 text-xs text-[var(--text-secondary)]">
                    用哪段時間的照片
                    <select
                      value={span.day}
                      onChange={(e) => {
                        const { value } = e.target;
                        usePool(pool, { day: value === 'any' || value === 'trip' ? value : Number(value), ...WHOLE_DAY });
                      }}
                      className={FIELD}
                    >
                      <option value="any">不管時間，全部都用</option>
                      <option value="trip">整趟（{tripDates}）</option>
                      {plan.days.map((d) => (
                        <option key={d.dayIndex} value={d.dayIndex}>第 {d.dayIndex} 天（{monthDay(d.date)}）</option>
                      ))}
                    </select>
                  </label>
                  {typeof span.day === 'number' &&
                    (['from', 'to'] as const).map((side) => (
                      <label key={side} className="text-xs text-[var(--text-secondary)]">
                        {side === 'from' ? '從幾點' : '到幾點'}
                        <input
                          type="time"
                          value={span[side]}
                          onChange={(e) => {
                            // 清空時當作整天
                            usePool(pool, { ...span, [side]: e.target.value || WHOLE_DAY[side] });
                          }}
                          className={`tabular-nums ${FIELD}`}
                        />
                      </label>
                    ))}
                </div>
              )}
              {notice && collage && <p role="status" className="tabular-nums mt-2 text-sm text-[var(--text-primary)]">{notice}</p>}
              {collage && ownPhotos.length > 0 && places && (
                <CollagePhotos
                  plan={plan}
                  files={ownPhotos}
                  places={places}
                  times={ownPhotos.map((f) => pool.find((p) => p.file === f)?.time)}
                  onPlace={(i, at) => {
                    manualPlaces.current.set(ownPhotos[i], at);
                    setPlaces(places.map((p, k) => (k === i ? at : p)));
                  }}
                  onRemove={(i) => {
                    setPool(pool.filter((p) => p.file !== ownPhotos[i]));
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
