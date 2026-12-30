/**
 * 拼貼引擎的排版核心：只算位置，不畫圖。
 * 三條規則由算法保證，不靠運氣：
 * 1. 照片只等比縮放，不變形；每張至少留下三分之二的畫面（有造型的框至少一半）。
 * 2. 偵測到的臉和主要人物一定整個在框裡；放不進去就換框、縮框，最後整張照片放進去。
 * 3. 照片、文字、貼紙都不超出頁面。
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Point = [number, number];

/** 一張照片的大小，和一定要留住的地方（臉、主要的人），都用原圖的像素 */
export interface ShotInfo {
  width: number;
  height: number;
  keep: Rect[];
}

export const SHAPES = ['rect', 'round', 'arch', 'wave', 'circle', 'flower', 'heart'] as const;
export type Shape = (typeof SHAPES)[number];

export interface Framed {
  /** 照片畫在頁面的哪裡（旋轉以中心為準） */
  window: Rect;
  /** 從原圖取哪一塊；長寬比和 window 一樣，所以不會變形 */
  crop: Rect;
  shape: Shape;
  /** 弧度 */
  rot: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ============================================================================
// 框的形狀：畫圖和檢查用同一組點，看到的就是檢查過的
// ============================================================================

/** 圍成形狀的點，座標 0–1 */
export function outline(shape: Shape, w: number, h: number): Point[] {
  const around = (n: number, at: (a: number) => Point) => Array.from({ length: n }, (_, i) => at((i / n) * Math.PI * 2));
  const corner = (r: number, kind: 'all' | 'top') => {
    const [rx, ry] = [Math.min(0.5, r / w), Math.min(0.5, r / h)];
    const arc = (cx: number, cy: number, from: number): Point[] =>
      Array.from({ length: 13 }, (_, i) => {
        const a = from + (i / 12) * (Math.PI / 2);
        return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
      });
    return [
      ...arc(rx, ry, Math.PI),
      ...arc(1 - rx, ry, Math.PI * 1.5),
      ...(kind === 'all' ? [...arc(1 - rx, 1 - ry, 0), ...arc(rx, 1 - ry, Math.PI / 2)] : ([[1, 1], [0, 1]] as Point[])),
    ];
  };
  switch (shape) {
    case 'rect':
      return [[0, 0], [1, 0], [1, 1], [0, 1]];
    case 'round':
      return corner(Math.min(w, h) * 0.09, 'all');
    case 'arch':
      return corner(w / 2, 'top');
    case 'circle':
      return around(96, (a) => [0.5 + Math.cos(a) / 2, 0.5 + Math.sin(a) / 2]);
    case 'flower':
      return around(240, (a) => {
        const r = 0.465 + 0.035 * Math.cos(a * 12);
        return [0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r];
      });
    case 'wave': {
      // 四邊波浪；波數取整數，四個角才接得起來
      const depth = Math.min(w, h) * 0.022;
      const [nx, ny] = [Math.max(3, Math.round(w / 62)), Math.max(3, Math.round(h / 62))];
      const [dx, dy] = [depth / w, depth / h];
      const swing = (t: number, n: number) => 1 - Math.cos(t * n * Math.PI * 2);
      const steps = (n: number) => Array.from({ length: n * 10 }, (_, i) => i / (n * 10));
      return [
        ...steps(nx).map((t): Point => [dx + t * (1 - 2 * dx), dy * (1 - swing(t, nx) / 2)]),
        ...steps(ny).map((t): Point => [1 - dx * (1 - swing(t, ny) / 2), dy + t * (1 - 2 * dy)]),
        ...steps(nx).map((t): Point => [1 - dx - t * (1 - 2 * dx), 1 - dy * (1 - swing(t, nx) / 2)]),
        ...steps(ny).map((t): Point => [dx * (1 - swing(t, ny) / 2), 1 - dy - t * (1 - 2 * dy)]),
      ];
    }
    case 'heart': {
      const raw = around(180, (a) => [
        16 * Math.sin(a) ** 3,
        -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)),
      ]);
      const [x0, x1] = [Math.min(...raw.map((p) => p[0])), Math.max(...raw.map((p) => p[0]))];
      const [y0, y1] = [Math.min(...raw.map((p) => p[1])), Math.max(...raw.map((p) => p[1]))];
      return raw.map(([x, y]) => [(x - x0) / (x1 - x0), (y - y0) / (y1 - y0)]);
    }
  }
}

