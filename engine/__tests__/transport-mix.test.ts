import { describe, expect, it } from 'vitest';
import { loadSpotsByRegion } from '../../data/curated/index';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import type { RegionCode, TransportPreference, TripInput } from '../../schema/trip';
import { generateCompleteTripPlan } from '../index';
import { estimateLocalLeg } from '../planner';

const adults = { ...mockPenghuTripPlan.input.group, adult: 2, student: 0, senior65Plus: 0, child3To12: 0, infantUnder3: 0, disabled: 0, disabledCompanion: 0 };
const plan = async (route: [RegionCode, number][], preferredTransport: TransportPreference[], group: TripInput['group'] = adults) => {
  const spots = (await Promise.all(route.map(([r]) => loadSpotsByRegion(r)))).flat();
  return generateCompleteTripPlan(
    {
      ...mockPenghuTripPlan.input, origin: 'taipei_keelung', destination: route[0][0], startDate: '2027-01-12',
      days: route.reduce((s, [, d]) => s + d, 0), mustVisit: undefined, preferredTransport, group,
      route: route.length > 1 ? route.map(([region, days]) => ({ region, days })) : undefined,
    },
    spots,
  );
};
const isLongHaul = (notes: string[]) =>
  notes.some((n) => n.startsWith('跨縣市移動') || n.includes('去回程'));
const localLegs = async (...args: Parameters<typeof plan>) =>
  (await plan(...args)).days.flatMap((d) => d.legs).filter((l) => !isLongHaul(l.discountNotes));

const TAIPEI: [RegionCode, number][] = [['taipei', 4]];
const a = { lat: 25.03, lng: 121.5, region: 'taipei' as const };
const north = (roadKm: number, region: RegionCode = 'taipei') => ({ lat: a.lat + roadKm / 1.3 / 111.2, lng: a.lng, region });

describe('當地交通不混搭', () => {
  it.each([
    [['tra', 'youbike', 'rental_car'], 'rental_car'],
    [['tra', 'taiwan_tourist_shuttle', 'rental_car'], 'rental_car'],
    [['tra', 'youbike', 'scooter'], 'scooter'],
    [['scooter', 'rental_car'], 'rental_car'],
  ] as [TransportPreference[], string][])('%s：租了車，當地整趟都用 %s', async (pref, vehicle) => {
    const modes = new Set((await localLegs(TAIPEI, pref)).map((l) => l.mode));
    expect([...modes]).toEqual([vehicle]);
  });

  it('沒租車就不會出現租車或機車', async () => {
    const modes = (await localLegs(TAIPEI, ['hsr', 'tra', 'taiwan_tourist_shuttle', 'youbike'])).map((l) => l.mode);
    expect(modes).not.toContain('rental_car');
    expect(modes).not.toContain('scooter');
    expect(modes).toContain('youbike');
    expect(modes).toContain('taiwan_tourist_shuttle');
  });

  it('公車和 YouBike 挑比較快的，跟勾選順序無關', () => {
    for (const pref of [['taiwan_tourist_shuttle', 'youbike'], ['youbike', 'taiwan_tourist_shuttle']] as TransportPreference[][]) {
      expect(estimateLocalLeg(a, north(2), pref).mode).toBe('youbike');
      expect(estimateLocalLeg(a, north(4), pref).mode).toBe('taiwan_tourist_shuttle');
    }
    // 用走的就到，不必特地借車
    expect(estimateLocalLeg(a, north(0.5), ['youbike']).mode).toBe('taiwan_tourist_shuttle');
    // 澎湖沒有 YouBike
    expect(estimateLocalLeg({ ...a, region: 'penghu' }, north(2, 'penghu'), ['youbike']).mode).toBe('taiwan_tourist_shuttle');
  });

  it('同行有長輩就不排 YouBike', async () => {
    const modes = (await localLegs(TAIPEI, ['tra', 'youbike'], { ...adults, senior65Plus: 1 })).map((l) => l.mode);
    expect(modes).not.toContain('youbike');
  });

  it('換縣市搭車過去時，提醒先還車、到了再租；開車過去就不用', async () => {
    const transferNotes = async (pref: TransportPreference[]) =>
      (await plan([['taichung', 2], ['nantou', 2]], pref)).days.flatMap((d) => d.legs)
        .find((l) => l.discountNotes.some((n) => n.startsWith('跨縣市移動')))!.discountNotes.join();
    expect(await transferNotes(['tra', 'scooter'])).toContain('先還機車，到了再租');
    expect(await transferNotes(['tra', 'rental_car'])).not.toContain('先還');
    expect(await transferNotes(['tra', 'taiwan_tourist_shuttle'])).not.toContain('先還');
  });
});
