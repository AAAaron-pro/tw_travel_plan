import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CuratedSpot } from '../../schema/trip';
import { loadLocalPicks, planHoursFor, toSpot, withHighlights, type LocalPlace } from './local-picks';

const place: LocalPlace = {
  style: '麵飯老攤',
  id: 'pick-tainan-99',
  name: '測試小店',
  region: 'tainan',
  area: '中西區',
  address: '台南市中西區測試路 1 號',
  lat: 22.99,
  lng: 120.2,
  kind: 'cafe',
  tags: ['relax'],
  why: '老屋二樓靠窗的位子可以看街景。',
  stayMinutes: 60,
  costTwd: 0,
  closedDays: [1],
  isIndoor: true,
  sources: ['https://example.com/a'],
  checked: '2026-12-23',
};

describe('在地店家轉成景點資料', () => {
  it('免費的留 0 元，咖啡店不算一頓正餐，酒吧和體驗不自動排', () => {
    expect(toSpot(place)).toMatchObject({ estimatedCostTwd: 0, category: 'food', isLocalPick: true });
    expect(toSpot(place).tags).toContain('afternoon_tea');
    expect(toSpot({ ...place, kind: 'restaurant', tags: ['meal', 'afternoon_tea'] }).tags).not.toContain('afternoon_tea');
    expect(toSpot({ ...place, kind: 'bar' }).isActivity).toBe(true);
    expect(toSpot({ ...place, kind: 'shop', isIndoor: false }).category).toBe('sightseeing');
    expect(toSpot({ ...place, closedDaysUnknown: true }).tips).toContain('公休日沒查到');
  });

  it('查不到營業時間的，從介紹抓保守時段給排程用；查得到的不假設', () => {
    const hours = (over: Partial<LocalPlace>) => planHoursFor({ ...place, ...over })?.map((h) => `${h.open}-${h.close}`);
    expect(hours({ kind: 'snack', why: '清晨四點就開的早餐店' })).toEqual(['06:00-11:00']);
    expect(hours({ kind: 'restaurant', why: '老宿舍裡的早午餐' })).toEqual(['09:00-14:00']);
    expect(hours({ kind: 'snack', why: '下班後的宵夜滷味' })).toEqual(['18:00-23:00']);
    expect(hours({ kind: 'restaurant', why: '晚上才開的部落料理' })).toEqual(['18:00-23:00']);
    expect(hours({ kind: 'snack', why: '想加雞腿要早點到' })).toEqual(['11:00-18:00']);
    expect(hours({ kind: 'restaurant', why: '家常菜' })).toEqual(['11:30-14:00', '17:30-20:30']);
    expect(hours({ kind: 'hidden_spot' })).toBeUndefined();
    const listed = toSpot({ ...place, openHours: [{ open: '08:00', close: '17:00' }] });
    expect(listed.planHours).toBeUndefined();
    expect(toSpot(place).openHours).toBeUndefined();
  });

  it('逛街清單只掛到對應的景點', () => {
    const [a, b] = ['a', 'b'].map((id) => ({ ...toSpot(place), id }));
    const picks = [{ name: '布料行', note: '二樓剪布' }];
    const done = withHighlights([a, b], [{ spotId: 'b', name: '街', region: 'tainan', picks, sources: [] }]);
    expect(done.map((s) => s.highlights)).toEqual([undefined, picks]);
  });

  it('資料檔：編號不重複、每家都有進到分區資料、每個逛街區都掛得上', () => {
    const { places, guides } = loadLocalPicks();
    const built = new Map(
      readdirSync('data/regions')
        .filter((f) => f.endsWith('.json'))
        .flatMap((f) => JSON.parse(readFileSync(`data/regions/${f}`, 'utf8')) as CuratedSpot[])
        .map((s) => [s.id, s]),
    );
    expect(new Set(places.map((p) => p.id)).size).toBe(places.length);
    expect(places.filter((p) => !built.has(p.id)).map((p) => p.name)).toEqual([]);
    expect(guides.filter((g) => !built.get(g.spotId ?? g.spot!.id)?.highlights).map((g) => g.name)).toEqual([]);
    expect(places.filter((p) => p.sources.length === 0).map((p) => p.name)).toEqual([]);
  });
});
