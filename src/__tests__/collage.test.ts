import { describe, expect, it } from 'vitest';
import { COLLAGE_STYLES, COLLAGE_THEMES, coverShots, dayPages, inspect, planPages, type CollageInput, type MeasureFont } from '../lib/collage';
import { random } from '../lib/collageArt';
import {
  bounds, cleanText, keepShows, frame, isShaped, isWithin, KEEP, KEEP_SHAPED, outline, placeByTime, SHAPES, shown, wrap,
  type Rect, type ShotInfo,
} from '../lib/collageLayout';
import { isWholeJpeg, mainFaces, mainPeople, takenAt } from '../lib/photoCheck';
import { stopsOf, type PosterDay, type PosterStop, type PosterTrip } from '../lib/tripPosterData';

/** 和真的字體差不多寬：中文一格、英數半格多一點 */
const measure: MeasureFont = (_font, size, text) => [...text].reduce((w, ch) => w + (ch.charCodeAt(0) < 0x2000 ? 0.58 : 1) * size, 0);

const NAMES = ['池上', '山水沙灘', '高雄流行音樂中心', '國立海洋生物博物館', 'SKM Park Outlets', '鵝鑾鼻', '赤崁北海遊客中心', '迪化街永樂市場周邊老屋群', '勝利星村創意生活園區二號倉庫'];
const pick = <T,>(next: () => number, list: readonly T[]) => list[Math.floor(next() * list.length)];

function randomShot(next: () => number): ShotInfo {
  // 長寬比 0.3～3.3，涵蓋長截圖和全景照
  const ratio = Math.exp((next() - 0.5) * 2.4);
  const long = 300 + next() * 980;
  const [width, height] = ratio > 1 ? [long, long / ratio] : [long * ratio, long];
  const count = next() < 0.45 ? 0 : 1 + Math.floor(next() * 4);
  const faces = Array.from({ length: count }, (): Rect => {
    const size = Math.min(width, height) * (0.06 + next() * 0.4);
    return { x: next() * (width - size), y: next() * (height - size), w: size, h: size };
  });
  return { width, height, keep: faces };
}

function randomTrip(next: () => number): PosterTrip {
  const days = Array.from({ length: 1 + Math.floor(next() * 7) }, (_, d): PosterDay => {
    const stops = Math.floor(next() * 13);
    const legs = Math.floor(next() * 3);
    const rows = Array.from({ length: stops + legs }, (_, i): PosterDay['rows'][number] => {
      const [time, end] = [`${String(7 + i).padStart(2, '0')}:10`, `${String(8 + i).padStart(2, '0')}:00`];
      return i < stops
        ? { type: 'stop', time, end, name: pick(next, NAMES), lat: 23, lng: 120, tags: [], next: next() < 0.7 ? '大眾運輸 25 分' : '' }
        : { type: 'leg', time, end, label: '台鐵自強號', from: '台北車站', to: pick(next, NAMES) };
    });
    return { n: d + 1, date: `2026-12-${String(24 + d).padStart(2, '0')}`, weekday: '四', place: pick(next, ['台東', '澎湖', '新北']), rows };
  });
  return { names: ['花蓮', '台東', '屏東', '高雄', '台南'].slice(0, 1 + Math.floor(next() * 5)), regions: ['hualien_taitung'], days };
}

function randomInput(seed: number): CollageInput {
  const next = random(seed);
  const trip = randomTrip(next);
  const stops = trip.days.flatMap(stopsOf);
  const shots = Array.from({ length: 1 + Math.floor(next() * 24) }, () => randomShot(next));
  return { trip, theme: seed % 4, shots, stopOf: shots.map(() => (next() < 0.1 ? undefined : pick(next, stops))), measure };
}

/** 平常跑 60 趟；大改版面後用 COLLAGE_TRIPS=1000 跑久一點 */
const TRIPS = Number(process.env.COLLAGE_TRIPS ?? 60);