function isInside([x, y]: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [[xi, yi], [xj, yj]] = [poly[i], poly[j]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const polygonArea = (poly: Point[]) =>
  Math.abs(poly.reduce((sum, [x, y], i) => {
    const [nx, ny] = poly[(i + 1) % poly.length];
    return sum + x * ny - nx * y;
  }, 0)) / 2;

/** 臉和人都不是方的，用內接橢圓的一圈點檢查有沒有整個在框裡 */
const ring = (f: Rect): Point[] =>
  Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2;
    return [f.x + f.w / 2 + (Math.cos(a) * f.w) / 2, f.y + f.h / 2 + (Math.sin(a) * f.h) / 2];
  });

export function keepShows(shot: ShotInfo, { crop, shape, window }: Framed): boolean {
  if (shot.keep.length === 0) return true;
  const poly = outline(shape, window.w, window.h);
  // 直角框直接比邊界：點剛好在邊上時，多邊形算法會誤判
  return shot.keep.flatMap(ring).every(([x, y]) => {
    const [u, v] = [(x - crop.x) / crop.w, (y - crop.y) / crop.h];
    if (u < -1e-6 || v < -1e-6 || u > 1 + 1e-6 || v > 1 + 1e-6) return false;
    return shape === 'rect' || isInside([clamp(u, 0.001, 0.999), clamp(v, 0.001, 0.999)], poly);
  });
}

/** 看得到原圖的幾成 */
export const shown = (shot: ShotInfo, { crop, shape, window }: Framed) =>
  ((crop.w * crop.h) / (shot.width * shot.height)) * polygonArea(outline(shape, window.w, window.h));

// ============================================================================
// 把照片放進一格
// ============================================================================

/** 直角類的框至少留三分之二：3:2 的照片剛好能放進正方形 */
export const KEEP = 2 / 3;
/** 有造型的框本來就會少掉四角 */
export const KEEP_SHAPED = 0.5;
export const isShaped = (shape: Shape) => shape === 'circle' || shape === 'flower' || shape === 'heart' || shape === 'arch';
/** 照片最多放大幾倍，再大就糊了 */
const MAX_ZOOM = 2.2;

function cropTo({ width, height, keep }: ShotInfo, aspect: number): Rect {
  const w = Math.min(width, height * aspect);
  const h = w / aspect;
  /** 一個方向上從哪裡開始取：要留的東西放在 at 的位置，而且盡量整個都在裡面 */
  const start = (full: number, size: number, from: number[], to: number[], at: number) => {
    if (from.length === 0) return (full - size) * at;
    const [lo, hi] = [Math.min(...from), Math.max(...to)];
    const wanted = (lo + hi) / 2 - size * at;
    return clamp(hi - lo <= size ? clamp(wanted, hi - size, lo) : wanted, 0, full - size);
  };
  return {
    x: start(width, w, keep.map((k) => k.x), keep.map((k) => k.x + k.w), 0.5),
    // 稍微偏上：直拍的主角多半在上半部
    y: start(height, h, keep.map((k) => k.y), keep.map((k) => k.y + k.h), 0.46),
    w,
    h,
  };
}

/** 轉了角度還放得進 slot 的最大框 */
function fitInside(slot: Rect, aspect: number, rot: number, maxW: number): Rect {
  const [cos, sin] = [Math.abs(Math.cos(rot)), Math.abs(Math.sin(rot))];
  const w = Math.min(maxW, slot.w / (cos + sin / aspect), slot.h / (sin + cos / aspect));
  const h = w / aspect;
  return { x: slot.x + (slot.w - w) / 2, y: slot.y + (slot.h - h) / 2, w, h };
}

/**
 * 把一張照片放進一格。想要的形狀放不下人，就換直角框；
 * 還是放不下，就讓框的比例越來越接近照片，最後等於整張照片。
 */
