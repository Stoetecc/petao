import type {
  BodyMetricSource,
  CoachAnalyticsResponseDTO,
  CoachPreWorkoutBriefingDTO,
  CoachReadinessTrafficLight,
  DailyDiscomfortMap,
  DiscomfortZoneId,
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessBannerDTO,
  FitnessRoutineAuditDTO,
  HealthTelemetryDTO,
  MuscleGroup,
  MuscleSubgroup,
  WorkoutActivityKind,
  WorkoutPerceivedDifficulty,
} from '../../src/shared/types.js';
import type { SeededRng } from './rng.js';

export interface ExerciseSeedDef {
  slug: string;
  name: string;
  muscleGroup: MuscleGroup;
  secondaryMuscles: MuscleGroup[];
  primarySubgroups: MuscleSubgroup[];
  secondarySubgroups: MuscleSubgroup[];
  equipment: ExerciseEquipment | null;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  loadOptions?: string[];
  baseTrue1RmKg: number;
  baseBodyweightReps?: number;
}

export interface RoutineSeedDef {
  slug: string;
  name: string;
  color: string;
  items: Array<{
    exerciseSlug: string;
    targetSets: number;
    targetRepsMin: number;
    targetRepsMax: number | null;
  }>;
}

export interface LatentMuscleState {
  fitness: number;
  fatigue: number;
}

export interface LatentPhysiologyState {
  dayIndex: number;
  dateIso: string;
  muscles: Record<MuscleGroup, LatentMuscleState>;
  systemicFatigue: number;
  tendonIrritation: Record<DiscomfortZoneId, number>;
  prevLogHrv: number;
  prevRhrBpm: number;
  leanMassKg: number;
  fatMassKg: number;
  inflammationWaterKg: number;
  glycogenWaterKg: number;
  sodiumWaterKg: number;
  latestTrueSleepMin: number;
  latestViralLoad: number;
  exerciseBase1RmKg: Map<string, number>;
  lastSessionByExercise: Map<string, { weightKg: number; reps: number }>;
  routineCursor: number;
  daysSinceIllnessEnd: number | null;
  reentrySessionsRemaining: number;
  pendingLegEdemaKg: number;
}

export interface DailyDirective {
  /** Déficit/superávit energético real (kcal/d respecto al TDEE real) */
  energyBalanceKcal: number;
  /** Carga viral latente [0, 1] */
  viralLoad: number;
  /** Estrés extra exógeno [0, 1] */
  extraStress: number;
  /** Etiquetas reales del día (con causalidad física en la Planta) */
  tags: string[];
  /** Si el atleta está enfermo reportado hoy */
  illnessReported: boolean;
  /** Si debe omitir entrenamiento hoy (por viaje, etc.) */
  forceRest?: boolean;
  /** Probabilidad de no llevar reloj esta noche */
  watchDropoutProbOverride?: number;
  /** Probabilidad de no pesarse esta mañana */
  skipWeighIn?: boolean;
  /** Fuerza una sesión de escalada indoor hoy */
  forceClimbing?: boolean;
  /** Fuerza un entrenamiento cardiovascular con GPS */
  forceCardio?: boolean;
  /** Override de series por ejercicio para ondas de volumen */
  targetSetsOverride?: number;
  /** Override de volumen muscular (para A7 / MC3) */
  volumeWaveSetsPerMuscle?: number;
  /** Ritmo constante de ganancia externa (solo para MC3 flat null) */
  exogenousStrengthDriftRatePerDay?: number;
}

export interface PlantConfig {
  id: string;
  label: string;
  startDateIso: string;
  horizonDays: number;
  seed: string;
  timeZone: string;
  sex: 'male' | 'female';
  heightCm: number;
  birthDateIso: string;
  initialLeanMassKg: number;
  initialFatMassKg: number;
  goalWeightKg: number | null;
  sleepGoalMinutes: number;
  baselineHrvMs: number;
  baselineRhrBpm: number;
  /** Sesgo sistemático del reloj PPG (ej. +0.18 = +18 %) */
  watchBiasPct: number;
  watchDropoutProb: number;
  scaleWeighInProb: number;
  /** Error humano en RIR reportado: 'exact' | 'noisy' | 'omit' */
  rirReportingMode: 'exact' | 'noisy' | 'omit';
  hasMenstrualCycle?: boolean;
  enableHealthModule: boolean;
  includeClimbingRoutes?: boolean;
  weeklyWorkoutGoal?: number;
  /** Día opcional para verificar Wrapped del año anterior */
  wrappedCheckYear?: number;
}

export interface SimulatedSetRecord {
  exerciseSlug: string;
  equipment: ExerciseEquipment | null;
  setNumber: number;
  setType: 'normal' | 'warmup' | 'failure';
  weightKg: number;
  loadLabel: string | null;
  reps: number;
  trueRir: number;
  reportedRir: number | null;
  isCompleted: boolean;
}

export interface SimulatedClimbingRouteRecord {
  routeNumber: number;
  colors: string[];
  manualGrade: string | null;
  gradeScore: number;
  attempts: number;
  isCompleted: boolean;
}

