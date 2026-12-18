import type { RegionCode, SeaRiskLevel } from '../../schema/trip';

export interface KVNamespacePutOptions {
  expiration?: number;
  expirationTtl?: number;
  metadata?: unknown;
}

export interface KVNamespace {
  get(key: string, type?: 'text'): Promise<string | null>;
  get<ExpectedValue = unknown>(
    key: string,
    type: 'json'
  ): Promise<ExpectedValue | null>;
  put(
    key: string,
    value: string,
    options?: KVNamespacePutOptions
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface ProxyWorkerEnv {
  CACHE_KV: KVNamespace;
  TDX_CLIENT_ID: string;
  TDX_CLIENT_SECRET: string;
  CWA_API_KEY: string;
  /** Comma-separated allowed origins (GitHub Pages / Pages preview). Wildcard '*' is forbidden. */
  ALLOWED_ORIGINS?: string;
}

export interface SeaRiskEvaluation {
  level: SeaRiskLevel;
  waveHeightM?: number;
  windBeaufort?: number;
  warning?: string;
}

export interface WeatherProxyPayload {
  region: RegionCode;
  updatedAt: string;
  source: 'cwa_live' | 'cache';
  townshipSummary: string;
  minTempC?: number;
  maxTempC?: number;
  rainProbabilityPct?: number;
  tideSummary?: string;
  seaRisk: SeaRiskEvaluation;
}
