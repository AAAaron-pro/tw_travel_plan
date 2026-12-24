import { describe, expect, it } from 'vitest';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { clearLeaks, maskBox, maskQuality, standouts, tidyMask } from '../lib/cutout';
import { breakoutLayout, coverAt, pickInks, silverLayout } from '../lib/photoPoster';
import { cleanWord, dayWord, poemFor, splitWord, suggestWords } from '../lib/posterWords';
import { buildPosterTrip } from '../lib/tripPosterData';

/** 用函式畫一張遮罩或照片 */
const grid = (w: number, h: number, at: (x: number, y: number) => number) =>
  Uint8ClampedArray.from({ length: w * h }, (_, i) => at(i % w, Math.floor(i / w)));
const photo = (w: number, h: number, at: (x: number, y: number) => [number, number, number]) =>
  Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => {
    const n = i >> 2;
    return i % 4 === 3 ? 255 : at(n % w, Math.floor(n / w))[i % 4];
  });
const inBox = (x: number, y: number, [x0, y0, x1, y1]: number[]) => x >= x0 && x < x1 && y >= y0 && y < y1;

describe('剪下主角', () => {
  it('零星小塊丟掉，主角身上的小洞補起來', () => {
    const sure = grid(100, 100, (x, y) => {
      if (inBox(x, y, [40, 40, 43, 43])) return 0;
      if (inBox(x, y, [20, 20, 70, 90]) || inBox(x, y, [90, 5, 93, 8])) return 255;
      return 0;
    });
    const mask = tidyMask(sure, 100, 100);
    expect(maskBox(mask, 100, 100, 0.5)).toEqual({ x0: 20, y0: 20, x1: 70, y1: 90 });
    expect(mask[41 * 100 + 41]).toBe(1);
  });

  it('選到天空或海面的分數，比選到主角低', () => {
    const person = grid(100, 100, (x, y) => (inBox(x, y, [40, 20, 60, 100]) ? 255 : 0));
    const sky = grid(100, 100, (_, y) => (y < 45 ? 255 : 0));
    expect(maskQuality(person, 100, 100)).toBeGreaterThan(maskQuality(sky, 100, 100) + 0.2);
    expect(maskQuality(new Uint8ClampedArray(10000), 100, 100)).toBe(0);
  });

  it('混進主角邊緣的藍天清掉；主角本來就是那個顏色就留著', () => {
    const [w, h, blue, white] = [120, 120, [90, 150, 210], [235, 235, 230]] as const;
    const body = [30, 20, 90, 120];
    const gap = [84, 60, 90, 70];
    const mask = Float32Array.from(grid(w, h, (x, y) => Number(inBox(x, y, body))));
    const tower = photo(w, h, (x, y) => [...(inBox(x, y, body) && !inBox(x, y, gap) ? white : blue)] as [number, number, number]);
    const cleared = clearLeaks(mask, tower, w, h, 4);
    expect(cleared[65 * w + 87]).toBeLessThan(0.1);
    expect(cleared[65 * w + 60]).toBe(1);

    const blueShirt = photo(w, h, (x, y) => [...(inBox(x, y, body) && y < 40 ? white : blue)] as [number, number, number]);
    expect(clearLeaks(mask, blueShirt, w, h, 4)[65 * w + 87]).toBe(1);
  });

  it('自動找主角時，先試和同一排景物不一樣的地方', () => {
    const n = 24;
    const beach = photo(n, n, (x, y) => (inBox(x, y, [6, 8, 9, 16]) ? [20, 20, 30] : y < 12 ? [120, 160, 170] : [200, 180, 140]));
    const [first] = standouts(beach, n);
    expect(first.x).toBeGreaterThan(6 / n);
    expect(first.x).toBeLessThan(9 / n);
    expect(first.y).toBeGreaterThan(8 / n);
    expect(first.y).toBeLessThan(16 / n);
  });
});

