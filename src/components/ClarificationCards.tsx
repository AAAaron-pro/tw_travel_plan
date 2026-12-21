import { useState } from 'react';
import { ArrowRight, Check, SlidersHorizontal } from 'lucide-react';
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
      className="rounded-2xl border border-[#E5E1D8] bg-white p-5 shadow-[0_1px_3px_rgba(59,66,59,0.04)] sm:p-7"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary-deep)]">
            <SlidersHorizontal size={17} strokeWidth={1.5} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[16px] font-semibold tracking-wide text-[var(--text-primary)] sm:text-[18px]">
              補充偏好，讓排程更貼近需求
            </h2>
            <p className="tabular-nums mt-0.5 text-xs text-[var(--text-secondary)]">
              第 {round} / 3 輪 · 點選後立即重新排程與試算
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isBusy}
          onClick={onDismiss}
          className="tactile-btn inline-flex min-h-[44px] items-center rounded-full border border-[var(--border-subtle)] bg-[#FAF9F6] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[#4F6F56] hover:bg-[#EEF4EF] hover:text-[#3E5944]"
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
                        className="tactile-btn tabular-nums inline-flex min-h-[44px] flex-col items-start justify-center rounded-xl border border-[#E6E0D5] bg-[#FAF9F6] px-4 py-2.5 text-left text-sm font-medium text-[var(--text-primary)] hover:border-[#4F6F56] hover:bg-[#EEF4EF] hover:text-[#3E5944]"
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
                          ? 'border-[#4F6F56] bg-[#EEF4EF] font-semibold text-[#3E5944]'
                          : 'border-[#E6E0D5] bg-[#FAF9F6] font-medium text-[var(--text-primary)] hover:border-[#9CB0A0] hover:bg-white'
                      }`}
                    >
                      {isSelected && (
                        <Check
                          size={15}
                          strokeWidth={2}
                          className="shrink-0 text-[#3E5944]"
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
                    className="tactile-btn tabular-nums inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#4F6F56] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#3E5944]"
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