export function frame(shot: ShotInfo, slot: Rect, wanted: Shape = 'rect', rot = 0): Framed {
  const own = shot.width / shot.height;
  const attempt = (shape: Shape, keep: number): Framed => {
    // 圓形、花形、心形要接近正方才好看；拱形要直的
    const target = shape === 'arch' ? Math.min(slot.w / slot.h, 0.8) : isShaped(shape) ? 1 : slot.w / slot.h;
    const limit = clamp(target, own * keep, own / keep);
    // 直角框只差一點點就填滿的話就填滿，邊才會對齊
    const aspect = shape === 'rect' && keep < 1 && Math.abs(target / limit - 1) < 0.05 ? target : limit;
    const crop = cropTo(shot, aspect);
    return { window: fitInside(slot, aspect, rot, crop.w * MAX_ZOOM), crop, shape, rot };
  };
  const plain = !isShaped(wanted) ? wanted : wanted === 'arch' || wanted === 'heart' ? 'round' : 'wave';
  const usual = [KEEP, 0.75, 0.85, 0.93, 1].map((keep) => attempt(plain, keep)).find((f) => keepShows(shot, f));
  if (isShaped(wanted)) {
    const shaped = attempt(wanted, 0.64);
    const { w, h } = shaped.window;
    const isPretty = wanted === 'arch' ? w / h < 1 : w / h > 0.9 && w / h < 1.12;
    // 扁格子放圓框會變得很小，不如用直的
    const isBig = !usual || w * h > 0.55 * usual.window.w * usual.window.h;
    if (isPretty && isBig && shown(shot, shaped) >= KEEP_SHAPED && keepShows(shot, shaped)) return shaped;
  }
  if (usual) return usual;
  // 整張照片、直角框：什麼都不會切到
  return attempt('rect', 1);
}

/** 旋轉後在頁面上的範圍 */
export function bounds({ window: { x, y, w, h }, rot }: Pick<Framed, 'window' | 'rot'>): Rect {
  const [cos, sin] = [Math.abs(Math.cos(rot)), Math.abs(Math.sin(rot))];
  const [bw, bh] = [w * cos + h * sin, w * sin + h * cos];
  return { x: x + w / 2 - bw / 2, y: y + h / 2 - bh / 2, w: bw, h: bh };
}

/** 頁面上的臉和人在哪裡；貼紙和膠帶要閃開 */
export const keepOnPage = (shot: ShotInfo, { window, crop, rot }: Framed): Rect[] =>
  shot.keep.map((f) => {
    const k = window.w / crop.w;
    const [dx, dy] = [(f.x + f.w / 2 - crop.x) * k - window.w / 2, (f.y + f.h / 2 - crop.y) * k - window.h / 2];
    // 照片最多只斜幾度，外框放大一點點就包得住
    const [w, h] = [(f.w + Math.abs(Math.sin(rot)) * f.h) * k, (f.h + Math.abs(Math.sin(rot)) * f.w) * k];
    return {
      x: window.x + window.w / 2 + dx * Math.cos(rot) - dy * Math.sin(rot) - w / 2,
      y: window.y + window.h / 2 + dx * Math.sin(rot) + dy * Math.cos(rot) - h / 2,
      w,
      h,
    };
  });

export const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const isWithin = (inner: Rect, outer: Rect, slack = 0.5) =>
  inner.x >= outer.x - slack &&
  inner.y >= outer.y - slack &&
  inner.x + inner.w <= outer.x + outer.w + slack &&
  inner.y + inner.h <= outer.y + outer.h + slack;

// ============================================================================
// 分格
// ============================================================================

/** 一到六格各有哪些排法，每個數字是那一排幾格 */
const ARRANGEMENTS: number[][][] = [
  [[1]],
  [[1, 1], [2]],
  [[1, 2], [2, 1], [1, 1, 1], [3]],
  [[2, 2], [1, 1, 1, 1], [1, 2, 1]],
  [[2, 2, 1], [1, 2, 2], [2, 1, 2], [3, 2], [2, 3]],
  [[2, 2, 2], [3, 3]],
];

/** 一格裡放什麼；pad 是照片以外要留的寬和高（白邊、說明的字） */
export interface CellNeed {
  shot: ShotInfo;
  pad: Point;
}

/**
 * 每一種分格都排排看，挑照片露出最多的那種。
 * 每排先平分高度，再把用不到的高度讓給還能長大的那幾排，最後剩下的平均留白。
 */
