/** 拼貼用的照片檢查：檔案完不完整、什麼時候拍的、臉和人在哪裡。全部在使用者的裝置上做 */
import type { FaceDetector, ObjectDetector } from '@mediapipe/tasks-vision';
import type { Rect } from './collageLayout';
import { decode, newCanvas, once, VISION_WASM } from './cutout';

// ============================================================================
// 照片檔
// ============================================================================

const isJpeg = (v: DataView) => v.byteLength > 4 && v.getUint16(0) === 0xffd8;

/** 走過 JPEG 開頭的每一段，直到真正的畫面資料 */
function jpegSegments(v: DataView) {
  const segments: { marker: number; start: number; end: number }[] = [];
  let at = 2;
  while (at + 4 <= v.byteLength && v.getUint8(at) === 0xff) {
    const marker = v.getUint8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const end = at + 2 + v.getUint16(at + 2);
    segments.push({ marker, start: at + 4, end });
    if (marker === 0xda) break;
    at = end;
  }
  return segments;
}

/**
 * 傳到一半的 JPEG，瀏覽器照樣打得開，但下半張是灰的或撕裂的。
 * 完整的檔案在畫面資料後面一定有結束記號。
 */
export function isWholeJpeg(buffer: ArrayBuffer): boolean {
  const v = new DataView(buffer);
  if (!isJpeg(v)) return true;
  const scan = jpegSegments(v).find((s) => s.marker === 0xda);
  if (!scan) return false;
  const bytes = new Uint8Array(buffer);
  for (let i = bytes.length - 2; i >= scan.end; i--) if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) return true;
  return false;
}

