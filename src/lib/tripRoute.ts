import type { RegionCode, TripSegment } from '../../schema/trip';

type RoutePatch = { destination: RegionCode; days: number; route?: TripSegment[] };

/** 只剩一個縣市就不用 route */
export function toRoutePatch(segments: TripSegment[]): RoutePatch {
  return {
    destination: segments[0].region,
    days: segments.reduce((sum, s) => sum + s.days, 0),
    route: segments.length > 1 ? segments : undefined,
  };
}

/** 總天數改了，從最後一個縣市開始加減，每個縣市至少留 1 天 */
export function resizeSegments(segments: TripSegment[], days: number): TripSegment[] {
  const next = segments.map((s) => ({ ...s }));
  let diff = Math.max(days, next.length) - next.reduce((sum, s) => sum + s.days, 0);
  for (let i = next.length - 1; i >= 0 && diff !== 0; i--) {
    const change = Math.max(diff, 1 - next[i].days);
    next[i].days += change;
    diff -= change;
  }
  return next;
}

/** 加一個縣市：從最長的那段分 1 天過來；每段都只有 1 天就多玩一天 */
export function addRegion(segments: TripSegment[], region: RegionCode): TripSegment[] {
  const longest = Math.max(0, ...segments.map((s) => s.days));
  const donor = longest > 1 ? segments.findIndex((s) => s.days === longest) : -1;
  return [
    ...segments.map((s, i) => (i === donor ? { ...s, days: s.days - 1 } : s)),
    { region, days: 1 },
  ];
}

/** 拿掉一個縣市，天數留給前一個縣市 */
export function removeRegion(segments: TripSegment[], region: RegionCode): TripSegment[] {
  const at = segments.findIndex((s) => s.region === region);
  if (at < 0 || segments.length < 2) return segments;
  const heir = at === 0 ? 1 : at - 1;
  return segments
    .map((s, i) => (i === heir ? { ...s, days: s.days + segments[at].days } : s))
    .filter((_, i) => i !== at);
}
