import { clamp, round1, round2 } from '../../../shared/math.js';
import { DISCOMFORT_ZONE_BY_ID } from '../../../shared/checkins.js';
import { EXERCISE_LIBRARY, getLibraryExercisesForSubgroup } from '../../../shared/exercise-library.js';
import {
  getSubgroupAuditTier,
  inferExerciseClassification,
  isSubgroupAuditedInPreset,
  MUSCLE_GROUP_LABELS,
  MUSCLE_SUBGROUP_BY_ID,
  MUSCLE_SUBGROUP_DEFS,
  type MuscleSubgroupDef,
} from '../../../shared/muscle-taxonomy.js';
import type {
  CatalogSubgroupGapDTO,
  DiscomfortSeverity,
  DiscomfortZoneId,
  ExerciseEquipment,
  ExerciseLibraryItemDTO,
  FitnessExerciseDTO,
  FitnessRoutineAuditDTO,
  FitnessRoutineDTO,
  FitnessRoutineItemDTO,
  MuscleGroup,
  MuscleSubgroup,
  RoutineAuditPreset,
  RoutineAuditProfileDTO,
  RoutineEvolutionSignalDTO,
  RoutineOverlapItemDTO,
  RoutinePatchProposalDTO,
  RoutineSplitAffinity,
  SubgroupCoverageItemDTO,
  SubgroupCoverageStatus,
  SubgroupRoutineReferenceDTO,
} from '../../../shared/types.js';
import { daysDistanceIso, shiftDateIso } from '../../utils/time.js';
import { computeSetCapacityScore } from '../analytics/health-features/workout-summary.js';
import { normalizeExerciseName } from './shared.js';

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
}

const INTRA_GROUP_SYNERGY_WEIGHT = 0.7;
const CROSS_GROUP_SYNERGY_WEIGHT = 0.5;

interface AuditBudget {
  maxPatches: number;
  maxPatchesPerRoutine: number;
  maxRoutineSetsForAdd: number;
  swapThresholdSets: number;
}

