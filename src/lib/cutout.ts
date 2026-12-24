/**
 * 把照片裡的主角從背景剪下來。全程在使用者的裝置上算，照片不會送出去；
 * 模型是 Google MediaPipe 的 MagicTouch（Apache 2.0，約 6 MB），第一次用才下載。
 */
import type { InteractiveSegmenter } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';

/** 剪主角和找臉共用同一套工具 */
export const VISION_WASM = { wasmLoaderPath, wasmBinaryPath };
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite';
/** 照片長邊縮到這麼大再處理；主角會放大，太小會糊 */
const MAX_SIDE = 1600;

/** 點在照片的哪裡，左上角 0、右下角 1 */
export interface TapPoint {
  x: number;
  y: number;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Subject {
  /** 剪下來的主角，只留有東西的那一塊 */
  canvas: HTMLCanvasElement;
  /** 這一塊在原圖的左上角 */
  x: number;
  y: number;
  /** 主角在原圖的範圍 */
  box: Box;
  /** 主角被照片邊緣切到的那幾邊 */
  cut: { top: boolean; right: boolean; bottom: boolean; left: boolean };
  /** 腳邊在原圖的左右範圍，畫影子用 */
  foot: [number, number];
}

export interface CutPhoto {
  image: HTMLCanvasElement;
  /** 沒找到主角就沒有 */
  subject?: Subject;
}

// ============================================================================
// 遮罩運算
// ============================================================================

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 方框平均，邊緣只算有像素的部分 */
export function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const pass = (from: Float32Array, n: number, lines: number, step: number, stride: number) => {
    const to = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) {
      const o = l * stride;
      let sum = 0;
      for (let i = 0; i < Math.min(r, n); i++) sum += from[o + i * step];
      for (let i = 0; i < n; i++) {
        if (i + r < n) sum += from[o + (i + r) * step];
        if (i - r - 1 >= 0) sum -= from[o + (i - r - 1) * step];
        to[o + i * step] = sum / (Math.min(n - 1, i + r) - Math.max(0, i - r) + 1);
      }
    }
    return to;
  };
  return pass(pass(src, w, h, 1, w), h, w, w, 1);
}

/** 上下左右相連的像素算一塊 */
function regions(value: number, solid: Uint8Array, w: number, h: number) {
  const label = new Int32Array(solid.length).fill(-1);
  const size: number[] = [];
  const atEdge: boolean[] = [];
  const stack: number[] = [];
  const visit = (i: number, id: number) => {
    if (solid[i] !== value || label[i] >= 0) return;
    label[i] = id;
    size[id] += 1;
    stack.push(i);
  };
  for (let start = 0; start < solid.length; start++) {
    if (solid[start] !== value || label[start] >= 0) continue;
    const id = size.length;
    size.push(0);
    atEdge.push(false);
    visit(start, id);
    while (stack.length > 0) {
      const i = stack.pop()!;
      const x = i % w;
      if (x === 0 || x === w - 1 || i < w || i >= w * (h - 1)) atEdge[id] = true;
      if (x > 0) visit(i - 1, id);
      if (x < w - 1) visit(i + 1, id);
      if (i >= w) visit(i - w, id);
      if (i < w * (h - 1)) visit(i + w, id);
    }
  }
  return { label, size, atEdge };
}

/** 清完背景後剩下的零星碎片 */
function dropCrumbs(mask: Float32Array, w: number, h: number): Float32Array {
  const parts = regions(1, Uint8Array.from(mask, (v) => (v > 0.1 ? 1 : 0)), w, h);
  const biggest = parts.size.reduce((a, b) => Math.max(a, b), 0);
  return mask.map((m, i) => (parts.label[i] >= 0 && parts.size[parts.label[i]] >= biggest * 0.005 ? m : 0));
}

