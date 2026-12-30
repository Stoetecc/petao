import type {
  BiologicalSex,
  DailyCheckinDTO,
} from './common.js';
import type {
  BodyMetricDTO,
  ExerciseEquipment,
  FitnessWorkoutDTO,
  HealthLogSource,
  MuscleGroup,
  WorkoutActivityKind,
  WorkoutHrZonesDTO,
} from './fitness.js';

export interface HealthDailyLogDTO {
  id: number;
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
  spo2AvgPct: number | null;
  respiratoryRateBrpm: number | null;
  skinTempDeviationC: number | null;
  source: HealthLogSource;
  updatedAt: number;
}

export interface HealthTodaySummaryDTO {
  stepsToday: number | null;
  activeMinutesToday: number | null;
  activeCaloriesToday: number | null;
  sleepMinutesLastNight: number | null;
  sleepDateIso: string | null;
  restingHrBpm: number | null;
  hrvMs: number | null;
  avgSteps7d: number | null;
  avgSleepMinutes7d: number | null;
  googleHealthConnected: boolean;
}

export interface HealthOverviewDTO {
  today: HealthTodaySummaryDTO;
  logs: HealthDailyLogDTO[];
  availableYears: number[];
  heatmapYear: number | null;
  stepsHeatmap365: Array<{
    date: string;
    count: number;
    level: 0 | 1 | 2 | 3 | 4;
  }>;
}

export type HealthTelemetryWindowDays = 14 | 30 | 90 | 365;
export type HealthHeatmapMetric = 'readiness' | 'sleep' | 'hrv' | 'steps' | 'active_kcal';

export interface HealthBiometricVectorDTO {
  key: 'hrv' | 'rhr' | 'respiratory_rate' | 'skin_temp' | 'spo2' | 'sleep_debt';
  label: string;
  unit: string;
  current: number | null;
  avg7d: number | null;
  baseline30dMean: number | null;
  baseline30dSd: number | null;
  zScore: number | null;
  status: 'optimal' | 'normal' | 'watch' | 'alert' | 'no_data';
  polarity: 'higher_better' | 'lower_better' | 'neutral_zero';
}

export interface HealthTelemetrySeriesPointDTO {
  dateIso: string;
  isWeekend: boolean;
  readinessScore: number | null;
  readinessLabel: 'alta' | 'normal' | 'baja' | 'sin_datos';
  hrvMs: number | null;
  hrv7dAvg: number | null;
  hrvBaseMean: number | null;
  hrvBandRange: [number, number] | null;
  hrvZ: number | null;
  restingHrBpm: number | null;
  rhr7dAvg: number | null;
  rhrBaseMean: number | null;
  rhrBandRange: [number, number] | null;
  rhrZ: number | null;
  spo2AvgPct: number | null;
  respiratoryRateBrpm: number | null;
  respiratoryZ: number | null;
  skinTempDeviationC: number | null;
  sleepMinutes: number | null;
  sleepHours: number | null;
  deepHours: number | null;
  remHours: number | null;
  lightHours: number | null;
  awakeHours: number | null;
  sleepEfficiencyPct: number | null;
  bedtimeHHMM: string | null;
  waketimeHHMM: string | null;
  sleepSpanHours: [number, number] | null;
  steps: number | null;
  distanceKm: number | null;
  activeMinutes: number | null;
  activeCaloriesKcal: number | null;
  totalCaloriesKcal: number | null;
  preWorkout: boolean;
  workoutsCount: number;
  workoutNames: string[];
  checkin?: DailyCheckinDTO | null;
}

export interface HealthDayWorkoutSummaryDTO {
  id: number;
  name: string;
  activityKind: WorkoutActivityKind;
  durationMinutes: number;
  caloriesKcal: number | null;
  avgHrBpm: number | null;
  activeZoneMinutes: number | null;
  distanceMeters: number | null;
  paceSecPerKm: number | null;
  preWorkout: boolean;
  hasGps?: boolean;
  routePlaceLabel?: string | null;
  elevationGainMeters?: number | null;
  steps?: number | null;
  maxHrBpm?: number | null;
  hrZones?: WorkoutHrZonesDTO | null;
}

