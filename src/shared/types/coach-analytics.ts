import type {
  ClimbingColorId,
  CoachCheckinSummaryDTO,
} from './common.js';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessRoutineAuditDTO,
  MuscleGroup,
  WorkoutActivityKind,
  WorkoutHrZonesDTO,
} from './fitness.js';

export type CoachPeriod = 'day' | 'week' | 'month';
export type CoachPresetId =
  | 'assimilation'
  | 'sleep_autonomic'
  | 'strength_volume'
  | 'body_energy'
  | 'synergies';
export type CoachScope = 'overview' | CoachPresetId;
export type CoachTrendWindow = '30d' | '90d';
export type CoachRunStatus = 'pending' | 'running' | 'done' | 'error';
export type CoachHypothesisStatus = 'open' | 'confirmed' | 'refuted' | 'expired';

export type CoachSignalKind =
  | 'autonomic_drop'
  | 'autonomic_peak'
  | 'acwr_spike'
  | 'underload_deload'
  | 'sleep_debt_high'
  | 'circadian_irregularity'
  | 'exercise_progression'
  | 'exercise_plateau'
  | 'exercise_regression'
  | 'muscle_volume_shift'
  | 'subgroup_imbalance'
  | 'preworkout_sleep_impact'
  | 'body_trend_divergence'
  | 'nocturnal_strain'
  | 'illness_reported'
  | 'persistent_discomfort'
  | 'subjective_objective_mismatch'
  | 'cardio_volume_shift'
  | 'cardio_high_drift'
  | 'sleep_recovery_step'
  | 'autonomic_resilience'
  | 'training_consistency'
  | 'neat_goal_hit';

export type CoachSignalSeverity = 'positive' | 'info' | 'warning' | 'alert';

export interface CoachSignalDTO {
  id: string;
  kind: CoachSignalKind;
  preset: CoachPresetId;
  severity: CoachSignalSeverity;
  direction: 'up' | 'down' | 'neutral';
  title: string;
  summary: string;
  metricLabels: string[];
  value: number | null;
  baseline: number | null;
  unit: string | null;
  confidence: 'alta' | 'media' | 'baja';
  score: number;
}

export interface CoachCorrelationPointDTO {
  dateIso: string;
  x: number;
  y: number;
}

export interface CoachCorrelationDTO {
  id: string;
  label: string;
  metricA: string;
  metricB: string;
  domainA: string;
  domainB: string;
  lagDays: number;
  n: number;
  coverage: number;
  rho: number;
  direction: 'positive' | 'negative';
  pValue?: number | null;
  qValue?: number | null;
  nEff?: number | null;
  points: CoachCorrelationPointDTO[];
}

export interface CoachConditionedComparisonDTO {
  id: string;
  preset: CoachPresetId;
  title: string;
  conditionALabel: string;
  conditionBLabel: string;
  nA: number;
  nB: number;
  metricLabel: string;
  unit: string;
  meanA: number;
  meanB: number;
  delta: number;
  deltaPct: number | null;
  highlight: boolean;
  pValue?: number | null;
  interpretation: string;
}

export interface CoachAssimilationSeriesPointDTO {
  dateIso: string;
  inPeriod: boolean;
  activeMinutes: number | null;
  effectiveSets: number;
  climbingMinutes: number;
  loadScore: number;
  workoutLabel: string | null;
  hrvMs: number | null;
  hrvAvg7d: number | null;
  rhrBpm: number | null;
  readinessScore: number | null;
}

export interface CoachSleepAutonomicSeriesPointDTO {
  dateIso: string;
  inPeriod: boolean;
  sleepHours: number | null;
  sleepMinutes: number | null;
  goalHours: number;
  deepPct: number | null;
  remPct: number | null;
  awakePct: number | null;
  debt7dMin: number | null;
  bedtimeClock: string | null;
  hrvMs: number | null;
  preWorkout: boolean;
  workoutPrs: number;
  workoutAvgRir: number | null;
  workoutLabel: string | null;
}

