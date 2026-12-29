import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '../db/index.js';
import { appSettings } from '../db/schema.js';
import type { AppConfig } from '../config.js';
import type { SettingsDTO } from '../../shared/types.js';
import { nowUnix } from '../utils/time.js';
import {
  DEFAULT_BANNER_SLOTS,
  DEFAULT_COACH_EMBEDDING_MODEL,
  DEFAULT_COACH_EVENING_TIME,
  DEFAULT_COACH_FALLBACK_TIME,
  DEFAULT_COACH_MAX_TOOL_ROUNDS,
  DEFAULT_COACH_MODEL,
  DEFAULT_COACH_STRATEGY,
  DEFAULT_COACH_VIEW_AUTONOMIC_METRIC,
  DEFAULT_COACH_VIEW_ENERGY_BAR,
  DEFAULT_COACH_VIEW_LOAD_METRIC,
  DEFAULT_COACH_VIEW_MONTH_CALENDAR_OPEN,
  DEFAULT_COACH_VIEW_PERIOD,
  DEFAULT_COACH_VIEW_PRESET,
  DEFAULT_COACH_VIEW_TREND_WINDOW,
  DEFAULT_FITNESS_HEATMAP_YEAR,
  DEFAULT_FITNESS_ROUTINE_AUDIT_PRESET,
  DEFAULT_FITNESS_ROUTINE_RECOMMENDATION_MODE,
  DEFAULT_FITNESS_ROUTINE_SEQUENCE,
  DEFAULT_FITNESS_ROUTINE_SEQUENCE_SKIP_POLICY,
  DEFAULT_FITNESS_ROUTINE_SORT_BY,
  DEFAULT_FITNESS_ROUTINE_SORT_DIRECTION,
  DEFAULT_GOOGLE_HEALTH_REDIRECT_URI,
  DEFAULT_LLM_BASE_URL,
  DEFAULT_NTFY_BASE_URL,
  DEFAULT_NTFY_CLICK_URL,
  DEFAULT_NTFY_TOPIC,
  DEFAULT_WEEKLY_WORKOUT_GOAL,
  SETTING_KEYS,
  type InternalSettings,
} from './settings/constants.js';
import { parseInternalSettings, toPublicSettings } from './settings/mapper.js';
import { applySettingsPatch } from './settings/patch-applier.js';

export {
  DEFAULT_BANNER_SLOTS,
  DEFAULT_COACH_EMBEDDING_MODEL,
  DEFAULT_COACH_EVENING_TIME,
  DEFAULT_COACH_FALLBACK_TIME,
  DEFAULT_COACH_MAX_TOOL_ROUNDS,
  DEFAULT_COACH_MODEL,
  DEFAULT_COACH_STRATEGY,
  DEFAULT_COACH_VIEW_AUTONOMIC_METRIC,
  DEFAULT_COACH_VIEW_ENERGY_BAR,
  DEFAULT_COACH_VIEW_LOAD_METRIC,
  DEFAULT_COACH_VIEW_MONTH_CALENDAR_OPEN,
  DEFAULT_COACH_VIEW_PERIOD,
  DEFAULT_COACH_VIEW_PRESET,
  DEFAULT_COACH_VIEW_TREND_WINDOW,
  DEFAULT_FITNESS_HEATMAP_YEAR,
  DEFAULT_FITNESS_ROUTINE_AUDIT_PRESET,
  DEFAULT_FITNESS_ROUTINE_RECOMMENDATION_MODE,
  DEFAULT_FITNESS_ROUTINE_SEQUENCE,
  DEFAULT_FITNESS_ROUTINE_SEQUENCE_SKIP_POLICY,
  DEFAULT_FITNESS_ROUTINE_SORT_BY,
  DEFAULT_FITNESS_ROUTINE_SORT_DIRECTION,
  DEFAULT_GOOGLE_HEALTH_REDIRECT_URI,
  DEFAULT_LLM_BASE_URL,
  DEFAULT_NTFY_BASE_URL,
  DEFAULT_NTFY_CLICK_URL,
  DEFAULT_NTFY_TOPIC,
  DEFAULT_WEEKLY_WORKOUT_GOAL,
  SETTING_KEYS,
  type InternalSettings,
};

export class SettingsService {
  private internalCache: InternalSettings | null = null;

  constructor(
    private readonly db: DrizzleDb,
    private readonly config: AppConfig
  ) {}

  invalidateCache(): void {
    this.internalCache = null;
  }

  getRaw(key: string): string | null {
    const row = this.db.select().from(appSettings).where(eq(appSettings.key, key)).get();
    return row?.value ?? null;
  }

