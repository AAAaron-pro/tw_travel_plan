import { useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  ChevronDown,
  ChevronUp,
  Sparkles,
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
  const [isSplitExpanded, setIsSplitExpanded] = useState(false);

  const { budget } = plan;
  const totalPeople = countTravelers(plan.input.group);
  const splitSum = budget.perIdentitySplit.reduce(
    (sum, item) => sum + item.count * item.totalPerPersonTwd,
    0
  );

  return (
    <section
      aria-label="預算總覽與分帳明細"
      className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      {/* (a) 選配的 150 字主機白話導讀（僅在 aiSummary 存在時顯示） */}
      {plan.aiSummary && (
        <div className="flex items-start gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3.5 sm:px-6">
          <Sparkles
            size={18}
            strokeWidth={1.5}
            className="mt-0.5 shrink-0 text-[var(--accent-primary)]"
            aria-hidden="true"
          />
          <div>
            <div className="text-xs font-semibold text-[var(--accent-text)]">
              主機白話導讀
            </div>
            <p className="tabular-nums mt-0.5 text-sm leading-relaxed text-[var(--text-primary)]">
              {plan.aiSummary}
            </p>
          </div>
        </div>
      )}

      {/* (b) 預算總覽主指標列（單層平鋪、1px 細線分隔，零巢狀卡片） */}
      <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <Wallet
              size={16}
              strokeWidth={1.5}
              className="text-[var(--accent-primary)]"
              aria-hidden="true"
            />
            <span>優惠後全團總價</span>
          </div>
          <div className="tabular-nums mt-1 flex flex-wrap items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
              NT$ {budget.discountedTotalTwd.toLocaleString('zh-TW')}
            </span>
            {budget.savedTotalTwd > 0 && (
              <span className="text-xs text-[var(--text-muted)] line-through">
                原價 NT$ {budget.originalTotalTwd.toLocaleString('zh-TW')}
              </span>
            )}
          </div>
          <p className="tabular-nums mt-1 text-xs font-semibold text-[var(--accent-text)]">
            {budget.savedTotalTwd > 0
              ? `套用身分與套票優惠共省下 NT$ ${budget.savedTotalTwd.toLocaleString('zh-TW')}`
              : '已依目前人數與班表精算'}
          </p>
        </div>

        <div className="px-4 py-4 sm:px-6">
          <div className="text-xs text-[var(--text-secondary)]">三大花費結構</div>
          <dl className="tabular-nums mt-1.5 space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <dt className="text-[var(--text-secondary)]">交通船機票</dt>
              <dd className="font-medium text-[var(--text-primary)]">
                NT$ {budget.transportTwd.toLocaleString('zh-TW')}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-[var(--text-secondary)]">旅宿房費</dt>
              <dd className="font-medium text-[var(--text-primary)]">
                NT$ {budget.lodgingTwd.toLocaleString('zh-TW')}
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-[var(--text-secondary)]">門票與餐飲估算</dt>
              <dd className="font-medium text-[var(--text-primary)]">
                NT$ {budget.activityAndFoodTwd.toLocaleString('zh-TW')}
              </dd>
            </div>
          </dl>
        </div>

        <div className="px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <Users
              size={16}
              strokeWidth={1.5}
              className="text-[var(--accent-primary)]"
              aria-hidden="true"
            />
            <span>路線與同行規模</span>
          </div>
          <div className="tabular-nums mt-1 text-base font-semibold text-[var(--text-primary)]">
            {ORIGIN_LABELS[plan.input.origin]} → {REGION_LABELS[plan.input.destination]} ·{' '}
            {plan.input.days} 天
          </div>
          <p className="tabular-nums mt-1 text-xs text-[var(--text-secondary)]">
            共 {totalPeople} 人 · {plan.input.startDate} 出發（
            {plan.modeUsed === 'ai_assisted' ? '主機導讀輔助' : '純規則引擎排程'}）
          </p>
        </div>
      </div>

      {/* 改平日省更多提示條 */}
      {budget.weekdayShiftSavingHint && (
        <div className="flex flex-col justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--status-amber-bg)] px-4 py-3.5 sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-start gap-2.5 text-sm text-[var(--status-amber-text)]">
            <CalendarCheck2
              size={18}
              strokeWidth={1.5}
              className="mt-0.5 shrink-0 text-[var(--accent-primary)]"
              aria-hidden="true"
            />
            <div>
              <span className="font-semibold">改平日出發省更多：</span>
              <span className="tabular-nums">{budget.weekdayShiftSavingHint.reason}</span>
            </div>
          </div>

          {!isReadOnlyShare && onApplyWeekdayShift && (
            <button
              type="button"
              onClick={() =>
                onApplyWeekdayShift(budget.weekdayShiftSavingHint!.suggestedStartDate)
              }
              className="tactile-btn tabular-nums inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--accent-soft)]"
            >
              改 {budget.weekdayShiftSavingHint.suggestedStartDate} 出發（省 NT${' '}
              {budget.weekdayShiftSavingHint.estimatedSaveTwd.toLocaleString('zh-TW')}）
            </button>
          )}
        </div>
      )}

      {/* 行程檢查提醒列 */}
      {plan.reviewWarnings.length > 0 && (
        <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
          {plan.reviewWarnings.map((warning, idx) => (
            <div
              key={`${warning.code}-${idx}`}
              className={`flex items-start gap-2.5 px-4 py-3 text-xs sm:px-6 sm:text-sm ${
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

      {/* 可展開的「各身分每人 AA 分帳明細表」抽屜按鈕 */}
      <div className="border-t border-[var(--border-subtle)]">
        <button
          type="button"
          aria-expanded={isSplitExpanded}
          aria-controls="aa-split-drawer"
          onClick={() => setIsSplitExpanded((prev) => !prev)}
          className="tactile-btn flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] sm:px-6"
        >
          <span className="tabular-nums">
            各身分每人 AA 分帳明細表（共 {budget.perIdentitySplit.length} 種票種身分）
          </span>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent-text)]">
            <span>{isSplitExpanded ? '收合明細' : '展開明細'}</span>
            {isSplitExpanded ? (
              <ChevronUp size={17} strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <ChevronDown size={17} strokeWidth={1.5} aria-hidden="true" />
            )}
          </span>
        </button>

        {isSplitExpanded && (
          <div
            id="aa-split-drawer"
            className="border-t border-[var(--border-subtle)]"
          >
            <div className="overflow-x-auto">
              <table className="tabular-nums w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-xs text-[var(--text-secondary)]">
                    <th className="px-4 py-2.5 font-semibold sm:px-6">同行身分與人數</th>
                    <th className="px-3 py-2.5 font-semibold">交通／人</th>
                    <th className="px-3 py-2.5 font-semibold">住宿／人</th>
                    <th className="px-3 py-2.5 font-semibold">門票餐飲／人</th>
                    <th className="px-4 py-2.5 text-right font-semibold sm:px-6">
                      每人應分攤
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {budget.perIdentitySplit.map((share) => (
                    <tr key={share.identity}>
                      <td className="px-4 py-3 align-top sm:px-6">
                        <div className="font-medium text-[var(--text-primary)]">
                          {IDENTITY_LABELS[share.identity]} × {share.count} 人
                        </div>
                        {share.appliedDiscounts.length > 0 && (
                          <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                            套用優惠：{share.appliedDiscounts.join('、')}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top text-[var(--text-secondary)]">
                        NT$ {share.transportPerPersonTwd.toLocaleString('zh-TW')}
                      </td>
                      <td className="px-3 py-3 align-top text-[var(--text-secondary)]">
                        NT$ {share.lodgingPerPersonTwd.toLocaleString('zh-TW')}
                      </td>
                      <td className="px-3 py-3 align-top text-[var(--text-secondary)]">
                        NT$ {share.activityPerPersonTwd.toLocaleString('zh-TW')}
                      </td>
                      <td className="px-4 py-3 text-right align-top font-semibold text-[var(--text-primary)] sm:px-6">
                        NT$ {share.totalPerPersonTwd.toLocaleString('zh-TW')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 分帳尾差核對列（確保 Σ(count × totalPerPersonTwd) + roundingRemainderTwd === discountedTotalTwd） */}
            <div className="tabular-nums flex flex-col justify-between gap-1 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)] sm:flex-row sm:items-center sm:px-6">
              <span>
                各身分小計 NT$ {splitSum.toLocaleString('zh-TW')}
                {budget.roundingRemainderTwd !== 0 && (
                  <strong className="ml-1.5 font-semibold text-[var(--accent-text)]">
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
