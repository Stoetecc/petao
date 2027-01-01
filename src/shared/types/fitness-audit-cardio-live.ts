import type {
  ClimbingColorId,
} from './common.js';
import type {
  CardioAerobicEfficiencyTrendDTO,
  CardioActivitySubtype,
  CardioBestEffortDTO,
  ExerciseEquipment,
  ExerciseEquipmentStatsDTO,
  ExerciseLibraryItemDTO,
  ExerciseLoadMode,
  ExercisePreviousMarkDTO,
  FitnessWorkoutDTO,
  MuscleGroup,
  MuscleSubgroup,
  RoutineAuditPreset,
  RoutineSplitAffinity,
  SubgroupAuditTier,
  WorkoutHrZonesDTO,
  WorkoutPerceivedDifficulty,
  WorkoutSetType,
} from './fitness.js';

export interface CatalogSubgroupGapDTO {
  subgroup: MuscleSubgroup;
  label: string;
  shortLabel: string;
  parentGroup: MuscleGroup;
  parentLabel: string;
  functionHint: string;
  directCatalogCount: number;
  secondaryCatalogCount: number;
  isGap: boolean;
  isClimbingAntagonist: boolean;
  recommendedLibraryItems: ExerciseLibraryItemDTO[];
}

export type SubgroupCoverageStatus =
  | 'covered'
  | 'synergy_covered'
  | 'understimulated'
  | 'indirect_only'
  | 'adherence_gap'
  | 'structural_gap';

export interface SubgroupRoutineReferenceDTO {
  routineId: number;
  routineName: string;
  routineColor: string;
  directSetsPerSession: number;
}

export interface SubgroupCoverageItemDTO {
  subgroup: MuscleSubgroup;
  label: string;
  shortLabel: string;
  parentGroup: MuscleGroup;
  parentLabel: string;
  functionHint: string;
  mevWeeklySets: number;
  mavWeeklySets: [number, number];
  executedDirectWeeklySets: number;
  executedIndirectWeeklySets: number;
  climbingImplicitWeeklySets: number;
  executedEffectiveWeeklySets: number;
  plannedDirectWeeklySets: number;
  plannedIndirectWeeklySets: number;
  plannedEffectiveWeeklySets: number;
  directCatalogCount: number;
  routinesContaining: SubgroupRoutineReferenceDTO[];
  daysSinceLastDirectSet: number | null;
  status: SubgroupCoverageStatus;
  auditTier: SubgroupAuditTier;
  auditedInPreset: boolean;
  isClimbingAntagonist: boolean;
  isPriorityAntagonist: boolean;
  priorityScore: number;
  isIgnored: boolean;
  diagnosticNote: string;
}

export interface RoutineOverlapItemDTO {
  subgroup: MuscleSubgroup;
  label: string;
  directSetsPerSession: number;
  exercisesCount: number;
  exerciseNames: string[];
}

export interface RoutineAuditProfileDTO {
  routineId: number;
  routineName: string;
  routineColor: string;
  splitKind: RoutineSplitAffinity;
  totalSets: number;
  exercisesCount: number;
  sessionsLast28d: number;
  estimatedWeeklyFreq: number;
  designWeeklyFreq: number;
  avgDurationMinutes: number | null;
  primarySubgroupsCovered: MuscleSubgroup[];
  overlappedSubgroups: RoutineOverlapItemDTO[];
}

export type RoutinePatchKind = 'add' | 'swap' | 'adjust_sets';

export interface RoutinePatchProposalDTO {
  id: string;
  source: 'procedural' | 'llm';
  kind: RoutinePatchKind;
  routineId: number;
  routineName: string;
  routineColor: string;
  targetSubgroup: MuscleSubgroup;
  targetSubgroupLabel: string;
  muscleGroup: MuscleGroup;
  exerciseId: number | null;
  librarySlug: string | null;
  exerciseName: string;
  equipment: ExerciseEquipment | null;
  replaceRoutineItemId: number | null;
  replaceExerciseName: string | null;
  targetSets: number;
  targetRepsMin: number;
  targetRepsMax: number | null;
  deltaSets: number;
  reason: string;
  priorityScore: number;
}

export type RoutineEvolutionSignalKind =
  | 'exercise_plateau'
  | 'discomfort_conflict'
  | 'session_too_long'
  | 'climbing_antagonist_gap'
  | 'low_adherence_routine';

export interface RoutineEvolutionSignalDTO {
  id: string;
  kind: RoutineEvolutionSignalKind;
  severity: 'info' | 'warn';
  routineId: number | null;
  routineName: string | null;
  exerciseId: number | null;
  exerciseName: string | null;
  subgroup: MuscleSubgroup | null;
  title: string;
  detail: string;
  suggestedAction: string;
}

