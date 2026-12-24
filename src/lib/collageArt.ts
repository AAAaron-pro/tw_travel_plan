/** 拼貼用的紙、膠帶、票根、貼紙：全部用程式畫，沒有外部素材 */
import { outline, type Framed, type Rect, type Shape } from './collageLayout';
import { newCanvas } from './cutout';

export type Ctx = CanvasRenderingContext2D;

/** 固定的亂數：同一份行程每次畫出來都一樣 */
export function random(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) | 0;
    return (s >>> 0) / 4294967296;
  };
}

/** 在 box 的中心轉過 rot 再畫；畫的時候中心是 (0,0) */
export function turned(c: Ctx, box: Rect, rot: number, draw: () => void) {
  c.save();
  c.translate(box.x + box.w / 2, box.y + box.h / 2);
  c.rotate(rot);
  draw();
  c.restore();
}

function shadow(c: Ctx, blur: number, y: number, color: string) {
  c.shadowColor = color;
  c.shadowBlur = blur;
  c.shadowOffsetY = y;
}

// ============================================================================
// 紙
// ============================================================================

let speckle: HTMLCanvasElement | undefined;
/** 紙的細顆粒，讓大片色塊不像電腦填色 */
export function paper(c: Ctx, color: string, strength = 1) {
  const { width: w, height: h } = c.canvas;
  c.fillStyle = color;
  c.fillRect(0, 0, w, h);
  if (!speckle) {
    const g = newCanvas(256, 256);
    const grit = g.createImageData(256, 256);
    const next = random(11);
    for (let i = 0; i < grit.data.length; i += 4) {
      const v = next() > 0.5 ? 255 : 0;
      grit.data.set([v, v, v, next() * 13], i);
    }
    g.putImageData(grit, 0, 0);
    speckle = g.canvas;
  }
  const pattern = c.createPattern(speckle, 'repeat');
  if (!pattern) return;
  c.save();
  c.globalAlpha = strength;
  c.fillStyle = pattern;
  c.fillRect(0, 0, w, h);
  c.restore();
}

export function gridLines(c: Ctx, color: string, step = 45) {
  const { width: w, height: h } = c.canvas;
  c.strokeStyle = color;
  c.lineWidth = 1.5;
  c.beginPath();
  for (let x = step / 2; x < w; x += step) {
    c.moveTo(x, 0);
    c.lineTo(x, h);
  }
  for (let y = step / 2; y < h; y += step) {
    c.moveTo(0, y);
    c.lineTo(w, y);
  }
  c.stroke();
}

export function dots(c: Ctx, color: string, step: number, r: number) {
  const { width: w, height: h } = c.canvas;
  c.fillStyle = color;
  c.beginPath();
  for (let j = 0, y = step / 2; y < h + step; j++, y += step / 2) {
    for (let x = j % 2 ? step / 2 : 0; x < w + step; x += step) {
      c.moveTo(x + r, y);
      c.arc(x, y, r, 0, Math.PI * 2);
    }
  }
  c.fill();
}

/** 三色漸層加一點亮粉 */
export function aurora(c: Ctx, colors: string[], sparkle: string) {
  const { width: w, height: h } = c.canvas;
  const g = c.createLinearGradient(0, 0, w * 0.8, h);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  dots(c, 'rgba(255,255,255,.2)', 120, 17);
  const next = random(5);
  for (let i = 0; i < 150; i++) {
    c.globalAlpha = 0.25 + next() * 0.6;
    star4(c, next() * w, next() * h, 3 + next() * 10, sparkle);
  }
  c.globalAlpha = 1;
}

// ============================================================================
// 照片
// ============================================================================

/** 照片外面那一層 */
export type Mount =
  | { kind: 'bare' }
  | { kind: 'mat'; color: string; side: number; bottom: number }
  | { kind: 'sticker'; color: string; width: number }
  | { kind: 'neon'; color: string; width: number };

function trace(c: Ctx, shape: Shape, w: number, h: number) {
  c.beginPath();
  outline(shape, w, h).forEach(([x, y], i) => (i ? c.lineTo(x * w - w / 2, y * h - h / 2) : c.moveTo(x * w - w / 2, y * h - h / 2)));
  c.closePath();
}

export function drawPhoto(c: Ctx, image: HTMLCanvasElement, { window, crop, shape, rot }: Framed, mount: Mount) {
  const { w, h } = window;
  turned(c, window, rot, () => {
    if (mount.kind === 'mat') {
      c.save();
      shadow(c, 26, 9, 'rgba(40,30,20,.3)');
      c.fillStyle = mount.color;
      c.fillRect(-w / 2 - mount.side, -h / 2 - mount.side, w + mount.side * 2, h + mount.side + mount.bottom);
      c.restore();
    }
    if (mount.kind === 'sticker' || mount.kind === 'neon') {
      c.save();
      shadow(c, 20, 7, mount.kind === 'neon' ? mount.color : 'rgba(40,30,20,.32)');
      trace(c, shape, w, h);
      c.lineJoin = 'round';
      c.lineWidth = mount.width * 2;
      c.strokeStyle = mount.kind === 'neon' ? '#fff' : mount.color;
      c.stroke();
      c.restore();
    }
    trace(c, shape, w, h);
    c.clip();
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.drawImage(image, crop.x, crop.y, crop.w, crop.h, -w / 2, -h / 2, w, h);
  });
}

