import { isValidIsoCalendarDate } from '../../../shared/body-metrics.js';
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
  normalizeAppDateFormat,
  normalizeAppLocale,
  normalizeAppTimeFormat,
  type AppDateFormat,
  type AppLocale,
  type AppTimeFormat,
} from '../../../shared/i18n.js';
import type { BannerWidgetId } from '../../../shared/schemas.js';
import { isValidMuscleSubgroup } from '../../../shared/muscle-taxonomy.js';
import {
  DEFAULT_COACH_EVENING_TIME,
  DEFAULT_COACH_FALLBACK_TIME,
  DEFAULT_COACH_MAX_TOOL_ROUNDS,
  DEFAULT_COACH_STRATEGY,
  DEFAULT_GOOGLE_HEALTH_REDIRECT_URI,
  DEFAULT_LLM_BASE_URL,
  DEFAULT_NTFY_BASE_URL,
  DEFAULT_NTFY_TOPIC,
  DEFAULT_PERIMETER_REMINDER_DAY_TIME,
  DEFAULT_PERIMETER_REMINDER_EVE_TIME,
  DEFAULT_TRAZA_MUSIC_BASE_URL,
  LEGACY_STRATEGIES,
  SETTING_KEYS,
} from './constants.js';

export function applySettingsPatch(
  runTx: (fn: () => void) => void,
  getRaw: (key: string) => string | null,
  setRaw: (key: string, value: string) => void,
  patch: {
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
  }): void {
    runTx(() => {
      if (patch.locale !== undefined) {
        setRaw(SETTING_KEYS.LOCALE, patch.locale);
      }
      if (patch.dateFormat !== undefined) {
        setRaw(SETTING_KEYS.DATE_FORMAT, patch.dateFormat);
      }
      if (patch.timeFormat !== undefined) {
        setRaw(SETTING_KEYS.TIME_FORMAT, patch.timeFormat);
      }
      if (patch.healthModuleEnabled !== undefined) {
        setRaw(SETTING_KEYS.HEALTH_MODULE_ENABLED, patch.healthModuleEnabled ? '1' : '0');
      }
      if (patch.googleHealthClientId !== undefined) {
        setRaw(SETTING_KEYS.GOOGLE_HEALTH_CLIENT_ID, patch.googleHealthClientId.trim());
      }
      if (patch.googleHealthClientSecret !== undefined) {
        if (patch.googleHealthClientSecret === null) {
          setRaw(SETTING_KEYS.GOOGLE_HEALTH_CLIENT_SECRET, '');
        } else if (patch.googleHealthClientSecret.trim() !== '') {
          setRaw(
            SETTING_KEYS.GOOGLE_HEALTH_CLIENT_SECRET,
            patch.googleHealthClientSecret.trim()
          );
        }
      }
    if (patch.googleHealthRedirectUri !== undefined) {
      setRaw(
        SETTING_KEYS.GOOGLE_HEALTH_REDIRECT_URI,
        patch.googleHealthRedirectUri.trim() || DEFAULT_GOOGLE_HEALTH_REDIRECT_URI
      );
    }
    if (patch.coachEnabled !== undefined) {
      setRaw(SETTING_KEYS.COACH_ENABLED, patch.coachEnabled ? '1' : '0');
    }
    if (patch.coachAutoNightly !== undefined) {
      setRaw(SETTING_KEYS.COACH_AUTO_NIGHTLY, patch.coachAutoNightly ? '1' : '0');
    }
    if (patch.coachFallbackTime !== undefined) {
      setRaw(
        SETTING_KEYS.COACH_FALLBACK_TIME,
        patch.coachFallbackTime.trim() || DEFAULT_COACH_FALLBACK_TIME
      );
    }
    if (patch.coachEveningEnabled !== undefined) {
      setRaw(SETTING_KEYS.COACH_EVENING_ENABLED, patch.coachEveningEnabled ? '1' : '0');
    }
    if (patch.coachEveningTime !== undefined) {
      setRaw(
        SETTING_KEYS.COACH_EVENING_TIME,
        patch.coachEveningTime.trim() || DEFAULT_COACH_EVENING_TIME
      );
    }
    if (patch.ntfyEnabled !== undefined) {
      setRaw(SETTING_KEYS.NTFY_ENABLED, patch.ntfyEnabled ? '1' : '0');
    }
    if (patch.ntfyBaseUrl !== undefined) {
      const clean = patch.ntfyBaseUrl.trim().replace(/\/+$/, '');
      setRaw(SETTING_KEYS.NTFY_BASE_URL, clean || DEFAULT_NTFY_BASE_URL);
    }
    if (patch.ntfyTopic !== undefined) {
      const clean = patch.ntfyTopic.trim().replace(/^\/+|\/+$/g, '');
      setRaw(SETTING_KEYS.NTFY_TOPIC, clean || DEFAULT_NTFY_TOPIC);
    }
    if (patch.ntfyToken !== undefined) {
      if (patch.ntfyToken === null) {
        setRaw(SETTING_KEYS.NTFY_TOKEN, '');
      } else if (patch.ntfyToken.trim() !== '') {
        setRaw(SETTING_KEYS.NTFY_TOKEN, patch.ntfyToken.trim());
      }
    }
    if (patch.ntfyClickUrl !== undefined) {
      setRaw(SETTING_KEYS.NTFY_CLICK_URL, patch.ntfyClickUrl.trim());
    }
    if (patch.trazaMusicEnabled !== undefined) {
      setRaw(SETTING_KEYS.TRAZA_MUSIC_ENABLED, patch.trazaMusicEnabled ? '1' : '0');
    }
    if (patch.trazaMusicBaseUrl !== undefined) {
      const clean = patch.trazaMusicBaseUrl.trim().replace(/\/+$/, '');
      setRaw(SETTING_KEYS.TRAZA_MUSIC_BASE_URL, clean || DEFAULT_TRAZA_MUSIC_BASE_URL);
    }
    if (patch.trazaMusicToken !== undefined) {
      if (patch.trazaMusicToken === null) {
        setRaw(SETTING_KEYS.TRAZA_MUSIC_TOKEN, '');
      } else if (patch.trazaMusicToken.trim() !== '') {
        setRaw(SETTING_KEYS.TRAZA_MUSIC_TOKEN, patch.trazaMusicToken.trim());
      }
    }
    if (patch.hevyEnabled !== undefined) {
      setRaw(SETTING_KEYS.HEVY_ENABLED, patch.hevyEnabled ? '1' : '0');
    }
    if (patch.hevyApiKey !== undefined) {
      if (patch.hevyApiKey === null) {
        setRaw(SETTING_KEYS.HEVY_API_KEY, '');
        setRaw(SETTING_KEYS.HEVY_ACCOUNT_USERNAME, '');
        setRaw(SETTING_KEYS.HEVY_ACCOUNT_URL, '');
        setRaw(SETTING_KEYS.HEVY_ACCOUNT_IS_PRO, '');
      } else if (patch.hevyApiKey.trim() !== '') {
        setRaw(SETTING_KEYS.HEVY_API_KEY, patch.hevyApiKey.trim());
      }
    }
    if (patch.hevyAutoSyncWorkouts !== undefined) {
      setRaw(SETTING_KEYS.HEVY_AUTO_SYNC_WORKOUTS, patch.hevyAutoSyncWorkouts ? '1' : '0');
    }
    if (patch.cartoApiKey !== undefined) {
      setRaw(SETTING_KEYS.CARTO_API_KEY, (patch.cartoApiKey ?? '').trim());
    }
    if (patch.reverseGeocodeEnabled !== undefined) {
      setRaw(SETTING_KEYS.REVERSE_GEOCODE_ENABLED, patch.reverseGeocodeEnabled ? '1' : '0');
    }
    if (patch.workoutCadenceTimerEnabled !== undefined) {
      setRaw(
        SETTING_KEYS.WORKOUT_CADENCE_TIMER_ENABLED,
        patch.workoutCadenceTimerEnabled ? '1' : '0'
      );
    }
    if (patch.coachDiagnosticsMode !== undefined) {
      setRaw(
        SETTING_KEYS.COACH_DIAGNOSTICS_MODE,
        patch.coachDiagnosticsMode ? '1' : '0'
      );
    }
    if (patch.perimeterReminderEnabled !== undefined) {
      setRaw(SETTING_KEYS.PERIMETER_REMINDER_ENABLED, patch.perimeterReminderEnabled ? '1' : '0');
    }
    if (patch.perimeterReminderIntervalDays !== undefined) {
      setRaw(
        SETTING_KEYS.PERIMETER_REMINDER_INTERVAL_DAYS,
        String(patch.perimeterReminderIntervalDays)
      );
    }
    if (patch.perimeterReminderEveTime !== undefined) {
      setRaw(
        SETTING_KEYS.PERIMETER_REMINDER_EVE_TIME,
        patch.perimeterReminderEveTime.trim() || DEFAULT_PERIMETER_REMINDER_EVE_TIME
      );
    }
    if (patch.perimeterReminderDayTime !== undefined) {
      setRaw(
        SETTING_KEYS.PERIMETER_REMINDER_DAY_TIME,
        patch.perimeterReminderDayTime.trim() || DEFAULT_PERIMETER_REMINDER_DAY_TIME
      );
    }
    if (patch.perimeterReminderNextDate !== undefined) {
      setRaw(
        SETTING_KEYS.PERIMETER_REMINDER_NEXT_DATE,
        patch.perimeterReminderNextDate === null ? '' : patch.perimeterReminderNextDate
      );
    }
    if (patch.llmBaseUrl !== undefined) {
      const clean = patch.llmBaseUrl.trim().replace(/\/+$/, '');
      setRaw(SETTING_KEYS.LLM_BASE_URL, clean || DEFAULT_LLM_BASE_URL);
    }
    if (patch.llmAltBaseUrl !== undefined) {
      const clean = patch.llmAltBaseUrl.trim().replace(/\/+$/, '');
      setRaw(SETTING_KEYS.LLM_ALT_BASE_URL, clean);
      if (!clean && getRaw(SETTING_KEYS.LLM_ACTIVE_SERVER) === 'alt') {
        setRaw(SETTING_KEYS.LLM_ACTIVE_SERVER, 'primary');
      }
    }
    if (patch.llmActiveServer !== undefined) {
      const hasAlt = Boolean(getRaw(SETTING_KEYS.LLM_ALT_BASE_URL)?.trim());
      setRaw(
        SETTING_KEYS.LLM_ACTIVE_SERVER,
        patch.llmActiveServer === 'alt' && hasAlt ? 'alt' : 'primary'
      );
    }
    if (patch.coachStrategy !== undefined && patch.coachStrategy.trim() !== '') {
      const cleanStrategy = patch.coachStrategy.trim();
      setRaw(
        SETTING_KEYS.COACH_STRATEGY,
        LEGACY_STRATEGIES.has(cleanStrategy) ? DEFAULT_COACH_STRATEGY : cleanStrategy
      );
    }
    if (patch.coachModelSpecialist !== undefined && patch.coachModelSpecialist.trim() !== '') {
      setRaw(SETTING_KEYS.COACH_MODEL_SPECIALIST, patch.coachModelSpecialist.trim());
    }
    if (patch.coachModelSynth !== undefined && patch.coachModelSynth.trim() !== '') {
      setRaw(SETTING_KEYS.COACH_MODEL_SYNTH, patch.coachModelSynth.trim());
    }
    if (patch.coachModelCritic !== undefined && patch.coachModelCritic.trim() !== '') {
      setRaw(SETTING_KEYS.COACH_MODEL_CRITIC, patch.coachModelCritic.trim());
    }
    if (patch.coachModelEmbedding !== undefined && patch.coachModelEmbedding.trim() !== '') {
      setRaw(SETTING_KEYS.COACH_MODEL_EMBEDDING, patch.coachModelEmbedding.trim());
    }
    if (patch.coachMaxToolRounds !== undefined) {
      setRaw(SETTING_KEYS.COACH_MAX_TOOL_ROUNDS, String(patch.coachMaxToolRounds));
    }
    if (patch.coachRunHour !== undefined) {
      setRaw(SETTING_KEYS.COACH_RUN_HOUR, String(patch.coachRunHour));
    }
    if (patch.coachGoalSleepMinutes !== undefined) {
      setRaw(SETTING_KEYS.COACH_GOAL_SLEEP_MINUTES, String(patch.coachGoalSleepMinutes));
    }
    if (patch.coachGoalStepsWeekly !== undefined) {
      setRaw(SETTING_KEYS.COACH_GOAL_STEPS_WEEKLY, String(patch.coachGoalStepsWeekly));
    } else if (patch.coachGoalSteps !== undefined) {
      setRaw(SETTING_KEYS.COACH_GOAL_STEPS_WEEKLY, String(patch.coachGoalSteps * 7));
      setRaw(SETTING_KEYS.COACH_GOAL_STEPS, String(patch.coachGoalSteps));
    }
    if (patch.coachGoalWeightKg !== undefined) {
      setRaw(
        SETTING_KEYS.COACH_GOAL_WEIGHT_KG,
        patch.coachGoalWeightKg === null ? '' : String(patch.coachGoalWeightKg)
      );
    }
    if (patch.profileBirthDate !== undefined) {
      setRaw(
        SETTING_KEYS.PROFILE_BIRTH_DATE,
        patch.profileBirthDate === null ? '' : patch.profileBirthDate
      );
    }
    if (patch.profileSex !== undefined) {
      setRaw(
        SETTING_KEYS.PROFILE_SEX,
        patch.profileSex === null ? '' : patch.profileSex
      );
    }
    if (patch.profileHeightCm !== undefined) {
      setRaw(
        SETTING_KEYS.PROFILE_HEIGHT_CM,
        patch.profileHeightCm === null ? '' : String(Math.round(patch.profileHeightCm * 10) / 10)
      );
    }
    if (patch.fitnessBannerSlots !== undefined) {
      setRaw(SETTING_KEYS.FITNESS_BANNER_SLOTS, JSON.stringify(patch.fitnessBannerSlots));
    }
    if (patch.fitnessWeeklyWorkoutGoal !== undefined) {
      setRaw(SETTING_KEYS.FITNESS_WEEKLY_GOAL, String(patch.fitnessWeeklyWorkoutGoal));
    }
    if (patch.fitnessRoutineSortBy !== undefined) {
      setRaw(SETTING_KEYS.FITNESS_ROUTINE_SORT_BY, patch.fitnessRoutineSortBy);
    }
    if (patch.fitnessRoutineSortDirection !== undefined) {
      setRaw(SETTING_KEYS.FITNESS_ROUTINE_SORT_DIRECTION, patch.fitnessRoutineSortDirection);
    }
    if (patch.fitnessRoutineAuditPreset !== undefined) {
      setRaw(SETTING_KEYS.FITNESS_ROUTINE_AUDIT_PRESET, patch.fitnessRoutineAuditPreset);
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
      setRaw(SETTING_KEYS.FITNESS_AUDIT_IGNORED_SUBGROUPS, JSON.stringify(cleaned));
    }
    if (patch.fitnessRoutineRecommendationMode !== undefined) {
      setRaw(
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
      setRaw(SETTING_KEYS.FITNESS_ROUTINE_SEQUENCE, JSON.stringify(cleaned));
    }
    if (patch.fitnessRoutineSequenceSkipPolicy !== undefined) {
      setRaw(
        SETTING_KEYS.FITNESS_ROUTINE_SEQUENCE_SKIP_POLICY,
        patch.fitnessRoutineSequenceSkipPolicy
      );
    }
    if (patch.fitnessHeatmapYear !== undefined) {
      setRaw(
        SETTING_KEYS.FITNESS_HEATMAP_YEAR,
        patch.fitnessHeatmapYear === null ? '' : String(patch.fitnessHeatmapYear)
      );
    }
    if (patch.coachViewPeriod !== undefined) {
      setRaw(SETTING_KEYS.COACH_VIEW_PERIOD, patch.coachViewPeriod);
    }
    if (patch.coachViewPreset !== undefined) {
      setRaw(SETTING_KEYS.COACH_VIEW_PRESET, patch.coachViewPreset);
    }
    if (patch.coachViewTrendWindow !== undefined) {
      setRaw(SETTING_KEYS.COACH_VIEW_TREND_WINDOW, patch.coachViewTrendWindow);
    }
    if (patch.coachViewAutonomicMetric !== undefined) {
      setRaw(SETTING_KEYS.COACH_VIEW_AUTONOMIC_METRIC, patch.coachViewAutonomicMetric);
    }
    if (patch.coachViewLoadMetric !== undefined) {
      setRaw(SETTING_KEYS.COACH_VIEW_LOAD_METRIC, patch.coachViewLoadMetric);
    }
    if (patch.coachViewEnergyBar !== undefined) {
      setRaw(SETTING_KEYS.COACH_VIEW_ENERGY_BAR, patch.coachViewEnergyBar);
    }
    if (patch.coachViewMonthCalendarOpen !== undefined) {
      setRaw(
        SETTING_KEYS.COACH_VIEW_MONTH_CALENDAR_OPEN,
        patch.coachViewMonthCalendarOpen ? '1' : '0'
      );
    }
    });
}

