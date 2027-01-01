import { getLibraryExercisesForSubgroup } from '../../../../shared/exercise-library.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import {
  inferExerciseClassification,
  MUSCLE_SUBGROUP_BY_ID,
  type MuscleSubgroupDef,
} from '../../../../shared/muscle-taxonomy.js';
import type {
  DiscomfortSeverity,
  DiscomfortZoneId,
  ExerciseLibraryItemDTO,
  FitnessExerciseDTO,
  FitnessRoutineDTO,
  FitnessRoutineItemDTO,
  MuscleGroup,
  MuscleSubgroup,
  RoutineAuditPreset,
  RoutineAuditProfileDTO,
  RoutineSplitAffinity,
} from '../../../../shared/types.js';
import { daysDistanceIso } from '../../../utils/time.js';
import { normalizeExerciseName } from '../shared.js';

export interface AuditWorkoutSetInput {
  exerciseId: number;
  exerciseName: string;
  muscleGroup: MuscleGroup;
  secondaryMuscles?: MuscleGroup[];
  primarySubgroups?: MuscleSubgroup[];
  secondarySubgroups?: MuscleSubgroup[];
  isCompleted: boolean;
  setType: string;
  weightKg?: number | null;
  reps?: number | null;
  rir?: number | null;
}

export interface AuditWorkoutInput {
  id: number;
  dateIso: string;
  routineId?: number | null;
  routineName?: string | null;
  durationMinutes: number;
  activityKind: 'strength' | 'indoor_climbing' | 'walking' | 'other';
  sets: AuditWorkoutSetInput[];
  climbingRoutesCount: number;
}

export interface ComputeRoutineAuditParams {
  anchorDateIso: string;
  exercises: ReadonlyArray<FitnessExerciseDTO>;
  routines: ReadonlyArray<FitnessRoutineDTO>;
  workouts: ReadonlyArray<AuditWorkoutInput>;
  activeDiscomforts?: ReadonlyMap<DiscomfortZoneId, DiscomfortSeverity>;
  weeklyWorkoutGoal?: number;
  preset?: RoutineAuditPreset;
  ignoredSubgroups?: ReadonlyArray<MuscleSubgroup>;
  locale?: AppLocale;
}

const INTRA_GROUP_SYNERGY_WEIGHT = 0.7;
const CROSS_GROUP_SYNERGY_WEIGHT = 0.5;

export interface AuditBudget {
  maxPatches: number;
  maxPatchesPerRoutine: number;
  maxRoutineSetsForAdd: number;
  swapThresholdSets: number;
}

export interface InternalRoutineState {
  routine: FitnessRoutineDTO;
  profile: RoutineAuditProfileDTO;
  templateWeeklyFreq: number;
  simulatedTotalSets: number;
  itemsBySubgroup: Map<MuscleSubgroup, Array<{ item: FitnessRoutineItemDTO; primary: MuscleSubgroup[] }>>;
}

export type ExerciseDailyStatsMap = Map<
  number,
  Map<string, { bestE1rm: number; rirSum: number; rirCount: number }>
>;

export function resolveAuditBudget(preset: RoutineAuditPreset, weeklyWorkoutGoal: number): AuditBudget {
  if (preset === 'essential') {
    return {
      maxPatches: weeklyWorkoutGoal <= 3 ? 4 : weeklyWorkoutGoal <= 4 ? 5 : 6,
      maxPatchesPerRoutine: 2,
      maxRoutineSetsForAdd: weeklyWorkoutGoal <= 3 ? 17 : 18,
      swapThresholdSets: 16,
    };
  }
  if (preset === 'balanced') {
    return {
      maxPatches: weeklyWorkoutGoal <= 3 ? 5 : weeklyWorkoutGoal <= 4 ? 6 : 8,
      maxPatchesPerRoutine: 3,
      maxRoutineSetsForAdd: 18,
      swapThresholdSets: 18,
    };
  }
  return {
    maxPatches: 8,
    maxPatchesPerRoutine: 3,
    maxRoutineSetsForAdd: 20,
    swapThresholdSets: 18,
  };
}

export function getSecondarySynergyWeight(
  primarySubgroups: readonly MuscleSubgroup[],
  fallbackParentGroup: MuscleGroup,
  secondarySubgroup: MuscleSubgroup
): number {
  const primaryParents = new Set<MuscleGroup>();
  for (const sg of primarySubgroups) {
    primaryParents.add(MUSCLE_SUBGROUP_BY_ID[sg].parentGroup);
  }
  if (primaryParents.size === 0) {
    primaryParents.add(fallbackParentGroup);
  }
  const secParent = MUSCLE_SUBGROUP_BY_ID[secondarySubgroup].parentGroup;
  return primaryParents.has(secParent) ? INTRA_GROUP_SYNERGY_WEIGHT : CROSS_GROUP_SYNERGY_WEIGHT;
}

