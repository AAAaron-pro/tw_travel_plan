/**
 * 拼貼行程表：一格就是一站。
 * 模板只描述「哪張照片、哪些字、放哪裡」；位置由 collageLayout 算，
 * 畫之前 inspect() 檢查一次，畫完每張照片再和原圖比對一次。
 */
import {
  aurora, doodleGlow, doodleSticker, dots, drawPhoto, gridLines, labelSticker, marker, paper, postmark, random, tape, ticketStub, turned,
  type Ctx, type Doodle, type Mount,
} from './collageArt';
import {
  arrange, bounds, cleanText, keepOnPage, keepShows, frame, isShaped, isWithin, KEEP, KEEP_SHAPED, overlaps, shown, wrap,
  type Framed, type Rect, type Shape, type ShotInfo,
} from './collageLayout';
import { newCanvas } from './cutout';
import { countStops, dateRange, legText, monthDay, type PosterDay, type PosterLeg, type PosterStop, type PosterTrip } from './tripPosterData';

const W = 1080;
const H = 1350;
const PAGE: Rect = { x: 0, y: 0, w: W, h: H };

const SANS = '"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif';
const NUM = '"Barlow Condensed","Arial Narrow",sans-serif';
const ROUND = '"Chiron GoRound TC","Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif';
const HAND = '"Iansui","LXGW WenKai TC","Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif';

export type CollageId = 'cuts' | 'glitter' | 'journal' | 'stickers';
export const COLLAGE_FONTS: Record<CollageId, [number, string][]> = {
  cuts: [[900, SANS], [700, SANS], [500, SANS], [600, NUM], [700, NUM]],
  glitter: [[900, ROUND], [700, ROUND]],
  journal: [[400, HAND], [600, NUM]],
  stickers: [[900, ROUND], [700, ROUND]],
};

// ============================================================================
// 一頁裡有什麼
// ============================================================================

interface PhotoItem {
  kind: 'photo';
  shot: number;
  framed: Framed;
  mount: Mount;
}
interface TextItem {
  kind: 'text';
  lines: string[];
  font: string;
  size: number;
  lineH: number;
  color: string;
  align: 'left' | 'center' | 'right';
  /** 這段字實際占的地方 */
  box: Rect;
  /** 跟著照片一起轉：轉軸和角度 */
  turn?: { x: number; y: number; rot: number };
  /** 外框筆：發光筆、貼紙字都用這個 */
  pen?: { color: string; width: number; glow?: number };
  /** 本身再描粗一點 */
  bold?: number;
}
interface ArtItem {
  kind: 'art';
  box: Rect;
  draw: (c: Ctx) => void;
  /** 純裝飾：擋到人或字就拿掉 */
  isLoose?: boolean;
}
export type Item = PhotoItem | TextItem | ArtItem;
export interface Page {
  background: (c: Ctx) => void;
  items: Item[];
}

/** 量字寬：font 是 CSS 字體，size 是字級 */
export type MeasureFont = (font: string, size: number, text: string) => number;

export interface CollageInput {
  trip: PosterTrip;
  theme: number;
  shots: ShotInfo[];
  /** 每張照片屬於哪一站；沒有對應的站就只用在封面 */
  stopOf: (PosterStop | undefined)[];
  measure: MeasureFont;
}

interface TextStyle {
  font: string;
  w: number;
  size: number;
  min?: number;
  lines?: number;
  color: string;
  align?: TextItem['align'];
  valign?: 'top' | 'middle' | 'bottom';
  lineH?: number;
  pen?: TextItem['pen'];
  bold?: number;
  turn?: TextItem['turn'];
}

/** 把一段字放進框裡：先縮字，再換行，不會跑出框外 */
function put(input: CollageInput, value: string, box: Rect, o: TextStyle): TextItem {
  const font = `${o.w} SIZE ${o.font}`;
  const extra = (o.pen?.width ?? 0) + (o.bold ?? 0);
  const measure = (t: string, s: number) => input.measure(font, s, t) + extra;
  const ratio = o.lineH ?? 1.22;
  const clean = cleanText(value);
  // 每種行數各試一次，框裡放得下的最大字勝出；都要收尾時用行數最多的
  const tries = Array.from({ length: o.lines ?? 1 }, (_, i) => {
    const size = Math.min(o.size, Math.floor(box.h / ((i + 1) * ratio)));
    const min = Math.min(o.min ?? o.size, size);
    return i > 0 && size < (o.min ?? o.size) ? null : wrap(clean, box.w, i + 1, size, min, measure);
  }).filter((t) => t !== null);
  const whole = tries.filter((t) => !t.lines[t.lines.length - 1].endsWith('…'));
  const { size, lines } = whole.length > 0 ? whole.reduce((x, y) => (y.size > x.size * 1.12 ? y : x)) : tries[tries.length - 1];
  const lineH = size * ratio;
  const h = lineH * lines.length;
  const w = Math.min(box.w, Math.max(...lines.map((l) => measure(l, size))));
  const align = o.align ?? 'left';
  return {
    kind: 'text', lines, font, size, lineH, color: o.color, align, pen: o.pen, bold: o.bold, turn: o.turn,
    box: {
      x: align === 'left' ? box.x : align === 'right' ? box.x + box.w - w : box.x + (box.w - w) / 2,
      y: o.valign === 'bottom' ? box.y + box.h - h : o.valign === 'middle' ? box.y + (box.h - h) / 2 : box.y,
      w,
      h,
    },
  };
}

// ============================================================================
// 每一頁共用的安排
// ============================================================================

interface Cell {
  shot: number;
  /** 同一站的第二張以後就不再寫字 */
  stop?: PosterStop;
}

/** 沒有照片的站和長途移動：排成一行一行的時刻 */
export interface Line {
  time: string;
  name: string;
  note: string;
  isLeg: boolean;
}
export interface DayPage {
  cells: Cell[];
  lines: Line[];
}

const legLine = (l: PosterLeg): Line => ({ time: l.time, name: `${l.from} → ${l.to}`, note: legText(l), isLeg: true });
const stopLine = (s: PosterStop): Line => ({ time: s.time, name: s.name, note: nextText(s), isLeg: false });

/**
 * 把一天分成幾頁。有照片的站一張一格，其他寫成時刻列；
 * 一頁塞不下就平均拆開，照片才不會小到看不清楚。
 */
export function dayPages({ stopOf }: Pick<CollageInput, 'stopOf'>, day: PosterDay, atLeast = 1): DayPage[] {
  type Unit = { cell: Cell; stop: PosterStop } | { line: Line };
  const units = day.rows.flatMap((row): Unit[] => {
    if (row.type === 'leg') return [{ line: legLine(row) }];
    const own = stopOf.flatMap((s, shot) => (s === row ? [shot] : []));
    return own.length > 0 ? own.map((shot) => ({ cell: { shot }, stop: row })) : [{ line: stopLine(row) }];
  });
  const build = (part: Unit[]): DayPage => ({
    // 同一站的照片只有這一頁的第一張寫站名
    cells: part.flatMap((u, i) => {
      if (!('cell' in u)) return [];
      const before = part[i - 1];
      return [{ ...u.cell, stop: before && 'cell' in before && before.stop === u.stop ? undefined : u.stop }];
    }),
    lines: part.flatMap((u) => ('line' in u ? [u.line] : [])),
  });
  const isRoomy = ({ cells, lines }: DayPage) => cells.length <= 6 && lines.length <= 8 && cells.length * 1.5 + lines.length <= 12;
  for (let count = atLeast; count <= units.length; count++) {
    const pages = Array.from({ length: count }, (_, p) =>
      build(units.slice(Math.round((p * units.length) / count), Math.round(((p + 1) * units.length) / count))),
    );
    if (pages.every(isRoomy)) return pages;
  }
  return [];
}

