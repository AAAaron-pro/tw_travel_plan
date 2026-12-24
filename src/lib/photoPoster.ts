/** 兩種用照片做的海報：巨字破框、銀白網點。只管畫圖，行程文字由 tripPoster 排 */
import { boxBlur, newCanvas, type CutPhoto, type Subject } from './cutout';

type Ctx = CanvasRenderingContext2D;
type RGB = [number, number, number];
interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 每次都畫出一樣的顆粒，重畫時圖才不會變 */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) | 0;
    return (s >>> 0) / 4294967296;
  };
}
const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 照片放大到蓋滿一塊；焦點盡量落在指定的位置 */
export function coverAt(photo: { width: number; height: number }, area: Area, focus: { from: [number, number]; to: [number, number] }) {
  const k = Math.max(area.w / photo.width, area.h / photo.height);
  const place = (start: number, room: number, size: number, from: number, to: number) =>
    Math.min(start, Math.max(start + room - size * k, to - from * k));
  return {
    k,
    x: place(area.x, area.w, photo.width, focus.from[0], focus.to[0]),
    y: place(area.y, area.h, photo.height, focus.from[1], focus.to[1]),
  };
}

// ============================================================================
// 巨字破框：暖白紙 → 裝著風景的大字 → 完整的主角
// ============================================================================

export const POSTER_INK = '#141210';
const PAPER = '#f8f4eb';
const POSTER_FONT = 'Anton,Impact,"Arial Narrow",sans-serif';

export function warmPaper(c: Ctx) {
  const { width: w, height: h } = c.canvas;
  c.fillStyle = PAPER;
  c.fillRect(0, 0, w, h);
  const next = random(7);
  const g = newCanvas(w / 2, h / 2);
  const grit = g.createImageData(g.canvas.width, g.canvas.height);
  for (let i = 0; i < grit.data.length; i += 4) {
    const v = next() * 255;
    grit.data.set([v, v * 0.97, v * 0.9, 9], i);
  }
  g.putImageData(grit, 0, 0);
  c.save();
  c.globalCompositeOperation = 'multiply';
  c.drawImage(g.canvas, 0, 0, w, h);
  c.strokeStyle = 'rgba(120,100,70,.05)';
  c.lineWidth = 1;
  for (let i = 0; i < 200; i++) {
    const [x, y, l, a] = [next() * w, next() * h, 6 + next() * 20, next() * 6.3];
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(x + Math.cos(a) * l * 0.6, y + Math.sin(a) * l * 0.2, x + Math.cos(a) * l, y + Math.sin(a) * l);
    c.stroke();
  }
  c.restore();
}

/** 底片顆粒；照片和字一起有顆粒，才像印在同一張紙上 */
function grain(c: Ctx, amount: number) {
  const { width, height } = c.canvas;
  const image = c.getImageData(0, 0, width, height);
  const p = image.data;
  const next = random(21);
  for (let i = 0; i < p.length; i += 4) {
    if (p[i + 3] === 0) continue;
    const light = (p[i] + p[i + 1] + p[i + 2]) / 765;
    const n = (next() + next() - 1) * amount * (1.15 - 0.5 * light);
    p[i] += n + 2 * (1 - light);
    p[i + 1] += n;
    p[i + 2] += n - 3 * light;
  }
  c.putImageData(image, 0, 0);
}

/** 一行字的每個字母：左緣、墨寬；高度另外拉齊，所以只管寬 */
function measureLine(c: Ctx, line: string) {
  c.font = `400 400px ${POSTER_FONT}`;
  const cap = c.measureText('H').actualBoundingBoxAscent;
  const glyphs = [...line].map((char) => {
    const m = c.measureText(char);
    if (char === ' ') return { char, left: 0, width: cap * 0.16, up: 0, tall: 1 };
    return {
      char,
      left: m.actualBoundingBoxLeft,
      width: m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
      up: m.actualBoundingBoxAscent,
      tall: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent,
    };
  });
  return { glyphs, ink: glyphs.reduce((n, g) => n + g.width, 0), cap };
}

/** 不變形時，每一行撐滿寬度會有多高 */
function naturalHeights(c: Ctx, lines: string[], w: number): number[] {
  const heights = lines.map((l) => {
    const { ink, cap } = measureLine(c, l);
    return (w / ink) * cap;
  });
  // 兩行差太多會像兩種字
  const low = Math.min(...heights);
  return heights.map((h) => Math.min(h, low * 1.6));
}

