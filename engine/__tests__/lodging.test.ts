import { describe, expect, it } from 'vitest';
import { loadLodgingByRegion } from '../../data/lodging';
import { mockPenghuTripPlan } from '../../schema/mockTripData';
import { RegionCodeSchema, type DayPlan, type LodgingPlace } from '../../schema/trip';
import { lodgingFeatures, lodgingIntro, toLodgingPlace } from '../../services/scripts/build-lodging';
import { pickLodging } from '../lodging';

const spotAt = (lat: number, lng: number, area = '馬公市'): DayPlan => {
  const day = mockPenghuTripPlan.days[0];
  const stop = day.stops[0];
  return { ...day, stops: [{ ...stop, spot: { ...stop.spot, lat, lng, area } }] };
};
const place = (name: string, over: Partial<LodgingPlace> = {}): LodgingPlace => ({
  name, city: '澎湖縣', town: '馬公市', lat: 23.57, lng: 119.57, kind: 'hotel', rooms: 10, lowTwd: 3000, highTwd: 4000, ...over,
});
const day = spotAt(23.57, 119.57);
const names = (places: LodgingPlace[], ...rest: [DayPlan?, number?]) =>
  pickLodging(places, 'penghu', day, rest[0] ?? day, 'standard', rest[1]).picks.map((p) => p.name);

describe('pickLodging', () => {
  it('只挑選定價位、房間夠、同一座島，近的在前', () => {
    const places = [
      place('遠', { lat: 23.6 }),
      place('近'),
      place('太貴', { lowTwd: 4500 }),
      place('太便宜', { lowTwd: 2199 }),
      place('房間不夠', { rooms: 1 }),
      place('別的島', { town: '七美鄉' }),
      place('超過 15 公里', { lat: 23.75 }),
    ];
    expect(names(places, day, 2)).toEqual(['近', '遠']);
  });

  it('隔天第一站的方向也算進去', () => {
    const places = [place('反方向', { lat: 23.55 }), place('順路', { lat: 23.6 })];
    expect(names(places, spotAt(23.63, 119.57))[0]).toBe('順路');
  });

  it('附近沒有選定價位時改列其他價位並標明', () => {
    const result = pickLodging([place('貴的', { lowTwd: 8000 })], 'penghu', day, day, 'budget');
    expect(result.tierMatched).toBe(false);
    expect(result.picks).toHaveLength(1);
  });

  it('最後一天與不住宿時不推薦', () => {
    expect(pickLodging([place('a')], 'penghu', day, undefined, 'standard').picks).toEqual([]);
    expect(pickLodging([place('a')], 'penghu', day, day, 'none').picks).toEqual([]);
  });
});

describe('旅宿名單', () => {
  const raw = {
    HotelName: '測試 民宿', PositionLat: 23.5, PositionLon: 119.5, HotelClasses: [4], ServiceStatus: 1,
    TotalRooms: 5, LowestPrice: 2000, CeilingPrice: 3000, PostalAddress: { City: '臺東縣', Town: '綠島鄉' },
  };

  it('轉換地區與類型，擋掉誤植房價', () => {
    expect(toLodgingPlace(raw)).toMatchObject({ region: 'green_island', place: { kind: 'homestay', city: '台東縣' } });
    expect(toLodgingPlace({ ...raw, LowestPrice: 5 })).toBeNull();
    expect(toLodgingPlace({ ...raw, CeilingPrice: 693000 })?.place.highTwd).toBe(2000);
  });

  it('22 區都有名單，欄位合理', async () => {
    for (const region of RegionCodeSchema.options.filter((r) => r !== 'other_tw')) {
      const places = await loadLodgingByRegion(region);
      expect(places.length, region).toBeGreaterThan(30);
      expect(places.every((p) => p.name && p.town && p.rooms > 0 && p.lowTwd >= 500 && p.highTwd >= p.lowTwd), region).toBe(true);
    }
  });
});

describe('旅宿特色', () => {
  const none = { stations: [], markets: [] };
  const at = { lat: 25.04, lng: 121.53 };

  it('只認這間自己有的，不把附近景點或膠囊咖啡機算進去', () => {
    expect(lodgingFeatures('海景房，歡迎包棟，有溜滑梯，寵物友善旅宿', at, none)).toEqual(['海景', '親子', '寵物友善', '包棟']);
    expect(lodgingFeatures('開車可到內灣老街、北埔古蹟、清泉溫泉風景區，附膠囊咖啡機', at, none)).toEqual([]);
  });

  it('離車站、夜市走得到才算', () => {
    const near = { lat: 25.044, lng: 121.53 };
    const far = { lat: 25.06, lng: 121.53 };
    expect(lodgingFeatures('', at, { stations: [near], markets: [far] })).toEqual(['走路到車站']);
  });
});

describe('旅宿介紹', () => {
  it('挑第一句有實際內容的，空話和誇口的不收', () => {
    expect(lodgingIntro('位於南投縣的民宿')).toBeUndefined();
    expect(lodgingIntro('給您最溫馨浪漫的美好回憶，期待您的光臨！')).toBeUndefined();
    expect(lodgingIntro('全世界最漂亮的頂級總統套房，步行就到海邊。')).toBeUndefined();
    expect(lodgingIntro('歡迎光臨！<br>距離火車站步行約 5 分鐘，樓下就是夜市。')).toBe(
      '距離火車站步行約 5 分鐘，樓下就是夜市'
    );
  });

  it('太長就斷在標點並加刪節號', () => {
    const intro = lodgingIntro(`鄰近海邊的老屋民宿有五間房，${'每間都看得到海景而且有大窗'.repeat(5)}`)!;
    expect(intro).toMatch(/…$/);
    expect(intro.length).toBeLessThanOrEqual(60);
  });
});
