import { useState } from 'react';
import type { CuratedSpot, RegionCode } from '../../schema/trip';
import { REGION_LABELS, WEEKDAY_NAMES } from '../constants/labels';
import {
  buildCustomSpot,
  guessKind,
  kindDefaults,
  lookupPlace,
  parseCoords,
  SPOT_KINDS,
  type FoundPlace,
  type SpotKind,
} from '../lib/customSpot';

const STAY_OPTIONS = [30, 40, 60, 90, 120, 180, 240, 360];

interface CustomSpotFormProps {
  /** 可以去的分區；查到別的縣市會說明，不會硬加 */
  regions: RegionCode[];
  pool: CuratedSpot[];
  initialName: string;
  onAdd: (spot: CuratedSpot) => void;
  onCancel: () => void;
}

const stayLabel = (minutes: number) =>
  minutes < 60 ? `${minutes} 分鐘` : `${minutes / 60} 小時`;

const toggleClass = (on: boolean) =>
  `tactile-btn text-sm font-semibold underline underline-offset-4 ${
    on
      ? 'text-[var(--accent-primary-deep)] decoration-2'
      : 'text-[var(--text-secondary)] decoration-[var(--border-strong)]'
  }`;

export function CustomSpotForm({ regions, pool, initialName, onAdd, onCancel }: CustomSpotFormProps) {
  const [name, setName] = useState(initialName);
  const [where, setWhere] = useState('');
  const [kind, setKind] = useState<SpotKind>(guessKind(initialName));
  const [stay, setStay] = useState(kindDefaults(guessKind(initialName)).stayMinutes);
  const [cost, setCost] = useState(kindDefaults(guessKind(initialName)).estimatedCostTwd);
  const [closedDays, setClosedDays] = useState<number[]>([]);
  const [results, setResults] = useState<FoundPlace[]>([]);
  const [place, setPlace] = useState<FoundPlace | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const areas = [...new Set(pool.flatMap((s) => (s.area ? [`${s.region}|${s.area}`] : [])))].sort((a, b) =>
    a.localeCompare(b, 'zh-Hant')
  );
  const trimmed = name.trim();

  const pickKind = (next: SpotKind) => {
    setKind(next);
    setStay(kindDefaults(next).stayMinutes);
    setCost(kindDefaults(next).estimatedCostTwd);
  };
  const nearestRegion = (lat: number, lng: number) =>
    pool.reduce<{ region?: RegionCode; km: number }>(
      (best, s) => {
        const km = Math.hypot((s.lat - lat) * 111, (s.lng - lng) * 102);
        return km < best.km ? { region: s.region, km } : best;
      },
      // 離所有收錄景點都超過 15 公里，就當作不在這個縣市
      { km: 15 }
    ).region;
  const pickPlace = (found: FoundPlace) => {
    setPlace(found);
    if (found.kind) pickKind(found.kind);
    if (found.closedDays) setClosedDays(found.closedDays);
    setStatus(
      found.closedDays
        ? '類型和公休日照地圖上的登記先填好了，不對可以改。'
        : '地圖上沒有登記營業時間，知道公休日的話請自己點。'
    );
  };
  const search = async () => {
    setPlace(null);
    setResults([]);
    const coords = parseCoords(where);
    if (coords) {
      const region = nearestRegion(coords.lat, coords.lng);
      if (!region) {
        setStatus(`這個位置不在${regions.map((r) => REGION_LABELS[r]).join('、')}。`);
        return;
      }
      setPlace({ label: '你貼的位置', ...coords, region });
      setStatus('位置抓到了。營業時間查不到，知道公休日的話請自己點。');
      return;
    }
    if (/goo\.gl/.test(where)) {
      setStatus('分享用的短網址讀不到位置。請貼地址，或在 Google 地圖長按地點、複製座標再貼上。');
      return;
    }
    setBusy(true);
    setStatus('正在查位置…');
    try {
      const address = where.trim();
      const cities = regions.map((r) => REGION_LABELS[r]);
      // 花東這種合併分區不是地名，不能拿去查
      const queries = address
        ? [address]
        : [...(regions.length === 1 && regions[0] !== 'hualien_taitung' ? [`${trimmed} ${cities[0]}`] : []), trimmed];
      let found: FoundPlace[] = [];
      for (const [i, q] of queries.entries()) {
        if (i > 0) await new Promise((r) => setTimeout(r, 1000));
        found = await lookupPlace(q);
        if (found.length > 0) break;
      }
      const here = found.filter((f) => f.region && regions.includes(f.region));
      setResults(here);
      const elsewhere = found.find((f) => f.region && !regions.includes(f.region));
      setStatus(
        here.length > 0
          ? '選一個對的位置：'
          : elsewhere?.region
            ? `查到的在${REGION_LABELS[elsewhere.region]}，不在這趟的${cities.join('、')}。`
            : '查不到這個地方。可以貼地址或座標再查一次，或先選鄉鎮。'
      );
    } catch {
      setStatus('現在查不到位置，等一下再試，或先選鄉鎮。');
    } finally {
      setBusy(false);
    }
  };
  const pickArea = (value: string) => {
    const [region, area] = value.split('|') as [RegionCode, string];
    const inArea = pool.filter((s) => s.region === region && s.area === area);
    if (inArea.length === 0) return;
    const mean = (key: 'lat' | 'lng') => inArea.reduce((sum, s) => sum + s[key], 0) / inArea.length;
    setResults([]);
    setPlace({ label: `${area}（大概位置）`, lat: mean('lat'), lng: mean('lng'), region, area, approx: true });
    setStatus('先用鄉鎮的中心點排，前後的交通時間會不準。');
  };

  return (
    <div role="group" aria-label="自己加一個地方" className="mt-5 border-t border-[var(--border-strong)] pt-4">
      <h4 className="text-[19px] font-bold">自己加一個地方</h4>
      <label className="mt-3 block font-semibold">
        名稱
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setPlace(null);
            setResults([]);
          }}
          onBlur={() => !place && pickKind(guessKind(name))}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          className="tactile-field mt-2 h-[52px] w-full px-3 text-base font-normal"
        />
      </label>
      <label className="mt-4 block font-semibold">
        地址、座標或 Google 地圖網址（可不填）
        <input
          value={where}
          onChange={(e) => {
            setWhere(e.target.value);
            setPlace(null);
            setResults([]);
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          className="tactile-field mt-2 h-[52px] w-full px-3 text-base font-normal"
        />
      </label>
      <button
        type="button"
        disabled={!trimmed || busy}
        onClick={() => void search()}
        className="tactile-btn mt-2 font-semibold text-[var(--accent-primary-deep)] underline underline-offset-4 disabled:text-[var(--text-secondary)] disabled:no-underline"
      >
        查位置
      </button>
      {status && (
        <p role="status" className="mt-1 text-sm text-[var(--text-secondary)]">
          {status}
        </p>
      )}
      {results.length > 0 && (
        <ul aria-label="查到的位置" className="mt-2 border-t border-[var(--border-strong)]">
          {results.map((found) => (
            <li key={`${found.lat},${found.lng}`}>
              <button
                type="button"
                aria-pressed={place === found}
                onClick={() => pickPlace(found)}
                className={`tactile-btn w-full border-b border-[var(--border-strong)] py-3 text-left text-sm ${
                  place === found ? 'font-bold text-[var(--accent-primary-deep)]' : ''
                }`}
              >
                {found.label}
                {found.hours && (
                  <span className="tabular-nums mt-0.5 block text-xs font-normal text-[var(--text-secondary)]">
                    地圖登記的營業時間：{found.hours}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="mt-4 block font-semibold">
        查不到就選鄉鎮
        <select
          value={place?.approx ? `${place.region}|${place.area}` : ''}
          onChange={(e) => pickArea(e.target.value)}
          className="tactile-field mt-2 w-full px-3 text-base font-normal"
        >
          <option value="">先不選</option>
          {areas.map((value) => {
            const [region, area] = value.split('|') as [RegionCode, string];
            return (
              <option key={value} value={value}>
                {regions.length > 1 ? `${REGION_LABELS[region]} ${area}` : area}
              </option>
            );
          })}
        </select>
      </label>

      <fieldset className="mt-4">
        <legend className="font-semibold">這是哪一種</legend>
        <div className="flex flex-wrap gap-x-5">
          {SPOT_KINDS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={kind === option}
              onClick={() => pickKind(option)}
              className={toggleClass(kind === option)}
            >
              {option}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="mt-2 block font-semibold">
        大概待多久
        <select
          value={stay}
          onChange={(e) => setStay(Number(e.target.value))}
          className="tactile-field tabular-nums mt-2 w-full px-3 text-base font-normal"
        >
          {STAY_OPTIONS.map((m) => (
            <option key={m} value={m}>
              {stayLabel(m)}
            </option>
          ))}
        </select>
      </label>
      <label className="mt-4 block font-semibold">
        每人大概花多少（元）
        <input
          inputMode="numeric"
          value={cost}
          onChange={(e) => setCost(Math.min(99999, Number(e.target.value.replace(/\D/g, '')) || 0))}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          className="tactile-field tabular-nums mt-2 h-[52px] w-full px-3 text-base font-normal"
        />
      </label>
      <fieldset className="mt-4">
        <legend className="font-semibold">星期幾公休（不知道就不用點）</legend>
        <div className="flex flex-wrap gap-x-5">
          {WEEKDAY_NAMES.map((label, day) => (
            <button
              key={label}
              type="button"
              aria-label={`週${label}公休`}
              aria-pressed={closedDays.includes(day)}
              onClick={() =>
                setClosedDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort()))
              }
              className={toggleClass(closedDays.includes(day))}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
        <button
          type="button"
          disabled={!trimmed || !place?.region || closedDays.length === 7}
          onClick={() =>
            place?.region &&
            onAdd(buildCustomSpot({ name: trimmed, kind, region: place.region, place, stayMinutes: stay, costTwd: cost, closedDays }))
          }
          className="tactile-btn bg-[var(--accent-primary-deep)] px-5 font-semibold text-white disabled:bg-[var(--bg-muted)] disabled:text-[var(--text-secondary)]"
        >
          加進必去清單
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="tactile-btn font-semibold text-[var(--text-secondary)] underline underline-offset-4"
        >
          先不加
        </button>
      </div>
      <p className="mt-3 text-xs text-[var(--text-secondary)]">位置資料 &copy; OpenStreetMap contributors</p>
    </div>
  );
}
