import type { LodgingPlace, RegionCode } from '../../schema/trip';

/** 各區旅宿名單（觀光署開放資料，由 services/scripts/build-lodging.ts 產生），用到才載入。 */
export async function loadLodgingByRegion(region: RegionCode): Promise<LodgingPlace[]> {
  if (region === 'other_tw') return [];
  const file = (await import(`./lodging-${region}.json`)) as { default: LodgingPlace[] };
  return file.default;
}
