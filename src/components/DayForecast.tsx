import { useEffect, useState } from 'react';
import { CloudRain, CloudSun } from 'lucide-react';
import type { DayPlan } from '../../schema/trip';
import {
  countyFor,
  daysUntil,
  fetchWeekForecast,
  FORECAST_DAYS,
  type WeekForecast,
} from '../lib/weekForecast';

/** 每天標題下的一行天氣預報 */
export function DayForecast({ day }: { day: DayPlan }) {
  const [loaded, setLoaded] = useState<{ county: string; forecast: WeekForecast | null }>();
  const first = day.stops[0]?.spot;
  const ahead = daysUntil(day.date);
  const isForecastable = ahead >= 0 && ahead < FORECAST_DAYS;
  const county =
    first && first.region !== 'other_tw' ? countyFor(first.region, first.lat) : undefined;

  useEffect(() => {
    if (!isForecastable || !county) return;
    const controller = new AbortController();
    void fetchWeekForecast(county, controller.signal).then((forecast) => {
      if (!controller.signal.aborted) setLoaded({ county, forecast });
    });
    return () => controller.abort();
  }, [county, isForecastable]);

  if (!county || ahead < 0) return null;
  if (!isForecastable) {
    return (
      <p className="no-print mt-1 text-sm text-[var(--text-secondary)]">
        天氣預報只有一週，出發前幾天再回來看。
      </p>
    );
  }
  const weather = loaded?.county === county ? loaded.forecast?.[day.date] : undefined;
  if (!weather) return null;

  const isRainy = weather.summary.includes('雨');
  const Icon = isRainy ? CloudRain : CloudSun;
  const canSwitch = day.stops.some((s) => s.backupSpot && !s.isUsingBackup);
  return (
    <p
      aria-label="天氣預報"
      role="note"
      className="no-print tabular-nums mt-2 flex items-start gap-1.5 text-sm text-[var(--text-primary)]"
    >
      <Icon size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>
        {county.replace('臺', '台')}預報{weather.summary}，{weather.minTempC}～{weather.maxTempC}°C
        {isRainy && `，記得帶傘${canSwitch ? '，戶外景點可以改走雨備' : ''}`}
        <span className="text-[var(--text-secondary)]">（中央氣象署）</span>
      </span>
    </p>
  );
}