/** 封面從全部照片裡平均挑幾張，每天都有機會出現 */
export function coverShots(shots: ShotInfo[], max: number): number[] {
  // 全景照和長截圖縮進封面會太小，有別張就不挑
  const usual = [...shots.keys()].filter((i) => Math.max(shots[i].width / shots[i].height, shots[i].height / shots[i].width) < 2.5);
  const pool = usual.length > 0 ? usual : [...shots.keys()];
  const n = Math.min(max, pool.length);
  return Array.from({ length: n }, (_, i) => pool[Math.floor((i * pool.length) / n)]);
}

const title = (t: PosterTrip) => t.names.join('・');
const nights = (t: PosterTrip) => `${t.days.length} 天 ${countStops(t)} 站`;
const nextText = (s: PosterStop) => (s.next ? `${s.next} →` : '');

interface Slot {
  cell: Cell;
  room: Rect;
  caption: Rect;
}
/** 每格切成「照片」和「說明」上下兩塊；沒有說明的格子，照片可以用到底 */
function split(cells: Cell[], input: CollageInput, area: Rect, gap: number, captionH: number, pad = 0): Slot[] {
  const tall = (cell: Cell) => (cell.stop ? captionH : 0);
  const grid = arrange(cells.map((c) => ({ shot: input.shots[c.shot], pad: [pad * 2, pad * 2 + tall(c)] })), area, gap);
  return cells.map((cell, i) => {
    const g = grid[i];
    return { cell, room: inset({ ...g, h: g.h - tall(cell) }, pad), caption: { x: g.x, y: g.y + g.h - tall(cell), w: g.w, h: tall(cell) } };
  });
}
/** 封面用的分格：沒有說明 */
const coverRooms = (input: CollageInput, picks: number[], area: Rect, gap: number, pad: [number, number]) =>
  arrange(picks.map((p) => ({ shot: input.shots[p], pad })), area, gap);
/** 說明的字要貼著照片：有說明的照片靠下，沒有的靠上 */
const settle = (framed: Framed, room: Rect, hasCaption: boolean): Framed => {
  const b = bounds(framed);
  const dy = hasCaption ? room.y + room.h - b.y - b.h : room.y - b.y;
  return { ...framed, window: { ...framed.window, y: framed.window.y + dy } };
};

/** 一列時刻：時間、地名，右邊放得下再寫怎麼去下一站 */
function lineItems(input: CollageInput, line: Line, box: Rect, timeW: number, time: TextStyle, name: TextStyle, note: Partial<TextStyle>): TextItem[] {
  const at = { valign: 'middle' as const, lineH: 1.1 };
  const w = box.w - timeW;
  const label = put(input, line.name, { ...box, x: box.x + timeW, w: line.isLeg ? w * 0.6 : w }, { ...name, ...at });
  const items = [put(input, line.time, { ...box, w: timeW - 14 }, { ...time, ...at }), label];
  const rest = w - label.box.w - 24;
  if (!line.note || rest < 100) return items;
  const extra = put(input, line.note, { ...box, x: box.x + box.w - rest, w: rest }, { ...name, ...note, ...at, align: 'right' });
  return [...items, ...(line.isLeg ? [extra] : whole(extra))];
}

/** 整頁都沒有照片時，時刻表放大排滿整頁 */
function bigLines(input: CollageInput, lines: Line[], area: Rect, time: TextStyle, name: TextStyle, note: Partial<TextStyle>, card?: (row: Rect, i: number) => ArtItem): Item[] {
  const rowH = Math.min(290, area.h / lines.length);
  const top = area.y + (area.h - rowH * lines.length) / 2;
  return lines.flatMap((line, i): Item[] => {
    const row = { x: area.x, y: top + i * rowH, w: area.w, h: rowH };
    const inner = inset(row, 34, rowH * 0.14);
    const right = { x: inner.x + 236, y: inner.y, w: inner.w - 236, h: line.note ? inner.h * 0.66 : inner.h };
    return [
      ...(card ? [card(row, i)] : []),
      put(input, line.time, { ...inner, w: 214 }, { ...time, valign: 'middle', lineH: 1.1 }),
      put(input, line.name, right, { ...name, lines: 2, valign: 'middle', lineH: 1.14 }),
      ...(line.note ? [put(input, line.note, { ...right, y: right.y + right.h, h: inner.h - right.h }, { ...name, ...note, valign: 'middle', lineH: 1.1 })] : []),
    ];
  });
}

/** 每一列下面的細線；最後一列不畫 */
const ruled = (color: string, last: number) => (row: Rect, i: number): ArtItem => {
  const line = { x: row.x, y: row.y + row.h - 2, w: row.w, h: 2.5 };
  return { kind: 'art', box: line, draw: (c) => { if (i < last) { c.fillStyle = color; c.fillRect(line.x, line.y, line.w, line.h); } } };
};

/** 補充說明放不下就不寫，不留半句 */
const whole = (t: TextItem) => (t.lines[0] === '' || t.lines[t.lines.length - 1].endsWith('…') ? [] : [t]);

const inset = (r: Rect, side: number, top = side, bottom = top): Rect => ({ x: r.x + side, y: r.y + top, w: r.w - side * 2, h: r.h - top - bottom });
const center = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** 在照片的角落撒小貼紙；位置固定順序試，擋到東西的由 inspect 拿掉 */
function scatter(framed: Framed[], seed: number, kinds: readonly Doodle[], colors: string[], draw: typeof doodleSticker, size = 74): ArtItem[] {
  const next = random(seed);
  return framed.map((f, i): ArtItem => {
    const b = bounds(f);
    const s = size * (0.8 + next() * 0.45);
    const [right, low] = [i % 2 === 0, next() > 0.4];
    const box = {
      x: Math.min(W - s - 8, Math.max(8, (right ? b.x + b.w : b.x) - s * (0.35 + next() * 0.3))),
      y: Math.min(H - s - 8, Math.max(8, (low ? b.y + b.h * (0.72 + next() * 0.12) : b.y) - s * 0.35)),
      w: s,
      h: s,
    };
    const [kind, color, rot] = [kinds[i % kinds.length], colors[Math.floor(next() * colors.length)], (next() - 0.5) * 0.7];
    return { kind: 'art', box, isLoose: true, draw: (c) => draw(c, box, kind, color, rot) };
  });
}

// ============================================================================
// 模板一：四格拍貼（韓系：單色框、等大的格子、底部厚邊）
// ============================================================================

const CUTS = [
  { name: '奶白', paper: '#f4efe4', ink: '#1d1b18', accent: '#a82f1c', sub: '#5d564b' },
  { name: '墨黑', paper: '#161616', ink: '#fafafa', accent: '#ffd76a', sub: '#bdbdbd' },
  { name: '霧粉', paper: '#f4ccd2', ink: '#3b1720', accent: '#97193a', sub: '#673843' },
  { name: '天藍', paper: '#bfd6ea', ink: '#10263c', accent: '#0b4680', sub: '#304a64' },
];