// ============================================================================
// 紙膠帶、票根、標籤
// ============================================================================

export function tape(c: Ctx, box: Rect, rot: number, color: string, pattern: 'stripe' | 'dot' | 'plain') {
  turned(c, box, rot, () => {
    const { w, h } = box;
    c.beginPath();
    // 兩頭是裁紙膠帶的小鋸齒
    const teeth = 5;
    c.moveTo(-w / 2, -h / 2);
    c.lineTo(w / 2, -h / 2);
    for (let i = 1; i <= teeth * 2; i++) c.lineTo(w / 2 - (i % 2 ? 5 : 0), -h / 2 + (i * h) / (teeth * 2));
    c.lineTo(-w / 2, h / 2);
    for (let i = 1; i <= teeth * 2; i++) c.lineTo(-w / 2 + (i % 2 ? 5 : 0), h / 2 - (i * h) / (teeth * 2));
    c.closePath();
    c.globalAlpha = 0.86;
    c.fillStyle = color;
    c.fill();
    c.clip();
    c.globalAlpha = 0.4;
    c.strokeStyle = c.fillStyle = '#fff';
    if (pattern === 'stripe') {
      c.lineWidth = 7;
      for (let x = -w / 2 - h; x < w / 2 + h; x += 21) {
        c.beginPath();
        c.moveTo(x, h / 2);
        c.lineTo(x + h, -h / 2);
        c.stroke();
      }
    }
    if (pattern === 'dot') {
      for (let x = -w / 2 + 9; x < w / 2; x += 18) {
        for (const y of [-h / 4, h / 4]) {
          c.beginPath();
          c.arc(x + (y > 0 ? 9 : 0), y, 3.4, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
  });
}

/** 票根：左右各咬一個半圓，右邊一條撕線 */
export function ticketStub(c: Ctx, { x, y, w, h }: Rect, color: string, line: string) {
  const r = h * 0.17;
  c.save();
  shadow(c, 12, 4, 'rgba(40,30,20,.22)');
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x + w, y);
  c.lineTo(x + w, y + h / 2 - r);
  c.arc(x + w, y + h / 2, r, -Math.PI / 2, Math.PI / 2, true);
  c.lineTo(x + w, y + h);
  c.lineTo(x, y + h);
  c.lineTo(x, y + h / 2 + r);
  c.arc(x, y + h / 2, r, Math.PI / 2, -Math.PI / 2, true);
  c.closePath();
  c.fillStyle = color;
  c.fill();
  c.restore();
  c.strokeStyle = line;
  c.lineWidth = 2.5;
  c.setLineDash([3, 8]);
  c.beginPath();
  c.moveTo(x + 134, y + 9);
  c.lineTo(x + 134, y + h - 9);
  c.stroke();
  c.setLineDash([]);
}

/** 圓角標籤貼紙，外面一圈白邊 */
export function labelSticker(c: Ctx, box: Rect, rot: number, color: string, border = 7) {
  turned(c, box, rot, () => {
    const path = (grow: number) => {
      const [w, h] = [box.w + grow * 2, box.h + grow * 2];
      const r = Math.min(18 + grow, h / 2);
      c.beginPath();
      if (c.roundRect) c.roundRect(-w / 2, -h / 2, w, h, r);
      else c.rect(-w / 2, -h / 2, w, h);
    };
    c.save();
    shadow(c, 14, 5, 'rgba(40,30,20,.28)');
    path(border);
    c.fillStyle = '#fff';
    c.fill();
    c.restore();
    path(0);
    c.fillStyle = color;
    c.fill();
  });
}

/** 郵戳：兩圈加幾條波浪 */
export function postmark(c: Ctx, box: Rect, color: string) {
  turned(c, box, -0.18, () => {
    const r = box.h / 2 - 3;
    c.globalAlpha = 0.8;
    c.strokeStyle = color;
    c.lineWidth = 4;
    for (const k of [1, 0.8]) {
      c.beginPath();
      c.arc(0, 0, r * k, 0, Math.PI * 2);
      c.stroke();
    }
  });
}

export function marker(c: Ctx, { x, y, w, h }: Rect, color: string) {
  c.save();
  c.globalAlpha = 0.75;
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x - 10, y + h * 0.2);
  c.quadraticCurveTo(x + w * 0.4, y - h * 0.08, x + w + 14, y + h * 0.1);
  c.lineTo(x + w + 6, y + h * 0.92);
  c.quadraticCurveTo(x + w * 0.5, y + h * 1.06, x - 4, y + h);
  c.closePath();
  c.fill();
  c.restore();
}

// ============================================================================
// 小貼紙
// ============================================================================

function star4(c: Ctx, x: number, y: number, r: number, color: string) {
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const [px, py] = [x + Math.cos(a) * r, y + Math.sin(a) * r];
    if (i === 0) c.moveTo(px, py);
    const next = a + Math.PI / 2;
    c.quadraticCurveTo(x, y, x + Math.cos(next) * r, y + Math.sin(next) * r);
  }
  c.closePath();
  c.fillStyle = color;
  c.fill();
}

export const DOODLES = ['heart', 'star', 'sparkle', 'daisy', 'cloud', 'sun', 'bow'] as const;
export type Doodle = (typeof DOODLES)[number];

function doodlePath(c: Ctx, kind: Doodle, r: number) {
  c.beginPath();
  if (kind === 'heart') {
    outline('heart', 1, 1).forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo']((x - 0.5) * 2 * r, (y - 0.5) * 1.85 * r));
  } else if (kind === 'star') {
    for (let i = 0; i <= 100; i++) {
      const a = (i / 100) * Math.PI * 2;
      const k = 0.76 + 0.24 * Math.cos(a * 5);
      c[i ? 'lineTo' : 'moveTo'](Math.sin(a) * r * k, -Math.cos(a) * r * k);
    }
  } else if (kind === 'sparkle') {
    c.moveTo(r, 0);
    for (let i = 1; i <= 4; i++) c.quadraticCurveTo(0, 0, Math.cos((i * Math.PI) / 2) * r, Math.sin((i * Math.PI) / 2) * r);
  } else if (kind === 'daisy') {
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      c.moveTo(Math.cos(a) * r * 0.56 + r * 0.4, Math.sin(a) * r * 0.56);
      c.arc(Math.cos(a) * r * 0.56, Math.sin(a) * r * 0.56, r * 0.4, 0, Math.PI * 2);
    }
  } else if (kind === 'cloud') {
    for (const [x, y, s] of [[-0.5, 0.15, 0.42], [0, -0.12, 0.56], [0.52, 0.16, 0.4], [0, 0.24, 0.4]]) {
      c.moveTo((x + s) * r, y * r);
      c.arc(x * r, y * r, s * r, 0, Math.PI * 2);
    }
  } else if (kind === 'sun') {
    for (let i = 0; i <= 120; i++) {
      const a = (i / 120) * Math.PI * 2;
      const k = 0.84 + 0.16 * Math.cos(a * 10);
      c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r * k, Math.sin(a) * r * k);
    }
  } else {
    for (const side of [-1, 1]) {
      c.moveTo(0, 0);
      c.bezierCurveTo(side * r * 0.35, -r * 0.85, side * r * 1.15, -r * 0.75, side * r * 0.95, 0);
      c.bezierCurveTo(side * r * 1.15, r * 0.6, side * r * 0.35, r * 0.6, 0, 0);
    }
    c.moveTo(r * 0.22, 0);
    c.arc(0, 0, r * 0.22, 0, Math.PI * 2);
  }
  c.closePath();
}

