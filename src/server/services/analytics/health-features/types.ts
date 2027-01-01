import type {
  BiologicalSex,
  ClimbingColorId,
  CoachPostPeriodWakeupDTO,
  CoachReadinessDTO,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  MuscleSubgroup,
  WorkoutActivityKind,
  WorkoutHrZonesDTO,
  WorkoutPerceivedDifficulty,
  WorkoutSetType,
} from '../../../../shared/types.js';

export type CoachPeriod = 'day' | 'week' | 'month';

export interface CoachGoals {
  sleepMinutes: number;
  stepsWeekly: number;
  weightKg?: number | null;
}

export interface CoachProfileInput {
  birthDateIso?: string | null;
  sex?: BiologicalSex | null;
  heightCm?: number | null;
}

export interface HealthDailyRow {
  dateIso: string;
  steps: number | null;
  distanceMeters: number | null;
  activeCaloriesKcal: number | null;
  totalCaloriesKcal: number | null;
  activeMinutes: number | null;
  sleepMinutes: number | null;
  sleepDeepMinutes: number | null;
  sleepRemMinutes: number | null;
  sleepLightMinutes: number | null;
  sleepAwakeMinutes: number | null;
  sleepStartAt: string | null;
  sleepEndAt: string | null;
  sleepSessions: number | null;
  restingHrBpm: number | null;
  hrvMs: number | null;
  spo2AvgPct?: number | null;
  respiratoryRateBrpm?: number | null;
  skinTempDeviationC?: number | null;
}

export interface BodyMetricRow {
  dateIso: string;
  weightKg: number | null;
  bodyFatPct: number | null;
  muscleMassKg?: number | null;
  waistCm?: number | null;
  chestCm?: number | null;
  hipCm?: number | null;
  armCm?: number | null;
  thighCm?: number | null;
  notes?: string | null;
}

export type MetricFlag =
  | 'record_30d'
  | 'worst_30d'
  | 'goal_met'
  | 'possible_illness_or_stress'
  | 'low_spo2';

export type RecoveryMetricStats = ComparisonMetric & {
  avg7d: number | null;
  baseline30d: number | null;
  zScore30d: number | null;
};

export interface ComparisonMetric {
  current: number | null;
  previous: number | null;
  delta: number | null;
  deltaPct: number | null;
  avg4p: number | null;
  flags: MetricFlag[];
}

export interface CorrelationInsight {
  id: string;
  label: string;
  metricA: string;
  metricB: string;
  lagDays: number;
  n: number;
  rho: number;
}

export interface CoachChildSummary {
  rangeStart: string;
  rangeEnd: string;
  titular: string;
  alertas: string[];
}

export interface CoachPreviousDaySummary {
  rangeStart: string;
  titular: string;
  alertas: string[];
  sugerencias: string[];
}

export interface WorkoutSetRow {
  exerciseId: number;
  exerciseName: string;
  muscleGroup: MuscleGroup;
  secondaryMuscles?: MuscleGroup[];
  primarySubgroups?: MuscleSubgroup[];
  secondarySubgroups?: MuscleSubgroup[];
  equipment: ExerciseEquipment | null;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  loadLabel: string | null;
  setNumber: number;
  setType: WorkoutSetType;
  weightKg: number;
  reps: number;
  rir: number | null;
  isCompleted: boolean;
  isPr: boolean;
  completedAt?: number | null;
}

export interface ClimbingRouteLogRow {
  routeNumber: number;
  colors: ClimbingColorId[];
  manualGrade: string | null;
  gradeScore: number;
  displayLabel: string;
  shortBadge: string;
  attempts: number;
  isCompleted: boolean;
  isPr: boolean;
  notes?: string | null;
}

export interface WorkoutLogRow {
  id: number;
  dateIso: string;
  startedAt: number;
  durationMinutes: number;
  name: string;
  routineId?: number | null;
  routineName: string | null;
  preWorkout: boolean;
  isDeload?: boolean;
  perceivedDifficulty?: WorkoutPerceivedDifficulty | null;
  notes?: string | null;
  source?: string;
  exerciseType?: string | null;
  activityKind?: WorkoutActivityKind;
  linkedSource: string | null;
  caloriesKcal: number | null;
  avgHrBpm: number | null;
  distanceMeters?: number | null;
  paceSecPerKm?: number | null;
  elevationGainMeters?: number | null;
  steps?: number | null;
  activeZoneMinutes: number | null;
  hasGps?: boolean;
  routePlaceLabel?: string | null;
  deviceName?: string | null;
  maxHrBpm?: number | null;
  cadenceAvgSpm?: number | null;
  cardiacDriftPct?: number | null;
  hrZones?: WorkoutHrZonesDTO | null;
  sets: WorkoutSetRow[];
  climbingRoutes?: ClimbingRouteLogRow[];
}

