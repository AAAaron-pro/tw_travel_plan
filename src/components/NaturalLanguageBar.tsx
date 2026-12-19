import { useState, type FormEvent } from 'react';
import { CheckCircle2, Info, Loader2, Search, Sparkles } from 'lucide-react';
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
    <section aria-label="語意快速填表區塊" className="pt-4 pb-2 sm:pt-6">
      {/* 編輯風大留白標題 */}
      <div className="max-w-2xl">
        <p className="text-xs font-medium tracking-wide text-[var(--text-secondary)]">
          台灣國內與離島旅遊規劃
        </p>
        <h2 className="mt-2 text-[28px] font-bold leading-[1.2] tracking-[-0.02em] text-[var(--text-primary)] sm:text-[38px]">
          把混搭票價與雨備，一次排乾淨
        </h2>
        <p className="mt-3 max-w-prose text-[15px] leading-relaxed text-[var(--text-secondary)]">
          說一句想去哪裡、幾個人、誰是長輩或學生，或直接點選下方三步驟設定。
        </p>
      </div>

      {/* 俐落 6px 矩形搜尋輸入列（零膠囊） */}
      <form onSubmit={handleSubmit} className="mt-6">
        <label htmlFor="nl-trip-prompt" className="sr-only">
          一句話讓主機幫我填（選填，不打字也能直接點下方表單）
        </label>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
          <div className="tactile-field flex flex-1 items-center gap-2.5 px-3.5">
            <Search
              size={18}
              strokeWidth={1.5}
              className="shrink-0 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
            <input
              id="nl-trip-prompt"
              type="text"
              maxLength={500}
              aria-label="一句話讓主機幫我填"
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="一句話讓主機幫我填：例如下週五從台北帶爸媽去澎湖 3 天…"
              className="min-h-[44px] w-full border-0 bg-transparent text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading}
            aria-busy={isLoading}
            className="tactile-btn inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--accent-primary)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-primary-hover)]"
          >
            {isLoading ? (
              <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" />
            )}
            <span>{isLoading ? '解析中…' : '幫我帶入條件'}</span>
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-xs text-[var(--text-secondary)]">試試範例：</span>
          {EXAMPLE_PROMPTS.map((sample, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setPromptText(sample)}
              className="tactile-btn inline-flex items-center px-1 text-xs font-medium text-[var(--text-secondary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--text-primary)]"
            >
              範例 {idx + 1}：{sample.slice(0, 18)}…
            </button>
          ))}
        </div>
      </form>

      {(statusKind !== 'idle' || missingFields.length > 0) && (
        <div
          role="status"
          aria-live="polite"
          className={`mt-4 flex items-start gap-2.5 border-l-2 px-4 py-2.5 text-sm ${
            statusKind === 'degraded'
              ? 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--status-info-text)]'
              : 'border-[var(--status-amber-text)] bg-[var(--status-amber-bg)] text-[var(--status-amber-text)]'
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
