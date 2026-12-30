import type {
  IdentityKey,
  LodgingTier,
  OriginRegion,
  RegionCode,
  SpotTag,
  TransportPreference,
  TripInput,
} from '../../schema/trip';
import { tripSegments } from '../../schema/trip';

export const ORIGIN_OPTIONS: ReadonlyArray<{
  value: OriginRegion;
  label: string;
  shortLabel: string;
}> = [
  { value: 'taipei_keelung', label: '北北基（台北／新北／基隆）', shortLabel: '北北基' },
  { value: 'taoyuan_hsinchu_miaoli', label: '桃竹苗（桃園／新竹／苗栗）', shortLabel: '桃竹苗' },
  { value: 'taichung_changhua_nantou', label: '中彰投（台中／彰化／南投）', shortLabel: '中彰投' },
  { value: 'chiayi_yunlin', label: '雲嘉（雲林／嘉義）', shortLabel: '雲嘉' },
  { value: 'tainan', label: '台南', shortLabel: '台南' },
  { value: 'kaohsiung', label: '高雄', shortLabel: '高雄' },
  { value: 'pingtung', label: '屏東', shortLabel: '屏東' },
  { value: 'yilan_hualien_taitung', label: '宜花東（宜蘭／花蓮／台東）', shortLabel: '宜花東' },
];

export const ORIGIN_LABELS: Record<OriginRegion, string> = {
  taipei_keelung: '北北基',
  taoyuan_hsinchu_miaoli: '桃竹苗',
  taichung_changhua_nantou: '中彰投',
  chiayi_yunlin: '雲嘉',
  tainan: '台南',
  kaohsiung: '高雄',
  pingtung: '屏東',
  yilan_hualien_taitung: '宜花東',
};

export interface DestinationOption {
  value: RegionCode;
  label: string;
  subtitle: string;
  isOffshore: boolean;
}

export const DESTINATION_OPTIONS: ReadonlyArray<DestinationOption> = [
  // 台灣本島
  { value: 'taipei', label: '台北市', subtitle: '捷運路網密、雨天室內展館與夜市豐富', isOffshore: false },
  { value: 'new_taipei', label: '新北市', subtitle: '九份山城、淡水北海岸與溫泉秘境', isOffshore: false },
  { value: 'keelung', label: '基隆市', subtitle: '廟口小吃、正濱漁港與海蝕地形', isOffshore: false },
  { value: 'taoyuan', label: '桃園市', subtitle: '大溪老街、拉拉山森林與特色觀光工廠', isOffshore: false },
  { value: 'hsinchu', label: '新竹縣市', subtitle: '內灣北埔老街、司馬庫斯與客家美食', isOffshore: false },
  { value: 'miaoli', label: '苗栗縣', subtitle: '山城慢活、舊山線鐵道與南庄三義', isOffshore: false },
  { value: 'taichung', label: '台中市', subtitle: '高美濕地、藝文展館與多元餐飲聚落', isOffshore: false },
  { value: 'changhua', label: '彰化縣', subtitle: '鹿港古蹟老街、扇形車庫與在地小吃', isOffshore: false },
  { value: 'nantou', label: '南投縣', subtitle: '日月潭、清境合歡山與溪頭森林步道', isOffshore: false },
  { value: 'yunlin', label: '雲林縣', subtitle: '北港朝天宮、古坑咖啡與百年老街', isOffshore: false },
  { value: 'chiayi', label: '嘉義縣市', subtitle: '阿里山林鐵、故宮南院與雞肉飯小吃', isOffshore: false },
  { value: 'tainan', label: '台南府城・安平', subtitle: '古蹟巷弄小吃、雙鐵接駁方便', isOffshore: false },
  { value: 'kaohsiung', label: '高雄市', subtitle: '駁二港區、旗津海景與夜市文化', isOffshore: false },
  { value: 'pingtung', label: '屏東縣', subtitle: '墾丁海岸、東港海鮮與原鄉文化聚落', isOffshore: false },
  { value: 'yilan', label: '宜蘭縣', subtitle: '礁溪溫泉、羅東夜市與龜山島海岸', isOffshore: false },
  { value: 'hualien_taitung', label: '花蓮・台東縱谷海岸', subtitle: '山海慢活、台鐵與台灣好行串聯', isOffshore: false },
  // 離島跳島
  { value: 'penghu', label: '澎湖群島', subtitle: '花火節、跨海大橋、玄武岩跳島', isOffshore: true },
  { value: 'xiaoliuqiu', label: '小琉球', subtitle: '東港搭船約 25 分鐘、四季不受東北季風直吹', isOffshore: true },
  { value: 'kinmen', label: '金門', subtitle: '閩南聚落、戰地史蹟、國內線直飛', isOffshore: true },
  { value: 'matsu', label: '馬祖列島', subtitle: '藍眼淚、芹壁石頭屋、台馬海空雙線', isOffshore: true },
  { value: 'green_island', label: '綠島', subtitle: '朝日海底溫泉、台東富岡搭船或小飛機', isOffshore: true },
  { value: 'orchid_island', label: '蘭嶼', subtitle: '達悟族飛魚文化、絕美火山島海岸線', isOffshore: true },
];

