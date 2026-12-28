import type { AppLocale } from '../i18n.js';
import type {
  ClimbingColorId,
  CoachCheckinSummaryDTO,
  CoachPreWorkoutDiscomfortAlertDTO,
  DailyCheckinDTO,
  RoutineRecommendationMode,
} from './common.js';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessRoutineAuditDTO,
  MuscleGroup,
  WorkoutActivityKind,
  WorkoutHrZonesDTO,
  WorkoutPerceivedDifficulty,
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

export interface CoachOutputItemDTO {
  texto: string;
  metricas: string[];
  evidenceRefs?: string[];
}

export interface CoachHypothesisNewDTO {
  texto: string;
  metricas: string[];
}

export interface CoachHypothesisReviewDTO {
  id: number;
  estado: 'confirmada' | 'refutada' | 'sin_datos';
  texto: string;
}

export interface CoachCrossDiagnosticItemDTO {
  texto: string;
  evidenceRefs: string[];
}

export interface CoachExecutableHypothesisInputDTO {
  titulo: string;
  dominio: string;
  texto: string;
  metricas: string[];
  regla: CoachHypothesisRuleDTO;
}

export interface CoachOutputDTO {
  titular: string;
  resumen: string;
  logros: CoachOutputItemDTO[];
  alertas: CoachOutputItemDTO[];
  comparativa: CoachOutputItemDTO[];
  sugerencias: Array<{ texto: string }>;
  hipotesis_nuevas: CoachHypothesisNewDTO[];
  hipotesis_revisadas: CoachHypothesisReviewDTO[];
  diagnostico_cruzado?: CoachCrossDiagnosticItemDTO[];
  hipotesis_ejecutables?: CoachExecutableHypothesisInputDTO[];
}

export interface CoachTraceEventDTO {
  round: number;
  type: 'tool_call' | 'tool_result' | 'synthesis' | 'verification' | 'repair';
  toolName?: string;
  args?: Record<string, unknown>;
  summary?: string;
  evidenceIds?: string[];
  evidenceItems?: CoachEvidenceItemDTO[];
  ms?: number;
  tokens?: number;
}

export interface CoachVerificationDTO {
  passed: boolean;
  repaired: boolean;
  verifiedRefsCount: number;
  invalidEvidenceRefs: string[];
  unmatchedNumbers: string[];
  issues: string[];
}

export interface CoachStepLogDTO {
  role: string;
  model: string;
  ms: number;
  promptTokens?: number;
  completionTokens?: number;
  raw: string;
  parsed?: unknown;
}

export interface CoachNumberCheckDTO {
  total: number;
  matched: number;
  unmatched: string[];
}

export interface CoachRunMetricsDTO {
  numberCheck: CoachNumberCheckDTO;
  criticIssues: number;
  totalMs: number;
  totalTokens: number;
  locale?: AppLocale;
}

export type CoachRunKind = 'report' | 'pre_workout' | 'post_workout';
export type CoachRunEdition = 'morning' | 'final' | 'evening';

export interface CoachRunSummaryDTO {
  id: number;
  kind?: CoachRunKind;
  edition?: CoachRunEdition;
  period: CoachPeriod;
  rangeStart: string;
  rangeEnd: string;
  scope: string;
  strategy: string;
  model?: string;
  models: { specialist: string; synth: string; critic: string };
  status: CoachRunStatus;
  output: CoachOutputDTO | null;
  verification?: CoachVerificationDTO | null;
  readiness: CoachReadinessDTO | null;
  metrics: CoachRunMetricsDTO | null;
  locale?: AppLocale;
  isPrimary: boolean;
  rating: number | null;
  ratingNote: string | null;
  externalText: string | null;
  error: string | null;
  attempts: number;
  createdAt: number;
  updatedAt: number;
}

export interface CoachRunDetailDTO extends CoachRunSummaryDTO {
  inputHash: string | null;
  input: unknown | null;
  steps: CoachStepLogDTO[];
  trace?: CoachTraceEventDTO[];
  evidenceCatalog?: CoachEvidenceCatalogDTO | null;
}

