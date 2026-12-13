import { useState, type FormEvent } from 'react';
import { CheckCircle2, Info, Loader2, MessageSquareText, Sparkles } from 'lucide-react';
import { FIELD_FRIENDLY_LABELS } from '../constants/labels';
import type { GatewayClient, ParsedPartialTripInput } from '../types/mutations';

interface NaturalLanguageBarProps {
  gatewayClient: GatewayClient;
  initialDegraded?: boolean;
  missingFields: string[];
  onApplyParsed: (
    parsed: ParsedPartialTripInput,
    missingFields: string[]
  ) => void;
  onModeChange?: (mode: 'ai_assisted' | 'rule_only') => void;
}

const EXAMPLE_PROMPTS: ReadonlyArray<string> = [
  '12月11日從台北帶1位長輩、1位大專生跟1個小孩共5人去澎湖玩3天，預算每人9500',
  '下週末從台中4個人（2個大學生）搭高鐵去台南吃小吃玩2天1夜',
];

export function NaturalLanguageBar({
  gatewayClient,
  initialDegraded = false,
  missingFields,
  onApplyParsed,
  onModeChange,
}: NaturalLanguageBarProps) {
  const [promptText, setPromptText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [statusKind, setStatusKind] = useState<'idle' | 'applied' | 'degraded'>(
    initialDegraded ? 'degraded' : 'idle'
  );
  const [statusMessage, setStatusMessage] = useState<string>(
    initialDegraded
      ? '目前主機休息中或排隊較滿，直接點下面表單也很快，排程與優惠精算完全不受影響。'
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
      setStatusMessage('條件都幫你填好囉！確認沒問題就能直接送出排行程。');
    }
  };

  return (
    <section
      aria-label="語意快速填表區塊"
      className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      <form onSubmit={handleSubmit} className="px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="nl-trip-prompt"
            className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]"
          >
            <Sparkles
              size={18}
              strokeWidth={1.5}
              className="shrink-0 text-[var(--accent-primary)]"
              aria-hidden="true"
            />
            <span>一句話讓主機幫我填（選填，不打字也能直接點下方表單）</span>
          </label>
          <span className="text-xs text-[var(--text-secondary)]">
            只解析條件，票價與折扣皆由規則引擎精算
          </span>
        </div>

        <div className="mt-3 flex flex-col gap-2.5 sm:flex-row">
          <input
            id="nl-trip-prompt"
            type="text"
            maxLength={500}
            value={promptText}
            onChange={(e) => setPromptText(e.target.value)}
            placeholder="例如：下週五從台北帶爸媽跟小孩去澎湖玩 3 天，每人預算 9,000 元..."
            className="tactile-field flex-1 px-3.5 py-2.5 text-sm"
          />
          <button
            type="submit"
            disabled={isLoading}
            aria-busy={isLoading}
            className="tactile-btn inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--radius-control)] border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-medium text-white hover:bg-[var(--accent-primary-hover)]"
          >
            {isLoading ? (
              <Loader2 size={17} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
            ) : (
              <MessageSquareText size={17} strokeWidth={1.5} aria-hidden="true" />
            )}
            <span>{isLoading ? '主機解析中…' : '幫我帶入條件'}</span>
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--text-secondary)]">試試範例：</span>
          {EXAMPLE_PROMPTS.map((sample, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setPromptText(sample)}
              className="tactile-btn inline-flex items-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-left text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              範例 {idx + 1}：{sample.slice(0, 20)}…
            </button>
          ))}
        </div>
      </form>

      {(statusKind !== 'idle' || missingFields.length > 0) && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-start gap-2.5 border-t border-[var(--border-subtle)] px-4 py-3 text-sm sm:px-6 ${
            statusKind === 'degraded'
              ? 'bg-[var(--status-info-bg)] text-[var(--status-info-text)]'
              : 'bg-[var(--status-amber-bg)] text-[var(--status-amber-text)]'
          }`}
        >
          {statusKind === 'applied' ? (
            <CheckCircle2 size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
          ) : (
            <Info size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {statusMessage ||
              `請補上標亮的「${missingFields
                .map((f) => FIELD_FRIENDLY_LABELS[f] ?? f)
                .join('、')}」就能算出結果。`}
          </span>
        </div>
      )}
    </section>
  );
}