export interface CoachBodyEnergySeriesPointDTO {
  dateIso: string;
  inPeriod: boolean;
  rawWeightKg: number | null;
  emaWeightKg: number | null;
  goalWeightKg: number | null;
  bodyFatPct: number | null;
  steps: number | null;
  activeCaloriesKcal: number | null;
  totalCaloriesKcal: number | null;
  bmrKcal: number | null;
}

export interface CoachExerciseTrendPointDTO {
  dateIso: string;
  value: number;
  reps: number;
  isPr: boolean;
}

export interface CoachExerciseTrendCardDTO {
  key: string;
  name: string;
  muscleGroup: MuscleGroup;
  equipment: ExerciseEquipment | null;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  sessionsCount: number;
  prCount: number;
  startValue: number | null;
  latestValue: number | null;
  bestValue: number | null;
  deltaValue: number | null;
  deltaPct: number | null;
  unitLabel: string;
  trend: 'progresando' | 'estable' | 'estancado' | 'bajon_puntual' | 'retroceso';
  /** Motivo del retroceso: confirmado en 2 sesiones o bajón con molestia registrada. */
  regressionReason: 'persistente' | 'molestia' | null;
  /** Valor de referencia (mediana previa) usado para evaluar caídas. */
  referenceValue: number | null;
  history: CoachExerciseTrendPointDTO[];
}

export interface CoachReadinessDTO {
  score: number | null;
  label: 'alta' | 'normal' | 'baja' | 'sin_datos';
  components: {
    hrvZ: number | null;
    rhrZ: number | null;
    sleepDebt7dMin: number | null;
    respiratoryZ?: number | null;
    skinTempDeltaC?: number | null;
  };
}

export interface CoachPostPeriodWakeupDTO {
  dateIso: string;
  sleepMinutes: number;
  goalSleepMinutes: number;
  deltaGoalMin: number;
  deepMinutes: number | null;
  remMinutes: number | null;
  lightMinutes: number | null;
  awakeMinutes: number | null;
  deepPct: number | null;
  remPct: number | null;
  awakePct: number | null;
  bedtimeClock: string | null;
  waketimeClock: string | null;
  sleepSessions: number | null;
  hrvMs: number | null;
  hrvBaseline30d: number | null;
  hrvDeltaBaselineMs: number | null;
  restingHrBpm: number | null;
  rhrBaseline30d: number | null;
  rhrDeltaBaselineBpm: number | null;
  sleepDebt7dMin: number | null;
  readiness: CoachReadinessDTO;
}

export interface CoachClimbingColorBreakdownDTO {
  color: ClimbingColorId;
  colorEs: string;
  levelEs: string;
  gradeRange: string;
  hex: string;
  totalRoutes: number;
  completedRoutes: number;
}

export interface CoachClimbingPyramidLevelDTO {
  color: ClimbingColorId;
  colorEs: string;
  levelEs: string;
  gradeRange: string;
  hex: string;
  sends: number;
  flashSends: number;
  attemptedOnly: number;
}

export interface CoachClimbingAttemptsDistributionDTO {
  flash: number;
  twoToThree: number;
  fourPlus: number;
  projects: number;
}

export interface CoachClimbingMonthPointDTO {
  monthIso: string;
  dataLayer: 'rutas' | 'telemetria' | 'vacio';
  sessions: number;
  minutes: number;
  routes: number;
  sends: number;
  flashRatePct: number | null;
  maxSendScore: number | null;
  maxSendLabel: string | null;
  medianSendScore: number | null;
}

export type ClimbingInterferenceVerdict =
  | 'interferencia'
  | 'sinergia'
  | 'neutro'
  | 'insuficiente'
  | 'descriptivo';