/** 模型的把握（0–255）整理成不透明度：零星小塊丟掉、主角身上的小洞補起來 */
export function tidyMask(sure: Uint8ClampedArray, w: number, h: number): Float32Array {
  const solid = Uint8Array.from(sure, (v) => (v > 127 ? 1 : 0));
  const parts = regions(1, solid, w, h);
  const biggest = parts.size.reduce((a, b) => Math.max(a, b), 0);
  const holes = regions(0, solid, w, h);
  const kept = new Float32Array(sure.length);
  const filled = (i: number) => holes.label[i] >= 0 && !holes.atEdge[holes.label[i]] && holes.size[holes.label[i]] < biggest * 0.02;
  for (let i = 0; i < kept.length; i++) kept[i] = solid[i] ? Number(parts.size[parts.label[i]] >= biggest * 0.04) : Number(filled(i));
  const near = boxBlur(kept, w, h, 4);
  return kept.map((k, i) => {
    if (near[i] === 0) return 0;
    if (k && !solid[i]) return 1;
    return clamp01((sure[i] / 255 - 0.3) / 0.4);
  });
}

/** 選得好不好：邊界清楚、沒有貼滿照片邊緣、不會太小。背景（天空、海面）會貼滿邊緣，分數就低 */
export function maskQuality(sure: Uint8ClampedArray, w: number, h: number): number {
  let [certain, any, edge] = [0, 0, 0];
  // 人像本來就會碰到照片下緣，碰到其他三邊的才可疑
  for (let i = 0; i < sure.length; i++) {
    if (sure[i] > 25) any += 1;
    if (sure[i] > 229) certain += 1;
    const x = i % w;
    if (sure[i] <= 127) continue;
    if (x === 0 || x === w - 1 || i < w) edge += 1;
    else if (i >= w * (h - 1)) edge += 0.3;
  }
  const area = certain / sure.length;
  const border = edge / (2 * (w + h));
  if (area < 0.008 || area > 0.75 || border > 0.45) return 0;
  return (certain / any) * (1 - border) * Math.min(1, area / 0.05);
}

/** 讓遮罩的邊緣貼著照片裡真正的輪廓走（guided filter） */
function snapToEdges(mask: Float32Array, grey: Float32Array, w: number, h: number, r: number): Float32Array {
  const blur = (a: Float32Array) => boxBlur(a, w, h, r);
  const [mI, mP] = [blur(grey), blur(mask)];
  const cov = blur(grey.map((g, i) => g * mask[i]));
  const vari = blur(grey.map((g) => g * g));
  const a = cov.map((v, i) => (v - mI[i] * mP[i]) / (vari[i] - mI[i] * mI[i] + 4e-4));
  const b = mP.map((v, i) => v - a[i] * mI[i]);
  const [mA, mB] = [blur(a), blur(b)];
  // 離邊緣遠的地方不必算，直接是 0 或 1
  return mask.map((_, i) => (mP[i] > 0.999 ? 1 : mP[i] < 0.001 ? 0 : clamp01((mA[i] * grey[i] + mB[i] - 0.08) / 0.84)));
}

/** 顏色分成 12×12×12 格 */
const LEVELS = 12;
const level = (v: number) => Math.min(LEVELS - 1, (v * LEVELS) >> 8);
const colourBin = (p: ArrayLike<number>, i: number) =>
  (level(p[i * 4]) * LEVELS + level(p[i * 4 + 1])) * LEVELS + level(p[i * 4 + 2]);

/** 相近的顏色也算一點，才不會剛好落在格線兩邊就當成不同色 */
function soften(count: Float32Array): Float32Array {
  let from = count;
  for (const step of [1, LEVELS, LEVELS * LEVELS]) {
    const to = new Float32Array(from.length);
    for (let i = 0; i < from.length; i++) {
      const at = Math.floor(i / step) % LEVELS;
      to[i] = from[i] * 0.5 + (at > 0 ? from[i - step] : from[i]) * 0.25 + (at < LEVELS - 1 ? from[i + step] : from[i]) * 0.25;
    }
    from = to;
  }
  return from;
}

/**
 * 模型常把欄杆間的天空、手臂和身體中間的海也算進主角。
 * 靠近邊緣、顏色在旁邊的背景很常見、主角身上卻少見的，就是背景；
 * 反過來，模型猶豫但顏色在背景找不到的，算主角。
 */