const cuts = {
  cover(input: CollageInput): Page {
    const { trip } = input;
    const t = CUTS[input.theme] ?? CUTS[0];
    const m = 44;
    const gap = 26;
    const picks = coverShots(input.shots, 4);
    const items: Item[] = [];
    const show = (shot: number, room: Rect) => {
      const info = input.shots[shot];
      if (info) items.push({ kind: 'photo', shot, framed: frame(info, room), mount: { kind: 'bare' } });
    };
    const big = (box: Rect, valign: TextStyle['valign']) =>
      put(input, title(trip), box, { font: SANS, w: 900, size: Math.min(230, box.h * 0.8), min: 54, lines: trip.names.length > 1 ? 3 : 1, color: t.ink, valign, lineH: 1.12 });
    const facts = (box: Rect) => {
      const top = put(input, dateRange(trip), { ...box, h: box.h * 0.56 }, { font: NUM, w: 700, size: 92, min: 48, color: t.accent, valign: 'bottom', lineH: 1 });
      items.push(top, put(input, nights(trip), { x: box.x, y: top.box.y + top.box.h + 12, w: box.w, h: 50 }, { font: SANS, w: 700, size: 34, min: 24, color: t.ink }));
    };
    if (picks.length >= 4) {
      // 左右兩欄錯開，空出來的角落放地名和日期
      const colW = (W - m * 2 - gap) / 2;
      const infos = picks.map((i) => input.shots[i]);
      const cellH = [500, 466, 430].reduce((best, h) => {
        const fill = (v: number) => infos.reduce((n, s) => n + (s ? frame(s, { x: 0, y: 0, w: colW, h: v }).window.h / v : 1), 0);
        return fill(h) > fill(best) + 0.05 ? h : best;
      }, 500);
      const free = H - m * 2 - cellH * 2 - gap * 2;
      const left = [0, 1].map((r): Rect => ({ x: m, y: m + r * (cellH + gap), w: colW, h: cellH }));
      const right = [0, 1].map((r): Rect => ({ x: m + colW + gap, y: m + free + gap + r * (cellH + gap), w: colW, h: cellH }));
      const slots = [left[0], right[0], left[1], right[1]];
      slots.forEach((room, i) => show(picks[i], room));
      items.push(big({ x: m, y: m + cellH * 2 + gap * 2, w: colW, h: free }, 'bottom'));
      facts({ x: m + colW + gap, y: m, w: colW, h: free });
    } else {
      const base = 236;
      const area = { x: m, y: m, w: W - m * 2, h: H - m * 2 - base };
      coverRooms(input, picks, area, gap, [0, 0]).forEach((room, i) => show(picks[i], room));
      items.push(big({ x: m, y: H - m - base + gap, w: 600, h: base - gap }, 'bottom'));
      const box = { x: W - m - 340, y: H - m - 130, w: 340, h: 130 };
      items.push(
        put(input, dateRange(trip), { ...box, h: 80 }, { font: NUM, w: 700, size: 74, min: 40, color: t.accent, align: 'right', lineH: 1 }),
        put(input, nights(trip), { ...box, y: box.y + 84, h: 44 }, { font: SANS, w: 700, size: 32, min: 22, color: t.ink, align: 'right' }),
      );
    }
    return { background: (c) => paper(c, t.paper), items };
  },

  day(input: CollageInput, day: PosterDay, { cells, lines }: DayPage): Page {
    const t = CUTS[input.theme] ?? CUTS[0];
    const m = 44;
    const baseH = 134;
    const isBare = cells.length === 0;
    const lineH = 48;
    const items: Item[] = [];
    const linesH = isBare ? 0 : lines.length * lineH + (lines.length ? 14 : 0);
    const area = { x: m, y: m, w: W - m * 2, h: H - m - 34 - baseH - linesH - 14 };
    const slots = isBare ? [] : split(cells, input, area, 24, 118);
    if (isBare) items.push(...bigLines(input, lines, area, { font: NUM, w: 700, size: 96, min: 70, color: t.accent }, { font: SANS, w: 900, size: 82, min: 32, color: t.ink }, { w: 500, size: 30, min: 22, color: t.sub, lines: 1 }, ruled(t.ink, lines.length - 1)));
    for (const { cell, room, caption } of slots) {
      const framed = settle(frame(input.shots[cell.shot], room), room, Boolean(cell.stop));
      const edge = framed.window;
      items.push({ kind: 'photo', shot: cell.shot, framed, mount: { kind: 'bare' } });
      if (!cell.stop) continue;
      const box = { x: edge.x, y: caption.y + 12, w: Math.max(edge.w, caption.w * 0.86), h: 34 };
      if (box.x + box.w > caption.x + caption.w) box.x = caption.x + caption.w - box.w;
      const time = put(input, `${cell.stop.time}–${cell.stop.end}`, box, { font: NUM, w: 600, size: 33, color: t.accent, lineH: 1.05 });
      items.push(time);
      const room2 = box.w - time.box.w - 18;
      items.push(...whole(put(input, nextText(cell.stop), { x: box.x + time.box.w + 18, y: box.y + 4, w: room2, h: 30 }, { font: SANS, w: 500, size: 22, min: 18, color: t.sub, align: 'right' })));
      items.push(put(input, cell.stop.name, { x: box.x, y: box.y + 37, w: box.w, h: 68 }, { font: SANS, w: 700, size: 34, min: 25, lines: 2, color: t.ink, lineH: 1.2 }));
    }
    const baseY = H - 34 - baseH;
    if (!isBare) lines.forEach((line, i) => {
      const box = { x: m, y: baseY - (lines.length - i) * lineH - 4, w: W - m * 2, h: lineH };
      items.push(...lineItems(input, line, box, 100, { font: NUM, w: 600, size: 36, color: t.accent }, { font: SANS, w: 700, size: 30, min: 22, color: t.ink }, { w: 500, size: 24, min: 19, color: t.sub }));
    });
    const line: Rect = { x: m, y: baseY + 6, w: W - m * 2, h: 3 };
    items.push({ kind: 'art', box: line, draw: (c) => { c.fillStyle = t.ink; c.fillRect(line.x, line.y, line.w, line.h); } });
    const date = put(input, monthDay(day.date), { x: m, y: baseY + 24, w: 300, h: 104 }, { font: NUM, w: 700, size: 112, color: t.ink, lineH: 0.94 });
    items.push(
      date,
      put(input, `週${day.weekday}`.replace('週週', '週'), { x: m + date.box.w + 24, y: baseY + 30, w: 200, h: 44 }, { font: SANS, w: 700, size: 32, color: t.accent }),
      put(input, `第 ${day.n} 天`, { x: m + date.box.w + 24, y: baseY + 74, w: 200, h: 44 }, { font: SANS, w: 500, size: 28, color: t.sub }),
      put(input, day.place, { x: W - m - 480, y: baseY + 24, w: 480, h: 100 }, { font: SANS, w: 900, size: 84, min: 44, color: t.ink, align: 'right', lineH: 1.15 }),
    );
    return { background: (c) => paper(c, t.paper), items };
  },
};

// ============================================================================
// 模板二：閃亮拍貼（日系：漸層、發光筆、愛心和星星）
// ============================================================================

const GLITTER = [
  { name: '蜜桃粉', colors: ['#ffa6cf', '#d9b3ff', '#9fdcff'], pen: '#d2126c', alt: '#6a35c9' },
  { name: '汽水藍', colors: ['#8fe3ff', '#a9c4ff', '#e3b5ff'], pen: '#1c57c8', alt: '#b01b86' },
  { name: '檸檬綠', colors: ['#f0ff7a', '#a6ffb0', '#7deaff'], pen: '#0a7350', alt: '#c2185b' },
  { name: '夜店紫', colors: ['#2c1b66', '#7a2fc0', '#ff63ac'], pen: '#c2107a', alt: '#5b21c4' },
];