export interface FitnessRoutineAuditDTO {
  windowDays: number;
  anchorDateIso: string;
  preset: RoutineAuditPreset;
  ignoredSubgroups: MuscleSubgroup[];
  weeklyWorkoutGoal: number;
  maxRecommendedPatches: number;
  climbingSessions28d: number;
  strengthSessions28d: number;
  totalSubgroups: number;
  totalCatalogSubgroups: number;
  catalogCoveredSubgroups: number;
  catalogGapCount: number;
  plannedCoveredSubgroups: number;
  executedCoveredSubgroups: number;
  synergyCoveredSubgroups: number;
  untrainedSubgroupsCount: number;
  catalogGaps: CatalogSubgroupGapDTO[];
  subgroups: SubgroupCoverageItemDTO[];
  routineProfiles: RoutineAuditProfileDTO[];
  patches: RoutinePatchProposalDTO[];
  evolutionSignals: RoutineEvolutionSignalDTO[];
}

export interface CoachRoutineAdvisorResponseDTO {
  summary: string;
  rationaleBullets: string[];
  patches: RoutinePatchProposalDTO[];
  model: string;
  ms: number;
}

export type CardioOverviewWindow = '30d' | '90d' | '365d' | 'all';

export interface CardioRouteSessionItemDTO extends FitnessWorkoutDTO {
  subtype: CardioActivitySubtype;
  subtypeLabel: string;
  aerobicLoadScore: number;
  aerobicEfficiencyMetersPerBeat: number | null;
  cardiacDriftPct: number | null;
  bestSplitPaceSecPerKm: number | null;
  elevationLossMeters: number | null;
  minAltitudeMeters: number | null;
  maxAltitudeMeters: number | null;
  hasGpsTrack: boolean;
  gpsScopeMissing: boolean;
  miniTrack: Array<[number, number]>;
}

export type CardioPersonalRecordId =
  | 'longest_distance'
  | 'highest_elevation'
  | 'fastest_session_pace'
  | 'fastest_km_split'
  | 'longest_duration';

export interface CardioPersonalRecordDTO {
  id: CardioPersonalRecordId;
  label: string;
  valueLabel: string;
  subLabel: string;
  workoutId: number;
  workoutName: string;
  dateIso: string;
  placeLabel: string | null;
  inCurrentWindow: boolean;
}

export interface CardioExploredPlaceDTO {
  label: string;
  sessionsCount: number;
  totalDistanceKm: number;
  totalElevationGainMeters: number;
  bestPaceSecPerKm: number | null;
  lastVisitedIso: string;
}

export interface CardioWeeklyPointDTO {
  weekStartIso: string;
  sessionsCount: number;
  distanceKm: number;
  durationMinutes: number;
  elevationGainMeters: number;
  aerobicLoadScore: number;
  avgHrBpm: number | null;
  avgPaceSecPerKm: number | null;
  aerobicEfficiencyMetersPerBeat: number | null;
  lowZoneMinutes: number;
  highZoneMinutes: number;
}

export interface CardioRoutesOverviewDTO {
  todayIso: string;
  window: CardioOverviewWindow;
  kpis: {
    sessionsCount: number;
    prevSessionsCount: number | null;
    gpsSessionsCount: number;
    totalDistanceKm: number;
    prevDistanceKm: number | null;
    totalDurationMinutes: number;
    prevDurationMinutes: number | null;
    totalElevationGainMeters: number;
    prevElevationGainMeters: number | null;
    totalAerobicLoadScore: number;
    prevAerobicLoadScore: number | null;
    totalCaloriesKcal: number | null;
    avgPaceSecPerKm: number | null;
    avgSpeedKmh: number | null;
    avgHrBpm: number | null;
    maxHrBpm: number | null;
    avgCadenceSpm: number | null;
    aerobicEfficiencyMetersPerBeat: number | null;
    avgCardiacDriftPct: number | null;
    exploredPlacesCount: number;
  };
  hrZones: WorkoutHrZonesDTO | null;
  lowIntensityPct: number | null;
  highIntensityPct: number | null;
  records: CardioPersonalRecordDTO[];
  bestEfforts?: CardioBestEffortDTO[];
  aerobicEfficiencyTrend?: CardioAerobicEfficiencyTrendDTO | null;
  places: CardioExploredPlaceDTO[];
  weeklySeries: CardioWeeklyPointDTO[];
  workouts: CardioRouteSessionItemDTO[];
}

// ==========================================
// Live Workout Sync & Wear OS Pairing
// ==========================================