export function arrange(cells: CellNeed[], area: Rect, gap: number): Rect[] {
  const options = ARRANGEMENTS[clamp(cells.length, 1, ARRANGEMENTS.length) - 1];
  const layouts = options.map((counts) => {
    const starts = counts.map((_, r) => counts.slice(0, r).reduce((a, b) => a + b, 0));
    const widths = counts.map((n) => (area.w - gap * (n - 1)) / n);
    const free = area.h - gap * (counts.length - 1);
    const photo = ({ shot, pad }: CellNeed, w: number, h: number) =>
      frame(shot, { x: 0, y: 0, w: w - pad[0], h: Math.max(1, h - pad[1]) }).window;
    let heights = counts.map(() => free / counts.length);
    const needs = () =>
      heights.map((h, r) => Math.max(...cells.slice(starts[r], starts[r] + counts[r]).map((c) => photo(c, widths[r], h).h + c.pad[1])));
    for (let round = 0; round < 5; round++) {
      const need = needs();
      const hungry = need.map((n, r) => heights[r] - n < 1);
      const spare = heights.reduce((sum, h, r) => sum + h - need[r], 0);
      const eaters = hungry.filter(Boolean).length;
      heights = need.map((n, r) => n + (hungry[r] ? spare / eaters : 0));
      if (spare < 1 || eaters === 0) break;
    }
    heights = needs();
    const blank = Math.max(0, (free - heights.reduce((a, b) => a + b, 0)) / (counts.length + 1));
    const rects = cells.map((_, i): Rect => {
      const r = starts.findLastIndex((s) => s <= i);
      const above = heights.slice(0, r).reduce((a, b) => a + b, 0);
      return { x: area.x + (i - starts[r]) * (widths[r] + gap), y: area.y + blank * (r + 1) + above + gap * r, w: widths[r], h: heights[r] };
    });
    const sizes = cells.map((c, i) => {
      const { w, h } = photo(c, rects[i].w, rects[i].h);
      // 太扁或太窄的格子排不下字，也不好看
      if (rects[i].w < 200 || h < 90) return -area.w * area.h;
      return w * h;
    });
    return { rects, score: sizes.reduce((a, b) => a + b, 0) + 0.6 * cells.length * Math.min(...sizes) };
  });
  return layouts.reduce((a, b) => (b.score > a.score ? b : a)).rects;
}

// ============================================================================
// 文字
// ============================================================================

export type Measure = (text: string, size: number) => number;

/** 會變成亂碼的東西：控制字元、壞掉的半個字、看不見的符號 */
export function cleanText(value: string): string {
  return value
    .normalize('NFC')
    .replace(/[\p{C}\uFFFC\uFFFD\uFE00-\uFE0F]/gu, ' ')
    // 全形空白是故意留的間隔，不縮成半形
    .replace(/\s+/g, (gap) => (gap.includes('\u3000') ? '\u3000' : ' '))
    .trim();
}

/**
 * 把名字排進一塊寬高：先縮字，再換行；最小字還放不下才用「…」收尾。
 * 英文單字和數字不從中間斷開。
 */
export function wrap(value: string, maxW: number, maxLines: number, size: number, min: number, measure: Measure) {
  const units = value.match(/[A-Za-z0-9'&.:-]+|\s|[^\sA-Za-z0-9'&.:-]/gu) ?? [];
  const lay = (s: number): string[] | null => {
    const lines = [''];
    for (const unit of units) {
      const last = lines[lines.length - 1];
      if (measure(last + unit, s) <= maxW || last === '') lines[lines.length - 1] = last + unit;
      else if (unit.trim()) lines.push(unit);
      if (measure(lines[lines.length - 1], s) > maxW) return null;
    }
    const tidy = lines.map((l) => l.trim().replace(/^・|・$/g, ''));
    // 不讓最後一行只剩一個字
    return tidy.length > maxLines || (tidy.length > 1 && [...tidy[tidy.length - 1]].length === 1 && s > min) ? null : tidy;
  };
  for (let s = size; s >= min; s -= 1) {
    const lines = lay(s);
    if (lines) return { size: s, lines };
  }
  const chars = [...value];
  const lines: string[] = [];
  while (chars.length > 0 && lines.length < maxLines) {
    let current = '';
    while (chars.length > 0 && measure(current + chars[0], min) <= maxW) current += chars.shift();
    if (current === '') current = chars.shift() ?? '';
    lines.push(current.trim());
  }
  if (chars.length > 0) {
    let last = lines[lines.length - 1];
    while (last.length > 1 && measure(`${last}…`, min) > maxW) last = [...last].slice(0, -1).join('');
    lines[lines.length - 1] = `${last}…`;
  }
  return { size: min, lines };
}