const glow = (color: string, size: number) => ({ color, width: Math.max(9, size * 0.24), glow: size * 0.3 });

const glitter = {
  cover(input: CollageInput): Page {
    const { trip } = input;
    const t = GLITTER[input.theme] ?? GLITTER[0];
    const picks = coverShots(input.shots, 4);
    const items: Item[] = [];
    const framed: Framed[] = [];
    const show = (shot: number, room: Rect, shape: Shape, rot = 0) => {
      const f = frame(input.shots[shot], room, shape, rot);
      framed.push(f);
      items.push({ kind: 'photo', shot, framed: f, mount: { kind: 'neon', color: t.pen, width: 11 } });
    };
    const titleBox = { x: 60, y: 48, w: W - 120, h: 220 };
    const small = picks.slice(1);
    show(picks[0], { x: 90, y: 290, w: W - 180, h: small.length > 0 ? 640 : 890 }, 'round');
    small.forEach((shot, i) => {
      const w = (W - 140 - 36 * (small.length - 1)) / small.length;
      show(shot, { x: 70 + i * (w + 36), y: 962, w, h: 250 }, (['heart', 'flower', 'circle'] as const)[i % 3]);
    });
    items.push(put(input, title(trip), titleBox, { font: ROUND, w: 900, size: 176, min: 70, lines: 2, color: '#fff', align: 'center', valign: 'middle', pen: glow(t.pen, 130), lineH: 1.1 }));
    items.push(put(input, `${dateRange(trip)}　${nights(trip)}`, { x: 70, y: 1246, w: W - 140, h: 72 }, { font: ROUND, w: 900, size: 50, min: 32, color: '#fff', align: 'center', valign: 'middle', pen: glow(t.alt, 46) }));
    items.push(...scatter(framed, 3, ['heart', 'star', 'sparkle', 'heart'], [t.pen, t.alt], doodleGlow, 124));
    items.push(...scatter(framed.slice(0, 1).map((f) => ({ ...f, window: { ...f.window, y: f.window.y - 26 } })), 9, ['star'], [t.alt], doodleGlow, 110));
    return { background: (c) => aurora(c, t.colors, '#fff'), items };
  },

  day(input: CollageInput, day: PosterDay, { cells, lines }: DayPage): Page {
    const t = GLITTER[input.theme] ?? GLITTER[0];
    const items: Item[] = [];
    const framed: Framed[] = [];
    const head = put(input, `${monthDay(day.date)} ${day.place}`, { x: 50, y: 34, w: 700, h: 130 }, { font: ROUND, w: 900, size: 104, min: 56, color: '#fff', valign: 'middle', pen: glow(t.pen, 84) });
    items.push(head, put(input, `第 ${day.n} 天・週${day.weekday}`.replace('週週', '週'), { x: W - 50 - 270, y: 70, w: 270, h: 60 }, { font: ROUND, w: 900, size: 38, min: 28, color: '#fff', align: 'right', valign: 'middle', pen: glow(t.alt, 36) }));
    const isBare = cells.length === 0;
    const lineH = 58;
    const area = { x: 50, y: 186, w: W - 100, h: H - 186 - 44 - (isBare ? 0 : lines.length * lineH + (lines.length ? 10 : 0)) };
    if (isBare) items.push(...bigLines(input, lines, area, { font: ROUND, w: 900, size: 78, min: 60, color: '#fff', pen: glow(t.alt, 64) }, { font: ROUND, w: 900, size: 82, min: 32, color: '#fff', pen: glow(t.pen, 58) }, { w: 700, size: 32, min: 22, pen: { color: t.alt, width: 9 }, lines: 1 }));
    else split(cells, input, area, 24, 124, 12).forEach(({ cell, room: inner, caption }, i) => {
      const f = settle(frame(input.shots[cell.shot], inner, i % 3 === 1 ? 'wave' : 'round'), inner, Boolean(cell.stop));
      framed.push(f);
      items.push({ kind: 'photo', shot: cell.shot, framed: f, mount: { kind: 'neon', color: t.pen, width: 9 } });
      if (!cell.stop) return;
      const { time, name } = cell.stop;
      const when = (value: string) => put(input, value, { x: caption.x, y: caption.y + 8, w: caption.w, h: 44 }, { font: ROUND, w: 900, size: 33, min: 28, color: '#fff', align: 'center', pen: glow(t.alt, 32), lineH: 1.1 });
      const both = when(`${time}　${nextText(cell.stop)}`);
      items.push(
        whole(both).length > 0 ? both : when(time),
        put(input, name, { x: caption.x, y: caption.y + 52, w: caption.w, h: 70 }, { font: ROUND, w: 900, size: 40, min: 27, lines: 2, color: '#fff', align: 'center', pen: glow(t.pen, 36), lineH: 1.18 }),
      );
    });
    if (!isBare) lines.forEach((line, i) => {
      const box = { x: 56, y: H - 40 - (lines.length - i) * lineH, w: W - 112, h: lineH };
      const text = { font: ROUND, w: 900, color: '#fff' };
      items.push(...lineItems(input, line, box, 122, { ...text, size: 34, pen: glow(t.alt, 32) }, { ...text, size: 34, min: 25, pen: glow(t.pen, 32) }, { w: 700, size: 26, min: 20, pen: { color: t.alt, width: 9 } }));
    });
    items.push(...scatter(framed, 17 + day.n, ['star', 'heart', 'sparkle', 'daisy', 'bow'], [t.pen, t.alt], doodleGlow, 98));
    return { background: (c) => aurora(c, t.colors, '#fff'), items };
  },
};

// ============================================================================
// 模板三：旅行手帳（拍立得、紙膠帶、票根、手寫字）
// ============================================================================

const JOURNAL = [
  { name: '方格紙', paper: '#fbf7ec', grid: '#dfe5e3', ink: '#2b2a28', sub: '#5f5a50', accent: '#a82f1c', marker: '#ffe07a', ticket: '#f3d9c4', tapes: ['#e59a92', '#97bfa9', '#efc968', '#9db8d6'] },
  { name: '牛皮紙', paper: '#cdab82', grid: '', ink: '#2a1c10', sub: '#46301b', accent: '#7c1d10', marker: '#fff1cf', ticket: '#f6ecd8', tapes: ['#b8483a', '#3f7467', '#f0dcae', '#4f6b8c'] },
  { name: '淡藍筆記', paper: '#eaf2f8', grid: '#c9dbe9', ink: '#18293a', sub: '#42566a', accent: '#1a5796', marker: '#bfe3ff', ticket: '#fff6dd', tapes: ['#7fa9d1', '#f2b5a7', '#f5da83', '#a7cdb8'] },
  { name: '黑卡紙', paper: '#24272c', grid: '#31353b', ink: '#f7f2e7', sub: '#c4beb1', accent: '#ffcf70', marker: '#4d5a72', ticket: '#efe4cc', tapes: ['#d9857b', '#7fb59d', '#e3bd5b', '#87a5cb'] },
];
type JournalTheme = (typeof JOURNAL)[number];
const PATTERNS = ['stripe', 'dot', 'plain'] as const;