export interface CoachRecentDayPoint {
  dateIso: string;
  steps: number | null;
  activeMin: number | null;
  sleepMin: number | null;
  bedtime: string | null;
  rhr: number | null;
  hrv: number | null;
  workoutName?: string | null;
  workoutSets?: number | null;
  preWorkout?: boolean;
}

export interface CoachLinkedTelemetrySummary {
  linkedSessionsCount: number;
  avgHrBpm: number | null;
  avgCaloriesKcal: number | null;
  avgActiveZoneMinutes: number | null;
}

export interface CoachTrainingLastWorkout {
  dateIso: string;
  name: string;
  muscleGroups: string[];
  effectiveSets: number;
  volumeKg: number;
  preWorkout: boolean;
}

export interface CoachTrainingExerciseDayItem {
  name: string;
  muscleGroup: MuscleGroup;
  equipment: ExerciseEquipment | null;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  effectiveSets: number;
  totalReps: number;
  bestWeightKg: number | null;
  bestReps: number;
  bestLoadLabel: string | null;
  estimated1RmKg: number | null;
  volumeKg: number | null;
  avgRir: number | null;
  prCount: number;
  prevDateIso: string | null;
  prevBestWeightKg: number | null;
  prevBestReps: number | null;
  prevEstimated1RmKg: number | null;
  delta1RmKg: number | null;
  delta1RmPct: number | null;
  deltaVolumeKg: number | null;
  deltaReps: number | null;
  trendStatus?: CoachTrainingExerciseTrendStatus | null;
}

export interface CoachTrainingDaySession {
  name: string;
  routineName: string | null;
  durationMin: number;
  preWorkout: boolean;
  effectiveSets: number;
  volumeKg: number;
  prCount: number;
  avgHrBpm?: number | null;
  caloriesKcal?: number | null;
  activeZoneMinutes?: number | null;
  exercises: CoachTrainingExerciseDayItem[];
}

export interface CoachTrainingSessionBrief {
  dateIso: string;
  name: string;
  durationMin: number;
  effectiveSets: number;
  volumeKg: number;
  prCount: number;
  preWorkout: boolean;
  muscleGroups: string[];
  avgHrBpm?: number | null;
  caloriesKcal?: number | null;
  activeZoneMinutes?: number | null;
}

export interface CoachTrainingMuscleGroupWeekItem {
  muscleGroup: string;
  sets: number;
  previousSets: number;
  deltaSets: number;
}

export interface CoachTrainingMuscleGroupMonthItem {
  muscleGroup: string;
  sets: number;
  avgWeeklySets: number;
}

export interface CoachTrainingTopProgression {
  name: string;
  muscleGroup: MuscleGroup;
  equipment: ExerciseEquipment | null;
  prCount: number;
  current1RmKg: number | null;
  prev1RmKg: number | null;
  delta1RmKg: number | null;
  delta1RmPct: number | null;
  bestReps: number;
  prevBestReps: number | null;
  deltaReps: number | null;
}

export interface CoachTrainingDeloadWeek {
  weekStartIso: string;
  workoutsCount: number;
  effectiveSets: number;
  volumeKg: number;
}

export type CoachTrainingExerciseTrendStatus =
  | 'progresando'
  | 'estable'
  | 'estancado'
  | 'bajon_puntual'
  | 'retroceso';

export interface CoachTrainingExerciseTrend {
  name: string;
  muscleGroup: MuscleGroup;
  equipment: ExerciseEquipment | null;
  loadMode: ExerciseLoadMode;
  sessionsCount: number;
  prCount: number;
  start1RmKg: number | null;
  latest1RmKg: number | null;
  best1RmKg: number | null;
  delta1RmKg: number | null;
  delta1RmPct: number | null;
  startBestReps: number;
  latestBestReps: number;
  bestReps: number;
  deltaReps: number;
  trend: CoachTrainingExerciseTrendStatus;
}

export interface CoachTrainingInput {
  periodWorkoutsCount: number;
  workoutsCount: ComparisonMetric;
  effectiveSets: ComparisonMetric;
  volumeKg: ComparisonMetric;
  durationMin: ComparisonMetric;
  prCount: ComparisonMetric;
  preWorkoutSessionsCount: number;
  avgRir: number | null;
  failureSetsCount: number;
  linkedTelemetry?: CoachLinkedTelemetrySummary;
  daysSinceLastWorkout: number | null;
  lastWorkout: CoachTrainingLastWorkout | null;
  sessions?: CoachTrainingDaySession[];
  sessionsBrief?: CoachTrainingSessionBrief[];
  setsByMuscleGroup?: CoachTrainingMuscleGroupWeekItem[] | CoachTrainingMuscleGroupMonthItem[];
  topProgressions?: CoachTrainingTopProgression[];
  weeklyConsistency?: {
    activeWeeksCount: number;
    totalWeeksCount: number;
    avgWorkoutsPerWeek: number;
    longestGapDays: number;
  };
  deloadOrDropWeeks?: CoachTrainingDeloadWeek[];
  exerciseTrends?: CoachTrainingExerciseTrend[];
}