  setRaw(key: string, value: string): void {
    this.internalCache = null;
    this.db
      .insert(appSettings)
      .values({ key, value, updatedAt: nowUnix() })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value, updatedAt: nowUnix() },
      })
      .run();
  }

  seedDefaultsFromEnv(): void {
    if (this.config.initialLlmBaseUrl && !this.getRaw(SETTING_KEYS.LLM_BASE_URL)) {
      this.setRaw(SETTING_KEYS.LLM_BASE_URL, this.config.initialLlmBaseUrl.replace(/\/+$/, ''));
    }
    if (this.config.initialLlmModel) {
      if (!this.getRaw(SETTING_KEYS.COACH_MODEL_SPECIALIST)) {
        this.setRaw(SETTING_KEYS.COACH_MODEL_SPECIALIST, this.config.initialLlmModel);
      }
      if (!this.getRaw(SETTING_KEYS.COACH_MODEL_SYNTH)) {
        this.setRaw(SETTING_KEYS.COACH_MODEL_SYNTH, this.config.initialLlmModel);
      }
      if (!this.getRaw(SETTING_KEYS.COACH_MODEL_CRITIC)) {
        this.setRaw(SETTING_KEYS.COACH_MODEL_CRITIC, this.config.initialLlmModel);
      }
    }
    if (this.config.initialTrazaMusicBaseUrl && !this.getRaw(SETTING_KEYS.TRAZA_MUSIC_BASE_URL)) {
      this.setRaw(
        SETTING_KEYS.TRAZA_MUSIC_BASE_URL,
        this.config.initialTrazaMusicBaseUrl.replace(/\/+$/, '')
      );
    }
    if (this.config.initialTrazaMusicToken && !this.getRaw(SETTING_KEYS.TRAZA_MUSIC_TOKEN)) {
      this.setRaw(SETTING_KEYS.TRAZA_MUSIC_TOKEN, this.config.initialTrazaMusicToken);
      if (this.getRaw(SETTING_KEYS.TRAZA_MUSIC_ENABLED) === null) {
        this.setRaw(SETTING_KEYS.TRAZA_MUSIC_ENABLED, '1');
      }
    }
  }


  getInternal(): InternalSettings {
    if (this.internalCache) return this.internalCache;
    const rows = this.db.select().from(appSettings).all();
    const rawMap = new Map<string, string>();
    for (const r of rows) rawMap.set(r.key, r.value);
    const parsed = parseInternalSettings(rawMap, this.config);
    this.internalCache = parsed;
    return parsed;
  }

  getPublicSettings(): SettingsDTO {
    return toPublicSettings(this.getInternal(), this.config.username);
  }

  update(patch: Parameters<typeof applySettingsPatch>[3]): SettingsDTO {
    applySettingsPatch(
      (fn) => this.db.transaction(fn),
      (k) => this.getRaw(k),
      (k, v) => this.setRaw(k, v),
      patch
    );
    return this.getPublicSettings();
  }

  saveGoogleHealthTokens(tokens: {
    accessToken: string;
    refreshToken?: string;
    expiresAt: number;
    grantedScopes?: string;
  }): void {
    this.db.transaction(() => {
      this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_ACCESS_TOKEN, tokens.accessToken);
      this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_TOKEN_EXPIRES_AT, String(tokens.expiresAt));
      if (tokens.refreshToken) {
        this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_REFRESH_TOKEN, tokens.refreshToken);
      }
      if (tokens.grantedScopes !== undefined) {
        this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_GRANTED_SCOPES, tokens.grantedScopes);
      }
    });
  }

  clearGoogleHealthTokens(): SettingsDTO {
    this.db.transaction(() => {
      this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_ACCESS_TOKEN, '');
      this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_REFRESH_TOKEN, '');
      this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_TOKEN_EXPIRES_AT, '0');
      this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_GRANTED_SCOPES, '');
      this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_OAUTH_STATE, '');
    });
    return this.getPublicSettings();
  }

  setGoogleHealthOAuthState(state: string): void {
    this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_OAUTH_STATE, state);
  }

  getGoogleHealthOAuthState(): string {
    return this.getRaw(SETTING_KEYS.GOOGLE_HEALTH_OAUTH_STATE) ?? '';
  }

  getHealthWebhookToken(): string {
    return this.getRaw(SETTING_KEYS.HEALTH_WEBHOOK_TOKEN) ?? '';
  }

  rotateHealthWebhookToken(): { token: string; settings: SettingsDTO } {
    const token = `petao_hc_${crypto.randomBytes(24).toString('hex')}`;
    this.setRaw(SETTING_KEYS.HEALTH_WEBHOOK_TOKEN, token);
    return { token, settings: this.getPublicSettings() };
  }

  getExternalApiToken(): string {
    return this.getRaw(SETTING_KEYS.EXTERNAL_API_TOKEN) ?? '';
  }

  rotateExternalApiToken(): { token: string; settings: SettingsDTO } {
    const token = `petao_ak_${crypto.randomBytes(24).toString('hex')}`;
    this.setRaw(SETTING_KEYS.EXTERNAL_API_TOKEN, token);
    return { token, settings: this.getPublicSettings() };
  }

  revokeExternalApiToken(): SettingsDTO {
    this.setRaw(SETTING_KEYS.EXTERNAL_API_TOKEN, '');
    return this.getPublicSettings();
  }
}