/** 一張拍立得：照片、白邊、寫在白邊上的字，一起轉 */
const POLAROID_SIDE = 18;
/** 白邊加上傾斜會多占的寬高，分格時先扣掉 */
const polaroidPad = (bottom: number): [number, number] => [POLAROID_SIDE * 2 + 16, POLAROID_SIDE + bottom + 16];
function polaroid(input: CollageInput, t: JournalTheme, shot: number, room: Rect, rot: number, i: number, bottom: number, write: (paper: Rect, turn: TextItem['turn']) => Item[]): { items: Item[]; card: Rect } {
  const side = POLAROID_SIDE;
  const slack = Math.abs(Math.sin(rot)) * Math.max(room.w, room.h) * 0.5;
  const inner = { x: room.x + side + slack, y: room.y + side + slack, w: room.w - (side + slack) * 2, h: room.h - side - bottom - slack * 2 };
  const flat = frame(input.shots[shot], inner);
  const { window } = flat;
  const card = { x: window.x - side, y: window.y - side, w: window.w + side * 2, h: window.h + side + bottom };
  // 照片、白邊、字都繞著整張卡片的中心轉
  const pivot = center(card);
  const turn = { ...pivot, rot };
  const items: Item[] = [];
  items.push({
    kind: 'art', box: bounds({ window: card, rot }),
    draw: (c) => turned(c, card, rot, () => {
      c.save();
      c.shadowColor = 'rgba(40,30,20,.34)';
      c.shadowBlur = 24;
      c.shadowOffsetY = 9;
      c.fillStyle = '#fffdf8';
      c.fillRect(-card.w / 2, -card.h / 2, card.w, card.h);
      c.restore();
    }),
  });
  const [dx, dy] = [window.x + window.w / 2 - pivot.x, window.y + window.h / 2 - pivot.y];
  const at = { x: pivot.x + dx * Math.cos(rot) - dy * Math.sin(rot), y: pivot.y + dx * Math.sin(rot) + dy * Math.cos(rot) };
  items.push({ kind: 'photo', shot, framed: { ...flat, rot, window: { ...window, x: at.x - window.w / 2, y: at.y - window.h / 2 } }, mount: { kind: 'bare' } });
  items.push(...write({ x: card.x + side, y: window.y + window.h, w: card.w - side * 2, h: bottom }, turn));
  const tapeW = Math.min(150, card.w * 0.42);
  const top = { x: pivot.x + Math.sin(rot) * (card.h / 2) - tapeW / 2, y: pivot.y - Math.cos(rot) * (card.h / 2) - 21, w: tapeW, h: 38 };
  const color = t.tapes[i % t.tapes.length];
  items.push({ kind: 'art', box: top, isLoose: true, draw: (c) => tape(c, top, rot + (i % 2 ? 0.07 : -0.06), color, PATTERNS[i % 3]) });
  return { items, card };
}

const journal = {
  cover(input: CollageInput): Page {
    const { trip } = input;
    const t = JOURNAL[input.theme] ?? JOURNAL[0];
    const picks = coverShots(input.shots, 5);
    const items: Item[] = [];
    const head = put(input, title(trip), { x: 64, y: 52, w: 730, h: 200 }, { font: HAND, w: 400, size: 178, min: 66, lines: 2, color: t.ink, valign: 'middle', bold: 5, lineH: 1.08 });
    const under = { x: head.box.x, y: head.box.y + head.box.h * 0.66, w: head.box.w, h: head.box.h * 0.26 };
    items.push({ kind: 'art', box: under, draw: (c) => marker(c, under, t.marker) }, head);
    const mark = { x: W - 64 - 190, y: 56, w: 190, h: 190 };
    items.push({ kind: 'art', box: mark, draw: (c) => postmark(c, mark, t.accent) });
    items.push(
      put(input, monthDay(trip.days[0].date), { x: mark.x + 28, y: mark.y + 48, w: 134, h: 54 }, { font: NUM, w: 600, size: 52, min: 34, color: t.accent, align: 'center', turn: { ...center(mark), rot: -0.18 }, lineH: 1 }),
      put(input, `${trip.days.length} 天`, { x: mark.x + 28, y: mark.y + 104, w: 134, h: 40 }, { font: HAND, w: 400, size: 32, color: t.accent, align: 'center', turn: { ...center(mark), rot: -0.18 }, bold: 1 }),
    );
    const area = { x: 48, y: 282, w: W - 96, h: 880 };
    const rots = [-0.035, 0.03, 0.022, -0.028, 0.034];
    coverRooms(input, picks, area, 18, polaroidPad(46)).forEach((room, i) => {
      items.push(...polaroid(input, t, picks[i], room, rots[i], i, 46, () => []).items);
    });
    const stub = { x: 64, y: 1200, w: W - 128, h: 104 };
    items.push(
      { kind: 'art', box: stub, draw: (c) => ticketStub(c, stub, t.ticket, 'rgba(60,40,20,.45)') },
      put(input, '出發', { x: stub.x + 26, y: stub.y + 30, w: 98, h: 50 }, { font: HAND, w: 400, size: 40, color: '#2b2a28', align: 'center', bold: 1 }),
      put(input, dateRange(trip), { x: stub.x + 164, y: stub.y + 24, w: 380, h: 60 }, { font: NUM, w: 600, size: 58, min: 36, color: '#8f2414', lineH: 1 }),
      put(input, nights(trip), { x: stub.x + stub.w - 330, y: stub.y + 30, w: 300, h: 50 }, { font: HAND, w: 400, size: 40, min: 26, color: '#2b2a28', align: 'right', bold: 1 }),
    );
    return { background: (c) => { paper(c, t.paper); if (t.grid) gridLines(c, t.grid); }, items };
  },

  day(input: CollageInput, day: PosterDay, { cells, lines }: DayPage): Page {
    const t = JOURNAL[input.theme] ?? JOURNAL[0];
    const items: Item[] = [];
    const head = put(input, `${monthDay(day.date)} ${day.place}`, { x: 60, y: 40, w: 660, h: 116 }, { font: HAND, w: 400, size: 100, min: 54, color: t.ink, valign: 'middle', bold: 3, lineH: 1.1 });
    const under = { x: head.box.x, y: head.box.y + head.box.h * 0.62, w: head.box.w, h: head.box.h * 0.3 };
    items.push({ kind: 'art', box: under, draw: (c) => marker(c, under, t.marker) }, head);
    items.push(put(input, `第 ${day.n} 天・週${day.weekday}`.replace('週週', '週'), { x: W - 60 - 280, y: 76, w: 280, h: 52 }, { font: HAND, w: 400, size: 40, min: 28, color: t.sub, align: 'right', bold: 1 }));
    // 長途移動是一張票根，其他站用手寫的一行
    const tall = (l: Line) => (l.isLeg ? 88 : 56);
    const isBare = cells.length === 0;
    const linesH = isBare ? 0 : lines.reduce((sum, l) => sum + tall(l), 0);
    const area = { x: 44, y: 184, w: W - 88, h: H - 184 - 40 - linesH - (linesH ? 6 : 0) };
    if (isBare) items.push(...bigLines(input, lines, area, { font: NUM, w: 600, size: 88, min: 66, color: t.accent }, { font: HAND, w: 400, size: 88, min: 32, color: t.ink, bold: 2 }, { size: 34, min: 24, color: t.sub, bold: 0, lines: 1 }, ruled(t.sub, lines.length - 1)));
    const captionH = 116;
    const grid = isBare ? [] : arrange(cells.map((c) => ({ shot: input.shots[c.shot], pad: polaroidPad(c.stop ? captionH : 40) })), area, 14);
    const cards: Rect[] = [];
    const parts = cells.map((cell, i) => {
      const rot = (i % 2 ? 1 : -1) * (0.016 + ((i * 7) % 5) * 0.004);
      const { items: own, card } = polaroid(input, t, cell.shot, grid[i], rot, i + day.n, cell.stop ? captionH : 40, (white, turn) => {
        if (!cell.stop) return [];
        const time = put(input, `${cell.stop.time}–${cell.stop.end}`, { x: white.x, y: white.y + 12, w: white.w, h: 34 }, { font: NUM, w: 600, size: 31, color: '#8f2414', lineH: 1.05, turn });
        const rest = white.w - time.box.w - 14;
        const out: Item[] = [time, ...whole(put(input, nextText(cell.stop), { x: white.x + time.box.w + 14, y: white.y + 13, w: rest, h: 30 }, { font: HAND, w: 400, size: 24, min: 19, color: '#5f5a50', align: 'right', turn }))];
        out.push(put(input, cell.stop.name, { x: white.x, y: white.y + 46, w: white.w, h: 66 }, { font: HAND, w: 400, size: 38, min: 26, lines: 2, color: '#2b2a28', bold: 1.2, lineH: 1.16, turn }));
        return out;
      });
      cards.push(card);
      return own;
    });
    // 站和站之間的路線，墊在照片下面
    const path = cards.map(center);
    if (path.length > 1) items.push({
      kind: 'art', box: area,
      draw: (c) => {
        c.strokeStyle = t.accent;
        c.lineWidth = 5;
        c.lineCap = 'round';
        c.setLineDash([1, 15]);
        c.beginPath();
        path.forEach((p, i) => {
          if (i === 0) return c.moveTo(p.x, p.y);
          const before = path[i - 1];
          c.quadraticCurveTo((before.x + p.x) / 2 + 60, (before.y + p.y) / 2 - 40, p.x, p.y);
        });
        c.stroke();
        c.setLineDash([]);
        c.lineCap = 'butt';
      },
    });
    items.push(...parts.flat());
    let y = H - 34 - linesH;
    for (const line of isBare ? [] : lines) {
      const box = { x: 60, y, w: W - 120, h: tall(line) - 14 };
      y += tall(line);
      if (line.isLeg) items.push({ kind: 'art', box, draw: (c) => ticketStub(c, box, t.ticket, 'rgba(60,40,20,.45)') });
      const ink = line.isLeg ? '#2b2a28' : t.ink;
      const inner = line.isLeg ? inset(box, 26, 0) : box;
      items.push(...lineItems(input, line, inner, line.isLeg ? 128 : 112, { font: NUM, w: 600, size: 38, min: 30, color: line.isLeg ? '#8f2414' : t.accent }, { font: HAND, w: 400, size: 36, min: 25, color: ink, bold: 1 }, { size: 28, min: 20, color: line.isLeg ? '#4a4338' : t.sub, bold: 0 }));
      if (!line.isLeg) items.push({ kind: 'art', box: { ...box, y: box.y + box.h + 3, h: 3 }, draw: (c) => { c.fillStyle = t.grid || 'rgba(60,40,20,.2)'; c.fillRect(box.x, box.y + box.h + 3, box.w, 2.5); } });
    }
    return { background: (c) => { paper(c, t.paper); if (t.grid) gridLines(c, t.grid); }, items };
  },
};