export interface HealthHeatmapDayEntryDTO {
  dateIso: string;
  readinessScore: number | null;
  readinessLevel: 0 | 1 | 2 | 3 | 4;
  sleepMinutes: number | null;
  sleepLevel: 0 | 1 | 2 | 3 | 4;
  hrvMs: number | null;
  hrvLevel: 0 | 1 | 2 | 3 | 4;
  steps: number | null;
  stepsLevel: 0 | 1 | 2 | 3 | 4;
  activeCaloriesKcal: number | null;
  activeKcalLevel: 0 | 1 | 2 | 3 | 4;
  restingHrBpm: number | null;
  spo2AvgPct: number | null;
  respiratoryRateBrpm: number | null;
  skinTempDeviationC: number | null;
  activeMinutes: number | null;
  totalCaloriesKcal: number | null;
  distanceKm: number | null;
  sleepDeepMinutes: number | null;
  sleepRemMinutes: number | null;
  sleepLightMinutes: number | null;
  sleepAwakeMinutes: number | null;
  sleepEfficiencyPct: number | null;
  bedtimeHHMM: string | null;
  waketimeHHMM: string | null;
  source: HealthLogSource | null;
  workouts: HealthDayWorkoutSummaryDTO[];
  checkin?: DailyCheckinDTO | null;
}

export interface HealthTelemetryDTO {
  referenceDateIso: string | null;
  todayIso: string;
  windowDays: HealthTelemetryWindowDays;
  heatmapYear: number | null;
  availableYears: number[];
  goals: {
    sleepMinutes: number;
    dailySteps: number;
    weeklySteps: number;
    estimatedMaxHrBpm: number | null;
  };
  autonomicSnapshot: {
    dateIso: string | null;
    readiness: {
      score: number | null;
      label: 'alta' | 'normal' | 'baja' | 'sin_datos';
      breakdown: {
        base: number;
        hrvDeltaPts: number;
        rhrDeltaPts: number;
        sleepDebtPenaltyPts: number;
        strainPenaltyPts: number;
      };
    };
    autonomicState:
      | 'supercompensation'
      | 'balanced'
      | 'sympathetic_load'
      | 'systemic_strain'
      | 'insufficient_data';
    autonomicTitle: string;
    autonomicSummary: string;
    nocturnalStrain: {
      status: 'ok' | 'watch' | 'alert';
      triggeredMetrics: string[];
      summary: string;
    };
    vectors: HealthBiometricVectorDTO[];
  };
  circadianSummary: {
    avgSleepMinutes: number | null;
    avgEfficiencyPct: number | null;
    sleepDebt7dMinutes: number | null;
    deepPct: number | null;
    remPct: number | null;
    lightPct: number | null;
    awakePct: number | null;
    avgBedtimeHHMM: string | null;
    avgWaketimeHHMM: string | null;
    bedtimeStdMinutes: number | null;
    waketimeStdMinutes: number | null;
    socialJetlagMinutes: number | null;
    regularityScore: number | null;
  };
  series: HealthTelemetrySeriesPointDTO[];
  heatmapDays: HealthHeatmapDayEntryDTO[];
}

export type BodyTelemetryWindow = '30d' | '90d' | '180d' | '365d' | 'all';

export type TissuePartitionPhase =
  | 'recomp'
  | 'clean_bulk'
  | 'hyper_bulk'
  | 'muscle_preserving_cut'
  | 'catabolic_cut'
  | 'maintenance'
  | 'insufficient_data';

export interface BodyTissuePartitionWindowDTO {
  spanDays: number;
  deltaWeightKg: number | null;
  deltaLeanMassKg: number | null;
  deltaFatMassKg: number | null;
  deltaFfmi: number | null;
  leanSharePct: number | null;
  phase: TissuePartitionPhase;
  title: string;
  summary: string;
}

export interface BodyPerimeterStatDTO {
  key: 'waist' | 'chest' | 'hip' | 'arm' | 'thigh';
  label: string;
  latestCm: number | null;
  latestDateIso: string | null;
  delta30dCm: number | null;
  delta90dCm: number | null;
  minCm: number | null;
  maxCm: number | null;
  pctOfHeight: number | null;
  /** Referencia anatómica atlética (% sobre estatura, medición relajada) según sexo. */
  referencePctOfHeight: number | null;
  /** Perímetro de referencia en cm para la estatura actual del usuario. */
  referenceCm: number | null;
  /** Índice normalizado respecto a la referencia (100 = exactamente en la referencia atlética). */
  referenceIndex: number | null;
}

export interface BodyRelativeLiftDTO {
  exerciseId: number;
  name: string;
  muscleGroup: MuscleGroup;
  equipment: ExerciseEquipment | null;
  latestE1RmKg: number;
  relativeRatioBw: number;
  deltaRatio90d: number | null;
  driver: 'strength_up' | 'weight_down' | 'both' | 'regressing' | 'stable';
}

export interface BodyTelemetrySeriesPointDTO {
  dateIso: string;
  rawWeightKg: number | null;
  emaWeightKg: number | null;
  hydrationNoiseKg: number | null;
  bodyFatPct: number | null;
  rfmBodyFatPct: number | null;
  leanMassKg: number | null;
  fatMassKg: number | null;
  muscleMassKg: number | null;
  ffmi: number | null;
  waistCm: number | null;
  chestCm: number | null;
  hipCm: number | null;
  armCm: number | null;
  thighCm: number | null;
}

