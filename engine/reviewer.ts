import { type ReviewWarning, type TripPlanResult } from '../schema/trip';
import { isOutsideKnownHours, openHoursText } from './openHours';
import { hhMmToMinutes } from './planner';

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
      }
    }
  }

  if (plan.budget?.isOverBudget) {
    warnings.push({
      severity: 'amber',
      code: 'OVER_BUDGET',
      message: '預估總花費高於設定每人預算上限，建議調整房型或交通方案',
    });
  }

  return warnings;
}