export function clearLeaks(mask: Float32Array, p: ArrayLike<number>, w: number, h: number, r: number): Float32Array {
  const near = boxBlur(mask, w, h, r);
  const deep = boxBlur(mask, w, h, r * 4);
  // 背景每個地方不一樣，切成小塊各自統計
  const tile = r * 6;
  const [cols, rows] = [Math.ceil(w / tile), Math.ceil(h / tile)];
  const tiles = Array.from({ length: cols * rows }, () => new Float32Array(LEVELS ** 3));
  const own = new Float32Array(LEVELS ** 3);
  let inner = 0;
  for (let i = 0; i < mask.length; i++) {
    if (near[i] > 0.999) {
      own[colourBin(p, i)] += 1;
      inner += 1;
    } else if (near[i] < 0.02) {
      tiles[Math.floor(Math.floor(i / w) / tile) * cols + Math.floor((i % w) / tile)][colourBin(p, i)] += 1;
    }
  }
  const subject = soften(own);
  const around = tiles.map((_, n) => {
    const sum = new Float32Array(LEVELS ** 3);
    let total = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const [cx, cy] = [(n % cols) + dx, Math.floor(n / cols) + dy];
        if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
        tiles[cy * cols + cx].forEach((v, k) => {
          sum[k] += v;
          total += v;
        });
      }
    }
    return { colours: soften(sum), total };
  });

  return mask.map((m, i) => {
    if (m === 0 || deep[i] > 0.999) return m;
    const { colours, total } = around[Math.floor(Math.floor(i / w) / tile) * cols + Math.floor((i % w) / tile)];
    if (total < tile * tile * 0.2) return m;
    const k = colourBin(p, i);
    const back = colours[k] / total;
    const alike = back / (back + subject[k] / (inner + 1) + 0.002);
    const kept = m * (1 - clamp01((alike - 0.75) / 0.15));
    return m > 0.35 && m < 0.95 ? kept + (1 - kept) * clamp01((0.2 - alike) / 0.15) : kept;
  });
}

/** 遮罩在哪裡有東西；都沒有就是 null */
export function maskBox(mask: ArrayLike<number>, w: number, h: number, above: number): Box | null {
  const b = { x0: w, y0: h, x1: 0, y1: 0 };
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (mask[i] <= above) continue;
      if (x < b.x0) b.x0 = x;
      if (x >= b.x1) b.x1 = x + 1;
      if (y < b.y0) b.y0 = y;
      b.y1 = y + 1;
    }
  }
  return b.x1 > b.x0 ? b : null;
}

// ============================================================================
// 剪下主角
// ============================================================================

export function newCanvas(w: number, h: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w);
  canvas.height = Math.round(h);
  const c = canvas.getContext('2d', { willReadFrequently: true });
  if (!c) throw new Error('這個瀏覽器不能畫圖');
  c.imageSmoothingQuality = 'high';
  return c;
}

