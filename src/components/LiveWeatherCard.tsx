import { useEffect, useState } from 'react';
import { CloudRain, CloudSun, Thermometer, Waves } from 'lucide-react';
import type { RegionCode, SeaRiskLevel } from '../../schema/trip';
import type { WeatherProxyPayload } from '../../services/proxy-worker/types';
import { DESTINATION_OPTIONS } from '../constants/labels';
import { fetchLiveWeather, isTripUnderway } from '../lib/liveWeather';

interface LiveWeatherCardProps {
  region: RegionCode;
  startDate: string;
  days: number;
}

const HIGH_RAIN_PCT = 60;

export const SEA_LEVELS: Record<SeaRiskLevel, { label: string; className: string }> = {
  green: {
    label: '綠燈，風浪較小',
    className: 'bg-[var(--status-green-bg)] text-[var(--status-green-text)]',
  },
  amber: {
    label: '黃燈，風浪偏大',
    className: 'bg-[var(--status-amber-bg)] text-[var(--status-amber-text)]',
  },
  orange: {
    label: '橘燈，部分船班可能停開',
    className: 'bg-[var(--status-orange-bg)] text-[var(--status-orange-text)]',
  },
  red: {
    label: '紅燈，船班可能停開',
    className: 'bg-[var(--status-red-bg)] text-[var(--status-red-text)]',
  },
};

function formatUpdatedAt(iso: string): string {
  return new Date(iso).toLocaleString('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

export function LiveWeatherCard({ region, startDate, days }: LiveWeatherCardProps) {
  const [weather, setWeather] = useState<WeatherProxyPayload | null>(null);
  const underway = isTripUnderway(startDate, days);

  useEffect(() => {
    setWeather(null);
    if (!underway) return;
    const controller = new AbortController();
    void fetchLiveWeather(region, controller.signal).then((next) => {
      if (!controller.signal.aborted) setWeather(next);
    });
    return () => controller.abort();
  }, [region, underway]);

  if (!underway || weather?.region !== region) return null;

  const { minTempC, maxTempC, rainProbabilityPct, seaRisk } = weather;
  const temps = [minTempC, maxTempC].filter((t) => t !== undefined);
  const isOffshore = DESTINATION_OPTIONS.some((r) => r.value === region && r.isOffshore);
  // Worker 沒拿到浪高與風力時也會回 green，不能當成海象平穩
  const hasSeaReading =
    seaRisk.level !== 'green' ||
    seaRisk.waveHeightM !== undefined ||
    seaRisk.windBeaufort !== undefined;
  const sea = SEA_LEVELS[seaRisk.level];

  return (
    <section
      aria-label="現在的天氣"
      className="no-print tabular-nums border-y border-[var(--border-strong)] py-5 text-sm text-[var(--text-primary)]"
    >
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <CloudSun size={18} strokeWidth={1.5} aria-hidden="true" />
        現在的天氣
      </h2>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <span>{weather.townshipSummary}</span>
        {temps.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <Thermometer size={16} strokeWidth={1.5} aria-hidden="true" />
            {temps.join('～')}°C
          </span>
        )}
        {rainProbabilityPct !== undefined && (
          <span className="inline-flex items-center gap-1.5">
            <CloudRain size={16} strokeWidth={1.5} aria-hidden="true" />
            降雨機率 {rainProbabilityPct}%
          </span>
        )}
      </div>

      {rainProbabilityPct !== undefined && rainProbabilityPct >= HIGH_RAIN_PCT && (
        <p className="mt-3">現在下雨機會高，戶外景點可以改走雨備。</p>
      )}

      {isOffshore && (
        <p
          className={`mt-3 flex items-start gap-2 ${
            hasSeaReading ? `rounded-[var(--radius-control)] px-3 py-2 ${sea.className}` : ''
          }`}
        >
          <Waves size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {hasSeaReading
              ? `海象${sea.label}${seaRisk.warning ? `。${seaRisk.warning}` : ''}`
              : '目前沒有浪高與風力資料，搭船前請先看船公司公告。'}
          </span>
        </p>
      )}

      <p className="mt-3 text-xs text-[var(--text-secondary)]">
        中央氣象署近 12 小時的縣市預報，不是整趟行程的預報。{formatUpdatedAt(weather.updatedAt)} 更新
      </p>
    </section>
  );
}