// ============================================================================
// 模板四：貼紙包（造型照片貼紙，貼在一張底卡上）
// ============================================================================

const STICKERS = [
  { name: '奶油黃', card: '#ffe6a3', dot: '#fff4d0', ink: '#3a2a12', labels: ['#c23f1d', '#24705e', '#2b5fc4', '#bb2a69'] },
  { name: '薄荷綠', card: '#bfe8d4', dot: '#ddf5ea', ink: '#0f3a2b', labels: ['#0f6b52', '#c23f1d', '#5a3fb5', '#a8326b'] },
  { name: '丁香紫', card: '#dccdf7', dot: '#ece3fc', ink: '#2c1b52', labels: ['#5a34b0', '#c02b6c', '#17697a', '#b8451a'] },
  { name: '珊瑚橘', card: '#ffc3ad', dot: '#ffdccf', ink: '#48180b', labels: ['#b83617', '#1c6470', '#7a3a9e', '#1f6b3f'] },
];
const STICKER_SHAPES: Shape[] = ['flower', 'arch', 'wave', 'circle', 'round', 'heart'];
/** 這個模板的字都是「彩色字加白邊」 */
const cutout = (size: number) => ({ color: '#fff', width: Math.max(12, size * 0.26) });

const stickers = {
  cover(input: CollageInput): Page {
    const { trip } = input;
    const t = STICKERS[input.theme] ?? STICKERS[0];
    const picks = coverShots(input.shots, 5);
    const items: Item[] = [];
    const framed: Framed[] = [];
    items.push(put(input, title(trip), { x: 60, y: 56, w: W - 120, h: 236 }, { font: ROUND, w: 900, size: 196, min: 70, lines: 2, color: t.labels[0], align: 'center', valign: 'middle', pen: cutout(130), lineH: 1.08 }));
    const area = { x: 48, y: 312, w: W - 96, h: 876 };
    coverRooms(input, picks, area, 14, [60, 60]).forEach((room, i) => {
      const rot = [-0.05, 0.045, 0.03, -0.04, 0.05][i];
      const shape = picks.length === 1 ? 'wave' : STICKER_SHAPES[i % STICKER_SHAPES.length];
      const f = frame(input.shots[picks[i]], inset(room, 20), shape, rot);
      framed.push(f);
      items.push({ kind: 'photo', shot: picks[i], framed: f, mount: { kind: 'sticker', color: '#fff', width: 15 } });
    });
    const facts = put(input, `${dateRange(trip)}　${nights(trip)}`, { x: 120, y: 1216, w: W - 240, h: 84 }, { font: ROUND, w: 900, size: 50, min: 32, color: '#fff', align: 'center', valign: 'middle' });
    const label = inset(facts.box, -34, -14);
    items.push({ kind: 'art', box: label, draw: (c) => labelSticker(c, label, 0, t.labels[1], 9) }, facts);
    items.push(...scatter(framed, 23, ['daisy', 'star', 'heart', 'sun', 'cloud'], t.labels, doodleSticker, 118));
    return { background: (c) => { paper(c, t.card); dots(c, t.dot, 72, 9); }, items };
  },

  day(input: CollageInput, day: PosterDay, { cells, lines }: DayPage): Page {
    const t = STICKERS[input.theme] ?? STICKERS[0];
    const items: Item[] = [];
    const framed: Framed[] = [];
    items.push(put(input, `${monthDay(day.date)} ${day.place}`, { x: 56, y: 36, w: 700, h: 134 }, { font: ROUND, w: 900, size: 106, min: 56, color: t.labels[0], valign: 'middle', pen: cutout(84) }));
    const side = put(input, `第 ${day.n} 天・週${day.weekday}`.replace('週週', '週'), { x: W - 80 - 260, y: 72, w: 260, h: 60 }, { font: ROUND, w: 900, size: 36, min: 26, color: '#fff', align: 'right', valign: 'middle' });
    const tag = inset(side.box, -22, -10);
    items.push({ kind: 'art', box: tag, draw: (c) => labelSticker(c, tag, 0.03, t.labels[2]) }, { ...side, turn: { ...center(tag), rot: 0.03 } });
    const lineH = 60;
    const isBare = cells.length === 0;
    const area = { x: 48, y: 192, w: W - 96, h: H - 192 - 44 - (isBare ? 0 : lines.length * lineH + (lines.length ? 30 : 0)) };
    if (isBare) {
      items.push(...bigLines(input, lines, area, { font: ROUND, w: 900, size: 78, min: 58, color: '#fff' }, { font: ROUND, w: 900, size: 80, min: 28, color: '#fff' }, { w: 700, size: 30, min: 22, lines: 1 }, (row, i) => {
        const box = inset(row, 12, row.h * 0.07);
        return { kind: 'art', box, draw: (c) => labelSticker(c, box, 0, t.labels[i % t.labels.length], 9) };
      }));
    } else split(cells, input, area, 12, 122, 20).forEach(({ cell, room: inner, caption }, i) => {
      const shape = STICKER_SHAPES[(i + day.n) % STICKER_SHAPES.length];
      const color = t.labels[i % t.labels.length];
      const f = settle(frame(input.shots[cell.shot], inner, shape, (i % 2 ? 1 : -1) * 0.024), inner, Boolean(cell.stop));
      framed.push(f);
      items.push({ kind: 'photo', shot: cell.shot, framed: f, mount: { kind: 'sticker', color: '#fff', width: 12 } });
      if (!cell.stop) return;
      // 標籤跟著字的長度，貼在照片下面正中間
      const { time, name } = cell.stop;
      const text = { font: ROUND, w: 900, color: '#fff' };
      const most = { x: caption.x + 26, y: caption.y + 8, w: caption.w - 52, h: 34 };
      const next = whole(put(input, nextText(cell.stop), { ...most, w: most.w - 96 }, { ...text, w: 700, size: 21, min: 18 }));
      const label = put(input, name, { ...most, y: most.y + 36, h: 58 }, { ...text, size: 36, min: 21, lines: 2, valign: 'middle', lineH: 1.12 });
      const w = Math.min(most.w, Math.max(label.box.w, 92 + (next[0]?.box.w ?? 0)));
      const x = caption.x + (caption.w - w) / 2;
      const box = { x: x - 20, y: caption.y + 4, w: w + 40, h: 104 };
      items.push(
        { kind: 'art', box, draw: (c) => labelSticker(c, box, 0, color) },
        put(input, time, { ...most, x, w: 90 }, { ...text, size: 29, min: 24, lineH: 1.12 }),
        ...next.map((n) => ({ ...n, box: { ...n.box, x: x + w - n.box.w, y: n.box.y + 5 } })),
        { ...label, box: { ...label.box, x } },
      );
    });
    if (!isBare && lines.length > 0) {
      const card = { x: 56, y: H - 44 - lines.length * lineH - 14, w: W - 112, h: lines.length * lineH + 18 };
      items.push({ kind: 'art', box: card, draw: (c) => labelSticker(c, card, 0, '#fff', 0) });
      lines.forEach((line, i) => {
        const box = { x: card.x + 28, y: card.y + 9 + i * lineH, w: card.w - 56, h: lineH };
        items.push(...lineItems(input, line, box, 112, { font: ROUND, w: 900, size: 32, color: t.labels[i % t.labels.length] }, { font: ROUND, w: 900, size: 32, min: 23, color: t.ink }, { w: 700, size: 25, min: 19 }));
      });
    }
    items.push(...scatter(framed, 31 + day.n, ['star', 'daisy', 'heart', 'cloud', 'sun', 'sparkle'], t.labels, doodleSticker, 84));
    return { background: (c) => { paper(c, t.card); dots(c, t.dot, 72, 9); }, items };
  },
};

