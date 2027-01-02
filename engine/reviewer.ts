import { type ReviewWarning, type TripPlanResult } from '../schema/trip';
import { isOpenAt, isOutsideKnownHours, openHoursText } from './openHours';
import { hhMmToMinutes, isGatewayIsland, islandKey, isNightMarket } from './planner';

export function reviewTripPlan(plan: TripPlanResult): ReviewWarning[] {
  const warnings: ReviewWarning[] = [];

  for (const day of plan.days) {
    if (day.seaRisk?.level === 'red') {
      warnings.push({
        severity: 'red',
        code: 'SEA_RISK',
        message:
          day.seaRisk.warning ??
          `第 ${day.dayIndex} 天（${day.date}）海象紅燈警戒，建議切換室內行程或留意船班異動`,
        dayIndex: day.dayIndex,
      });
    } else if (day.seaRisk?.level === 'orange') {
      warnings.push({
        severity: 'amber',
        code: 'SEA_RISK',
        message:
          day.seaRisk.warning ??
          `第 ${day.dayIndex} 天（${day.date}）海象橘燈，部分船班可能停開，出發前務必向船公司確認`,
        dayIndex: day.dayIndex,
      });
    } else if (day.seaRisk?.level === 'amber') {
      warnings.push({
        severity: 'amber',
        code: 'SEA_RISK',
        message:
          day.seaRisk.warning ??
          `第 ${day.dayIndex} 天（${day.date}）海象黃燈提醒，請留意風浪與航班動態`,
        dayIndex: day.dayIndex,
      });
    }

    for (const stop of day.stops) {
      if (stop.spot.closedDays.includes(day.weekday)) {
        warnings.push({
          severity: 'red',
          code: 'CLOSED_DAY',
          message: `第 ${day.dayIndex} 天（${day.date}）排入公休景點「${stop.spot.name}」，請更換其他景點`,
          dayIndex: day.dayIndex,
        });
      } else if (isOutsideKnownHours(stop.spot, hhMmToMinutes(stop.startTime), day.weekday)) {
        warnings.push({
          severity: 'amber',
          code: 'CLOSED_HOURS',
          message: `第 ${day.dayIndex} 天 ${stop.startTime} 到「${stop.spot.name}」可能沒開或快打烊（當天營業 ${openHoursText(stop.spot, day.weekday)}），可以調整順序或換點`,
          dayIndex: day.dayIndex,
        });
      } else if (isNightMarket(stop.spot) && !isOpenAt(stop.spot, hhMmToMinutes(stop.startTime), day.weekday)) {
        warnings.push({
          severity: 'amber',
          code: 'CLOSED_HOURS',
          message: `第 ${day.dayIndex} 天 ${stop.startTime} 到「${stop.spot.name}」時多半還沒擺攤，夜市通常傍晚才開，可以改到別天晚上`,
          dayIndex: day.dayIndex,
        });
      }
    }
  }

  warnings.push(...islandHopWarnings(plan));

  if (plan.budget?.isOverBudget) {
    warnings.push({
      severity: 'amber',
      code: 'OVER_BUDGET',
      message: '預估總花費高於設定每人預算上限，建議調整房型或交通方案',
    });
  }

  return warnings;
}

/** 換島要搭船，船班和船票都沒有排進行程，一定要講清楚 */
function islandHopWarnings(plan: TripPlanResult): ReviewWarning[] {
  const label = (key: string) => (key === 'main' ? '主島' : key);
  const warnings: ReviewWarning[] = [];
  // 早上就搭船回家的行程，最後一天是空的，要看前一天
  const lastActiveDay = plan.days.findLast((d) => d.stops.length > 0);
  let previous: TripPlanResult['days'][number]['stops'][number]['spot'] | undefined;
  for (const day of plan.days) {
    const spots = day.stops.map((s) => s.spot);
    if (spots.length === 0) continue;
    const last = spots[spots.length - 1];
    // 第一天，或跨縣市剛到的那天，是從機場或碼頭那座島開始
    let current =
      previous?.region === last.region
        ? islandKey(previous)
        : isGatewayIsland(spots[0])
          ? islandKey(spots[0])
          : 'main';
    const hops = spots.map(islandKey).filter((key) => {
      const isHop = key !== current;
      current = key;
      return isHop;
    });
    const leaves = day === lastActiveDay && !isGatewayIsland(last);
    if (hops.length > 0 || leaves) {
      const parts = [
        ...(hops.length > 0 ? [`要搭船到${[...new Set(hops)].map(label).join('、')}`] : []),
        ...(leaves ? [`玩完還要從${label(islandKey(last))}搭船回主島，才能接回程`] : []),
      ];
      warnings.push({
        severity: 'amber',
        code: 'TIGHT_TRANSFER',
        message: `第 ${day.dayIndex} 天${parts.join('，')}；船班時間和船票沒有算進來，請先查船班`,
        dayIndex: day.dayIndex,
      });
    }
    previous = last;
  }
  return warnings;
}