export interface CoachWeekSummaryPoint {
  weekStartIso: string;
  weekEndIso: string;
  daysCount: number;
  avgSleepMin: number | null;
  avgSteps: number | null;
  totalSteps: number;
  avgActiveMin: number | null;
  avgRhr: number | null;
  avgHrv: number | null;
  weightEmaKg: number | null;
  workoutsCount: number;
  effectiveSets: number;
  volumeKg: number;
  prCount: number;
}

export interface CoachOpenHypothesisContext {
  id: number;
  text: string;
  metrics: string[];
  createdAtIso: string;
}

export interface CoachInput {
  period: CoachPeriod;
  rangeStart: string;
  rangeEnd: string;
  daysCount: number;
  goals: CoachGoals;
  profile?: {
    ageYears: number | null;
    sex: BiologicalSex | null;
    heightCm: number | null;
    bmrKcal: number | null;
    estimatedMaxHrBpm: number | null;
  };
  dataQuality: {
    daysWithAnyData: number;
    coverageByMetric: Record<string, number>;
    lowCoverageMetrics: string[];
  };
  readiness: CoachReadinessDTO;
  recovery: {
    hrvMs: RecoveryMetricStats;
    restingHrBpm: RecoveryMetricStats;
    spo2AvgPct: RecoveryMetricStats;
    respiratoryRateBrpm: RecoveryMetricStats;
    skinTempDeviationC: RecoveryMetricStats;
  };
  sleep: {
    durationMin: ComparisonMetric;
    deepPct: number | null;
    remPct: number | null;
    awakePct: number | null;
    debt7dMin: number | null;
    avgDeltaGoalMin: number | null;
    avgBedtime: string | null;
    avgWaketime: string | null;
    bedtimeStdMin: number | null;
    waketimeStdMin: number | null;
    durationStdMin: number | null;
    regularity7d: {
      avgBedtime?: string | null;
      avgWaketime?: string | null;
      bedtimeStdMin: number | null;
      waketimeStdMin: number | null;
      durationStdMin: number | null;
    };
    weekdayAvgMin: number | null;
    weekendAvgMin: number | null;
    weekendDeltaMin: number | null;
    napDays: number;
    periodSleepSessions?: number | null;
  };
  activity: {
    steps: ComparisonMetric;
    activeMinutes: ComparisonMetric;
    activeCaloriesKcal: ComparisonMetric;
    totalCaloriesKcal: ComparisonMetric;
    distanceKm: ComparisonMetric;
    acwr: {
      acute7dAvgMin: number | null;
      chronic28dAvgMin: number | null;
      ratio: number | null;
    };
    stepsWeeklyProgress: {
      goalWeeklySteps: number;
      weekStartIso: string;
      weekToDateSteps: number;
      daysElapsedInWeek: number;
      daysRemainingInWeek: number;
      pctComplete: number;
      neededPerRemainingDay: number | null;
      periodTotalSteps?: number;
      proportionalGoalSteps?: number;
      weeksMetCount?: number;
      completedWeeksCount?: number;
    };
    stepsWeeklyGoalStreakWeeks: number;
    restDays: number;
  };
  body: {
    latestWeightKg: number | null;
    latestDateIso: string | null;
    emaWeightKg: number | null;
    weeklyRateKg: number | null;
    latestBodyFatPct: number | null;
    bodyFatDeltaPct: number | null;
    measurementsCount: number;
    goalWeightKg: number | null;
    bmi?: number | null;
    goalBmi?: number | null;
    leanMassKg?: number | null;
    ffmi?: number | null;
  };
  correlations: CorrelationInsight[];
  recentDays?: CoachRecentDayPoint[];
  previousDaySummary?: CoachPreviousDaySummary;
  daysSummary?: Array<{
    dateIso: string;
    steps: number | null;
    activeMin: number | null;
    sleepMin: number | null;
    rhr: number | null;
    hrv: number | null;
    workoutName?: string | null;
    workoutSets?: number | null;
    preWorkout?: boolean;
  }>;
  weeksSummary?: CoachWeekSummaryPoint[];
  training?: CoachTrainingInput;
  hierarchyContext?: CoachChildSummary[];
  openHypotheses?: CoachOpenHypothesisContext[];
  postPeriodWakeup?: CoachPostPeriodWakeupDTO;
}

