import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '../db/index.js';
import { appSettings } from '../db/schema.js';
import type { AppConfig } from '../config.js';
import {
  DEFAULT_LLM_BASE_URL,
  DEFAULT_NTFY_BASE_URL,
  DEFAULT_NTFY_CLICK_URL,
  DEFAULT_PERIMETER_REMINDER_DAY_TIME,
  DEFAULT_PERIMETER_REMINDER_EVE_TIME,
  DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS,
  DEFAULT_TRAZA_MUSIC_BASE_URL,
} from '../../shared/defaults.js';
import type {
  BiologicalSex,
  CoachAutonomicMetric,
  CoachEnergyBarMetric,
  CoachLoadMetric,
  CoachPeriod,
  CoachPresetId,
  CoachTrendWindow,
  MuscleSubgroup,
  RoutineAuditPreset,
  RoutineRecommendationMode,
  RoutineSequenceSkipPolicy,
  RoutineSortBy,
  RoutineSortDirection,
  SettingsDTO,
} from '../../shared/types.js';
import {
  bannerWidgetIdSchema,
  coachAutonomicMetricSchema,
  coachEnergyBarMetricSchema,
  coachLoadMetricSchema,
  coachPeriodSchema,
  coachPresetIdSchema,
  coachTrendWindowSchema,
  routineAuditPresetSchema,
  routineRecommendationModeSchema,
  routineSequenceSkipPolicySchema,
  routineSortBySchema,
  routineSortDirectionSchema,
  type BannerWidgetId,
} from '../../shared/schemas.js';
import {
  DEFAULT_DATE_FORMAT,
  DEFAULT_LOCALE,
  DEFAULT_TIME_FORMAT,
  normalizeAppDateFormat,
  normalizeAppLocale,
  normalizeAppTimeFormat,
  type AppDateFormat,
  type AppLocale,
  type AppTimeFormat,
} from '../../shared/i18n.js';
import { isValidIsoCalendarDate } from '../../shared/body-metrics.js';
import { nowUnix } from '../utils/time.js';

export const DEFAULT_GOOGLE_HEALTH_REDIRECT_URI =
  'http://localhost:4010/api/health-sync/oauth/callback';

export const SETTING_KEYS = {
  PASSWORD_HASH: 'auth.password_hash',
  LOCALE: 'ui.locale',
  DATE_FORMAT: 'ui.date_format',
  TIME_FORMAT: 'ui.time_format',
  HEALTH_MODULE_ENABLED: 'health.module_enabled',
  GOOGLE_HEALTH_CLIENT_ID: 'google_health.client_id',
  GOOGLE_HEALTH_CLIENT_SECRET: 'google_health.client_secret',
  GOOGLE_HEALTH_REDIRECT_URI: 'google_health.redirect_uri',
  GOOGLE_HEALTH_REFRESH_TOKEN: 'google_health.refresh_token',
  GOOGLE_HEALTH_ACCESS_TOKEN: 'google_health.access_token',
  GOOGLE_HEALTH_TOKEN_EXPIRES_AT: 'google_health.token_expires_at',
  GOOGLE_HEALTH_GRANTED_SCOPES: 'google_health.granted_scopes',
  GOOGLE_HEALTH_OAUTH_STATE: 'google_health.oauth_state',
  HEALTH_WEBHOOK_TOKEN: 'health.webhook_token',
  EXTERNAL_API_TOKEN: 'api.external_token',
  COACH_ENABLED: 'coach.enabled',
  COACH_AUTO_NIGHTLY: 'coach.auto_nightly',
  COACH_FALLBACK_TIME: 'coach.wakeup_fallback_time',
  COACH_EVENING_ENABLED: 'coach.evening_enabled',
  COACH_EVENING_TIME: 'coach.evening_time',
  NTFY_ENABLED: 'ntfy.enabled',
  NTFY_BASE_URL: 'ntfy.base_url',
  NTFY_TOPIC: 'ntfy.topic',
  NTFY_TOKEN: 'ntfy.token',
  NTFY_CLICK_URL: 'ntfy.click_url',
  TRAZA_MUSIC_ENABLED: 'music.traza_enabled',
  TRAZA_MUSIC_BASE_URL: 'music.traza_base_url',
  TRAZA_MUSIC_TOKEN: 'music.traza_token',
  HEVY_ENABLED: 'hevy.enabled',
  HEVY_API_KEY: 'hevy.api_key',
  HEVY_AUTO_SYNC_WORKOUTS: 'hevy.auto_sync_workouts',
  HEVY_ROUTINE_FOLDER_ID: 'hevy.routine_folder_id',
  HEVY_ACCOUNT_USERNAME: 'hevy.account_username',
  HEVY_ACCOUNT_URL: 'hevy.account_url',
  HEVY_ACCOUNT_IS_PRO: 'hevy.account_is_pro',
  CARTO_API_KEY: 'maps.carto_api_key',
  REVERSE_GEOCODE_ENABLED: 'maps.reverse_geocode_enabled',
  WORKOUT_CADENCE_TIMER_ENABLED: 'fitness.cadence_timer_enabled',
  COACH_DIAGNOSTICS_MODE: 'coach.diagnostics_mode',
  PERIMETER_REMINDER_ENABLED: 'body.perimeter_reminder_enabled',
  PERIMETER_REMINDER_INTERVAL_DAYS: 'body.perimeter_reminder_interval_days',
  PERIMETER_REMINDER_EVE_TIME: 'body.perimeter_reminder_eve_time',
  PERIMETER_REMINDER_DAY_TIME: 'body.perimeter_reminder_day_time',
  PERIMETER_REMINDER_NEXT_DATE: 'body.perimeter_reminder_next_date',
  PERIMETER_REMINDER_LAST_EVE_SENT_FOR: 'body.perimeter_reminder_last_eve_sent_for',
  PERIMETER_REMINDER_LAST_DAY_SENT_FOR: 'body.perimeter_reminder_last_day_sent_for',
  LLM_BASE_URL: 'coach.llm_base_url',
  LLM_ALT_BASE_URL: 'coach.llm_alt_base_url',
  LLM_ACTIVE_SERVER: 'coach.llm_active_server',
  COACH_STRATEGY: 'coach.strategy',
  COACH_MODEL_SPECIALIST: 'coach.model_specialist',
  COACH_MODEL_SYNTH: 'coach.model_synth',
  COACH_MODEL_CRITIC: 'coach.model_critic',
  COACH_MODEL_EMBEDDING: 'coach.model_embedding',
  COACH_MAX_TOOL_ROUNDS: 'coach.max_tool_rounds',
  COACH_RUN_HOUR: 'coach.run_hour',
  COACH_GOAL_SLEEP_MINUTES: 'coach.goal_sleep_minutes',
  COACH_GOAL_STEPS_WEEKLY: 'coach.goal_steps_weekly',
  COACH_GOAL_STEPS: 'coach.goal_steps',
  COACH_GOAL_WEIGHT_KG: 'coach.goal_weight_kg',
  PROFILE_BIRTH_DATE: 'profile.birth_date',
  PROFILE_SEX: 'profile.sex',
  PROFILE_HEIGHT_CM: 'profile.height_cm',
  FITNESS_BANNER_SLOTS: 'fitness.banner_slots',
  FITNESS_WEEKLY_GOAL: 'fitness.weekly_workout_goal',
  FITNESS_ROUTINE_SORT_BY: 'fitness.routine_sort_by',
  FITNESS_ROUTINE_SORT_DIRECTION: 'fitness.routine_sort_direction',
  FITNESS_ROUTINE_AUDIT_PRESET: 'fitness.routine_audit_preset',
  FITNESS_AUDIT_IGNORED_SUBGROUPS: 'fitness.audit_ignored_subgroups',
  FITNESS_ROUTINE_RECOMMENDATION_MODE: 'fitness.routine_recommendation_mode',
  FITNESS_ROUTINE_SEQUENCE: 'fitness.routine_sequence',
  FITNESS_ROUTINE_SEQUENCE_SKIP_POLICY: 'fitness.routine_sequence_skip_policy',
  FITNESS_HEATMAP_YEAR: 'fitness.heatmap_year',
  COACH_VIEW_PERIOD: 'coach.view_period',
  COACH_VIEW_PRESET: 'coach.view_preset',
  COACH_VIEW_TREND_WINDOW: 'coach.view_trend_window',
  COACH_VIEW_AUTONOMIC_METRIC: 'coach.view_autonomic_metric',
  COACH_VIEW_LOAD_METRIC: 'coach.view_load_metric',
  COACH_VIEW_ENERGY_BAR: 'coach.view_energy_bar',
  COACH_VIEW_MONTH_CALENDAR_OPEN: 'coach.view_month_calendar_open',
} as const;

