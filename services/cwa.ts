/**
 * 中央氣象署 (CWA) 海氣象與潮汐預警服務（含離線安全降級）
 */
import type { RegionCode, SeaRiskLevel } from '../schema/trip';

export interface SeaCondition {
  region: RegionCode;
  waveHeightM: number;
  level: SeaRiskLevel;
  warning?: string;
}

export function parseSeaRisk(waveHeightM: number): {
  level: SeaRiskLevel;
  waveHeightM: number;
  warning?: string;
} {
  if (waveHeightM >= 2.5) {
    return {
      level: 'red',
      waveHeightM,
      warning: `預估浪高 ${waveHeightM.toFixed(1)} 公尺，航線有停航風險，建議啟用室內雨備。`,
    };
  }
  if (waveHeightM >= 1.5) {
    return {
      level: 'amber',
      waveHeightM,
      warning: `預估浪高 ${waveHeightM.toFixed(1)} 公尺，海象較顛簸，易暈船旅客請提前服藥並留意雨備。`,
    };
  }
  return {
    level: 'green',
    waveHeightM,
  };
}

/**
 * 嘗試從雲端快取代理取得即時海象；逾時或無設定 Worker 時靜默降級回傳預設平穩海象。
 */
export async function fetchSeaConditionSafe(
  region: RegionCode,
  workerBaseUrl?: string,
  timeoutMs = 5000
): Promise<SeaCondition | undefined> {
  const offshoreRegions: RegionCode[] = [
    'penghu',
    'xiaoliuqiu',
    'kinmen',
    'matsu',
    'green_island',
    'orchid_island',
  ];
  if (!offshoreRegions.includes(region)) {
    return undefined;
  }

  if (!workerBaseUrl) {
    return { region, waveHeightM: 0.9, level: 'green' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${workerBaseUrl.replace(/\/$/, '')}/api/cwa/sea?region=${region}`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      return { region, waveHeightM: 0.9, level: 'green' };
    }
    const json = (await res.json()) as { waveHeightM?: number };
    const wave = typeof json.waveHeightM === 'number' && json.waveHeightM >= 0 ? json.waveHeightM : 0.9;
    return { region, ...parseSeaRisk(wave) };
  } catch {
    return { region, waveHeightM: 0.9, level: 'green' };
  } finally {
    clearTimeout(timer);
  }
}