export function daysBetweenDates(earlierIso: string, laterIso: string): number {
  return Math.max(0, daysDistanceIso(earlierIso, laterIso));
}

export function resolveItemSubgroups(
  item: {
    exerciseId?: number;
    exerciseName: string;
    muscleGroup: MuscleGroup;
    secondaryMuscles?: readonly MuscleGroup[];
    primarySubgroups?: readonly MuscleSubgroup[];
    secondarySubgroups?: readonly MuscleSubgroup[];
  },
  exerciseById: ReadonlyMap<number, FitnessExerciseDTO>
): { primary: MuscleSubgroup[]; secondary: MuscleSubgroup[] } {
  const catalogEx = item.exerciseId != null ? exerciseById.get(item.exerciseId) : undefined;
  const rawPrimary =
    item.primarySubgroups && item.primarySubgroups.length > 0
      ? item.primarySubgroups
      : catalogEx?.primarySubgroups ?? [];
  const rawSecondary =
    item.secondarySubgroups && item.secondarySubgroups.length > 0
      ? item.secondarySubgroups
      : catalogEx?.secondarySubgroups ?? [];

  if (rawPrimary.length > 0) {
    const pSet = new Set<MuscleSubgroup>(rawPrimary);
    return {
      primary: [...rawPrimary],
      secondary: rawSecondary.filter((s) => !pSet.has(s)),
    };
  }

  const inferred = inferExerciseClassification({
    name: item.exerciseName,
    muscleGroup: catalogEx?.muscleGroup ?? item.muscleGroup,
    secondaryMuscles: catalogEx?.secondaryMuscles ?? item.secondaryMuscles,
    equipment: catalogEx?.equipment ?? null,
  });
  return {
    primary: inferred.primarySubgroups,
    secondary: inferred.secondarySubgroups,
  };
}

export function inferRoutineSplitKind(
  items: ReadonlyArray<FitnessRoutineItemDTO>,
  exerciseById: ReadonlyMap<number, FitnessExerciseDTO>
): RoutineSplitAffinity {
  let pushSets = 0;
  let pullSets = 0;
  let legsSets = 0;
  let coreSets = 0;
  let totalSets = 0;

  for (const it of items) {
    const sets = Math.max(1, it.targetSets);
    totalSets += sets;
    const { primary } = resolveItemSubgroups(it, exerciseById);
    const mg = it.muscleGroup;

    if (mg === 'quads' || mg === 'hamstrings' || mg === 'glutes' || mg === 'calves') {
      legsSets += sets;
    } else if (mg === 'core') {
      coreSets += sets;
    } else if (mg === 'chest' || mg === 'triceps') {
      pushSets += sets;
    } else if (mg === 'back' || mg === 'biceps' || mg === 'forearms') {
      pullSets += sets;
    } else if (mg === 'shoulders') {
      if (primary.includes('shoulders_rear') || primary.includes('shoulders_rotator_serratus')) {
        pullSets += sets;
      } else {
        pushSets += sets;
      }
    }
  }

  if (totalSets <= 0) return 'full';
  if (legsSets >= totalSets * 0.6) return 'legs';
  if (coreSets >= totalSets * 0.6) return 'core';
  if (pushSets >= totalSets * 0.6 && pullSets < totalSets * 0.25) return 'push';
  if (pullSets >= totalSets * 0.6 && pushSets < totalSets * 0.25) return 'pull';
  if (pushSets + pullSets >= totalSets * 0.7 && legsSets < totalSets * 0.2) return 'upper';
  return 'full';
}

export function getDiscomfortPenaltyForSubgroup(
  def: MuscleSubgroupDef,
  discomforts: ReadonlyMap<DiscomfortZoneId, DiscomfortSeverity>
): { blocked: boolean; maxSeverity: DiscomfortSeverity | 0 } {
  let maxSev: DiscomfortSeverity | 0 = 0;
  for (const z of def.discomfortZones) {
    const sev = discomforts.get(z);
    if (sev && sev > maxSev) maxSev = sev;
  }
  return { blocked: maxSev === 3, maxSeverity: maxSev };
}

export function pickBestLibraryCandidate(
  subgroup: MuscleSubgroup,
  existingNormNames: ReadonlySet<string>,
  excludedSlugs?: ReadonlySet<string>,
  excludedNormNames?: ReadonlySet<string>
): ExerciseLibraryItemDTO | null {
  const candidates = getLibraryExercisesForSubgroup(subgroup).filter(
    (c) =>
      (!excludedSlugs || !excludedSlugs.has(c.slug)) &&
      (!excludedNormNames || !excludedNormNames.has(normalizeExerciseName(c.name)))
  );
  if (candidates.length === 0) return null;
  const fresh = candidates.find(
    (c) => !existingNormNames.has(normalizeExerciseName(c.name))
  );
  return fresh ?? candidates[0] ?? null;
}
