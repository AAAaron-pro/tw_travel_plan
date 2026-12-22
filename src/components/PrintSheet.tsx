import { openHoursText } from '../../engine/openHours';
import { countTravelers, type TripPlanResult } from '../../schema/trip';
import {
  IDENTITY_LABELS,
  ORIGIN_LABELS,
  tripLabel,
  TRANSPORT_LABELS,
  WEEKDAY_NAMES,
} from '../constants/labels';

interface PrintSheetProps {
  plan: TripPlanResult;
}

/**
 * 專供 @media print 使用的潔淨紙本行程單：自動攤開所有天數與分帳明細，不印互動按鈕與地圖外框
 */
export function PrintSheet({ plan }: PrintSheetProps) {
  const totalPeople = countTravelers(plan.input.group);

  return (
    <div aria-hidden="true" className="print-only hidden text-[#171a18]">
      <header className="border-b border-[#171a18] pb-3">
        <h1 className="tabular-nums text-xl font-bold">
          {ORIGIN_LABELS[plan.input.origin]} → {tripLabel(plan.input)}{' '}
          {plan.input.days} 天旅遊行程單
        </h1>
        <p className="tabular-nums mt-1 text-xs text-[#565b57]">
          出發日：{plan.input.startDate} · 同行人數：{totalPeople} 人 · 優惠後總計：NT${' '}
          {plan.budget.discountedTotalTwd.toLocaleString('zh-TW')}（已省 NT${' '}
          {plan.budget.savedTotalTwd.toLocaleString('zh-TW')}）
        </p>
      </header>

      <section className="mt-4 space-y-4">
        {plan.days.map((day) => (
          <div
            key={day.dayIndex}
            className="print-break-avoid border-b border-[#e6e6e2] pb-3"
          >
            <h2 className="tabular-nums text-base font-bold">
              第 {day.dayIndex} 天 · {day.date}（週{WEEKDAY_NAMES[day.weekday]}）
            </h2>
            {day.seaRisk?.warning && (
              <p className="tabular-nums mt-1 text-xs">
                海象提醒：{day.seaRisk.warning}
              </p>
            )}
            <ul className="tabular-nums mt-2 space-y-1 text-xs">
              {day.legs.map((leg, i) => (
                <li key={`p-leg-${i}`}>
                  [{TRANSPORT_LABELS[leg.mode]}
                  {leg.train ? ` ${leg.train.trainType} ${leg.train.trainNo} 次` : ''}] {leg.departureTime ?? ''}
                  {leg.arrivalTime ? `–${leg.arrivalTime} ` : ' '}
                  {leg.train
                    ? `${leg.train.fromStation}站 → ${leg.train.toStation}站`
                    : `${leg.from} → ${leg.to}`}
                  （全團 NT${' '}
                  {leg.groupTotalFareTwd.toLocaleString('zh-TW')}）
                </li>
              ))}
              {day.stops.map((stop, idx) => (
                <li key={stop.stopId}>
                  {idx + 1}. {stop.startTime}–{stop.endTime} {stop.spot.name}
                  {stop.isUsingBackup ? '（室內雨備）' : ''}
                  {openHoursText(stop.spot, day.weekday)
                    ? `（營業 ${openHoursText(stop.spot, day.weekday)}）`
                    : ''}
                  {stop.spot.tips ? ` — ${stop.spot.tips}` : ''}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section className="print-break-avoid mt-4">
        <h2 className="text-sm font-bold">各身分每人 AA 分帳明細</h2>
        <table className="tabular-nums mt-2 w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#171a18] text-left">
              <th className="py-1">身分與人數</th>
              <th className="py-1">交通</th>
              <th className="py-1">住宿</th>
              <th className="py-1">門票餐飲</th>
              <th className="py-1 text-right">每人應付</th>
            </tr>
          </thead>
          <tbody>
            {plan.budget.perIdentitySplit.map((s) => (
              <tr key={s.identity} className="border-b border-[#e6e6e2]">
                <td className="py-1">
                  {IDENTITY_LABELS[s.identity]} × {s.count} 人
                </td>
                <td className="py-1">NT$ {s.transportPerPersonTwd.toLocaleString('zh-TW')}</td>
                <td className="py-1">NT$ {s.lodgingPerPersonTwd.toLocaleString('zh-TW')}</td>
                <td className="py-1">NT$ {s.activityPerPersonTwd.toLocaleString('zh-TW')}</td>
                <td className="py-1 text-right font-semibold">
                  NT$ {s.totalPerPersonTwd.toLocaleString('zh-TW')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {plan.budget.roundingRemainderTwd !== 0 && (
          <p className="tabular-nums mt-1 text-xs">
            整數分帳尾差：NT$ {plan.budget.roundingRemainderTwd}
          </p>
        )}
      </section>
    </div>
  );
}
