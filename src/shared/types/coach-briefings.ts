import type { AppLocale } from '../i18n.js';
import type {
  ClimbingColorId,
  CoachPreWorkoutDiscomfortAlertDTO,
  DailyCheckinDTO,
  RoutineRecommendationMode,
} from './common.js';
import type {
  ExerciseEquipment,
  WorkoutActivityKind,
  WorkoutHrZonesDTO,
  WorkoutPerceivedDifficulty,
} from './fitness.js';

export type CoachReadinessTrafficLight = 'green' | 'amber' | 'red';

export interface CoachMuscleFreshnessDTO {
  muscleGroup: string;
  label: string;
  effectiveSets7d: number;
  lastTrainedDateIso: string | null;
  hoursSinceLast: number | null;
  freshnessPct: number;
  status: 'fresh' | 'recovering' | 'fatigued';
  recentSecondaryFromClimbing: boolean;
}

export interface CoachExerciseTargetDTO {
  exerciseId: number;
  exerciseName: string;
  muscleGroup: string;
  lastDateIso: string | null;
  lastWeightKg: number | null;
  lastReps: number | null;
  lastEstimated1RmKg: number | null;
  lastEquipment?: ExerciseEquipment | null;
  recommendedWeightKg: number | null;
  recommendedReps: number | null;
  recommendedRir: number | null;
  progressionAction: 'push' | 'hold' | 'deload' | 'new';
  rationale: string;
}

export interface CoachPreWorkoutLlmAdviceDTO {
  headline: string;
  strategySummary: string;
  warnings: string[];
  adjustments: string[];
}

export interface CoachPreWorkoutClimbingContextDTO {
  lastDateIso: string | null;
  daysSinceLast: number | null;
  lastDurationMinutes: number | null;
  lastTotalRoutes: number;
  lastCompletedRoutes: number;
  lastBestRouteLabel: string | null;
  sessionsLast14d: number;
  climbingMusclesFreshnessPct: number;
  progressionAction: 'push' | 'hold' | 'deload' | 'new';
  recommendedMinRoutes: number;
  recommendedMaxRoutes: number;
  warmupColors: ClimbingColorId[];
  workingColors: ClimbingColorId[];
  projectColors: ClimbingColorId[];
  recommendedMaxAttempts: number;
  targetSummary: string;
  guidance: string;
}

export interface CoachDeloadSuggestionDTO {
  level: 'recommended' | 'consider';
  reasons: string[];
  daysSinceLastDeload: number | null;
}

export interface CoachPreWorkoutBriefingDTO {
  dateIso: string;
  sessionKind: 'strength' | 'indoor_climbing';
  trafficLight: CoachReadinessTrafficLight;
  trafficReason: string;
  hrvMs: number | null;
  hrvZ: number | null;
  restingHrBpm: number | null;
  restingHrZ: number | null;
  respiratoryRateBrpm?: number | null;
  respiratoryRateZ?: number | null;
  skinTempDeviationC?: number | null;
  spo2AvgPct?: number | null;
  sleepMinutes: number | null;
  acwr: number | null;
  monotony: number | null;
  recommendedRoutine: {
    id: number;
    name: string;
    color: string;
    daysSinceLast: number | null;
    reason: string;
    mode?: RoutineRecommendationMode;
    sequencePosition?: number | null;
    sequenceLength?: number | null;
    recoveredSkipped?: boolean;
    warning?: string | null;
    alternativeRoutine?: {
      id: number;
      name: string;
      color: string;
      avgFreshnessPct: number;
      reason: string;
    } | null;
  } | null;
  selectedRoutine: {
    id: number;
    name: string;
    color: string;
    daysSinceLast: number | null;
  } | null;
  muscleFreshness: CoachMuscleFreshnessDTO[];
  exerciseTargets: CoachExerciseTargetDTO[];
  deloadSuggestion?: CoachDeloadSuggestionDTO | null;
  climbingContext: CoachPreWorkoutClimbingContextDTO | null;
  dailyCheckin?: DailyCheckinDTO | null;
  discomfortAlerts?: CoachPreWorkoutDiscomfortAlertDTO[];
  carriedOverFromYesterday?: boolean;
  activePlaybookRules: Array<{
    id: number;
    title: string;
    statement: string;
    effectSize: number | null;
  }>;
  llmAdvice: CoachPreWorkoutLlmAdviceDTO | null;
  llmRunId: number | null;
  llmCached: boolean;
  llmModel: string | null;
  llmMs: number | null;
  llmLocale?: AppLocale | null;
}

