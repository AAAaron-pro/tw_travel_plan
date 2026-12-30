import type { TripPlanResult } from '../../schema/trip';
import { COLLAGE_FONTS, COLLAGE_STYLES, drawable, drawPage, planPages, type CollageId } from './collage';
import { placeByTime } from './collageLayout';
import { cutPhoto, readPhoto, type CutPhoto, type TapPoint } from './cutout';
import { readShot, takenAt, type Shot } from './photoCheck';
import { drawBreakout, drawSilver, inksOf, POSTER_INK, sceneWithoutSubject, SILVER_FONT, silverLayout, warmPaper, type SilverInks } from './photoPoster';
import { cleanWord, dayWord, poemFor, splitWord, suggestWords } from './posterWords';
import { buildPosterTrip, countStops, dateRange, legText, monthDay, stayText, stopsOf, type PosterDay, type PosterStop, type PosterTrip } from './tripPosterData';

/** IG 直式貼文 4:5 */
export const POSTER_W = 1080;
export const POSTER_H = 1350;
const W = POSTER_W;
const H = POSTER_H;

export const POSTER_STYLES = [
  { id: 'ticket', label: '復古車票' },
  { id: 'red', label: '朱紅海報' },
  { id: 'metro', label: '路線圖' },
  { id: 'magazine', label: '攝影雜誌' },
  { id: 'book', label: '直書小冊' },
  { id: 'breakout', label: '巨字破框' },
  { id: 'silver', label: '銀白網點' },
] as const;
type DrawnStyleId = (typeof POSTER_STYLES)[number]['id'];
export type PosterStyleId = DrawnStyleId | CollageId;
export const isCollage = (style: PosterStyleId): style is CollageId => COLLAGE_STYLES.some((s) => s.id === style);

/** 一定要有照片，而且要把主角剪下來的風格 */
export const needsSubject = (style: PosterStyleId) => style === 'breakout' || style === 'silver';

type Ctx = CanvasRenderingContext2D;
type Point = [number, number];
type Photo = CutPhoto | null;
interface PosterPhotos {
  cover: Photo;
  /** 照天數排；沒有照片的那天是 null */
  days: Photo[];
  credit: string;
  /** 巨字破框、銀白網點的大字 */
  word: string;
}
interface PosterStyle {
  cover(c: Ctx, trip: PosterTrip, photos: PosterPhotos): void;
  day(c: Ctx, trip: PosterTrip, day: PosterDay, photos: PosterPhotos): void;
}

// ============================================================================
// 字體：打開行程圖才下載，沒網路時退回系統字
// ============================================================================

const SERIF = '"Noto Serif TC","Songti TC","PMingLiU",serif';
const SANS = '"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif';
const KAI = '"LXGW WenKai TC","BiauKai","DFKai-SB",serif';
const NUM = '"Barlow Condensed","Arial Narrow",sans-serif';
const MONO = '"DM Mono",Consolas,monospace';
const GROTESK = 'Archivo,Arial,sans-serif';
const TYPED = '"Courier Prime","Courier New",monospace';

const FONT_CSS =
  'https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@500..900&family=Noto+Sans+TC:wght@400..900' +
  '&family=LXGW+WenKai+TC:wght@700&family=Barlow+Condensed:wght@600;700&family=DM+Mono:wght@500' +
  '&family=Anton&family=Archivo:wght@500&family=Playfair+Display:wght@900&family=Courier+Prime' +
  '&family=Chiron+GoRound+TC:wght@700;900&family=Iansui&display=swap';

const STYLE_FONTS: Record<PosterStyleId, [number, string][]> = {
  ticket: [[900, SERIF], [500, SERIF], [500, MONO]],
  red: [[900, SERIF], [400, SANS], [500, SANS], [600, NUM], [700, NUM]],
  metro: [[400, SANS], [500, SANS], [700, SANS], [900, SANS], [600, NUM], [700, NUM]],
  magazine: [[900, SERIF], [400, SANS], [500, SANS], [600, NUM], [700, NUM]],
  book: [[900, SERIF], [700, KAI], [600, NUM]],
  breakout: [[400, 'Anton'], [500, GROTESK], [400, SANS], [500, SANS], [900, SANS], [600, NUM]],
  silver: [[900, SILVER_FONT], [400, TYPED], [400, SANS], [500, SANS], [900, SERIF]],
  ...COLLAGE_FONTS,
};
/** 圖上固定會出現的字，和行程內容一起先載好 */
const FIXED_TEXT =
  '0123456789:/.–→No旅行乘車券日間有效途中站隨時可以下車第天週條線待到接著等請保留本留作紀念月一二三四五六七八九十往還有其他後面幾張照片觀光署開放資料大眾運輸走路出發自由安排…︙、・，　';

const withTimeout = <T,>(work: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([work, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms))]);

let fontCss: Promise<void> | undefined;
function loadFontCss(): Promise<void> {
  fontCss ??= new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = FONT_CSS;
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      fontCss = undefined;
      resolve();
    };
    document.head.append(link);
  });
  return fontCss;
}

async function loadFonts(style: PosterStyleId, trip: PosterTrip): Promise<void> {
  await withTimeout(loadFontCss(), 8000);
  const text = [...new Set(JSON.stringify([trip.names, trip.from, trip.days]) + FIXED_TEXT + 'ABCDEFGHIJKLMNOPQRSTUVWXYZº')].join('');
  await withTimeout(
    Promise.allSettled(STYLE_FONTS[style].map(([weight, family]) => document.fonts.load(`${weight} 40px ${family}`, text))),
    12000,
  );
}

// ============================================================================
// 照片
// ============================================================================

/** 准許網頁把照片畫進圖片的網站；其他景點照片一畫進去，瀏覽器就不讓存檔 */
const REUSABLE_PHOTO_HOSTS = ['k241.noon360.com', 'athena.noon360.com', 'www.matsu-nsa.gov.tw', 'static.wixstatic.com'];

export const isReusablePhoto = (url: string) => REUSABLE_PHOTO_HOSTS.includes(new URL(url).host);

const spotPhotos = new Map<string, Promise<HTMLImageElement | null>>();
/** 景點照片只抓一次，換字重畫時主角也不用重剪 */
function loadSpotPhoto(url: string): Promise<HTMLImageElement | null> {
  const known = spotPhotos.get(url);
  if (known) return known;
  const loading = withTimeout(
    new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    }),
    10000,
  ).then((img) => {
    if (!img) spotPhotos.delete(url);
    return img ?? null;
  });
  spotPhotos.set(url, loading);
  return loading;
}

export interface PosterOptions {
  /** 使用者自己的照片：第一張當封面，其餘依序給每一天 */
  photos?: File[];
  /** 每張照片點過的主角位置；沒點就自動找 */
  taps?: TapPoint[][];
  /** 巨字破框、銀白網點的大字；沒填就依行程建議 */
  word?: string;
  /** 拼貼的配色，第幾組 */
  theme?: number;
  /** 拼貼：每張照片放在整趟的第幾站，-1 是只放封面；沒給就自動分 */
  places?: number[];
}

/** 讀進照片；要剪主角的風格順便剪好。去背工具下載不到時照樣出圖，只是主角不會跳出來 */
async function preparePhoto(source: Blob | HTMLImageElement, style: PosterStyleId, taps?: TapPoint[]): Promise<Photo> {
  try {
    if (needsSubject(style)) return await cutPhoto(source, taps);
  } catch {
    // 往下走，改用整張照片
  }
  return readPhoto(source).then(
    (image) => ({ image }),
    () => null,
  );
}

