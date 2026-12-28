import crypto from 'node:crypto';
import { nowUnix, shiftDateIso } from '../../utils/time.js';
import type { SettingsService } from '../settings.js';
import {
  extractDateIsoFromCivil,
  extractRollupValue,
  parseTimestampIso,
  toCivilDateTimeObject,
} from './parsers.js';

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_HEALTH_API_BASE = 'https://health.googleapis.com/v4';

export const GOOGLE_HEALTH_LOCATION_SCOPE =
  'https://www.googleapis.com/auth/googlehealth.location.readonly';

export const GOOGLE_HEALTH_SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  GOOGLE_HEALTH_LOCATION_SCOPE,
] as const;

export class GoogleHealthApiClient {
  constructor(
    private readonly settings: SettingsService,
    private readonly timeZone: string,
    private readonly fetchImpl: typeof fetch
  ) {}

  hasLocationScope(): boolean {
    const cfg = this.settings.getInternal();
    return cfg.googleHealthGrantedScopes.some((s) =>
      s.includes('googlehealth.location.readonly')
    );
  }

  createAuthorizationUrl(): { url: string; redirectUri: string } {
    const cfg = this.settings.getInternal();
    if (!cfg.googleHealthClientId) {
      throw new Error('Guarda primero el Client ID de Google Health en Ajustes');
    }

    const state = crypto.randomBytes(16).toString('hex');
    this.settings.setGoogleHealthOAuthState(state);

    const params = new URLSearchParams({
      client_id: cfg.googleHealthClientId,
      redirect_uri: cfg.googleHealthRedirectUri,
      response_type: 'code',
      scope: GOOGLE_HEALTH_SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
    });

    return {
      url: `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`,
      redirectUri: cfg.googleHealthRedirectUri,
    };
  }

  private verifyOAuthState(receivedState: string | null | undefined): void {
    const savedState = this.settings.getGoogleHealthOAuthState().trim();
    const candidate = receivedState?.trim() ?? '';
    if (!savedState || !candidate) {
      throw new Error('Falta o expiró el parámetro state de OAuth; vuelve a generar el enlace');
    }
    const a = Buffer.from(savedState, 'utf8');
    const b = Buffer.from(candidate, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new Error('El parámetro state de OAuth no coincide; vuelve a generar el enlace');
    }
    // Consumir state inmediatamente para evitar reintentos/replay
    this.settings.setGoogleHealthOAuthState('');
  }

