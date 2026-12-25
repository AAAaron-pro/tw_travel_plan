import type { LodgingPick } from '../../engine/lodging';
import type { Stay } from '../../schema/trip';

export const lodgingKey = (p: { town: string; name: string }) => `${p.town}-${p.name}`;

export interface MapLodging {
  key: string;
  name: string;
  lat: number;
  lng: number;
  state: 'option' | 'tonight' | 'lastNight';
  /** 昨晚住這裡，今天從這裡出發 */
  isStart: boolean;
  /** 清單上有的才有，選定時要用 */
  pick?: LodgingPick;
}

/** 地圖上的住宿：清單正在看的那幾間，加上今晚和昨晚選定的；同一間只留一個標記 */
export function mapLodgings(shown: LodgingPick[], tonight?: Stay, lastNight?: Stay): MapLodging[] {
  const pins = new Map<string, MapLodging>();
  const add = (p: LodgingPick | Stay, state: MapLodging['state'], pick?: LodgingPick) => {
    const key = lodgingKey(p);
    const old = pins.get(key);
    pins.set(key, {
      key, name: p.name, lat: p.lat, lng: p.lng, state,
      isStart: state === 'lastNight' || Boolean(old?.isStart),
      pick: pick ?? old?.pick,
    });
  };
  shown.forEach((p) => add(p, 'option', p));
  if (lastNight) add(lastNight, 'lastNight');
  if (tonight) add(tonight, 'tonight');
  return [...pins.values()];
}