export type LiveWorkoutUpdatedBy = 'web' | 'wear';

export interface SharedDraftSetRow {
  uid: string;
  setType: WorkoutSetType;
  weightInput: string;
  loadLabel: string | null;
  repsInput: string;
  rirInput: string;
  isCompleted: boolean;
  completedAt?: number | null;
  dirtyByUser?: boolean;
  updatedAtMs?: number;
}

export interface SharedDraftSuggestedTarget {
  recommendedWeightKg: number | null;
  recommendedReps: number | null;
  recommendedRir: number | null;
  progressionAction: 'push' | 'hold' | 'deload' | 'new';
  rationale: string;
  lastEquipment?: ExerciseEquipment | null;
}

export interface SharedDraftExerciseBlock {
  uid?: string;
  exerciseId: number;
  equipment: ExerciseEquipment | null;
  targetHint: string | null;
  defaultReps: number | null;
  routineItemNotes?: string | null;
  blockNote?: string;
  suggestedTarget?: SharedDraftSuggestedTarget | null;
  sets: SharedDraftSetRow[];
  updatedAtMs?: number;
}

export interface SharedDraftClimbingRoute {
  uid: string;
  colors: ClimbingColorId[];
  manualGradeInput: string;
  attempts: number;
  isCompleted: boolean;
  completedAt?: number | null;
  notes: string;
  updatedAtMs?: number;
}

export interface SharedDraftClimbingPlan {
  progressionAction: 'push' | 'hold' | 'deload' | 'new';
  recommendedMinRoutes: number;
  recommendedMaxRoutes: number;
  warmupColors: ClimbingColorId[];
  workingColors: ClimbingColorId[];
  projectColors: ClimbingColorId[];
  recommendedMaxAttempts: number;
  climbingMusclesFreshnessPct: number;
  targetSummary: string;
  guidance: string;
}

export interface SharedDraftTacticalBriefing {
  trafficLight: 'green' | 'amber' | 'red';
  trafficReason: string;
  llmAdvice: {
    headline: string;
    strategySummary: string;
    warnings: string[];
    adjustments: string[];
  } | null;
}

export interface SharedActiveWorkoutDraft {
  clientRequestId?: string;
  sessionKind?: 'strength' | 'indoor_climbing';
  editingWorkoutId?: number | null;
  routineId: number | null;
  name: string;
  dateIso: string;
  startedAt: number;
  frozenFinishedAt?: number | null;
  frozenDurationMinutes?: number | null;
  manualDurationInput?: string;
  notes: string;
  perceivedDifficulty?: WorkoutPerceivedDifficulty | null;
  alreadySyncedToHevy?: boolean;
  preWorkout: boolean;
  /** Si es true, la sesión se registra como descarga autorregulada (sin pisar marcas normales). */
  isDeload?: boolean;
  /** Snapshot reversible de series previas por uid de bloque al activar Modo Descarga en vivo. */
  preDeloadSetsByBlockUid?: Record<string, { targetHint: string | null; sets: SharedDraftSetRow[] }>;
  /** Si es false, descarta atómicamente los timestamps individuales completedAt al guardar la sesión. */
  recordItemTimestamps?: boolean;
  /** Preset de descanso (segundos) sincronizado entre móvil y Wear OS (`0` = desactivado). */
  restAlertSec?: number | null;
  blocks: SharedDraftExerciseBlock[];
  climbingRoutes?: SharedDraftClimbingRoute[];
  climbingPlan?: SharedDraftClimbingPlan | null;
  tacticalBriefing?: SharedDraftTacticalBriefing | null;
  metaUpdatedAtMs?: number;
  structureUpdatedAtMs?: number;
  deletedItemUids?: string[];
}

export interface LiveExerciseLiteDTO {
  id: number;
  name: string;
  muscleGroup: MuscleGroup;
  equipment: ExerciseEquipment | null;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  loadOptions: string[];
  notes: string | null;
  best1RmKg: number | null;
  previousSession: ExercisePreviousMarkDTO | null;
  byEquipment: ExerciseEquipmentStatsDTO[];
}

export interface LiveWorkoutStateDTO {
  revision: number;
  updatedAt: number;
  updatedBy: LiveWorkoutUpdatedBy;
  unchanged?: boolean;
  draft: SharedActiveWorkoutDraft | null;
  exercises: LiveExerciseLiteDTO[];
}

export interface WearPairingCodeDTO {
  code: string;
  expiresAt: number;
  ttlSeconds: number;
}

export interface WearPairingRedeemResponseDTO {
  ok: true;
  token: string;
  appVersion: string;
  timeZone: string;
}