export const REGION_LABELS: Record<RegionCode, string> = {
  penghu: '澎湖',
  xiaoliuqiu: '小琉球',
  taipei: '台北',
  new_taipei: '新北',
  keelung: '基隆',
  taoyuan: '桃園',
  hsinchu: '新竹',
  miaoli: '苗栗',
  taichung: '台中',
  changhua: '彰化',
  nantou: '南投',
  yunlin: '雲林',
  chiayi: '嘉義',
  tainan: '台南',
  kaohsiung: '高雄',
  pingtung: '屏東',
  yilan: '宜蘭',
  hualien_taitung: '花東',
  kinmen: '金門',
  matsu: '馬祖',
  green_island: '綠島',
  orchid_island: '蘭嶼',
  other_tw: '台灣其他地區',
};

/** 「台中、南投」，單一縣市就只有一個名字 */
export const tripLabel = (input: Pick<TripInput, 'destination' | 'days' | 'route'>): string =>
  tripSegments(input)
    .map((s) => REGION_LABELS[s.region])
    .join('、');

export const SPOT_TAG_LABELS: Record<SpotTag, string> = {
  // 吃
  meal: '正餐',
  street_food: '小吃',
  afternoon_tea: '下午茶',
  night_market: '夜市',
  seafood: '海鮮',
  // 買
  shopping: '購物',
  souvenir: '伴手禮',
  old_street: '老街',
  // 看
  scenic: '美景',
  photo_spot: '打卡',
  night_view: '夜景',
  ocean_view: '海景',
  // 玩
  relax: '休憩',
  nature_walk: '自然步道',
  beach: '海邊玩水',
  family: '親子',
  diy_experience: '手作體驗',
  water_sports: '水上活動',
  adventure: '刺激體驗',
  exhibition: '看展覽',
  culture_history: '文化古蹟',
  temple: '宗教廟宇',
  hot_spring: '溫泉',
  // 條件
  indoor_ac: '室內',
  easy_walk: '好走',
  free_spot: '免費',
  paid_experience: '付費體驗',
};

export interface SpotTagGroup {
  id: 'eat' | 'buy' | 'view' | 'play' | 'meta';
  label: string;
  tags: ReadonlyArray<SpotTag>;
}

export const SPOT_TAG_GROUPS: ReadonlyArray<SpotTagGroup> = [
  { id: 'eat', label: '吃', tags: ['meal', 'street_food', 'afternoon_tea', 'night_market', 'seafood'] },
  { id: 'buy', label: '買', tags: ['shopping', 'souvenir', 'old_street'] },
  { id: 'view', label: '看', tags: ['scenic', 'photo_spot', 'night_view', 'ocean_view'] },
  {
    id: 'play',
    label: '玩',
    tags: [
      'relax', 'nature_walk', 'beach', 'family', 'diy_experience', 'water_sports', 'adventure',
      'exhibition', 'culture_history', 'temple', 'hot_spring',
    ],
  },
  { id: 'meta', label: '條件', tags: ['indoor_ac', 'easy_walk', 'free_spot', 'paid_experience'] },
];

export const OFFSHORE_REGIONS: ReadonlySet<RegionCode> = new Set([
  'penghu',
  'xiaoliuqiu',
  'kinmen',
  'matsu',
  'green_island',
  'orchid_island',
]);

export function isOffshoreDestination(region: RegionCode): boolean {
  return OFFSHORE_REGIONS.has(region);
}

export interface IdentityMeta {
  key: IdentityKey;
  label: string;
  discountHint: string;
}

export const IDENTITY_META_LIST: ReadonlyArray<IdentityMeta> = [
  {
    key: 'adult',
    label: '一般成人',
    discountHint: '適用高鐵早鳥、台灣好行套票與團體均攤',
  },
  {
    key: 'collegeStudent',
    label: '大專生',
    discountHint: '高鐵大學生指定車次 5–88 折、展館學生優待票',
  },
  {
    key: 'senior65Plus',
    label: '65 歲以上長輩',
    discountHint: '國內線機票、雙鐵與交通船法定敬老 5 折',
  },
  {
    key: 'child3To12',
    label: '3–12 歲孩童',
    discountHint: '國內機票 75 折、台鐵高鐵與船票兒童半價',
  },
  {
    key: 'infantUnder3',
    label: '未滿 3 歲幼兒',
    discountHint: '大眾運輸不佔位免票（搭機僅收少量保險費或免票）',
  },
  {
    key: 'disabled',
    label: '身心障礙旅客',
    discountHint: '憑證明享國內海陸空大眾運輸愛心票 5 折',
  },
  {
    key: 'disabledCompanion',
    label: '必要陪伴者',
    discountHint: '與身障旅客同行享愛心陪伴票 5 折（最多 1 對 1）',
  },
];

