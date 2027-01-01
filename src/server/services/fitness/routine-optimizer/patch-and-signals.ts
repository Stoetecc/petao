import {
  getLocalizedDiscomfortZoneLabel,
  getLocalizedMuscleSubgroupLabel,
} from '../../../../shared/domain-i18n.js';
import { getLocalizedLibraryExercise } from '../../../../shared/exercise-library-en.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import { round1 } from '../../../../shared/math.js';
import { DISCOMFORT_ZONE_BY_ID } from '../../../../shared/checkins.js';
import { MUSCLE_SUBGROUP_BY_ID } from '../../../../shared/muscle-taxonomy.js';
import type {
  DiscomfortSeverity,
  DiscomfortZoneId,
  ExerciseEquipment,
  FitnessExerciseDTO,
  FitnessRoutineItemDTO,
  MuscleSubgroup,
  RoutineAuditPreset,
  RoutineEvolutionSignalDTO,
  RoutinePatchProposalDTO,
  SubgroupCoverageItemDTO,
} from '../../../../shared/types.js';
import { normalizeExerciseName } from '../shared.js';
import {
  getDiscomfortPenaltyForSubgroup,
  pickBestLibraryCandidate,
  resolveItemSubgroups,
  type AuditBudget,
  type ExerciseDailyStatsMap,
  type InternalRoutineState,
} from './types-and-helpers.js';

export interface GenerateRoutinePatchesInput {
  preset: RoutineAuditPreset;
  budget: AuditBudget;
  subgroups: ReadonlyArray<SubgroupCoverageItemDTO>;
  internalRoutines: InternalRoutineState[];
  directExercisesBySubgroup: ReadonlyMap<MuscleSubgroup, FitnessExerciseDTO[]>;
  existingNormNames: ReadonlySet<string>;
  discomforts: ReadonlyMap<DiscomfortZoneId, DiscomfortSeverity>;
  locale?: AppLocale;
}

export function generateRoutinePatches(
  input: GenerateRoutinePatchesInput
): RoutinePatchProposalDTO[] {
  const {
    preset,
    budget,
    subgroups,
    internalRoutines,
    directExercisesBySubgroup,
    existingNormNames,
    discomforts,
  } = input;
  const locale: AppLocale = input.locale ?? 'es';
  const en = locale === 'en';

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
          reason: en
            ? `Based on your goal (~${freq} ses/wk of "${targetRt.routine.name}"), ${existingEntry.item.targetSets} sets/session ` +
              `yield ~${currentWeekly} sets/wk (effective ${sg.shortLabel}: ${sg.plannedEffectiveWeeklySets}, MEV ${def.mevWeeklySets}). ` +
              (reachesMev
                ? `Increasing to ${nextSets} sets/session reaches ~${nextWeekly}/wk.`
                : `Increasing to ${nextSets} sets/session gets you closer (~${nextWeekly}/wk) without bloating session volume.`)
            : `Según tu objetivo (~${freq} ses/sem de "${targetRt.routine.name}"), ${existingEntry.item.targetSets} series/sesión ` +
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

    const exName = chosenUserEx
      ? chosenUserEx.name
      : getLocalizedLibraryExercise(chosenLib!, locale).name;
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
          swapSubgroupLabel = getLocalizedMuscleSubgroupLabel(ovSg, locale).shortLabel;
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
        reason: en
          ? `"${targetRt.routine.name}" already has overlap in ${swapSubgroupLabel}. Swapping "${swapCandidate.exerciseName}" for "${exName}" activates ${sg.shortLabel} (0 → ${targetSets} sets/session) without lengthening the workout.`
          : `En "${targetRt.routine.name}" ya hay solapamiento en ${swapSubgroupLabel}. Sustituir "${swapCandidate.exerciseName}" por "${exName}" activa ${sg.shortLabel} (0 → ${targetSets} ser/sesión) sin alargar el entreno.`,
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
        reason: en
          ? `"${targetRt.routine.name}" (${targetRt.simulatedTotalSets} sets) fits ${sg.shortLabel}${sg.isPriorityAntagonist ? ' and balances your climbing load' : ''}. Adding ${setsToAdd}×${defaultRepsMin}-${defaultRepsMax} covers this gap.`
          : `"${targetRt.routine.name}" (${targetRt.simulatedTotalSets} series) encaja con ${sg.shortLabel}${sg.isPriorityAntagonist ? ' y equilibra tu carga de escalada' : ''}. Añadir ${setsToAdd}×${defaultRepsMin}-${defaultRepsMax} cubre este hueco.`,
        priorityScore: sg.priorityScore,
      });
      targetRt.simulatedTotalSets += setsToAdd;
      patchCountByRoutine.set(targetRt.routine.id, (patchCountByRoutine.get(targetRt.routine.id) ?? 0) + 1);
    }
  }

  return patches;
}

export interface GenerateEvolutionSignalsInput {
  internalRoutines: ReadonlyArray<InternalRoutineState>;
  exerciseDailyStats: ExerciseDailyStatsMap;
  exerciseById: ReadonlyMap<number, FitnessExerciseDTO>;
  discomforts: ReadonlyMap<DiscomfortZoneId, DiscomfortSeverity>;
  subgroups: ReadonlyArray<SubgroupCoverageItemDTO>;
  climbingSessions28d: number;
  strengthSessions28d: number;
  locale?: AppLocale;
}