export interface CoachHypothesisDTO {
  id: number;
  text: string;
  metrics: string[];
  status: CoachHypothesisStatus;
  createdRunId: number;
  lastRunId: number | null;
  evidence: string | null;
  title?: string | null;
  domain?: string | null;
  rule?: CoachHypothesisRuleDTO | null;
  evalResult?: CoachHypothesisEvalDTO | null;
  source?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CoachStatusDTO {
  reachable: boolean;
  baseUrl: string;
  activeServer: 'primary' | 'alt';
  primaryBaseUrl: string;
  altBaseUrl: string;
  models: string[];
  pending: number;
  enabled: boolean;
  strategy: string;
  error?: string;
}

export type CoachStreamChannel = 'thinking' | 'output';

export interface CoachLivePhaseStateDTO {
  role: string;
  label: string;
  index: number;
  total: number;
  model: string;
  channel: CoachStreamChannel | null;
  startedAt: number;
}

export interface CoachLiveCompletedPhaseDTO {
  role: string;
  label: string;
  ms: number;
  tokens?: number;
}

export interface CoachLiveStateDTO {
  active: boolean;
  runId: number | null;
  period: CoachPeriod | null;
  rangeStart: string | null;
  scope?: CoachScope | null;
  strategy: string | null;
  phase: CoachLivePhaseStateDTO | null;
  completedPhases: CoachLiveCompletedPhaseDTO[];
  tailText: string;
  tailChannel: CoachStreamChannel | null;
}

export type CoachStreamEventDTO =
  | { type: 'snapshot'; state: CoachLiveStateDTO }
  | {
      type: 'run_start';
      runId: number;
      period: CoachPeriod;
      rangeStart: string;
      scope?: CoachScope;
      strategy: string;
    }
  | { type: 'phase_start'; runId: number; phase: CoachLivePhaseStateDTO }
  | { type: 'tool_call'; runId: number; round: number; toolName: string; args: Record<string, unknown> }
  | {
      type: 'tool_result';
      runId: number;
      round: number;
      toolName: string;
      summary: string;
      evidenceIds: string[];
    }
  | { type: 'delta'; runId: number; role: string; channel: CoachStreamChannel; text: string }
  | { type: 'phase_done'; runId: number; role: string; label: string; ms: number; tokens?: number }
  | {
      type: 'run_done';
      runId: number;
      period: CoachPeriod;
      rangeStart: string;
      scope?: CoachScope;
      status: CoachRunStatus;
      error?: string | null;
    };

export type CoachRuleMetric =
  | 'steps'
  | 'activeMinutes'
  | 'activeCaloriesKcal'
  | 'sleepMinutes'
  | 'sleepDeepMinutes'
  | 'sleepDeepPct'
  | 'sleepDebt7dMinutes'
  | 'bedtimeShifted'
  | 'restingHrBpm'
  | 'hrvMs'
  | 'readinessScore'
  | 'acwr'
  | 'trainingLoad'
  | 'effectiveSets'
  | 'climbingMinutes'
  | 'workoutStartHour'
  | 'workoutAvgRir'
  | 'workoutPrCount'
  | 'cardiacEfficiency'
  | 'intraSetRepDropPct'
  | 'intraSetRirDrop'
  | 'hasLoadWorkout'
  | 'hasPreWorkout'
  | 'hasAfternoonPreWorkout'
  | 'hasClimbing'
  | 'hasPullWorkout'
  | 'perceivedEnergy'
  | 'perceivedStress'
  | 'maxDiscomfortSeverity'
  | 'preSleepListeningMin'
  | 'preSleepMusicBpm'
  | 'preSleepMusicEnergy'
  | 'preSleepMusicArousal'
  | 'preSleepMusicLufs'
  | 'preSleepCalmShare'
  | 'preSleepSilenceBeforeMin'
  | 'workoutMusicBpm'
  | 'workoutMusicEnergy'
  | `tag:${string}`;

export interface CoachRulePredicateDTO {
  metric: CoachRuleMetric;
  op: '>' | '>=' | '<' | '<=' | 'eq';
  ref: 'value' | 'median' | 'goal' | 'median_plus' | 'median_minus' | 'goal_minus';
  value: number;
}

export interface CoachHypothesisRuleDTO {
  condition: CoachRulePredicateDTO;
  conditionWindowDays?: 1 | 2;
  filter?: CoachRulePredicateDTO;
  outcome: {
    metric: CoachRuleMetric;
    lagDays: 0 | 1 | 2 | 3;
    expectedDirection: 'up' | 'down';
  };
  minSamplesPerGroup?: number;
}

export interface CoachHypothesisEvalDTO {
  evaluatedAtIso: string;
  windowDays: number;
  nA: number;
  nB: number;
  medianA: number | null;
  medianB: number | null;
  meanA: number | null;
  meanB: number | null;
  delta: number | null;
  deltaPct: number | null;
  cliffsDelta: number | null;
  effectSizeLabel: 'despreciable' | 'pequeño' | 'medio' | 'grande' | 'insuficiente';
  temporalConsistency: number | null;
  verdict: 'open' | 'confirmed' | 'refuted' | 'inconclusive';
  summary: string;
}

export type CoachPlaybookStatus = 'active' | 'observing' | 'drifted' | 'archived';

export interface CoachPlaybookEntryDTO {
  id: number;
  slug: string;
  domain: string;
  title: string;
  summary: string;
  rule: CoachHypothesisRuleDTO | null;
  stats: CoachHypothesisEvalDTO | null;
  recentEval: CoachHypothesisEvalDTO | null;
  confidence: 'alta' | 'media' | 'baja';
  status: CoachPlaybookStatus;
  hypothesisId: number | null;
  driftNote: string | null;
  createdAt: number;
  updatedAt: number;
}

export type CoachEmbeddingDocType = 'week_episode' | 'workout_note' | 'body_note' | 'liked_run';

export interface CoachChatThreadDTO {
  id: number;
  title: string;
  contextPeriod: CoachPeriod | null;
  contextRangeStart: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CoachChatMessageDTO {
  id: number;
  threadId: number;
  role: 'user' | 'assistant';
  content: string;
  toolCalls: Array<{
    name: string;
    args: Record<string, unknown>;
    summary?: string;
  }>;
  evidenceRefs: string[];
  model: string | null;
  ms: number | null;
  createdAt: number;
}

export interface CoachChatThreadDetailDTO {
  thread: CoachChatThreadDTO;
  messages: CoachChatMessageDTO[];
  evidenceCatalog: CoachEvidenceCatalogDTO | null;
}

export type CoachChatStreamEventDTO =
  | { type: 'tool_call'; round: number; toolName: string; args: Record<string, unknown> }
  | { type: 'tool_result'; round: number; toolName: string; summary: string; evidenceIds: string[] }
  | { type: 'delta'; channel: 'thinking' | 'output'; text: string }
  | {
      type: 'done';
      message: CoachChatMessageDTO;
      thread: CoachChatThreadDTO;
      evidenceCatalog: CoachEvidenceCatalogDTO | null;
    }
  | { type: 'error'; error: string };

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
  climbingContext: CoachPreWorkoutClimbingContextDTO | null;
  dailyCheckin?: DailyCheckinDTO | null;
  discomfortAlerts?: CoachPreWorkoutDiscomfortAlertDTO[];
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
