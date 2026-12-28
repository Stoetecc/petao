import type {
  CoachPeriod,
  CoachPresetId,
  CoachTrendWindow,
} from './coach.js';
import type {
  MuscleGroup,
  MuscleSubgroup,
  RoutineAuditPreset,
} from './fitness.js';

import type {
  AppDateFormat,
  AppLocale,
  AppTimeFormat,
  UiRegionalPrefs,
} from '../i18n.js';
import type {
  BannerWidgetId,
  CoachAutonomicMetric,
  CoachEnergyBarMetric,
  CoachLoadMetric,
  RoutineRecommendationMode,
  RoutineSequenceSkipPolicy,
  RoutineSortBy,
  RoutineSortDirection,
} from '../schemas.js';
import type { ClimbingColorId } from '../climbing.js';
import type {
  DailyDiscomfortMap,
  DailyTagCategory,
  DailyTagColor,
  DiscomfortSeverity,
  DiscomfortZoneId,
} from '../checkins.js';

export type {
  AppDateFormat,
  AppLocale,
  AppTimeFormat,
  BannerWidgetId,
  ClimbingColorId,
  CoachAutonomicMetric,
  CoachEnergyBarMetric,
  CoachLoadMetric,
  DailyDiscomfortMap,
  DailyTagCategory,
  DailyTagColor,
  DiscomfortSeverity,
  DiscomfortZoneId,
  RoutineRecommendationMode,
  RoutineSequenceSkipPolicy,
  RoutineSortBy,
  RoutineSortDirection,
  UiRegionalPrefs,
};

export interface DailyTagDefinitionDTO {
  slug: string;
  label: string;
  category: DailyTagCategory;
  color: DailyTagColor;
  isBuiltin: boolean;
  archived: boolean;
  sortOrder: number;
}

export interface DailyCheckinDTO {
  dateIso: string;
  energyScore: number | null;
  stressScore: number | null;
  tags: string[];
  discomforts: DailyDiscomfortMap;
  notes: string | null;
  hasAnyData: boolean;
  updatedAt: number | null;
}

export interface DailyCheckinListResponseDTO {
  todayIso: string;
  items: DailyCheckinDTO[];
  tags: DailyTagDefinitionDTO[];
}

export interface CoachCheckinSummaryDTO {
  latest: DailyCheckinDTO | null;
  avgEnergy7d: number | null;
  avgStress7d: number | null;
  checkinsCount7d: number;
  checkinsCountInPeriod: number;
  topTags: Array<{ slug: string; label: string; count: number }>;
  activeDiscomforts: Array<{
    zone: DiscomfortZoneId;
    label: string;
    severity: DiscomfortSeverity;
    lastDateIso: string;
    daysInLast7d: number;
  }>;
}

export interface CoachPreWorkoutDiscomfortAlertDTO {
  zone: DiscomfortZoneId;
  label: string;
  severity: DiscomfortSeverity;
  dateIso: string;
  affectsSelectedRoutine: boolean;
  affectsClimbing: boolean;
  affectedMuscles: MuscleGroup[];
  recommendation: string;
}

export type BiologicalSex = 'male' | 'female' | 'other';

export interface AuthStatusDTO {
  authenticated: boolean;
  setupRequired: boolean;
  username: string;
  locale?: AppLocale;
  dateFormat?: AppDateFormat;
  timeFormat?: AppTimeFormat;
}

export interface SettingsDTO {
  username: string;
  locale: AppLocale;
  dateFormat: AppDateFormat;
  timeFormat: AppTimeFormat;
  healthModuleEnabled: boolean;
  googleHealthClientId: string;
  googleHealthClientSecretConfigured: boolean;
  googleHealthClientSecretMasked: string;
  googleHealthRedirectUri: string;
  googleHealthConnected: boolean;
  googleHealthGrantedScopes: string[];
  healthWebhookTokenConfigured: boolean;
  healthWebhookTokenMasked: string;
  externalApiTokenConfigured: boolean;
  externalApiTokenMasked: string;
  coachEnabled: boolean;
  coachAutoNightly: boolean;
  coachFallbackTime: string;
  coachEveningEnabled: boolean;
  coachEveningTime: string;
  ntfyEnabled: boolean;
  ntfyBaseUrl: string;
  ntfyTopic: string;
  ntfyTokenConfigured: boolean;
  ntfyTokenMasked: string;
  ntfyClickUrl: string;
  trazaMusicEnabled: boolean;
  trazaMusicBaseUrl: string;
  trazaMusicTokenConfigured: boolean;
  trazaMusicTokenMasked: string;
  hevyEnabled: boolean;
  hevyApiKeyConfigured: boolean;
  hevyApiKeyMasked: string;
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
  coachModelEmbedding?: string;
  coachMaxToolRounds?: number;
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

export interface SyncProviderStateDTO {
  provider: 'google_health';
  status: 'idle' | 'running' | 'success' | 'error';
  processed: number;
  total: number | null;
  message: string;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface SyncStatusDTO {
  googleHealth: SyncProviderStateDTO;
}

export interface BackupFileDTO {
  filename: string;
  sizeBytes: number;
  createdAt: number;
}
