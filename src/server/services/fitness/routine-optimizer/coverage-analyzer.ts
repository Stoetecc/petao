import {
  getLocalizedMuscleGroupLabel,
  getLocalizedMuscleSubgroupLabel,
} from '../../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import { clamp, round1, round2 } from '../../../../shared/math.js';
import { getLibraryExercisesForSubgroup } from '../../../../shared/exercise-library.js';
import {
  getSubgroupAuditTier,
  isSubgroupAuditedInPreset,
  MUSCLE_GROUP_LABELS,
  MUSCLE_SUBGROUP_BY_ID,
  MUSCLE_SUBGROUP_DEFS,
} from '../../../../shared/muscle-taxonomy.js';
import type {
  CatalogSubgroupGapDTO,
  FitnessExerciseDTO,
  FitnessRoutineDTO,
  FitnessRoutineItemDTO,
  MuscleSubgroup,
  RoutineAuditPreset,
  RoutineAuditProfileDTO,
  RoutineOverlapItemDTO,
  SubgroupCoverageItemDTO,
  SubgroupCoverageStatus,
  SubgroupRoutineReferenceDTO,
} from '../../../../shared/types.js';
import { computeSetCapacityScore } from '../../analytics/health-features/workout-summary.js';
import {
  daysBetweenDates,
  getSecondarySynergyWeight,
  inferRoutineSplitKind,
  resolveItemSubgroups,
  type AuditWorkoutInput,
  type ExerciseDailyStatsMap,
  type InternalRoutineState,
} from './types-and-helpers.js';

export interface RoutineCoverageAnalysisInput {
  anchorDateIso: string;
  windowStartIso: string;
  activeExercises: ReadonlyArray<FitnessExerciseDTO>;
  activeRoutines: ReadonlyArray<FitnessRoutineDTO>;
  workouts: ReadonlyArray<AuditWorkoutInput>;
  exerciseById: ReadonlyMap<number, FitnessExerciseDTO>;
  weeklyWorkoutGoal: number;
  preset: RoutineAuditPreset;
  ignoredSet: ReadonlySet<MuscleSubgroup>;
  locale?: AppLocale;
}

export interface RoutineCoverageAnalysisResult {
  catalogGaps: CatalogSubgroupGapDTO[];
  directExercisesBySubgroup: Map<MuscleSubgroup, FitnessExerciseDTO[]>;
  climbingSessions28d: number;
  strengthSessions28d: number;
  exerciseDailyStats: ExerciseDailyStatsMap;
  internalRoutines: InternalRoutineState[];
  subgroups: SubgroupCoverageItemDTO[];
}

export function analyzeRoutineCoverage(
  input: RoutineCoverageAnalysisInput
): RoutineCoverageAnalysisResult {
  const {
    anchorDateIso,
    windowStartIso,
    activeExercises,
    activeRoutines,
    workouts,
    exerciseById,
    weeklyWorkoutGoal,
    preset,
    ignoredSet,
  } = input;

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
  const exerciseDailyStats: ExerciseDailyStatsMap = new Map();

  for (const w of workouts) {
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

    const locale: AppLocale = input.locale ?? 'es';
    const en = locale === 'en';
    const locSg = getLocalizedMuscleSubgroupLabel(def.id, locale);
    let diagnosticNote: string;
    if (isIgnored) {
      diagnosticNote = en
        ? 'Ignored by your preferences (not a current goal).'
        : 'Ignorado por tus preferencias (no es objetivo actual).';
    } else if (status === 'covered') {
      diagnosticNote =
        climbImplicit >= def.mevWeeklySets && execDirect === 0
          ? en
            ? `Covered via climbing (~${climbImplicit} implicit sets/wk).`
            : `Cubierto vía escalada (~${climbImplicit} series/sem implícitas).`
          : en
            ? `Covered (${execEffective} effective sets/wk vs MEV ${def.mevWeeklySets}).`
            : `Cubierto (${execEffective} series efectivas/sem vs MEV ${def.mevWeeklySets}).`;
    } else if (status === 'synergy_covered') {
      diagnosticNote = en
        ? `Covered through synergy (${execEffective} effective sets/wk vs MEV ${def.mevWeeklySets}).`
        : `Cubierto por sinergia (${execEffective} ser/sem efectivas vs MEV ${def.mevWeeklySets}).`;
    } else if (status === 'structural_gap') {
      diagnosticNote =
        directCatalogCount === 0
          ? en
            ? '0 sets in 28d, not in any routine and no exercise created yet.'
            : '0 series en 28d, fuera de tus rutinas y sin ejercicio propio creado.'
          : en
            ? '0 sets in 28d; no active routine targets it.'
            : '0 series en 28d; ninguna rutina activa lo trabaja.';
    } else if (status === 'adherence_gap') {
      diagnosticNote = en
        ? `Planned in ${containing.map((r) => r.routineName).join(', ')}, but 0 sets logged in 28d.`
        : `Planificado en ${containing.map((r) => r.routineName).join(', ')}, pero con 0 series ejecutadas en 28d.`;
    } else if (status === 'indirect_only') {
      diagnosticNote = en
        ? `Only receives indirect/climbing stimulus (${execEffective} sets/wk), no direct work.`
        : `Solo recibe estímulo indirecto/escalada (${execEffective} ser/sem), sin trabajo directo.`;
    } else {
      diagnosticNote = en
        ? `Insufficient direct stimulus (${execEffective}/${def.mevWeeklySets} sets/wk MEV).`
        : `Estímulo directo insuficiente (${execEffective}/${def.mevWeeklySets} ser/sem MEV).`;
    }

    if (!isIgnored && isPriorityAntagonist && status !== 'covered' && status !== 'synergy_covered') {
      diagnosticNote += en
        ? ` High priority due to your ${climbingSessions28d} climbing sessions.`
        : ` Prioridad alta por tus ${climbingSessions28d} sesiones de escalada.`;
    }

    return {
      subgroup: def.id,
      label: locSg.label,
      shortLabel: locSg.shortLabel,
      parentGroup: def.parentGroup,
      parentLabel: en
        ? getLocalizedMuscleGroupLabel(def.parentGroup, 'en')
        : MUSCLE_GROUP_LABELS[def.parentGroup],
      functionHint: locSg.functionHint,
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

  return {
    catalogGaps,
    directExercisesBySubgroup,
    climbingSessions28d,
    strengthSessions28d,
    exerciseDailyStats,
    internalRoutines,
    subgroups,
  };
}
