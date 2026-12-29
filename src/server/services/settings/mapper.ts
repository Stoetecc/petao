import type { AppConfig } from '../../config.js';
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
} from '../../../shared/types.js';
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
} from '../../../shared/schemas.js';
import { isValidIsoCalendarDate } from '../../../shared/body-metrics.js';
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
} from '../../../shared/i18n.js';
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
  DEFAULT_PERIMETER_REMINDER_DAY_TIME,
  DEFAULT_PERIMETER_REMINDER_EVE_TIME,
  DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS,
  DEFAULT_TRAZA_MUSIC_BASE_URL,
  DEFAULT_WEEKLY_WORKOUT_GOAL,
  LEGACY_STRATEGIES,
  SETTING_KEYS,
  maskSecret,
  parseBannerSlots,
  parseIgnoredSubgroups,
  parseRoutineSequence,
  type InternalSettings,
} from './constants.js';

export function parseInternalSettings(rawMap: Map<string, string>, config: AppConfig): InternalSettings {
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
      config.initialTrazaMusicBaseUrl ??
      DEFAULT_TRAZA_MUSIC_BASE_URL
    )
      .trim()
      .replace(/\/+$/, '');
    const trazaMusicToken = (
      get(SETTING_KEYS.TRAZA_MUSIC_TOKEN) ??
      config.initialTrazaMusicToken ??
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
      config.initialLlmBaseUrl ??
      DEFAULT_LLM_BASE_URL
    ).replace(/\/+$/, '');
    const llmAltBaseUrl = (get(SETTING_KEYS.LLM_ALT_BASE_URL) ?? '').trim().replace(/\/+$/, '');
    const rawActive = get(SETTING_KEYS.LLM_ACTIVE_SERVER);
    const llmActiveServer: 'primary' | 'alt' =
      rawActive === 'alt' && llmAltBaseUrl ? 'alt' : 'primary';
    const rawStrategy = get(SETTING_KEYS.COACH_STRATEGY) || DEFAULT_COACH_STRATEGY;
    const coachStrategy = LEGACY_STRATEGIES.has(rawStrategy) ? DEFAULT_COACH_STRATEGY : rawStrategy;
    const defaultModel = config.initialLlmModel || DEFAULT_COACH_MODEL;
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
      username: config.username,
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
    return result;
  }


export function toPublicSettings(internal: InternalSettings, username: string): SettingsDTO {
    const s = internal;
    return {
      username,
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