// ============================================================================
// 照片放到哪一站
// ============================================================================

export interface StopSlot {
  /** 2026-12-11T10:15 */
  start: string;
}

/**
 * 自動分配每張照片到哪一站：照片有拍攝時間、又在旅程那幾天，就放到當時正在逛的那一站；
 * 其他的照順序平均分到還沒有照片的站。回傳每張照片對應第幾個 slot。
 */
export function placeByTime(takenAt: (string | undefined)[], slots: StopSlot[]): number[] {
  if (slots.length === 0) return takenAt.map(() => -1);
  const dates = new Set(slots.map((s) => s.start.slice(0, 10)));
  const placed = takenAt.map((t) => {
    if (!t || !dates.has(t.slice(0, 10))) return -1;
    const today = slots.flatMap((s, i) => (s.start.slice(0, 10) === t.slice(0, 10) ? [i] : []));
    // 正在逛的那站；在路上拍的算下一站之前剛離開的那站
    return [...today].reverse().find((i) => slots[i].start <= t) ?? today[0];
  });
  const taken = new Set(placed.filter((i) => i >= 0));
  const free = slots.map((_, i) => i).filter((i) => !taken.has(i));
  const rest = placed.flatMap((p, i) => (p < 0 ? [i] : []));
  const room = free.length > 0 ? free : slots.map((_, i) => i);
  rest.forEach((photo, k) => {
    // 照片比站少時平均散開，每天都有；比站多就繼續輪
    const at = rest.length <= room.length ? Math.floor((k * room.length) / rest.length) : k % room.length;
    placed[photo] = room[at];
  });
  return placed;
}

/** 只要哪段時間拍的；格式和拍攝時間一樣是 2027-01-13T10:20，頭尾都算 */
export interface TimeRange {
  from: string;
  to: string;
}

export interface PhotoPick {
  /** 挑中的是第幾張，照拍攝時間排 */
  picked: number[];
  /** 不在這段時間拍的張數 */
  outside: number;
  /** 沒有拍攝時間，不知道算不算的張數 */
  undated: number;
  /** 太多張而先沒放的張數 */
  extra: number;
}

/** 從一大疊照片裡挑出這段時間拍的；太多張時每一站輪流挑，才不會全擠在同一站 */
export function pickPhotos(takenAt: (string | undefined)[], slots: StopSlot[], range: TimeRange | null, max: number): PhotoPick {
  const all = takenAt.map((_, i) => i);
  const dated = all.filter((i) => takenAt[i]);
  const inside = range ? dated.filter((i) => takenAt[i]! >= range.from && takenAt[i]! <= range.to) : dated;
  const order = [...inside].sort((a, b) => takenAt[a]!.localeCompare(takenAt[b]!) || a - b);
  const pool = range ? order : [...order, ...all.filter((i) => !takenAt[i])];
  const counts = { outside: dated.length - inside.length, undated: range ? all.length - dated.length : 0, extra: Math.max(0, pool.length - max) };
  if (counts.extra === 0) return { picked: pool, ...counts };

  const places = placeByTime(pool.map((i) => takenAt[i]), slots);
  const groups = new Map<number, number[]>();
  pool.forEach((photo, k) => groups.set(places[k], [...(groups.get(places[k]) ?? []), photo]));
  const quota = new Map([...groups.keys()].map((key) => [key, 0]));
  for (let left = max; left > 0; ) {
    for (const [key, photos] of groups) {
      if (left > 0 && quota.get(key)! < photos.length) {
        quota.set(key, quota.get(key)! + 1);
        left--;
      }
    }
  }
  // 同一站裡平均挑，頭尾都有，連拍才不會全選到同一刻
  const chosen = new Set(
    [...groups].flatMap(([key, photos]) => {
      const n = quota.get(key)!;
      return Array.from({ length: n }, (_, k) => photos[Math.floor((k * photos.length) / n)]);
    }),
  );
  return { picked: pool.filter((i) => chosen.has(i)), ...counts };
}