export interface SimulatedWorkoutRecord {
  dateIso: string;
  startedAt: number;
  finishedAt: number;
  durationMinutes: number;
  routineSlug: string | null;
  name: string;
  activityKind: WorkoutActivityKind;
  source: 'manual' | 'google_health';
  exerciseType: string | null;
  perceivedDifficulty: WorkoutPerceivedDifficulty | null;
  preWorkout: boolean;
  caloriesKcal: number | null;
  avgHrBpm: number | null;
  distanceMeters: number | null;
  elevationGainMeters: number | null;
  steps: number | null;
  sets: SimulatedSetRecord[];
  climbingRoutes: SimulatedClimbingRouteRecord[];
}

export interface SimulatedDayObservation {
  dateIso: string;
  healthLog: {
    steps: number;
    distanceMeters: number;
    activeCaloriesKcal: number;
    totalCaloriesKcal: number;
    activeMinutes: number;
    sleepMinutes: number;
    sleepDeepMinutes: number;
    sleepRemMinutes: number;
    sleepLightMinutes: number;
    sleepAwakeMinutes: number;
    sleepStartAt: string;
    sleepEndAt: string;
    restingHrBpm: number;
    hrvMs: number;
    spo2AvgPct: number;
    respiratoryRateBrpm: number;
    skinTempDeviationC: number;
  } | null;
  bodyMetric: {
    weightKg: number;
    bodyFatPct: number | null;
    muscleMassKg: number | null;
    waistCm: number | null;
    chestCm: number | null;
    hipCm: number | null;
    armCm: number | null;
    thighCm: number | null;
    source: BodyMetricSource;
  } | null;
  checkin: {
    energyScore: number | null;
    stressScore: number | null;
    tags: string[];
    discomforts: DailyDiscomfortMap;
    notes: string | null;
  } | null;
}

export interface ControllerDaySnapshot {
  dateIso: string;
  analytics: CoachAnalyticsResponseDTO;
  preWorkout: CoachPreWorkoutBriefingDTO;
  preWorkoutClimbing: CoachPreWorkoutBriefingDTO | null;
  bodyTelemetry: ReturnType<typeof import('../../src/server/services/fitness/body-telemetry.js').buildBodyTelemetry>;
  healthTelemetry: HealthTelemetryDTO;
  banner: FitnessBannerDTO;
  routineAudit: FitnessRoutineAuditDTO | null;
}

export interface AthletePolicyContext {
  dayIndex: number;
  dateIso: string;
  weekday: number; // 0 = Mon .. 6 = Sun
  directive: DailyDirective;
  state: LatentPhysiologyState;
  observation: SimulatedDayObservation;
  controller: ControllerDaySnapshot | null;
  config: PlantConfig;
  rng: SeededRng;
  exerciseCatalog: Map<string, ExerciseSeedDef>;
  routines: RoutineSeedDef[];
}

export interface AthletePolicy {
  id: string;
  decideWorkout: (ctx: AthletePolicyContext) => SimulatedWorkoutRecord | null;
}

export interface CausalCheckResult {
  checkpointDateIso: string;
  passed: boolean;
  diffs: string[];
}

export interface DayTraceRecord {
  dayIndex: number;
  dateIso: string;
  trueWeightKg: number;
  scaleWeightKg: number | null;
  emaWeightKg: number | null;
  trueSystemicFatigue: number;
  trueSquat1RmKg: number | null;
  trueBench1RmKg: number | null;
  readinessScore: number | null;
  trafficLight: CoachReadinessTrafficLight | null;
  assimilationStatus: string | null;
  activeSignalIds: string[];
  plateauActive: boolean;
  inferredIntakeRange: [number, number] | null;
  workoutKind: WorkoutActivityKind | null;
  workoutName: string | null;
  regressionExercises: string[];
  progressionActions: Record<string, string>;
}

export interface ScenarioSpec {
  id: string;
  title: string;
  config: PlantConfig;
  policy: AthletePolicy;
  directiveForDay: (dayIndex: number, dateIso: string, weekday: number, rng: SeededRng) => DailyDirective;
  causalCheckpoints: number[];
  runWeeklyScientist?: boolean;
  runWeeklyAudit?: boolean;
  dbPath?: string;
}

export interface SimulationTrace {
  scenarioId: string;
  title: string;
  seed: string;
  days: DayTraceRecord[];
  elapsedMs: number;
  digestSha256: string;
  hygieneErrors: string[];
  causalChecks: CausalCheckResult[];
  scientistStats: {
    hypothesesCreated: number;
    confirmedCount: number;
    refutedCount: number;
    playbookEntries: Array<{ slug: string; title: string; status: string }>;
  };
  finalVolumeCurves: Array<{
    muscleGroup: MuscleGroup;
    status: string;
    sweetSpotMinSets: number | null;
    sweetSpotMaxSets: number | null;
  }>;
  finalAudit: FitnessRoutineAuditDTO | null;
  finalEnergyFlux: {
    inferredIntakeKcal: number | null;
    inferredIntakeRange: [number, number] | null;
    watchUncertaintyPct: number;
  } | null;
  wrappedCheck?: {
    year: number;
    totalWorkouts: number;
    bestWeeklyStreak: number;
  } | null;
  finalState: LatentPhysiologyState;
  lastSnapshot: ControllerDaySnapshot | null;
}

export interface WilsonInterval {
  hits: number;
  trials: number;
  rate: number;
  ciLow: number;
  ciHigh: number;
}

export interface MonteCarloSuiteResult {
  id: string;
  title: string;
  trials: number;
  elapsedMs: number;
  primaryMetric: WilsonInterval;
  secondaryMetric?: WilsonInterval;
  notes: string;
}
