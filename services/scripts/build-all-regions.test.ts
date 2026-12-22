import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CuratedSpotSchema, SpotTagSchema, type CuratedSpot } from '../../schema/trip';
import { PENGHU_SPOTS } from '../../data/curated/penghu';
import { XIAOLIUQIU_SPOTS } from '../../data/curated/xiaoliuqiu';
import { TAINAN_SPOTS } from '../../data/curated/tainan';
import { HUALIEN_TAITUNG_SPOTS } from '../../data/curated/hualien_taitung';
import { TAIPEI_SPOTS } from '../../data/curated/taipei';
import { OTHER_ISLANDS_SPOTS } from '../../data/curated/islands_other';
import { MAINLAND_EXTRA_SPOTS } from '../../data/curated/mainland_extra';
import { EXPERIENCE_SPOTS } from '../../data/curated/experiences';
import { REGION_SPOT_COUNTS, clearRegionSpotCache, loadSpotsByRegion } from '../../data/regions';
import {
  ALL_22_REGIONS,
  MAINLAND_AND_PENGHU_REGIONS,
  classifySpotTags,
  computeSpotPopularity,
  isCoordInRegion,
  isCrossSourceDuplicate,
  isGenericUnnamedSpot,
  isNonAttractionEntity,
  mapTaiwanRegion,
  normalizeSpotCoreName,
  cleanDisplayName,
} from './tag-classifier';
import { truncateTips } from './build-all-regions';

describe('顯示名稱清理', () => {
  it('拿掉縣市前綴、底線改成「・」，括號內容保留', () => {
    expect(cleanDisplayName('彰化：襪仔王觀光工廠')).toBe('襪仔王觀光工廠');
    expect(cleanDisplayName('巴陵橋_巴陵大橋_巴陵舊橋')).toBe('巴陵橋・巴陵大橋・巴陵舊橋');
    expect(cleanDisplayName('台中火車站ˍ舊站')).toBe('台中火車站・舊站');
    expect(cleanDisplayName('五峰旗瀑布 (第一層)')).toBe('五峰旗瀑布 (第一層)');
  });
});