export const IDENTITY_LABELS: Record<IdentityKey, string> = {
  adult: '一般成人',
  collegeStudent: '大專生',
  senior65Plus: '65 歲以上長輩',
  child3To12: '3–12 歲孩童',
  infantUnder3: '未滿 3 歲幼兒',
  disabled: '身心障礙旅客（愛心票）',
  disabledCompanion: '必要陪伴者（愛心票）',
};

export const LODGING_OPTIONS: ReadonlyArray<{
  value: LodgingTier;
  label: string;
  priceHint: string;
}> = [
  { value: 'budget', label: '省錢青旅・背包客棧', priceHint: '每間每晚約 NT$ 1,500–2,200' },
  { value: 'standard', label: '舒適商旅・特色民宿', priceHint: '每間每晚約 NT$ 2,200–4,500' },
  { value: 'premium', label: '星級飯店・海景度假村', priceHint: '每間每晚 NT$ 4,500 以上' },
  { value: 'none', label: '當天來回／自備借宿', priceHint: '不計算住宿費用' },
];

export const TRANSPORT_OPTIONS: ReadonlyArray<{
  value: TransportPreference;
  label: string;
  hint: string;
}> = [
  { value: 'hsr', label: '高鐵', hint: '早鳥 65 折起・大學生 5 折起' },
  { value: 'tra', label: '台鐵火車', hint: '東部幹線・沙崙支線・TPASS 適用' },
  { value: 'domestic_air', label: '國內線飛機', hint: '澎金馬蘭綠快速直達・離島回程免稅' },
  { value: 'ferry', label: '客輪／交通船', hint: '小琉球・綠島・澎湖跳島航線' },
  { value: 'taiwan_tourist_shuttle', label: '公車／台灣好行', hint: '市區公車、客運與觀光路線，不用開車' },
  { value: 'rental_car', label: '租汽車自駕', hint: '多人均攤划算・到了當地整趟開車' },
  { value: 'scooter', label: '租機車', hint: '離島環島最機動・到了當地整趟騎車' },
  { value: 'youbike', label: 'YouBike 公共單車', hint: '市區短程用・同行有長輩或小孩就不排' },
];

export const TRANSPORT_LABELS: Record<TransportPreference, string> = {
  hsr: '高鐵',
  tra: '台鐵',
  domestic_air: '國內線航班',
  ferry: '客輪／船班',
  taiwan_tourist_shuttle: '大眾運輸',
  rental_car: '租車自駕',
  scooter: '租機車',
  youbike: 'YouBike',
};

export const PACE_OPTIONS: ReadonlyArray<{
  value: TripInput['pace'];
  label: string;
  description: string;
}> = [
  {
    value: 'relaxed',
    label: '慢活輕鬆',
    description: '睡飽再出門，每天排 1–2 個重點，留足午休與喝咖啡時間',
  },
  {
    value: 'balanced',
    label: '剛剛好',
    description: '早晚順路走 2–3 個點，兼顧招牌景點與排隊美食',
  },
  {
    value: 'packed',
    label: '充實跑滿',
    description: '把握假期從早玩到晚，把周邊順路景點一次收齊',
  },
];

export const FOOD_BALANCE_OPTIONS: ReadonlyArray<{
  value: NonNullable<TripInput['foodBalance']>;
  label: string;
  description: string;
}> = [
  { value: 'more_food', label: '美食多一點', description: '午餐、晚餐都排餐廳，中間穿插景點' },
  { value: 'balanced', label: '吃玩平均', description: '一天排 1 家吃的，其他是景點' },
  { value: 'more_sights', label: '景點多一點', description: '全部排景點，吃飯自己找' },
];

