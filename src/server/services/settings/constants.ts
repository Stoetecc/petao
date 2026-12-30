import {
  DEFAULT_LLM_BASE_URL,
  DEFAULT_NTFY_BASE_URL,
  DEFAULT_NTFY_CLICK_URL,
  DEFAULT_PERIMETER_REMINDER_DAY_TIME,
  DEFAULT_PERIMETER_REMINDER_EVE_TIME,
  DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS,
  DEFAULT_TRAZA_MUSIC_BASE_URL,
} from '../../../shared/defaults.js';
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
} from '../../../shared/types.js';
import {
  DEFAULT_DATE_FORMAT,
  DEFAULT_LOCALE,
  DEFAULT_TIME_FORMAT,
  type AppDateFormat,
  type AppLocale,
  type AppTimeFormat,
} from '../../../shared/i18n.js';
import {
  bannerWidgetIdSchema,
  type BannerWidgetId,
} from '../../../shared/schemas.js';
import { isValidMuscleSubgroup } from '../../../shared/muscle-taxonomy.js';

export {
  DEFAULT_LLM_BASE_URL,
  DEFAULT_NTFY_BASE_URL,
  DEFAULT_NTFY_CLICK_URL,
  DEFAULT_PERIMETER_REMINDER_DAY_TIME,
  DEFAULT_PERIMETER_REMINDER_EVE_TIME,
  DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS,
  DEFAULT_TRAZA_MUSIC_BASE_URL,
};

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
export const DEFAULT_FITNESS_ROUTINE_AUDIT_PRESET: RoutineAuditPreset = 'essential';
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

export function parseBannerSlots(raw: string | null): BannerWidgetId[] {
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

export function parseRoutineSequence(raw: string | null): number[] {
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

export function parseIgnoredSubgroups(raw: string | null): MuscleSubgroup[] {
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

export const DEFAULT_COACH_MODEL = 'google/gemma-4-12b-qat';
export const DEFAULT_COACH_EMBEDDING_MODEL = 'text-embedding-nomic-embed-text-v1.5';
export const DEFAULT_COACH_STRATEGY = 'investigator-v2';
export const DEFAULT_COACH_MAX_TOOL_ROUNDS = 6;
export const DEFAULT_COACH_FALLBACK_TIME = '11:30';
export const DEFAULT_COACH_EVENING_TIME = '21:00';
export const DEFAULT_NTFY_TOPIC = 'petao-coach';

export const LEGACY_STRATEGIES = new Set(['single-v1', 'specialists-v1', 'specialists-critic-v1']);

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

export function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 6) return '••••••';
  return `${secret.slice(0, 3)}••••${secret.slice(-3)}`;
}

