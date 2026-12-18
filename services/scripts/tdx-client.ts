export const MIN_TDX_REQUEST_INTERVAL_MS = 15_000;
export const TDX_TOKEN_URL =
  'https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token';
export const TDX_API_BASE_URL = 'https://tdx.transportdata.tw/api';

export interface TdxClientOptions {
  clientId: string;
  clientSecret: string;
  /** Minimum delay between TDX API requests in ms. Clamped to >= 15000ms. */
  minIntervalMs?: number;
  /** Initial backoff delay in ms when receiving HTTP 429. */
  baseBackoffMs?: number;
  /** Maximum retry attempts on HTTP 429 / 503. */
  maxRetries?: number;
  /** Injectable fetch implementation for testing. */
  fetchFn?: typeof fetch;
  /** Injectable sleep implementation for deterministic testing. */
  sleepFn?: (ms: number) => Promise<void>;
  /** Injectable monotonic clock in ms for deterministic testing. */
  nowFn?: () => number;
  /** Injectable logger for rate-limit and retry diagnostics. */
  onLog?: (message: string) => void;
}

interface TdxTokenResponse {
  access_token: string;
  expires_in?: number;
  token_type?: string;
}

export class TdxApiError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(message: string, status: number, url: string) {
    super(message);
    this.name = 'TdxApiError';
    this.status = status;
    this.url = url;
  }
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Parse Retry-After header (seconds or HTTP-date) into milliseconds.
 */
export function parseRetryAfterMs(
  retryAfterHeader: string | null,
  nowMs: number
): number | null {
  if (!retryAfterHeader) return null;
  const trimmed = retryAfterHeader.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.max(0, Number(trimmed) * 1000);
  }
  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    return Math.max(0, parsedDateMs - nowMs);
  }
  return null;
}

/**
 * TDX API client designed for free-tier accounts (5 requests/min).
 * Guarantees >= 15,000ms interval between requests and exponential backoff on HTTP 429.
 */
export class TdxRateLimitedClient {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly minIntervalMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxRetries: number;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly onLog?: (message: string) => void;

  private lastApiRequestAt: number | null = null;
  private accessToken: string | null = null;
  private tokenExpiresAtMs = 0;

  constructor(options: TdxClientOptions) {
    if (!options.clientId.trim() || !options.clientSecret.trim()) {
      throw new Error('TDX_CLIENT_ID 與 TDX_CLIENT_SECRET 不可為空');
    }
    this.clientId = options.clientId.trim();
    this.clientSecret = options.clientSecret.trim();
    this.minIntervalMs = Math.max(
      MIN_TDX_REQUEST_INTERVAL_MS,
      options.minIntervalMs ?? MIN_TDX_REQUEST_INTERVAL_MS
    );
    this.baseBackoffMs = Math.max(
      MIN_TDX_REQUEST_INTERVAL_MS,
      options.baseBackoffMs ?? 20_000
    );
    this.maxRetries = Math.max(0, options.maxRetries ?? 4);
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.onLog = options.onLog;
  }

  private async waitForSlot(): Promise<void> {
    if (this.lastApiRequestAt === null) return;
    const elapsed = this.nowFn() - this.lastApiRequestAt;
    const remaining = this.minIntervalMs - elapsed;
    if (remaining > 0) {
      this.onLog?.(`等待 ${remaining}ms 以符合 TDX 每分鐘 5 次限流規範`);
      await this.sleepFn(remaining);
    }
  }

  async getAccessToken(forceRefresh = false): Promise<string> {
    const now = this.nowFn();
    if (!forceRefresh && this.accessToken && now < this.tokenExpiresAtMs - 60_000) {
      return this.accessToken;
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });

    const response = await this.fetchFn(TDX_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    if (!response.ok) {
      throw new TdxApiError(
        `TDX OAuth Token 取得失敗 (HTTP ${response.status})`,
        response.status,
        TDX_TOKEN_URL
      );
    }

    const data = (await response.json()) as Partial<TdxTokenResponse>;
    if (!data.access_token || typeof data.access_token !== 'string') {
      throw new TdxApiError('TDX OAuth 回傳缺少 access_token', 502, TDX_TOKEN_URL);
    }

    const expiresInSec =
      typeof data.expires_in === 'number' && data.expires_in > 0
        ? data.expires_in
        : 14_400;
    this.accessToken = data.access_token;
    this.tokenExpiresAtMs = this.nowFn() + expiresInSec * 1000;
    return this.accessToken;
  }

  async fetchJson<T>(urlOrPath: string): Promise<T> {
    const url = urlOrPath.startsWith('http')
      ? urlOrPath
      : `${TDX_API_BASE_URL}${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`;

    let tokenRefreshed = false;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      await this.waitForSlot();

      const token = await this.getAccessToken(tokenRefreshed);
      this.lastApiRequestAt = this.nowFn();

      const response = await this.fetchFn(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });

      if (response.status === 401 && !tokenRefreshed) {
        tokenRefreshed = true;
        continue;
      }

      if (response.status === 429 || response.status === 503) {
        if (attempt === this.maxRetries) {
          throw new TdxApiError(
            `TDX API 多次重試仍受限 (HTTP ${response.status})`,
            response.status,
            url
          );
        }
        const retryAfterMs = parseRetryAfterMs(
          response.headers.get('Retry-After'),
          this.nowFn()
        );
        const exponentialDelay = this.baseBackoffMs * Math.pow(2, attempt);
        const backoffMs = Math.max(
          this.minIntervalMs,
          retryAfterMs ?? 0,
          exponentialDelay
        );
        this.onLog?.(
          `TDX 回傳 HTTP ${response.status}，第 ${attempt + 1} 次退避等待 ${backoffMs}ms`
        );
        await this.sleepFn(backoffMs);
        continue;
      }

      if (!response.ok) {
        throw new TdxApiError(
          `TDX API 請求失敗 (HTTP ${response.status})`,
          response.status,
          url
        );
      }

      return (await response.json()) as T;
    }

    throw new TdxApiError('TDX API 超出最大重試次數', 429, url);
  }
}
