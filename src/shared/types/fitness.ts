import type {
  BannerWidgetId,
  ClimbingColorId,
} from './common.js';
import type {
  HealthOverviewDTO,
} from './health.js';
import type {
  HevyWorkoutSyncInfoDTO,
} from './integrations.js';

import type {
  MuscleGroup,
  MuscleSubgroup,
  RoutineAuditPreset,
  RoutineSplitAffinity,
  SubgroupAuditTier,
} from '../muscle-taxonomy.js';
export type {
  MuscleGroup,
  MuscleSubgroup,
  RoutineAuditPreset,
  RoutineSplitAffinity,
  SubgroupAuditTier,
};

export * from './fitness-audit-cardio-live.js';

export type ExerciseEquipment =
  | 'barbell'
  | 'dumbbell'
  | 'machine'
  | 'cable'
  | 'bodyweight'
  | 'kettlebell'
  | 'band'
  | 'cardio'
  | 'other';

export type ExerciseLoadMode = 'weight' | 'assisted' | 'bodyweight' | 'options' | 'custom_number';

export type WorkoutSetType = 'warmup' | 'normal' | 'dropset' | 'failure';
export type WorkoutPerceivedDifficulty = 'easy' | 'just_right' | 'hard' | 'max_effort';
export type BodyMetricSource =
  | 'manual'
  | 'google_health'
  | 'health_connect'
  | 'fitbit'
  | 'home_assistant';
export type HealthLogSource = 'google_health' | 'webhook' | 'manual';

export interface ExercisePreviousSetDTO {
  setNumber: number;
  setType: WorkoutSetType;
  weightKg: number;
  loadLabel: string | null;
  reps: number;
  rir: number | null;
}

export interface ExercisePreviousMarkDTO {
  workoutId: number;
  workoutName: string;
  dateIso: string;
  lastBlockNote?: string | null;
  sets: ExercisePreviousSetDTO[];
}

export interface ExerciseEquipmentStatsDTO {
  equipment: ExerciseEquipment;
  workoutCount: number;
  bestWeightKg: number | null;
  best1RmKg: number | null;
  previousSession: ExercisePreviousMarkDTO | null;
}

export interface FitnessExerciseDTO {
  id: number;
  name: string;
  muscleGroup: MuscleGroup;
  secondaryMuscles: MuscleGroup[];
  primarySubgroups: MuscleSubgroup[];
  secondarySubgroups: MuscleSubgroup[];
  equipment: ExerciseEquipment | null;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  loadOptions: string[];
  notes: string | null;
  archived: boolean;
  workoutCount: number;
  bestWeightKg: number | null;
  best1RmKg: number | null;
  previousSession: ExercisePreviousMarkDTO | null;
  byEquipment: ExerciseEquipmentStatsDTO[];
  createdAt: number;
  updatedAt: number;
}

export interface FitnessRoutineItemDTO {
  id: number;
  exerciseId: number;
  exerciseName: string;
  muscleGroup: MuscleGroup;
  secondaryMuscles: MuscleGroup[];
  primarySubgroups: MuscleSubgroup[];
  secondarySubgroups: MuscleSubgroup[];
  equipment: ExerciseEquipment | null;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  loadOptions: string[];
  sortOrder: number;
  targetSets: number;
  targetRepsMin: number;
  targetRepsMax: number | null;
  notes: string | null;
  best1RmKg: number | null;
  previousSession: ExercisePreviousMarkDTO | null;
}