  async exchangeCodeOrUrl(
    codeOrUrl: string,
    receivedState?: string
  ): Promise<{ grantedScopes: string[] }> {
    const cfg = this.settings.getInternal();
    if (!cfg.googleHealthClientId || !cfg.googleHealthClientSecret) {
      throw new Error('Falta configurar el Client ID y Client Secret de Google Health');
    }

    const trimmed = codeOrUrl.trim();
    let code = trimmed;
    let stateFromUrl: string | null = null;

    if (trimmed.includes('://') || trimmed.includes('code=') || trimmed.includes('error=')) {
      const parsed = new URL(
        trimmed.includes('://') ? trimmed : `http://localhost/?${trimmed.replace(/^\?/, '')}`
      );
      const errParam = parsed.searchParams.get('error');
      if (errParam) {
        throw new Error(`Google rechazó la autorización: ${errParam}`);
      }
      const extractedCode = parsed.searchParams.get('code');
      if (!extractedCode) {
        throw new Error('No se encontró el parámetro ?code= en la URL pegada');
      }
      code = extractedCode;
      stateFromUrl = parsed.searchParams.get('state');
    }

    this.verifyOAuthState(stateFromUrl ?? receivedState);

    const body = new URLSearchParams({
      code,
      client_id: cfg.googleHealthClientId,
      client_secret: cfg.googleHealthClientSecret,
      redirect_uri: cfg.googleHealthRedirectUri,
      grant_type: 'authorization_code',
    });

    const res = await this.fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(25_000),
    });

    const json = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    };

    if (!res.ok || !json.access_token) {
      throw new Error(
        json.error_description || json.error || `Error OAuth Google (HTTP ${res.status})`
      );
    }

    const expiresAt = nowUnix() + Math.max(60, Number(json.expires_in ?? 3600));
    const grantedScopes = (json.scope ?? '')
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    this.settings.saveGoogleHealthTokens({
      accessToken: json.access_token,
      refreshToken: json.refresh_token || cfg.googleHealthRefreshToken || undefined,
      expiresAt,
      grantedScopes: json.scope ?? cfg.googleHealthGrantedScopes.join(' '),
    });
    this.settings.setGoogleHealthOAuthState('');

    return { grantedScopes };
  }

  private tokenRefreshInFlight: Promise<string> | null = null;

  async getValidAccessToken(forceRefresh = false): Promise<string> {
    const cfg = this.settings.getInternal();
    const now = nowUnix();

    if (!forceRefresh && cfg.googleHealthAccessToken && cfg.googleHealthTokenExpiresAt - 60 > now) {
      return cfg.googleHealthAccessToken;
    }

    if (!cfg.googleHealthRefreshToken) {
      if (!forceRefresh && cfg.googleHealthAccessToken) return cfg.googleHealthAccessToken;
      throw new Error('Google Health no está vinculado. Autoriza la cuenta en Ajustes.');
    }

    if (!cfg.googleHealthClientId || !cfg.googleHealthClientSecret) {
      throw new Error('Faltan Client ID o Client Secret de Google Health en Ajustes.');
    }

    if (this.tokenRefreshInFlight) {
      return this.tokenRefreshInFlight;
    }

    const refreshTask = (async () => {
      const body = new URLSearchParams({
        client_id: cfg.googleHealthClientId,
        client_secret: cfg.googleHealthClientSecret,
        refresh_token: cfg.googleHealthRefreshToken,
        grant_type: 'refresh_token',
      });

      const res = await this.fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(25_000),
      });

      const json = (await res.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
        error?: string;
        error_description?: string;
      };

      if (!res.ok || !json.access_token) {
        throw new Error(
          json.error_description ||
            json.error ||
            `No se pudo renovar el token de Google Health (HTTP ${res.status})`
        );
      }

      const expiresAt = nowUnix() + Math.max(60, Number(json.expires_in ?? 3600));
      this.settings.saveGoogleHealthTokens({
        accessToken: json.access_token,
        refreshToken: json.refresh_token || cfg.googleHealthRefreshToken,
        expiresAt,
        grantedScopes: json.scope,
      });

      return json.access_token;
    })();

    this.tokenRefreshInFlight = refreshTask;
    try {
      return await refreshTask;
    } finally {
      if (this.tokenRefreshInFlight === refreshTask) {
        this.tokenRefreshInFlight = null;
      }
    }
  }

  isPartialPermissionOrMissingError(err: unknown): boolean {
    if (!(err instanceof Error)) return false;
    const status = (err as Error & { status?: number }).status;
    return status === 403 || status === 404;
  }

  async pauseIfRealNetwork(ms: number): Promise<void> {
    if (this.fetchImpl === fetch && ms > 0) {
      await new Promise((resolve) => setTimeout(resolve, ms));
    }
  }

  async fetchWithRateLimitRetry(
    url: string,
    initOrFactory: RequestInit | ((token: string) => RequestInit),
    token?: string
  ): Promise<Response> {
    const buildInit = (tok: string): RequestInit => {
      const base = typeof initOrFactory === 'function' ? initOrFactory(tok) : initOrFactory;
      return {
        ...base,
        signal: base.signal ?? AbortSignal.timeout(25_000),
      };
    };

    const currentToken =
      typeof initOrFactory === 'function'
        ? this.settings.getInternal().googleHealthAccessToken || token || ''
        : token ?? '';
    let res = await this.fetchImpl(url, buildInit(currentToken));
    if (
      res.status === 401 &&
      typeof initOrFactory === 'function' &&
      this.settings.getInternal().googleHealthRefreshToken
    ) {
      const refreshed = await this.getValidAccessToken(true);
      res = await this.fetchImpl(url, buildInit(refreshed));
    }
    if (res.status === 429) {
      const retryAfterHeader = res.headers?.get?.('Retry-After');
      const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const waitMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 10_000)
          : 2_000;
      await this.pauseIfRealNetwork(waitMs);
      const latestToken =
        typeof initOrFactory === 'function'
          ? await this.getValidAccessToken().catch(() => currentToken)
          : currentToken;
      res = await this.fetchImpl(url, buildInit(latestToken));
    }
    return res;
  }

  async fetchDailyRollUp(
    accessToken: string,
    dataType: string,
    startIso: string,
    endExclusiveIso: string,
    maxWindowDays = 90
  ): Promise<Array<{ dateIso: string; value: number }>> {
    const url = `${GOOGLE_HEALTH_API_BASE}/users/me/dataTypes/${encodeURIComponent(dataType)}/dataPoints:dailyRollUp`;
    const out: Array<{ dateIso: string; value: number }> = [];
    const spanDays = Math.max(
      1,
      Math.round(
        (Date.parse(`${endExclusiveIso}T00:00:00Z`) - Date.parse(`${startIso}T00:00:00Z`)) /
          86_400_000
      )
    );
    const estimatedChunks = Math.ceil(spanDays / maxWindowDays);

    let chunkStart = startIso;
    let chunkIndex = 0;
    while (chunkStart < endExclusiveIso) {
      if (chunkIndex > 0 && estimatedChunks > 4) {
        await this.pauseIfRealNetwork(60);
      }
      chunkIndex += 1;
      const candidateEnd = shiftDateIso(chunkStart, maxWindowDays);
      const chunkEnd = candidateEnd < endExclusiveIso ? candidateEnd : endExclusiveIso;
      let pageToken: string | undefined;

      for (let page = 0; page < 10; page += 1) {
        const res = await this.fetchWithRateLimitRetry(
          url,
          (tok) => ({
            method: 'POST',
            headers: {
              Authorization: `Bearer ${tok}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              range: {
                start: toCivilDateTimeObject(chunkStart),
                end: toCivilDateTimeObject(chunkEnd),
              },
              windowSizeDays: 1,
              pageSize: maxWindowDays,
              ...(pageToken ? { pageToken } : {}),
            }),
          }),
          accessToken
        );

        if (!res.ok) {
          const text = await res.text().catch(() => '');
          const err = new Error(
            `HTTP ${res.status} en ${dataType}: ${text.slice(0, 180)}`
          ) as Error & {
            status?: number;
          };
          err.status = res.status;
          throw err;
        }

        const json = (await res.json()) as Record<string, unknown>;
        const rawList =
          (Array.isArray(json.rollupDataPoints) && json.rollupDataPoints) ||
          (Array.isArray(json.dailyRollUpDataPoints) && json.dailyRollUpDataPoints) ||
          (Array.isArray(json.dailyRollupDataPoints) && json.dailyRollupDataPoints) ||
          [];

        for (const item of rawList as Array<Record<string, unknown>>) {
          const interval = (item.interval ?? item.civilTimeInterval ?? {}) as Record<
            string,
            unknown
          >;
          const rawCivil = item.civilStartTime ?? interval.civilStartTime;
          const rawTime = interval.start ?? item.startTime;
          const dateIso =
            extractDateIsoFromCivil(rawCivil) ??
            (typeof rawTime === 'string' && rawTime.includes('T')
              ? parseTimestampIso(rawTime, this.timeZone)?.dateIso
              : extractDateIsoFromCivil(rawTime)) ??
            null;
          if (!dateIso || dateIso < startIso || dateIso >= endExclusiveIso) continue;
          const value = extractRollupValue(dataType, item);
          if (value !== null && Number.isFinite(value)) {
            out.push({ dateIso, value });
          }
        }

        const nextToken = typeof json.nextPageToken === 'string' ? json.nextPageToken : undefined;
        if (!nextToken) break;
        pageToken = nextToken;
      }

      chunkStart = chunkEnd;
    }

    return out;
  }

  async fetchReconciledPoints(
    accessToken: string,
    dataType: string,
    filter?: string,
    pageSize = 500
  ): Promise<Array<Record<string, unknown>>> {
    const all: Array<Record<string, unknown>> = [];
    let pageToken: string | undefined;
    let activeFilter = filter;

    let page = 0;
    while (page < (activeFilter ? 400 : 20)) {
      const params = new URLSearchParams({ pageSize: String(pageSize) });
      if (activeFilter) params.set('filter', activeFilter);
      if (pageToken) params.set('pageToken', pageToken);

      const url = `${GOOGLE_HEALTH_API_BASE}/users/me/dataTypes/${encodeURIComponent(dataType)}/dataPoints:reconcile?${params.toString()}`;
      const res = await this.fetchWithRateLimitRetry(
        url,
        (tok) => ({
          headers: { Authorization: `Bearer ${tok}` },
        }),
        accessToken
      );

      if (res.status === 400 && activeFilter) {
        // Fallback acotado sin filtro AIP-160 (máx. 20 páginas) si algún tipo rechaza el filtro
        all.length = 0;
        activeFilter = undefined;
        pageToken = undefined;
        page = 0;
        continue;
      }

      page += 1;

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(
          `HTTP ${res.status} en ${dataType}: ${text.slice(0, 180)}`
        ) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }

      const json = (await res.json()) as {
        dataPoints?: Array<Record<string, unknown>>;
        reconciledDataPoints?: Array<Record<string, unknown>>;
        nextPageToken?: string;
      };
      const items = json.dataPoints ?? json.reconciledDataPoints ?? [];
      all.push(...items);

      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }

    return all;
  }

  async fetchIntradayFilteredPoints(
    accessToken: string,
    dataType: string,
    filter: string,
    pageSize = 500,
    maxPages = 8
  ): Promise<Array<Record<string, unknown>>> {
    const all: Array<Record<string, unknown>> = [];
    let pageToken: string | undefined;

    for (let page = 0; page < maxPages; page += 1) {
      const params = new URLSearchParams({ pageSize: String(pageSize), filter });
      if (pageToken) params.set('pageToken', pageToken);

      const url = `${GOOGLE_HEALTH_API_BASE}/users/me/dataTypes/${encodeURIComponent(dataType)}/dataPoints:reconcile?${params.toString()}`;
      const res = await this.fetchWithRateLimitRetry(
        url,
        (tok) => ({
          headers: { Authorization: `Bearer ${tok}` },
        }),
        accessToken
      );

      if (res.status === 403 || res.status === 404 || res.status === 400) {
        return all;
      }
      if (!res.ok) {
        return all;
      }

      const json = (await res.json()) as {
        dataPoints?: Array<Record<string, unknown>>;
        reconciledDataPoints?: Array<Record<string, unknown>>;
        nextPageToken?: string;
      };
      const items = json.dataPoints ?? json.reconciledDataPoints ?? [];
      all.push(...items);

      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }

    return all;
  }
}
