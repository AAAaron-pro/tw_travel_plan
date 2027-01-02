import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getLocalTodayDateString } from '../lib/engineAdapter';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const NAV = 'tactile-btn inline-flex min-w-[44px] items-center justify-center disabled:opacity-30';

interface DateCalendarProps {
  /** YYYY-MM-DD，還沒選是空字串 */
  value: string;
  /** 玩幾天，會把整趟的日期標出來 */
  days: number;
  today: string;
  onSelect: (date: string) => void;
}

/** 直接攤開的月曆，點一天就是出發日 */
export function DateCalendar({ value, days, today, onSelect }: DateCalendarProps) {
  const [month, setMonth] = useState(() => (value > today ? value : today).slice(0, 7));
  const [y, m] = month.split('-').map(Number);
  const moveMonth = (delta: number) => setMonth(getLocalTodayDateString(new Date(y, m - 1 + delta, 1)).slice(0, 7));
  const [sy, sm, sd] = value.split('-').map(Number);
  const lastDate = value && getLocalTodayDateString(new Date(sy, sm - 1, sd + days - 1));

  return (
    <div role="group" aria-label="出發日期" className="tabular-nums">
      <div className="flex items-center justify-between">
        <button type="button" aria-label="上個月" disabled={month <= today.slice(0, 7)} onClick={() => moveMonth(-1)} className={NAV}>
          <ChevronLeft size={20} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <span aria-live="polite" className="text-[17px] font-bold">{y} 年 {m} 月</span>
        <button type="button" aria-label="下個月" onClick={() => moveMonth(1)} className={NAV}>
          <ChevronRight size={20} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
      <div className="mt-1 grid grid-cols-7 text-center">
        {WEEKDAYS.map((w) => (
          <span key={w} aria-hidden="true" className="py-1 text-xs text-[var(--text-secondary)]">{w}</span>
        ))}
        {Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => {
          const weekday = new Date(y, m - 1, i + 1).getDay();
          const date = `${month}-${String(i + 1).padStart(2, '0')}`;
          const isStart = date === value;
          const isInTrip = value !== '' && date > value && date <= lastDate;
          return (
            <button
              key={date}
              type="button"
              aria-label={`${m} 月 ${i + 1} 日週${WEEKDAYS[weekday]}${date === today ? '，今天' : ''}`}
              aria-pressed={isStart}
              disabled={date < today}
              onClick={() => onSelect(date)}
              style={i === 0 ? { gridColumnStart: weekday + 1 } : undefined}
              className={`min-h-[44px] text-[16px] font-semibold disabled:font-normal disabled:text-[var(--text-secondary)] disabled:opacity-50 ${
                isStart
                  ? 'bg-[var(--accent-primary)] text-white'
                  : isInTrip
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary-deep)]'
                    : 'enabled:hover:bg-[var(--bg-muted)]'
              } ${date === today && !isStart ? 'underline underline-offset-4' : ''}`}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}