function buildSubject(image: HTMLCanvasElement, sure: Uint8ClampedArray): Subject | undefined {
  const [W, H] = [image.width, image.height];
  const tidy = tidyMask(sure, W, H);
  const rough = maskBox(tidy, W, H, 0);
  if (!rough) return undefined;
  // 只處理主角附近，省時間
  const r = Math.max(4, Math.round(Math.max(W, H) / 200));
  const pad = r * 3;
  const [x, y] = [Math.max(0, rough.x0 - pad), Math.max(0, rough.y0 - pad)];
  const [w, h] = [Math.min(W, rough.x1 + pad) - x, Math.min(H, rough.y1 + pad) - y];
  const c = newCanvas(w, h);
  c.drawImage(image, -x, -y);
  const pixels = c.getImageData(0, 0, w, h);
  const p = pixels.data;
  const mask = new Float32Array(w * h);
  for (let row = 0; row < h; row++) mask.set(tidy.subarray((row + y) * W + x, (row + y) * W + x + w), row * w);
  const grey = mask.map((_, i) => (p[i * 4] * 0.299 + p[i * 4 + 1] * 0.587 + p[i * 4 + 2] * 0.114) / 255);
  const alpha = snapToEdges(dropCrumbs(clearLeaks(mask, p, w, h, r), w, h), grey, w, h, Math.max(2, r >> 1));

  // 半透明的邊緣混到背景的顏色，換成旁邊主角自己的顏色，貼到白紙上才不會有一圈髒邊
  const inner = alpha.map((a) => (a > 0.97 ? 1 : 0));
  const weight = boxBlur(inner, w, h, r);
  for (let k = 0; k < 3; k++) {
    const own = boxBlur(inner.map((v, i) => v * p[i * 4 + k]), w, h, r);
    for (let i = 0; i < alpha.length; i++) {
      if (inner[i] || alpha[i] === 0 || weight[i] < 1e-4) continue;
      const keep = alpha[i] * alpha[i];
      p[i * 4 + k] = (own[i] / weight[i]) * (1 - keep) + p[i * 4 + k] * keep;
    }
  }
  for (let i = 0; i < alpha.length; i++) p[i * 4 + 3] = alpha[i] * 255;
  c.putImageData(pixels, 0, 0);

  const b = maskBox(alpha, w, h, 0.5);
  if (!b) return undefined;
  const box = { x0: b.x0 + x, y0: b.y0 + y, x1: b.x1 + x, y1: b.y1 + y };
  const footTop = Math.max(b.y0, Math.floor(b.y1 - (b.y1 - b.y0) * 0.05));
  const foot = maskBox(alpha.subarray(footTop * w), w, b.y1 - footTop, 0.5) ?? b;
  const near = Math.max(W, H) * 0.008;
  return {
    canvas: c.canvas,
    x,
    y,
    box,
    cut: { top: box.y0 <= near, left: box.x0 <= near, right: box.x1 >= W - near, bottom: box.y1 >= H - near },
    foot: [foot.x0 + x, foot.x1 + x],
  };
}

// ============================================================================
// 模型
// ============================================================================

