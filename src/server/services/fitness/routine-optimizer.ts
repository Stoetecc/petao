import { clamp } from '../../../shared/math.js';
import { EXERCISE_LIBRARY } from '../../../shared/exercise-library.js';
import { MUSCLE_SUBGROUP_DEFS } from '../../../shared/muscle-taxonomy.js';
import type {
  DiscomfortSeverity,
  DiscomfortZoneId,
  FitnessExerciseDTO,
  FitnessRoutineAuditDTO,
  MuscleSubgroup,
  RoutineAuditPreset,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import { normalizeExerciseName } from './shared.js';
import { analyzeRoutineCoverage } from './routine-optimizer/coverage-analyzer.js';
import {
  generateEvolutionSignals,
  generateRoutinePatches,
} from './routine-optimizer/patch-and-signals.js';
import {
  resolveAuditBudget,
  type AuditWorkoutInput,
  type AuditWorkoutSetInput,
  type ComputeRoutineAuditParams,
} from './routine-optimizer/types-and-helpers.js';

export type {
  AuditWorkoutInput,
  AuditWorkoutSetInput,
  ComputeRoutineAuditParams,
};

export function computeSubgroupAndRoutineAudit(
  params: ComputeRoutineAuditParams
): FitnessRoutineAuditDTO {
  const windowDays = 28;
  const anchorDateIso = params.anchorDateIso;
  const windowStartIso = shiftDateIso(anchorDateIso, -(windowDays - 1));
  const activeExercises = params.exercises.filter((e) => !e.archived);
  const activeRoutines = params.routines.filter((r) => !r.archived);
  const weeklyWorkoutGoal = clamp(params.weeklyWorkoutGoal ?? 4, 1, 14);
  const preset: RoutineAuditPreset = params.preset ?? 'essential';
  const budget = resolveAuditBudget(preset, weeklyWorkoutGoal);
  const discomforts = params.activeDiscomforts ?? new Map<DiscomfortZoneId, DiscomfortSeverity>();
  const ignoredSet = new Set<MuscleSubgroup>(params.ignoredSubgroups ?? []);
  const ignoredSubgroups = [...ignoredSet];

  const exerciseById = new Map<number, FitnessExerciseDTO>();
  const existingNormNames = new Set<string>();
  for (const ex of activeExercises) {
    exerciseById.set(ex.id, ex);
    existingNormNames.add(normalizeExerciseName(ex.name));
  }

  const locale = params.locale ?? 'es';
  const coverage = analyzeRoutineCoverage({
    anchorDateIso,
    windowStartIso,
    activeExercises,
    activeRoutines,
    workouts: params.workouts,
    exerciseById,
    weeklyWorkoutGoal,
    preset,
    ignoredSet,
    locale,
  });

  const patches = generateRoutinePatches({
    preset,
    budget,
    subgroups: coverage.subgroups,
    internalRoutines: coverage.internalRoutines,
    directExercisesBySubgroup: coverage.directExercisesBySubgroup,
    existingNormNames,
    discomforts,
    locale,
  });

  const evolutionSignals = generateEvolutionSignals({
    internalRoutines: coverage.internalRoutines,
    exerciseDailyStats: coverage.exerciseDailyStats,
    exerciseById,
    discomforts,
    subgroups: coverage.subgroups,
    climbingSessions28d: coverage.climbingSessions28d,
    strengthSessions28d: coverage.strengthSessions28d,
    locale,
  });

  const auditedSubgroups = coverage.subgroups.filter((s) => s.auditedInPreset && !s.isIgnored);
  const catalogCoveredSubgroups = coverage.catalogGaps.filter((g) => !g.isGap).length;
  const plannedCoveredSubgroups =
    preset === 'bodybuilding'
      ? auditedSubgroups.filter((s) => s.plannedDirectWeeklySets > 0).length
      : auditedSubgroups.filter(
          (s) => s.plannedDirectWeeklySets > 0 || s.plannedEffectiveWeeklySets >= s.mevWeeklySets
        ).length;
  const executedCoveredSubgroups = auditedSubgroups.filter(
    (s) => s.status === 'covered' || s.status === 'synergy_covered'
  ).length;
  const synergyCoveredSubgroups = auditedSubgroups.filter(
    (s) => s.status === 'synergy_covered'
  ).length;
  const untrainedSubgroupsCount = auditedSubgroups.filter(
    (s) =>
      s.executedDirectWeeklySets === 0 &&
      s.climbingImplicitWeeklySets < s.mevWeeklySets &&
      s.status !== 'synergy_covered'
  ).length;

  return {
    windowDays,
    anchorDateIso,
    preset,
    ignoredSubgroups,
    weeklyWorkoutGoal,
    maxRecommendedPatches: budget.maxPatches,
    climbingSessions28d: coverage.climbingSessions28d,
    strengthSessions28d: coverage.strengthSessions28d,
    totalSubgroups: auditedSubgroups.length,
    totalCatalogSubgroups: MUSCLE_SUBGROUP_DEFS.length,
    catalogCoveredSubgroups,
    catalogGapCount: coverage.catalogGaps.length - catalogCoveredSubgroups,
    plannedCoveredSubgroups,
    executedCoveredSubgroups,
    synergyCoveredSubgroups,
    untrainedSubgroupsCount,
    catalogGaps: coverage.catalogGaps,
    subgroups: coverage.subgroups,
    routineProfiles: coverage.internalRoutines.map((r) => r.profile),
    patches,
    evolutionSignals,
  };
}

export { EXERCISE_LIBRARY };
