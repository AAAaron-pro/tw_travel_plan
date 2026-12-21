import { useState } from 'react';
import {
  CalendarCheck2,
  ChevronDown,
  ChevronUp,
  Users,
  Wallet,
} from 'lucide-react';
import { countTravelers, type TripPlanResult } from '../../schema/trip';
import { IDENTITY_LABELS, ORIGIN_LABELS, REGION_LABELS } from '../constants/labels';

interface BudgetOverviewProps {
  plan: TripPlanResult;
  isReadOnlyShare?: boolean;
  onApplyWeekdayShift?: (suggestedStartDate: string) => void;
}

export function BudgetOverview({
  plan,
  isReadOnlyShare = false,
  onApplyWeekdayShift,
}: BudgetOverviewProps) {
  // 分帳頁預設展開 AA 明細表，方便與旅伴直接核對票價與優惠
  const [isSplitExpanded, setIsSplitExpanded] = useState(true);

  const { budget } = plan;
  const totalPeople = countTravelers(plan.input.group);
  const splitSum = budget.perIdentitySplit.reduce(
    (sum, item) => sum + item.count * item.totalPerPersonTwd,
    0
  );

  return (
    <section
      aria-label="預算總覽與分帳明細"
      className="morandi-card p-6 sm:p-8"
    >
      {/* 預算卡片頂部：路線標籤、總金額與優惠省下金額 */}
      <div>
        <div className="tabular-nums flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[18px] font-semibold tracking-wide text-[var(--text-primary)] sm:text-[20px]">
            預算總覽與分帳明細
          </h2>
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-oat-soft)] px-3 py-1 text-xs font-medium text-[var(--accent-oat-text)]">
            <span>
              {ORIGIN_LABELS[plan.input.origin]} → {REGION_LABELS[plan.input.destination]}
            </span>
            <span>·</span>
            <Users size={12} strokeWidth={1.5} aria-hidden="true" />
            <span>共 {totalPeople} 人</span>
          </span>
        </div>

        <div className="tabular-nums mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-2">
          <span className="inline-flex items-center gap-2.5 text-[30px] font-bold leading-none tracking-tight text-[var(--text-primary)] sm:text-[36px]">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary-deep)]">
              <Wallet size={20} strokeWidth={1.5} aria-hidden="true" />
            </span>
            <span>NT$ {budget.discountedTotalTwd.toLocaleString('zh-TW')}</span>
          </span>
          {budget.savedTotalTwd > 0 && (
            <span className="text-sm text-[var(--text-muted)] line-through">
              原價 NT$ {budget.originalTotalTwd.toLocaleString('zh-TW')}
            </span>
          )}
          {budget.savedTotalTwd > 0 && (
            <span className="inline-flex items-center rounded-full bg-[var(--status-green-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-green-text)]">
              套用優惠省下 NT$ {budget.savedTotalTwd.toLocaleString('zh-TW')}
            </span>
          )}
        </div>

        {/* 三大類花費統計（交通／住宿／門票餐飲） */}
        <dl className="tabular-nums mt-5 grid grid-cols-3 gap-3 text-sm sm:flex sm:flex-wrap sm:items-center sm:gap-x-6 sm:gap-y-2">
          <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
            <dt className="text-xs text-[var(--text-secondary)] sm:text-sm">交通船機票</dt>
            <dd className="font-semibold text-[var(--text-primary)]">
              NT$ {budget.transportTwd.toLocaleString('zh-TW')}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2 sm:border-l sm:border-[var(--border-subtle)] sm:pl-6">
            <dt className="text-xs text-[var(--text-secondary)] sm:text-sm">旅宿房費</dt>
            <dd className="font-semibold text-[var(--text-primary)]">
              NT$ {budget.lodgingTwd.toLocaleString('zh-TW')}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2 sm:border-l sm:border-[var(--border-subtle)] sm:pl-6">
            <dt className="text-xs text-[var(--text-secondary)] sm:text-sm">門票與餐飲估算</dt>
            <dd className="font-semibold text-[var(--text-primary)]">
              NT$ {budget.activityAndFoodTwd.toLocaleString('zh-TW')}
            </dd>
          </div>
        </dl>
      </div>

      {/* 改平日省更多提示 */}
      {budget.weekdayShiftSavingHint && (
        <div className="mt-6 flex flex-col justify-between gap-3 rounded-[18px] bg-[var(--status-amber-bg)] px-4 py-3.5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5 text-sm text-[var(--status-amber-text)]">
            <CalendarCheck2
              size={18}
              strokeWidth={1.5}
              className="mt-0.5 shrink-0"
              aria-hidden="true"
            />
            <div>
              <span className="font-semibold">改平日出發省更多：</span>
              <span className="tabular-nums">
                {budget.weekdayShiftSavingHint.reason}
              </span>
            </div>
          </div>

          {!isReadOnlyShare && onApplyWeekdayShift && (
            <button
              type="button"
              onClick={() =>
                onApplyWeekdayShift(
                  budget.weekdayShiftSavingHint!.suggestedStartDate
                )
              }
              className="tactile-btn tabular-nums inline-flex shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-[var(--status-amber-text)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--status-amber-text)] hover:bg-[var(--bg-subtle)]"
            >
              改 {budget.weekdayShiftSavingHint.suggestedStartDate} 出發（省 NT${' '}
              {budget.weekdayShiftSavingHint.estimatedSaveTwd.toLocaleString(
                'zh-TW'
              )}
              ）
            </button>
          )}
        </div>
      )}

      {/* 各身分每人 AA 分帳明細表（預設展開） */}
      <div className="mt-6 border-t border-[var(--border-subtle)] pt-3">
        <button
          type="button"
          aria-expanded={isSplitExpanded}
          aria-controls="aa-split-drawer"
          onClick={() => setIsSplitExpanded((prev) => !prev)}
          className="tactile-btn flex w-full items-center justify-between gap-3 py-2 text-left text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary-deep)]"
        >
          <span className="tabular-nums">
            各身分每人 AA 分帳明細表（共 {budget.perIdentitySplit.length} 種票種身分）
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent-primary-deep)]">
            <span>{isSplitExpanded ? '收合明細' : '展開明細'}</span>
            {isSplitExpanded ? (
              <ChevronUp size={15} strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <ChevronDown size={15} strokeWidth={1.5} aria-hidden="true" />
            )}
          </span>
        </button>

        {isSplitExpanded && (
          <div
            id="aa-split-drawer"
            className="tabular-nums mt-3 border-t border-[var(--border-subtle)]"
          >
            <div className="hidden bg-[var(--bg-subtle)] px-4 py-3 text-xs font-semibold text-[var(--text-secondary)] sm:grid sm:grid-cols-12 sm:gap-3">
              <div className="sm:col-span-4">同行身分與人數</div>
              <div className="sm:col-span-2">交通／人</div>
              <div className="sm:col-span-2">住宿／人</div>
              <div className="sm:col-span-2">門票餐飲／人</div>
              <div className="text-right sm:col-span-2">每人應分攤</div>
            </div>

            <div className="divide-y divide-[var(--border-subtle)]">
              {budget.perIdentitySplit.map((share) => (
                <div
                  key={share.identity}
                  className="grid grid-cols-3 gap-x-3 gap-y-2.5 py-3.5 text-sm sm:grid-cols-12 sm:items-center sm:gap-3 sm:px-4"
                >
                  <div className="col-span-2 sm:col-span-4">
                    <div className="font-medium text-[var(--text-primary)]">
                      {IDENTITY_LABELS[share.identity]} × {share.count} 人
                    </div>
                    {share.appliedDiscounts.length > 0 && (
                      <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        套用優惠：{share.appliedDiscounts.join('、')}
                      </div>
                    )}
                  </div>

                  <div className="col-span-1 text-right sm:order-last sm:col-span-2">
                    <div className="text-[11px] font-medium text-[var(--text-muted)] sm:hidden">
                      每人應分攤
                    </div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      NT$ {share.totalPerPersonTwd.toLocaleString('zh-TW')}
                    </div>
                  </div>

                  <div className="col-span-1 sm:col-span-2">
                    <div className="text-[11px] text-[var(--text-muted)] sm:hidden">
                      交通／人
                    </div>
                    <div className="text-[var(--text-secondary)]">
                      NT$ {share.transportPerPersonTwd.toLocaleString('zh-TW')}
                    </div>
                  </div>

                  <div className="col-span-1 sm:col-span-2">
                    <div className="text-[11px] text-[var(--text-muted)] sm:hidden">
                      住宿／人
                    </div>
                    <div className="text-[var(--text-secondary)]">
                      NT$ {share.lodgingPerPersonTwd.toLocaleString('zh-TW')}
                    </div>
                  </div>

                  <div className="col-span-1 sm:col-span-2">
                    <div className="text-[11px] text-[var(--text-muted)] sm:hidden">
                      門票餐飲／人
                    </div>
                    <div className="text-[var(--text-secondary)]">
                      NT$ {share.activityPerPersonTwd.toLocaleString('zh-TW')}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="tabular-nums flex flex-col justify-between gap-1 rounded-2xl bg-[var(--bg-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)] sm:flex-row sm:items-center">
              <span>
                各身分小計 NT$ {splitSum.toLocaleString('zh-TW')}
                {budget.roundingRemainderTwd !== 0 && (
                  <strong className="ml-1.5 font-semibold text-[var(--text-primary)]">
                    · 整數分帳尾差{' '}
                    {budget.roundingRemainderTwd > 0
                      ? `+NT$ ${budget.roundingRemainderTwd}`
                      : `-NT$ ${Math.abs(budget.roundingRemainderTwd)}`}
                    （除不盡零頭，可由主揪補齊或少收）
                  </strong>
                )}
              </span>
              <span className="font-semibold text-[var(--text-primary)]">
                核對總額：NT$ {budget.discountedTotalTwd.toLocaleString('zh-TW')}
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