describe('tag-classifier 與去重／座標／截短規則', () => {
  it('地區代碼對應涵蓋全台 22 區且嚴格區分台北與新北／基隆', () => {
    expect(mapTaiwanRegion('臺北市', '大安區')).toBe('taipei');
    expect(mapTaiwanRegion('新北市', '淡水區')).toBe('new_taipei');
    expect(mapTaiwanRegion('基隆市', '中正區')).toBe('keelung');
    expect(mapTaiwanRegion('新竹市', '東區')).toBe('hsinchu');
    expect(mapTaiwanRegion('新竹縣', '尖石鄉')).toBe('hsinchu');
    expect(mapTaiwanRegion('嘉義市', '東區')).toBe('chiayi');
    expect(mapTaiwanRegion('嘉義縣', '阿里山鄉')).toBe('chiayi');
    expect(mapTaiwanRegion('屏東縣', '琉球鄉')).toBe('xiaoliuqiu');
    expect(mapTaiwanRegion('屏東縣', '恆春鎮')).toBe('pingtung');
    expect(mapTaiwanRegion('臺東縣', '綠島鄉')).toBe('green_island');
    expect(mapTaiwanRegion('臺東縣', '蘭嶼鄉')).toBe('orchid_island');
    expect(mapTaiwanRegion('臺東縣', '池上鄉')).toBe('hualien_taitung');
    expect(mapTaiwanRegion('花蓮縣', '新城鄉')).toBe('hualien_taitung');
    expect(mapTaiwanRegion('澎湖縣', '馬公市')).toBe('penghu');
    expect(mapTaiwanRegion('金門縣', '金城鎮')).toBe('kinmen');
    expect(mapTaiwanRegion('連江縣', '南竿鄉')).toBe('matsu');
  });

  it('海景咖啡廳同時標註 afternoon_tea、ocean_view、scenic 與 relax', () => {
    const tags = classifySpotTags({
      name: '望海咖啡館',
      description: '擁有無敵海景的咖啡廳，適合喝下午茶放空拍照打卡',
      category: 'food',
      source: 'osm',
      osmTags: { amenity: 'cafe' },
    });
    expect(tags).toContain('afternoon_tea');
    expect(tags).toContain('ocean_view');
    expect(tags).toContain('scenic');
    expect(tags).toContain('relax');
    expect(tags).toContain('photo_spot');
  });

  it('多元場景標籤判斷正確（夜市、溫泉、廟宇、觀光工廠 DIY、免費公園）', () => {
    const nightMarket = classifySpotTags({
      name: '饒河街觀光夜市',
      description: '台北知名夜市小吃',
      category: 'food',
      source: 'gov_open',
      cuisineClasses: [100],
    });
    expect(nightMarket).toContain('night_market');
    expect(nightMarket).toContain('street_food');

    const stall = classifySpotTags({
      name: '阿章肉圓',
      category: 'food',
      source: 'gov_open',
      cuisineClasses: [100],
      existingTags: ['night_market'],
    });
    expect(stall).toContain('street_food');
    expect(stall).not.toContain('night_market');

    const hotSpring = classifySpotTags({
      name: '湯圍溝溫泉公園',
      category: 'sightseeing',
      source: 'gov_open',
      attractionClasses: [10],
      priceSource: 'official',
      estimatedCostTwd: 0,
    });
    expect(hotSpring).toContain('hot_spring');
    expect(hotSpring).toContain('relax');
    expect(hotSpring).toContain('free_spot');

    const temple = classifySpotTags({
      name: '鹿港天后宮',
      description: '百年國定古蹟媽祖廟',
      category: 'sightseeing',
      source: 'gov_open',
    });
    expect(temple).toContain('temple');
    expect(temple).toContain('culture_history');

    const diy = classifySpotTags({
      name: '蜡藝蜡筆城堡',
      description: '親子室內手作體驗觀光工廠',
      category: 'indoor_backup',
      source: 'gov_open',
      isIndoor: true,
      attractionClasses: [14],
    });
    expect(diy).toContain('diy_experience');
    expect(diy).toContain('family');
    expect(diy).toContain('indoor_ac');
  });

  it('完全沒有線索時仍保證至少 1 個合法標籤', () => {
    const fallbackSight = classifySpotTags({
      name: '無名地點',
      category: 'sightseeing',
      source: 'osm',
    });
    expect(fallbackSight.length).toBeGreaterThanOrEqual(1);

    const fallbackFood = classifySpotTags({
      name: '神秘小店',
      category: 'food',
      source: 'osm',
    });
    expect(fallbackFood.length).toBeGreaterThanOrEqual(1);
    expect(fallbackFood).toContain('meal');
  });

  it('跨來源去重：去前綴互相包含視為重複；同類別 < 25m 視為重複；不同名稱 > 25m 或不同類別保留', () => {
    // 前綴 + 名稱包含
    expect(
      isCrossSourceDuplicate(
        { region: 'penghu', name: '澎湖縣：澎湖生活博物館', category: 'indoor_backup', lat: 23.56, lng: 119.58 },
        { region: 'penghu', name: '澎湖生活博物館', category: 'indoor_backup', lat: 23.59, lng: 119.60 }
      )
    ).toBe(true);

    // 複合名稱切片
    expect(
      isCrossSourceDuplicate(
        { region: 'green_island', name: '哈巴狗與睡美人岩', category: 'sightseeing', lat: 22.66, lng: 121.51 },
        { region: 'green_island', name: '睡美人岩', category: 'sightseeing', lat: 22.67, lng: 121.50 }
      )
    ).toBe(true);

    // 同類別且距離 < 25 公尺（約 17m）→ 重複
    expect(
      isCrossSourceDuplicate(
        { region: 'taipei', name: '咖啡店甲', category: 'food', lat: 25.0330, lng: 121.5654 },
        { region: 'taipei', name: '小吃店乙', category: 'food', lat: 25.03315, lng: 121.5654 }
      )
    ).toBe(true);

    // 同類別但名稱不同且距離約 56m → 保留（不誤殺密集區相鄰店家）
    expect(
      isCrossSourceDuplicate(
        { region: 'taipei', name: '咖啡店甲', category: 'food', lat: 25.0330, lng: 121.5654 },
        { region: 'taipei', name: '小吃店乙', category: 'food', lat: 25.0335, lng: 121.5655 }
      )
    ).toBe(false);

    // 不同類別且距離 < 25 公尺 → 不重複（保留密集區美食＋景點）
    expect(
      isCrossSourceDuplicate(
        { region: 'taipei', name: '某歷史古蹟', category: 'sightseeing', lat: 25.0330, lng: 121.5654 },
        { region: 'taipei', name: '隔壁老店牛肉麵', category: 'food', lat: 25.03315, lng: 121.5654 }
      )
    ).toBe(false);
  });

  it('座標邊界過濾與 tips 截短（≤ 60 字）', () => {
    expect(isCoordInRegion('taipei', 25.033, 121.565)).toBe(true);
    expect(isCoordInRegion('taipei', 22.627, 120.301)).toBe(false); // 高雄座標放進台北
    expect(isCoordInRegion('kinmen', 24.44, 118.35)).toBe(true);
    expect(isCoordInRegion('penghu', 0, 0)).toBe(false);

    const longDesc = '這是一個非常長的景點介紹文字，用來測試截短函式是否會把過長的介紹文字控制在六十個字元以內，並且在結尾加上省略符號確保版面不會爆掉也不會出現多餘空白。';
    const tip = truncateTips(longDesc, 60);
    expect(tip).toBeDefined();
    expect(tip!.length).toBeLessThanOrEqual(60);
  });

  it('名稱正規化與 150m 相似名稱去重（含綠島朝日溫泉）', () => {
    expect(normalizeSpotCoreName('朝日溫泉（世界級海底溫泉）')).toBe('朝日溫泉');
    expect(normalizeSpotCoreName('綠島朝日溫泉')).toBe('朝日溫泉');
    expect(normalizeSpotCoreName('宜蘭：礁溪溫泉')).toBe('礁溪溫泉');
    expect(
      isCrossSourceDuplicate(
        { region: 'green_island', name: '朝日溫泉（世界級海底溫泉）', category: 'sightseeing', lat: 22.635, lng: 121.506 },
        { region: 'green_island', name: '綠島朝日溫泉', category: 'sightseeing', lat: 22.636, lng: 121.507 },
        150
      )
    ).toBe(true);
    // 全半形差異 + 150m 內名稱相似
    expect(
      isCrossSourceDuplicate(
        { region: 'taipei', name: '淡水紅毛城（Ａ區）', category: 'sightseeing', lat: 25.1754, lng: 121.4329 },
        { region: 'taipei', name: '淡水紅毛城(A區)', category: 'sightseeing', lat: 25.1758, lng: 121.4331 },
        150
      )
    ).toBe(true);
    // 相鄰不同名地標不互相吞併（避免「松山慈祐宮」吞掉「饒河街觀光夜市」）
    expect(
      isCrossSourceDuplicate(
        { region: 'taipei', name: '松山慈祐宮', category: 'sightseeing', lat: 25.0510, lng: 121.5776 },
        { region: 'taipei', name: '饒河街觀光夜市', category: 'sightseeing', lat: 25.0513, lng: 121.5778 },
        150
      )
    ).toBe(false);
    // 同一景區子景點（800m 內、同類別、剝除景區後綴後核心地名相同）：五峰旗瀑布 vs 五峰旗風景區 → 重複
    expect(
      isCrossSourceDuplicate(
        { region: 'yilan', name: '五峰旗瀑布 (第一層)', category: 'sightseeing', lat: 24.8349752, lng: 121.747076 },
        { region: 'yilan', name: '五峰旗風景區', category: 'sightseeing', lat: 24.83209, lng: 121.74694 },
        150
      )
    ).toBe(true);
    // 同一區不同地標（核心地名不同）：五峰旗風景區 vs 五峰旗聖母朝聖地 → 不重複
    expect(
      isCrossSourceDuplicate(
        { region: 'yilan', name: '五峰旗聖母朝聖地', category: 'sightseeing', lat: 24.82964, lng: 121.74725 },
        { region: 'yilan', name: '五峰旗風景區', category: 'sightseeing', lat: 24.83209, lng: 121.74694 },
        150
      )
    ).toBe(false);
  });

  it('無真名店家與非景點機構過濾，且不誤刪真實地標與古蹟例外', () => {
    expect(isGenericUnnamedSpot('咖啡廳')).toBe(true);
    expect(isGenericUnnamedSpot('牛肉麵店')).toBe(true);
    expect(isGenericUnnamedSpot('小吃店')).toBe(true);
    expect(isGenericUnnamedSpot('阿宗麵線')).toBe(false);
    expect(isGenericUnnamedSpot('望海咖啡館')).toBe(false);
    expect(isGenericUnnamedSpot('羅東觀光夜市')).toBe(false);
    expect(isGenericUnnamedSpot('泰安溫泉區')).toBe(false);
    expect(isGenericUnnamedSpot('太武山風景區')).toBe(false);

    expect(isNonAttractionEntity('XX社區發展協會')).toBe(true);
    expect(isNonAttractionEntity('新豐鄉農會')).toBe(true);
    expect(isNonAttractionEntity('台灣銀行某分行')).toBe(true);
    expect(isNonAttractionEntity('大方合展有限公司')).toBe(true);
    expect(isNonAttractionEntity('合作金庫銀行台中分行(原名：台中州立圖書館)', { isHeritage: true })).toBe(false);
    expect(isNonAttractionEntity('新竹市政府(新竹州廳)')).toBe(false);
    // 新式交通場站不是景點，但高鐵探索館、舊車站保留
    expect(isNonAttractionEntity('台灣高鐵桃園站')).toBe(true);
    expect(isNonAttractionEntity('新竹高鐵站')).toBe(true);
    expect(isNonAttractionEntity('幸福轉運站')).toBe(true);
    expect(isNonAttractionEntity('台灣高鐵探索館')).toBe(false);
    expect(isNonAttractionEntity('台中火車站ˍ舊站')).toBe(false);
  });

  it('家族祠堂降分、名稱有溫泉的景點加分', () => {
    const base = { origin: 'tourism' as const, category: 'sightseeing' as const, source: 'gov_open' as const };
    const plain = computeSpotPopularity({ ...base, name: '屏東演武場' });
    expect(computeSpotPopularity({ ...base, name: '邱姓河南堂忠實第' })).toBe(plain - 25);
    expect(computeSpotPopularity({ ...base, name: '蘇周連宗祠' })).toBe(plain - 25);
    expect(computeSpotPopularity({ ...base, name: '宗聖公祠' })).toBe(plain - 25);
    expect(computeSpotPopularity({ ...base, name: '烏來溫泉', attractionClasses: [18] })).toBe(plain + 10);
    // 手工精選不受祠堂扣分影響、餐廳名稱有溫泉不加分
    expect(computeSpotPopularity({ ...base, origin: 'curated', source: 'curated', name: '林家宗祠' })).toBeGreaterThanOrEqual(80);
    expect(computeSpotPopularity({ ...base, category: 'food', name: '溫泉拉麵' })).toBe(
      computeSpotPopularity({ ...base, category: 'food', name: '拉麵' })
    );
  });

  it('一般墓園降分，國定／縣市定古蹟與公園／紀念館例外不降分', () => {
    const tourismBase = {
      origin: 'tourism' as const,
      category: 'sightseeing' as const,
      source: 'gov_open' as const,
    };
    const plainTourism = computeSpotPopularity({ ...tourismBase, name: '海濱步道' });
    expect(computeSpotPopularity({ ...tourismBase, name: '魯王墓園' })).toBe(plainTourism - 25);
    expect(computeSpotPopularity({ ...tourismBase, name: '某公墓墳場' })).toBe(plainTourism - 25);
    expect(computeSpotPopularity({ ...tourismBase, name: '某納骨塔' })).toBe(plainTourism - 25);
    expect(computeSpotPopularity({ ...tourismBase, name: '某靈骨塔' })).toBe(plainTourism - 25);
    // 含公園／紀念館與合併國定古蹟訊號者不套用 -25 降分
    expect(computeSpotPopularity({ ...tourismBase, name: '某墓園公園' })).toBe(plainTourism);
    expect(
      computeSpotPopularity({
        ...tourismBase,
        name: '邱良功墓園',
        hasMatchedNationalMonument: true,
      })
    ).toBe(plainTourism + 8);

    // 文化部歷史建築（非 1.1 古蹟）扣 -25；1.1.1 國定與 1.1.3 縣市定古蹟維持原基準（不額外扣 -25）
    const bochBase = {
      origin: 'boch' as const,
      category: 'sightseeing' as const,
      source: 'gov_open' as const,
    };
    const bochHistoricPlain = computeSpotPopularity({ ...bochBase, name: '一般歷史建築' });
    expect(
      computeSpotPopularity({ ...bochBase, name: '大日本琉球藩民五十四名墓' })
    ).toBe(0); // 22 - 10 - 25 鉗制至 0（遠低於一般歷史建築）
    expect(bochHistoricPlain).toBe(22);

    const nationalMonumentBase = computeSpotPopularity({
      ...bochBase,
      name: '一般國定古蹟',
      assetsClassifyCode: '1.1.1',
    });
    expect(
      computeSpotPopularity({
        ...bochBase,
        name: '王得祿墓',
        assetsClassifyCode: '1.1.1',
      })
    ).toBe(nationalMonumentBase - 10); // 僅保留既有 MONUMENT_LOW_DRAW_RE，不額外扣 -25

    const countyMonumentBase = computeSpotPopularity({
      ...bochBase,
      name: '一般縣市定古蹟',
      assetsClassifyCode: '1.1.3',
    });
    expect(
      computeSpotPopularity({
        ...bochBase,
        name: '林鳳池舉人墓',
        assetsClassifyCode: '1.1.3',
      })
    ).toBe(countyMonumentBase - 10); // 僅保留既有 MONUMENT_LOW_DRAW_RE，不額外扣 -25
  });

  it('非 food 類別嚴格禁止標註 meal／street_food／afternoon_tea，故宮不誤標 temple', () => {
    const blacksmith = classifySpotTags({
      name: '台鐵宜蘭工務段舊鐵匠房',
      description: '昔日提供鐵路師傅餐廳休息與咖啡聚會',
      category: 'sightseeing',
      source: 'gov_open',
    });
    expect(blacksmith).not.toContain('meal');
    expect(blacksmith).not.toContain('street_food');
    expect(blacksmith).not.toContain('afternoon_tea');

    const clinic = classifySpotTags({
      name: '培桂堂——林開泰診療所舊宅',
      description: '旁邊有小吃與咖啡廳',
      category: 'sightseeing',
      source: 'gov_open',
    });
    expect(clinic).not.toContain('meal');
    expect(clinic).not.toContain('street_food');
    expect(clinic).not.toContain('afternoon_tea');

    const palace = classifySpotTags({
      name: '國立故宮博物院',
      category: 'indoor_backup',
      source: 'gov_open',
      isIndoor: true,
    });
    expect(palace).not.toContain('temple');
  });

  it('popularity 計算符合 0–100 整數且跨來源＋wikidata 顯著高於無訊號點', () => {
    const bare = computeSpotPopularity({
      name: '無訊號老宅',
      origin: 'boch',
      category: 'sightseeing',
      source: 'gov_open',
    });
    const tomb = computeSpotPopularity({
      name: '某將軍墓',
      origin: 'boch',
      category: 'sightseeing',
      source: 'gov_open',
    });
    const rich = computeSpotPopularity({
      name: '知名景點',
      origin: 'tourism',
      category: 'sightseeing',
      source: 'gov_open',
      crossSourceCount: 3,
      hasMatchedOsmWiki: true,
      hasMatchedNationalMonument: true,
      attractionClasses: [16],
      imageCount: 5,
      hasTrafficInfo: true,
      hasWebsite: true,
      descriptionLength: 200,
      hoursVerified: true,
      tagCount: 5,
    });
    expect(Number.isInteger(bare) && bare >= 0 && bare <= 100).toBe(true);
    expect(tomb).toBeLessThan(bare);
    expect(rich).toBeGreaterThan(bare);
    expect(rich).toBeLessThanOrEqual(100);
  });
});

