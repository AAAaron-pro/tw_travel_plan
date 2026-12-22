import { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import type {
  ClarificationOption,
  ClarificationQuestion,
} from '../../schema/trip';

interface ClarificationCardsProps {
  questions: ClarificationQuestion[];
  round: number;
  isBusy?: boolean;
  onSubmitAnswer: (
    question: ClarificationQuestion,
    selectedOptions: ClarificationOption[]
  ) => void;
  onDismiss: () => void;
}

export function ClarificationCards({
  questions,
  round,
  isBusy = false,
  onSubmitAnswer,
  onDismiss,
}: ClarificationCardsProps) {
  const [selectedByQuestion, setSelectedByQuestion] = useState<
    Record<string, string[]>
  >({});

  if (questions.length === 0) return null;

  const toggleMultiOption = (questionId: string, optionId: string) => {
    setSelectedByQuestion((prev) => {
      const current = prev[questionId] ?? [];
      const exists = current.includes(optionId);
      const next = exists
        ? current.filter((id) => id !== optionId)
        : [...current, optionId];
      return { ...prev, [questionId]: next };
    });
  };

  return (
    <section
      aria-label="反問偏好補充選項卡"
      data-testid="clarification-cards"
          >
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4">
          <div>
            <h2 className="text-[22px] font-bold text-[var(--text-primary)]">
              想再調整一下嗎
            </h2>
            <p className="tabular-nums mt-0.5 text-xs text-[var(--text-secondary)]">
              第 {round} / 3 輪 · 點選後立即重新排程與試算
            </p>
          </div>

        <button
          type="button"
          disabled={isBusy}
          onClick={onDismiss}
          className="tactile-btn inline-flex min-h-[44px] items-center text-sm font-semibold text-[var(--accent-primary-deep)] underline decoration-[var(--border-strong)] underline-offset-4"
        >
          先略過，維持目前排程
        </button>
      </div>

      <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
        {questions.map((question) => {
          const pickedIds = selectedByQuestion[question.questionId] ?? [];
          const pickedOptions = question.options.filter((opt) =>
            pickedIds.includes(opt.optionId)
          );

          return (
            <div
              key={question.questionId}
              data-testid={`clarification-question-${question.questionId}`}
              className="py-4 first:pt-4 last:pb-0"
            >
              <p className="text-sm font-semibold text-[var(--text-primary)] sm:text-[15px]">
                {question.prompt}
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                {question.options.map((opt) => {
                  const isSelected = pickedIds.includes(opt.optionId);

                  if (!question.multiSelect) {
                    return (
                      <button
                        key={opt.optionId}
                        type="button"
                        disabled={isBusy}
                        onClick={() => onSubmitAnswer(question, [opt])}
                        className="tactile-btn tabular-nums inline-flex min-h-[44px] flex-col items-start justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-primary-hover)]"
                      >
                        <span>{opt.label}</span>
                        {opt.description && (
                          <span className="mt-0.5 text-xs font-normal text-[var(--text-secondary)]">
                            {opt.description}
                          </span>
                        )}
                      </button>
                    );
                  }

                  return (
                    <button
                      key={opt.optionId}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={isSelected}
                      onClick={() => toggleMultiOption(question.questionId, opt.optionId)}
                      className={`tactile-btn tabular-nums inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-4 py-2.5 text-left text-sm transition-colors duration-150 ${
                        isSelected
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-primary-hover)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-white'
                      }`}
                    >
                      {isSelected && (
                        <Check
                          size={15}
                          strokeWidth={2}
                          className="shrink-0 text-[var(--accent-primary-hover)]"
                          aria-hidden="true"
                        />
                      )}
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {question.multiSelect && (
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    disabled={isBusy || pickedOptions.length === 0}
                    onClick={() => onSubmitAnswer(question, pickedOptions)}
                    className="tactile-btn tabular-nums inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
                  >
                    <span>套用選擇並重排行程</span>
                    <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
