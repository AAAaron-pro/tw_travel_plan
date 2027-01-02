import { describe, expect, it } from 'vitest';
import { REGION_SPOT_COUNTS } from '../../data/regions';
import { loadSpotsByRegion } from '../../data/curated/index';
import type { RegionCode } from '../../schema/trip';
import { adultTicketTwd, estimateSpotCost, KNOWN_PRICES } from './spot-cost';

describe('門票說明讀出一般成人票價', () => {
  it.each([
    ['全票220元-國中(含)以上團體票200元-40人(含)以上之團體', 220],
    ['全票〈12歲以上〉：200元(全抵館內消費)優惠票〈學童6-12歲〉：100元', 200],
    ['成人票 (18歲以上)：300元未成年票', 300],
    ['一般票(身高140公分以上者)：250元(可折抵150元)', 250],
    ['全票及套票均含100元滿百折抵劵可使用。 全票 500元 限定優惠價450元', 500],
    ['門票：80元/人', 80],
    ['100元/人', 100],
    ['無門票', 0],
    ['免費參觀', 0],
    ['緬甸街區導覽每人650元', undefined],
    ['館內免費參觀，導覽清潔費30元', undefined],
    ['旗袍租賃600元(套/天)起', undefined],
    ['收費入園', undefined],
    ['', undefined],
  ])('%s → %s', (text, twd) => {
    expect(adultTicketTwd(text)).toBe(twd);
  });
});

describe('沒公布票價時照類型估', () => {
  it.each([
    ['外埔漁港', 0],
    ['青山瀑布步道', 0],
    ['士林神農宮', 0],
    ['烏來瀑布遊客中心', 0],
    ['墾丁國家森林遊樂區', 150],
    ['士林夜市', 200],
    ['雲仙樂園', 400],
    ['基隆嶼', 100],
    ['看不出是什麼的地方', 50],
  ])('%s 估 %i 元', (name, twd) => {
    expect(estimateSpotCost(name, 50)).toBe(twd);
  });

  it('分區資料已套用：查過價的名稱都對得到景點，漁港不再收 100 元', async () => {
    const regions = Object.keys(REGION_SPOT_COUNTS) as RegionCode[];
    const spots = (await Promise.all(regions.map((r) => loadSpotsByRegion(r)))).flat();
    for (const [name, { twd }] of Object.entries(KNOWN_PRICES)) {
      expect(spots.find((s) => s.name === name)?.estimatedCostTwd, name).toBe(twd);
    }
    const harbours = spots.filter((s) => s.id.startsWith('gov-Attraction') && s.name.endsWith('漁港'));
    expect(harbours.length).toBeGreaterThan(20);
    expect(harbours.filter((s) => s.estimatedCostTwd > 0).map((s) => s.name)).toEqual([]);
  });
});
