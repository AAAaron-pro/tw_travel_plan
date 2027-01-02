import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CuratedSpotSchema, type RegionCode } from '../../schema/trip';
import { CURATED_SPOTS } from '../../data/curated/index';
import { GOV_OPEN_SPOTS } from '../../data/curated/gov_open';
import { PENGHU_SPOTS } from '../../data/curated/penghu';
import { XIAOLIUQIU_SPOTS } from '../../data/curated/xiaoliuqiu';
import { TAINAN_SPOTS } from '../../data/curated/tainan';
import { HUALIEN_TAITUNG_SPOTS } from '../../data/curated/hualien_taitung';
import { TAIPEI_SPOTS } from '../../data/curated/taipei';
import { OTHER_ISLANDS_SPOTS } from '../../data/curated/islands_other';
import {
  extractTipSentence,
  isDuplicateSpot,
  isFreeTicket,
  mapRegion,
  parseClosedDays,
  resolveAttractionPrice,
  resolveClosedDays,
  stripSpotNamePrefix,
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

  it('taipei 僅限定臺北市，不收錄新北市與基隆市', () => {
    expect(mapRegion('臺北市', '信義區')).toBe('taipei');
    expect(mapRegion('台北市', '大安區')).toBe('taipei');
    expect(mapRegion('新北市', '板橋區')).toBeNull();
    expect(mapRegion('基隆市', '仁愛區')).toBeNull();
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

  it('含收費但書（例如免費身分或全票80元）用寫的全票價', () => {
    const paid = resolveAttractionPrice(
      '全票：80元；免費身分：65歲以上',
      null,
      'https://example.tw',
      'indoor_backup'
    );
    expect(paid).toEqual({
      estimatedCostTwd: 80,
      priceSource: 'official',
      priceSourceUrl: 'https://example.tw/',
    });
  });

  it('沒寫票價時照類型估；只寫收費入園的不能當成免費', () => {
    const priceOf = (name: string, fee = '') => resolveAttractionPrice(fee, null, '', 'sightseeing', name);
    expect(priceOf('外埔漁港')).toEqual({ estimatedCostTwd: 0, priceSource: 'estimated_by_category' });
    expect(priceOf('紙教堂新故鄉見學園區', '收費入園，詳情請洽官網').estimatedCostTwd).toBe(100);
    expect(priceOf('赤崁樓')).toMatchObject({ estimatedCostTwd: 70, priceSource: 'web_search' });
  });

  it('tips 擷取不超過 60 字且空字串省略為 undefined', () => {
    expect(extractTipSentence('')).toBeUndefined();
    const longText = '這是一段很長的景點介紹文字用來驗證擷取功能是否確實限制在六十個字元以內而不會超出長度限制導致後續介面顯示版面混亂或過長文字。';
    const tip = extractTipSentence(longText, 60);
    expect(tip).toBeDefined();
    expect(tip!.length).toBeLessThanOrEqual(60);
  });

  it('去重 (a)：去掉【…】與「縣市：」前綴後互相包含（含複合景點），即使超過 150m 仍判重複', () => {
    expect(stripSpotNamePrefix('【澎湖】二崁聚落')).toBe('二崁聚落');
    expect(stripSpotNamePrefix('臺南市：奇美博物館')).toBe('奇美博物館');

    // 與現有精選名稱重疊
    expect(
      isDuplicateSpot(
        { region: 'penghu', name: '澎湖生活博物館', lat: 23.5669, lng: 119.5794 },
        { region: 'penghu', name: '澎湖生活博物館', lat: 23.5653, lng: 119.5802 }
      )
    ).toBe(true);
    expect(
      isDuplicateSpot(
        { region: 'xiaoliuqiu', name: '美人洞', lat: 22.3538, lng: 120.3732 },
        { region: 'xiaoliuqiu', name: '美人洞風景區與望海亭', lat: 22.348, lng: 120.37 }
      )
    ).toBe(true);
    expect(
      isDuplicateSpot(
        { region: 'xiaoliuqiu', name: '山豬溝', lat: 22.3385, lng: 120.3625 },
        { region: 'xiaoliuqiu', name: '山豬溝生態步道', lat: 22.335, lng: 120.36 }
      )
    ).toBe(true);
    expect(
      isDuplicateSpot(
        { region: 'orchid_island', name: '青青草原', lat: 22.0041, lng: 121.571 },
        { region: 'orchid_island', name: '蘭嶼青青草原日落步道', lat: 22.0085, lng: 121.5632 }
      )
    ).toBe(true);
    expect(
      isDuplicateSpot(
        { region: 'penghu', name: '【澎湖】二崁聚落', lat: 23.62, lng: 119.53 },
        { region: 'penghu', name: '二崁聚落保存區', lat: 23.6053, lng: 119.5186 }
      )
    ).toBe(true);
    expect(
      isDuplicateSpot(
        { region: 'tainan', name: '臺南市：奇美博物館', lat: 22.94, lng: 120.23 },
        { region: 'tainan', name: '奇美博物館', lat: 22.9347, lng: 120.226 }
      )
    ).toBe(true);

    // 開放資料彼此重複（綠島）
    expect(
      isDuplicateSpot(
        { region: 'green_island', name: '睡美人岩', lat: 22.654, lng: 121.50717 },
        { region: 'green_island', name: '哈巴狗與睡美人岩', lat: 22.65502, lng: 121.50952 }
      )
    ).toBe(true);
    expect(
      isDuplicateSpot(
        { region: 'green_island', name: '哈巴狗岩', lat: 22.65437, lng: 121.50962 },
        { region: 'green_island', name: '哈巴狗與睡美人岩', lat: 22.65502, lng: 121.50952 }
      )
    ).toBe(true);
    expect(
      isDuplicateSpot(
        { region: 'green_island', name: '綠島樓門岩', lat: 22.68105, lng: 121.51353 },
        { region: 'green_island', name: '牛頭山、樓門岩', lat: 22.67675, lng: 121.50767 }
      )
    ).toBe(true);
  });

  it('去重 (b)：不同名稱距離 < 150 公尺視為重複，>= 150 公尺保留', () => {
    const base = { region: 'penghu' as const, name: '甲景點', lat: 23.567, lng: 119.575 };
    // 約 111 公尺
    expect(isDuplicateSpot({ ...base, name: '完全不同名稱', lat: 23.568 }, base)).toBe(true);
    // 約 222 公尺
    expect(isDuplicateSpot({ ...base, name: '完全不同名稱', lat: 23.569 }, base)).toBe(false);
  });
});

describe('GOV_OPEN_SPOTS & CURATED_SPOTS integrity', () => {
  const existingSpots = [
    ...PENGHU_SPOTS,
    ...XIAOLIUQIU_SPOTS,
    ...TAINAN_SPOTS,
    ...HUALIEN_TAITUNG_SPOTS,
    ...TAIPEI_SPOTS,
    ...OTHER_ISLANDS_SPOTS,
  ];

  it('新產生的每一筆 GOV_OPEN_SPOTS 皆通過 CuratedSpotSchema.parse()', () => {
    expect(GOV_OPEN_SPOTS.length).toBeGreaterThan(0);
    for (const spot of GOV_OPEN_SPOTS) {
      expect(() => CuratedSpotSchema.parse(spot)).not.toThrow();
      expect(spot.source).toBe('gov_open');
      expect(spot.id.startsWith('gov-')).toBe(true);
    }
  });

  it('所有 region 為 taipei 的開放資料景點皆來自臺北市（不含基隆市、新北市）', () => {
    const taipeiGovSpots = GOV_OPEN_SPOTS.filter((s) => s.region === 'taipei');
    expect(taipeiGovSpots.length).toBeGreaterThan(0);
    for (const s of taipeiGovSpots) {
      expect(s.name).not.toMatch(/基隆|新北[:：]/);
    }

    const rawDir = path.join(process.env.LOCALAPPDATA ?? '', 'Temp', 'tw-gov-open-spots', 'extracted');
    const attrFile = path.join(rawDir, 'AttractionList.json');
    const restFile = path.join(rawDir, 'RestaurantList.json');
    if (fs.existsSync(attrFile) && fs.existsSync(restFile)) {
      const attrs = JSON.parse(fs.readFileSync(attrFile, 'utf8').replace(/^\uFEFF/, '')).Attractions as Array<{
        AttractionID: string;
        PostalAddress?: { City?: string };
      }>;
      const rests = JSON.parse(fs.readFileSync(restFile, 'utf8').replace(/^\uFEFF/, '')).Restaurants as Array<{
        RestaurantID: string;
        PostalAddress?: { City?: string };
      }>;
      const cityById = new Map<string, string | undefined>();
      for (const a of attrs) cityById.set(`gov-${a.AttractionID.trim()}`, a.PostalAddress?.City);
      for (const r of rests) cityById.set(`gov-${r.RestaurantID.trim()}`, r.PostalAddress?.City);

      for (const s of taipeiGovSpots) {
        expect(cityById.get(s.id), `${s.id} ${s.name} should be in 臺北市`).toBe('臺北市');
      }
    }
  });

  it('GOV_OPEN_SPOTS 與現有精選及彼此之間同地區無重複景點', () => {
    for (const spot of GOV_OPEN_SPOTS) {
      for (const ex of existingSpots) {
        expect(
          isDuplicateSpot(spot, ex),
          `open spot ${spot.name} (${spot.id}) duplicates existing ${ex.name} (${ex.id})`
        ).toBe(false);
      }
    }
    for (let i = 0; i < GOV_OPEN_SPOTS.length; i += 1) {
      for (let j = i + 1; j < GOV_OPEN_SPOTS.length; j += 1) {
        expect(
          isDuplicateSpot(GOV_OPEN_SPOTS[i], GOV_OPEN_SPOTS[j]),
          `open spots duplicate: ${GOV_OPEN_SPOTS[i].name} vs ${GOV_OPEN_SPOTS[j].name}`
        ).toBe(false);
      }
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