describe('巨字破框的排法', () => {
  const area = { x: 48, y: 96, w: 984, h: 1126 };
  const whole = { top: false, right: false, bottom: false, left: false };

  it('完整的主角，頭高出大字、腳踩出大字', () => {
    const { k, y, block } = breakoutLayout({ w: 438, h: 1434 }, whole, area, 700);
    expect(y).toBeLessThan(block.y - 100);
    expect(y + 1434 * k).toBeGreaterThan(block.y + block.h);
    expect(y).toBeGreaterThanOrEqual(area.y);
    expect(y + 1434 * k).toBeLessThanOrEqual(area.y + area.h + 1);
  });

  it('照片切到的那一邊對齊大字的邊，不讓斷面懸在白紙上', () => {
    const half = breakoutLayout({ w: 400, h: 500 }, { ...whole, bottom: true, right: true }, area, 700);
    expect(half.y + 500 * half.k).toBeCloseTo(half.block.y + half.block.h);
    expect(half.x + 400 * half.k).toBeCloseTo(area.x + area.w);
  });

  it('很扁的主角也留得住大字', () => {
    const { block } = breakoutLayout({ w: 900, h: 150 }, whole, area, 700);
    expect(block.h).toBeGreaterThan(400);
  });

  it('風景一定蓋滿大字，不會露出沒有照片的角落', () => {
    for (const from of [[0, 0], [500, 300], [1000, 600]] as [number, number][]) {
      const at = coverAt({ width: 1000, height: 600 }, area, { from, to: [540, 600] });
      expect(at.x).toBeLessThanOrEqual(area.x);
      expect(at.y).toBeLessThanOrEqual(area.y);
      expect(at.x + 1000 * at.k).toBeGreaterThanOrEqual(area.x + area.w - 0.01);
      expect(at.y + 600 * at.k).toBeGreaterThanOrEqual(area.y + area.h - 0.01);
    }
  });
});

describe('銀白網點的排法', () => {
  const page = { x: 0, y: 0, w: 1080, h: 1350 };

  it('橫的直的照片都蓋到頁尾和左右兩邊', () => {
    for (const [width, height] of [[1600, 900], [900, 1600], [1000, 1000]]) {
      for (const box of [undefined, { x0: width * 0.2, y0: height * 0.3, x1: width * 0.4, y1: height * 0.9 }]) {
        const at = silverLayout({ width, height }, box, page, 430);
        expect(at.x).toBeLessThanOrEqual(0);
        expect(at.x + width * at.k).toBeGreaterThanOrEqual(1080 - 0.01);
        expect(at.y + height * at.k).toBeGreaterThanOrEqual(1350 - 0.01);
      }
    }
  });

  it('大字的顏色從照片來，深到在銀白紙上看得清楚；黑白照片用墨灰', () => {
    const sand = pickInks(photo(20, 20, () => [200, 150, 90]));
    const [r, g, b] = sand.word;
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    const luminance = [r, g, b].map((v) => (v / 255) ** 2.2).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    expect((0.85 + 0.05) / (luminance + 0.05)).toBeGreaterThan(4.5);
    expect(pickInks(photo(20, 20, () => [128, 128, 128])).word).toEqual([62, 68, 76]);
  });
});

describe('海報上的英文字', () => {
  it('一個縣市配 TAIWAN，兩個縣市各一行，三個以上寫環島', () => {
    const { days } = buildPosterTrip(mockPenghuTripPlan);
    const first = (regions: Parameters<typeof suggestWords>[0]['regions']) => suggestWords({ regions, days }, 'pair')[0];
    expect(first(['tainan'])).toBe('TAINAN TAIWAN');
    expect(first(['tainan', 'kaohsiung'])).toBe('TAINAN KAOHSIUNG');
    expect(first(['taipei', 'yilan', 'hualien_taitung'])).toBe('AROUND TAIWAN');
    expect(first(['taipei', 'yilan', 'taipei'])).toBe('TAIPEI YILAN');
  });

  it('有燈塔就先建議 LIGHT，並配上自己的短詩', () => {
    const trip = structuredClone(buildPosterTrip(mockPenghuTripPlan));
    trip.days.flatMap((d) => d.rows).forEach((r) => {
      if (r.type === 'stop') Object.assign(r, { name: '漁翁島燈塔', tags: [] });
    });
    expect(suggestWords(trip, 'single')[0]).toBe('LIGHT');
    expect(poemFor('LIGHT')).not.toEqual(poemFor('自己打的字'));
  });

  it('自己打的字只留英文和數字；長字拆兩行，短字一行', () => {
    expect(cleanWord('  summer 夏天  break! ')).toBe('SUMMER BREAK');
    expect(cleanWord('夏天')).toBe('');
    expect(splitWord('LIGHTHOUSE')).toEqual(['LIGHT', 'HOUSE']);
    expect(splitWord('NEW TAIPEI TAIWAN')).toEqual(['NEW TAIPEI', 'TAIWAN']);
    expect(splitWord('TIDE')).toEqual(['TIDE']);
    expect([dayWord(1), dayWord(11)]).toEqual(['DAY ONE', 'DAY 11']);
  });
});