let segmenter: Promise<InteractiveSegmenter> | undefined;
function loadSegmenter(): Promise<InteractiveSegmenter> {
  segmenter ??= import('@mediapipe/tasks-vision')
    .then(({ InteractiveSegmenter: Segmenter }) =>
      Segmenter.createFromOptions(
        VISION_WASM,
        { baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' }, outputConfidenceMasks: true, outputCategoryMask: false },
      ),
    )
    .catch((err: unknown) => {
      // 沒網路時失敗，下次再試
      segmenter = undefined;
      throw err;
    });
  return segmenter;
}

/** 每個像素是不是主角，0–255 */
async function segmentAt(image: HTMLCanvasElement, at: TapPoint): Promise<Uint8ClampedArray> {
  const model = await loadSegmenter();
  // 一次要算半秒左右，先讓畫面更新
  await new Promise((resolve) => setTimeout(resolve, 0));
  const result = model.segment(image, { keypoint: at });
  try {
    const mask = result.confidenceMasks?.[0];
    if (!mask) throw new Error('去背沒有結果');
    return Uint8ClampedArray.from(mask.getAsFloat32Array(), (v) => v * 255);
  } finally {
    result.close();
  }
}

/**
 * 風景多半是橫的一層一層（天空、海、沙灘），和同一排其他地方顏色差很多的通常就是主角。
 * 回傳最突出的三個位置，互相隔開一點，衣服和手上的東西才會都試到。
 */
export function standouts(p: ArrayLike<number>, n: number): TapPoint[] {
  const score = Array.from({ length: n * n }, (_, i) => {
    const [x, y] = [i % n, Math.floor(i / n)];
    const row = Array.from({ length: n }, (_, k) => k).filter((k) => Math.abs(k - x) > n / 6);
    // 用中位數，同一排有兩三個東西也不會被拉走
    const typical = [0, 1, 2].map((k) => row.map((q) => p[(y * n + q) * 4 + k]).sort((a, b) => a - b)[row.length >> 1]);
    const off = Math.hypot(...typical.map((v, k) => p[i * 4 + k] - v));
    return off * Math.exp(-(((x + 0.5) / n - 0.5) ** 2 + ((y + 0.5) / n - 0.5) ** 2) / 0.18);
  });
  // 旁邊也突出才算，單獨一格多半是雜點
  const even = boxBlur(Float32Array.from(score), n, n, 1);
  const picked: number[] = [];
  for (const i of [...even.keys()].sort((a, b) => even[b] - even[a])) {
    if (picked.every((k) => Math.hypot((i % n) - (k % n), Math.floor(i / n) - Math.floor(k / n)) > n / 10)) picked.push(i);
    if (picked.length === 3) break;
  }
  return picked.map((i) => ({ x: ((i % n) + 0.5) / n, y: (Math.floor(i / n) + 0.5) / n }));
}

/** 使用者還沒點之前先猜：先試最突出的地方，再從中間往外試，夠清楚就用 */
export const GUESSES: TapPoint[] = [[0.5, 0.5], [0.5, 0.65], [0.5, 0.35], [0.33, 0.5], [0.67, 0.5]].map(([x, y]) => ({ x, y }));

async function guessSubject(image: HTMLCanvasElement): Promise<Uint8ClampedArray | undefined> {
  const n = 24;
  const small = newCanvas(n, n);
  small.drawImage(image, 0, 0, n, n);
  let best: { score: number; sure?: Uint8ClampedArray } = { score: 0.45 };
  const attempt = async (at: TapPoint) => {
    const sure = await segmentAt(image, at);
    const area = sure.reduce((k, v) => k + Number(v > 127), 0) / sure.length;
    // 一樣清楚時選大的：整個人，不是只有手上的板子
    const score = maskQuality(sure, image.width, image.height) * Math.min(1, area / 0.3) ** 0.15;
    if (score > best.score) best = { score, sure };
  };
  for (const at of standouts(small.getImageData(0, 0, n, n).data, n)) await attempt(at);
  for (const at of GUESSES) {
    if (best.score > 0.6) break;
    await attempt(at);
  }
  return best.sure;
}

export async function decode(source: Blob | HTMLImageElement, maxSide = MAX_SIDE): Promise<HTMLCanvasElement> {
  let img = source as HTMLImageElement;
  if (source instanceof Blob) {
    const url = URL.createObjectURL(source);
    img = new Image();
    img.src = url;
    await img.decode().finally(() => URL.revokeObjectURL(url));
  }
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const c = newCanvas(img.naturalWidth * k, img.naturalHeight * k);
  // 透明底的圖片墊白
  c.fillStyle = '#fff';
  c.fillRect(0, 0, c.canvas.width, c.canvas.height);
  c.drawImage(img, 0, 0, c.canvas.width, c.canvas.height);
  return c.canvas;
}

/** 同一張照片、同樣的點只算一次；照片物件不用了，結果也跟著清掉 */
const cache = new WeakMap<object, Map<string, Promise<unknown>>>();
export function once<T>(source: object, key: string, work: () => Promise<T>): Promise<T> {
  const known = cache.get(source) ?? new Map<string, Promise<unknown>>();
  cache.set(source, known);
  let result = known.get(key) as Promise<T> | undefined;
  if (!result) {
    result = work();
    known.set(key, result);
    result.catch(() => known.delete(key));
  }
  return result;
}

/** 點過的地方全部加起來 */
const union = (source: object, image: HTMLCanvasElement, taps: TapPoint[]): Promise<Uint8ClampedArray> =>
  once(source, `mask${JSON.stringify(taps)}`, async () => {
    const last = await segmentAt(image, taps[taps.length - 1]);
    if (taps.length === 1) return last;
    const before = await union(source, image, taps.slice(0, -1));
    return last.map((v, i) => Math.max(v, before[i]));
  });

/** 讀照片並剪下主角。沒點過就自動找；去背工具下載不到時丟出錯誤 */
export function cutPhoto(source: Blob | HTMLImageElement, taps: TapPoint[] = []): Promise<CutPhoto> {
  return once(source, `cut${JSON.stringify(taps)}`, async () => {
    const image = await readPhoto(source);
    const sure = taps.length > 0 ? await union(source, image, taps) : await guessSubject(image);
    return { image, subject: sure && buildSubject(image, sure) };
  });
}

export const readPhoto = (source: Blob | HTMLImageElement) => once(source, 'image', () => decode(source));
