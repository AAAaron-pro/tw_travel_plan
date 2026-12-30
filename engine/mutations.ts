import { type CuratedSpot, type DayStop, type TripPlanResult } from '../schema/trip';
import {
  buildGoogleMapsPlaceUrl,
  distanceKm,
  EARLIEST_DEPARTURE,
  estimateShuttleMinutes,
  FERRY_TIMETABLE_NOTE,
  hhMmToMinutes,
  islandKey,
  mealWaitsFor,
  isInSeason,
  pickRainBackupSpot,
  recalculateDaySchedule,
  nearestStation,
  trainFields,
  shiftHhMm,
  SHUTTLE_NOTE_RE,
  spotPopularityScore,
  addLocalFares,
  withLocalFares,
} from './planner';
import { arrivalHubs, calculateBudgetAndSplits, type HolidayMap } from './pricing';
import { isOpenAt } from './openHours';
import { firstTrainAfter, lastTrainArrivingBy, trainsBetween } from './trains';
import { reviewTripPlan } from './reviewer';

export function mergePreservingRoundtripLegs(
  day: TripPlanResult['days'][number],
  dayIdx: number,
  totalDays: number,
  nextStops: TripPlanResult['days'][number]['stops'],
  nextLegs: TripPlanResult['days'][number]['legs'],
): TripPlanResult['days'][number]['legs'] {
  const prevFirstStopName = day.stops[0]?.spot.name;
  const prevLastStopName = day.stops[day.stops.length - 1]?.spot.name;
  const firstLeg = day.legs[0];
  const lastLeg = day.legs[day.legs.length - 1];

  // 跨縣市那天早上的移動和去程一樣，改景點時要留著
  const isOutboundLeg =
    Boolean(firstLeg) &&
    (firstLeg.discountNotes.some((n) => n.startsWith('跨縣市移動')) ||
      (dayIdx === 0 &&
    (firstLeg.discountNotes.some((n) => n.includes('去回程')) ||
      (Boolean(prevFirstStopName) &&
        firstLeg.to === prevFirstStopName &&
        firstLeg.from !== prevFirstStopName &&
        !day.stops.some((s) => s.spot.name === firstLeg.from)))));

  const isInboundLeg =
    dayIdx === totalDays - 1 &&
    Boolean(lastLeg) &&
    (day.legs.length > 1 || !isOutboundLeg) &&
    (lastLeg.discountNotes.some((n) => n.includes('去回程')) ||
      (Boolean(prevLastStopName) &&
        lastLeg.from === prevLastStopName &&
        lastLeg.to !== prevLastStopName &&
        !day.stops.some((s) => s.spot.name === lastLeg.to)));

  // 照船班時刻表的去回程時間固定，景點改動只換起訖點名稱
  const fixed = (leg?: TripPlanResult['days'][number]['legs'][number]) =>
    Boolean(leg?.discountNotes.includes(FERRY_TIMETABLE_NOTE));

  // 呼叫端沒傳交通偏好，從當天景點間實際用的運具推回；YouBike 有距離上限要先試
  const localLegs = [...day.legs.slice(isOutboundLeg ? 1 : 0, isInboundLeg ? -1 : undefined), ...nextLegs];
  const localModes = localLegs
    .map((l) => l.mode)
    .sort((a, b) => Number(b === 'youbike') - Number(a === 'youbike'));
  // 只有原本就算過接駁的去回程才重估（開車、同區出發沒有這句備註）
  const withShuttle = (
    leg: TripPlanResult['days'][number]['legs'][number],
    stop: TripPlanResult['days'][number]['stops'][number] | undefined,
  ) => {
    const minutes =
      stop && leg.discountNotes.some((n) => SHUTTLE_NOTE_RE.test(n))
        ? estimateShuttleMinutes(arrivalHubs(leg.mode, stop.spot.region), stop.spot, localModes)
        : 0;
    if (minutes === 0) return { minutes, discountNotes: leg.discountNotes };
    return {
      minutes,
      discountNotes: leg.discountNotes.map((n) =>
        n.replace(SHUTTLE_NOTE_RE, `接駁約 ${minutes} 分鐘（估計）`),
      ),
    };
  };
  const outShuttle = isOutboundLeg ? withShuttle(firstLeg, nextStops[0]) : undefined;
  const backShuttle = isInboundLeg
    ? withShuttle(lastLeg, nextStops[nextStops.length - 1])
    : undefined;

  // 有車次的，照新的第一站／最後一站重新挑班次
  const trains = (leg: typeof firstLeg, spot: CuratedSpot | undefined, isReturn: boolean) => {
    if (!leg.train || !spot) return [];
    const station = nearestStation(arrivalHubs(leg.mode, spot.region), spot);
    return isReturn
      ? trainsBetween(leg.mode, station, leg.train.toStation, day.weekday)
      : trainsBetween(leg.mode, leg.train.fromStation, station, day.weekday);
  };

  const alignedOutbound =
    isOutboundLeg && firstLeg && fixed(firstLeg)
      ? {
          ...firstLeg,
          to: nextStops[0]?.spot.name ?? firstLeg.to,
          discountNotes: outShuttle?.discountNotes ?? firstLeg.discountNotes,
        }
      : isOutboundLeg && firstLeg
      ? (() => {
          const arrivalTime = shiftHhMm(
            nextStops[0]?.startTime,
            -15 - (outShuttle?.minutes ?? 0),
            firstLeg.arrivalTime ?? '08:45',
          );
          const departureTime = shiftHhMm(
            arrivalTime,
            -firstLeg.estimatedMinutes,
            firstLeg.departureTime ?? '07:15',
          );
          const options = trains(firstLeg, nextStops[0]?.spot, false).filter(
            (t) => t.departureTime >= EARLIEST_DEPARTURE,
          );
          // 沒有車趕得上第一站時給最早到的，由提醒告知來不及
          const train = lastTrainArrivingBy(options, arrivalTime) ?? firstTrainAfter(options, EARLIEST_DEPARTURE);
          if (firstLeg.train && !train) return firstLeg;
          return {
            ...firstLeg,
            to: nextStops[0]?.spot.name ?? firstLeg.to,
            departureTime,
            arrivalTime,
            ...(train ? trainFields(train) : {}),
            discountNotes: outShuttle?.discountNotes ?? firstLeg.discountNotes,
          };
        })()
      : undefined;

  const alignedInbound =
    isInboundLeg && lastLeg && fixed(lastLeg)
      ? {
          ...lastLeg,
          from: nextStops[nextStops.length - 1]?.spot.name ?? lastLeg.from,
          discountNotes: backShuttle?.discountNotes ?? lastLeg.discountNotes,
        }
      : isInboundLeg && lastLeg
      ? (() => {
          const lastStop = nextStops[nextStops.length - 1];
          const departureTime = shiftHhMm(
            lastStop?.endTime,
            15 + (backShuttle?.minutes ?? 0),
            lastLeg.departureTime ?? '17:30',
          );
          const arrivalTime = shiftHhMm(
            departureTime,
            lastLeg.estimatedMinutes,
            lastLeg.arrivalTime ?? '19:30',
          );
          const options = trains(lastLeg, lastStop?.spot, true);
          // 末班車開走了就留著末班車，由提醒告知趕不上
          const train = firstTrainAfter(options, departureTime) ?? options.at(-1);
          if (lastLeg.train && !train) return { ...lastLeg, from: lastStop?.spot.name ?? lastLeg.from };
          return {
            ...lastLeg,
            from: lastStop?.spot.name ?? lastLeg.from,
            departureTime,
            arrivalTime,
            ...(train ? trainFields(train) : {}),
            discountNotes: backShuttle?.discountNotes ?? lastLeg.discountNotes,
          };
        })()
      : undefined;

  return [
    ...(alignedOutbound ? [alignedOutbound] : []),
    ...nextLegs,
    ...(alignedInbound ? [alignedInbound] : []),
  ];
}

