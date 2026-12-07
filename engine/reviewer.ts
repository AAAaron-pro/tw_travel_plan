import type { ReviewWarning, TripPlanResult } from '../schema/trip';
import { parseHmToMinutes } from './dateUtils';

const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'];

export function reviewTripPlan(plan: TripPlanResult): ReviewWarning[] {
  const warnings: ReviewWarning[] = [];

  // 1. 檢查預算超標
  if (plan.budget.isOverBudget) {
    warnings.push({
      severity: 'red',
      code: 'OVER_BUDGET',
      message: `優惠後全團總計 NT$ ${plan.budget.discountedTotalTwd.toLocaleString('zh-TW')}，已超出每人設定預算上限。`,
    });
  }

  // 2. 逐日檢查公休、海象、轉乘時間與連假人潮
  plan.days.forEach((day) => {
    // 海象紅黃燈警告
    if (day.seaRisk && (day.seaRisk.level === 'amber' || day.seaRisk.level === 'red')) {
      warnings.push({
        severity: day.seaRisk.level === 'red' ? 'red' : 'amber',
        code: 'SEA_RISK',
        dayIndex: day.dayIndex,
        message:
          day.seaRisk.warning ??
          `第 ${day.dayIndex} 天海象警示（浪高約 ${day.seaRisk.waveHeightM ?? 1.8} 公尺），建議留意船班異動並切換室內雨備。`,
      });
    }

    // 公休日衝突檢查
    day.stops.forEach((stop) => {
      if (stop.spot.closedDays.includes(day.weekday)) {
        warnings.push({
          severity: 'red',
          code: 'CLOSED_DAY',
          dayIndex: day.dayIndex,
          message: `第 ${day.dayIndex} 天景點「${stop.spot.name}」於星期${WEEKDAY_NAMES[day.weekday]}公休，請使用「換順路點」調整。`,
        });
      }
    });

    // 行程節點前後轉乘緩衝不足檢查（任兩點間隔 < 15 分鐘，或單日 >= 5 個點）
    for (let i = 0; i < day.stops.length - 1; i++) {
      const currentEnd = parseHmToMinutes(day.stops[i].endTime);
      const nextStart = parseHmToMinutes(day.stops[i + 1].startTime);
      if (nextStart - currentEnd < 15) {
        warnings.push({
          severity: 'amber',
          code: 'TIGHT_TRANSFER',
          dayIndex: day.dayIndex,
          message: `第 ${day.dayIndex} 天「${day.stops[i].spot.name}」與下一站間隔不足 15 分鐘，移動時間可能過緊。`,
        });
        break;
      }
    }

    // 離島或最後一天回程預留緩衝檢查（最後一站結束與回程交通起飛／開船間隔不足 45 分鐘）
    if (day.dayIndex === plan.days.length && day.stops.length > 0) {
      const lastStopEnd = parseHmToMinutes(day.stops[day.stops.length - 1].endTime);
      const returnLeg = day.legs.find(
        (leg) =>
          (leg.mode === 'domestic_air' || leg.mode === 'ferry') &&
          Boolean(leg.departureTime)
      );
      if (returnLeg && returnLeg.departureTime) {
        const returnDep = parseHmToMinutes(returnLeg.departureTime);
        if (returnDep - lastStopEnd < 45) {
          warnings.push({
            severity: 'red',
            code: 'TIGHT_TRANSFER',
            dayIndex: day.dayIndex,
            message: `第 ${day.dayIndex} 天最後一站結束太接近回程報到時間（少於 45 分鐘緩衝），建議刪減或提早結束。`,
          });
        }
      }
    }

    if (day.stops.length >= 5) {
      warnings.push({
        severity: 'amber',
        code: 'TIGHT_TRANSFER',
        dayIndex: day.dayIndex,
        message: `第 ${day.dayIndex} 天排入 ${day.stops.length} 個景點，行程較緊湊；若有長輩或幼兒同行建議維持 3–4 個點。`,
      });
    }

    // 週末或國定假日人潮／住宿係數提示
    if (day.isHolidayOrWeekend) {
      warnings.push({
        severity: 'info',
        code: 'HOLIDAY_SURGE',
        dayIndex: day.dayIndex,
        message: `第 ${day.dayIndex} 天（${day.date}）為週末或國定連假，住宿與熱門餐廳建議提前預約。`,
      });
    }
  });

  return warnings;
}