/** 相機記下的拍攝時間，例如 2026-12-11T10:15；截圖、社群下載的照片多半沒有 */
export function takenAt(buffer: ArrayBuffer): string | undefined {
  const v = new DataView(buffer);
  if (!isJpeg(v)) return undefined;
  const exif = jpegSegments(v).find((s) => s.marker === 0xe1 && s.start + 14 < v.byteLength && v.getUint32(s.start) === 0x45786966);
  if (!exif) return undefined;
  try {
    const base = exif.start + 6;
    const little = v.getUint16(base) === 0x4949;
    const entry = (dir: number, tag: number) => {
      const n = v.getUint16(dir, little);
      for (let i = 0; i < n; i++) if (v.getUint16(dir + 2 + i * 12, little) === tag) return v.getUint32(dir + 10 + i * 12, little);
      return undefined;
    };
    const details = entry(base + v.getUint32(base + 4, little), 0x8769);
    const at = details === undefined ? undefined : entry(base + details, 0x9003);
    if (at === undefined) return undefined;
    const raw = String.fromCharCode(...new Uint8Array(buffer, base + at, 16));
    const m = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d)$/.exec(raw);
    return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}` : undefined;
  } catch {
    // 拍攝資料壞掉不影響照片，當作沒有
    return undefined;
  }
}

// ============================================================================
// 找臉、找人
// ============================================================================

const MODELS = 'https://storage.googleapis.com/mediapipe-models/';
const FACE_MODEL = `${MODELS}face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite`;
const PEOPLE_MODEL = `${MODELS}object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite`;

let detectors: Promise<[FaceDetector, ObjectDetector]> | undefined;
function loadDetectors(): Promise<[FaceDetector, ObjectDetector]> {
  detectors ??= import('@mediapipe/tasks-vision')
    .then((vision) =>
      Promise.all([
        vision.FaceDetector.createFromOptions(VISION_WASM, {
          baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'CPU' },
          minDetectionConfidence: 0.5,
        }),
        vision.ObjectDetector.createFromOptions(VISION_WASM, {
          baseOptions: { modelAssetPath: PEOPLE_MODEL, delegate: 'CPU' },
          categoryAllowlist: ['person', 'dog', 'cat'],
          // 背大背包的人只有 0.25 上下；認錯了也只是少裁一點
          scoreThreshold: 0.22,
          maxResults: 20,
        }),
      ]),
    )
    .catch((err: unknown) => {
      // 沒網路時失敗，下次再試
      detectors = undefined;
      throw err;
    });
  return detectors;
}

interface Found extends Rect {
  score: number;
}
const common = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** 同一張臉在好幾塊裡都找到，只留最確定的；遠處路人的小臉不算，不然每張都不能裁 */
export function mainFaces(found: Found[], width: number, height: number): Rect[] {
  const kept: Found[] = [];
  for (const f of [...found].sort((a, b) => b.score - a.score)) {
    if (kept.every((k) => common(f, k) < 0.35 * Math.min(f.w * f.h, k.w * k.h))) kept.push(f);
  }
  const biggest = Math.max(0, ...kept.map((f) => f.w));
  return kept
    .filter((f) => f.w >= biggest * 0.4 && f.w >= Math.min(width, height) * 0.03)
    .map((f) => {
      // 偵測到的只有五官，往外放大到整顆頭
      const [x0, y0] = [Math.max(0, f.x - f.w * 0.18), Math.max(0, f.y - f.h * 0.5)];
      const [x1, y1] = [Math.min(width, f.x + f.w * 1.18), Math.min(height, f.y + f.h * 1.15)];
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    });
}

/**
 * 背對鏡頭的人找不到臉，所以整個人也要找。只留主要的幾位：
 * 比最高的人矮一半以上的是路人；原本就被照片邊緣切到的，也不用硬留。
 */
export function mainPeople(found: Rect[], width: number, height: number): Rect[] {
  const tallest = Math.max(0, ...found.map((p) => p.h));
  return found
    .filter((p) => {
      if (p.h < tallest * 0.55 || p.h < height * 0.12) return false;
      const isCut = p.x < width * 0.01 || p.x + p.w > width * 0.99;
      return !isCut || p.h === tallest;
    })
    .map((p) => {
      // 框常常少一截頭頂，背大背包的人只框到腰：照人的比例補到頭頂和腳
      const isHalf = p.h > p.w * 1.2 && p.h < p.w * 2.2;
      const [x0, y0] = [Math.max(0, p.x - p.w * 0.12), Math.max(0, p.y - p.h * 0.13)];
      const [x1, y1] = [Math.min(width, p.x + p.w * 1.12), Math.min(height, p.y + (isHalf ? p.w * 3.7 : p.h * 1.04))];
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    });
}

/** 臉的模型一次只看得清楚大臉，所以整張看一次，再切成小塊各看一次 */
async function detect(image: HTMLCanvasElement): Promise<Rect[]> {
  const [faces, people] = await loadDetectors();
  const { width, height } = image;
  const found: Found[] = [];
  for (const [n, sure] of [[1, 0.5], [2, 0.6], [3, 0.7]]) {
    const [w, h] = n === 1 ? [width, height] : [(width / n) * 1.3, (height / n) * 1.3];
    const side = Math.max(w, h);
    for (let i = 0; i < n * n; i++) {
      const x = n === 1 ? 0 : ((i % n) * (width - w)) / (n - 1);
      const y = n === 1 ? 0 : (Math.floor(i / n) * (height - h)) / (n - 1);
      const tile = newCanvas(256, 256);
      tile.drawImage(image, x, y, w, h, 0, 0, (w / side) * 256, (h / side) * 256);
      for (const d of faces.detect(tile.canvas).detections) {
        const score = d.categories[0]?.score ?? 0;
        if (!d.boundingBox || score < sure) continue;
        const k = side / 256;
        found.push({ x: x + d.boundingBox.originX * k, y: y + d.boundingBox.originY * k, w: d.boundingBox.width * k, h: d.boundingBox.height * k, score });
      }
    }
  }
  const bodies = people.detect(image).detections.flatMap(({ boundingBox: b }): Rect[] => {
    if (!b) return [];
    const [x, y] = [Math.max(0, b.originX), Math.max(0, b.originY)];
    return [{ x, y, w: Math.min(width, b.originX + b.width) - x, h: Math.min(height, b.originY + b.height) - y }];
  });
  return [...mainFaces(found, width, height), ...mainPeople(bodies, width, height)];
}

export interface Shot {
  image: HTMLCanvasElement;
  width: number;
  height: number;
  keep: Rect[];
}

/** 一次會讀進二十幾張，太大手機記憶體會不夠；圖上最大也只用到一千像素寬 */
const MAX_SIDE = 1280;

/** 讀進一張照片並找出臉和人。工具下載不到時照樣能用，只是改成置中裁切 */
export function readShot(source: Blob | HTMLImageElement): Promise<Shot> {
  return once(source, 'shot', async () => {
    if (source instanceof Blob && !isWholeJpeg(await source.arrayBuffer())) throw new Error('照片檔不完整');
    const image = await decode(source, MAX_SIDE);
    const keep = await detect(image).catch(() => []);
    return { image, width: image.width, height: image.height, keep };
  });
}