/** plan.budget 是照 previousDays 算的；改了條件再重算時才要另外傳 */
export function finalizePlan(
  plan: TripPlanResult,
  editedDays: TripPlanResult['days'],
  holidays?: HolidayMap,
  previousDays = plan.days,
): TripPlanResult {
  // 未指定 holidays 時保留原預算，避免用預設 advanceDays 蓋掉原本的早鳥交通費
  const days = withLocalFares(editedDays, plan.input);
  const budget = holidays
    ? addLocalFares(calculateBudgetAndSplits(plan.input, holidays), plan.input, days)
    : addLocalFares(plan.budget, plan.input, days, previousDays);
  const reviewWarnings = reviewTripPlan({ ...plan, days, budget });
  return {
    ...plan,
    days,
    budget,
    reviewWarnings,
  };
}

export function toggleRainBackup(
  plan: TripPlanResult,
  dayNumber: number,
  enableBackup: boolean,
  holidays?: HolidayMap,
): TripPlanResult {
  const days = plan.days.map((d, dayIdx) => {
    if (d.dayIndex !== dayNumber) return d;
    const updatedStops = d.stops.map((stop) => {
      if (enableBackup) {
        if (stop.isUsingBackup) return stop;
        if (!stop.backupSpot) return stop;
        return {
          ...stop,
          spot: stop.backupSpot,
          backupSpot: stop.spot,
          isUsingBackup: true,
        };
      }

      if (stop.isUsingBackup && stop.backupSpot) {
        return {
          ...stop,
          spot: stop.backupSpot,
          backupSpot: stop.spot,
          isUsingBackup: false,
        };
      }
      return stop;
    });

    const scheduled = recalculateDaySchedule(
      updatedStops,
      plan.input.preferredTransport,
      d.stops[0]?.startTime ?? '09:00',
      d.seaRisk,
      mealWaitsFor(plan.input, d.skipMealWaits),
      d.weekday,
    );

    return {
      ...d,
      stops: scheduled.stops,
      legs: mergePreservingRoundtripLegs(
        d,
        dayIdx,
        plan.days.length,
        scheduled.stops,
        scheduled.legs,
      ),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });

  return finalizePlan(plan, days, holidays);
}

// 換點只找這個距離內的景點；每遠 1 公里扣 2 分熱門度，近一點比有名一點重要
const REPLACE_MAX_DISTANCE_KM = 25;

export function pickNearbyReplacement(
  target: CuratedSpot,
  spots: CuratedSpot[],
  excludedIds: ReadonlySet<string>,
  weekday: number,
  arriveMin?: number,
): CuratedSpot | undefined {
  const score = (s: CuratedSpot) => spotPopularityScore(s) - 2 * distanceKm(target, s);
  let best: CuratedSpot | undefined;
  for (const s of spots) {
    if (s.region !== target.region || excludedIds.has(s.id)) continue;
    if (s.category === 'lodging' || s.isActivity || s.closedDays.includes(weekday)) continue;
    if (arriveMin !== undefined && !isOpenAt(s, arriveMin, weekday)) continue;
    if (islandKey(s) !== islandKey(target)) continue;
    if (distanceKm(target, s) > REPLACE_MAX_DISTANCE_KM) continue;
    if (!best || score(s) > score(best)) best = s;
  }
  return best;
}

/**
 * 換成附近、當天有開的景點；找不到合適的就原樣回傳，不造假景點。
 */
export function replaceStopWithNearbyBackup(
  plan: TripPlanResult,
  dayNumber: number,
  targetStopId: string,
  spots: CuratedSpot[],
  holidays?: HolidayMap,
): TripPlanResult {
  const allInPlanIds = new Set<string>(
    plan.days.flatMap((day) =>
      day.stops.flatMap((s) => (s.backupSpot ? [s.spot.id, s.backupSpot.id] : [s.spot.id])),
    ),
  );

  const targetDay = plan.days.find((d) => d.dayIndex === dayNumber);
  const target = targetDay?.stops.find((s) => s.stopId === targetStopId);
  const candidate =
    targetDay && target
      ? pickNearbyReplacement(
          target.spot,
          spots.filter((s) => isInSeason(s, targetDay.date) !== false),
          allInPlanIds,
          targetDay.weekday,
          hhMmToMinutes(target.startTime),
        )
      : undefined;
  if (!candidate) return plan;

  const days = plan.days.map((d, dayIdx) => {
    if (d.dayIndex !== dayNumber) return d;

    const updatedStops = d.stops.map((stop) => {
      if (stop.stopId !== targetStopId) return stop;

      const backupExcluded = new Set<string>(
        plan.days.flatMap((day) =>
          day.stops.flatMap((s) => {
            if (s.stopId === stop.stopId) return [];
            return s.backupSpot ? [s.spot.id, s.backupSpot.id] : [s.spot.id];
          }),
        ),
      );
      backupExcluded.add(candidate.id);
      backupExcluded.add(stop.spot.id);
      // 若呼叫端已過濾掉原雨備 ID，仍允許將原本真實的室內雨備納入評比保留
      const backupPool =
        !stop.isUsingBackup && stop.backupSpot
          ? [...spots, stop.backupSpot]
          : spots;
      const nextBackup = candidate.isIndoor
        ? undefined
        : pickRainBackupSpot(candidate, backupPool, backupExcluded, d.weekday, hhMmToMinutes(stop.startTime));

      const { backupSpot: _prevBackup, ...rest } = stop;
      return {
        ...rest,
        spot: candidate,
        isUsingBackup: false,
        ...(nextBackup ? { backupSpot: nextBackup } : {}),
      };
    });

    const scheduled = recalculateDaySchedule(
      updatedStops,
      plan.input.preferredTransport,
      d.stops[0]?.startTime ?? '09:00',
      d.seaRisk,
      mealWaitsFor(plan.input, d.skipMealWaits),
      d.weekday,
    );

    return {
      ...d,
      stops: scheduled.stops,
      legs: mergePreservingRoundtripLegs(
        d,
        dayIdx,
        plan.days.length,
        scheduled.stops,
        scheduled.legs,
      ),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });

  return finalizePlan(plan, days, holidays);
}

export function reorderDayStops(
  plan: TripPlanResult,
  dayNumber: number,
  fromIndex: number,
  toIndex: number,
  holidays?: HolidayMap,
): TripPlanResult {
  const days = plan.days.map((d, dayIdx) => {
    if (d.dayIndex !== dayNumber) return d;
    const next = [...d.stops];
    if (
      fromIndex < 0 ||
      fromIndex >= next.length ||
      toIndex < 0 ||
      toIndex >= next.length
    ) {
      return d;
    }
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);

    const scheduled = recalculateDaySchedule(
      next,
      plan.input.preferredTransport,
      d.stops[0]?.startTime ?? '09:00',
      d.seaRisk,
      mealWaitsFor(plan.input, d.skipMealWaits),
      d.weekday,
    );

    return {
      ...d,
      stops: scheduled.stops,
      legs: mergePreservingRoundtripLegs(
        d,
        dayIdx,
        plan.days.length,
        scheduled.stops,
        scheduled.legs,
      ),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });

  return finalizePlan(plan, days, holidays);
}

export function removeDayStop(
  plan: TripPlanResult,
  dayNumber: number,
  targetStopId: string,
  holidays?: HolidayMap,
): TripPlanResult {
  const targetDay = plan.days.find((d) => d.dayIndex === dayNumber);
  if (!targetDay) return plan;
  const remainingStops = targetDay.stops.filter((s) => s.stopId !== targetStopId);
  if (remainingStops.length === targetDay.stops.length) return plan;

  const days = plan.days.map((d, dayIdx) => {
    if (d.dayIndex !== dayNumber) return d;
    const scheduled = recalculateDaySchedule(
      remainingStops,
      plan.input.preferredTransport,
      d.stops[0]?.startTime ?? '09:00',
      d.seaRisk,
      mealWaitsFor(plan.input, d.skipMealWaits),
      d.weekday,
    );

    return {
      ...d,
      stops: scheduled.stops,
      legs: mergePreservingRoundtripLegs(
        d,
        dayIdx,
        plan.days.length,
        scheduled.stops,
        scheduled.legs,
      ),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });

  return finalizePlan(plan, days, holidays);
}

/**
 * 把景點插進當天最順路、而且到的時候有開的位置，原本的順序不動；已在行程中（含雨備）就原樣回傳。
 */
export function insertDayStop(
  plan: TripPlanResult,
  dayNumber: number,
  spot: CuratedSpot,
  spots: CuratedSpot[],
): TripPlanResult {
  const targetDay = plan.days.find((d) => d.dayIndex === dayNumber);
  const allStops = plan.days.flatMap((d) => d.stops);
  const usedIds = new Set(
    allStops.flatMap((s) => (s.backupSpot ? [s.spot.id, s.backupSpot.id] : [s.spot.id])),
  );
  if (!targetDay || usedIds.has(spot.id)) return plan;

  // 換順路點會沿用原本的 stopId，所以同一個景點再加回來時編號可能已被占用
  const stopIds = new Set(allStops.map((s) => s.stopId));
  let serial = 1;
  while (stopIds.has(`d${dayNumber}-add${serial}-${spot.id}`)) serial++;

  const backupSpot = pickRainBackupSpot(spot, spots, usedIds, targetDay.weekday);
  const added: DayStop = {
    stopId: `d${dayNumber}-add${serial}-${spot.id}`,
    spot,
    ...(backupSpot ? { backupSpot } : {}),
    startTime: '09:00',
    endTime: '10:00',
    isUsingBackup: false,
    googleMapsUrl: buildGoogleMapsPlaceUrl(spot),
  };

  const scheduleAt = (insertAt: number) => {
    const d = targetDay;
    const dayIdx = plan.days.indexOf(d);
    const nextStops = d.stops.toSpliced(insertAt, 0, added);
    // 第一天的景點被刪光時，去程可能中午才到，不能從 09:00 排起
    const outbound = dayIdx === 0 ? d.legs[0] : undefined;
    const shuttle = outbound?.discountNotes.some((n) => SHUTTLE_NOTE_RE.test(n))
      ? estimateShuttleMinutes(
          arrivalHubs(outbound.mode, nextStops[0].spot.region),
          nextStops[0].spot,
          plan.input.preferredTransport,
        )
      : 0;
    // 刪景點時去程會跟著往前挪，再加回來也不能早於 06:30 出門；船班時刻固定，不受影響
    const train =
      outbound?.train &&
      firstTrainAfter(
        trainsBetween(
          outbound.mode,
          outbound.train.fromStation,
          nearestStation(arrivalHubs(outbound.mode, nextStops[0].spot.region), nextStops[0].spot),
          d.weekday,
        ),
        EARLIEST_DEPARTURE,
      );
    const earliestArrival = train
      ? train.arrivalTime
      : outbound && !outbound.discountNotes.includes(FERRY_TIMETABLE_NOTE)
        ? shiftHhMm(EARLIEST_DEPARTURE, outbound.estimatedMinutes, '08:30')
        : '00:00';
    const arrivedAt = [outbound?.arrivalTime ?? '08:30', earliestArrival].sort()[1];
    const afterArrival = shiftHhMm(arrivedAt, Math.max(30, shuttle + 15), '08:30');
    return recalculateDaySchedule(
      nextStops,
      plan.input.preferredTransport,
      d.stops[0]?.startTime ?? (afterArrival > '09:00' ? afterArrival : '09:00'),
      d.seaRisk,
      mealWaitsFor(plan.input, d.skipMealWaits),
      d.weekday,
    );
  };

  let scheduled = scheduleAt(targetDay.stops.length);
  let leastCost = Infinity;
  for (let i = 0; i <= targetDay.stops.length; i++) {
    const prev = targetDay.stops[i - 1]?.spot;
    const next = targetDay.stops[i]?.spot;
    const addedKm =
      (prev ? distanceKm(prev, spot) : 0) +
      (next ? distanceKm(spot, next) : 0) -
      (prev && next ? distanceKm(prev, next) : 0);
    const candidate = scheduleAt(i);
    const closedCount = candidate.stops.filter(
      (s) => !isOpenAt(s.spot, hhMmToMinutes(s.startTime), targetDay.weekday),
    ).length;
    // 沒開的站數先比，再比多繞的距離；同樣順路時排在後面
    const cost = closedCount * 10_000 + addedKm;
    if (cost <= leastCost) {
      scheduled = candidate;
      leastCost = cost;
    }
  }

  const days = plan.days.map((d, dayIdx) => {
    if (d.dayIndex !== dayNumber) return d;
    return {
      ...d,
      stops: scheduled.stops,
      legs: mergePreservingRoundtripLegs(
        d,
        dayIdx,
        plan.days.length,
        scheduled.stops,
        scheduled.legs,
      ),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });
  return finalizePlan(plan, days);
}

/**
 * 把舊行程排好的景點搬進重新試算過的行程（換日期、人數、預算時用），兩份行程的天數必須相同。
 * 當天公休的雨備會重挑；公休的景點保留，由 reviewWarnings 提醒使用者自己決定。
 */
export function carryStopsOver(
  fresh: TripPlanResult,
  previous: TripPlanResult,
  spots: CuratedSpot[],
): TripPlanResult {
  const usedIds = new Set(
    previous.days.flatMap((d) => d.stops.flatMap((s) => [s.spot.id, s.backupSpot?.id ?? s.spot.id])),
  );
  const days = fresh.days.map((d, dayIdx) => {
    const stops = (previous.days[dayIdx]?.stops ?? []).map((stop) => {
      if (stop.isUsingBackup || !stop.backupSpot?.closedDays.includes(d.weekday)) return stop;
      const { backupSpot: _closed, ...rest } = stop;
      const next = pickRainBackupSpot(stop.spot, spots, usedIds, d.weekday);
      if (!next) return rest;
      usedIds.add(next.id);
      return { ...rest, backupSpot: next };
    });
    const scheduled = recalculateDaySchedule(
      stops,
      fresh.input.preferredTransport,
      d.stops[0]?.startTime ?? '09:00',
      d.seaRisk,
      mealWaitsFor(fresh.input, d.skipMealWaits),
      d.weekday,
    );
    return {
      ...d,
      stops: scheduled.stops,
      legs: mergePreservingRoundtripLegs(
        d,
        dayIdx,
        fresh.days.length,
        scheduled.stops,
        scheduled.legs,
      ),
      googleMapsRouteUrl: scheduled.googleMapsRouteUrl,
    };
  });
  return finalizePlan(fresh, days);
}
