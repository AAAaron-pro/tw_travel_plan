import { Minus, Plus, SlidersHorizontal, Waves } from 'lucide-react';
import type {
  IdentityKey,
  LodgingTier,
  OriginRegion,
  RegionCode,
  SeaRiskLevel,
  TransportPreference,
  TripInput,
} from '../../schema/trip';

interface TripPlannerFormProps {
  input: TripInput;
  seaLevel: SeaRiskLevel;
  onChangeInput: (next: TripInput) => void;
  onChangeSeaLevel: (level: SeaRiskLevel) => void;
}

const ORIGIN_OPTIONS: Array<{ value: OriginRegion; label: string }> = [
  { value: 'taipei_keelung', label: '北北基（台北／基隆）' },
  { value: 'taoyuan_hsinchu_miaoli', label: '桃竹苗' },
  { value: 'taichung_changhua_nantou', label: '中彰投' },
  { value: 'chiayi_yunlin', label: '雲嘉' },
  { value: 'tainan', label: '台南' },
  { value: 'kaohsiung', label: '高雄' },
  { value: 'pingtung', label: '屏東' },
  { value: 'yilan_hualien_taitung', label: '宜花東' },
];

const DESTINATION_OPTIONS: Array<{ value: RegionCode; label: string }> = [
  { value: 'penghu', label: '澎湖' },
  { value: 'xiaoliuqiu', label: '小琉球' },
  { value: 'tainan', label: '台南' },
  { value: 'hualien_taitung', label: '花東' },
  { value: 'taipei', label: '台北' },
  { value: 'green_island', label: '綠島' },
  { value: 'orchid_island', label: '蘭嶼' },
  { value: 'kinmen', label: '金門' },
  { value: 'matsu', label: '馬祖' },
];

const IDENTITY_ITEMS: Array<{ key: IdentityKey; label: string; note: string }> = [
  { key: 'adult', label: '一般成人', note: '適用高鐵早鳥／套票' },
  { key: 'collegeStudent', label: '大專生', note: '高鐵 75 折與早鳥擇優' },
  { key: 'senior65Plus', label: '65 歲以上長輩', note: '法定半價、自動放慢步調' },
  { key: 'child3To12', label: '3–12 歲孩童', note: '雙鐵與船 5 折、國內機 75 折' },
  { key: 'infantUnder3', label: '未滿 3 歲幼兒', note: '雙鐵免費、機船 1 成保險票' },
  { key: 'disabledWithCompanion', label: '愛心與陪伴者', note: '本人＋1 位陪伴半價' },
];

const TRANSPORT_OPTIONS: Array<{ value: TransportPreference; label: string }> = [
  { value: 'hsr', label: '高鐵' },
  { value: 'tra', label: '台鐵' },
  { value: 'domestic_air', label: '國內線飛機' },
  { value: 'ferry', label: '客輪交通船' },
  { value: 'taiwan_tourist_shuttle', label: '台灣好行' },
  { value: 'rental_car', label: '租汽車' },
  { value: 'scooter', label: '租機車' },
  { value: 'youbike', label: 'YouBike' },
];

const LODGING_OPTIONS: Array<{ value: LodgingTier; label: string }> = [
  { value: 'budget', label: '平價旅宿' },
  { value: 'standard', label: '標準雙人房' },
  { value: 'premium', label: '質感飯店' },
  { value: 'none', label: '免住宿（一日／自住）' },
];