const COLLAGES = { cuts, glitter, journal, stickers };
export const COLLAGE_THEMES: Record<CollageId, { name: string; swatch: string }[]> = {
  cuts: CUTS.map((t) => ({ name: t.name, swatch: t.paper })),
  glitter: GLITTER.map((t) => ({ name: t.name, swatch: t.colors[0] })),
  journal: JOURNAL.map((t) => ({ name: t.name, swatch: t.paper })),
  stickers: STICKERS.map((t) => ({ name: t.name, swatch: t.card })),
};

export const COLLAGE_STYLES = [
  { id: 'cuts', label: '四格拍貼' },
  { id: 'journal', label: '旅行手帳' },
  { id: 'stickers', label: '貼紙包' },
  { id: 'glitter', label: '閃亮拍貼' },
] as const satisfies readonly { id: CollageId; label: string }[];

/** 封面一張，之後每天一張以上；沒排東西的那天不出圖。至少要有一張照片 */
export function planPages(id: CollageId, input: CollageInput): { label: string; name: string; page: Page }[] {
  const { shots, trip } = input;
  const compose = (day: PosterDay, atLeast?: number) => dayPages(input, day, atLeast).map((part) => tidy(COLLAGES[id].day(input, day, part), shots));
  const isClean = (pages: Page[]) => pages.every((page) => inspect(page, shots).length === 0);
  return [
    { label: '封面', name: 'cover', page: tidy(COLLAGES[id].cover(input), shots) },
    ...trip.days.flatMap((day) => {
      const first = compose(day);
      // 有不合格的就多拆一、兩頁重排；還是不行（照片本身太極端）就用原本的
      const more = isClean(first) ? undefined : [1, 2].map((n) => compose(day, first.length + n)).find((pages) => pages.length > 0 && isClean(pages));
      return (more ?? first).map((page, i, { length }) => ({
        label: `第 ${day.n} 天${length > 1 ? `（${i + 1}）` : ''}`,
        name: `day${day.n}${length > 1 ? `-${i + 1}` : ''}`,
        page,
      }));
    }),
  ];
}

// ============================================================================
// 畫之前檢查
// ============================================================================

const textBounds = (t: TextItem): Rect => {
  if (!t.turn) return t.box;
  const { x, y, rot } = t.turn;
  const { x: cx, y: cy } = center(t.box);
  const [dx, dy] = [cx - x, cy - y];
  const window = { ...t.box, x: x + dx * Math.cos(rot) - dy * Math.sin(rot) - t.box.w / 2, y: y + dx * Math.sin(rot) + dy * Math.cos(rot) - t.box.h / 2 };
  return bounds({ window, rot });
};

/** 列出這一頁所有不合格的地方；空的才可以畫 */
export function inspect(page: Page, shots: ShotInfo[]): string[] {
  const problems: string[] = [];
  const photos = page.items.filter((i): i is PhotoItem => i.kind === 'photo');
  const texts = page.items.filter((i): i is TextItem => i.kind === 'text');
  const faces = photos.flatMap((p) => keepOnPage(shots[p.shot], p.framed));
  for (const { shot, framed } of photos) {
    const info = shots[shot];
    const { window, crop } = framed;
    const at = `照片 ${shot + 1}`;
    if (Math.abs(window.w / window.h - crop.w / crop.h) > 0.005) problems.push(`${at} 變形`);
    if (!isWithin(crop, { x: 0, y: 0, w: info.width, h: info.height })) problems.push(`${at} 取到照片外面`);
    if (!isWithin(bounds(framed), PAGE)) problems.push(`${at} 超出頁面`);
    if (shown(info, framed) < (isShaped(framed.shape) ? KEEP_SHAPED : KEEP * 0.95) - 0.01) problems.push(`${at} 裁掉太多`);
    if (!keepShows(info, framed)) problems.push(`${at} 切到人`);
    // 長截圖會整張放進去，窄一點沒關係，但不能兩邊都小
    if (Math.min(window.w, window.h) < 80 || Math.max(window.w, window.h) < 140) problems.push(`${at} 太小`);
  }
  texts.forEach((t, i) => {
    const box = textBounds(t);
    const name = t.lines.join('');
    if (!isWithin(box, PAGE)) problems.push(`「${name}」超出頁面`);
    if (faces.some((f) => overlaps(f, box))) problems.push(`「${name}」蓋到人`);
    // 一起轉的字直接比原本的框，轉過以後的外框會變大、誤判
    const isHit = (o: TextItem) =>
      t.turn && o.turn && t.turn.rot === o.turn.rot && t.turn.x === o.turn.x && t.turn.y === o.turn.y
        ? overlaps(inset(t.box, 1), inset(o.box, 1))
        : overlaps(inset(box, 1), inset(textBounds(o), 1));
    if (texts.some((o, k) => k > i && isHit(o))) problems.push(`「${name}」和別的字疊在一起`);
    if (/[\uFFFD]/.test(name)) problems.push(`「${name}」有亂碼`);
  });
  return problems;
}