/** 字母貼著排、左右對齊，高度拉到剛好填滿 */
function drawWordBlock(c: Ctx, lines: string[], block: Area) {
  const gap = block.w * 0.009;
  const natural = naturalHeights(c, lines, block.w);
  const k = (block.h - gap * 1.2 * (lines.length - 1)) / natural.reduce((a, b) => a + b, 0);
  let y = block.y;
  lines.forEach((line, i) => {
    const h = natural[i] * k;
    const { glyphs, ink } = measureLine(c, line);
    const sx = (block.w - gap * (glyphs.length - 1)) / ink;
    let x = block.x;
    for (const g of glyphs) {
      c.save();
      c.translate(x + g.left * sx, y);
      c.scale(sx, h / g.tall);
      c.fillText(g.char, 0, g.up);
      c.restore();
      x += g.width * sx + gap;
    }
    y += h + gap * 1.2;
  });
}

/**
 * 主角和大字怎麼疊：頭要高出字的上緣，腳要踩出字的下緣。
 * 照片本來就切到的那一邊不能憑空長出來，改成對齊字塊的邊，看起來像故意裁的。
 */
export function breakoutLayout(size: { w: number; h: number }, cut: Subject['cut'], area: Area, wordH: number) {
  const across = cut.left && cut.right;
  const k = Math.min((across ? area.w : area.w * 0.84) / size.w, area.h / size.h);
  const [w, h] = [size.w * k, size.h * k];
  const rise = cut.top ? 0 : h * 0.22;
  const drop = cut.bottom ? 0 : h * 0.045;
  // 字最多拉高 1.6 倍；主角矮的時候字往下延伸，至少留得住字的樣子
  const blockH = Math.max(Math.min(h - rise - drop, wordH * 1.6), Math.min(wordH * 0.62, area.h * 0.5));
  const tall = h - rise - drop > blockH;
  const total = tall ? h : rise + blockH + drop;
  const top = area.y + (area.h - total) / 2;
  const block = { x: area.x, y: tall ? top + h - drop - blockH : top + rise, w: area.w, h: blockH };
  let x = area.x + (area.w - w) / 2;
  if (cut.left) x = area.x;
  else if (cut.right) x = area.x + area.w - w;
  return { k, x, y: top, block };
}

/** 主角原本站的地方用左右兩邊的風景補起來。大多會被前面的主角擋住，不必完美 */
export function sceneWithoutSubject({ image, subject }: CutPhoto): HTMLCanvasElement {
  if (!subject) return image;
  const c = newCanvas(image.width, image.height);
  c.drawImage(image, 0, 0);
  const pad = Math.round(Math.max(image.width, image.height) / 110);
  const s = subject.canvas;
  const x0 = Math.max(0, subject.x - pad);
  const y0 = Math.max(0, subject.y - pad);
  const w = Math.min(image.width, subject.x + s.width + pad) - x0;
  const h = Math.min(image.height, subject.y + s.height + pad) - y0;
  const m = newCanvas(w, h);
  m.drawImage(s, subject.x - x0, subject.y - y0);
  const alpha = m.getImageData(0, 0, w, h).data;
  // 往外多挖一圈，主角的影子和毛邊才不會留在字裡
  const wide = boxBlur(Float32Array.from({ length: w * h }, (_, i) => (alpha[i * 4 + 3] > 8 ? 1 : 0)), w, h, pad);
  const hole = (x: number, y: number) => x >= x0 && x < x0 + w && wide[(y - y0) * w + x - x0] > 0;
  const picture = c.getImageData(0, y0, image.width, h);
  const from = new Uint8ClampedArray(picture.data);
  const W = image.width;
  let lastFilled = -1;
  for (let row = 0; row < h; row++) {
    const y = row + y0;
    let whole = false;
    for (let x = x0; x < x0 + w; x++) {
      if (!hole(x, y)) continue;
      const a = x;
      while (x < x0 + w && hole(x, y)) x += 1;
      const [hasLeft, hasRight] = [a > 0, x < W];
      if (!hasLeft && !hasRight) {
        whole = true;
        break;
      }
      // 從兩邊往內鏡射，中間交會的地方慢慢混過去
      for (let q = a; q < x; q++) {
        const pick = (at: number, edge: number) => (at >= 0 && at < W && !hole(at, y) ? at : edge);
        const left = pick(2 * a - 1 - q, a - 1);
        const right = pick(2 * x - q, x);
        const t = !hasLeft ? 1 : !hasRight ? 0 : smooth(0.2, 0.8, (q - a) / (x - a));
        for (let k = 0; k < 3; k++) {
          const l = hasLeft ? from[(row * W + left) * 4 + k] : 0;
          const r = hasRight ? from[(row * W + right) * 4 + k] : 0;
          picture.data[(row * W + q) * 4 + k] = l * (1 - t) + r * t;
        }
      }
    }
    // 整排都是主角，沿用上一排
    if (whole && lastFilled >= 0) picture.data.copyWithin(row * W * 4, lastFilled * W * 4, (lastFilled + 1) * W * 4);
    else if (!whole) lastFilled = row;
  }
  // 每一排各補各的會有橫紋，補過的地方抹勻
  for (let k = 0; k < 3; k++) {
    const patch = Float32Array.from({ length: w * h }, (_, i) => picture.data[(Math.floor(i / w) * W + x0 + (i % w)) * 4 + k]);
    const even = boxBlur(patch, w, h, pad);
    for (let i = 0; i < even.length; i++) if (wide[i] > 0) picture.data[(Math.floor(i / w) * W + x0 + (i % w)) * 4 + k] = even[i];
  }
  c.putImageData(picture, 0, y0);
  return c.canvas;
}

