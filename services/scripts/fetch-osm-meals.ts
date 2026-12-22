// 向 OpenStreetMap 查全台有名字的餐廳，只留熱門景點附近的，存進原始資料快取；接著跑 build-all-regions.ts。
// 用法：node -e "import('vite').then(v=>v.runnerImport('./services/scripts/fetch-osm-meals.ts')).then(r=>r.module.fetchOsmMeals())"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CuratedSpot } from '../../schema/trip';
import { distanceKm } from '../../engine/planner';
import { countNearbyMeals, isMealSpot, MIN_NEARBY_MEALS, NEARBY_MEAL_KM } from './meal-coverage';

type OsmElement = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
// 南、西、北、東；含綠島、蘭嶼，不含澎湖金馬（那幾區已經夠）
const BOXES = ['21.8,120,23,121.7', '23,120,23.8,121.7', '23.8,120.1,24.6,121.9', '24.6,120.6,24.95,122.1', '24.95,120.9,25.05,122.1', '25.05,120.9,25.4,122.1'];

async function query(box: string): Promise<OsmElement[]> {
  const q = `[out:json][timeout:80];(nwr["amenity"="restaurant"]["name"](${box});nwr["amenity"="fast_food"]["name"](${box}););out center;`;
  for (const url of [...ENDPOINTS, ...ENDPOINTS]) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'osm-meal-lookup/1.0' },
        body: `data=${encodeURIComponent(q)}`,
        signal: AbortSignal.timeout(90_000),
      });
      if (res.ok) {
        const json = (await res.json()) as { elements: OsmElement[]; remark?: string };
        // 伺服器逾時也會回 200，只在 remark 說明
        if (!json.remark && json.elements.length > 0) return json.elements;
        console.warn(json.remark ?? '沒有資料');
      } else console.warn(`HTTP ${res.status}，換下一個伺服器`);
    } catch (err) {
      console.warn((err as Error).message);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  // 少一塊就不寫檔，免得缺了沒人發現
  throw new Error(`${box} 查不到，稍後再跑`);
}

export function spotsShortOfMeals(): CuratedSpot[] {
  return fs
    .readdirSync('data/regions')
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => {
      const spots = JSON.parse(fs.readFileSync(path.join('data/regions', f), 'utf8')) as CuratedSpot[];
      const meals = spots.filter(isMealSpot);
      return spots.filter(
        (s) => s.category !== 'food' && !s.isActivity && countNearbyMeals(s, meals) < MIN_NEARBY_MEALS,
      );
    });
}

/** 市區餐廳太多，每個景點只留最近幾家，有營業時間的優先 */
export function keepNearest(needy: CuratedSpot[], elements: OsmElement[], perSpot = 12): OsmElement[] {
  const located = elements.flatMap((e) => {
    const lat = e.lat ?? e.center?.lat;
    const lng = e.lon ?? e.center?.lon;
    return lat === undefined || lng === undefined ? [] : [{ e, lat, lng, bonusKm: e.tags?.opening_hours ? 3 : 0 }];
  });
  const kept = new Set<OsmElement>();
  for (const s of needy) {
    located
      .map((c) => ({ ...c, km: distanceKm(s, c) }))
      .filter((c) => c.km <= NEARBY_MEAL_KM)
      .sort((a, b) => a.km - a.bonusKm - (b.km - b.bonusKm))
      .slice(0, perSpot)
      .forEach((c) => kept.add(c.e));
  }
  return [...kept];
}

export async function fetchOsmMeals(
  outPath = path.join(os.tmpdir(), 'tw-spot-tags-raw', 'osm', 'meals.json'),
): Promise<void> {
  const elements = new Map<string, OsmElement>();
  for (const box of BOXES) {
    const rows = await query(box);
    for (const e of rows) elements.set(`${e.type}/${e.id}`, e);
    console.log(`${box}：${rows.length} 家，累計 ${elements.size} 家`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const kept = keepNearest(spotsShortOfMeals(), [...elements.values()]);
  console.log(`景點附近留下 ${kept.length} 家`);
  fs.writeFileSync(outPath, JSON.stringify({ elements: kept }), 'utf8');
}