async function loadPhotos(trip: PosterTrip, style: PosterStyleId, { photos = [], taps = [] }: PosterOptions): Promise<Omit<PosterPhotos, 'word'>> {
  // 一張一張來：去背很吃力，同時做手機會卡住
  const results: Photo[] = [];
  if (photos.length > 0) {
    for (const [i, file] of photos.slice(0, trip.days.length + 1).entries()) results.push(await preparePhoto(file, style, taps[i]));
    const [cover, ...days] = results;
    return { cover, days, credit: '' };
  }
  const images = await Promise.all(
    trip.days.map((d) => {
      const url = stopsOf(d).find((s) => s.photo && isReusablePhoto(s.photo))?.photo;
      return url ? loadSpotPhoto(url) : null;
    }),
  );
  for (const img of images) results.push(img && (await preparePhoto(img, style)));
  const cover = results.find(Boolean) ?? null;
  return { cover, days: results, credit: cover ? '照片：觀光署開放資料' : '' };
}

const allStops = (trip: PosterTrip) => trip.days.flatMap((d) => stopsOf(d).map((stop) => ({ day: d, stop })));

/** 拼貼一次最多幾張；再多手機記憶體會不夠 */
export const MAX_SHOTS = 24;

/** 拼貼時可以選的每一站 */
export const stopChoices = (plan: TripPlanResult) =>
  allStops(buildPosterTrip(plan)).map(({ day, stop }) => ({ day: `第 ${day.n} 天　${monthDay(day.date)}`, name: `${stop.time} ${stop.name}` }));

/** 照拍攝時間把照片放到當時正在逛的那一站；沒有時間的平均分給還沒有照片的站 */
export async function placePhotos(plan: TripPlanResult, files: File[]): Promise<number[]> {
  return placeByTime(await photoTimes(files), stopSlots(plan));
}
export const stopSlots = (plan: TripPlanResult) =>
  allStops(buildPosterTrip(plan)).map(({ day, stop }) => ({ start: `${day.date}T${stop.time}` }));
/** 每張照片的拍攝時間；只讀檔頭，一次選幾百張也不會把記憶體塞滿 */
export async function photoTimes(files: File[]): Promise<(string | undefined)[]> {
  const times: (string | undefined)[] = [];
  for (const file of files) times.push(await file.slice(0, 262144).arrayBuffer().then(takenAt, () => undefined));
  return times;
}

/** 拼貼用的照片：自己的優先，沒有就用可以重複使用的景點照片。壞掉的檔案跳過，不影響其他張 */
async function loadShots(plan: TripPlanResult, trip: PosterTrip, { photos = [], places }: PosterOptions) {
  const stops = allStops(trip).map((s) => s.stop);
  const sources: { source: () => Promise<Shot | null>; stop?: PosterStop }[] = [];
  if (photos.length > 0) {
    const at = places ?? (await placePhotos(plan, photos));
    photos.forEach((file, i) => sources.push({ source: () => readShot(file), stop: stops[at[i]] }));
  } else {
    for (const stop of stops) {
      const url = stop.photo;
      if (url && isReusablePhoto(url)) sources.push({ stop, source: async () => { const img = await loadSpotPhoto(url); return img && readShot(img); } });
    }
  }
  const shots: Shot[] = [];
  const stopOf: (PosterStop | undefined)[] = [];
  // 一張一張來，手機才不會卡住
  for (const { source, stop } of sources) {
    const shot = await source().catch(() => null);
    if (!shot) continue;
    shots.push(shot);
    stopOf.push(stop);
  }
  return { shots, stopOf, credit: photos.length === 0 && shots.length > 0 ? '照片：觀光署開放資料' : '' };
}

/** 拿掉畫不出來的字，圖上才不會出現方塊 */
const cleanTrip = (trip: PosterTrip): PosterTrip => ({
  ...trip,
  names: trip.names.map(drawable),
  days: trip.days.map((d) => ({
    ...d,
    rows: d.rows.map((r) =>
      r.type === 'stop' ? { ...r, name: drawable(r.name) } : { ...r, from: drawable(r.from), to: drawable(r.to), label: drawable(r.label) },
    ),
  })),
});

// ============================================================================
// 畫圖工具
// ============================================================================

interface TextOptions {
  w?: number;
  s?: number;
  f?: string;
  color?: string;
  align?: CanvasTextAlign;
  /** 最寬多少；放不下先縮到 min，還是放不下才截斷 */
  max?: number;
  min?: number;
  spacing?: number;
}

const setFont = (c: Ctx, w: number, s: number, f: string) => {
  c.font = `${w} ${s}px ${f}`;
};

function text(c: Ctx, value: string, x: number, y: number, o: TextOptions = {}) {
  const { w = 400, f = SANS, color = '#171a18', align = 'left', max = Infinity, spacing = 0 } = o;
  let s = o.s ?? 32;
  const min = o.min ?? s;
  let t = value;
  c.fillStyle = color;
  c.textAlign = align;
  c.letterSpacing = `${spacing}px`;
  setFont(c, w, s, f);
  while (s > min && c.measureText(t).width > max) setFont(c, w, (s -= 1), f);
  if (c.measureText(t).width > max) {
    while (t.length > 1 && c.measureText(`${t}…`).width > max) t = t.slice(0, -1);
    t += '…';
  }
  c.fillText(t, x, y);
  c.letterSpacing = '0px';
}

function rect(c: Ctx, x: number, y: number, w: number, h: number, color: string) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}

function roundRect(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  // roundRect 在 Safari 16 以前沒有
  if (c.roundRect) c.roundRect(x, y, w, h, r);
  else c.rect(x, y, w, h);
}

function line(c: Ctx, x1: number, y1: number, x2: number, y2: number, color: string, width = 2, dash: number[] = []) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.setLineDash(dash);
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.stroke();
  c.setLineDash([]);
}

function dot(c: Ctx, x: number, y: number, r: number, fill: string, stroke?: string, width = 4) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
  if (!stroke) return;
  c.strokeStyle = stroke;
  c.lineWidth = width;
  c.stroke();
}

