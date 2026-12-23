import { describe, expect, it } from 'vitest';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { CuratedSpot, TransportLeg } from '../../schema/trip';
import { adviseLeg } from '../legOptions';
import { estimateLocalLeg, WALK_NOTE } from '../planner';

const base = mockPenghuTripPlan.days[0].stops[0].spot;
const at = (km: number, region: CuratedSpot['region'] = 'taipei'): CuratedSpot => ({
  ...base, region, lat: 25.04 + km / 1.3 / 111.2, lng: 121.53,
});
const people = (adult: number, more = {}) => ({
  ...mockPenghuTripPlan.input.group, adult, collegeStudent: 0, senior65Plus: 0, child3To12: 0, infantUnder3: 0, disabled: 0, disabledCompanion: 0, ...more,
});
const advise = (km: number, group = people(4), over: Partial<TransportLeg> = {}, region?: CuratedSpot['region']) => {
  const [from, to] = [at(0, region), at(km, region)];
  const mode = over.mode ?? 'taiwan_tourist_shuttle';
  const leg: TransportLeg = {
    mode, from: 'a', to: 'b', estimatedMinutes: estimateLocalLeg(from, to, [mode]).minutes,
    source: 'distance_estimate', groupTotalFareTwd: 60, discountNotes: [], ...over,
  };
  return adviseLeg(leg, from, to, group);
};
const kinds = (a: ReturnType<typeof advise>) => a.alternatives.map((o) => o.kind);

describe('每一段的交通建議', () => {
  it('近的走路、4 個人中程分攤計程車、1 個人搭車', () => {
    expect(advise(1).switchTo?.kind).toBe('walk');
    expect(advise(7).switchTo).toMatchObject({ kind: 'taxi', groupFareTwd: 230 });
    expect(advise(7, people(1)).switchTo).toBeUndefined();
  });

  it('5 個人要叫兩台車，車資跟著加倍', () => {
    const taxi = (n: number) => advise(5, people(n)).alternatives.find((o) => o.kind === 'taxi')!.groupFareTwd;
    expect(taxi(5)).toBeGreaterThan(taxi(4) * 1.9);
  });

  it('帶長輩或小孩不列 YouBike，沒有站點的縣市也不列', () => {
    expect(kinds(advise(3))).toContain('youbike');
    expect(kinds(advise(3, people(2, { senior65Plus: 1 })))).not.toContain('youbike');
    expect(kinds(advise(3, people(2), {}, 'yilan'))).not.toContain('youbike');
  });

  it('自己開車就跟著車走；小琉球不建議計程車；走路就到的不再給選擇', () => {
    expect(advise(8, people(4), { mode: 'rental_car' }).alternatives).toEqual([]);
    expect(kinds(advise(8, people(4), {}, 'xiaoliuqiu'))).not.toContain('taxi');
    expect(advise(0.5, people(4), { discountNotes: [WALK_NOTE] }).alternatives).toEqual([]);
  });
});
