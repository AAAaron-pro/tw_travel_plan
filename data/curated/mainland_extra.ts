import type { CuratedSpot } from '../../schema/trip';

// 開放資料（觀光署、文資局、OSM 快取）都沒收錄的本島地標，手動補上
// 座標取自 OpenStreetMap Nominatim（© OpenStreetMap contributors），營業時間與費用未逐一查證
export const MAINLAND_EXTRA_SPOTS: CuratedSpot[] = [
  {
    id: 'ks-pier2',
    region: 'kaohsiung',
    name: '駁二藝術特區',
    category: 'sightseeing',
    lat: 22.6195,
    lng: 120.2816,
    stayMinutes: 120,
    closedDays: [],
    isIndoor: false,
    wheelchairAndStrollerFriendly: true,
    estimatedCostTwd: 0,
    source: 'curated',
    area: '鹽埕區',
    tags: ['culture_history', 'photo_spot', 'shopping', 'family', 'free_spot'],
    priceSource: 'estimated_by_category',
    hoursVerified: false,
    tips: '舊港區倉庫改成的藝文園區，戶外裝置藝術免費逛；部分展覽另收費，以現場公告為準。',
  },
  {
    id: 'pt-sichongxi-hotspring',
    region: 'pingtung',
    name: '四重溪溫泉公園',
    category: 'sightseeing',
    lat: 22.0938,
    lng: 120.7466,
    stayMinutes: 90,
    closedDays: [],
    isIndoor: false,
    wheelchairAndStrollerFriendly: false,
    estimatedCostTwd: 0,
    source: 'curated',
    area: '車城鄉',
    tags: ['hot_spring', 'relax', 'nature_walk'],
    priceSource: 'estimated_by_category',
    hoursVerified: false,
    tips: '車城鄉溫泉村的溫泉區，周邊溫泉旅館可泡湯，費用依各家公告。',
  },
];