export const TRIP_FOCUS_OPTIONS: ReadonlyArray<{
  value: NonNullable<TripInput['tripFocus']>[number];
  label: string;
  description: string;
  tags: SpotTag[];
  foodBalance?: TripInput['foodBalance'];
}> = [
  { value: 'food', label: '吃好料', description: '午晚餐都認真吃，小吃夜市多排一點', tags: ['street_food', 'night_market'], foodBalance: 'more_food' },
  { value: 'experience', label: '動手體驗', description: '做陶、烘焙、衝浪這類要親自玩的', tags: ['diy_experience', 'water_sports', 'adventure'] },
  { value: 'together', label: '相處聊天', description: '能坐下來聊、一起玩的地方，不趕景點', tags: ['afternoon_tea', 'relax', 'family'] },
  { value: 'scenery', label: '看風景', description: '山、海、步道和好拍的地方', tags: ['scenic', 'ocean_view', 'nature_walk'] },
  { value: 'culture', label: '在地文化', description: '老街、古蹟、展覽和在地故事', tags: ['old_street', 'culture_history', 'exhibition'] },
  { value: 'relax', label: '放空休息', description: '泡湯、海邊、慢慢走', tags: ['relax', 'hot_spring', 'beach'] },
  { value: 'any', label: '都可以', description: '照熱門度排，之後再改', tags: [] },
];

export const INTEREST_OPTIONS: ReadonlyArray<{ label: string; tags: SpotTag[] }> = [
  { label: '老街夜市', tags: ['old_street', 'night_market'] },
  { label: '山林步道', tags: ['nature_walk'] },
  { label: '海景玩水', tags: ['ocean_view', 'beach'] },
  { label: '文化古蹟', tags: ['culture_history'] },
  { label: '親子同樂', tags: ['family'] },
  { label: '購物伴手禮', tags: ['shopping', 'souvenir'] },
  { label: '手作體驗', tags: ['diy_experience'] },
  { label: '水上活動', tags: ['water_sports'] },
  { label: '刺激體驗', tags: ['adventure'] },
  { label: '看展覽', tags: ['exhibition'] },
  { label: '泡溫泉', tags: ['hot_spring'] },
];

export const TPASS_OPTIONS: ReadonlyArray<{
  value: NonNullable<TripInput['passes']['tpassRegion']>;
  label: string;
}> = [
  { value: 'none', label: '沒有使用 TPASS' },
  { value: 'north', label: '基北北桃 1200 都會通' },
  { value: 'central', label: '中彰投苗通勤月票' },
  { value: 'south', label: '南高屏 999 通勤月票' },
  { value: 'east', label: '宜花東通勤月票' },
];

export const WEEKDAY_NAMES: ReadonlyArray<string> = [
  '日',
  '一',
  '二',
  '三',
  '四',
  '五',
  '六',
];

export const FIELD_FRIENDLY_LABELS: Record<string, string> = {
  origin: '出發地',
  destination: '想去的目的地',
  startDate: '出發日期',
  days: '旅遊天數',
  budgetPerPersonTwd: '每人預算',
  lodgingTier: '住宿等級',
  roomCount: '房間數',
  group: '同行人數與身分',
  preferredTransport: '想搭的交通工具',
  pace: '行程節奏',
};

/**
 * 根據出發日計算早鳥票開賣提醒（以參考日或系統今日計算天數差）
 */
export function getEarlyBirdHint(startDate: string, destination: RegionCode, now = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return null;
  const target = new Date(`${startDate}T00:00:00`);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86_400_000);

  if (Number.isNaN(diffDays) || diffDays < 0) {
    return '所選日期已經過去囉，建議改成今天之後的出發日，方便對照最新班表。';
  }

  if (isOffshoreDestination(destination)) {
    if (diffDays >= 60) {
      return `距離出發還有 ${diffDays} 天：國內線離島機票通常提前 60 天開放訂位，記得準時搶早鳥促銷票！`;
    }
    if (diffDays >= 14) {
      return `距離出發還有 ${diffDays} 天：建議先訂妥來回機票或船票，出發前 3 天再留意海象預報。`;
    }
    return `距離出發剩 ${diffDays} 天：近期出發請優先確認航班餘位與碼頭開航公告。`;
  }

  if (diffDays >= 29) {
    return `距離出發還有 ${diffDays} 天：正好趕上高鐵（29 天前）與台鐵（28 天前，遇週五可多訂至週日）早鳥開賣窗！`;
  }
  if (diffDays >= 14) {
    return `距離出發還有 ${diffDays} 天：雙鐵早鳥票已開放訂購，大專生與早鳥 65–9 折車次越早買選擇越多。`;
  }
  return `距離出發剩 ${diffDays} 天：建議提早劃位熱門時段車次，或善用台灣好行套票免找車位。`;
}

export const MEAL_TIME_FIELDS = [
  { meal: 'lunch', label: '午餐', times: ['11:00', '11:30', '12:00', '12:30', '13:00', '13:30'] },
  { meal: 'dinner', label: '晚餐', times: ['17:00', '17:30', '18:00', '18:30', '19:00', '19:30'] },
] as const;