export interface CoachClimbingInterferenceDTO {
  id: string;
  title: string;
  layer: 'detallada' | 'proxy';
  direction: 'climb_to_strength' | 'strength_to_climb';
  metricLabel: string;
  unit: string;
  higherIsBetter: boolean | null;
  withLabel: string;
  withoutLabel: string;
  withMean: number | null;
  withN: number;
  withoutMean: number | null;
  withoutN: number;
  within48hMean: number | null;
  within48hN: number;
  from48to72hMean: number | null;
  from48to72hN: number;
  delta: number | null;
  minN: number;
  verdict: ClimbingInterferenceVerdict;
  interpretation: string;
}

export interface CoachClimbingPeriodSummaryDTO {
  sessionsCount: number;
  totalMinutes: number;
  totalRoutes: number;
  completedRoutes: number;
  totalAttempts: number;
  flashCount: number;
  flashRatePct: number | null;
  prevFlashRatePct: number | null;
  sendRatePct: number | null;
  avgAttemptsPerSend: number | null;
  bestGradeLabel: string | null;
  prevBestGradeLabel: string | null;
  prCount: number;
  byColor: CoachClimbingColorBreakdownDTO[];
  pyramid: CoachClimbingPyramidLevelDTO[];
  attempts: CoachClimbingAttemptsDistributionDTO;
  monthly: CoachClimbingMonthPointDTO[];
  interference: CoachClimbingInterferenceDTO[];
  windows: {
    monthlyMonths: number;
    interferenceDays: number;
  };
}

export interface CoachCardioPeriodSummaryDTO {
  sessionsCount: number;
  prevSessionsCount: number | null;
  gpsSessionsCount: number;
  totalMinutes: number;
  prevTotalMinutes: number | null;
  totalDistanceKm: number;
  prevDistanceKm: number | null;
  totalElevationGainMeters: number;
  prevElevationGainMeters: number | null;
  totalAerobicLoadScore: number;
  prevAerobicLoadScore: number | null;
  avgPaceSecPerKm: number | null;
  prevAvgPaceSecPerKm: number | null;
  avgHrBpm: number | null;
  maxHrBpm: number | null;
  avgCadenceSpm: number | null;
  avgCardiacDriftPct: number | null;
  aerobicEfficiencyMetersPerBeat: number | null;
  prevAerobicEfficiencyMetersPerBeat: number | null;
  hrZones: WorkoutHrZonesDTO | null;
  lowIntensityPct: number | null;
  highIntensityPct: number | null;
  weekly: Array<{
    weekStartIso: string;
    sessions: number;
    distanceKm: number;
    minutes: number;
    elevationGainMeters: number;
    avgHrBpm: number | null;
  }>;
  topPlaces: Array<{
    label: string;
    sessionsCount: number;
    totalDistanceKm: number;
  }>;
  recentSessions: Array<{
    id: number;
    dateIso: string;
    name: string;
    subtypeLabel: string;
    placeLabel: string | null;
    durationMinutes: number;
    distanceKm: number | null;
    elevationGainMeters: number | null;
    paceSecPerKm: number | null;
    avgHrBpm: number | null;
    maxHrBpm: number | null;
    hasGps: boolean;
    cardiacDriftPct: number | null;
  }>;
}