/** 照片填滿整格，多的裁掉 */
function photoFill(c: Ctx, img: HTMLCanvasElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  c.imageSmoothingQuality = 'high';
  c.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

/** 每一站照真實經緯度排進方框 */
export function projectStops(stops: Pick<PosterStop, 'lat' | 'lng'>[], x: number, y: number, w: number, h: number): Point[] {
  if (stops.length === 0) return [];
  const k = Math.cos((stops[0].lat * Math.PI) / 180);
  const xs = stops.map((s) => s.lng * k);
  const ys = stops.map((s) => -s.lat);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(w / (x1 - x0 || 1e-6), h / (y1 - y0 || 1e-6));
  return stops.map((_, i) => [x + w / 2 + (xs[i] - (x0 + x1) / 2) * scale, y + h / 2 + (ys[i] - (y0 + y1) / 2) * scale]);
}

/** 平滑曲線穿過每一站 */
function routeLine(c: Ctx, p: Point[], color: string, width: number) {
  if (p.length < 2) return;
  const t = 0.16;
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineJoin = c.lineCap = 'round';
  c.beginPath();
  c.moveTo(...p[0]);
  for (let i = 0; i < p.length - 1; i++) {
    const before = p[i - 1] ?? p[i];
    const [a, b] = [p[i], p[i + 1]];
    const after = p[i + 2] ?? b;
    c.bezierCurveTo(
      a[0] + (b[0] - before[0]) * t,
      a[1] + (b[1] - before[1]) * t,
      b[0] - (after[0] - a[0]) * t,
      b[1] - (after[1] - a[1]) * t,
      ...b,
    );
  }
  c.stroke();
  c.lineCap = 'butt';
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** 擠在一起的站只留一個點 */
const sparse = (p: Point[], gap: number) =>
  p.reduce<Point[]>((kept, q) => (kept.some((o) => distance(o, q) < gap) ? kept : [...kept, q]), []);

/** 放不下就在整個地名後面收尾，不把名字切一半 */
export function fitNames(names: string[], separator: string, fits: (t: string) => boolean): string {
  for (let k = names.length; k > 0; k--) {
    const t = names.slice(0, k).join(separator) + (k < names.length ? ` 等 ${names.length} 站` : '');
    if (fits(t)) return t;
  }
  return names[0] ?? '自由安排';
}

/** 車票上的站名用「・」接起來，放不下就換行；地名不拆開 */
function wrapNames(c: Ctx, names: string[], max: number, size: number): string[] {
  setFont(c, 900, size, SERIF);
  return names.reduce<string[]>((lines, name) => {
    const last = lines[lines.length - 1];
    if (last && c.measureText(`${last}・${name}`).width <= max) return [...lines.slice(0, -1), `${last}・${name}`];
    return [...lines, name];
  }, []);
}

/** 分成兩行，兩行盡量一樣長 */
export function balance(names: string[], separator: string, length: (t: string) => number): string[][] {
  if (names.length < 2) return [names];
  const longer = (cut: number) =>
    Math.max(length(names.slice(0, cut).join(separator)), length(names.slice(cut).join(separator)));
  let best = 1;
  for (let cut = 2; cut < names.length; cut++) if (longer(cut) < longer(best)) best = cut;
  return [names.slice(0, best), names.slice(best)];
}

function daySummary(c: Ctx, day: PosterDay, x: number, y: number, max: number, o: { w: number; s: number; f: string; color: string }, separator = '、') {
  setFont(c, o.w, o.s, o.f);
  const t = fitNames(stopsOf(day).map((s) => s.name), separator, (v) => c.measureText(v).width <= max);
  text(c, t, x, y, { ...o, max, min: o.s - 6 });
}

/** 縣市名排成幾行，挑字最大的排法；縣市名不拆行 */
export function layoutTitle(names: string[], maxW: number, maxH: number, maxSize: number) {
  let best = { size: 0, lines: [] as string[] };
  for (let perLine = 1; perLine <= names.length; perLine++) {
    const lines: string[] = [];
    for (let i = 0; i < names.length; i += perLine) lines.push(names.slice(i, i + perLine).join('・'));
    const widest = Math.max(...lines.map((l) => [...l].length));
    const size = Math.floor(Math.min(maxSize, maxW / widest, maxH / (lines.length * 1.06)));
    if (size > best.size) best = { size, lines };
  }
  return best;
}

/** 大標：y 是整塊文字的下緣 */
function title(c: Ctx, t: PosterTrip, x: number, bottom: number, maxW: number, maxH: number, o: { max: number; f?: string; color: string; align?: CanvasTextAlign }) {
  const { size, lines } = layoutTitle(t.names, maxW, maxH, o.max);
  lines.forEach((l, i) =>
    text(c, l, x, bottom - size * 0.12 - (lines.length - 1 - i) * size * 1.06, { w: 900, s: size, f: o.f ?? SERIF, color: o.color, align: o.align }),
  );
  return size * 1.06 * lines.length;
}

/** 封面列得下幾天；更多天就說明看後面 */
const COVER_DAYS = 8;
const coverDays = (t: PosterTrip) => t.days.slice(0, t.days.length > COVER_DAYS ? COVER_DAYS - 1 : COVER_DAYS);
const moreDays = (t: PosterTrip) =>
  t.days.length > COVER_DAYS ? `還有 ${t.days.length - COVER_DAYS + 1} 天，看後面幾張` : '';

interface TimetableOptions {
  x: number;
  y: number;
  w: number;
  h: number;
  nameSize: number;
  timeSize: number;
  timeColor: string;
  nameFont?: string;
  timeFont?: string;
  ink?: string;
}
function timetable(c: Ctx, day: PosterDay, o: TimetableOptions) {
  const rh = Math.min(200, o.h / day.rows.length);
  // 站數多、列高不夠時整列一起縮
  const k = Math.min(1, rh / 104);
  const { nameFont = SERIF, timeFont = NUM, ink = '#171a18' } = o;
  const sub = '#565b57';
  const tx = o.x + 168;
  const max = o.w - 168;
  day.rows.forEach((r, i) => {
    const top = o.y + i * rh;
    if (i) line(c, o.x, top, o.x + o.w, top, '#dededa');
    const base = top + rh / 2 - (rh < 150 ? 8 * k : 0);
    const gap = (rh < 150 ? 38 : 50) * k;
    if (r.type === 'leg') {
      text(c, r.time, o.x, base + 6 * k, { w: 600, f: timeFont, s: o.timeSize * 0.72 * k, color: sub });
      text(c, `${r.from} → ${r.to}`, tx, base + k, { w: 500, s: 32 * k, color: ink, max, min: 24 * k });
      text(c, legText(r), tx, base + gap - 4 * k, { s: 25 * k, color: sub, max });
    } else {
      text(c, r.time, o.x, base + 8 * k, { w: 600, f: timeFont, s: o.timeSize * k, color: o.timeColor });
      text(c, r.name, tx, base + 4 * k, { w: 900, f: nameFont, s: o.nameSize * k, color: ink, max, min: 30 * k });
      text(c, stayText(r), tx, base + gap, { s: 25 * k, color: sub, max });
    }
  });
}

// ============================================================================
// 1 朱紅海報
// ============================================================================

const RED = '#c8321a';

const red: PosterStyle = {
  cover(c, t) {
    rect(c, 0, 0, W, H, RED);
    text(c, dateRange(t), 72, 132, { w: 600, s: 72, f: NUM, color: '#fff' });
    text(c, `${t.days.length} 天`, W - 72, 128, { w: 900, s: 56, f: SERIF, color: '#fff', align: 'right' });

    const days = coverDays(t);
    const more = moreDays(t);
    const rowH = 62;
    const listTop = H - 52 - (days.length + (more ? 1 : 0)) * rowH;
    days.forEach((d, i) => {
      const y = listTop + i * rowH;
      line(c, 72, y, W - 72, y, 'rgba(255,255,255,.45)', 1.5);
      text(c, monthDay(d.date), 72, y + 43, { w: 600, s: 40, f: NUM, color: '#fff' });
      daySummary(c, d, 190, y + 41, W - 72 - 190, { w: 500, s: 29, f: SANS, color: '#fff' });
    });
    if (more) text(c, more, 190, listTop + days.length * rowH + 41, { w: 500, s: 29, color: '#fff' });

    const titleH = title(c, t, W / 2, listTop - 16, W - 120, Math.min(500, listTop - 420), { max: 470, color: '#fff', align: 'center' });
    drawTripMap(c, t, 150, 215, 780, listTop - 16 - titleH - 215 - 55);
  },
  day(c, _t, d) {
    rect(c, 0, 0, W, H, '#fff');
    rect(c, 0, 0, 300, H, RED);
    const [m, x] = monthDay(d.date).split('/');
    const number = { w: 700, f: NUM, color: '#fff', max: 184, min: 120 };
    text(c, m, 58, 250, { ...number, s: 250 });
    line(c, 60, 290, 240, 290, '#fff', 5);
    text(c, x, 58, 505, { ...number, s: 250 });
    text(c, `週${d.weekday}`, 60, 600, { w: 900, s: 60, f: SERIF, color: '#fff' });
    const p = projectStops(stopsOf(d), 75, 720, 150, 400);
    routeLine(c, p, '#fff', 5);
    p.forEach((q) => dot(c, ...q, 10, RED, '#fff', 5));
    text(c, `第 ${d.n} 天`, 60, 1234, { w: 500, s: 28, color: '#fff' });
    text(c, d.place, 60, 1278, { w: 500, s: 28, color: '#fff' });
    timetable(c, d, { x: 360, y: 60, w: W - 72 - 360, h: H - 120, nameSize: 50, timeSize: 58, timeColor: RED });
  },
};

/** 海報封面的路線：每天第一站標上第幾天 */
function drawTripMap(c: Ctx, t: PosterTrip, x: number, y: number, w: number, h: number) {
  if (h < 90) return;
  const p = projectStops(t.days.flatMap(stopsOf), x, y, w, h);
  routeLine(c, p, '#fff', 7);
  sparse(p, 24).forEach((q) => dot(c, ...q, 10, '#fff'));
  // 地圖太矮時號碼會疊成一團，只畫路線
  if (h < 240) return;
  const placed: Point[] = [];
  const labels: { n: number; at: Point }[] = [];
  let i = 0;
  for (const d of t.days) {
    const count = stopsOf(d).length;
    if (count === 0) continue;
    const at = p[i];
    i += count;
    // 和前一天的號碼疊在一起就往旁邊拉開，都放不下就不標
    const spot = [0, -84, 84].map((dx): Point => [at[0] + dx, at[1]]).find((q) => q[0] > 60 && q[0] < W - 60 && placed.every((o) => distance(o, q) >= 72));
    if (!spot) continue;
    placed.push(spot);
    labels.push({ n: d.n, at: spot });
    line(c, ...at, ...spot, '#fff', 7);
  }
  for (const { n, at } of labels) {
    dot(c, ...at, 28, RED, '#fff', 7);
    text(c, String(n), at[0], at[1] + 14, { w: 700, s: 40, f: NUM, color: '#fff', align: 'center' });
  }
}

// ============================================================================
// 2 復古車票
// ============================================================================

const TABLE = '#20443a';
const PINK = '#f0b9a6';
const BLUE = '#b9d3d6';
const TICKET_INK = '#22211f';
const STAMP = '#a3281a';

function ticketPaper(c: Ctx, x: number, y: number, w: number, h: number, color: string) {
  c.save();
  c.shadowColor = 'rgba(0,0,0,.28)';
  c.shadowBlur = 26;
  c.shadowOffsetY = 10;
  roundRect(c, x, y, w, h, 8);
  c.fillStyle = color;
  c.fill();
  c.restore();
  c.save();
  roundRect(c, x, y, w, h, 8);
  c.clip();
  // 車票的防偽底紋
  c.strokeStyle = 'rgba(255,255,255,.42)';
  c.lineWidth = 1.4;
  for (let k = -4; k < h / 16 + 6; k++) {
    c.beginPath();
    for (let q = 0; q <= w + 8; q += 8) c.lineTo(x + q, y + k * 16 + Math.sin(q / 46 + k * 0.55) * 13);
    c.stroke();
  }
  c.restore();
}

const ticket: PosterStyle = {
  cover(c, t) {
    rect(c, 0, 0, W, H, TABLE);
    const x = 62;
    const w = W - 124;
    const days = coverDays(t);
    const more = moreDays(t);
    // 天數多就把主票縮矮，留位置給票根
    const mainH = [860, 740, 650][days.length - 1] ?? 520;
    const top = 62;
    ticketPaper(c, x, top, w, mainH, PINK);
    dot(c, x + w / 2, top, 34, TABLE);
    const serif = { w: 900, f: SERIF, color: TICKET_INK };
    text(c, '旅行乘車券', x + 56, top + 104, { ...serif, s: 40, spacing: 10 });
    text(c, `No ${t.days[0].date.replaceAll('-', '')}`, x + w - 56, top + 104, { w: 500, s: 34, f: MONO, color: STAMP, align: 'right' });
    line(c, x + 56, top + 132, x + w - 56, top + 132, TICKET_INK);
    const lower = top + mainH - 210;
    line(c, x + 56, lower, x + w - 56, lower, TICKET_INK);
    const mid = (top + 132 + lower) / 2;
    const boxH = lower - top - 132 - 40;
    if (t.from) {
      const { size, lines } = layoutTitle(t.names, 330, boxH, 150);
      const fromSize = Math.min(150, Math.floor(300 / [...t.from].length));
      text(c, t.from, x + 56, mid + fromSize * 0.36, { ...serif, s: fromSize });
      line(c, x + 392, mid, x + w - 440, mid, TICKET_INK, 5);
      c.fillStyle = TICKET_INK;
      c.beginPath();
      c.moveTo(x + w - 444, mid - 22);
      c.lineTo(x + w - 408, mid);
      c.lineTo(x + w - 444, mid + 22);
      c.fill();
      lines.forEach((l, i) =>
        text(c, l, x + w - 56, mid + size * 0.36 + (i - (lines.length - 1) / 2) * size * 1.06, { ...serif, s: size, align: 'right' }),
      );
    } else {
      const { size, lines } = layoutTitle(t.names, w - 160, boxH, 230);
      lines.forEach((l, i) =>
        text(c, l, x + w / 2, mid + size * 0.36 + (i - (lines.length - 1) / 2) * size * 1.06, { ...serif, s: size, align: 'center' }),
      );
    }
    text(c, t.days[0].date.replaceAll('-', '.'), x + 56, lower + 82, { w: 500, s: 46, f: MONO, color: TICKET_INK });
    text(c, `${t.days.length} 日間有效`, x + 56, lower + 142, { ...serif, s: 36 });
    text(c, `途中 ${countStops(t)} 站，隨時可以下車`, x + w - 56, lower + 142, { ...serif, w: 500, s: 30, align: 'right' });

    const stubTop = top + mainH + 30;
    const gap = days.length > 5 ? 10 : 16;
    const h = Math.min(300, (H - 56 - (more ? 44 : 0) - stubTop) / days.length - gap);
    days.forEach((d, i) => {
      const y = stubTop + i * (h + gap);
      const mid = y + h / 2;
      ticketPaper(c, x, y, w, h, i % 2 ? PINK : BLUE);
      line(c, x + 206, y + 14, x + 206, y + h - 12, TICKET_INK, 2.5, [3, 9]);
      dot(c, x + 206, y, 12, TABLE);
      dot(c, x + 206, y + h, 12, TABLE);
      const names = stopsOf(d).length > 0 ? stopsOf(d).map((s) => s.name) : ['自由安排'];
      if (h >= 110) {
        text(c, monthDay(d.date), x + 103, mid + 6, { w: 500, s: 50, f: MONO, color: TICKET_INK, align: 'center' });
        text(c, `週${d.weekday}`, x + 103, mid + 48, { ...serif, s: 28, align: 'center' });
        // 從大字開始試，挑第一個排得下的字級
        const max = w - 270;
        let s = h >= 200 ? 38 : 31;
        let lines = wrapNames(c, names, max, s);
        const fits = () => lines.length * s * 1.65 <= h - 10 && lines.every((l) => c.measureText(l).width <= max);
        while (s > 22 && !fits()) lines = wrapNames(c, names, max, (s -= 1));
        lines = lines.slice(0, Math.floor((h - 10) / (s * 1.65)));
        lines.forEach((l, k) =>
          text(c, l, x + 240, mid + s * 0.36 + (k - (lines.length - 1) / 2) * s * 1.65, { ...serif, s, max: w - 270 }),
        );
      } else {
        text(c, monthDay(d.date), x + 103, mid + 15, { w: 500, s: 42, f: MONO, color: TICKET_INK, align: 'center' });
        daySummary(c, d, x + 240, mid + 10, w - 270, { w: 900, s: 28, f: SERIF, color: TICKET_INK }, '・');
      }
    });
    if (more) text(c, more, W / 2, H - 44, { w: 500, s: 28, f: SERIF, color: '#fff', align: 'center' });
  },
  day(c, _t, d) {
    rect(c, 0, 0, W, H, TABLE);
    const [x, y, w, h] = [62, 62, W - 124, H - 124];
    ticketPaper(c, x, y, w, h, d.n % 2 ? BLUE : PINK);
    for (let q = y + 30; q < y + h; q += 40) {
      dot(c, x, q, 11, TABLE);
      dot(c, x + w, q, 11, TABLE);
    }
    const serif = { w: 900, f: SERIF, color: TICKET_INK };
    const right = x + w - 66;
    text(c, `第 ${d.n} 天`, x + 66, 206, { ...serif, s: 92 });
    text(c, d.date.replaceAll('-', '.'), right, 158, { w: 500, s: 42, f: MONO, color: STAMP, align: 'right' });
    text(c, `週${d.weekday}　${d.place}`, right, 206, { ...serif, s: 32, align: 'right' });
    line(c, x + 66, 240, right, 240, TICKET_INK, 4);
    line(c, x + 66, 250, right, 250, TICKET_INK, 1.5);
    const rh = Math.min(168, (h - 290) / d.rows.length);
    const k = Math.min(1, rh / 112);
    const tx = x + 270;
    const max = right - tx;
    d.rows.forEach((r, i) => {
      const top = 258 + i * rh;
      const base = top + rh / 2;
      if (i) line(c, x + 66, top, right, top, 'rgba(34,33,31,.75)', 2.5, [3, 9]);
      text(c, r.time, x + 66, base + 16 * k, { w: 500, s: 50 * k, f: MONO, color: TICKET_INK });
      const isLeg = r.type === 'leg';
      text(c, isLeg ? `${r.from} → ${r.to}` : r.name, tx, base, { ...serif, s: (isLeg ? 36 : 46) * k, max, min: 26 * k });
      text(c, isLeg ? legText(r) : stayText(r), tx, base + 42 * k, { ...serif, w: 500, s: 26 * k, max });
    });
    text(c, '下車後請保留本券，留作紀念', x + w / 2, y + h - 32, { ...serif, w: 500, s: 25, align: 'center', spacing: 4 });
  },
};

// ============================================================================
// 3 路線圖
// ============================================================================

const LINE_COLORS = ['#d9251d', '#0a63b0', '#00845a', '#b45f00', '#7a3f98', '#007c85', '#8a5a2b'];
const NIGHT = '#14181f';
const GREY = '#4b5058';
const lineColor = (n: number) => LINE_COLORS[(n - 1) % LINE_COLORS.length];

/** 站名在站點下方換行，最多兩行 */
function stationName(c: Ctx, name: string, x: number, y: number, width: number, size: number) {
  const chars = [...name];
  // 一行放得下就不換；要換就兩行差不多長
  const perLine = chars.length * size <= width ? chars.length : Math.ceil(chars.length / 2);
  const lines = [chars.slice(0, perLine).join(''), chars.slice(perLine).join('')].filter(Boolean);
  lines.forEach((l, i) => text(c, l, x, y + i * size * 1.2, { w: 700, s: size, color: NIGHT, align: 'center', max: width, min: 18 }));
}

const metro: PosterStyle = {
  cover(c, t) {
    rect(c, 0, 0, W, H, '#fff');
    rect(c, 0, 0, W, 250, NIGHT);
    const { size, lines } = layoutTitle(t.names, 540, 200, 150);
    lines.forEach((l, i) =>
      text(c, l, 72, 125 + size * 0.37 + (i - (lines.length - 1) / 2) * size * 1.12, { w: 900, s: size, color: '#fff' }),
    );
    text(c, dateRange(t), W - 72, 130, { w: 600, s: 76, f: NUM, color: '#fff', align: 'right' });
    text(c, `${t.days.length} 條線，${countStops(t)} 站`, W - 72, 186, { w: 500, s: 30, color: '#fff', align: 'right' });

    const days = coverDays(t);
    const more = moreDays(t);
    const room = H - 250 - (more ? 90 : 50);
    const rh = Math.min(480, room / days.length);
    const listTop = 250 + (room - rh * days.length) / 2;
    // 列高夠才把站名斜放，天數多就改放站點下面
    const slanted = rh >= 300;
    const roomy = rh >= 190;
    days.forEach((d, i) => {
      const y = slanted ? listTop + rh * (i + 1) - 96 : listTop + rh * i + (roomy ? 96 : 62);
      const color = lineColor(d.n);
      const stops = stopsOf(d);
      const [x0, x1] = [slanted ? 214 : 250, W - (slanted ? 190 : 116)];
      const step = (x1 - x0) / Math.max(1, stops.length - 1);
      const end = stops.length > 1 ? x1 : stops.length === 1 ? x0 : 72;
      line(c, 72, y, end, y, color, 20);
      const badge = slanted ? 88 : 72;
      roundRect(c, 106 - badge / 2, y - badge / 2, badge, badge, 18);
      c.fillStyle = color;
      c.fill();
      text(c, String(d.n), 106, y + badge * 0.26, { w: 700, s: badge * 0.75, f: NUM, color: '#fff', align: 'center' });
      text(c, monthDay(d.date), 106, y + badge / 2 + 34, { w: 700, s: slanted ? 38 : 34, f: NUM, color: NIGHT, align: 'center' });
      if (slanted) text(c, `週${d.weekday}`, 106, y + 112, { w: 700, s: 24, color: NIGHT, align: 'center' });
      if (stops.length === 0) text(c, '自由安排', 180, y + 12, { w: 700, s: 31, color: NIGHT });
      const crowded = !slanted && stops.length > 1 && step < 96;
      if (crowded) daySummary(c, d, x0 - 13, y + 56, W - 60 - x0, { w: 700, s: 26, f: SANS, color: NIGHT });
      stops.forEach((s, k) => {
        const x = x0 + k * step;
        dot(c, x, y, slanted ? 17 : 13, '#fff', NIGHT, slanted ? 7 : 6);
        if (!slanted) {
          if (crowded) return;
          stationName(c, s.name, x, y + (roomy ? 54 : 46), Math.min(176, step - 10), roomy ? 26 : 23);
          if (roomy) text(c, s.time, x, y - 28, { w: 600, s: 30, f: NUM, color: GREY, align: 'center' });
          return;
        }
        c.save();
        c.translate(x - 2, y - 34);
        c.rotate(-Math.PI / 4);
        text(c, s.name, 0, 0, { w: 700, s: 31, color: NIGHT, max: Math.min(330, (rh - 140) * 1.32), min: 20 });
        c.restore();
        text(c, s.time, x, y + 52, { w: 600, s: 30, f: NUM, color: GREY, align: 'center' });
      });
    });
    if (more) text(c, more, W - 72, H - 44, { w: 500, s: 28, color: GREY, align: 'right' });
  },
  day(c, _t, d) {
    const color = lineColor(d.n);
    rect(c, 0, 0, W, H, '#fff');
    rect(c, 0, 0, W, 236, color);
    roundRect(c, 72, 58, 120, 120, 24);
    c.fillStyle = '#fff';
    c.fill();
    text(c, String(d.n), 132, 150, { w: 700, s: 96, f: NUM, color, align: 'center' });
    text(c, `${monthDay(d.date)} 週${d.weekday}`, 226, 146, { w: 900, s: 76, color: '#fff' });
    text(c, d.place, W - 72, 146, { w: 900, s: 60, color: '#fff', align: 'right', max: 330, min: 24 });
    const n = d.rows.length;
    const rh = Math.min(178, (H - 276) / n);
    const k = Math.min(1, rh / 108);
    const x = 262;
    const y0 = 236 + (H - 236 - rh * n) / 2 + rh / 2;
    const tx = x + 62;
    const max = W - 72 - tx;
    if (n > 1) line(c, x, y0, x, y0 + rh * (n - 1), color, 24);
    d.rows.forEach((r, i) => {
      const y = y0 + i * rh;
      text(c, r.time, x - 52, y + 20 * k, { w: 700, s: 58 * k, f: NUM, color: NIGHT, align: 'right' });
      if (r.type === 'leg') {
        c.save();
        c.translate(x, y);
        c.rotate(Math.PI / 4);
        rect(c, -19, -19, 38, 38, NIGHT);
        rect(c, -10, -10, 20, 20, '#fff');
        c.restore();
        text(c, `${r.from} → ${r.to}`, tx, y + 2 * k, { w: 700, s: 36 * k, max, min: 24 * k, color: NIGHT });
        text(c, legText(r), tx, y + 42 * k, { s: 26 * k, color: GREY, max });
      } else {
        dot(c, x, y, 21, '#fff', NIGHT, 9);
        text(c, r.name, tx, y + 6 * k, { w: 900, s: 48 * k, max, min: 28 * k, color: NIGHT });
        text(c, stayText(r), tx, y + 47 * k, { s: 26 * k, color: GREY, max });
      }
    });
  },
};

// ============================================================================
// 4 攝影雜誌
// ============================================================================

const INK = '#171a18';

const magazine: PosterStyle = {
  cover(c, t, photos) {
    rect(c, 0, 0, W, H, '#fff');
    const days = coverDays(t);
    const more = moreDays(t);
    const rowH = 52;
    const listTop = H - 66 - (days.length + (more ? 1 : 0)) * rowH;
    const { size, lines } = layoutTitle(t.names, W - 90, listTop - 480, 470);
    const bottom = listTop - 14;
    // 照片下緣切過最後一行字：上半白、下半黑
    const edge = Math.round(bottom - size * 0.47);
    if (photos.cover) {
      photoFill(c, photos.cover.image, 0, 0, W, edge);
      // 天空、雪景太亮時白字會看不見
      const shade = c.createLinearGradient(0, edge - size * 1.06 * lines.length, 0, edge);
      shade.addColorStop(0, 'rgba(0,0,0,0)');
      shade.addColorStop(1, 'rgba(0,0,0,.42)');
      c.fillStyle = shade;
      c.fillRect(0, 0, W, edge);
    } else {
      rect(c, 0, 0, W, edge, INK);
      text(c, dateRange(t), 60, 190, { w: 700, s: 150, f: NUM, color: '#fff' });
      text(c, `${t.days.length} 天，${countStops(t)} 站`, 66, 262, { w: 900, s: 44, f: SERIF, color: '#fff' });
    }
    for (const [top, height, color] of [[0, edge, '#fff'], [edge, H - edge, INK]] as const) {
      c.save();
      c.beginPath();
      c.rect(0, top, W, height);
      c.clip();
      lines.forEach((l, i) =>
        text(c, l, 48, bottom - size * 0.12 - (lines.length - 1 - i) * size * 1.06, { w: 900, s: size, f: SERIF, color }),
      );
      c.restore();
    }
    days.forEach((d, i) => {
      const y = listTop + 40 + i * rowH;
      text(c, monthDay(d.date), 72, y, { w: 600, s: 36, f: NUM, color: RED });
      daySummary(c, d, 170, y - 2, W - 72 - 170, { w: 500, s: 27, f: SANS, color: INK });
    });
    if (more) text(c, more, 170, listTop + 38 + days.length * rowH, { w: 500, s: 27, color: '#565b57' });
    if (photos.credit) text(c, photos.credit, W - 72, H - 24, { s: 20, color: '#565b57', align: 'right' });
  },
  day(c, t, d, photos) {
    rect(c, 0, 0, W, H, '#fff');
    const photo = photos.days[t.days.findIndex((x) => x.n === d.n)];
    // 站數多就讓照片矮一點
    const ph = photo ? Math.max(240, Math.min(560, H - 270 - d.rows.length * 108)) : 0;
    if (photo) photoFill(c, photo.image, 0, 0, W, ph);
    const y = photo ? ph + 150 : 210;
    text(c, monthDay(d.date), 66, y, { w: 700, s: 150, f: NUM, color: INK });
    const right = { w: 900, s: 44, f: SERIF, color: INK, align: 'right' as const };
    text(c, `${d.place}　週${d.weekday}`, W - 72, y - 58, right);
    text(c, `第 ${d.n} 天`, W - 72, y, right);
    line(c, 72, y + 34, W - 72, y + 34, INK, 5);
    timetable(c, d, { x: 72, y: y + 38, w: W - 144, h: H - y - 38 - 44, nameSize: 46, timeSize: 54, timeColor: INK });
    if (photo && photos.credit) text(c, photos.credit, W - 72, H - 18, { s: 20, color: '#565b57', align: 'right' });
  },
};

// ============================================================================
// 5 直書小冊
// ============================================================================

const NAVY = '#1c3557';
const PAPER = '#e8edf0';
const FADED = '#4d6078';
const SEAL = '#b3341f';

/** 直排的一格：連續的數字和英文算一格，中英之間的空白拿掉 */
export const verticalUnits = (value: string) =>
  value
    .replace(/([\x21-\x7e]) (?=[^\x20-\x7e])|([^\x20-\x7e]) (?=[\x21-\x7e])/g, '$1$2')
    .match(/[\x21-\x7e]+(?: [\x21-\x7e]+)*|[^\x21-\x7e]/g) ?? [];

/** 三個字以上的英數橫躺著排，其他一格一個字 */
const liesDown = (unit: string) => /^[\x20-\x7e]{3,}$/.test(unit);
const unitHeight = (unit: string) => (liesDown(unit) ? unit.length * 0.52 : 1);
const verticalLength = (value: string) => verticalUnits(value).reduce((n, u) => n + unitHeight(u), 0);

function vertical(c: Ctx, value: string, x: number, y: number, o: { s: number; f?: string; w?: number; color?: string; max?: number; min?: number }) {
  const { f = SERIF, w = 900, color = NAVY, max = Infinity } = o;
  let s = o.s;
  let units: string[] = verticalUnits(value);
  while (s > (o.min ?? o.s) && verticalLength(value) * s * 1.08 > max) s -= 1;
  if (verticalLength(value) * s * 1.08 > max) {
    while (units.length > 1 && (units.reduce((n, u) => n + unitHeight(u), 0) + 1) * s * 1.08 > max) units.pop();
    units.push('︙');
  }
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  let top = y;
  for (const unit of units) {
    const height = unitHeight(unit) * s * 1.08;
    c.save();
    c.translate(x, top + height / 2);
    // 括號和連接號直排時也要轉方向
    if (liesDown(unit) || /^[（）()「」『』〈〉《》\-–—～~→／/]$/.test(unit)) c.rotate(Math.PI / 2);
    setFont(c, w, s, f);
    c.fillText(unit, 0, 0);
    c.restore();
    top += height;
  }
  c.textBaseline = 'alphabetic';
}

function fibrePaper(c: Ctx) {
  rect(c, 0, 0, W, H, PAPER);
  for (let i = 0; i < 260; i++) {
    const x = (i * 7919) % W;
    const y = (i * 6101 + i * i * 3) % H;
    const a = (((i * 37) % 360) * Math.PI) / 180;
    const l = 14 + ((i * 13) % 34);
    c.strokeStyle = i % 3 ? 'rgba(255,255,255,.6)' : 'rgba(28,53,87,.05)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(x + Math.cos(a) * l * 0.6 + 6, y + Math.sin(a) * l * 0.6, x + Math.cos(a) * l, y + Math.sin(a) * l);
    c.stroke();
  }
}

function seal(c: Ctx, x: number, y: number, lines: string[]) {
  roundRect(c, x, y, 96, 96, 10);
  c.fillStyle = SEAL;
  c.fill();
  lines.forEach((l, i) => text(c, l, x + 48, y + 42 + i * 40, { w: 900, s: 38, f: SERIF, color: '#fff', align: 'center', max: 84, min: 20 }));
}

const DIGITS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
/** 1–99 的中文數字 */
export const chineseNumber = (n: number) => {
  const [tens, ones] = [Math.floor(n / 10), n % 10];
  return `${tens > 1 ? DIGITS[tens] : ''}${tens ? '十' : ''}${DIGITS[ones]}`;
};
const chineseDate = (date: string) => `${monthDay(date).replace('/', '月')}日`;

const book: PosterStyle = {
  cover(c, t) {
    fibrePaper(c);
    const days = coverDays(t);
    // 縣市由右到左，挑字最大的排法；天數多就縮小，留位置給每天的行程
    const room = days.length > 3 ? 330 : 440;
    let best = { size: 0, columns: [] as string[] };
    for (let perColumn = 1; perColumn <= t.names.length; perColumn++) {
      const columns: string[] = [];
      for (let i = 0; i < t.names.length; i += perColumn) columns.push(t.names.slice(i, i + perColumn).join('　'));
      const size = Math.floor(Math.min(430, room / columns.length, (H - 300) / (Math.max(...columns.map(verticalLength)) * 1.08)));
      if (size > best.size) best = { size, columns };
    }
    const size = best.size;
    best.columns.forEach((names, i) => vertical(c, names, W - 72 - size * (i + 0.5), 86, { s: size }));

    const left = W - 72 - size * best.columns.length - 36;
    const cw = Math.min(170, (left - 50) / days.length);
    // 一天放得下兩行就分兩行，字比較大
    const columns = cw >= 100 ? 2 : 1;
    const listH = 700;
    const joined = days.map((d) => {
      const names = stopsOf(d).map((s) => s.name);
      return columns === 1 ? [names] : balance(names, '　', verticalLength);
    });
    const longestColumn = Math.max(1, ...joined.flat().map((g) => verticalLength(g.join('　'))));
    const s = Math.max(24, Math.min(33, cw * (columns === 2 ? 0.3 : 0.42), listH / (longestColumn * 1.08)));
    days.forEach((d, i) => {
      const x = left - cw * (i + (columns === 2 ? 0.27 : 0.5));
      vertical(c, chineseDate(d.date), x, 96, { s: Math.min(34, cw * 0.44), f: KAI, w: 700, color: SEAL });
      joined[i].forEach((g, k) => {
        const value = fitNames(g, '　', (v) => verticalLength(v) * s * 1.08 <= listH);
        vertical(c, value, x - k * cw * 0.42, 276, { s, f: KAI, w: 700, max: listH });
      });
    });
    const more = moreDays(t);
    if (more) text(c, more, 72, H - 72, { w: 700, s: 30, f: KAI, color: FADED });

    const p = projectStops(t.days.flatMap(stopsOf), 90, 1030, 640, more ? 180 : 240);
    routeLine(c, p, NAVY, 5);
    sparse(p, 24).forEach((q) => dot(c, ...q, 9, PAPER, NAVY, 4));
    seal(c, W - 168, H - 168, [String(t.days.length), '日']);
  },
  day(c, _t, d) {
    fibrePaper(c);
    const heading = `第${chineseNumber(d.n)}天`;
    const s = heading.length > 3 ? 100 : 128;
    vertical(c, heading, W - 150, 92, { s });
    vertical(c, `${chineseDate(d.date)}　週${d.weekday}`, W - 150, 560, { s: 38, f: KAI, w: 700 });
    const half = Math.ceil(d.place.length / 2);
    seal(c, W - 198, H - 168, [d.place.slice(0, half), d.place.slice(half)]);
    const x1 = W - 268;
    const cw = Math.min(140, (x1 - 40) / d.rows.length);
    const k = Math.min(1, cw / 108);
    d.rows.forEach((r, i) => {
      const x = x1 - cw * (i + 0.5);
      line(c, x + cw / 2, 92, x + cw / 2, H - 72, 'rgba(28,53,87,.3)', 1.5);
      const isLeg = r.type === 'leg';
      const small = { s: 28 * k, f: KAI, w: 700, color: FADED, max: 390 };
      text(c, r.time, x, 136, { w: 600, s: 46 * k, f: NUM, color: isLeg ? FADED : SEAL, align: 'center' });
      if (isLeg) vertical(c, `${r.from}往${r.to}`, x, 180, { s: 42 * k, max: 660, min: 26 * k, color: FADED });
      else vertical(c, r.name, x, 180, { s: 56 * k, max: 660, min: 30 * k });
      const note = isLeg ? legText(r) : r.next;
      if (note) vertical(c, note, x, 880, small);
    });
  },
};

// ============================================================================
// 6 巨字破框
// ============================================================================

const tripFacts = (t: PosterTrip) => [t.names.join('・'), dateRange(t), `${t.days.length} 天`, `${countStops(t)} 站`];

/** 右上角的圓和三角 */
function mark(c: Ctx, right: number, y: number) {
  dot(c, right - 30, y, 10, POSTER_INK);
  c.fillStyle = POSTER_INK;
  c.beginPath();
  c.moveTo(right - 16, y + 10);
  c.lineTo(right, y + 10);
  c.lineTo(right, y - 10);
  c.fill();
}
/** 期號：封面是 01，每天往下加 */
const issue = (n: number) => `Nº ${String(n).padStart(2, '0')}`;

const breakout: PosterStyle = {
  cover(c, t, photos) {
    warmPaper(c);
    if (photos.cover) drawBreakout(c, photos.cover, splitWord(photos.word), { x: 48, y: 96, w: W - 96, h: 1126 });
    text(c, issue(1), 48, 64, { w: 500, s: 22, f: GROTESK, color: POSTER_INK, spacing: 3 });
    mark(c, W - 48, 56);
    // 四段字左右撐滿，間隔一樣寬
    const facts = tripFacts(t);
    const o = { w: 500, s: 25, color: POSTER_INK, spacing: 5 };
    setFont(c, o.w, o.s, SANS);
    c.letterSpacing = `${o.spacing}px`;
    const widths = facts.map((f) => c.measureText(f).width - o.spacing);
    const free = (W - 96 - widths.reduce((a, b) => a + b, 0)) / (facts.length - 1);
    let x = 48;
    facts.forEach((f, i) => {
      text(c, f, x, 1292, o);
      x += widths[i] + free;
    });
    if (photos.credit) text(c, photos.credit, W - 48, 1328, { s: 18, color: '#565b57', align: 'right' });
  },
  day(c, t, d, photos) {
    warmPaper(c);
    const index = t.days.findIndex((x) => x.n === d.n);
    const own = photos.days[index];
    const photo = own ?? (photos.cover && { image: sceneWithoutSubject(photos.cover) });
    // 站數多就讓大字矮一點，字表才看得清楚
    const wordH = Math.max(300, Math.min(600, H - 190 - d.rows.length * 118));
    if (photo) drawBreakout(c, photo, [dayWord(d.n)], { x: 48, y: 92, w: W - 96, h: wordH });
    text(c, `${monthDay(d.date)}　週${d.weekday}　${d.place}`, 48, 66, { w: 500, s: 28, color: POSTER_INK, spacing: 2 });
    mark(c, W - 48, 56);
    const y = 92 + wordH + 24;
    timetable(c, d, { x: 48, y, w: W - 96, h: H - y - 36, nameSize: 46, timeSize: 54, timeColor: POSTER_INK, nameFont: SANS, ink: POSTER_INK });
    if (own && photos.credit) text(c, photos.credit, W - 48, H - 16, { s: 18, color: '#565b57', align: 'right' });
  },
};

// ============================================================================
// 7 銀白網點
// ============================================================================

const silver: PosterStyle = {
  cover(c, t, photos) {
    if (!photos.cover) return;
    const inks = inksOf(photos.cover);
    // 主角很寬會把字整個擋住，這時字往上移，只讓頭頂蓋到一點
    const { image, subject } = photos.cover;
    const { k } = silverLayout(image, subject?.box, { x: 0, y: 0, w: W, h: H }, 430);
    const isWide = subject !== undefined && (subject.box.x1 - subject.box.x0) * k > W * 0.55;
    drawSilver(c, {
      photo: photos.cover,
      inks,
      top: isWide ? 600 : 430,
      word: { text: photos.word, x: 48, y: isWide ? 390 : 612, w: W - 96, maxH: 320 },
    });
    const small = { s: 27, f: TYPED, color: inks.text };
    const [names, dates, days, stops] = tripFacts(t);
    text(c, names, 60, 96, { w: 900, s: 30, f: SERIF, color: inks.text, max: 420 });
    text(c, dates, 60, 138, small);
    text(c, `${days}，${stops}`, 60, 176, { ...small, w: 500, s: 24, f: SANS });
    const poem = poemFor(photos.word);
    setFont(c, 400, small.s, TYPED);
    const left = W - 60 - Math.max(...poem.map((l) => c.measureText(l).width));
    poem.forEach((l, i) => text(c, l, left, 252 + i * 44, small));
    if (photos.credit) credit(c, photos.credit);
  },
  day(c, t, d, photos) {
    if (!photos.cover) return;
    const inks: SilverInks = inksOf(photos.cover);
    const own = photos.days[t.days.findIndex((x) => x.n === d.n)];
    const listY = 236;
    // 照片至少留 300，字表用剩下的
    const listH = Math.min(d.rows.length * 122, H - listY - 300);
    drawSilver(c, { photo: own ?? photos.cover, inks, top: listY + listH + 30 });
    const color = `rgb(${inks.word.join(',')})`;
    text(c, monthDay(d.date), 56, 184, { w: 900, s: 150, f: SILVER_FONT, color });
    const right = { w: 900, s: 40, f: SERIF, color: inks.text, align: 'right' as const };
    text(c, `${d.place}　週${d.weekday}`, W - 60, 130, right);
    text(c, `第 ${d.n} 天`, W - 60, 184, right);
    timetable(c, d, { x: 60, y: listY, w: W - 120, h: listH, nameSize: 44, timeSize: 42, timeColor: color, timeFont: TYPED, ink: inks.text });
    if (own && photos.credit) credit(c, photos.credit);
  },
};

/** 照片出處壓在照片上，墊一小條紙色才看得到 */
function credit(c: Ctx, value: string) {
  setFont(c, 400, 18, SANS);
  const w = c.measureText(value).width;
  rect(c, W - w - 32, H - 34, w + 32, 34, '#eceef0');
  text(c, value, W - 16, H - 11, { s: 18, color: '#3d423f', align: 'right' });
}

// ============================================================================
// 產圖
// ============================================================================

const STYLES: Record<DrawnStyleId, PosterStyle> = { ticket, red, metro, magazine, book, breakout, silver };

const ROWS_PER_PAGE = 10;
/** 一天超過 10 列就拆成好幾張，字才看得清楚 */
export function splitDay(day: PosterDay): PosterDay[] {
  const parts = Math.ceil(day.rows.length / ROWS_PER_PAGE);
  const size = Math.ceil(day.rows.length / parts);
  return Array.from({ length: parts }, (_, i) => ({ ...day, rows: day.rows.slice(i * size, (i + 1) * size) }));
}

export interface PosterPage {
  label: string;
  file: File;
}

/** 這趟適合的大字，最貼近的排前面 */
export const wordIdeas = (plan: TripPlanResult, style: PosterStyleId) =>
  suggestWords(buildPosterTrip(plan), style === 'silver' ? 'single' : 'pair');

interface Drawing {
  label: string;
  name: string;
  draw: (c: Ctx) => void;
}

async function collageDrawings(plan: TripPlanResult, trip: PosterTrip, style: CollageId, options: PosterOptions): Promise<Drawing[]> {
  const [{ shots, stopOf, credit: from }] = await Promise.all([loadShots(plan, trip, options), loadFonts(style, trip)]);
  if (shots.length === 0) return [];
  const ruler = document.createElement('canvas').getContext('2d');
  if (!ruler) throw new Error('這個瀏覽器不能畫圖');
  const measure = (font: string, size: number, value: string) => {
    ruler.font = font.replace('SIZE', `${size}px`);
    return ruler.measureText(value).width;
  };
  return planPages(style, { trip, theme: options.theme ?? 0, shots, stopOf, measure }).map(({ label, name, page }) => ({
    label,
    name,
    draw: (c) => {
      drawPage(c, page, shots);
      if (from && page.items.some((i) => i.kind === 'photo')) credit(c, from);
    },
  }));
}

/** 封面一張，之後一天一張；沒排東西的那天不出圖。需要照片卻沒有照片時，一張都不出 */
export async function renderPosters(plan: TripPlanResult, style: PosterStyleId, options: PosterOptions = {}): Promise<PosterPage[]> {
  const trip = cleanTrip(buildPosterTrip(plan));
  const drawings = isCollage(style) ? await collageDrawings(plan, trip, style, options) : await posterDrawings(plan, trip, style, options);
  const canvas = document.createElement('canvas');
  const pages: PosterPage[] = [];
  for (const { label, name, draw } of drawings) {
    canvas.width = W;
    canvas.height = H;
    const c = canvas.getContext('2d');
    if (!c) throw new Error('這個瀏覽器不能畫圖');
    draw(c);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('圖片產生失敗');
    // 存出來的檔案真的打得開、大小也對，才交給使用者
    const check = await createImageBitmap(blob);
    if (check.width !== W || check.height !== H) throw new Error('圖片不完整');
    check.close();
    pages.push({ label, file: new File([blob], `tw-trip-${plan.input.startDate}-${name}.png`, { type: 'image/png' }) });
  }
  return pages;
}

async function posterDrawings(plan: TripPlanResult, trip: PosterTrip, style: DrawnStyleId, options: PosterOptions): Promise<Drawing[]> {
  const word = cleanWord(options.word ?? '') || wordIdeas(plan, style)[0];
  const [loaded] = await Promise.all([
    style === 'magazine' || needsSubject(style) ? loadPhotos(trip, style, options) : { cover: null, days: [], credit: '' },
    loadFonts(style, trip),
  ]);
  if (needsSubject(style) && !loaded.cover) return [];
  const photos: PosterPhotos = { ...loaded, word };
  return [
    { label: '封面', name: 'cover', draw: (c) => STYLES[style].cover(c, trip, photos) },
    ...trip.days.flatMap((d) =>
      splitDay(d).map((part, i, parts) => ({
        label: `第 ${d.n} 天${parts.length > 1 ? `（${i + 1}）` : ''}`,
        name: `day${d.n}${parts.length > 1 ? `-${i + 1}` : ''}`,
        draw: (c: Ctx) => STYLES[style].day(c, trip, part, photos),
      })),
    ),
  ];
}
