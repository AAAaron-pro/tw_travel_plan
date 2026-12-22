import type { RegionCode, SeaRiskLevel } from '../../schema/trip';
import type { SeaRiskEvaluation } from './types';

export interface MarineObservationInput {
  region: RegionCode;
  waveHeightM?: number;
  windBeaufort?: number;
  isPortClosed?: boolean;
}

interface SeaRiskThresholds {
  amberWaveM: number;
  orangeWaveM: number;
  redWaveM: number;
  amberBeaufort: number;
  redBeaufort: number;
  routeLabel: string;
}

/**
 * Calibrated sea-state thresholds by Taiwan marine corridor exposure:
 * - Xiaoliuqiu short shuttle is sensitive to local swell and pier surge.
 * - Penghu / Green Island / Orchid Island face strong Taiwan Strait or Kuroshio swells.
 * - 橘燈到紅燈固定差 1 公尺，是估的緩衝，還沒對照各航線的停航紀錄。
 * - Matsu / Kinmen long-haul vessels handle slightly higher open-sea waves before suspension.
 */
const REGION_SEA_THRESHOLDS: Record<string, SeaRiskThresholds> = {
  xiaoliuqiu: {
    amberWaveM: 1.2,
    orangeWaveM: 2.0,
    redWaveM: 3.0,
    amberBeaufort: 6,
    redBeaufort: 8,
    routeLabel: '東港—小琉球海域',
  },
  penghu: {
    amberWaveM: 1.5,
    orangeWaveM: 2.5,
    redWaveM: 3.5,
    amberBeaufort: 6,
    redBeaufort: 8,
    routeLabel: '布袋／高雄—澎湖海域',
  },
  green_island: {
    amberWaveM: 1.5,
    orangeWaveM: 2.5,
    redWaveM: 3.5,
    amberBeaufort: 6,
    redBeaufort: 8,
    routeLabel: '富岡—綠島海域',
  },
  orchid_island: {
    amberWaveM: 1.5,
    orangeWaveM: 2.5,
    redWaveM: 3.5,
    amberBeaufort: 6,
    redBeaufort: 8,
    routeLabel: '富岡／後壁湖—蘭嶼海域',
  },
  matsu: {
    amberWaveM: 1.8,
    orangeWaveM: 3.0,
    redWaveM: 4.0,
    amberBeaufort: 7,
    redBeaufort: 9,
    routeLabel: '基隆—馬祖海域',
  },
  kinmen: {
    amberWaveM: 1.6,
    orangeWaveM: 2.6,
    redWaveM: 3.6,
    amberBeaufort: 7,
    redBeaufort: 9,
    routeLabel: '金門海域',
  },
};

const DEFAULT_SEA_THRESHOLDS: SeaRiskThresholds = {
  amberWaveM: 1.5,
  orangeWaveM: 2.5,
  redWaveM: 3.5,
  amberBeaufort: 6,
  redBeaufort: 8,
  routeLabel: '台灣周邊海域',
};

const SEA_ADVICE: Record<Exclude<SeaRiskLevel, 'green'>, string> = {
  amber: '風浪偏大，容易暈船或機動減班，出發前請再確認船公司公告。',
  orange: '風浪大，部分船班可能停開，出發前務必向船公司確認，並先準備室內雨備。',
  red: '風浪很大，船班可能取消，建議預先準備室內雨備。',
};

export function getSeaThresholdsForRegion(region: RegionCode): SeaRiskThresholds {
  return REGION_SEA_THRESHOLDS[region] ?? DEFAULT_SEA_THRESHOLDS;
}

/**
 * Converts CWA wave height (meters), wind Beaufort scale, and port status
 * into a SeaRiskLevel ('green' | 'amber' | 'orange' | 'red') with natural Traditional Chinese warnings.
 */
export function evaluateSeaRiskLevel(
  input: MarineObservationInput
): SeaRiskEvaluation {
  const thresholds = getSeaThresholdsForRegion(input.region);
  const wave =
    typeof input.waveHeightM === 'number' && Number.isFinite(input.waveHeightM)
      ? Math.max(0, input.waveHeightM)
      : undefined;
  const wind =
    typeof input.windBeaufort === 'number' && Number.isFinite(input.windBeaufort)
      ? Math.max(0, input.windBeaufort)
      : undefined;

  if (input.isPortClosed) {
    return {
      level: 'red',
      ...(wave !== undefined ? { waveHeightM: wave } : {}),
      ...(wind !== undefined ? { windBeaufort: wind } : {}),
      warning: `${thresholds.routeLabel}目前已發布停航或封港公告，請改走本島備案或搭國內線班機。`,
    };
  }

  let level: SeaRiskLevel = 'green';
  if (
    (wave !== undefined && wave >= thresholds.redWaveM) ||
    (wind !== undefined && wind >= thresholds.redBeaufort)
  ) {
    level = 'red';
  } else if (wave !== undefined && wave >= thresholds.orangeWaveM) {
    level = 'orange';
  } else if (
    (wave !== undefined && wave >= thresholds.amberWaveM) ||
    (wind !== undefined && wind >= thresholds.amberBeaufort)
  ) {
    level = 'amber';
  }

  if (level !== 'green') {
    const waveNote = wave !== undefined ? `浪高可達 ${wave.toFixed(1)} 公尺` : '';
    const windNote = wind !== undefined ? `風力達 ${wind} 級` : '';
    const detail = [waveNote, windNote].filter(Boolean).join('、');
    return {
      level,
      ...(wave !== undefined ? { waveHeightM: wave } : {}),
      ...(wind !== undefined ? { windBeaufort: wind } : {}),
      warning: `${thresholds.routeLabel}${detail ? `（${detail}）` : ''}${SEA_ADVICE[level]}`,
    };
  }

  return {
    level: 'green',
    ...(wave !== undefined ? { waveHeightM: wave } : {}),
    ...(wind !== undefined ? { windBeaufort: wind } : {}),
  };
}

/**
 * Extracts numeric wave height (meters) from CWA F-A0012-001 text/number payloads
 * such as "1.5" or "1至2公尺" or "1.8 公尺".
 */
export function parseCwaWaveHeightMeters(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw >= 0 ? raw : undefined;
  }
  if (typeof raw !== 'string') return undefined;
  const matches = raw.match(/\d+(?:\.\d+)?/g);
  if (!matches || matches.length === 0) return undefined;
  const nums = matches.map(Number).filter((n) => Number.isFinite(n) && n >= 0);
  if (nums.length === 0) return undefined;
  return Math.max(...nums);
}

/**
 * Extracts Beaufort wind scale integer from CWA text/number payloads such as "6至7級" or 6.
 * 「5至6陣風8級」只取平均風力 6；門檻是以平均風力訂的，拿陣風比會天天紅燈。
 */
export function parseCwaWindBeaufort(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw >= 0 ? raw : undefined;
  }
  if (typeof raw !== 'string') return undefined;
  const matches = raw.replace(/陣風\d+級(?:以下)?/g, '').match(/\d+/g);
  if (!matches || matches.length === 0) return undefined;
  const nums = matches.map(Number).filter((n) => Number.isFinite(n) && n >= 0);
  if (nums.length === 0) return undefined;
  return Math.max(...nums);
}