export interface CoachAnalyticsResponseDTO {
  period: CoachPeriod;
  rangeStart: string;
  rangeEnd: string;
  daysCount: number;
  window: CoachTrendWindow;
  computedMs: number;
  readiness: CoachReadinessDTO;
  postPeriodWakeup?: CoachPostPeriodWakeupDTO | null;
  dataQuality: {
    daysWithAnyData: number;
    coverageByMetric: Record<string, number>;
    lowCoverageMetrics: string[];
  };
  signals: CoachSignalDTO[];
  checkinsSummary?: CoachCheckinSummaryDTO | null;
  presets: {
    assimilation: {
      status: 'asimilando' | 'carga_alta_asimilada' | 'fatiga_acumulada' | 'descarga' | 'sin_datos';
      statusSummary: string;
      activityAcwr: {
        acute7dAvgMin: number | null;
        chronic28dAvgMin: number | null;
        ratio: number | null;
      };
      trainingAcwr: {
        acute7dLoad: number | null;
        chronic28dWeeklyLoad: number | null;
        ratio: number | null;
      };
      hrvBaseline30d: {
        mean: number | null;
        std: number | null;
        bandLow: number | null;
        bandHigh: number | null;
        current: number | null;
        avg7d: number | null;
        zScore: number | null;
      };
      rhrBaseline30d: {
        mean: number | null;
        std: number | null;
        bandLow: number | null;
        bandHigh: number | null;
        current: number | null;
        avg7d: number | null;
        zScore: number | null;
      };
      series: CoachAssimilationSeriesPointDTO[];
      conditioned: CoachConditionedComparisonDTO[];
    };
    sleepAutonomic: {
      kpis: {
        avgDurationMin: number | null;
        deltaPrevMin: number | null;
        goalMinutes: number;
        debt7dMin: number | null;
        deepPct: number | null;
        remPct: number | null;
        awakePct: number | null;
        avgBedtime: string | null;
        avgWaketime: string | null;
        bedtimeStdMin: number | null;
        weekendDeltaMin: number | null;
        preWorkoutDays: number;
        respiratoryRateBrpm?: number | null;
        respiratoryRateZ?: number | null;
        skinTempDeviationC?: number | null;
        spo2AvgPct?: number | null;
      };
      series: CoachSleepAutonomicSeriesPointDTO[];
      conditioned: CoachConditionedComparisonDTO[];
    };
    strengthVolume: {
      kpis: {
        workoutsCount: number;
        prevWorkoutsCount: number | null;
        effectiveSets: number;
        prevEffectiveSets: number | null;
        volumeKg: number;
        prevVolumeKg: number | null;
        prCount: number;
        avgRir: number | null;
        daysSinceLastWorkout: number | null;
        avgHrBpm: number | null;
        avgCaloriesKcal: number | null;
      };
      activities: Array<{
        kind: WorkoutActivityKind;
        label: string;
        sessionsCount: number;
        totalMinutes: number;
        avgHrBpm: number | null;
        totalCaloriesKcal: number | null;
        totalDistanceKm?: number | null;
        totalElevationGainMeters?: number | null;
        gpsSessionsCount?: number;
      }>;
      muscleGroups: Array<{
        muscleGroup: MuscleGroup;
        label: string;
        currentSets: number;
        directSets?: number;
        indirectSets?: number;
        previousSets: number;
        avg4wSets: number;
        deltaSets: number;
      }>;
      exerciseTrends: CoachExerciseTrendCardDTO[];
      deloadWeeks: Array<{
        weekStartIso: string;
        workoutsCount: number;
        effectiveSets: number;
        volumeKg: number;
      }>;
      climbing?: CoachClimbingPeriodSummaryDTO | null;
      cardio?: CoachCardioPeriodSummaryDTO | null;
      subgroupAudit?: FitnessRoutineAuditDTO | null;
    };
    bodyEnergy: {
      kpis: {
        latestWeightKg: number | null;
        latestDateIso: string | null;
        emaWeightKg: number | null;
        weeklyRateKg: number | null;
        goalWeightKg: number | null;
        goalDeltaKg: number | null;
        latestBodyFatPct: number | null;
        bodyFatDeltaPct: number | null;
        bmi: number | null;
        leanMassKg: number | null;
        ffmi: number | null;
        bmrKcal: number | null;
        avgActiveCaloriesKcal: number | null;
        avgTotalCaloriesKcal: number | null;
        stepsWeeklyGoal: number;
        weekToDateSteps: number;
        stepsPctComplete: number;
        stepsStreakWeeks: number;
      };
      series: CoachBodyEnergySeriesPointDTO[];
    };
    synergies: {
      windowDays: number;
      correlations: CoachCorrelationDTO[];
      conditioned: CoachConditionedComparisonDTO[];
    };
  };
  v2?: CoachAnalyticsV2DTO;
}