function resolveAuditBudget(preset: RoutineAuditPreset, weeklyWorkoutGoal: number): AuditBudget {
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

function getSecondarySynergyWeight(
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

function daysBetweenDates(earlierIso: string, laterIso: string): number {
  return Math.max(0, daysDistanceIso(earlierIso, laterIso));
}

function resolveItemSubgroups(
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

function inferRoutineSplitKind(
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

function getDiscomfortPenaltyForSubgroup(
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

function pickBestLibraryCandidate(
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

export function computeSubgroupAndRoutineAudit(
  params: ComputeRoutineAuditParams
): FitnessRoutineAuditDTO {
  const windowDays = 28;
  const anchorDateIso = params.anchorDateIso;
  const windowStartIso = shiftDateIso(anchorDateIso, -(windowDays - 1));
  const activeExercises = params.exercises.filter((e) => !e.archived);
  const activeRoutines = params.routines.filter((r) => !r.archived);
  const weeklyWorkoutGoal = clamp(params.weeklyWorkoutGoal ?? 4, 1, 14);
  const preset: RoutineAuditPreset = params.preset ?? 'balanced';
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

  // 1. Catalog coverage & gaps per subgroup
  const directExercisesBySubgroup = new Map<MuscleSubgroup, FitnessExerciseDTO[]>();
  const secondaryCountBySubgroup = new Map<MuscleSubgroup, number>();
  for (const def of MUSCLE_SUBGROUP_DEFS) {
    directExercisesBySubgroup.set(def.id, []);
    secondaryCountBySubgroup.set(def.id, 0);
  }

  for (const ex of activeExercises) {
    const { primary, secondary } = resolveItemSubgroups(
      {
        exerciseId: ex.id,
        exerciseName: ex.name,
        muscleGroup: ex.muscleGroup,
        secondaryMuscles: ex.secondaryMuscles,
        primarySubgroups: ex.primarySubgroups,
        secondarySubgroups: ex.secondarySubgroups,
      },
      exerciseById
    );
    for (const sg of primary) {
      directExercisesBySubgroup.get(sg)?.push(ex);
    }
    for (const sg of secondary) {
      secondaryCountBySubgroup.set(sg, (secondaryCountBySubgroup.get(sg) ?? 0) + 1);
    }
  }

  const catalogGaps: CatalogSubgroupGapDTO[] = MUSCLE_SUBGROUP_DEFS.map((def) => {
    const directList = directExercisesBySubgroup.get(def.id) ?? [];
    const secondaryCount = secondaryCountBySubgroup.get(def.id) ?? 0;
    const isGap = directList.length === 0;
    return {
      subgroup: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      parentGroup: def.parentGroup,
      parentLabel: MUSCLE_GROUP_LABELS[def.parentGroup],
      functionHint: def.functionHint,
      directCatalogCount: directList.length,
      secondaryCatalogCount: secondaryCount,
      isGap,
      isClimbingAntagonist: def.isClimbingAntagonist,
      recommendedLibraryItems: isGap ? getLibraryExercisesForSubgroup(def.id) : [],
    };
  });

  // 2. Executed sets & climbing sessions in 28d window (plus last stimulus date across all passed workouts)
  const executedDirect28d = new Map<MuscleSubgroup, number>();
  const executedIndirect28d = new Map<MuscleSubgroup, number>();
  const lastDirectDateBySubgroup = new Map<MuscleSubgroup, string>();

  let climbingSessions28d = 0;
  let strengthSessions28d = 0;
  const routineSessions28d = new Map<number, number>();
  const routineSessionsByName28d = new Map<string, number>();
  const routineDurationsById = new Map<number, number[]>();
  const routineDurationsByName = new Map<string, number[]>();
  // Best e1RM & average RIR per (exerciseId, dateIso) across all passed workouts (for plateau detection)
  const exerciseDailyStats = new Map<number, Map<string, { bestE1rm: number; rirSum: number; rirCount: number }>>();

  for (const w of params.workouts) {
    if (w.dateIso > anchorDateIso) continue;
    const inWindow = w.dateIso >= windowStartIso;
    const isClimbing =
      w.activityKind === 'indoor_climbing' &&
      (w.climbingRoutesCount > 0 || w.durationMinutes >= 20);

    if (inWindow && isClimbing) {
      climbingSessions28d += 1;
    }

    if (isClimbing) {
      for (const def of MUSCLE_SUBGROUP_DEFS) {
        if (def.climbingStimulusPerSession >= 1.5) {
          const prev = lastDirectDateBySubgroup.get(def.id);
          if (!prev || w.dateIso > prev) {
            lastDirectDateBySubgroup.set(def.id, w.dateIso);
          }
        }
      }
    }

    const completedSets = w.sets.filter((s) => s.isCompleted && s.setType !== 'warmup');
    if (completedSets.length === 0) continue;

    if (w.durationMinutes >= 15 && w.durationMinutes <= 240) {
      if (w.routineId != null) {
        const list = routineDurationsById.get(w.routineId) ?? [];
        list.push(w.durationMinutes);
        routineDurationsById.set(w.routineId, list);
      } else if (w.routineName) {
        const key = w.routineName.trim().toLowerCase();
        const list = routineDurationsByName.get(key) ?? [];
        list.push(w.durationMinutes);
        routineDurationsByName.set(key, list);
      }
    }

    if (inWindow) {
      strengthSessions28d += 1;
      if (w.routineId != null) {
        routineSessions28d.set(w.routineId, (routineSessions28d.get(w.routineId) ?? 0) + 1);
      } else if (w.routineName) {
        const key = w.routineName.trim().toLowerCase();
        routineSessionsByName28d.set(key, (routineSessionsByName28d.get(key) ?? 0) + 1);
      }
    }

    for (const s of completedSets) {
      if (s.reps != null && Number.isFinite(s.reps) && s.reps > 0) {
        const exMeta = exerciseById.get(s.exerciseId);
        const loadMode = exMeta?.loadMode ?? 'weight';
        const capScore = computeSetCapacityScore({
          loadMode,
          weightKg: s.weightKg ?? 0,
          reps: s.reps,
          rir: s.rir,
          setType: s.setType as 'normal' | 'warmup' | 'dropset' | 'failure',
        });
        if (capScore > 0) {
          const byDate = exerciseDailyStats.get(s.exerciseId) ?? new Map();
          const prev = byDate.get(w.dateIso) ?? { bestE1rm: 0, rirSum: 0, rirCount: 0 };
          if (capScore > prev.bestE1rm) prev.bestE1rm = capScore;
          if (s.rir != null && Number.isFinite(s.rir)) {
            prev.rirSum += s.rir;
            prev.rirCount += 1;
          }
          byDate.set(w.dateIso, prev);
          exerciseDailyStats.set(s.exerciseId, byDate);
        }
      }

      const { primary, secondary } = resolveItemSubgroups(s, exerciseById);
      for (const sg of primary) {
        const prev = lastDirectDateBySubgroup.get(sg);
        if (!prev || w.dateIso > prev) {
          lastDirectDateBySubgroup.set(sg, w.dateIso);
        }
        if (inWindow) {
          executedDirect28d.set(sg, (executedDirect28d.get(sg) ?? 0) + 1);
        }
      }
      if (inWindow) {
        for (const sg of secondary) {
          const weight = getSecondarySynergyWeight(primary, s.muscleGroup, sg);
          executedIndirect28d.set(sg, (executedIndirect28d.get(sg) ?? 0) + weight);
        }
      }
    }
  }

  // 3. Routine profiles & planned weekly volume
  const plannedDirectWeekly = new Map<MuscleSubgroup, number>();
  const plannedIndirectWeekly = new Map<MuscleSubgroup, number>();
  const routinesBySubgroup = new Map<MuscleSubgroup, SubgroupRoutineReferenceDTO[]>();
  const designWeeklyFreq =
    activeRoutines.length > 0 ? round2(clamp(weeklyWorkoutGoal / activeRoutines.length, 0.5, 2)) : 1;

  interface InternalRoutineState {
    routine: FitnessRoutineDTO;
    profile: RoutineAuditProfileDTO;
    templateWeeklyFreq: number;
    simulatedTotalSets: number;
    itemsBySubgroup: Map<MuscleSubgroup, Array<{ item: FitnessRoutineItemDTO; primary: MuscleSubgroup[] }>>;
  }

  const internalRoutines: InternalRoutineState[] = [];

  for (const rt of activeRoutines) {
    const sessionsById = routineSessions28d.get(rt.id) ?? 0;
    const sessionsByName = routineSessionsByName28d.get(rt.name.trim().toLowerCase()) ?? 0;
    const sessions28d = sessionsById > 0 ? sessionsById : sessionsByName;
    const estimatedWeeklyFreq =
      sessions28d > 0 ? round2(clamp(sessions28d / 4, 0.25, 4)) : designWeeklyFreq;
    // Separar diseño de adherencia: nunca juzgar la plantilla por debajo de su frecuencia de diseño
    const templateWeeklyFreq = round2(Math.max(designWeeklyFreq, estimatedWeeklyFreq));

    const durById = routineDurationsById.get(rt.id) ?? [];
    const durByName = routineDurationsByName.get(rt.name.trim().toLowerCase()) ?? [];
    const durations = durById.length >= 2 ? durById : durByName;
    const avgDurationMinutes =
      durations.length >= 2
        ? Math.round(durations.reduce((acc, d) => acc + d, 0) / durations.length)
        : null;

    const splitKind = inferRoutineSplitKind(rt.items, exerciseById);
    const subgroupDirectInRoutine = new Map<
      MuscleSubgroup,
      { sets: number; exerciseNames: Set<string>; items: FitnessRoutineItemDTO[] }
    >();
    const itemsBySubgroup = new Map<
      MuscleSubgroup,
      Array<{ item: FitnessRoutineItemDTO; primary: MuscleSubgroup[] }>
    >();

    let totalSets = 0;
    const primaryCoveredSet = new Set<MuscleSubgroup>();

    for (const it of rt.items) {
      const sets = Math.max(1, it.targetSets);
      totalSets += sets;
      const { primary, secondary } = resolveItemSubgroups(it, exerciseById);

      for (const sg of primary) {
        primaryCoveredSet.add(sg);
        plannedDirectWeekly.set(sg, (plannedDirectWeekly.get(sg) ?? 0) + sets * templateWeeklyFreq);
        const rec = subgroupDirectInRoutine.get(sg) ?? {
          sets: 0,
          exerciseNames: new Set<string>(),
          items: [],
        };
        rec.sets += sets;
        rec.exerciseNames.add(it.exerciseName);
        rec.items.push(it);
        subgroupDirectInRoutine.set(sg, rec);

        const list = itemsBySubgroup.get(sg) ?? [];
        list.push({ item: it, primary });
        itemsBySubgroup.set(sg, list);
      }

      for (const sg of secondary) {
        const weight = getSecondarySynergyWeight(primary, it.muscleGroup, sg);
        plannedIndirectWeekly.set(
          sg,
          (plannedIndirectWeekly.get(sg) ?? 0) + sets * weight * templateWeeklyFreq
        );
      }
    }

    const overlappedSubgroups: RoutineOverlapItemDTO[] = [];
    for (const [sg, rec] of subgroupDirectInRoutine.entries()) {
      const refs = routinesBySubgroup.get(sg) ?? [];
      refs.push({
        routineId: rt.id,
        routineName: rt.name,
        routineColor: rt.color,
        directSetsPerSession: rec.sets,
      });
      routinesBySubgroup.set(sg, refs);

      if (rec.sets >= 7 && rec.exerciseNames.size >= 2) {
        overlappedSubgroups.push({
          subgroup: sg,
          label: MUSCLE_SUBGROUP_BY_ID[sg].label,
          directSetsPerSession: rec.sets,
          exercisesCount: rec.exerciseNames.size,
          exerciseNames: [...rec.exerciseNames],
        });
      }
    }

    const profile: RoutineAuditProfileDTO = {
      routineId: rt.id,
      routineName: rt.name,
      routineColor: rt.color,
      splitKind,
      totalSets,
      exercisesCount: rt.items.length,
      sessionsLast28d: sessions28d,
      estimatedWeeklyFreq,
      designWeeklyFreq,
      avgDurationMinutes,
      primarySubgroupsCovered: [...primaryCoveredSet],
      overlappedSubgroups,
    };

    internalRoutines.push({
      routine: rt,
      profile,
      templateWeeklyFreq,
      simulatedTotalSets: totalSets,
      itemsBySubgroup,
    });
  }

  // 4. Subgroup coverage & status
  const climbingWeeklyFreq = climbingSessions28d / 4;
  const subgroups: SubgroupCoverageItemDTO[] = MUSCLE_SUBGROUP_DEFS.map((def) => {
    const execDirect = round1((executedDirect28d.get(def.id) ?? 0) / 4);
    const execIndirect = round1((executedIndirect28d.get(def.id) ?? 0) / 4);
    const climbImplicit = round1(climbingWeeklyFreq * def.climbingStimulusPerSession);
    const execEffective = round1(execDirect + execIndirect + climbImplicit);

    const planDirect = round1(plannedDirectWeekly.get(def.id) ?? 0);
    const planIndirect = round1(plannedIndirectWeekly.get(def.id) ?? 0);
    const planEffective = round1(planDirect + planIndirect + climbImplicit);

    const containing = routinesBySubgroup.get(def.id) ?? [];
    const lastDateIso = lastDirectDateBySubgroup.get(def.id) ?? null;
    const daysSinceLast = lastDateIso ? daysBetweenDates(lastDateIso, anchorDateIso) : null;
    const directCatalogCount = (directExercisesBySubgroup.get(def.id) ?? []).length;
    const auditTier = getSubgroupAuditTier(def.id);
    const isIgnored = ignoredSet.has(def.id);
    const auditedInPreset = !isIgnored && isSubgroupAuditedInPreset(def, preset, climbingSessions28d);

    let status: SubgroupCoverageStatus;
    if (
      execEffective >= def.mevWeeklySets &&
      (execDirect > 0 || climbImplicit >= def.mevWeeklySets)
    ) {
      status = 'covered';
    } else if (preset !== 'bodybuilding' && execEffective >= def.mevWeeklySets) {
      status = 'synergy_covered';
    } else if (
      execDirect === 0 &&
      climbImplicit < def.mevWeeklySets &&
      planDirect > 0
    ) {
      status = 'adherence_gap';
    } else if (
      execDirect === 0 &&
      execIndirect === 0 &&
      climbImplicit === 0 &&
      planDirect === 0
    ) {
      status = 'structural_gap';
    } else if (execDirect === 0 && planDirect === 0) {
      status = 'indirect_only';
    } else {
      status = 'understimulated';
    }

    const deficitRatio = clamp((def.mevWeeklySets - execEffective) / def.mevWeeklySets, 0, 1);
    const statusBase =
      status === 'structural_gap'
        ? 55
        : status === 'indirect_only'
          ? 45
          : status === 'understimulated'
            ? 35
            : status === 'adherence_gap'
              ? 28
              : 0;
    const isPriorityAntagonist = def.isClimbingAntagonist && climbingSessions28d > 0;
    const antagonistBoost = isPriorityAntagonist && status !== 'covered' && status !== 'synergy_covered' ? 20 : 0;
    const catalogPenalty =
      directCatalogCount === 0 && status !== 'covered' && status !== 'synergy_covered' ? 8 : 0;
    let priorityScore =
      !auditedInPreset || status === 'covered' || status === 'synergy_covered'
        ? 0
        : Math.min(100, Math.round(statusBase + deficitRatio * 25 + antagonistBoost + catalogPenalty));

    if (
      priorityScore > 0 &&
      preset === 'balanced' &&
      auditTier === 'detail' &&
      status === 'indirect_only' &&
      planEffective >= def.mevWeeklySets * 0.75
    ) {
      priorityScore = Math.max(5, priorityScore - 12);
    }

    let diagnosticNote: string;
    if (isIgnored) {
      diagnosticNote = 'Ignorado por tus preferencias (no es objetivo actual).';
    } else if (status === 'covered') {
      diagnosticNote =
        climbImplicit >= def.mevWeeklySets && execDirect === 0
          ? `Cubierto vía escalada (~${climbImplicit} series/sem implícitas).`
          : `Cubierto (${execEffective} series efectivas/sem vs MEV ${def.mevWeeklySets}).`;
    } else if (status === 'synergy_covered') {
      diagnosticNote = `Cubierto por sinergia (${execEffective} ser/sem efectivas vs MEV ${def.mevWeeklySets}).`;
    } else if (status === 'structural_gap') {
      diagnosticNote =
        directCatalogCount === 0
          ? '0 series en 28d, fuera de tus rutinas y sin ejercicio propio creado.'
          : '0 series en 28d; ninguna rutina activa lo trabaja.';
    } else if (status === 'adherence_gap') {
      diagnosticNote = `Planificado en ${containing.map((r) => r.routineName).join(', ')}, pero con 0 series ejecutadas en 28d.`;
    } else if (status === 'indirect_only') {
      diagnosticNote = `Solo recibe estímulo indirecto/escalada (${execEffective} ser/sem), sin trabajo directo.`;
    } else {
      diagnosticNote = `Estímulo directo insuficiente (${execEffective}/${def.mevWeeklySets} ser/sem MEV).`;
    }

    if (!isIgnored && isPriorityAntagonist && status !== 'covered' && status !== 'synergy_covered') {
      diagnosticNote += ` Prioridad alta por tus ${climbingSessions28d} sesiones de escalada.`;
    }

    return {
      subgroup: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      parentGroup: def.parentGroup,
      parentLabel: MUSCLE_GROUP_LABELS[def.parentGroup],
      functionHint: def.functionHint,
      mevWeeklySets: def.mevWeeklySets,
      mavWeeklySets: def.mavWeeklySets,
      executedDirectWeeklySets: execDirect,
      executedIndirectWeeklySets: execIndirect,
      climbingImplicitWeeklySets: climbImplicit,
      executedEffectiveWeeklySets: execEffective,
      plannedDirectWeeklySets: planDirect,
      plannedIndirectWeeklySets: planIndirect,
      plannedEffectiveWeeklySets: planEffective,
      directCatalogCount,
      routinesContaining: containing,
      daysSinceLastDirectSet: daysSinceLast,
      status,
      auditTier,
      auditedInPreset,
      isClimbingAntagonist: def.isClimbingAntagonist,
      isPriorityAntagonist,
      priorityScore,
      isIgnored,
      diagnosticNote,
    };
  });

  // 5. Procedural patch proposals (scaled by preset and weeklyWorkoutGoal)
  const patches: RoutinePatchProposalDTO[] = [];
  const usedSwapItemIds = new Set<number>();
  const addedExerciseIdsByRoutine = new Map<number, Set<number>>();
  const addedLibrarySlugsByRoutine = new Map<number, Set<string>>();
  const addedNormNamesByRoutine = new Map<number, Set<string>>();
  const patchCountByRoutine = new Map<number, number>();
  const subgroupById = new Map(subgroups.map((s) => [s.subgroup, s]));
  const simulatedDirectWeeklyBySubgroup = new Map<MuscleSubgroup, number>(
    subgroups.map((s) => [s.subgroup, s.plannedDirectWeeklySets])
  );

  const deficitCandidates = subgroups
    .filter((s) => {
      if (!s.auditedInPreset) return false;
      if (s.status === 'covered' || s.status === 'synergy_covered') return false;
      if (
        preset !== 'bodybuilding' &&
        s.status === 'indirect_only' &&
        s.plannedEffectiveWeeklySets >= s.mevWeeklySets
      ) {
        return false;
      }
      if (s.status === 'structural_gap' || s.status === 'indirect_only') return true;
      if (s.status === 'understimulated' && s.plannedEffectiveWeeklySets < s.mevWeeklySets) return true;
      return false;
    })
    .sort((a, b) => b.priorityScore - a.priorityScore || a.executedEffectiveWeeklySets - b.executedEffectiveWeeklySets);

  for (const sg of deficitCandidates) {
    if (patches.length >= budget.maxPatches) break;
    if (internalRoutines.length === 0) break;

    const def = MUSCLE_SUBGROUP_BY_ID[sg.subgroup];
    const disc = getDiscomfortPenaltyForSubgroup(def, discomforts);
    if (disc.blocked || disc.maxSeverity >= 2) continue; // Respect active moderate/severe discomforts

    // Choose best routine
    const scoredRoutines = internalRoutines
      .filter((rt) => (patchCountByRoutine.get(rt.routine.id) ?? 0) < budget.maxPatchesPerRoutine)
      .map((rt) => {
        const splitMatch = def.splitAffinity.includes(rt.profile.splitKind) ? 40 : 0;
        const sameGroupInRoutine = rt.routine.items.some((it) => it.muscleGroup === def.parentGroup)
          ? 20
          : 0;
        if (splitMatch === 0 && sameGroupInRoutine === 0) {
          return null;
        }
        const alreadyHasSubgroup = rt.itemsBySubgroup.has(sg.subgroup);
        const canAdjustSets = alreadyHasSubgroup && sg.plannedEffectiveWeeklySets < sg.mevWeeklySets;
        if (alreadyHasSubgroup && !canAdjustSets) {
          return null;
        }
        const headroomScore = Math.max(0, 22 - rt.simulatedTotalSets);
        const overlapBonus = rt.profile.overlappedSubgroups.length > 0 ? 12 : 0;
        const score =
          splitMatch +
          sameGroupInRoutine +
          headroomScore +
          overlapBonus -
          (disc.maxSeverity === 2 ? 10 : 0);
        return { rt, score, canAdjustSets };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null && x.score > 0)
      .sort((a, b) => b.score - a.score);

    const bestChoice = scoredRoutines[0];
    if (!bestChoice) continue;

    const targetRt = bestChoice.rt;
    const addedExIds = addedExerciseIdsByRoutine.get(targetRt.routine.id) ?? new Set<number>();
    const addedLibSlugs = addedLibrarySlugsByRoutine.get(targetRt.routine.id) ?? new Set<string>();
    const addedNormNames = addedNormNamesByRoutine.get(targetRt.routine.id) ?? new Set<string>();
    const rtItemIds = new Set([
      ...targetRt.routine.items.map((it) => it.exerciseId),
      ...addedExIds,
    ]);
    const rtItemNormNames = new Set([
      ...targetRt.routine.items.map((it) => normalizeExerciseName(it.exerciseName)),
      ...addedNormNames,
    ]);

    // Case A: adjust_sets if routine already contains an exercise for this subgroup but is short on sets
    if (bestChoice.canAdjustSets) {
      const existingEntry = targetRt.itemsBySubgroup.get(sg.subgroup)?.[0];
      const isLowAdherenceRoutine =
        targetRt.profile.sessionsLast28d > 0 &&
        targetRt.profile.estimatedWeeklyFreq < targetRt.profile.designWeeklyFreq * 0.6;
      if (
        existingEntry &&
        !usedSwapItemIds.has(existingEntry.item.id) &&
        existingEntry.item.targetSets < 4 &&
        !(isLowAdherenceRoutine && existingEntry.item.targetSets >= 3)
      ) {
        // Evaluar el diseño con la frecuencia objetivo de la plantilla (nunca inflar series por baja adherencia)
        const freq = Math.max(0.5, targetRt.templateWeeklyFreq);
        const weeklyDeficit = def.mevWeeklySets - sg.plannedEffectiveWeeklySets;
        const delta = Math.min(
          4 - existingEntry.item.targetSets,
          Math.max(1, Math.ceil(weeklyDeficit / freq - 1e-9))
        );
        const nextSets = Math.min(4, existingEntry.item.targetSets + delta);
        const currentWeekly = round1(existingEntry.item.targetSets * freq);
        const nextWeekly = round1(sg.plannedEffectiveWeeklySets + delta * freq);
        const reachesMev = nextWeekly >= def.mevWeeklySets;
        patches.push({
          id: `proc-adj-${targetRt.routine.id}-${existingEntry.item.id}-${sg.subgroup}`,
          source: 'procedural',
          kind: 'adjust_sets',
          routineId: targetRt.routine.id,
          routineName: targetRt.routine.name,
          routineColor: targetRt.routine.color,
          targetSubgroup: sg.subgroup,
          targetSubgroupLabel: sg.label,
          muscleGroup: def.parentGroup,
          exerciseId: existingEntry.item.exerciseId,
          librarySlug: null,
          exerciseName: existingEntry.item.exerciseName,
          equipment: existingEntry.item.equipment,
          replaceRoutineItemId: existingEntry.item.id,
          replaceExerciseName: existingEntry.item.exerciseName,
          targetSets: nextSets,
          targetRepsMin: existingEntry.item.targetRepsMin,
          targetRepsMax: existingEntry.item.targetRepsMax,
          deltaSets: delta,
          reason:
            `Según tu objetivo (~${freq} ses/sem de "${targetRt.routine.name}"), ${existingEntry.item.targetSets} series/sesión ` +
            `aportan ~${currentWeekly} series/sem (efectivas de ${sg.shortLabel}: ${sg.plannedEffectiveWeeklySets}, MEV ${def.mevWeeklySets}). ` +
            (reachesMev
              ? `Subir a ${nextSets} series/sesión alcanza ~${nextWeekly}/sem.`
              : `Subir a ${nextSets} series/sesión te acerca (~${nextWeekly}/sem) sin inflar el volumen por sesión.`),
          priorityScore: sg.priorityScore,
        });
        targetRt.simulatedTotalSets += delta;
        usedSwapItemIds.add(existingEntry.item.id);
        patchCountByRoutine.set(targetRt.routine.id, (patchCountByRoutine.get(targetRt.routine.id) ?? 0) + 1);
        continue;
      }
    }

    // Pick candidate exercise (first from user's catalog not already in routine, else from library)
    const userCandidates = (directExercisesBySubgroup.get(sg.subgroup) ?? []).filter(
      (ex) => !rtItemIds.has(ex.id) && !rtItemNormNames.has(normalizeExerciseName(ex.name))
    );
    const chosenUserEx = userCandidates[0] ?? null;
    const chosenLib = chosenUserEx
      ? null
      : pickBestLibraryCandidate(sg.subgroup, existingNormNames, addedLibSlugs, rtItemNormNames);
    if (!chosenUserEx && !chosenLib) continue;

    const exName = chosenUserEx ? chosenUserEx.name : chosenLib!.name;
    const exEquip: ExerciseEquipment | null = chosenUserEx
      ? chosenUserEx.equipment
      : chosenLib!.equipment;
    const defaultSets = chosenLib ? chosenLib.defaultSets : 3;
    const defaultRepsMin = chosenLib ? chosenLib.defaultRepsMin : 10;
    const defaultRepsMax = chosenLib ? chosenLib.defaultRepsMax : 15;

    // Look for swap opportunity if routine has overlapped subgroup or >= 18 sets
    let swapCandidate: FitnessRoutineItemDTO | null = null;
    let swapSubgroupLabel = '';
    let swapSubgroupId: MuscleSubgroup | null = null;

    for (const ov of targetRt.profile.overlappedSubgroups) {
      const ovCov = subgroupById.get(ov.subgroup);
      const ovItems = targetRt.itemsBySubgroup.get(ov.subgroup) ?? [];
      // Pick the last item in that overlapped subgroup that isn't already swapped and won't drop planned sets below MEV
      const replaceable = [...ovItems]
        .reverse()
        .find((entry) => {
          if (usedSwapItemIds.has(entry.item.id)) return false;
          const remaining = (ovCov?.plannedDirectWeeklySets ?? ov.directSetsPerSession) -
            entry.item.targetSets * targetRt.templateWeeklyFreq;
          return remaining >= MUSCLE_SUBGROUP_BY_ID[ov.subgroup].mevWeeklySets;
        });
      if (replaceable) {
        swapCandidate = replaceable.item;
        swapSubgroupLabel = ov.label;
        swapSubgroupId = ov.subgroup;
        break;
      }
    }

    // Secondary swap check: if routine >= swapThresholdSets and has any subgroup with >= 2 items where removing 1 stays >= MEV
    if (!swapCandidate && targetRt.simulatedTotalSets >= budget.swapThresholdSets) {
      for (const [ovSg, ovItems] of targetRt.itemsBySubgroup.entries()) {
        if (ovItems.length < 2) continue;
        const ovCov = subgroupById.get(ovSg);
        const replaceable = [...ovItems].reverse().find((entry) => {
          if (usedSwapItemIds.has(entry.item.id)) return false;
          const remaining =
            (simulatedDirectWeeklyBySubgroup.get(ovSg) ?? ovCov?.plannedDirectWeeklySets ?? 0) -
            entry.item.targetSets * targetRt.templateWeeklyFreq;
          return remaining >= MUSCLE_SUBGROUP_BY_ID[ovSg].mevWeeklySets;
        });
        if (replaceable) {
          swapCandidate = replaceable.item;
          swapSubgroupLabel = MUSCLE_SUBGROUP_BY_ID[ovSg].shortLabel;
          swapSubgroupId = ovSg;
          break;
        }
      }
    }

    const recordAddedExerciseToRoutine = () => {
      if (chosenUserEx) {
        addedExIds.add(chosenUserEx.id);
        addedExerciseIdsByRoutine.set(targetRt.routine.id, addedExIds);
      }
      if (chosenLib) {
        addedLibSlugs.add(chosenLib.slug);
        addedLibrarySlugsByRoutine.set(targetRt.routine.id, addedLibSlugs);
      }
      addedNormNames.add(normalizeExerciseName(exName));
      addedNormNamesByRoutine.set(targetRt.routine.id, addedNormNames);
    };

    if (swapCandidate) {
      usedSwapItemIds.add(swapCandidate.id);
      if (swapSubgroupId) {
        const curSim = simulatedDirectWeeklyBySubgroup.get(swapSubgroupId) ?? 0;
        const deltaWeekly = swapCandidate.targetSets * targetRt.templateWeeklyFreq;
        simulatedDirectWeeklyBySubgroup.set(
          swapSubgroupId,
          Math.max(0, round1(curSim - deltaWeekly))
        );
      }
      recordAddedExerciseToRoutine();
      const targetSets = swapCandidate.targetSets;
      patches.push({
        id: `proc-swap-${targetRt.routine.id}-${swapCandidate.id}-${sg.subgroup}`,
        source: 'procedural',
        kind: 'swap',
        routineId: targetRt.routine.id,
        routineName: targetRt.routine.name,
        routineColor: targetRt.routine.color,
        targetSubgroup: sg.subgroup,
        targetSubgroupLabel: sg.label,
        muscleGroup: def.parentGroup,
        exerciseId: chosenUserEx?.id ?? null,
        librarySlug: chosenLib?.slug ?? null,
        exerciseName: exName,
        equipment: exEquip,
        replaceRoutineItemId: swapCandidate.id,
        replaceExerciseName: swapCandidate.exerciseName,
        targetSets,
        targetRepsMin: defaultRepsMin,
        targetRepsMax: defaultRepsMax,
        deltaSets: 0,
        reason: `En "${targetRt.routine.name}" ya hay solapamiento en ${swapSubgroupLabel}. Sustituir "${swapCandidate.exerciseName}" por "${exName}" activa ${sg.shortLabel} (0 → ${targetSets} ser/sesión) sin alargar el entreno.`,
        priorityScore: sg.priorityScore,
      });
      patchCountByRoutine.set(targetRt.routine.id, (patchCountByRoutine.get(targetRt.routine.id) ?? 0) + 1);
    } else if (targetRt.simulatedTotalSets < budget.maxRoutineSetsForAdd) {
      const setsToAdd = Math.min(
        defaultSets,
        Math.max(2, budget.maxRoutineSetsForAdd + 1 - targetRt.simulatedTotalSets)
      );
      recordAddedExerciseToRoutine();
      patches.push({
        id: `proc-add-${targetRt.routine.id}-${sg.subgroup}`,
        source: 'procedural',
        kind: 'add',
        routineId: targetRt.routine.id,
        routineName: targetRt.routine.name,
        routineColor: targetRt.routine.color,
        targetSubgroup: sg.subgroup,
        targetSubgroupLabel: sg.label,
        muscleGroup: def.parentGroup,
        exerciseId: chosenUserEx?.id ?? null,
        librarySlug: chosenLib?.slug ?? null,
        exerciseName: exName,
        equipment: exEquip,
        replaceRoutineItemId: null,
        replaceExerciseName: null,
        targetSets: setsToAdd,
        targetRepsMin: defaultRepsMin,
        targetRepsMax: defaultRepsMax,
        deltaSets: setsToAdd,
        reason: `"${targetRt.routine.name}" (${targetRt.simulatedTotalSets} series) encaja con ${sg.shortLabel}${sg.isPriorityAntagonist ? ' y equilibra tu carga de escalada' : ''}. Añadir ${setsToAdd}×${defaultRepsMin}-${defaultRepsMax} cubre este hueco.`,
        priorityScore: sg.priorityScore,
      });
      targetRt.simulatedTotalSets += setsToAdd;
      patchCountByRoutine.set(targetRt.routine.id, (patchCountByRoutine.get(targetRt.routine.id) ?? 0) + 1);
    }
  }

  // 6. Real evolution signals (plateaus, discomfort conflicts, session duration, climbing antagonists, low adherence)
  const evolutionSignals: RoutineEvolutionSignalDTO[] = [];

  // 6a. Exercise plateaus (4+ distinct sessions with no e1RM gain and RIR <= 2.5)
  const plateauCandidates: Array<{ signal: RoutineEvolutionSignalDTO; stagnantCount: number }> = [];
  const seenPlateauExercises = new Set<number>();
  for (const rt of internalRoutines) {
    for (const it of rt.routine.items) {
      if (seenPlateauExercises.has(it.exerciseId)) continue;
      const byDate = exerciseDailyStats.get(it.exerciseId);
      if (!byDate || byDate.size < 4) continue;
      const dates = [...byDate.keys()].sort();
      const last4 = dates.slice(-4).map((d) => byDate.get(d)!);
      const baselineE1rm = last4[0]!.bestE1rm;
      if (baselineE1rm <= 0) continue;
      const recent3 = last4.slice(1);
      const maxRecentE1rm = Math.max(...recent3.map((s) => s.bestE1rm));
      if (maxRecentE1rm > baselineE1rm * 1.005) continue;

      let rirSum = 0;
      let rirCount = 0;
      for (const s of recent3) {
        rirSum += s.rirSum;
        rirCount += s.rirCount;
      }
      const avgRir = rirCount > 0 ? rirSum / rirCount : null;
      if (avgRir !== null && avgRir > 2.5) continue;

      let stagnantCount = 3;
      for (let i = dates.length - 5; i >= 0; i--) {
        if (byDate.get(dates[i]!)!.bestE1rm >= maxRecentE1rm * 0.995) {
          stagnantCount += 1;
        } else {
          break;
        }
      }

      seenPlateauExercises.add(it.exerciseId);
      const { primary } = resolveItemSubgroups(it, exerciseById);
      plateauCandidates.push({
        stagnantCount,
        signal: {
          id: `sig-plateau-${it.exerciseId}`,
          kind: 'exercise_plateau',
          severity: 'warn',
          routineId: rt.routine.id,
          routineName: rt.routine.name,
          exerciseId: it.exerciseId,
          exerciseName: it.exerciseName,
          subgroup: primary[0] ?? null,
          title: `Posible estancamiento en ${it.exerciseName}`,
          detail:
            `${dates.length} sesiones registradas: sin mejora de e1RM en las últimas ${stagnantCount} ` +
            `(e1RM ~${round1(maxRecentE1rm)} kg vs ${round1(baselineE1rm)} kg` +
            (avgRir !== null ? `, RIR medio ${round1(avgRir)}` : '') +
            ').',
          suggestedAction:
            'Prueba variar el rango de repeticiones, añadir microcarga o rotar a una variante equivalente durante un bloque.',
        },
      });
    }
  }
  plateauCandidates
    .sort((a, b) => b.stagnantCount - a.stagnantCount)
    .slice(0, 4)
    .forEach((p) => evolutionSignals.push(p.signal));

  // 6b. Active discomfort conflicts (severity >= 2 in zones targeted by active routine items)
  const seenDiscomfortKeys = new Set<string>();
  let discomfortSignalCount = 0;
  for (const rt of internalRoutines) {
    if (discomfortSignalCount >= 4) break;
    for (const it of rt.routine.items) {
      if (discomfortSignalCount >= 4) break;
      const { primary } = resolveItemSubgroups(it, exerciseById);
      for (const sg of primary) {
        const def = MUSCLE_SUBGROUP_BY_ID[sg];
        for (const zone of def.discomfortZones) {
          const sev = discomforts.get(zone);
          if (!sev || sev < 2) continue;
          const key = `${rt.routine.id}:${zone}`;
          if (seenDiscomfortKeys.has(key)) continue;
          seenDiscomfortKeys.add(key);
          const zoneLabel = DISCOMFORT_ZONE_BY_ID[zone]?.label ?? zone;
          evolutionSignals.push({
            id: `sig-disc-${rt.routine.id}-${zone}`,
            kind: 'discomfort_conflict',
            severity: 'warn',
            routineId: rt.routine.id,
            routineName: rt.routine.name,
            exerciseId: it.exerciseId,
            exerciseName: it.exerciseName,
            subgroup: sg,
            title: `Molestia reciente en ${zoneLabel} (${sev}/3) · ${rt.routine.name}`,
            detail: `"${it.exerciseName}" carga principalmente ${def.shortLabel}, relacionado con la molestia que has registrado.`,
            suggestedAction:
              sev >= 3
                ? 'Evita o sustituye este ejercicio temporalmente hasta que remita el dolor.'
                : 'Reduce intensidad/rango o valora sustituirlo por una variante más amigable para la articulación.',
          });
          discomfortSignalCount += 1;
          break;
        }
        if (discomfortSignalCount >= 4) break;
      }
    }
  }

  // 6c. Overly long routines based on real duration
  for (const rt of internalRoutines) {
    const avgDur = rt.profile.avgDurationMinutes;
    if (avgDur !== null && (avgDur >= 80 || (avgDur >= 75 && rt.profile.totalSets >= 18))) {
      evolutionSignals.push({
        id: `sig-dur-${rt.routine.id}`,
        kind: 'session_too_long',
        severity: avgDur >= 90 ? 'warn' : 'info',
        routineId: rt.routine.id,
        routineName: rt.routine.name,
        exerciseId: null,
        exerciseName: null,
        subgroup: null,
        title: `"${rt.routine.name}" dura ${avgDur} min de media`,
        detail: `Planifica ${rt.profile.totalSets} series totales (${rt.profile.exercisesCount} ejercicios). A partir de ~75–80 min suele caer la calidad del estímulo.`,
        suggestedAction: 'Si quieres introducir un cambio, sustituye un ejercicio solapado antes que añadir más series.',
      });
    }
  }

  // 6d. Consolidated climbing antagonist gap (only when climbing >= 4 sessions in 28d)
  if (climbingSessions28d >= 4) {
    const missingAntagonists = subgroups.filter(
      (s) =>
        s.isPriorityAntagonist &&
        !s.isIgnored &&
        s.auditedInPreset &&
        s.executedDirectWeeklySets === 0 &&
        s.status !== 'covered' &&
        s.status !== 'synergy_covered'
    );
    if (missingAntagonists.length > 0) {
      const names = missingAntagonists.map((s) => s.shortLabel).join(', ');
      evolutionSignals.push({
        id: 'sig-climbing-antagonists',
        kind: 'climbing_antagonist_gap',
        severity: 'warn',
        routineId: null,
        routineName: null,
        exerciseId: null,
        exerciseName: null,
        subgroup: missingAntagonists[0]!.subgroup,
        title: `Antagonistas de escalada sin trabajo directo (${missingAntagonists.length})`,
        detail: `Llevas ${climbingSessions28d} sesiones de escalada en 28d sin series directas registradas de: ${names}.`,
        suggestedAction: 'Si ya los haces en calentamiento fuera de Petao, puedes ignorarlos en la pestaña Cobertura y ajustes.',
      });
    }
  }

  // 6e. Low adherence routine (only when user IS training strength regularly)
  if (strengthSessions28d >= 4) {
    for (const rt of internalRoutines) {
      if (rt.profile.sessionsLast28d <= 1) {
        evolutionSignals.push({
          id: `sig-adherence-${rt.routine.id}`,
          kind: 'low_adherence_routine',
          severity: 'info',
          routineId: rt.routine.id,
          routineName: rt.routine.name,
          exerciseId: null,
          exerciseName: null,
          subgroup: null,
          title: `Baja frecuencia real en "${rt.routine.name}"`,
          detail: `Solo ${rt.profile.sessionsLast28d} ${rt.profile.sessionsLast28d === 1 ? 'sesión' : 'sesiones'} en los últimos 28d frente a ${strengthSessions28d} sesiones totales de fuerza.`,
          suggestedAction: 'Es un tema de frecuencia/rotación, no de falta de series por sesión. No se inflará la plantilla.',
        });
      }
    }
  }

  evolutionSignals.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'warn' ? -1 : 1));

  const auditedSubgroups = subgroups.filter((s) => s.auditedInPreset && !s.isIgnored);
  const catalogCoveredSubgroups = catalogGaps.filter((g) => !g.isGap).length;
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
    climbingSessions28d,
    strengthSessions28d,
    totalSubgroups: auditedSubgroups.length,
    totalCatalogSubgroups: MUSCLE_SUBGROUP_DEFS.length,
    catalogCoveredSubgroups,
    catalogGapCount: catalogGaps.length - catalogCoveredSubgroups,
    plannedCoveredSubgroups,
    executedCoveredSubgroups,
    synergyCoveredSubgroups,
    untrainedSubgroupsCount,
    catalogGaps,
    subgroups,
    routineProfiles: internalRoutines.map((r) => r.profile),
    patches,
    evolutionSignals,
  };
}

export { EXERCISE_LIBRARY };