export interface FitnessRoutineDTO {
  id: number;
  name: string;
  description: string | null;
  color: string;
  sortOrder: number;
  archived: boolean;
  items: FitnessRoutineItemDTO[];
  lastPerformedDateIso: string | null;
  workoutCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface FitnessWorkoutSetDTO {
  id: number;
  exerciseId: number;
  exerciseName: string;
  muscleGroup: MuscleGroup;
  primarySubgroups?: MuscleSubgroup[];
  secondarySubgroups?: MuscleSubgroup[];
  equipment: ExerciseEquipment | null;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  setNumber: number;
  setType: WorkoutSetType;
  weightKg: number;
  loadLabel: string | null;
  reps: number;
  rir: number | null;
  isCompleted: boolean;
  isPr: boolean;
  completedAt?: number | null;
  blockNote?: string | null;
}

export interface FitnessClimbingRouteDTO {
  id: number;
  routeNumber: number;
  colors: ClimbingColorId[];
  manualGrade: string | null;
  gradeScore: number;
  displayLabel: string;
  shortBadge: string;
  attempts: number;
  isCompleted: boolean;
  isPr: boolean;
  completedAt?: number | null;
  notes: string | null;
}

export interface WorkoutHrZonesDTO {
  lightSec: number;
  moderateSec: number;
  vigorousSec: number;
  peakSec: number;
  totalSec: number;
}

export interface WorkoutRouteBboxDTO {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  startLat: number;
  startLon: number;
  endLat: number;
  endLon: number;
  spanNorthSouthMeters: number;
  spanEastWestMeters: number;
}

export interface WorkoutKmSplitDTO {
  km: number;
  distanceMeters: number;
  durationSec: number;
  paceSecPerKm: number;
  avgHrBpm: number | null;
  maxHrBpm: number | null;
  elevationGainMeters: number | null;
  elevationLossMeters: number | null;
  cadenceSpm: number | null;
  isPartial: boolean;
}

export interface WorkoutTelemetryPointDTO {
  tSec: number;
  distMeters: number | null;
  lat: number | null;
  lon: number | null;
  altMeters: number | null;
  hrBpm: number | null;
  paceSecPerKm: number | null;
  cadenceSpm: number | null;
}

export type CardioActivitySubtype =
  | 'walking'
  | 'hiking'
  | 'running'
  | 'cycling'
  | 'other_cardio';

export type CardioBestEffortDistanceId = '400m' | '1k' | '3k' | '5k' | '10k' | 'hm';

export interface CardioBestEffortRawDTO {
  durationSec: number;
  paceSecPerKm: number;
  avgHrBpm: number | null;
}

export interface CardioBestEffortDTO {
  distanceId: CardioBestEffortDistanceId;
  label: string;
  distanceMeters: number;
  durationSec: number;
  paceSecPerKm: number;
  avgHrBpm: number | null;
  workoutId: number;
  workoutName: string;
  dateIso: string;
  subtype: CardioActivitySubtype;
  subtypeLabel: string;
  inCurrentWindow: boolean;
}

export interface CardioAerobicEfficiencyTrendDTO {
  subtype: CardioActivitySubtype;
  subtypeLabel: string;
  qualifyingSessionsCount: number;
  earlySessionsCount: number;
  recentSessionsCount: number;
  earlyMetersPerBeat: number;
  recentMetersPerBeat: number;
  deltaMetersPerBeat: number;
  deltaPct: number | null;
}

export interface WorkoutTelemetrySummaryDTO {
  maxHrBpm: number | null;
  minHrBpm: number | null;
  avgHrBpm: number | null;
  avgCadenceSpm: number | null;
  strideLengthMeters: number | null;
  bestSplitPaceSecPerKm: number | null;
  minAltitudeMeters: number | null;
  maxAltitudeMeters: number | null;
  elevationGainMeters: number | null;
  elevationLossMeters: number | null;
  cardiacDriftPct: number | null;
  movingSeconds: number | null;
  pointCount: number;
  bestEfforts?: Partial<Record<CardioBestEffortDistanceId, CardioBestEffortRawDTO>>;
}

export interface WorkoutTelemetryResponseDTO {
  workoutId: number;
  available: boolean;
  fromCache: boolean;
  hasGpsExpected: boolean;
  hasGpsTrack: boolean;
  gpsScopeMissing: boolean;
  placeLabel: string | null;
  deviceName: string | null;
  hrZones: WorkoutHrZonesDTO | null;
  bbox: WorkoutRouteBboxDTO | null;
  summary: WorkoutTelemetrySummaryDTO;
  splits: WorkoutKmSplitDTO[];
  series: WorkoutTelemetryPointDTO[];
  sourceError: string | null;
  fetchedAt: number | null;
}

export interface FitnessWorkoutDTO {
  id: number;
  routineId: number | null;
  routineName: string | null;
  name: string;
  dateIso: string;
  startedAt: number;
  finishedAt: number | null;
  durationMinutes: number;
  notes: string | null;
  perceivedDifficulty?: WorkoutPerceivedDifficulty | null;
  preWorkout: boolean;
  isDeload?: boolean;
  source: string;
  externalId: string | null;
  linkedSource: string | null;
  linkedExternalId: string | null;
  exerciseType: string | null;
  activityKind: WorkoutActivityKind;
  caloriesKcal: number | null;
  avgHrBpm: number | null;
  distanceMeters: number | null;
  paceSecPerKm: number | null;
  elevationGainMeters: number | null;
  steps: number | null;
  activeZoneMinutes: number | null;
  hasGps: boolean;
  gpsImported: boolean;
  routePlaceLabel: string | null;
  deviceName: string | null;
  maxHrBpm: number | null;
  cadenceAvgSpm: number | null;
  strideLengthMeters: number | null;
  hrZones: WorkoutHrZonesDTO | null;
  sets: FitnessWorkoutSetDTO[];
  climbingRoutes: FitnessClimbingRouteDTO[];
  totalSets: number;
  totalVolumeKg: number;
  totalRoutes: number;
  completedRoutes: number;
  bestClimbingGrade: string | null;
  prCount: number;
  exerciseNames: string[];
  hevySync: HevyWorkoutSyncInfoDTO | null;
  createdAt: number;
  updatedAt: number;
}

export interface ExerciseHistoryPointDTO {
  workoutId: number;
  dateIso: string;
  workoutName: string;
  equipment: ExerciseEquipment | null;
  maxWeightKg: number;
  estimated1RmKg: number;
  totalVolumeKg: number;
  bestSetReps: number;
  setsCount: number;
}

export type WorkoutActivityKind = 'strength' | 'indoor_climbing' | 'walking' | 'other';

export interface FitnessHeatmapActivityBreakdownDTO {
  kind: WorkoutActivityKind;
  count: number;
  minutes: number;
}

export interface BodyMetricDTO {
  id: number;
  dateIso: string;
  measuredAt: number;
  source: BodyMetricSource;
  weightKg: number | null;
  bodyFatPct: number | null;
  muscleMassKg: number | null;
  waistCm: number | null;
  chestCm: number | null;
  hipCm: number | null;
  armCm: number | null;
  thighCm: number | null;
  notes: string | null;
  updatedAt: number;
}

export interface FitnessSummaryDTO {
  workoutsTotal: number;
  workoutsThisYear: number;
  workoutsThisMonth: number;
  workoutsThisWeek: number;
  minutesThisYear: number;
  volumeKgThisYear: number;
  volumeKgThisMonth: number;
  volumeKgThisWeek: number;
  prsThisYear: number;
  currentStreakWeeks: number;
  latestWeightKg: number | null;
  weightDelta30dKg: number | null;
  latestBodyFatPct: number | null;
  latestWaistCm: number | null;
}

export interface FitnessOverviewDTO {
  summary: FitnessSummaryDTO;
  exercises: FitnessExerciseDTO[];
  routines: FitnessRoutineDTO[];
  recentWorkouts: FitnessWorkoutDTO[];
  bodyMetrics: BodyMetricDTO[];
  heatmap365: Array<{
    date: string;
    count: number;
    minutes: number;
    volumeKg: number;
    level: 0 | 1 | 2 | 3 | 4;
    activities: FitnessHeatmapActivityBreakdownDTO[];
  }>;
  availableYears: number[];
  heatmapYear: number | null;
  health: HealthOverviewDTO;
}

export type BannerSeverity = 'alert' | 'warning' | 'positive' | 'info';
export type BannerIconKey =
  | 'dumbbell'
  | 'flame'
  | 'award'
  | 'scale'
  | 'heart'
  | 'moon'
  | 'trophy'
  | 'target'
  | 'play'
  | 'activity'
  | 'trending'
  | 'calendar'
  | 'footprints'
  | 'alert'
  | 'mountain';
export type BannerAccent =
  | 'emerald'
  | 'orange'
  | 'amber'
  | 'cyan'
  | 'sky'
  | 'violet'
  | 'rose'
  | 'zinc';

export interface BannerCardDTO {
  id: BannerWidgetId;
  title: string;
  icon: BannerIconKey;
  accent: BannerAccent;
  value: number | string | null;
  decimals?: number;
  unit?: string | null;
  subtitle: string;
  severity: BannerSeverity;
  reason?: string | null;
  trend?: {
    deltaPct: number | null;
    direction: 'up' | 'down' | 'flat';
    goodWhen: 'up' | 'down' | 'neutral';
  } | null;
  sparkline?: number[] | null;
  progress?: { current: number; target: number } | null;
  weekDots?: boolean[] | null;
  action?:
    | { type: 'start_routine'; routineId: number; label: string }
    | { type: 'start_climbing'; label: string }
    | { type: 'goto'; subTab: 'sessions' | 'routines' | 'body'; label: string }
    | null;
}

export interface FitnessBannerDTO {
  todayIso: string;
  slots: BannerWidgetId[];
  custom: BannerCardDTO[];
  dynamic: BannerCardDTO[];
  catalog: Array<{
    id: BannerWidgetId;
    title: string;
    description: string;
    available: boolean;
  }>;
}

export interface ExerciseLibraryItemDTO {
  slug: string;
  name: string;
  muscleGroup: MuscleGroup;
  secondaryMuscles: MuscleGroup[];
  primarySubgroups: MuscleSubgroup[];
  secondarySubgroups: MuscleSubgroup[];
  equipment: ExerciseEquipment;
  loadMode: ExerciseLoadMode;
  defaultSets: number;
  defaultRepsMin: number;
  defaultRepsMax: number;
  cues: string;
}
