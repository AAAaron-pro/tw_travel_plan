import { describe, expect, it } from 'vitest';
import { REGION_SPOT_COUNTS } from '../../data/regions';
import { loadSpotsByRegion } from '../../data/curated/index';
import type { RegionCode } from '../../schema/trip';
import { estimateStayMinutes } from './stay-time';

describe('停留時間照景點類型估', () => {
  it.each([
    ['外埔漁港', 40],
    ['外垵漁港觀景台', 40],
    ['布袋漁港觀光魚市', 60],
    ['青山瀑布步道', 60],
    ['三叉埤古道', 90],
    ['劍湖山世界主題樂園', 180],
    ['卡滋爆米花觀光工廠樂園', 90],
    ['高美濕地・高美野生動物保護區', 60],
    ['雅聞峇里海岸觀光工廠', 90],
    ['阿里山國家森林遊樂區', 150],
    ['烏來瀑布遊客中心', 30],
    ['高雄燈塔(旗津旗后燈塔)', 35],
    ['海口放送台西老街', 90],
    ['士林神農宮', 30],
    ['木柵吊橋＆木柵教會', 30],
    ['看不出是什麼的地方', 60],
  ])('%s 停 %i 分', (name, minutes) => {
    expect(estimateStayMinutes(name, 60)).toBe(minutes);
  });

  it('分區資料用的是同一套規則，沒有整批填同一個數字', async () => {
    const regions = Object.keys(REGION_SPOT_COUNTS) as RegionCode[];
    const spots = (await Promise.all(regions.map((r) => loadSpotsByRegion(r)))).flat();
    const gov = spots.filter((s) => s.id.startsWith('gov-Attraction'));
    expect(gov.length).toBeGreaterThan(3000);
    const wrong = gov.filter((s) => s.stayMinutes !== estimateStayMinutes(s.name, s.isIndoor ? 70 : 60));
    expect(wrong.map((s) => `${s.name} ${s.stayMinutes}`)).toEqual([]);
  });
});