export const DEFAULT_BANNER_SLOTS: BannerWidgetId[] = [
  'week_goal',
  'volume_trend',
  'streak',
  'weight_trend',
];
export const DEFAULT_WEEKLY_WORKOUT_GOAL = 3;
export const DEFAULT_FITNESS_ROUTINE_SORT_BY: RoutineSortBy = 'createdAt';
export const DEFAULT_FITNESS_ROUTINE_SORT_DIRECTION: RoutineSortDirection = 'asc';
export const DEFAULT_FITNESS_ROUTINE_AUDIT_PRESET: RoutineAuditPreset = 'balanced';
export const DEFAULT_FITNESS_ROUTINE_RECOMMENDATION_MODE: RoutineRecommendationMode = 'free_freshness';
export const DEFAULT_FITNESS_ROUTINE_SEQUENCE: number[] = [];
export const DEFAULT_FITNESS_ROUTINE_SEQUENCE_SKIP_POLICY: RoutineSequenceSkipPolicy = 'recover_skipped';
export const DEFAULT_FITNESS_HEATMAP_YEAR: number | null = null;
export const DEFAULT_COACH_VIEW_PERIOD: CoachPeriod = 'day';
export const DEFAULT_COACH_VIEW_PRESET: CoachPresetId = 'assimilation';
export const DEFAULT_COACH_VIEW_TREND_WINDOW: CoachTrendWindow = '30d';
export const DEFAULT_COACH_VIEW_AUTONOMIC_METRIC: CoachAutonomicMetric = 'hrv';
export const DEFAULT_COACH_VIEW_LOAD_METRIC: CoachLoadMetric = 'loadScore';
export const DEFAULT_COACH_VIEW_ENERGY_BAR: CoachEnergyBarMetric = 'steps';
export const DEFAULT_COACH_VIEW_MONTH_CALENDAR_OPEN = true;

function parseBannerSlots(raw: string | null): BannerWidgetId[] {
  if (!raw) return [...DEFAULT_BANNER_SLOTS];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length !== 4) {
      return [...DEFAULT_BANNER_SLOTS];
    }
    const valid: BannerWidgetId[] = [];
    for (const item of parsed) {
      const res = bannerWidgetIdSchema.safeParse(item);
      if (!res.success) return [...DEFAULT_BANNER_SLOTS];
      valid.push(res.data);
    }
    if (new Set(valid).size !== 4) return [...DEFAULT_BANNER_SLOTS];
    return valid;
  } catch {
    return [...DEFAULT_BANNER_SLOTS];
  }
}

function parseRoutineSequence(raw: string | null): number[] {
  if (!raw) return [...DEFAULT_FITNESS_ROUTINE_SEQUENCE];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_FITNESS_ROUTINE_SEQUENCE];
    const seen = new Set<number>();
    const out: number[] = [];
    for (const item of parsed) {
      if (typeof item === 'number' && Number.isInteger(item) && item > 0 && !seen.has(item)) {
        seen.add(item);
        out.push(item);
        if (out.length >= 21) break;
      }
    }
    return out;
  } catch {
    return [...DEFAULT_FITNESS_ROUTINE_SEQUENCE];
  }
}

import { isValidMuscleSubgroup } from '../../shared/muscle-taxonomy.js';

function parseIgnoredSubgroups(raw: string | null): MuscleSubgroup[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<MuscleSubgroup>();
    const out: MuscleSubgroup[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && isValidMuscleSubgroup(item) && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export { DEFAULT_LLM_BASE_URL, DEFAULT_NTFY_BASE_URL, DEFAULT_NTFY_CLICK_URL };
export const DEFAULT_COACH_MODEL = 'google/gemma-4-12b-qat';
export const DEFAULT_COACH_EMBEDDING_MODEL = 'text-embedding-nomic-embed-text-v1.5';
export const DEFAULT_COACH_STRATEGY = 'investigator-v2';
export const DEFAULT_COACH_MAX_TOOL_ROUNDS = 6;
export const DEFAULT_COACH_FALLBACK_TIME = '11:30';
export const DEFAULT_COACH_EVENING_TIME = '21:00';
export const DEFAULT_NTFY_TOPIC = 'petao-coach';

const LEGACY_STRATEGIES = new Set(['single-v1', 'specialists-v1', 'specialists-critic-v1']);

export interface InternalSettings {
  username: string;
  locale: AppLocale;
  dateFormat: AppDateFormat;
  timeFormat: AppTimeFormat;
  healthModuleEnabled: boolean;
  googleHealthClientId: string;
  googleHealthClientSecret: string;
  googleHealthRedirectUri: string;
  googleHealthRefreshToken: string;
  googleHealthAccessToken: string;
  googleHealthTokenExpiresAt: number;
  googleHealthGrantedScopes: string[];
  healthWebhookToken: string;
  externalApiToken: string;
  coachEnabled: boolean;
  coachAutoNightly: boolean;
  coachFallbackTime: string;
  coachEveningEnabled: boolean;
  coachEveningTime: string;
  ntfyEnabled: boolean;
  ntfyBaseUrl: string;
  ntfyTopic: string;
  ntfyToken: string;
  ntfyClickUrl: string;
  trazaMusicEnabled: boolean;
  trazaMusicBaseUrl: string;
  trazaMusicToken: string;
  hevyEnabled: boolean;
  hevyApiKey: string;
  hevyAutoSyncWorkouts: boolean;
  cartoApiKey: string;
  reverseGeocodeEnabled: boolean;
  workoutCadenceTimerEnabled: boolean;
  coachDiagnosticsMode: boolean;
  perimeterReminderEnabled: boolean;
  perimeterReminderIntervalDays: number;
  perimeterReminderEveTime: string;
  perimeterReminderDayTime: string;
  perimeterReminderNextDate: string | null;
  llmBaseUrl: string;
  llmAltBaseUrl: string;
  llmActiveServer: 'primary' | 'alt';
  coachStrategy: string;
  coachModelSpecialist: string;
  coachModelSynth: string;
  coachModelCritic: string;
  coachModelEmbedding: string;
  coachMaxToolRounds: number;
  coachRunHour: number;
  coachGoalSleepMinutes: number;
  coachGoalStepsWeekly: number;
  coachGoalWeightKg: number | null;
  profileBirthDate: string | null;
  profileSex: BiologicalSex | null;
  profileHeightCm: number | null;
  fitnessBannerSlots: BannerWidgetId[];
  fitnessWeeklyWorkoutGoal: number;
  fitnessRoutineSortBy: RoutineSortBy;
  fitnessRoutineSortDirection: RoutineSortDirection;
  fitnessRoutineAuditPreset: RoutineAuditPreset;
  fitnessAuditIgnoredSubgroups: MuscleSubgroup[];
  fitnessRoutineRecommendationMode: RoutineRecommendationMode;
  fitnessRoutineSequence: number[];
  fitnessRoutineSequenceSkipPolicy: RoutineSequenceSkipPolicy;
  fitnessHeatmapYear: number | null;
  coachViewPeriod: CoachPeriod;
  coachViewPreset: CoachPresetId;
  coachViewTrendWindow: CoachTrendWindow;
  coachViewAutonomicMetric: CoachAutonomicMetric;
  coachViewLoadMetric: CoachLoadMetric;
  coachViewEnergyBar: CoachEnergyBarMetric;
  coachViewMonthCalendarOpen: boolean;
}

function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 6) return '••••••';
  return `${secret.slice(0, 3)}••••${secret.slice(-3)}`;
}

