import { useEffect, useState } from 'react';
import { CloudRain, CloudSun, Waves } from 'lucide-react';
import type { DayPlan } from '../../schema/trip';
import { DESTINATION_OPTIONS } from '../constants/labels';
import {
  countyFor,
  daysUntil,
  fetchSeaForecast,
  fetchWeekForecast,
  FORECAST_DAYS,
  type SeaForecast,
  type WeekForecast,
} from '../lib/weekForecast';
import { SEA_LEVELS } from './LiveWeatherCard';

const UMBRELLA_RAIN_PCT = 40;

/** 每天標題下的天氣預報，離島再加一行海象 */
export function DayForecast({ day }: { day: DayPlan }) {
  const [loaded, setLoaded] = useState<{ county: string; forecast: WeekForecast | null }>();
  const [sea, setSea] = useState<{ region: string; forecast: SeaForecast | null }>();
  const first = day.stops[0]?.spot;
  const ahead = daysUntil(day.date);
  const isForecastable = ahead >= 0 && ahead < FORECAST_DAYS;
  const region = first && first.region !== 'other_tw' ? first.region : undefined;
  const county = first && region ? countyFor(region, first.lat) : undefined;
  // 當天的海象看「現在的天氣」，不要同一頁出現兩個燈號
  const seaRegion =
    ahead > 0 &&
    isForecastable &&
    DESTINATION_OPTIONS.some((option) => option.value === region && option.isOffshore)
      ? region
      : undefined;

  useEffect(() => {
    if (!isForecastable || !county) return;
    const controller = new AbortController();
    void fetchWeekForecast(county, controller.signal).then((forecast) => {
      if (!controller.signal.aborted) setLoaded({ county, forecast });
    });
    return () => controller.abort();
  }, [county, isForecastable]);

  useEffect(() => {
    if (!seaRegion) return;
    const controller = new AbortController();
    void fetchSeaForecast(seaRegion, controller.signal).then((forecast) => {
      if (!controller.signal.aborted) setSea({ region: seaRegion, forecast });
    });
    return () => controller.abort();
  }, [seaRegion]);

  if (!county || ahead < 0) return null;
  if (!isForecastable) {
    return (
      <p className="no-print mt-1 text-sm text-[var(--text-secondary)]">
        天氣預報只有一週，出發前幾天再回來看。
      </p>
    );
  }
  const weather = loaded?.county === county ? loaded.forecast?.[day.date] : undefined;
  const seaWeek = seaRegion && sea?.region === seaRegion ? sea.forecast : undefined;
  const seaDay = seaWeek?.[day.date];

  const isRainy =
    weather !== undefined &&
    (weather.summary.includes('雨') || (weather.rainPct ?? 0) >= UMBRELLA_RAIN_PCT);
  const Icon = isRainy ? CloudRain : CloudSun;
  const canSwitch = day.stops.some((s) => s.backupSpot && !s.isUsingBackup);
  return (
    <>
      {weather && (
        <p
          aria-label="天氣預報"
          role="note"
          className="no-print tabular-nums mt-2 flex items-start gap-1.5 text-sm text-[var(--text-primary)]"
        >
          <Icon size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {county.replace('臺', '台')}預報{weather.summary}，{weather.minTempC}～
            {weather.maxTempC}°C
            {weather.rainPct !== undefined && `，降雨機率 ${weather.rainPct}%`}
            {isRainy && `，記得帶傘${canSwitch ? '，戶外景點可以改走雨備' : ''}`}
            <span className="text-[var(--text-secondary)]">（中央氣象署）</span>
          </span>
        </p>
      )}
      {seaDay && (
        <p
          aria-label="海象預報"
          role="note"
          className={`no-print tabular-nums mt-2 flex items-start gap-1.5 rounded-[var(--radius-control)] px-3 py-2 text-sm ${SEA_LEVELS[seaDay.level].className}`}
        >
          <Waves size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            海象預報{SEA_LEVELS[seaDay.level].label}。
            {seaDay.warning ??
              `浪高最多 ${seaDay.waveHeightM} 公尺、風力最多 ${seaDay.windBeaufort} 級。`}
          </span>
        </p>
      )}
      {seaWeek && !seaDay && (
        <p className="no-print mt-1 text-sm text-[var(--text-secondary)]">
          海象預報大約只到四天後，出發前再回來看。
        </p>
      )}
    </>
  );
}