/** 裝飾擋到人或字就拿掉，擋到別的貼紙也只留先來的 */
function tidy(page: Page, shots: ShotInfo[]): Page {
  const photos = page.items.filter((i): i is PhotoItem => i.kind === 'photo');
  const taken = [
    ...photos.flatMap((p) => keepOnPage(shots[p.shot], p.framed)),
    ...page.items.filter((i): i is TextItem => i.kind === 'text').map(textBounds),
  ];
  const items = page.items.filter((item) => {
    if (item.kind !== 'art' || !item.isLoose) return true;
    if (!isWithin(item.box, PAGE, 40) || taken.some((t) => overlaps(t, item.box))) return false;
    taken.push(item.box);
    return true;
  });
  return { ...page, items };
}

// ============================================================================
// 畫，並且核對
// ============================================================================

/** 畫出來的照片和原圖逐點比對，回傳對不上的比例；撕裂、破圖、畫錯位置都會對不上 */
export function mismatch(c: Ctx, image: HTMLCanvasElement, { window, crop, rot }: Framed): number {
  const size = 48;
  // 自己算每一格的平均色：交給瀏覽器縮圖的話，差半個像素就可能誤判
  const averages = (draw: (g: Ctx) => void) => {
    const g = newCanvas(window.w, window.h);
    draw(g);
    const { width, height } = g.canvas;
    const { data } = g.getImageData(0, 0, width, height);
    const sums = new Float64Array(size * size * 4);
    for (let y = 0; y < height; y++) {
      const row = Math.floor((y * size) / height) * size;
      for (let x = 0; x < width; x++) {
        const [from, to] = [(y * width + x) * 4, (row + Math.floor((x * size) / width)) * 4];
        for (let k = 0; k < 3; k++) sums[to + k] += data[from + k];
        sums[to + 3] += 1;
      }
    }
    return sums;
  };
  const want = averages((g) => g.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, window.w, window.h));
  const got = averages((g) => {
    // 把頁面上那一塊轉正
    g.translate(window.w / 2, window.h / 2);
    g.rotate(-rot);
    g.translate(-window.x - window.w / 2, -window.y - window.h / 2);
    g.drawImage(c.canvas, 0, 0);
  });
  let bad = 0;
  let all = 0;
  // 只比中間：邊緣可能被造型框切掉
  for (let y = size / 4; y < size * 0.75; y++) {
    for (let x = size / 4; x < size * 0.75; x++) {
      const i = (y * size + x) * 4;
      if (want[i + 3] === 0) continue;
      let diff = 0;
      for (let k = 0; k < 3; k++) diff += Math.abs(want[i + k] - got[i + k]) / want[i + 3];
      all += 1;
      if (diff > 80) bad += 1;
    }
  }
  return bad / all;
}

/** 63 張照片實測：畫對的最多 0.011（含極扁的全景照），撕裂、少一半、壓扁、沒畫的最少 0.153 */
const MISMATCH_LIMIT = 0.06;

function drawText(c: Ctx, t: TextItem) {
  c.save();
  if (t.turn) {
    c.translate(t.turn.x, t.turn.y);
    c.rotate(t.turn.rot);
    c.translate(-t.turn.x, -t.turn.y);
  }
  c.font = t.font.replace('SIZE', `${t.size}px`);
  c.textAlign = t.align;
  c.textBaseline = 'alphabetic';
  c.lineJoin = 'round';
  const pad = ((t.pen?.width ?? 0) + (t.bold ?? 0)) / 2;
  const x = t.align === 'left' ? t.box.x + pad : t.align === 'right' ? t.box.x + t.box.w - pad : t.box.x + t.box.w / 2;
  const each = (draw: (line: string, y: number) => void) =>
    t.lines.forEach((line, i) => draw(line, t.box.y + i * t.lineH + t.lineH / 2 + t.size * 0.36));
  if (t.pen) {
    c.strokeStyle = t.pen.color;
    c.lineWidth = t.pen.width;
    c.shadowColor = t.pen.glow ? t.pen.color : 'rgba(40,30,20,.3)';
    c.shadowBlur = t.pen.glow ?? 14;
    c.shadowOffsetY = t.pen.glow ? 0 : 5;
    each((line, y) => c.strokeText(line, x, y));
    c.shadowColor = 'transparent';
  }
  c.fillStyle = t.color;
  if (t.bold) {
    c.strokeStyle = t.color;
    c.lineWidth = t.bold;
    each((line, y) => c.strokeText(line, x, y));
  }
  each((line, y) => c.fillText(line, x, y));
  c.restore();
}

/** 畫一頁。照片對不上就重畫一次，還是不行就丟出錯誤，不把壞圖交出去 */
export function drawPage(c: Ctx, page: Page, shots: (ShotInfo & { image: HTMLCanvasElement })[]) {
  const problems = inspect(page, shots);
  // 排版的保證由測試把關；真的漏掉時留下線索，圖還是能用
  if (problems.length > 0) console.warn('拼貼檢查：', problems.join('；'));
  page.background(c);
  for (const item of page.items) {
    if (item.kind === 'text') drawText(c, item);
    else if (item.kind === 'art') item.draw(c);
    else {
      const { image } = shots[item.shot];
      const isRight = () => {
        drawPhoto(c, image, item.framed, item.mount);
        return mismatch(c, image, item.framed) < MISMATCH_LIMIT;
      };
      if (!isRight() && !isRight()) throw new Error(`第 ${item.shot + 1} 張照片畫不完整`);
    }
  }
}

// ============================================================================
// 缺字
// ============================================================================

const missing = new Map<string, boolean>();
/** 這台裝置沒有任何字體畫得出這個字嗎？和一定不存在的字比，長得一樣就是缺字方塊 */
function isMissing(char: string): boolean {
  const known = missing.get(char);
  if (known !== undefined) return known;
  const paint = (value: string) => {
    const c = newCanvas(40, 40);
    c.font = `28px ${SANS}`;
    c.textBaseline = 'middle';
    c.fillText(value, 4, 20);
    return c.getImageData(0, 0, 40, 40).data.join();
  };
  const result = paint(char) === paint('\u{10FFFE}');
  missing.set(char, result);
  return result;
}

/** 拿掉會變成方塊的字 */
export const drawable = (value: string) =>
  [...cleanText(value)].filter((ch) => ch === ' ' || ch === '　' || !isMissing(ch)).join('') || '未命名';
