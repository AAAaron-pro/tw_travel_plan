import { describe, expect, it } from 'vitest';
import type { CuratedSpot, DayStop, TripInput } from '../../schema/trip';
import {
  buildDayPlans,
  buildGoogleMapsPlaceUrl,
  recalculateDaySchedule,
} from '../planner';

function makeSpot(
  overrides: Partial<CuratedSpot> & Pick<CuratedSpot, 'id' | 'region' | 'name' | 'lat' | 'lng'>,
): CuratedSpot {
  return {
    category: 'sightseeing',
    stayMinutes: 60,
    closedDays: [],
    isIndoor: false,
    wheelchairAndStrollerFriendly: false,
    estimatedCostTwd: 0,
    source: 'curated',
    ...overrides,
  };
}

function getQuery(url: string): string | null {
  return new URL(url).searchParams.get('query');
}

describe('buildGoogleMapsPlaceUrl', () => {
  it('一般長名稱網址帶景點名稱並去掉括號與複合後段', () => {
    const palaceMuseum = makeSpot({
      id: 'tp-palace-museum',
      region: 'taipei',
      name: '國立故宮博物院',
      area: '士林區',
      lat: 25.1024,
      lng: 121.5485,
    });
    const erkan = makeSpot({
      id: 'ph-erkan-village',
      region: 'penghu',
      name: '二崁聚落保存區',
      area: '西嶼鄉',
      lat: 23.6053,
      lng: 119.5186,
    });
    const beihaiTunnel = makeSpot({
      id: 'ms-beihai-tunnel',
      region: 'matsu',
      name: '南竿北海坑道與大漢據點',
      area: '南竿鄉',
      lat: 26.1436,
      lng: 119.9275,
    });

    expect(getQuery(buildGoogleMapsPlaceUrl(palaceMuseum))).toBe('國立故宮博物院');
    expect(getQuery(buildGoogleMapsPlaceUrl(erkan))).toBe('二崁聚落保存區');
    expect(getQuery(buildGoogleMapsPlaceUrl(beihaiTunnel))).toBe('南竿北海坑道');
  });

  it('短名稱或容易撞名的名稱會在後面加上縣市中文名', () => {
    const shortTemple = makeSpot({
      id: 'tn-tianhou-short',
      region: 'tainan',
      name: '天后宮',
      lat: 22.9966,
      lng: 120.20149,
    });
    const confucius = makeSpot({
      id: 'tn-confucius',
      region: 'tainan',
      name: '孔廟',
      lat: 22.9904,
      lng: 120.2044,
    });
    const oldStreet = makeSpot({
      id: 'ntpc-old-street',
      region: 'new_taipei',
      name: '老街',
      lat: 25.1095,
      lng: 121.8452,
    });
    const tainanTianhou = makeSpot({
      id: 'gov-Attraction_395000000A_000675',
      region: 'tainan',
      name: '祀典大天后宮(寧靖王府邸)',
      area: '中西區',
      lat: 22.9966,
      lng: 120.20149,
    });

    expect(getQuery(buildGoogleMapsPlaceUrl(shortTemple))).toBe('天后宮 台南');
    expect(getQuery(buildGoogleMapsPlaceUrl(confucius))).toBe('孔廟 台南');
    expect(getQuery(buildGoogleMapsPlaceUrl(oldStreet))).toBe('老街 新北');
    expect(getQuery(buildGoogleMapsPlaceUrl(tainanTianhou))).toBe('祀典大天后宮 台南');
  });

  it('名稱已包含縣市（含臺／台異體）時不重複加上縣市', () => {
    const tainanTemple = makeSpot({
      id: 'tn-city-temple',
      region: 'tainan',
      name: '臺南天后宮',
      lat: 22.9966,
      lng: 120.20149,
    });
    const penghuBridge = makeSpot({
      id: 'ph-bridge',
      region: 'penghu',
      name: '澎湖跨海大橋與通梁古榕',
      lat: 23.6494,
      lng: 119.5467,
    });

    expect(getQuery(buildGoogleMapsPlaceUrl(tainanTemple))).toBe('臺南天后宮');
    expect(getQuery(buildGoogleMapsPlaceUrl(penghuBridge))).toBe('澎湖跨海大橋');
  });

  it('有 googlePlaceId 時帶上 query_place_id 參數', () => {
    const spot = makeSpot({
      id: 'tp-test',
      region: 'taipei',
      name: '國立故宮博物院',
      lat: 25.1024,
      lng: 121.5485,
      googlePlaceId: 'ChIJ_example_place_id',
    });
    const parsed = new URL(buildGoogleMapsPlaceUrl(spot));
    expect(parsed.searchParams.get('query')).toBe('國立故宮博物院');
    expect(parsed.searchParams.get('query_place_id')).toBe('ChIJ_example_place_id');
  });

  it('buildDayPlans 與 recalculateDaySchedule 輸出的 googleMapsUrl 皆共用 buildGoogleMapsPlaceUrl', () => {
    const spot = makeSpot({
      id: 'tp-palace-museum',
      region: 'taipei',
      name: '國立故宮博物院',
      lat: 25.1024,
      lng: 121.5485,
    });
    const input: TripInput = {
      origin: 'taipei_keelung',
      destination: 'taipei',
      startDate: '2027-01-10',
      days: 1,
      budgetPerPersonTwd: 3000,
      lodgingTier: 'none',
      group: {
        adult: 2,
        collegeStudent: 0,
        senior65Plus: 0,
        child3To12: 0,
        infantUnder3: 0,
        disabled: 0,
        disabledCompanion: 0,
        offshoreResidentCount: 0,
      },
      passes: { tpassRegion: 'none' },
      preferredTransport: ['taiwan_tourist_shuttle'],
      pace: 'balanced',
    };

    const days = buildDayPlans(input, [spot]);
    expect(days[0].stops[0].googleMapsUrl).toBe(buildGoogleMapsPlaceUrl(spot));
    expect(getQuery(days[0].stops[0].googleMapsUrl)).toBe('國立故宮博物院');

    const rawStop: DayStop = {
      stopId: 's1',
      spot,
      startTime: '09:00',
      endTime: '10:00',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=25.1024,121.5485',
    };
    const recalced = recalculateDaySchedule([rawStop], ['taiwan_tourist_shuttle']);
    expect(getQuery(recalced.stops[0].googleMapsUrl)).toBe('國立故宮博物院');
  });
});