describe('拼貼引擎：照片', () => {
  it('隨機一千種照片和格子：不變形、不取到外面、人都在、留得夠多、不出格子', () => {
    const next = random(2);
    for (let i = 0; i < 1000; i++) {
      const shot = randomShot(next);
      const slot = { x: 10, y: 20, w: 160 + next() * 800, h: 140 + next() * 800 };
      const framed = frame(shot, slot, pick(next, SHAPES), (next() - 0.5) * 0.12);
      const { window, crop } = framed;
      expect(window.w / window.h).toBeCloseTo(crop.w / crop.h, 5);
      expect(isWithin(crop, { x: 0, y: 0, w: shot.width, h: shot.height })).toBe(true);
      expect(keepShows(shot, framed)).toBe(true);
      expect(shown(shot, framed)).toBeGreaterThan((isShaped(framed.shape) ? KEEP_SHAPED : KEEP * 0.95) - 0.01);
      expect(isWithin(bounds(framed), slot)).toBe(true);
    }
  });

  it('臉在最角落時，愛心框放不下就換別的框，不會切到臉', () => {
    const face = { x: 0, y: 0, w: 200, h: 200 };
    const framed = frame({ width: 1200, height: 1200, keep: [face] }, { x: 0, y: 0, w: 500, h: 500 }, 'heart');
    expect(framed.shape).not.toBe('heart');
    expect(frame({ width: 1200, height: 1200, keep: [] }, { x: 0, y: 0, w: 500, h: 500 }, 'heart').shape).toBe('heart');
  });

  it('每種框的形狀都在格子裡', () => {
    for (const shape of SHAPES) {
      for (const [x, y] of outline(shape, 300, 420)) {
        expect(Math.min(x, y)).toBeGreaterThanOrEqual(-1e-9);
        expect(Math.max(x, y)).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });
});

describe('拼貼引擎：整頁', () => {
  for (const { id, label } of COLLAGE_STYLES) {
    it(`${label}：隨機的行程，每一頁都合格`, { timeout: 600_000 }, () => {
      for (let seed = 1; seed <= TRIPS; seed++) {
        const input = randomInput(seed);
        for (const { label: name, page } of planPages(id, input)) {
          const problems = inspect(page, input.shots);
          expect(problems, `第 ${seed} 趟 ${name}`).toEqual([]);
        }
      }
    });
  }

  it('每一站、每一張有放的照片、每一段長途移動都在，不會漏也不會重複', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const input = randomInput(seed);
      for (const day of input.trip.days) {
        const pages = dayPages(input, day);
        const own = new Set<PosterStop | undefined>(stopsOf(day));
        const shots = pages.flatMap((p) => p.cells.map((c) => c.shot)).filter((s) => s >= 0);
        expect(shots.sort((a, b) => a - b)).toEqual(input.stopOf.flatMap((s, i) => (own.has(s) ? [i] : [])));
        const times = pages.flatMap((p) => [...p.cells.flatMap((c) => c.stop?.time ?? []), ...p.lines.map((l) => l.time)]);
        expect([...new Set(times)].sort()).toEqual(day.rows.map((r) => r.time));
      }
    }
  });

  it('照片排得太小的那一天，自動多拆一頁', () => {
    // 隨機測試抓到的真實例子：貼紙包第 916 趟的第 1 天擠在一起，有一張太小
    const input = randomInput(916);
    const pages = planPages('stickers', input).filter((p) => /^day1(-|$)/.test(p.name));
    expect(pages.length).toBeGreaterThan(dayPages(input, input.trip.days[0]).length);
    for (const { page } of pages) expect(inspect(page, input.shots)).toEqual([]);
  });

  it('封面不挑全景照和長截圖，除非只有這種', () => {
    const wide: ShotInfo = { width: 1280, height: 200, keep: [] };
    const usual: ShotInfo = { width: 1280, height: 850, keep: [] };
    expect(coverShots([wide, usual, wide, usual], 4)).toEqual([1, 3]);
    expect(coverShots([wide, wide], 4)).toEqual([0, 1]);
  });

  it('每個模板都有四組配色', () => {
    for (const { id } of COLLAGE_STYLES) expect(COLLAGE_THEMES[id]).toHaveLength(4);
  });
});

describe('拼貼引擎：文字', () => {
  const m = (t: string, s: number) => measure('', s, t);

  it('拿掉會變亂碼的字元，正常的字、罕用字、表情都留著', () => {
    expect(cleanText('山水\u0000沙灘\uFFFD\u200B\uE000')).toBe('山水 沙灘');
    expect(cleanText('𠮷野家\uD83C 海')).toBe('𠮷野家 海');
    expect(cleanText('  a \n b ')).toBe('a b');
    expect(cleanText('冰店🍧')).toBe('冰店🍧');
  });

  it('先縮字再換行，英文單字不切開，真的放不下才收尾', () => {
    expect(wrap('山水沙灘', 200, 1, 40, 20, m)).toEqual({ size: 40, lines: ['山水沙灘'] });
    expect(wrap('高雄流行音樂中心', 200, 1, 40, 20, m)).toEqual({ size: 25, lines: ['高雄流行音樂中心'] });
    expect(wrap('SKM Park Outlets', 160, 2, 30, 20, m).lines).toEqual(['SKM Park', 'Outlets']);
    const { lines } = wrap('勝利星村創意生活園區二號倉庫', 120, 1, 40, 24, m);
    expect(lines[0].endsWith('…')).toBe(true);
    expect(m(lines[0], 24)).toBeLessThanOrEqual(120);
  });
});

