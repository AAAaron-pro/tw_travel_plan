// 本檔由 services/scripts/build-all-regions.ts 自動產生，請勿手動修改。
// 各區景點資料採動態 import() 懶載入，避免主 JS bundle 膨脹超過 250 KB gzip。
import type { CuratedSpot, RegionCode } from '../../schema/trip';

const REGION_LOADERS: Partial<Record<RegionCode, () => Promise<CuratedSpot[]>>> = {
  taipei: () => import('./taipei.json').then((m) => m.default as CuratedSpot[]),
  new_taipei: () => import('./new_taipei.json').then((m) => m.default as CuratedSpot[]),
  keelung: () => import('./keelung.json').then((m) => m.default as CuratedSpot[]),
  taoyuan: () => import('./taoyuan.json').then((m) => m.default as CuratedSpot[]),
  hsinchu: () => import('./hsinchu.json').then((m) => m.default as CuratedSpot[]),
  miaoli: () => import('./miaoli.json').then((m) => m.default as CuratedSpot[]),
  taichung: () => import('./taichung.json').then((m) => m.default as CuratedSpot[]),
  changhua: () => import('./changhua.json').then((m) => m.default as CuratedSpot[]),
  nantou: () => import('./nantou.json').then((m) => m.default as CuratedSpot[]),
  yunlin: () => import('./yunlin.json').then((m) => m.default as CuratedSpot[]),
  chiayi: () => import('./chiayi.json').then((m) => m.default as CuratedSpot[]),
  tainan: () => import('./tainan.json').then((m) => m.default as CuratedSpot[]),
  kaohsiung: () => import('./kaohsiung.json').then((m) => m.default as CuratedSpot[]),
  pingtung: () => import('./pingtung.json').then((m) => m.default as CuratedSpot[]),
  yilan: () => import('./yilan.json').then((m) => m.default as CuratedSpot[]),
  hualien_taitung: () => import('./hualien_taitung.json').then((m) => m.default as CuratedSpot[]),
  penghu: () => import('./penghu.json').then((m) => m.default as CuratedSpot[]),
  kinmen: () => import('./kinmen.json').then((m) => m.default as CuratedSpot[]),
  matsu: () => import('./matsu.json').then((m) => m.default as CuratedSpot[]),
  xiaoliuqiu: () => import('./xiaoliuqiu.json').then((m) => m.default as CuratedSpot[]),
  green_island: () => import('./green_island.json').then((m) => m.default as CuratedSpot[]),
  orchid_island: () => import('./orchid_island.json').then((m) => m.default as CuratedSpot[]),
};

export const REGION_SPOT_COUNTS: Record<RegionCode, number> = {
  penghu: 392,
  xiaoliuqiu: 113,
  taipei: 457,
  new_taipei: 477,
  keelung: 393,
  taoyuan: 408,
  hsinchu: 414,
  miaoli: 396,
  taichung: 455,
  changhua: 405,
  nantou: 420,
  yunlin: 403,
  chiayi: 439,
  tainan: 539,
  kaohsiung: 475,
  pingtung: 448,
  yilan: 445,
  hualien_taitung: 789,
  kinmen: 343,
  matsu: 234,
  green_island: 88,
  orchid_island: 49,
  other_tw: 0,
};

const regionCache = new Map<RegionCode, CuratedSpot[]>();

export async function loadSpotsByRegion(region: RegionCode): Promise<CuratedSpot[]> {
  const cached = regionCache.get(region);
  if (cached) return cached;
  const loader = REGION_LOADERS[region];
  if (!loader) return [];
  const loaded = await loader();
  regionCache.set(region, loaded);
  return loaded;
}

export function clearRegionSpotCache(): void {
  regionCache.clear();
}
