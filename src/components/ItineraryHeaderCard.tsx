import type { ReactNode } from 'react';
import { AlertTriangle, Users } from 'lucide-react';
import { countTravelers, type TripPlanResult } from '../../schema/trip';
import { ORIGIN_LABELS, REGION_LABELS } from '../constants/labels';

interface ItineraryHeaderCardProps {
  plan: TripPlanResult;
  actionSlot?: ReactNode;
}

export function ItineraryHeaderCard({
  plan,
  actionSlot,
}: ItineraryHeaderCardProps) {
  const totalPeople = countTravelers(plan.input.group);

  return (
    <section
      aria-label="行程總覽與導讀提醒"
      className="morandi-card p-5 sm:p-7 lg:p-8"
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="tabular-nums flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
            <span className="inline-flex items-center rounded-full bg-[var(--accent-soft)] px-3 py-1 font-semibold text-[var(--accent-primary-deep)]">
              {ORIGIN_LABELS[plan.input.origin]} → {REGION_LABELS[plan.input.destination]}
            </span>
            <span className="inline-flex items-center rounded-full bg-[var(--accent-oat-soft)] px-3 py-1 text-[var(--accent-oat-text)]">
              {plan.input.days} 天 ·{' '}
              <Users size={12} strokeWidth={1.5} className="mx-1 inline" aria-hidden="true" />{' '}
              共 {totalPeople} 人
            </span>
            <span>{plan.input.startDate} 出發</span>
            <span>·</span>
            <span>
              {plan.modeUsed === 'ai_assisted' ? '主機導讀輔助' : '純規則引擎排程'}
            </span>
          </div>

          <h2 className="mt-3 text-[20px] font-semibold tracking-wide text-[var(--text-primary)] sm:text-[22px]">
            {REGION_LABELS[plan.input.destination]} {plan.input.days} 天動線規劃
          </h2>
        </div>

        {actionSlot && <div className="shrink-0">{actionSlot}</div>}
      </div>

      {/* 選配的 150 字主機白話導讀（僅在 aiSummary 存在時顯示） */}
      {plan.aiSummary && (
        <div className="mt-5 max-w-prose border-l-2 border-[var(--accent-primary)] pl-4">
          <div className="text-xs font-semibold text-[var(--accent-primary-deep)]">
            主機白話導讀
          </div>
          <p className="tabular-nums mt-1 text-[15px] leading-relaxed text-[var(--text-primary)]">
            {plan.aiSummary}
          </p>
        </div>
      )}

      {/* 海象與住宿雨備審查提醒 */}
      {plan.reviewWarnings.length > 0 && (
        <div className="mt-5 space-y-2.5">
          {plan.reviewWarnings.map((warning, idx) => (
            <div
              key={`${warning.code}-${idx}`}
              className={`flex items-start gap-2.5 rounded-[18px] px-4 py-3 text-xs sm:text-sm ${
                warning.severity === 'red'
                  ? 'bg-[var(--status-red-bg)] text-[var(--status-red-text)]'
                  : warning.severity === 'amber'
                    ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-text)]'
                    : 'bg-[var(--status-info-bg)] text-[var(--status-info-text)]'
              }`}
            >
              <AlertTriangle
                size={17}
                strokeWidth={1.5}
                className="mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <span className="tabular-nums">{warning.message}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