export class SettingsService {
  private cachedInternal: InternalSettings | null = null;

  constructor(
    private readonly db: DrizzleDb,
    private readonly config: AppConfig
  ) {}

  invalidateCache(): void {
    this.cachedInternal = null;
  }

  getRaw(key: string): string | null {
    const row = this.db.select().from(appSettings).where(eq(appSettings.key, key)).get();
    return row ? row.value : null;
  }

  setRaw(key: string, value: string): void {
    const ts = nowUnix();
    this.db
      .insert(appSettings)
      .values({ key, value, updatedAt: ts })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value, updatedAt: ts },
      })
      .run();
    this.cachedInternal = null;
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
    if (this.cachedInternal) {
      return this.cachedInternal;
    }
    const allRows = this.db.select().from(appSettings).all();
    const rawMap = new Map(allRows.map((r) => [r.key, r.value]));
    const get = (key: string): string | null => rawMap.get(key) ?? null;

    const googleHealthClientId = get(SETTING_KEYS.GOOGLE_HEALTH_CLIENT_ID) ?? '';
    const googleHealthClientSecret = get(SETTING_KEYS.GOOGLE_HEALTH_CLIENT_SECRET) ?? '';
    const googleHealthRedirectUri =
      get(SETTING_KEYS.GOOGLE_HEALTH_REDIRECT_URI) || DEFAULT_GOOGLE_HEALTH_REDIRECT_URI;
    const googleHealthRefreshToken = get(SETTING_KEYS.GOOGLE_HEALTH_REFRESH_TOKEN) ?? '';
    const googleHealthAccessToken = get(SETTING_KEYS.GOOGLE_HEALTH_ACCESS_TOKEN) ?? '';
    const googleHealthTokenExpiresAt = Number(
      get(SETTING_KEYS.GOOGLE_HEALTH_TOKEN_EXPIRES_AT) ?? 0
    );
    const scopesRaw = get(SETTING_KEYS.GOOGLE_HEALTH_GRANTED_SCOPES) ?? '';
    const googleHealthGrantedScopes = scopesRaw
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const healthWebhookToken = get(SETTING_KEYS.HEALTH_WEBHOOK_TOKEN) ?? '';
    const rawHealthModuleEnabled = get(SETTING_KEYS.HEALTH_MODULE_ENABLED);
    const healthModuleEnabled =
      rawHealthModuleEnabled !== null
        ? rawHealthModuleEnabled === '1'
        : Boolean(
            googleHealthRefreshToken ||
              googleHealthAccessToken ||
              googleHealthClientId ||
              healthWebhookToken
          );
    const externalApiToken = get(SETTING_KEYS.EXTERNAL_API_TOKEN) ?? '';

    const coachEnabled = get(SETTING_KEYS.COACH_ENABLED) === '1';
    const coachAutoNightly = get(SETTING_KEYS.COACH_AUTO_NIGHTLY) === '1';
    const rawFallbackTime = (get(SETTING_KEYS.COACH_FALLBACK_TIME) ?? '').trim();
    const coachFallbackTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rawFallbackTime)
      ? rawFallbackTime
      : DEFAULT_COACH_FALLBACK_TIME;
    const coachEveningEnabled = get(SETTING_KEYS.COACH_EVENING_ENABLED) !== '0';
    const rawEveningTime = (get(SETTING_KEYS.COACH_EVENING_TIME) ?? '').trim();
    const coachEveningTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rawEveningTime)
      ? rawEveningTime
      : DEFAULT_COACH_EVENING_TIME;
    const ntfyEnabled = get(SETTING_KEYS.NTFY_ENABLED) === '1';
    const ntfyBaseUrl = (get(SETTING_KEYS.NTFY_BASE_URL) ?? DEFAULT_NTFY_BASE_URL)
      .trim()
      .replace(/\/+$/, '');
    const ntfyTopic = (get(SETTING_KEYS.NTFY_TOPIC) ?? DEFAULT_NTFY_TOPIC)
      .trim()
      .replace(/^\/+|\/+$/g, '');
    const ntfyToken = (get(SETTING_KEYS.NTFY_TOKEN) ?? '').trim();
    const ntfyClickUrl = (get(SETTING_KEYS.NTFY_CLICK_URL) ?? DEFAULT_NTFY_CLICK_URL).trim();
    const trazaMusicBaseUrl = (
      get(SETTING_KEYS.TRAZA_MUSIC_BASE_URL) ??
      this.config.initialTrazaMusicBaseUrl ??
      DEFAULT_TRAZA_MUSIC_BASE_URL
    )
      .trim()
      .replace(/\/+$/, '');
    const trazaMusicToken = (
      get(SETTING_KEYS.TRAZA_MUSIC_TOKEN) ??
      this.config.initialTrazaMusicToken ??
      ''
    ).trim();
    const rawTrazaEnabled = get(SETTING_KEYS.TRAZA_MUSIC_ENABLED);
    const trazaMusicEnabled =
      rawTrazaEnabled === null ? Boolean(trazaMusicToken) : rawTrazaEnabled === '1';
    const hevyApiKey = (get(SETTING_KEYS.HEVY_API_KEY) ?? '').trim();
    const rawHevyEnabled = get(SETTING_KEYS.HEVY_ENABLED);
    const hevyEnabled = rawHevyEnabled === null ? false : rawHevyEnabled === '1';
    const rawHevyAutoSync = get(SETTING_KEYS.HEVY_AUTO_SYNC_WORKOUTS);
    const hevyAutoSyncWorkouts = rawHevyAutoSync === null ? true : rawHevyAutoSync !== '0';
    const cartoApiKey = (get(SETTING_KEYS.CARTO_API_KEY) ?? '').trim();
    const rawReverseGeocode = get(SETTING_KEYS.REVERSE_GEOCODE_ENABLED);
    const reverseGeocodeEnabled = rawReverseGeocode === null ? true : rawReverseGeocode !== '0';
    const rawCadenceTimer = get(SETTING_KEYS.WORKOUT_CADENCE_TIMER_ENABLED);
    const workoutCadenceTimerEnabled = rawCadenceTimer === null ? true : rawCadenceTimer !== '0';
    const coachDiagnosticsMode = get(SETTING_KEYS.COACH_DIAGNOSTICS_MODE) === '1';
    const perimeterReminderEnabled = get(SETTING_KEYS.PERIMETER_REMINDER_ENABLED) === '1';
    const intervalRaw = Number(
      get(SETTING_KEYS.PERIMETER_REMINDER_INTERVAL_DAYS) ?? DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS
    );
    const perimeterReminderIntervalDays =
      Number.isInteger(intervalRaw) && intervalRaw >= 7 && intervalRaw <= 60
        ? intervalRaw
        : DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS;
    const rawEveTime = (get(SETTING_KEYS.PERIMETER_REMINDER_EVE_TIME) ?? '').trim();
    const perimeterReminderEveTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rawEveTime)
      ? rawEveTime
      : DEFAULT_PERIMETER_REMINDER_EVE_TIME;
    const rawDayTime = (get(SETTING_KEYS.PERIMETER_REMINDER_DAY_TIME) ?? '').trim();
    const perimeterReminderDayTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rawDayTime)
      ? rawDayTime
      : DEFAULT_PERIMETER_REMINDER_DAY_TIME;
    const rawPerimeterNext = (get(SETTING_KEYS.PERIMETER_REMINDER_NEXT_DATE) ?? '').trim();
    const perimeterReminderNextDate =
      /^\d{4}-\d{2}-\d{2}$/.test(rawPerimeterNext) && isValidIsoCalendarDate(rawPerimeterNext)
        ? rawPerimeterNext
        : null;
    const llmBaseUrl = (
      get(SETTING_KEYS.LLM_BASE_URL) ??
      this.config.initialLlmBaseUrl ??
      DEFAULT_LLM_BASE_URL
    ).replace(/\/+$/, '');
    const llmAltBaseUrl = (get(SETTING_KEYS.LLM_ALT_BASE_URL) ?? '').trim().replace(/\/+$/, '');
    const rawActive = get(SETTING_KEYS.LLM_ACTIVE_SERVER);
    const llmActiveServer: 'primary' | 'alt' =
      rawActive === 'alt' && llmAltBaseUrl ? 'alt' : 'primary';
    const rawStrategy = get(SETTING_KEYS.COACH_STRATEGY) || DEFAULT_COACH_STRATEGY;
    const coachStrategy = LEGACY_STRATEGIES.has(rawStrategy) ? DEFAULT_COACH_STRATEGY : rawStrategy;
    const defaultModel = this.config.initialLlmModel || DEFAULT_COACH_MODEL;
    const coachModelSpecialist = get(SETTING_KEYS.COACH_MODEL_SPECIALIST) || defaultModel;
    const coachModelSynth = get(SETTING_KEYS.COACH_MODEL_SYNTH) || defaultModel;
    const coachModelCritic = get(SETTING_KEYS.COACH_MODEL_CRITIC) || defaultModel;
    const coachModelEmbedding =
      get(SETTING_KEYS.COACH_MODEL_EMBEDDING) || DEFAULT_COACH_EMBEDDING_MODEL;
    const maxRoundsRaw = Number(
      get(SETTING_KEYS.COACH_MAX_TOOL_ROUNDS) ?? DEFAULT_COACH_MAX_TOOL_ROUNDS
    );
    const coachMaxToolRounds =
      Number.isInteger(maxRoundsRaw) && maxRoundsRaw >= 2 && maxRoundsRaw <= 10
        ? maxRoundsRaw
        : DEFAULT_COACH_MAX_TOOL_ROUNDS;

    const runHourRaw = Number(get(SETTING_KEYS.COACH_RUN_HOUR) ?? 3);
    const coachRunHour =
      Number.isInteger(runHourRaw) && runHourRaw >= 0 && runHourRaw <= 23 ? runHourRaw : 3;

    const sleepGoalRaw = Number(get(SETTING_KEYS.COACH_GOAL_SLEEP_MINUTES) ?? 450);
    const coachGoalSleepMinutes =
      Number.isFinite(sleepGoalRaw) && sleepGoalRaw >= 180 && sleepGoalRaw <= 840
        ? Math.round(sleepGoalRaw)
        : 450;

    const weeklyStepsRawStr = get(SETTING_KEYS.COACH_GOAL_STEPS_WEEKLY);
    const weeklyStepsRaw = weeklyStepsRawStr ? Number(weeklyStepsRawStr) : NaN;
    const legacyStepsRawStr = get(SETTING_KEYS.COACH_GOAL_STEPS);
    const legacyStepsRaw = legacyStepsRawStr ? Number(legacyStepsRawStr) : NaN;
    const coachGoalStepsWeekly =
      Number.isFinite(weeklyStepsRaw) && weeklyStepsRaw >= 3500 && weeklyStepsRaw <= 700_000
        ? Math.round(weeklyStepsRaw)
        : Number.isFinite(legacyStepsRaw) && legacyStepsRaw >= 500 && legacyStepsRaw <= 100_000
          ? Math.round(legacyStepsRaw * 7)
          : 56_000;

    const weightRawStr = get(SETTING_KEYS.COACH_GOAL_WEIGHT_KG);
    const weightGoalRaw = weightRawStr ? Number(weightRawStr) : NaN;
    const coachGoalWeightKg =
      Number.isFinite(weightGoalRaw) && weightGoalRaw >= 20 && weightGoalRaw <= 300
        ? weightGoalRaw
        : null;

    const birthRaw = (get(SETTING_KEYS.PROFILE_BIRTH_DATE) ?? '').trim();
    const profileBirthDate =
      /^\d{4}-\d{2}-\d{2}$/.test(birthRaw) && isValidIsoCalendarDate(birthRaw)
        ? birthRaw
        : null;

    const sexRaw = (get(SETTING_KEYS.PROFILE_SEX) ?? '').trim();
    const profileSex: BiologicalSex | null =
      sexRaw === 'male' || sexRaw === 'female' || sexRaw === 'other' ? sexRaw : null;

    const heightRawStr = get(SETTING_KEYS.PROFILE_HEIGHT_CM);
    const heightRaw = heightRawStr ? Number(heightRawStr) : NaN;
    const profileHeightCm =
      Number.isFinite(heightRaw) && heightRaw >= 80 && heightRaw <= 250
        ? Math.round(heightRaw * 10) / 10
        : null;

    const fitnessBannerSlots = parseBannerSlots(get(SETTING_KEYS.FITNESS_BANNER_SLOTS));
    const weeklyGoalRawStr = get(SETTING_KEYS.FITNESS_WEEKLY_GOAL);
    const weeklyGoalRaw = weeklyGoalRawStr ? Number(weeklyGoalRawStr) : NaN;
    const fitnessWeeklyWorkoutGoal =
      Number.isInteger(weeklyGoalRaw) && weeklyGoalRaw >= 1 && weeklyGoalRaw <= 14
        ? weeklyGoalRaw
        : DEFAULT_WEEKLY_WORKOUT_GOAL;

    const sortByParsed = routineSortBySchema.safeParse(get(SETTING_KEYS.FITNESS_ROUTINE_SORT_BY));
    const fitnessRoutineSortBy: RoutineSortBy = sortByParsed.success
      ? sortByParsed.data
      : DEFAULT_FITNESS_ROUTINE_SORT_BY;

    const sortDirParsed = routineSortDirectionSchema.safeParse(
      get(SETTING_KEYS.FITNESS_ROUTINE_SORT_DIRECTION)
    );
    const fitnessRoutineSortDirection: RoutineSortDirection = sortDirParsed.success
      ? sortDirParsed.data
      : DEFAULT_FITNESS_ROUTINE_SORT_DIRECTION;

    const auditPresetParsed = routineAuditPresetSchema.safeParse(
      get(SETTING_KEYS.FITNESS_ROUTINE_AUDIT_PRESET)
    );
    const fitnessRoutineAuditPreset: RoutineAuditPreset = auditPresetParsed.success
      ? auditPresetParsed.data
      : DEFAULT_FITNESS_ROUTINE_AUDIT_PRESET;

    const fitnessAuditIgnoredSubgroups = parseIgnoredSubgroups(
      get(SETTING_KEYS.FITNESS_AUDIT_IGNORED_SUBGROUPS)
    );

    const recModeParsed = routineRecommendationModeSchema.safeParse(
      get(SETTING_KEYS.FITNESS_ROUTINE_RECOMMENDATION_MODE)
    );
    const fitnessRoutineRecommendationMode: RoutineRecommendationMode = recModeParsed.success
      ? recModeParsed.data
      : DEFAULT_FITNESS_ROUTINE_RECOMMENDATION_MODE;

    const fitnessRoutineSequence = parseRoutineSequence(get(SETTING_KEYS.FITNESS_ROUTINE_SEQUENCE));

    const skipPolicyParsed = routineSequenceSkipPolicySchema.safeParse(
      get(SETTING_KEYS.FITNESS_ROUTINE_SEQUENCE_SKIP_POLICY)
    );
    const fitnessRoutineSequenceSkipPolicy: RoutineSequenceSkipPolicy = skipPolicyParsed.success
      ? skipPolicyParsed.data
      : DEFAULT_FITNESS_ROUTINE_SEQUENCE_SKIP_POLICY;

    const heatmapYearRaw = (get(SETTING_KEYS.FITNESS_HEATMAP_YEAR) ?? '').trim();
    const heatmapYearNum = /^\d{4}$/.test(heatmapYearRaw) ? Number(heatmapYearRaw) : NaN;
    const fitnessHeatmapYear =
      Number.isInteger(heatmapYearNum) && heatmapYearNum >= 2000 && heatmapYearNum <= 2100
        ? heatmapYearNum
        : DEFAULT_FITNESS_HEATMAP_YEAR;

    const coachPeriodParsed = coachPeriodSchema.safeParse(get(SETTING_KEYS.COACH_VIEW_PERIOD));
    const coachViewPeriod: CoachPeriod = coachPeriodParsed.success
      ? coachPeriodParsed.data
      : DEFAULT_COACH_VIEW_PERIOD;

    const coachPresetParsed = coachPresetIdSchema.safeParse(get(SETTING_KEYS.COACH_VIEW_PRESET));
    const coachViewPreset: CoachPresetId = coachPresetParsed.success
      ? coachPresetParsed.data
      : DEFAULT_COACH_VIEW_PRESET;

    const coachTrendParsed = coachTrendWindowSchema.safeParse(
      get(SETTING_KEYS.COACH_VIEW_TREND_WINDOW)
    );
    const coachViewTrendWindow: CoachTrendWindow = coachTrendParsed.success
      ? coachTrendParsed.data
      : DEFAULT_COACH_VIEW_TREND_WINDOW;

    const coachAutonomicParsed = coachAutonomicMetricSchema.safeParse(
      get(SETTING_KEYS.COACH_VIEW_AUTONOMIC_METRIC)
    );
    const coachViewAutonomicMetric: CoachAutonomicMetric = coachAutonomicParsed.success
      ? coachAutonomicParsed.data
      : DEFAULT_COACH_VIEW_AUTONOMIC_METRIC;

    const coachLoadParsed = coachLoadMetricSchema.safeParse(
      get(SETTING_KEYS.COACH_VIEW_LOAD_METRIC)
    );
    const coachViewLoadMetric: CoachLoadMetric = coachLoadParsed.success
      ? coachLoadParsed.data
      : DEFAULT_COACH_VIEW_LOAD_METRIC;

    const coachEnergyParsed = coachEnergyBarMetricSchema.safeParse(
      get(SETTING_KEYS.COACH_VIEW_ENERGY_BAR)
    );
    const coachViewEnergyBar: CoachEnergyBarMetric = coachEnergyParsed.success
      ? coachEnergyParsed.data
      : DEFAULT_COACH_VIEW_ENERGY_BAR;

    const rawMonthCal = get(SETTING_KEYS.COACH_VIEW_MONTH_CALENDAR_OPEN);
    const coachViewMonthCalendarOpen =
      rawMonthCal === null ? DEFAULT_COACH_VIEW_MONTH_CALENDAR_OPEN : rawMonthCal !== '0';

    const locale: AppLocale = normalizeAppLocale(get(SETTING_KEYS.LOCALE)) ?? DEFAULT_LOCALE;
    const dateFormat: AppDateFormat =
      normalizeAppDateFormat(get(SETTING_KEYS.DATE_FORMAT)) ?? DEFAULT_DATE_FORMAT;
    const timeFormat: AppTimeFormat =
      normalizeAppTimeFormat(get(SETTING_KEYS.TIME_FORMAT)) ?? DEFAULT_TIME_FORMAT;

    const result: InternalSettings = {
      username: this.config.username,
      locale,
      dateFormat,
      timeFormat,
      healthModuleEnabled,
      googleHealthClientId,
      googleHealthClientSecret,
      googleHealthRedirectUri,
      googleHealthRefreshToken,
      googleHealthAccessToken,
      googleHealthTokenExpiresAt: Number.isFinite(googleHealthTokenExpiresAt)
        ? googleHealthTokenExpiresAt
        : 0,
      googleHealthGrantedScopes,
      healthWebhookToken,
      externalApiToken,
      coachEnabled,
      coachAutoNightly,
      coachFallbackTime,
      coachEveningEnabled,
      coachEveningTime,
      ntfyEnabled,
      ntfyBaseUrl,
      ntfyTopic,
      ntfyToken,
      ntfyClickUrl,
      trazaMusicEnabled,
      trazaMusicBaseUrl,
      trazaMusicToken,
      hevyEnabled,
      hevyApiKey,
      hevyAutoSyncWorkouts,
      cartoApiKey,
      perimeterReminderEnabled,
      perimeterReminderIntervalDays,
      perimeterReminderEveTime,
      perimeterReminderDayTime,
      perimeterReminderNextDate,
      llmBaseUrl,
      llmAltBaseUrl,
      llmActiveServer,
      coachStrategy,
      coachModelSpecialist,
      coachModelSynth,
      coachModelCritic,
      coachModelEmbedding,
      coachMaxToolRounds,
      coachRunHour,
      coachGoalSleepMinutes,
      coachGoalStepsWeekly,
      coachGoalWeightKg,
      profileBirthDate,
      profileSex,
      profileHeightCm,
      fitnessBannerSlots,
      fitnessWeeklyWorkoutGoal,
      fitnessRoutineSortBy,
      fitnessRoutineSortDirection,
      fitnessRoutineAuditPreset,
      fitnessAuditIgnoredSubgroups,
      fitnessRoutineRecommendationMode,
      fitnessRoutineSequence,
      fitnessRoutineSequenceSkipPolicy,
      fitnessHeatmapYear,
      coachViewPeriod,
      coachViewPreset,
      coachViewTrendWindow,
      coachViewAutonomicMetric,
      coachViewLoadMetric,
      coachViewEnergyBar,
      coachViewMonthCalendarOpen,
      reverseGeocodeEnabled,
      workoutCadenceTimerEnabled,
      coachDiagnosticsMode,
    };
    this.cachedInternal = result;
    return result;
  }

  getPublicSettings(): SettingsDTO {
    const s = this.getInternal();
    return {
      username: this.config.username,
      locale: s.locale,
      dateFormat: s.dateFormat,
      timeFormat: s.timeFormat,
      healthModuleEnabled: s.healthModuleEnabled,
      googleHealthClientId: s.googleHealthClientId,
      googleHealthClientSecretConfigured: Boolean(s.googleHealthClientSecret),
      googleHealthClientSecretMasked: maskSecret(s.googleHealthClientSecret),
      googleHealthRedirectUri: s.googleHealthRedirectUri,
      googleHealthConnected: Boolean(s.googleHealthRefreshToken || s.googleHealthAccessToken),
      googleHealthGrantedScopes: s.googleHealthGrantedScopes,
      healthWebhookTokenConfigured: Boolean(s.healthWebhookToken),
      healthWebhookTokenMasked: maskSecret(s.healthWebhookToken),
      externalApiTokenConfigured: Boolean(s.externalApiToken),
      externalApiTokenMasked: maskSecret(s.externalApiToken),
      coachEnabled: s.coachEnabled,
      coachAutoNightly: s.coachAutoNightly,
      coachFallbackTime: s.coachFallbackTime,
      coachEveningEnabled: s.coachEveningEnabled,
      coachEveningTime: s.coachEveningTime,
      ntfyEnabled: s.ntfyEnabled,
      ntfyBaseUrl: s.ntfyBaseUrl,
      ntfyTopic: s.ntfyTopic,
      ntfyTokenConfigured: Boolean(s.ntfyToken),
      ntfyTokenMasked: maskSecret(s.ntfyToken),
      ntfyClickUrl: s.ntfyClickUrl,
      trazaMusicEnabled: s.trazaMusicEnabled,
      trazaMusicBaseUrl: s.trazaMusicBaseUrl,
      trazaMusicTokenConfigured: Boolean(s.trazaMusicToken),
      trazaMusicTokenMasked: maskSecret(s.trazaMusicToken),
      hevyEnabled: s.hevyEnabled,
      hevyApiKeyConfigured: Boolean(s.hevyApiKey),
      hevyApiKeyMasked: maskSecret(s.hevyApiKey),
      hevyAutoSyncWorkouts: s.hevyAutoSyncWorkouts,
      cartoApiKey: s.cartoApiKey,
      reverseGeocodeEnabled: s.reverseGeocodeEnabled,
      workoutCadenceTimerEnabled: s.workoutCadenceTimerEnabled,
      coachDiagnosticsMode: s.coachDiagnosticsMode,
      perimeterReminderEnabled: s.perimeterReminderEnabled,
      perimeterReminderIntervalDays: s.perimeterReminderIntervalDays,
      perimeterReminderEveTime: s.perimeterReminderEveTime,
      perimeterReminderDayTime: s.perimeterReminderDayTime,
      perimeterReminderNextDate: s.perimeterReminderNextDate,
      llmBaseUrl: s.llmBaseUrl,
      llmAltBaseUrl: s.llmAltBaseUrl,
      llmActiveServer: s.llmActiveServer,
      coachStrategy: s.coachStrategy,
      coachModelSpecialist: s.coachModelSpecialist,
      coachModelSynth: s.coachModelSynth,
      coachModelCritic: s.coachModelCritic,
      coachModelEmbedding: s.coachModelEmbedding,
      coachMaxToolRounds: s.coachMaxToolRounds,
      coachRunHour: s.coachRunHour,
      coachGoalSleepMinutes: s.coachGoalSleepMinutes,
      coachGoalStepsWeekly: s.coachGoalStepsWeekly,
      coachGoalWeightKg: s.coachGoalWeightKg,
      profileBirthDate: s.profileBirthDate,
      profileSex: s.profileSex,
      profileHeightCm: s.profileHeightCm,
      fitnessBannerSlots: s.fitnessBannerSlots,
      fitnessWeeklyWorkoutGoal: s.fitnessWeeklyWorkoutGoal,
      fitnessRoutineSortBy: s.fitnessRoutineSortBy,
      fitnessRoutineSortDirection: s.fitnessRoutineSortDirection,
      fitnessRoutineAuditPreset: s.fitnessRoutineAuditPreset,
      fitnessAuditIgnoredSubgroups: s.fitnessAuditIgnoredSubgroups,
      fitnessRoutineRecommendationMode: s.fitnessRoutineRecommendationMode,
      fitnessRoutineSequence: s.fitnessRoutineSequence,
      fitnessRoutineSequenceSkipPolicy: s.fitnessRoutineSequenceSkipPolicy,
      fitnessHeatmapYear: s.fitnessHeatmapYear,
      coachViewPeriod: s.coachViewPeriod,
      coachViewPreset: s.coachViewPreset,
      coachViewTrendWindow: s.coachViewTrendWindow,
      coachViewAutonomicMetric: s.coachViewAutonomicMetric,
      coachViewLoadMetric: s.coachViewLoadMetric,
      coachViewEnergyBar: s.coachViewEnergyBar,
      coachViewMonthCalendarOpen: s.coachViewMonthCalendarOpen,
    };
  }

  update(patch: {
    locale?: AppLocale;
    dateFormat?: AppDateFormat;
    timeFormat?: AppTimeFormat;
    healthModuleEnabled?: boolean;
    googleHealthClientId?: string;
    googleHealthClientSecret?: string | null;
    googleHealthRedirectUri?: string;
    coachEnabled?: boolean;
    coachAutoNightly?: boolean;
    coachFallbackTime?: string;
    coachEveningEnabled?: boolean;
    coachEveningTime?: string;
    ntfyEnabled?: boolean;
    ntfyBaseUrl?: string;
    ntfyTopic?: string;
    ntfyToken?: string | null;
    ntfyClickUrl?: string;
    trazaMusicEnabled?: boolean;
    trazaMusicBaseUrl?: string;
    trazaMusicToken?: string | null;
    hevyEnabled?: boolean;
    hevyApiKey?: string | null;
    hevyAutoSyncWorkouts?: boolean;
    cartoApiKey?: string | null;
    reverseGeocodeEnabled?: boolean;
    workoutCadenceTimerEnabled?: boolean;
    coachDiagnosticsMode?: boolean;
    perimeterReminderEnabled?: boolean;
    perimeterReminderIntervalDays?: number;
    perimeterReminderEveTime?: string;
    perimeterReminderDayTime?: string;
    perimeterReminderNextDate?: string | null;
    llmBaseUrl?: string;
    llmAltBaseUrl?: string;
    llmActiveServer?: 'primary' | 'alt';
    coachStrategy?: string;
    coachModelSpecialist?: string;
    coachModelSynth?: string;
    coachModelCritic?: string;
    coachModelEmbedding?: string;
    coachMaxToolRounds?: number;
    coachRunHour?: number;
    coachGoalSleepMinutes?: number;
    coachGoalStepsWeekly?: number;
    coachGoalSteps?: number;
    coachGoalWeightKg?: number | null;
    profileBirthDate?: string | null;
    profileSex?: BiologicalSex | null;
    profileHeightCm?: number | null;
    fitnessBannerSlots?: BannerWidgetId[];
    fitnessWeeklyWorkoutGoal?: number;
    fitnessRoutineSortBy?: RoutineSortBy;
    fitnessRoutineSortDirection?: RoutineSortDirection;
    fitnessRoutineAuditPreset?: RoutineAuditPreset;
    fitnessAuditIgnoredSubgroups?: MuscleSubgroup[];
    fitnessRoutineRecommendationMode?: RoutineRecommendationMode;
    fitnessRoutineSequence?: number[];
    fitnessRoutineSequenceSkipPolicy?: RoutineSequenceSkipPolicy;
    fitnessHeatmapYear?: number | null;
    coachViewPeriod?: CoachPeriod;
    coachViewPreset?: CoachPresetId;
    coachViewTrendWindow?: CoachTrendWindow;
    coachViewAutonomicMetric?: CoachAutonomicMetric;
    coachViewLoadMetric?: CoachLoadMetric;
    coachViewEnergyBar?: CoachEnergyBarMetric;
    coachViewMonthCalendarOpen?: boolean;
  }): SettingsDTO {
    this.db.transaction(() => {
      if (patch.locale !== undefined) {
        this.setRaw(SETTING_KEYS.LOCALE, patch.locale);
      }
      if (patch.dateFormat !== undefined) {
        this.setRaw(SETTING_KEYS.DATE_FORMAT, patch.dateFormat);
      }
      if (patch.timeFormat !== undefined) {
        this.setRaw(SETTING_KEYS.TIME_FORMAT, patch.timeFormat);
      }
      if (patch.healthModuleEnabled !== undefined) {
        this.setRaw(SETTING_KEYS.HEALTH_MODULE_ENABLED, patch.healthModuleEnabled ? '1' : '0');
      }
      if (patch.googleHealthClientId !== undefined) {
        this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_CLIENT_ID, patch.googleHealthClientId.trim());
      }
      if (patch.googleHealthClientSecret !== undefined) {
        if (patch.googleHealthClientSecret === null) {
          this.setRaw(SETTING_KEYS.GOOGLE_HEALTH_CLIENT_SECRET, '');
        } else if (patch.googleHealthClientSecret.trim() !== '') {
          this.setRaw(
            SETTING_KEYS.GOOGLE_HEALTH_CLIENT_SECRET,
            patch.googleHealthClientSecret.trim()
          );
        }
      }
    if (patch.googleHealthRedirectUri !== undefined) {
      this.setRaw(
        SETTING_KEYS.GOOGLE_HEALTH_REDIRECT_URI,
        patch.googleHealthRedirectUri.trim() || DEFAULT_GOOGLE_HEALTH_REDIRECT_URI
      );
    }
    if (patch.coachEnabled !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_ENABLED, patch.coachEnabled ? '1' : '0');
    }
    if (patch.coachAutoNightly !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_AUTO_NIGHTLY, patch.coachAutoNightly ? '1' : '0');
    }
    if (patch.coachFallbackTime !== undefined) {
      this.setRaw(
        SETTING_KEYS.COACH_FALLBACK_TIME,
        patch.coachFallbackTime.trim() || DEFAULT_COACH_FALLBACK_TIME
      );
    }
    if (patch.coachEveningEnabled !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_EVENING_ENABLED, patch.coachEveningEnabled ? '1' : '0');
    }
    if (patch.coachEveningTime !== undefined) {
      this.setRaw(
        SETTING_KEYS.COACH_EVENING_TIME,
        patch.coachEveningTime.trim() || DEFAULT_COACH_EVENING_TIME
      );
    }
    if (patch.ntfyEnabled !== undefined) {
      this.setRaw(SETTING_KEYS.NTFY_ENABLED, patch.ntfyEnabled ? '1' : '0');
    }
    if (patch.ntfyBaseUrl !== undefined) {
      const clean = patch.ntfyBaseUrl.trim().replace(/\/+$/, '');
      this.setRaw(SETTING_KEYS.NTFY_BASE_URL, clean || DEFAULT_NTFY_BASE_URL);
    }
    if (patch.ntfyTopic !== undefined) {
      const clean = patch.ntfyTopic.trim().replace(/^\/+|\/+$/g, '');
      this.setRaw(SETTING_KEYS.NTFY_TOPIC, clean || DEFAULT_NTFY_TOPIC);
    }
    if (patch.ntfyToken !== undefined) {
      if (patch.ntfyToken === null) {
        this.setRaw(SETTING_KEYS.NTFY_TOKEN, '');
      } else if (patch.ntfyToken.trim() !== '') {
        this.setRaw(SETTING_KEYS.NTFY_TOKEN, patch.ntfyToken.trim());
      }
    }
    if (patch.ntfyClickUrl !== undefined) {
      this.setRaw(SETTING_KEYS.NTFY_CLICK_URL, patch.ntfyClickUrl.trim());
    }
    if (patch.trazaMusicEnabled !== undefined) {
      this.setRaw(SETTING_KEYS.TRAZA_MUSIC_ENABLED, patch.trazaMusicEnabled ? '1' : '0');
    }
    if (patch.trazaMusicBaseUrl !== undefined) {
      const clean = patch.trazaMusicBaseUrl.trim().replace(/\/+$/, '');
      this.setRaw(SETTING_KEYS.TRAZA_MUSIC_BASE_URL, clean || DEFAULT_TRAZA_MUSIC_BASE_URL);
    }
    if (patch.trazaMusicToken !== undefined) {
      if (patch.trazaMusicToken === null) {
        this.setRaw(SETTING_KEYS.TRAZA_MUSIC_TOKEN, '');
      } else if (patch.trazaMusicToken.trim() !== '') {
        this.setRaw(SETTING_KEYS.TRAZA_MUSIC_TOKEN, patch.trazaMusicToken.trim());
      }
    }
    if (patch.hevyEnabled !== undefined) {
      this.setRaw(SETTING_KEYS.HEVY_ENABLED, patch.hevyEnabled ? '1' : '0');
    }
    if (patch.hevyApiKey !== undefined) {
      if (patch.hevyApiKey === null) {
        this.setRaw(SETTING_KEYS.HEVY_API_KEY, '');
        this.setRaw(SETTING_KEYS.HEVY_ACCOUNT_USERNAME, '');
        this.setRaw(SETTING_KEYS.HEVY_ACCOUNT_URL, '');
        this.setRaw(SETTING_KEYS.HEVY_ACCOUNT_IS_PRO, '');
      } else if (patch.hevyApiKey.trim() !== '') {
        this.setRaw(SETTING_KEYS.HEVY_API_KEY, patch.hevyApiKey.trim());
      }
    }
    if (patch.hevyAutoSyncWorkouts !== undefined) {
      this.setRaw(SETTING_KEYS.HEVY_AUTO_SYNC_WORKOUTS, patch.hevyAutoSyncWorkouts ? '1' : '0');
    }
    if (patch.cartoApiKey !== undefined) {
      this.setRaw(SETTING_KEYS.CARTO_API_KEY, (patch.cartoApiKey ?? '').trim());
    }
    if (patch.reverseGeocodeEnabled !== undefined) {
      this.setRaw(SETTING_KEYS.REVERSE_GEOCODE_ENABLED, patch.reverseGeocodeEnabled ? '1' : '0');
    }
    if (patch.workoutCadenceTimerEnabled !== undefined) {
      this.setRaw(
        SETTING_KEYS.WORKOUT_CADENCE_TIMER_ENABLED,
        patch.workoutCadenceTimerEnabled ? '1' : '0'
      );
    }
    if (patch.coachDiagnosticsMode !== undefined) {
      this.setRaw(
        SETTING_KEYS.COACH_DIAGNOSTICS_MODE,
        patch.coachDiagnosticsMode ? '1' : '0'
      );
    }
    if (patch.perimeterReminderEnabled !== undefined) {
      this.setRaw(SETTING_KEYS.PERIMETER_REMINDER_ENABLED, patch.perimeterReminderEnabled ? '1' : '0');
    }
    if (patch.perimeterReminderIntervalDays !== undefined) {
      this.setRaw(
        SETTING_KEYS.PERIMETER_REMINDER_INTERVAL_DAYS,
        String(patch.perimeterReminderIntervalDays)
      );
    }
    if (patch.perimeterReminderEveTime !== undefined) {
      this.setRaw(
        SETTING_KEYS.PERIMETER_REMINDER_EVE_TIME,
        patch.perimeterReminderEveTime.trim() || DEFAULT_PERIMETER_REMINDER_EVE_TIME
      );
    }
    if (patch.perimeterReminderDayTime !== undefined) {
      this.setRaw(
        SETTING_KEYS.PERIMETER_REMINDER_DAY_TIME,
        patch.perimeterReminderDayTime.trim() || DEFAULT_PERIMETER_REMINDER_DAY_TIME
      );
    }
    if (patch.perimeterReminderNextDate !== undefined) {
      this.setRaw(
        SETTING_KEYS.PERIMETER_REMINDER_NEXT_DATE,
        patch.perimeterReminderNextDate === null ? '' : patch.perimeterReminderNextDate
      );
    }
    if (patch.llmBaseUrl !== undefined) {
      const clean = patch.llmBaseUrl.trim().replace(/\/+$/, '');
      this.setRaw(SETTING_KEYS.LLM_BASE_URL, clean || DEFAULT_LLM_BASE_URL);
    }
    if (patch.llmAltBaseUrl !== undefined) {
      const clean = patch.llmAltBaseUrl.trim().replace(/\/+$/, '');
      this.setRaw(SETTING_KEYS.LLM_ALT_BASE_URL, clean);
      if (!clean && this.getRaw(SETTING_KEYS.LLM_ACTIVE_SERVER) === 'alt') {
        this.setRaw(SETTING_KEYS.LLM_ACTIVE_SERVER, 'primary');
      }
    }
    if (patch.llmActiveServer !== undefined) {
      const hasAlt = Boolean(this.getRaw(SETTING_KEYS.LLM_ALT_BASE_URL)?.trim());
      this.setRaw(
        SETTING_KEYS.LLM_ACTIVE_SERVER,
        patch.llmActiveServer === 'alt' && hasAlt ? 'alt' : 'primary'
      );
    }
    if (patch.coachStrategy !== undefined && patch.coachStrategy.trim() !== '') {
      const cleanStrategy = patch.coachStrategy.trim();
      this.setRaw(
        SETTING_KEYS.COACH_STRATEGY,
        LEGACY_STRATEGIES.has(cleanStrategy) ? DEFAULT_COACH_STRATEGY : cleanStrategy
      );
    }
    if (patch.coachModelSpecialist !== undefined && patch.coachModelSpecialist.trim() !== '') {
      this.setRaw(SETTING_KEYS.COACH_MODEL_SPECIALIST, patch.coachModelSpecialist.trim());
    }
    if (patch.coachModelSynth !== undefined && patch.coachModelSynth.trim() !== '') {
      this.setRaw(SETTING_KEYS.COACH_MODEL_SYNTH, patch.coachModelSynth.trim());
    }
    if (patch.coachModelCritic !== undefined && patch.coachModelCritic.trim() !== '') {
      this.setRaw(SETTING_KEYS.COACH_MODEL_CRITIC, patch.coachModelCritic.trim());
    }
    if (patch.coachModelEmbedding !== undefined && patch.coachModelEmbedding.trim() !== '') {
      this.setRaw(SETTING_KEYS.COACH_MODEL_EMBEDDING, patch.coachModelEmbedding.trim());
    }
    if (patch.coachMaxToolRounds !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_MAX_TOOL_ROUNDS, String(patch.coachMaxToolRounds));
    }
    if (patch.coachRunHour !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_RUN_HOUR, String(patch.coachRunHour));
    }
    if (patch.coachGoalSleepMinutes !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_GOAL_SLEEP_MINUTES, String(patch.coachGoalSleepMinutes));
    }
    if (patch.coachGoalStepsWeekly !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_GOAL_STEPS_WEEKLY, String(patch.coachGoalStepsWeekly));
    } else if (patch.coachGoalSteps !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_GOAL_STEPS_WEEKLY, String(patch.coachGoalSteps * 7));
      this.setRaw(SETTING_KEYS.COACH_GOAL_STEPS, String(patch.coachGoalSteps));
    }
    if (patch.coachGoalWeightKg !== undefined) {
      this.setRaw(
        SETTING_KEYS.COACH_GOAL_WEIGHT_KG,
        patch.coachGoalWeightKg === null ? '' : String(patch.coachGoalWeightKg)
      );
    }
    if (patch.profileBirthDate !== undefined) {
      this.setRaw(
        SETTING_KEYS.PROFILE_BIRTH_DATE,
        patch.profileBirthDate === null ? '' : patch.profileBirthDate
      );
    }
    if (patch.profileSex !== undefined) {
      this.setRaw(
        SETTING_KEYS.PROFILE_SEX,
        patch.profileSex === null ? '' : patch.profileSex
      );
    }
    if (patch.profileHeightCm !== undefined) {
      this.setRaw(
        SETTING_KEYS.PROFILE_HEIGHT_CM,
        patch.profileHeightCm === null ? '' : String(Math.round(patch.profileHeightCm * 10) / 10)
      );
    }
    if (patch.fitnessBannerSlots !== undefined) {
      this.setRaw(SETTING_KEYS.FITNESS_BANNER_SLOTS, JSON.stringify(patch.fitnessBannerSlots));
    }
    if (patch.fitnessWeeklyWorkoutGoal !== undefined) {
      this.setRaw(SETTING_KEYS.FITNESS_WEEKLY_GOAL, String(patch.fitnessWeeklyWorkoutGoal));
    }
    if (patch.fitnessRoutineSortBy !== undefined) {
      this.setRaw(SETTING_KEYS.FITNESS_ROUTINE_SORT_BY, patch.fitnessRoutineSortBy);
    }
    if (patch.fitnessRoutineSortDirection !== undefined) {
      this.setRaw(SETTING_KEYS.FITNESS_ROUTINE_SORT_DIRECTION, patch.fitnessRoutineSortDirection);
    }
    if (patch.fitnessRoutineAuditPreset !== undefined) {
      this.setRaw(SETTING_KEYS.FITNESS_ROUTINE_AUDIT_PRESET, patch.fitnessRoutineAuditPreset);
    }
    if (patch.fitnessAuditIgnoredSubgroups !== undefined) {
      const seen = new Set<MuscleSubgroup>();
      const cleaned: MuscleSubgroup[] = [];
      for (const sg of patch.fitnessAuditIgnoredSubgroups) {
        if (isValidMuscleSubgroup(sg) && !seen.has(sg)) {
          seen.add(sg);
          cleaned.push(sg);
        }
      }
      this.setRaw(SETTING_KEYS.FITNESS_AUDIT_IGNORED_SUBGROUPS, JSON.stringify(cleaned));
    }
    if (patch.fitnessRoutineRecommendationMode !== undefined) {
      this.setRaw(
        SETTING_KEYS.FITNESS_ROUTINE_RECOMMENDATION_MODE,
        patch.fitnessRoutineRecommendationMode
      );
    }
    if (patch.fitnessRoutineSequence !== undefined) {
      const seen = new Set<number>();
      const cleaned: number[] = [];
      for (const id of patch.fitnessRoutineSequence) {
        if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
          seen.add(id);
          cleaned.push(id);
          if (cleaned.length >= 21) break;
        }
      }
      this.setRaw(SETTING_KEYS.FITNESS_ROUTINE_SEQUENCE, JSON.stringify(cleaned));
    }
    if (patch.fitnessRoutineSequenceSkipPolicy !== undefined) {
      this.setRaw(
        SETTING_KEYS.FITNESS_ROUTINE_SEQUENCE_SKIP_POLICY,
        patch.fitnessRoutineSequenceSkipPolicy
      );
    }
    if (patch.fitnessHeatmapYear !== undefined) {
      this.setRaw(
        SETTING_KEYS.FITNESS_HEATMAP_YEAR,
        patch.fitnessHeatmapYear === null ? '' : String(patch.fitnessHeatmapYear)
      );
    }
    if (patch.coachViewPeriod !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_VIEW_PERIOD, patch.coachViewPeriod);
    }
    if (patch.coachViewPreset !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_VIEW_PRESET, patch.coachViewPreset);
    }
    if (patch.coachViewTrendWindow !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_VIEW_TREND_WINDOW, patch.coachViewTrendWindow);
    }
    if (patch.coachViewAutonomicMetric !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_VIEW_AUTONOMIC_METRIC, patch.coachViewAutonomicMetric);
    }
    if (patch.coachViewLoadMetric !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_VIEW_LOAD_METRIC, patch.coachViewLoadMetric);
    }
    if (patch.coachViewEnergyBar !== undefined) {
      this.setRaw(SETTING_KEYS.COACH_VIEW_ENERGY_BAR, patch.coachViewEnergyBar);
    }
    if (patch.coachViewMonthCalendarOpen !== undefined) {
      this.setRaw(
        SETTING_KEYS.COACH_VIEW_MONTH_CALENDAR_OPEN,
        patch.coachViewMonthCalendarOpen ? '1' : '0'
      );
    }
    });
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