export type PerimeterReminderState =
  | 'disabled'
  | 'unscheduled'
  | 'upcoming'
  | 'eve'
  | 'due_today'
  | 'overdue';

export interface BodyPerimeterReminderDTO {
  enabled: boolean;
  intervalDays: number;
  eveTime: string;
  dayTime: string;
  nextDateOverride: string | null;
  lastMeasuredDateIso: string | null;
  daysSinceLast: number | null;
  nextDueDateIso: string | null;
  eveDateIso: string | null;
  daysUntilDue: number | null;
  status: PerimeterReminderState;
  ntfyConfigured: boolean;
  lastEveSentFor: string | null;
  lastDaySentFor: string | null;
}

export interface BodyWeightPlateauDTO {
  anchorStartIso: string;
  latestDateIso: string;
  durationDays: number;
  weighInsCount: number;
  bandSpanKg: number;
  bandSpanPctBw: number;
  weeklyRateKg: number;
  weeklyRatePctBw: number;
  goalDirection: 'loss' | 'gain';
  remainingToGoalKg: number;
}

export interface BodyTelemetryDTO {
  todayIso: string;
  plateau?: BodyWeightPlateauDTO | null;
  perimeterReminder: BodyPerimeterReminderDTO;
  profile: {
    birthDate: string | null;
    sex: BiologicalSex | null;
    heightCm: number | null;
    ageYears: number | null;
    estimatedMaxHrBpm: number | null;
    bmrKcal: number | null;
    goalWeightKg: number | null;
  };
  weightKinetics: {
    latestRawWeightKg: number | null;
    latestDateIso: string | null;
    latestEmaWeightKg: number | null;
    hydrationNoiseKg: number | null;
    hydrationStd30dKg: number | null;
    weeklyRateKg: number | null;
    weeklyRatePctBw: number | null;
    delta30dEmaKg: number | null;
    delta90dEmaKg: number | null;
    goalDeltaKg: number | null;
    etaWeeks: number | null;
    etaDateIso: string | null;
  };
  composition: {
    latestBodyFatPct: number | null;
    rfmBodyFatPct: number | null;
    biaVsRfmDeltaPct: number | null;
    leanMassKg: number | null;
    fatMassKg: number | null;
    latestMuscleMassKg: number | null;
    bmi: number | null;
    goalBmi: number | null;
    ffmi: number | null;
    normalizedFfmi: number | null;
  };
  tissuePartitionByWindow: Record<BodyTelemetryWindow, BodyTissuePartitionWindowDTO>;
  morphology: {
    whtr: number | null;
    whtrCategory: 'athletic' | 'healthy' | 'elevated' | 'high' | null;
    vTaperRatio: number | null;
    whr: number | null;
    perimeters: Record<'waist' | 'chest' | 'hip' | 'arm' | 'thigh', BodyPerimeterStatDTO>;
  };
  energyFlux28d: {
    bmrKcal: number | null;
    avgWatchTotalKcal: number | null;
    watchTotalKcalRange: [number, number] | null;
    avgWatchActiveKcal: number | null;
    avgSteps: number | null;
    implicitDailyBalanceKcal: number | null;
    inferredIntakeKcal: number | null;
    inferredIntakeRange: [number, number] | null;
    watchUncertaintyPct: number;
    palRatio: number | null;
    coverageDays: number;
    totalKcalCoverageDays: number;
  };
  relativePerformance: {
    lifts: BodyRelativeLiftDTO[];
    climbing: {
      sessions90d: number;
      bestGradeLabel: string | null;
      consolidatedGradeLabel: string | null;
      weightAtBestSendKg: number | null;
      weightDeltaVsBestSendKg: number | null;
    } | null;
  };
  series: BodyTelemetrySeriesPointDTO[];
}

export interface ExternalSummaryDTO {
  app: 'petao';
  todayIso: string;
  healthModuleEnabled: boolean;
  profile: {
    birthDate: string | null;
    sex: BiologicalSex | null;
    heightCm: number | null;
  };
  latestBodyMetric: BodyMetricDTO | null;
  healthToday: HealthTodaySummaryDTO | null;
  fitnessSummary: {
    workoutsThisWeek: number;
    workoutsThisYear: number;
    volumeKgThisWeek: number;
    latestWeightKg: number | null;
    weightDelta30dKg: number | null;
    emaWeightKg?: number | null;
    emaWeightDelta30dKg?: number | null;
  };
  recentWorkouts: FitnessWorkoutDTO[];
}
