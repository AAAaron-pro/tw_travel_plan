import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Info,
  Loader2,
  Search,
} from 'lucide-react';
import { FIELD_FRIENDLY_LABELS } from '../constants/labels';
import type { GatewayClient, ParsedPartialTripInput } from '../types/mutations';

interface NaturalLanguageBarProps {
  gatewayClient: GatewayClient;
  initialDegraded?: boolean;
  missingFields: string[];
  summaryLabel?: string;
  onApplyParsed: (
    parsed: ParsedPartialTripInput,
    missingFields: string[]
  ) => void;
  onModeChange?: (mode: 'ai_assisted' | 'rule_only') => void;
  onQuickGenerate?: () => void;
}

export function NaturalLanguageBar({
  gatewayClient,
  initialDegraded = false,
  missingFields,
  summaryLabel,
  onApplyParsed,
  onModeChange,
  onQuickGenerate,
}: NaturalLanguageBarProps) {
  const [promptText, setPromptText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [statusKind, setStatusKind] = useState<'idle' | 'applied' | 'degraded'>(
    initialDegraded ? 'degraded' : 'idle'
  );
  const [statusMessage, setStatusMessage] = useState<string>(
    initialDegraded
      ? '目前主機排隊的人比較多，直接點下面表單也很快，排程與優惠精算完全不受影響。'
      : ''
  );

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isLoading) return;

    setIsLoading(true);
    const result = await gatewayClient.parseInput(promptText);
    setIsLoading(false);

    if (!result.ok) {
      setStatusKind('degraded');
      setStatusMessage(result.gentleMessage);
      onModeChange?.('rule_only');
      return;
    }

    onApplyParsed(result.parsed, result.missingFields);
    onModeChange?.('ai_assisted');
    setStatusKind('applied');

    if (result.missingFields.length > 0) {
      const missingNames = result.missingFields
        .map((key) => FIELD_FRIENDLY_LABELS[key] ?? key)
        .join('、');
      setStatusMessage(
        `已經幫你帶入聽懂的條件囉！還差「${missingNames}」幫我們在下方標亮處點選補齊即可。`
      );
    } else {
      setStatusMessage('條件都幫你整理好了！可直接產出專屬行程與分帳。');
    }
  };

  return (
    <section aria-label="語意快速填表區塊" className="w-full">
      <form onSubmit={handleSubmit}>
        <label htmlFor="nl-trip-prompt" className="sr-only">
          一句話讓主機幫我填（選填，不打字也能直接點選下方表單）
        </label>

        {/* Uber 首頁單行橢圓膠囊搜尋列（約 56px 高，手機與桌機皆維持左右單行並排） */}
        <div
          data-testid="nl-oval-bar"
          className="flex min-h-[56px] items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[#FFFFFF] p-1.5 pl-4 shadow-[0_10px_28px_rgba(59,66,59,0.08)] transition-all duration-150 focus-within:border-[var(--accent-primary)] focus-within:ring-2 focus-within:ring-[var(--accent-primary)]/15"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Search
              size={18}
              strokeWidth={1.5}
              className="shrink-0 text-[var(--accent-primary)]"
              aria-hidden="true"
            />
            <input
              id="nl-trip-prompt"
              type="text"
              maxLength={500}
              aria-label="一句話讓主機幫我填"
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="想去哪裡玩？輸入天數、地點..."
              className="h-[44px] min-w-0 flex-1 border-0 bg-transparent text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading}
            aria-busy={isLoading}
            className="tactile-btn inline-flex h-[44px] shrink-0 items-center justify-center gap-1 rounded-full bg-[var(--accent-primary)] px-4 text-sm font-semibold text-white shadow-2xs hover:bg-[var(--accent-primary-hover)] sm:px-5"
          >
            {isLoading ? (
              <>
                <Loader2 size={15} strokeWidth={1.75} className="animate-spin" aria-hidden="true" />
                <span>整理中</span>
              </>
            ) : (
              <>
                <span>規劃</span>
                <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </form>

      {(statusKind !== 'idle' || missingFields.length > 0) && (
        <div
          role="status"
          aria-live="polite"
          className={`mt-3 rounded-xl border px-4 py-3 text-sm ${
            statusKind === 'degraded'
              ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--status-info-text)]'
              : missingFields.length > 0
                ? 'border-[var(--accent-rose)] bg-[var(--accent-rose-soft)] text-[var(--accent-rose-text)]'
                : 'border-[#cfe0d3] bg-[var(--status-green-bg)] text-[var(--status-green-text)]'
          }`}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              {statusKind === 'applied' && missingFields.length === 0 ? (
                <CheckCircle2 size={17} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
              ) : (
                <Info size={17} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <p className="leading-relaxed">
                  {statusMessage ||
                    `請補上「${missingFields
                      .map((f) => FIELD_FRIENDLY_LABELS[f] ?? f)
                      .join('、')}」就能算出結果。`}
                </p>

                {statusKind === 'applied' && missingFields.length === 0 && summaryLabel && (
                  <p className="tabular-nums mt-1 text-xs font-medium opacity-90">
                    已帶入摘要：{summaryLabel}
                  </p>
                )}
              </div>
            </div>

            {onQuickGenerate && missingFields.length === 0 && (
              <button
                type="button"
                onClick={onQuickGenerate}
                className="tactile-btn inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
              >
                <Check size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>開始排行程、算優惠</span>
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