/** 雪景、白沙灘填進字裡會和白紙混在一起：平均太亮就壓暗，最亮的地方也留一點灰 */
function deepenPale(c: Ctx) {
  const { width, height } = c.canvas;
  const image = c.getImageData(0, 0, width, height);
  const p = image.data;
  let [sum, n] = [0, 0];
  for (let i = 0; i < p.length; i += 16) {
    if (p[i + 3] < 128) continue;
    sum += p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114;
    n += 1;
  }
  const mean = sum / (n || 1) / 255;
  if (mean < 0.62) return;
  const gamma = Math.log(0.54) / Math.log(Math.min(0.97, mean));
  const curve = Uint8ClampedArray.from({ length: 256 }, (_, v) => 225 * (v / 255) ** gamma);
  for (let i = 0; i < p.length; i++) if (i % 4 !== 3) p[i] = curve[p[i]];
  c.putImageData(image, 0, 0);
}

/** 畫在 area 裡面：大字裝風景，主角疊在最前面。沒有主角時只有裝著照片的大字 */
export function drawBreakout(c: Ctx, photo: CutPhoto, lines: string[], area: Area) {
  const { width: W, height: H } = c.canvas;
  const word = newCanvas(W, H);
  const wordH = naturalHeights(word, lines, area.w).reduce((a, b) => a + b, 0);
  const { image, subject } = photo;
  const size = subject && { w: subject.box.x1 - subject.box.x0, h: subject.box.y1 - subject.box.y0 };
  const h = Math.min(area.h * 0.9, wordH * 1.5);
  const fit = subject && size ? breakoutLayout(size, subject.cut, area, wordH) : undefined;
  const block = fit?.block ?? { x: area.x, y: area.y + (area.h - h) / 2, w: area.w, h };

  word.fillStyle = '#000';
  drawWordBlock(word, lines, block);
  word.globalCompositeOperation = 'source-in';
  const scene = sceneWithoutSubject(photo);
  const middle: [number, number] = subject
    ? [(subject.box.x0 + subject.box.x1) / 2, (subject.box.y0 + subject.box.y1) / 2]
    : [image.width / 2, image.height / 2];
  const to: [number, number] =
    fit && size ? [fit.x + (size.w * fit.k) / 2, fit.y + (size.h * fit.k) / 2] : [W / 2, block.y + block.h / 2];
  const at = coverAt(scene, block, { from: middle, to });
  word.drawImage(scene, at.x, at.y, scene.width * at.k, scene.height * at.k);
  word.globalCompositeOperation = 'source-over';
  deepenPale(word);
  grain(word, 20);
  c.drawImage(word.canvas, 0, 0);
  if (!subject || !fit || !size) return;

  const [left, top] = [fit.x - subject.box.x0 * fit.k, fit.y - subject.box.y0 * fit.k];
  if (!subject.cut.bottom) {
    const [f0, f1] = subject.foot.map((v) => left + v * fit.k);
    const floor = top + subject.box.y1 * fit.k;
    for (const [r, tall, dark] of [[(f1 - f0) * 0.62, 9, 0.5], [(f1 - f0) * 0.95, 12, 0.2]]) {
      c.save();
      c.translate((f0 + f1) / 2, floor - 2);
      c.scale(1, tall / r);
      const shade = c.createRadialGradient(0, 0, 0, 0, 0, r);
      shade.addColorStop(0, `rgba(30,24,18,${dark})`);
      shade.addColorStop(0.55, `rgba(30,24,18,${dark * 0.38})`);
      shade.addColorStop(1, 'rgba(30,24,18,0)');
      c.fillStyle = shade;
      c.beginPath();
      c.arc(0, 0, r, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
  }
  const front = newCanvas(W, H);
  // 被照片切到的邊剪在字塊的邊線上
  front.beginPath();
  const edge = {
    x0: subject.cut.left ? block.x : 0,
    y0: subject.cut.top ? block.y : 0,
    x1: subject.cut.right ? block.x + block.w : W,
    y1: subject.cut.bottom ? block.y + block.h : H,
  };
  front.rect(edge.x0, edge.y0, edge.x1 - edge.x0, edge.y1 - edge.y0);
  front.clip();
  front.drawImage(subject.canvas, left + subject.x * fit.k, top + subject.y * fit.k, subject.canvas.width * fit.k, subject.canvas.height * fit.k);
  grain(front, 13);
  c.drawImage(front.canvas, 0, 0);
}

// ============================================================================
// 銀白網點：照片用四色網點印在銀白紙上，大字夾在風景和主角中間
// ============================================================================

export const SILVER_FONT = '"Playfair Display","Times New Roman",serif';
/** 青、洋紅、黃、黑四個網版：角度、錯位、墨色。輕微錯位才有印刷的味道 */
const SCREENS: { angle: number; dx: number; dy: number; ink: RGB }[] = [
  { angle: 15, dx: 1.5, dy: 0, ink: [0, 158, 214] },
  { angle: 75, dx: -1.5, dy: 1, ink: [222, 32, 116] },
  { angle: 0, dx: 0, dy: -1.5, ink: [250, 214, 36] },
  { angle: 45, dx: 0, dy: 0, ink: [34, 32, 36] },
];
const CELL = 6;

export interface SilverInks {
  word: RGB;
  text: string;
}

function hueOf(r: number, g: number, b: number) {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: max / 255 };
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const l = (max + min) / 510;
  return { h: h * 60, s: d / 255 / (1 - Math.abs(2 * l - 1)), l };
}
function fromHsl(h: number, s: number, l: number): RGB {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/** 從照片挑最有份量的顏色當大字，再調到夠深、看得清楚；黑白照片就用墨灰 */
export function pickInks(pixels: ArrayLike<number>): SilverInks {
  const bins = Array.from({ length: 24 }, () => ({ weight: 0, x: 0, y: 0, s: 0 }));
  for (let i = 0; i < pixels.length; i += 4) {
    const { h, s, l } = hueOf(pixels[i], pixels[i + 1], pixels[i + 2]);
    if (l < 0.08 || l > 0.9 || s < 0.12) continue;
    // 太亮的多半是天空，份量放輕
    const weight = s * (l > 0.6 ? 0.35 : 1);
    const bin = bins[Math.floor(h / 15) % 24];
    bin.weight += weight;
    bin.x += Math.cos((h * Math.PI) / 180) * weight;
    bin.y += Math.sin((h * Math.PI) / 180) * weight;
    bin.s += s * weight;
  }
  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  if (best.weight < pixels.length / 4 / 100) return { word: [62, 68, 76], text: '#23272c' };
  const h = ((Math.atan2(best.y, best.x) * 180) / Math.PI + 360) % 360;
  const s = Math.min(0.62, Math.max(0.38, best.s / best.weight));
  return { word: fromHsl(h, s, 0.31), text: `rgb(${fromHsl(h, s * 0.85, 0.15).join(',')})` };
}

export const inksOf = ({ image }: CutPhoto): SilverInks => {
  const c = newCanvas(80, 80);
  c.drawImage(image, 0, 0, 80, 80);
  return pickInks(c.getImageData(0, 0, 80, 80).data);
};

/**
 * 照片怎麼放：照片下緣貼齊或超出頁尾、左右蓋滿，主角的頭落在 top 附近。
 * 主角太大或照片太窄時以蓋滿為準，頭的位置不變，多的從頁尾裁掉。
 */
export function silverLayout(photo: { width: number; height: number }, box: Subject['box'] | undefined, page: Area, top: number) {
  const { width: pw, height: ph } = photo;
  const b = box ?? { x0: 0, x1: pw, y0: 0, y1: ph };
  const bottom = page.y + page.h;
  const wide = box ? (page.w * 0.34) / (b.x1 - b.x0) : 0;
  const k = Math.max(page.w / pw, (bottom - top) / (ph - b.y0), Math.min(wide, (bottom - top) / (b.y1 - b.y0)));
  const x = Math.min(page.x, Math.max(page.x + page.w - pw * k, page.x + page.w / 2 - ((b.x0 + b.x1) / 2) * k));
  return { k, x, y: Math.max(top - b.y0 * k, bottom - ph * k) };
}

/** 兩層柔和的亂數，讓照片淡出的邊緣不整齊 */
function cloud(seed: number) {
  const next = random(seed);
  const n = 64;
  const grid = Float32Array.from({ length: n * n }, () => next());
  return (x: number, y: number) => {
    const [xi, yi] = [Math.floor(x), Math.floor(y)];
    const [s, t] = [smooth(0, 1, x - xi), smooth(0, 1, y - yi)];
    const at = (a: number, b: number) => grid[(b & 63) * n + (a & 63)];
    return (at(xi, yi) * (1 - s) + at(xi + 1, yi) * s) * (1 - t) + (at(xi, yi + 1) * (1 - s) + at(xi + 1, yi + 1) * s) * t;
  };
}

interface SilverOptions {
  photo: CutPhoto;
  inks: SilverInks;
  /** 主角的頭落在哪裡；照片從這附近往上淡出 */
  top: number;
  /** 夾在風景和主角中間的大字，y 是字的上緣 */
  word?: { text: string; x: number; y: number; w: number; maxH: number };
}

/** 把整頁畫成銀白紙上的四色印刷 */
export function drawSilver(c: Ctx, { photo, inks, top, word }: SilverOptions) {
  const { width: W, height: H } = c.canvas;
  const { image, subject } = photo;
  const at = silverLayout(image, subject?.box, { x: 0, y: 0, w: W, h: H }, top);
  const layer = (draw: (g: Ctx) => void) => {
    const g = newCanvas(W, H);
    draw(g);
    return g.getImageData(0, 0, W, H).data;
  };
  const scene = layer((g) => {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    g.drawImage(image, at.x, at.y, image.width * at.k, image.height * at.k);
  });
  // 亮的地方（天空）淡得比較早，暗的地方（地面、山）留得比較高
  const light = layer((g) => {
    const s = newCanvas(W / 30, H / 30);
    s.fillStyle = '#fff';
    s.fillRect(0, 0, W, H);
    s.drawImage(image, at.x / 30, at.y / 30, (image.width * at.k) / 30, (image.height * at.k) / 30);
    g.drawImage(s.canvas, 0, 0, W, H);
  });
  const front = layer((g) => {
    if (subject) {
      const k = at.k;
      g.drawImage(subject.canvas, at.x + subject.x * k, at.y + subject.y * k, subject.canvas.width * k, subject.canvas.height * k);
    }
  });
  let fadeFrom = top + 40;
  const letters = layer((g) => {
    if (!word) return;
    g.font = `900 400px ${SILVER_FONT}`;
    const m = g.measureText(word.text);
    const [wide, tall] = [m.actualBoundingBoxLeft + m.actualBoundingBoxRight, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent];
    const k = Math.min(word.w / wide, word.maxH / tall);
    // 字後面的風景要淡，字才讀得清楚；過了字才慢慢印滿
    fadeFrom = Math.max(fadeFrom, word.y + tall * k * 0.45);
    g.translate(word.x + (word.w - wide * k) / 2 + m.actualBoundingBoxLeft * k, word.y + m.actualBoundingBoxAscent * k);
    g.scale(k, k);
    g.fillText(word.text, 0, 0);
  });

  const out = c.createImageData(W, H);
  const o = out.data;
  const mist = cloud(5);
  const next = random(3);
  const wordInk = inks.word.map((v) => 1 - v / 255);
  const screens = SCREENS.map((s) => ({
    ...s,
    cos: Math.cos((s.angle * Math.PI) / 180) / CELL,
    sin: Math.sin((s.angle * Math.PI) / 180) / CELL,
    keep: s.ink.map((v) => 1 - v / 255),
  }));
  // 照片稍微提亮、暗部打開，印成網點才不會糊成一片
  const tone = Uint8ClampedArray.from({ length: 256 }, (_, v) => 255 * Math.min(1, v / 235) ** 0.87);
  // 照片上緣一定要落在淡出的範圍外，不能看到一條硬邊
  const start = Math.max(fadeFrom, at.y + 10);
  const q = [0, 0, 0];
  const ink = [0, 0, 0, 0];
  for (let y = 0, i = 0; y < H; y++) {
    const sheen = 236 + 8 * Math.sin(y / (H * 0.42));
    for (let x = 0; x < W; x++, i += 4) {
      const paper = sheen + (next() - 0.5) * 5;
      let alpha = front[i + 3] / 255;
      // 頭在照片外面的主角跟著風景淡出，不留一刀切平的頭頂
      if (subject?.cut.top) alpha *= smooth(at.y, at.y + 150, y);
      const lettered = (letters[i + 3] / 255) * 0.94;
      let printed = 0;
      if (y > at.y) {
        const rough = (mist(x / 158, y / 90) - 0.5) * 120 + (mist(x / 45 + 9, y / 33) - 0.5) * 44;
        const bright = smooth(110, 200, light[i] * 0.3 + light[i + 1] * 0.59 + light[i + 2] * 0.11);
        printed = smooth(start + bright * 60, start + 190 + bright * 260, y + rough * (0.5 + bright * 0.5));
        // 頁尾一定要印滿，不然像沒印完
        printed = Math.max(printed, smooth(H - 330, H - 120, y));
      }
      if (printed === 0 && alpha === 0 && lettered === 0) {
        o[i] = paper;
        o[i + 1] = paper + 1;
        o[i + 2] = paper + 3;
        o[i + 3] = 255;
        continue;
      }
      for (let k = 0; k < 3; k++) {
        let v = (1 - tone[scene[i + k]] / 255) * printed;
        v = v * (1 - lettered) + wordInk[k] * lettered;
        q[k] = v * (1 - alpha) + (1 - tone[front[i + k]] / 255) * alpha;
      }
      const low = Math.min(q[0], q[1], q[2]);
      const black = low * low * 0.5;
      ink[0] = (q[0] - black) / (1 - black + 1e-6);
      ink[1] = (q[1] - black) / (1 - black + 1e-6);
      ink[2] = (q[2] - black) / (1 - black + 1e-6);
      ink[3] = black;
      let [r, g, b] = [1, 1, 1];
      for (let k = 0; k < 4; k++) {
        const v = ink[k] * 0.9;
        if (v < 0.012) continue;
        const s = screens[k];
        const [px, py] = [x + s.dx, y + s.dy];
        let u = px * s.cos + py * s.sin;
        let w = py * s.cos - px * s.sin;
        u -= Math.round(u);
        w -= Math.round(w);
        // 墨越多，點越大
        const radius = Math.sqrt(Math.min(v, 1) / Math.PI) * (1 + 0.12 * Math.max(0, v - 0.6));
        const cover = Math.min(1, Math.max(0, ((radius - Math.sqrt(u * u + w * w)) * CELL) / 1.3 + 0.5));
        r *= 1 - cover * s.keep[0];
        g *= 1 - cover * s.keep[1];
        b *= 1 - cover * s.keep[2];
      }
      // 網點混一點連續調，臉和招牌才認得出來
      o[i] = paper * (r * 0.66 + (1 - q[0]) * 0.34);
      o[i + 1] = (paper + 1) * (g * 0.66 + (1 - q[1]) * 0.34);
      o[i + 2] = (paper + 3) * (b * 0.66 + (1 - q[2]) * 0.34);
      o[i + 3] = 255;
    }
  }
  c.putImageData(out, 0, 0);
}