describe('拼貼引擎：照片放到哪一站', () => {
  const slots = ['2026-12-11T09:00', '2026-12-11T13:00', '2026-12-12T10:00', '2026-12-12T15:00'].map((start) => ({ start }));

  it('有拍攝時間就放到當時在逛的那一站，早到的算當天第一站', () => {
    expect(placeByTime(['2026-12-11T13:40', '2026-12-12T08:00', '2026-12-12T23:00'], slots)).toEqual([1, 2, 3]);
  });

  it('沒有時間或不是這趟拍的，平均分給還沒有照片的站', () => {
    expect(placeByTime([undefined, '2025-01-01T10:00'], slots)).toEqual([0, 2]);
    expect(placeByTime(['2026-12-11T09:30', undefined], slots)).toEqual([0, 1]);
    expect(placeByTime([undefined], [])).toEqual([-1]);
  });
});

describe('照片檔檢查', () => {
  /** 最小的 JPEG：開頭、拍攝資料、畫面資料，要不要結尾 */
  function jpeg(taken: string | null, hasEnd = true): ArrayBuffer {
    const bytes = [0xff, 0xd8];
    if (taken) {
      const tiff = new DataView(new ArrayBuffer(64));
      tiff.setUint16(0, 0x4949);
      tiff.setUint32(4, 8, true);
      tiff.setUint16(8, 1, true);
      tiff.setUint16(10, 0x8769, true);
      tiff.setUint32(18, 26, true);
      tiff.setUint16(26, 1, true);
      tiff.setUint16(28, 0x9003, true);
      tiff.setUint32(36, 44, true);
      [...taken].forEach((ch, i) => tiff.setUint8(44 + i, ch.charCodeAt(0)));
      bytes.push(0xff, 0xe1, 0, 72, 0x45, 0x78, 0x69, 0x66, 0, 0, ...new Uint8Array(tiff.buffer));
    }
    bytes.push(0xff, 0xda, 0, 4, 1, 2, 9, 9, 9, 9);
    if (hasEnd) bytes.push(0xff, 0xd9);
    return new Uint8Array(bytes).buffer;
  }

  it('讀得出拍攝時間；沒有就是沒有', () => {
    expect(takenAt(jpeg('2026:12:11 10:15:30'))).toBe('2026-12-11T10:15');
    expect(takenAt(jpeg('0000:00:00 xx'))).toBeUndefined();
    expect(takenAt(jpeg(null))).toBeUndefined();
    expect(takenAt(new ArrayBuffer(3))).toBeUndefined();
  });

  it('傳到一半、會撕裂的 JPEG 擋下來；其他格式交給瀏覽器判斷', () => {
    expect(isWholeJpeg(jpeg('2026:12:11 10:15:30'))).toBe(true);
    expect(isWholeJpeg(jpeg('2026:12:11 10:15:30', false))).toBe(false);
    expect(isWholeJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]).buffer)).toBe(true);
  });

  it('同一張臉只算一次，遠處路人的小臉不管，範圍放大到整顆頭', () => {
    const faces = mainFaces(
      [
        { x: 400, y: 300, w: 200, h: 200, score: 0.9 },
        { x: 410, y: 310, w: 190, h: 190, score: 0.7 },
        { x: 20, y: 20, w: 30, h: 30, score: 0.8 },
      ],
      1200,
      900,
    );
    expect(faces).toHaveLength(1);
    expect(faces[0].y).toBeLessThan(300);
    expect(faces[0].h).toBeGreaterThan(200);
  });

  it('主要的人整個留著，補到頭頂和腳；遠處路人和被照片邊緣切掉的路人不管', () => {
    const main = { x: 400, y: 200, w: 200, h: 600 };
    const friend = { x: 650, y: 260, w: 180, h: 520 };
    const far = { x: 900, y: 400, w: 40, h: 90 };
    const passerby = { x: 0, y: 300, w: 120, h: 450 };
    const kept = mainPeople([main, friend, far, passerby], 1200, 900);
    expect(kept).toHaveLength(2);
    kept.forEach((k, i) => expect(isWithin([main, friend][i], k)).toBe(true));
    expect(kept[0].y).toBeLessThan(140);
    // 背大背包的人只框到腰（鹿林前山那張實測），腳在 835
    const [hiker] = mainPeople([{ x: 536, y: 174, w: 184, h: 335 }], 1280, 854);
    expect(hiker.y + hiker.h).toBeGreaterThan(835);
    expect(mainPeople([{ ...main, x: 0 }], 1200, 900)).toHaveLength(1);
    expect(mainPeople([], 1200, 900)).toEqual([]);
  });
});
