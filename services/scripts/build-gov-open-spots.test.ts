import { describe, expect, it } from 'vitest';
import { CuratedSpotSchema, type RegionCode } from '../../schema/trip';
import { CURATED_SPOTS } from '../../data/curated/index';
import { GOV_OPEN_SPOTS } from '../../data/curated/gov_open';
import {
  extractTipSentence,
  isDuplicateSpot,
  isFreeTicket,
  mapRegion,
  parseClosedDays,
  resolveAttractionPrice,
  resolveClosedDays,
} from './build-gov-open-spots';

const NINE_REGIONS: RegionCode[] = [
  'penghu',
  'xiaoliuqiu',
  'taipei',
  'tainan',
  'hualien_taitung',
  'kinmen',
  'matsu',
  'green_island',
  'orchid_island',
];

describe('parseClosedDays / resolveClosedDays (reusing parse-open-time.ts)', () => {
  it('解析明確單日休館：「週一休館」→ [1]', () => {
    expect(parseClosedDays('週一休館')).toEqual({
      closedDays: [1],
      confident: true,
    });
    expect(resolveClosedDays('週一休館')).toEqual({
      closedDays: [1],
      hoursVerified: true,
    });
  });

  it('解析多日公休：「每週一、二公休」→ [1, 2]', () => {
    expect(resolveClosedDays('每週一、二公休')).toEqual({
      closedDays: [1, 2],
      hoursVerified: true,
    });
  });

  it('不明確文字：「依現場公告」→ [] 且 hoursVerified 為 false', () => {
    expect(resolveClosedDays('依現場公告')).toEqual({
      closedDays: [],
      hoursVerified: false,
    });
  });

  it('不定休或空值不猜測，維持未確認', () => {
    expect(resolveClosedDays('不定休')).toEqual({
      closedDays: [],
      hoursVerified: false,
    });
    expect(resolveClosedDays('')).toEqual({
      closedDays: [],
      hoursVerified: false,
    });
  });

  it('支援「週一：公休」「週二：公休」與全年無休', () => {
    expect(resolveClosedDays('週一：公休 週二：公休 週三：13:00~18:00')).toEqual({
      closedDays: [1, 2],
      hoursVerified: true,
    });
    expect(resolveClosedDays('全年無休')).toEqual({
      closedDays: [],
      hoursVerified: true,
    });
  });

  it('isFreeTicket 與 resolveAttractionPrice 共用免費判斷邏輯', () => {
    expect(isFreeTicket('免費參觀')).toBe(true);
    expect(isFreeTicket('全票：80元；免費身分：65歲以上')).toBe(false);
    expect(isFreeTicket('')).toBeNull();
  });
});

describe('mapRegion', () => {
  it('正確區分台東離島與本島、連江縣與未收錄縣市', () => {
    expect(mapRegion('台東縣', '綠島鄉')).toBe('green_island');
    expect(mapRegion('臺東縣', '綠島鄉')).toBe('green_island');
    expect(mapRegion('台東縣', '蘭嶼鄉')).toBe('orchid_island');
    expect(mapRegion('台東縣', '台東市')).toBe('hualien_taitung');
    expect(mapRegion('花蓮縣', '花蓮市')).toBe('hualien_taitung');
    expect(mapRegion('連江縣', '南竿鄉')).toBe('matsu');
    expect(mapRegion('屏東縣', '琉球鄉')).toBe('xiaoliuqiu');
    expect(mapRegion('屏東縣', '恆春鎮')).toBeNull();
    expect(mapRegion('台中市', '西屯區')).toBeNull();
  });
});

describe('resolveAttractionPrice & helpers', () => {
  it('僅明確免費時標示 official 0 元並附網址', () => {
    const free = resolveAttractionPrice('免費參觀', null, 'https://example.tw', 'sightseeing');
    expect(free).toEqual({
      estimatedCostTwd: 0,
      priceSource: 'official',
      priceSourceUrl: 'https://example.tw/',
    });

    const freeNoUrl = resolveAttractionPrice('免費入園', null, '', 'sightseeing');
    expect(freeNoUrl.priceSource).toBe('official');
    expect(freeNoUrl.priceSourceUrl).toBe('https://data.gov.tw/dataset/7777');
  });

  it('含收費但書（例如免費身分或全票80元）改依分類估價', () => {
    const paid = resolveAttractionPrice(
      '全票：80元；免費身分：65歲以上',
      null,
      'https://example.tw',
      'indoor_backup'
    );
    expect(paid).toEqual({
      estimatedCostTwd: 50,
      priceSource: 'estimated_by_category',
    });
  });

  it('tips 擷取不超過 60 字且空字串省略為 undefined', () => {
    expect(extractTipSentence('')).toBeUndefined();
    const longText = '這是一段很長的景點介紹文字用來驗證擷取功能是否確實限制在六十個字元以內而不會超出長度限制導致後續介面顯示版面混亂或過長文字。';
    const tip = extractTipSentence(longText, 60);
    expect(tip).toBeDefined();
    expect(tip!.length).toBeLessThanOrEqual(60);
  });

  it('200 公尺內相似名稱視為重複，超過 200 公尺保留', () => {
    const base = { region: 'penghu' as const, name: '澎湖生活博物館', lat: 23.567, lng: 119.575 };
    expect(isDuplicateSpot({ ...base, lat: 23.5675, name: '澎湖生活博物館（本館）' }, base)).toBe(true);
    expect(isDuplicateSpot({ ...base, lat: 23.571 }, base)).toBe(false);
  });
});

describe('GOV_OPEN_SPOTS & CURATED_SPOTS integrity', () => {
  it('新產生的每一筆 GOV_OPEN_SPOTS 皆通過 CuratedSpotSchema.parse()', () => {
    expect(GOV_OPEN_SPOTS.length).toBeGreaterThan(0);
    for (const spot of GOV_OPEN_SPOTS) {
      expect(() => CuratedSpotSchema.parse(spot)).not.toThrow();
      expect(spot.source).toBe('gov_open');
      expect(spot.id.startsWith('gov-')).toBe(true);
    }
  });

  it('9 個目標地區（不含 other_tw）每個現有加新增至少 12 筆', () => {
    for (const region of NINE_REGIONS) {
      const count = CURATED_SPOTS.filter((s) => s.region === region).length;
      expect(count, `region ${region} should have >= 12 spots`).toBeGreaterThanOrEqual(12);
    }
  });

  it('CURATED_SPOTS 所有 id 不重複', () => {
    const ids = CURATED_SPOTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