export function TripPlannerForm({
  input,
  seaLevel,
  onChangeInput,
  onChangeSeaLevel,
}: TripPlannerFormProps) {
  const totalPeople =
    input.group.adult +
    input.group.collegeStudent +
    input.group.senior65Plus +
    input.group.child3To12 +
    input.group.infantUnder3 +
    input.group.disabledWithCompanion;

  const updateGroupCount = (key: IdentityKey, delta: number) => {
    const nextVal = Math.max(0, input.group[key] + delta);
    if (delta < 0 && totalPeople <= 1 && input.group[key] === 1) {
      return; // 至少 1 位旅客
    }
    onChangeInput({
      ...input,
      group: {
        ...input.group,
        [key]: nextVal,
      },
    });
  };

  const toggleTransport = (mode: TransportPreference) => {
    const exists = input.preferredTransport.includes(mode);
    if (exists && input.preferredTransport.length === 1) {
      return;
    }
    const next = exists
      ? input.preferredTransport.filter((m) => m !== mode)
      : [...input.preferredTransport, mode];
    onChangeInput({ ...input, preferredTransport: next });
  };

  return (
    <section
      aria-label="行程與身分條件設定"
      className="no-print rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal
            size={18}
            strokeWidth={1.5}
            className="text-[var(--accent-primary)]"
            aria-hidden="true"
          />
          <h2 className="text-base font-semibold">出發條件與同團身分配置</h2>
        </div>
        <span className="tabular-nums text-xs text-[var(--text-secondary)]">
          共 {totalPeople} 位旅客
        </span>
      </div>

      {/* 基本路線與日期住宿設定 */}
      <div className="grid grid-cols-1 gap-4 border-b border-[var(--border-subtle)] p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-xs font-medium text-[var(--text-secondary)]">出發地</span>
          <select
            value={input.origin}
            onChange={(e) =>
              onChangeInput({ ...input, origin: e.target.value as OriginRegion })
            }
            className="min-h-[44px] rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
          >
            {ORIGIN_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-xs font-medium text-[var(--text-secondary)]">目的地</span>
          <select
            value={input.destination}
            onChange={(e) =>
              onChangeInput({ ...input, destination: e.target.value as RegionCode })
            }
            className="min-h-[44px] rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
          >
            {DESTINATION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-xs font-medium text-[var(--text-secondary)]">出發日期</span>
          <input
            type="date"
            value={input.startDate}
            onChange={(e) => onChangeInput({ ...input, startDate: e.target.value })}
            className="tabular-nums min-h-[44px] rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-xs font-medium text-[var(--text-secondary)]">天數</span>
            <select
              value={input.days}
              onChange={(e) => onChangeInput({ ...input, days: Number(e.target.value) })}
              className="tabular-nums min-h-[44px] rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
            >
              {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                <option key={d} value={d}>
                  {d} 天
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-xs font-medium text-[var(--text-secondary)]">房數</span>
            <select
              value={input.roomCount ?? 1}
              onChange={(e) =>
                onChangeInput({ ...input, roomCount: Number(e.target.value) })
              }
              className="tabular-nums min-h-[44px] rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
            >
              {[1, 2, 3, 4, 5].map((r) => (
                <option key={r} value={r}>
                  {r} 間
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-xs font-medium text-[var(--text-secondary)]">住宿等級</span>
          <select
            value={input.lodgingTier}
            onChange={(e) =>
              onChangeInput({ ...input, lodgingTier: e.target.value as LodgingTier })
            }
            className="min-h-[44px] rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
          >
            {LODGING_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            每人預算上限（NT$）
          </span>
          <input
            type="number"
            min={1000}
            step={500}
            value={input.budgetPerPersonTwd}
            onChange={(e) =>
              onChangeInput({
                ...input,
                budgetPerPersonTwd: Math.max(0, Number(e.target.value)),
              })
            }
            className="tabular-nums min-h-[44px] rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm"
          />
        </label>

        <div className="flex flex-col gap-1.5 text-sm sm:col-span-2">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            海象警示模擬（離島船班測試）
          </span>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { value: 'green', label: '平穩綠燈' },
                { value: 'amber', label: '顛簸黃燈（1.8m）' },
                { value: 'red', label: '停航紅燈（2.7m）' },
              ] as const
            ).map((item) => {
              const active = seaLevel === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => onChangeSeaLevel(item.value)}
                  aria-pressed={active}
                  className={`tactile-btn inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border px-3 py-2 text-xs font-medium ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  <Waves size={14} strokeWidth={1.5} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 混搭身分 44px 增減列 */}
      <div className="divide-y divide-[var(--border-subtle)] border-b border-[var(--border-subtle)]">
        <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          {IDENTITY_ITEMS.map((item) => {
            const count = input.group[item.key];
            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 px-4 py-3"
              >
                <div>
                  <div className="text-sm font-medium">{item.label}</div>
                  <div className="text-xs text-[var(--text-secondary)]">{item.note}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={`減少${item.label}`}
                    onClick={() => updateGroupCount(item.key, -1)}
                    className="tactile-btn inline-flex items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-canvas)]"
                  >
                    <Minus size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                  <span className="tabular-nums w-6 text-center text-sm font-semibold">
                    {count}
                  </span>
                  <button
                    type="button"
                    aria-label={`增加${item.label}`}
                    onClick={() => updateGroupCount(item.key, 1)}
                    className="tactile-btn inline-flex items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-canvas)]"
                  >
                    <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={input.group.offshoreResident}
              onChange={(e) =>
                onChangeInput({
                  ...input,
                  group: { ...input.group, offshoreResident: e.target.checked },
                })
              }
              className="h-4 w-4 accent-[var(--accent-primary)]"
            />
            <span>同團具澎金馬離島設籍住民身分（享離島優惠票）</span>
          </label>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={Boolean(input.avoidRainOutdoor)}
              onChange={(e) =>
                onChangeInput({ ...input, avoidRainOutdoor: e.target.checked })
              }
              className="h-4 w-4 accent-[var(--accent-primary)]"
            />
            <span>海象轉黃紅燈時自動切換室內雨備</span>
          </label>
        </div>
      </div>

      {/* 交通工具偏好切換 */}
      <div className="flex flex-wrap items-center gap-2 p-4">
        <span className="mr-2 text-xs font-medium text-[var(--text-secondary)]">
          偏好交通：
        </span>
        {TRANSPORT_OPTIONS.map((t) => {
          const selected = input.preferredTransport.includes(t.value);
          return (
            <button
              key={t.value}
              type="button"
              onClick={() => toggleTransport(t.value)}
              aria-pressed={selected}
              className={`tactile-btn rounded-[var(--radius-control)] border px-3 py-2 text-xs font-medium ${
                selected
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-canvas)]'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}