describe('全台 22 區懶載入資料集完整性驗證', () => {
  const validTagSet = new Set<string>(SpotTagSchema.options);
  const allCurated: CuratedSpot[] = [
    ...PENGHU_SPOTS,
    ...XIAOLIUQIU_SPOTS,
    ...TAINAN_SPOTS,
    ...HUALIEN_TAITUNG_SPOTS,
    ...TAIPEI_SPOTS,
    ...OTHER_ISLANDS_SPOTS,
    ...MAINLAND_EXTRA_SPOTS,
    ...EXPERIENCE_SPOTS,
  ];

  it('體驗活動都有來源網址，進到各區資料裡，熱門景點沒有被擠掉', async () => {
    for (const region of ALL_22_REGIONS) {
      const names = new Map((await loadSpotsByRegion(region)).map((s) => [s.id, s]));
      for (const s of EXPERIENCE_SPOTS.filter((e) => e.region === region)) {
        expect(s.sourceUrl, s.name).toMatch(/^https?:/);
        expect(names.get(s.id)?.isActivity, s.name).toBe(true);
        expect(s.tips, s.name).toMatch(/2026\/12\/22 查/);
      }
    }
    const taipei = (await loadSpotsByRegion('taipei')).map((s) => s.name);
    expect(taipei).toEqual(expect.arrayContaining(['士林觀光夜市', '饒河街觀光夜市']));
  });

  it('全部 22 區 JSON 通過 Schema 驗證、id 全域不重複、每筆至少 1 標籤且有 area', async () => {
    clearRegionSpotCache();
    const seenIds = new Set<string>();
    const loadedAll = new Map<string, CuratedSpot>();

    for (const region of ALL_22_REGIONS) {
      const jsonPath = path.resolve(process.cwd(), 'data/regions', `${region}.json`);
      expect(fs.existsSync(jsonPath)).toBe(true);

      const list = await loadSpotsByRegion(region);
      expect(list.length).toBe(REGION_SPOT_COUNTS[region]);
      expect(list.length).toBeGreaterThanOrEqual(15);

      if (MAINLAND_AND_PENGHU_REGIONS.includes(region)) {
        expect(list.length, `${region} 筆數須 ≥ 300`).toBeGreaterThanOrEqual(300);
      }

      for (const spot of list) {
        expect(() => CuratedSpotSchema.parse(spot)).not.toThrow();
        expect(spot.region).toBe(region);
        expect(spot.area && spot.area.length > 0).toBe(true);
        expect(spot.tags && spot.tags.length >= 1).toBe(true);
        for (const t of spot.tags ?? []) expect(validTagSet.has(t)).toBe(true);
        expect(isCoordInRegion(region, spot.lat, spot.lng)).toBe(true);
        expect(isGenericUnnamedSpot(spot.name), `殘留無真名店家: ${spot.name}`).toBe(false);
        expect(
          typeof spot.popularity === 'number' &&
            Number.isInteger(spot.popularity) &&
            spot.popularity >= 0 &&
            spot.popularity <= 100,
          `無效 popularity: ${spot.id} -> ${spot.popularity}`
        ).toBe(true);
        if (spot.category !== 'food') {
          expect(spot.tags, `非 food 誤標飲食標籤: ${spot.name}`).not.toContain('meal');
          expect(spot.tags, `非 food 誤標飲食標籤: ${spot.name}`).not.toContain('street_food');
          expect(spot.tags, `非 food 誤標飲食標籤: ${spot.name}`).not.toContain('afternoon_tea');
        }
        expect(seenIds.has(spot.id), `重複 id: ${spot.id}`).toBe(false);
        seenIds.add(spot.id);
        loadedAll.set(spot.id, spot);
      }
    }

    // 57 筆手工精選全部保留、未被覆蓋
    for (const curated of allCurated) {
      const found = loadedAll.get(curated.id);
      expect(found, `缺少手工精選景點 ${curated.id}`).toBeDefined();
      expect(found!.name).toBe(curated.name);
      expect(found!.source).toBe(curated.source);
    }

    // other_tw 懶載入回空陣列不報錯
    expect(await loadSpotsByRegion('other_tw')).toEqual([]);
  }, 30_000);
});