export interface CoachPartialCorrelationDTO {
  id: string;
  label: string;
  metricA: string;
  metricB: string;
  controlMetric: string;
  controlLabel: string;
  domainA: string;
  domainB: string;
  lagDays: number;
  n: number;
  coverage: number;
  rawRho: number;
  partialRho: number;
  direction: 'positive' | 'negative';
  interpretation: string;
}

export interface CoachInteractionCellDTO {
  n: number;
  mean: number | null;
  median: number | null;
}

export interface CoachInteractionMatrix2x2DTO {
  id: string;
  title: string;
  factorALabel: string;
  factorBLabel: string;
  targetLabel: string;
  unit: string;
  cells: {
    highA_highB: CoachInteractionCellDTO;
    highA_lowB: CoachInteractionCellDTO;
    lowA_highB: CoachInteractionCellDTO;
    lowA_lowB: CoachInteractionCellDTO;
  };
  interactionEffect: number | null;
  interpretation: string;
}

export interface CoachMuscleVolumeCurveDTO {
  muscleGroup: MuscleGroup;
  label: string;
  weeksEvaluated: number;
  directAvgWeeklySets: number;
  indirectAvgWeeklySets: number;
  totalAvgWeeklySets: number;
  currentWeeklySets: number;
  sweetSpotMinSets: number | null;
  sweetSpotMaxSets: number | null;
  progressionRateLowVol: number | null;
  progressionRateMidVol: number | null;
  progressionRateHighVol: number | null;
  status: 'infra_estimulo' | 'optimo' | 'sobre_volumen' | 'sin_datos';
  interpretation: string;
}

export interface CoachRelativeStrengthItemDTO {
  exerciseName: string;
  e1RmKg: number;
  weightKg: number;
  ratio: number;
  deltaRatioPct: number | null;
}

export interface CoachBodyPerimetersSummaryDTO {
  latestDateIso: string | null;
  waistCm: number | null;
  waistDelta30dCm: number | null;
  chestCm: number | null;
  hipCm: number | null;
  armCm: number | null;
  thighCm: number | null;
  muscleMassKg: number | null;
  muscleMassDelta30dKg: number | null;
  implicitEnergyBalanceKcal: number | null;
  implicitIntakeKcal: number | null;
  watchUncertaintyPct?: 15 | 20;
  implicitIntakeRange?: [number, number] | null;
  relativeStrengthTop: CoachRelativeStrengthItemDTO[];
}

export interface CoachSessionQualityDTO {
  avgIntraSetRepDropPct: number | null;
  avgIntraSetRirDrop: number | null;
  avgCardiacEfficiency: number | null;
  cardiacEfficiencyTrendPct: number | null;
  sessionsWithNotesCount: number;
}

export type CoachEvidenceKind =
  | 'signal'
  | 'correlation'
  | 'partial_correlation'
  | 'interaction_2x2'
  | 'muscle_volume'
  | 'exercise'
  | 'body'
  | 'session_quality'
  | 'day'
  | 'checkin';

export interface CoachEvidenceItemDTO {
  id: string;
  kind: CoachEvidenceKind;
  domain: string;
  title: string;
  summary: string;
  metrics: Record<string, number | string | null>;
  unit?: string | null;
  direction?: 'up' | 'down' | 'neutral';
  n?: number | null;
  coverage?: number | null;
  confidence: 'alta' | 'media' | 'baja';
  dateIso?: string | null;
}

export interface CoachEvidenceCatalogDTO {
  version: 2;
  generatedAtIso: string;
  items: CoachEvidenceItemDTO[];
  byId: Record<string, CoachEvidenceItemDTO>;
}

export interface CoachAnalyticsV2DTO {
  partialCorrelations: CoachPartialCorrelationDTO[];
  interactionMatrices: CoachInteractionMatrix2x2DTO[];
  muscleVolumeCurves: CoachMuscleVolumeCurveDTO[];
  bodyPerimeters: CoachBodyPerimetersSummaryDTO;
  sessionQuality: CoachSessionQualityDTO;
  evidenceCatalog: CoachEvidenceCatalogDTO;
}