export interface CoachPostWorkoutLlmDebriefDTO {
  headline: string;
  summary: string;
  highlights: string[];
  nextTimeFocus: string;
}

export interface CoachPostWorkoutCardioSummaryDTO {
  distanceMeters: number | null;
  paceSecPerKm: number | null;
  paceVsAvg90dPct: number | null;
  distanceVsAvg90dPct: number | null;
  elevationGainMeters: number | null;
  steps: number | null;
  cadenceAvgSpm: number | null;
  strideLengthMeters: number | null;
  avgHrBpm: number | null;
  maxHrBpm: number | null;
  activeZoneMinutes: number | null;
  aerobicLoadScore: number;
  cardiacDriftPct: number | null;
  routePlaceLabel: string | null;
  hasGpsTrack: boolean;
  hrZones: WorkoutHrZonesDTO | null;
}

export interface CoachPostWorkoutDebriefDTO {
  workoutId: number;
  workoutName: string;
  dateIso: string;
  durationMinutes: number;
  activityKind?: WorkoutActivityKind;
  perceivedDifficulty?: WorkoutPerceivedDifficulty | null;
  isDeload?: boolean;
  totalSets: number;
  totalVolumeKg: number;
  prCount: number;
  sessionLoadScore: number;
  intraSetFatigueDropPct: number | null;
  intraSetDropClass: 'low' | 'moderate' | 'high' | null;
  avgRir: number | null;
  volumeVsRoutineAvgPct: number | null;
  estimated1RmGains: Array<{
    exerciseId: number;
    exerciseName: string;
    current1RmKg: number;
    previousBest1RmKg: number;
    deltaKg: number;
    deltaPct: number;
  }>;
  climbingSummary?: {
    totalRoutes: number;
    completedRoutes: number;
    totalAttempts: number;
    flashCount: number;
    bestGradeLabel: string | null;
    routesVsAvgPct: number | null;
    routesBreakdown: string[];
  } | null;
  cardioSummary?: CoachPostWorkoutCardioSummaryDTO | null;
  acwrAfter: number | null;
  nextSessionSleepRecommendation: string;
  llmDebrief: CoachPostWorkoutLlmDebriefDTO | null;
  llmRunId: number | null;
  llmCached: boolean;
  llmModel: string | null;
  llmMs: number | null;
  llmLocale?: AppLocale | null;
}

export type CoachEditorialTopicId =
  | 'sleep_schedule_debt'
  | 'autonomic_fatigue'
  | 'training_plateau_volume'
  | 'load_acwr'
  | 'body_weight_trend'
  | 'discomfort_ache';

export type CoachEditorialFocusDomain =
  | 'training_performance'
  | 'assimilation_autonomic'
  | 'activity_body'
  | 'sleep_recovery'
  | 'synergies';

export interface CoachEditorialTopicDirectiveDTO {
  topic: CoachEditorialTopicId;
  topicLabel: string;
  directive: string;
}

export interface CoachEditorialGuidanceDTO {
  recommendedFocus: CoachEditorialFocusDomain;
  focusDirective: string;
  mutedChronicTopics: CoachEditorialTopicDirectiveDTO[];
  scheduledReminderTopics: CoachEditorialTopicDirectiveDTO[];
  acuteBreakoutTopics: CoachEditorialTopicId[];
  recentHeadlines: string[];
}