/** 實心貼紙：白邊加影子 */
export function doodleSticker(c: Ctx, box: Rect, kind: Doodle, color: string, rot = 0) {
  turned(c, box, rot, () => {
    const r = Math.min(box.w, box.h) / 2 - 8;
    doodlePath(c, kind, r);
    c.lineJoin = 'round';
    c.save();
    shadow(c, 10, 4, 'rgba(40,30,20,.3)');
    c.lineWidth = 13;
    c.strokeStyle = '#fff';
    c.stroke();
    c.restore();
    c.fillStyle = color;
    c.fill();
    if (kind === 'daisy') {
      c.beginPath();
      c.arc(0, 0, r * 0.3, 0, Math.PI * 2);
      c.fillStyle = '#ffd34d';
      c.fill();
    }
  });
}

/** 拍貼機的發光筆：外面一圈光、中間白 */
export function doodleGlow(c: Ctx, box: Rect, kind: Doodle, color: string, rot = 0) {
  turned(c, box, rot, () => {
    const r = Math.min(box.w, box.h) / 2 - 12;
    doodlePath(c, kind, r);
    c.lineJoin = c.lineCap = 'round';
    c.shadowColor = color;
    c.shadowBlur = 16;
    c.lineWidth = 11;
    c.strokeStyle = color;
    c.stroke();
    c.shadowBlur = 0;
    c.lineWidth = 4.5;
    c.strokeStyle = '#fff';
    c.stroke();
  });
}
