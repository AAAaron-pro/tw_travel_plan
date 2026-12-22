import { AlertTriangle, Check, Scale } from 'lucide-react';
import type {
  BudgetTradeoffOption,
  BudgetTradeoffProposal,
} from '../../schema/trip';
import { IDENTITY_LABELS } from '../constants/labels';

interface BudgetTradeoffCardsProps {
  proposal: BudgetTradeoffProposal | null;
  totalTravelers: number;
  appliedOptionId?: string | null;
  feedbackMessage?: string | null;
  isBusy?: boolean;
  onApplyOption: (option: BudgetTradeoffOption) => void;
  onAdjustBudgetToFloor?: (budgetPerPersonTwd: number) => void;
}

export function BudgetTradeoffCards({
  proposal,
  totalTravelers,
  appliedOptionId = null,
  feedbackMessage = null,
  isBusy = false,
  onApplyOption,
  onAdjustBudgetToFloor,
}: BudgetTradeoffCardsProps) {
  if (!proposal || (!proposal.isOverBudget && proposal.options.length === 0 && !feedbackMessage)) {
    return null;
  }

  // 套用方案後已回到預算內時，只保留輕量的綠色完成回饋條，不再顯示超支警示
  if (!proposal.isOverBudget && proposal.options.length === 0 && feedbackMessage) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="tradeoff-feedback"
        className="tabular-nums flex items-center gap-2 rounded-2xl border border-[#CFE0D3] bg-[var(--status-green-bg)] px-5 py-3.5 text-xs font-medium text-[var(--status-green-text)] sm:text-sm"
      >
        <Check size={16} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
        <span>{feedbackMessage}</span>
      </div>
    );
  }

  const safeTravelers = Math.max(1, totalTravelers);
  const floorPerPersonTwd = Math.ceil(
    proposal.minimumFeasibleTotalTwd / safeTravelers
  );

  return (
    <section
      aria-label="預算調整方案建議"
      data-testid="budget-tradeoff-cards"
      className="rounded-2xl border border-[var(--border-subtle)] bg-white p-5 shadow-[0_1px_3px_rgba(59,66,59,0.04)] sm:p-7"
    >
      <div className="flex flex-col gap-3 rounded-xl bg-[var(--status-amber-bg)] px-4 py-3.5 text-[var(--status-amber-text)] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <Scale
            size={18}
            strokeWidth={1.5}
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <div>
            <h2 className="text-sm font-semibold sm:text-[15px]">
              目前行程超出設定預算，幫你準備了調整方案
            </h2>
            <p className="tabular-nums mt-0.5 text-xs">
              預估總計 NT$ {proposal.currentProjectedTotalTwd.toLocaleString('zh-TW')} · 預算上限 NT${' '}
              {proposal.budgetTotalTwd.toLocaleString('zh-TW')}
            </p>
          </div>
        </div>
      </div>

      {proposal.belowPhysicalFloor && (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2 text-xs text-[var(--text-primary)] sm:text-sm">
            <AlertTriangle
              size={16}
              strokeWidth={1.5}
              className="mt-0.5 shrink-0 text-[var(--status-amber-text)]"
              aria-hidden="true"
            />
            <span className="tabular-nums leading-relaxed">
              最低可行花費約 NT${' '}
              {proposal.minimumFeasibleTotalTwd.toLocaleString('zh-TW')}
              （全團），高於目前預算上限。可先套用下方節省方案，或調高每人預算。
            </span>
          </div>

          {onAdjustBudgetToFloor && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onAdjustBudgetToFloor(floorPerPersonTwd)}
              className="tactile-btn tabular-nums inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-[var(--accent-primary)] bg-white px-4 py-2 text-xs font-semibold text-[var(--accent-primary-hover)] hover:bg-[var(--accent-soft)]"
            >
              調高每人預算至 NT$ {floorPerPersonTwd.toLocaleString('zh-TW')}
            </button>
          )}
        </div>
      )}

      {proposal.options.length > 0 && (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {proposal.options.map((option) => {
            const isApplied = appliedOptionId === option.optionId;
            return (
              <article
                key={option.optionId}
                data-testid={`tradeoff-option-${option.optionId}`}
                className={`flex flex-col justify-between gap-4 rounded-xl border p-4 transition-colors duration-150 ${
                  isApplied
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="text-[15px] font-semibold leading-snug text-[var(--text-primary)]">
                      {option.title}
                    </h3>
                    {option.fitsBudget && (
                      <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--status-green-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--status-green-text)]">
                        符合預算
                      </span>
                    )}
                  </div>

                  <p className="tabular-nums text-xs leading-relaxed text-[var(--text-secondary)] sm:text-[13px]">
                    {option.summary}
                  </p>

                  <div className="tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-[var(--text-primary)]">
                    <span>
                      預估總計 NT$ {option.projectedTotalTwd.toLocaleString('zh-TW')}
                    </span>
                    <span className="text-[var(--status-green-text)]">
                      省 NT$ {option.savedTotalTwd.toLocaleString('zh-TW')}
                    </span>
                  </div>

                  {option.projectedPerIdentity.length > 0 && (
                    <div className="tabular-nums flex flex-wrap gap-x-3 gap-y-1 border-t border-[var(--border-subtle)] pt-2 text-xs text-[var(--text-secondary)]">
                      {option.projectedPerIdentity.map((share, idx) => (
                        <span key={`${share.identity}-${idx}`}>
                          {IDENTITY_LABELS[share.identity]} ×{share.count} NT${' '}
                          {share.totalPerPersonTwd.toLocaleString('zh-TW')}／人
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isBusy || isApplied}
                  aria-pressed={isApplied}
                  onClick={() => onApplyOption(option)}
                  className={`tactile-btn inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold ${
                    isApplied
                      ? 'border border-[var(--accent-primary)] bg-white text-[var(--accent-primary-hover)]'
                      : 'bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-primary-hover)]'
                  }`}
                >
                  {isApplied ? (
                    <>
                      <Check size={16} strokeWidth={2} aria-hidden="true" />
                      <span>已套用</span>
                    </>
                  ) : (
                    <span>套用這個方案</span>
                  )}
                </button>
              </article>
            );
          })}
        </div>
      )}

      {feedbackMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="tradeoff-feedback"
          className="tabular-nums mt-4 flex items-center gap-2 rounded-xl border border-[#CFE0D3] bg-[var(--status-green-bg)] px-4 py-3 text-xs font-medium text-[var(--status-green-text)] sm:text-sm"
        >
          <Check size={16} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
          <span>{feedbackMessage}</span>
        </div>
      )}
    </section>
  );
}