export function generateEvolutionSignals(
  input: GenerateEvolutionSignalsInput
): RoutineEvolutionSignalDTO[] {
  const {
    internalRoutines,
    exerciseDailyStats,
    exerciseById,
    discomforts,
    subgroups,
    climbingSessions28d,
    strengthSessions28d,
  } = input;
  const locale: AppLocale = input.locale ?? 'es';
  const en = locale === 'en';

  // Real evolution signals (plateaus, discomfort conflicts, session duration, climbing antagonists, low adherence)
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
          title: en
            ? `Possible plateau on ${it.exerciseName}`
            : `Posible estancamiento en ${it.exerciseName}`,
          detail: en
            ? `${dates.length} logged sessions: no e1RM gain over the last ${stagnantCount} ` +
              `(e1RM ~${round1(maxRecentE1rm)} kg vs ${round1(baselineE1rm)} kg` +
              (avgRir !== null ? `, avg RIR ${round1(avgRir)}` : '') +
              ').'
            : `${dates.length} sesiones registradas: sin mejora de e1RM en las últimas ${stagnantCount} ` +
              `(e1RM ~${round1(maxRecentE1rm)} kg vs ${round1(baselineE1rm)} kg` +
              (avgRir !== null ? `, RIR medio ${round1(avgRir)}` : '') +
              ').',
          suggestedAction: en
            ? 'Try adjusting the rep range, adding micro-loading, or rotating to an equivalent variant for a block.'
            : 'Prueba variar el rango de repeticiones, añadir microcarga o rotar a una variante equivalente durante un bloque.',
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
          const zoneLabel = en
            ? getLocalizedDiscomfortZoneLabel(zone, 'en').label
            : (DISCOMFORT_ZONE_BY_ID[zone]?.label ?? zone);
          const sgShort = getLocalizedMuscleSubgroupLabel(sg, locale).shortLabel;
          evolutionSignals.push({
            id: `sig-disc-${rt.routine.id}-${zone}`,
            kind: 'discomfort_conflict',
            severity: 'warn',
            routineId: rt.routine.id,
            routineName: rt.routine.name,
            exerciseId: it.exerciseId,
            exerciseName: it.exerciseName,
            subgroup: sg,
            title: en
              ? `Recent discomfort in ${zoneLabel} (${sev}/3) · ${rt.routine.name}`
              : `Molestia reciente en ${zoneLabel} (${sev}/3) · ${rt.routine.name}`,
            detail: en
              ? `"${it.exerciseName}" primarily loads ${sgShort}, which matches the discomfort you logged.`
              : `"${it.exerciseName}" carga principalmente ${def.shortLabel}, relacionado con la molestia que has registrado.`,
            suggestedAction: en
              ? sev >= 3
                ? 'Avoid or temporarily swap this exercise until pain subsides.'
                : 'Lower intensity/range of motion or consider a more joint-friendly variant.'
              : sev >= 3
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
        title: en
          ? `"${rt.routine.name}" averages ${avgDur} min`
          : `"${rt.routine.name}" dura ${avgDur} min de media`,
        detail: en
          ? `Plans ${rt.profile.totalSets} total sets (${rt.profile.exercisesCount} exercises). Beyond ~75–80 min, stimulus quality tends to drop.`
          : `Planifica ${rt.profile.totalSets} series totales (${rt.profile.exercisesCount} ejercicios). A partir de ~75–80 min suele caer la calidad del estímulo.`,
        suggestedAction: en
          ? 'When making a change, swap an overlapping exercise instead of adding more sets.'
          : 'Si quieres introducir un cambio, sustituye un ejercicio solapado antes que añadir más series.',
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
        title: en
          ? `Climbing antagonists with no direct work (${missingAntagonists.length})`
          : `Antagonistas de escalada sin trabajo directo (${missingAntagonists.length})`,
        detail: en
          ? `You have ${climbingSessions28d} climbing sessions in 28d with zero direct sets logged for: ${names}.`
          : `Llevas ${climbingSessions28d} sesiones de escalada en 28d sin series directas registradas de: ${names}.`,
        suggestedAction: en
          ? 'If you already do them in a warm-up outside Petao, you can ignore them in Coverage & settings.'
          : 'Si ya los haces en calentamiento fuera de Petao, puedes ignorarlos en la pestaña Cobertura y ajustes.',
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
          title: en
            ? `Low real frequency for "${rt.routine.name}"`
            : `Baja frecuencia real en "${rt.routine.name}"`,
          detail: en
            ? `Only ${rt.profile.sessionsLast28d} ${rt.profile.sessionsLast28d === 1 ? 'session' : 'sessions'} in the last 28d out of ${strengthSessions28d} total strength sessions.`
            : `Solo ${rt.profile.sessionsLast28d} ${rt.profile.sessionsLast28d === 1 ? 'sesión' : 'sesiones'} en los últimos 28d frente a ${strengthSessions28d} sesiones totales de fuerza.`,
          suggestedAction: en
            ? 'This is a rotation/frequency issue, not a shortage of sets per session. The template will not be inflated.'
            : 'Es un tema de frecuencia/rotación, no de falta de series por sesión. No se inflará la plantilla.',
        });
      }
    }
  }

  evolutionSignals.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'warn' ? -1 : 1));
  return evolutionSignals;
}
