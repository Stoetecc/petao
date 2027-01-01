import type { AppLocale } from '../../../shared/i18n.js';
import { round1, round2 } from '../../../shared/math.js';
import type {
  CoachExerciseTargetDTO,
  CoachMuscleFreshnessDTO,
  CoachReadinessTrafficLight,
  DiscomfortSeverity,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  WorkoutPerceivedDifficulty,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import {
  computeIntraSetFatigue,
  type WorkoutLogRow,
  type WorkoutSetRow,
} from '../analytics/index.js';
import {
  evaluateUnifiedTrafficLight,
  type UnifiedTrafficLightInput,
} from '../analytics/readiness.js';
import {
  computeAssistedPerformanceScore,
  computeEstimated1Rm,
  computeRirAdjustedEstimated1Rm,
} from '../fitness.js';
import { roundToIncrement } from './workout-briefing-cache.js';

export {
  ALL_STRENGTH_MUSCLES,
  computeMuscleFreshness,
  MUSCLE_LABELS,
} from './muscle-freshness.js';

export interface RawRoutineRow {
  id: number;
  name: string;
  color: string;
}

export interface RawRoutineItemRow {
  routine_id: number;
  exercise_id: number;
  exercise_name: string;
  muscle_group: MuscleGroup;
  secondary_muscles_json: string | null;
  load_mode: ExerciseLoadMode;
  equipment?: ExerciseEquipment | null;
  target_sets: number;
  target_reps_min: number;
  target_reps_max: number | null;
}

export function evaluateTrafficLight(
  params: UnifiedTrafficLightInput
): { light: CoachReadinessTrafficLight; reason: string; systemicRed: boolean } {
  return evaluateUnifiedTrafficLight(params);
}

export function buildExerciseTargetsForRoutine(params: {
  routineItems: RawRoutineItemRow[];
  workouts: WorkoutLogRow[];
  todayIso?: string;
  trafficLight: CoachReadinessTrafficLight;
  systemicRed?: boolean;
  freshnessByMuscle: Map<string, CoachMuscleFreshnessDTO>;
  discomfortByMuscle?: Map<MuscleGroup, { severity: DiscomfortSeverity; labels: string[] }>;
  locale?: AppLocale;
}): CoachExerciseTargetDTO[] {
  const en = params.locale === 'en';
  interface LatestExerciseSnapshot {
    dateIso: string;
    bestWeightKg: number;
    bestReps: number;
    e1RmKg: number | null;
    avgRir: number | null;
    repDropPct: number | null;
    lastEquipment: ExerciseEquipment | null;
    hadFailureSet: boolean;
    setsAtCeiling: number;
  }
  const latestByExerciseAndEquip = new Map<string, LatestExerciseSnapshot>();
  const latestByExercise = new Map<number, LatestExerciseSnapshot>();
  const ceilingByEx = new Map(
    params.routineItems.map((it) => [it.exercise_id, it.target_reps_max ?? it.target_reps_min + 2])
  );
  const targetMinByEx = new Map(
    params.routineItems.map((it) => [it.exercise_id, it.target_reps_min])
  );

  // Track last 2 difficulties per exercise (within 21 days of todayIso), 1 entry max per workout
  const recentDifficultiesByExercise = new Map<number, WorkoutPerceivedDifficulty[]>();
  const recentDeloadDateByExercise = new Map<number, string>();
  const fallbackDeloadByExAndEquip = new Map<string, LatestExerciseSnapshot>();
  const fallbackDeloadByEx = new Map<number, LatestExerciseSnapshot>();
  const cutoff21 = params.todayIso ? shiftDateIso(params.todayIso, -21) : null;
  const cutoff14 = params.todayIso ? shiftDateIso(params.todayIso, -14) : null;

  // Workouts are sorted ASC, so iterate backwards to inspect most recent manual session first
  for (let i = params.workouts.length - 1; i >= 0; i--) {
    const w = params.workouts[i]!;
    if (params.todayIso && w.dateIso > params.todayIso) continue;
    if (w.source !== 'manual') continue;
    if (w.isDeload) {
      if (!cutoff14 || w.dateIso >= cutoff14) {
        for (const s of w.sets) {
          if (s.isCompleted && s.setType !== 'warmup' && !recentDeloadDateByExercise.has(s.exerciseId)) {
            recentDeloadDateByExercise.set(s.exerciseId, w.dateIso);
          }
        }
      }
      // Guardar fallback solo por si un ejercicio no tiene ninguna sesión normal previa
      const deloadEffByKey = new Map<string, WorkoutSetRow[]>();
      for (const s of w.sets) {
        if (!s.isCompleted || s.setType === 'warmup') continue;
        const key = `${s.exerciseId}::${s.equipment ?? ''}`;
        if (fallbackDeloadByExAndEquip.has(key)) continue;
        const arr = deloadEffByKey.get(key);
        if (arr) arr.push(s);
        else deloadEffByKey.set(key, [s]);
      }
      for (const [key, sets] of deloadEffByKey.entries()) {
        const firstSet = sets[0]!;
        let bestSet = firstSet;
        for (const s of sets) {
          if (
            firstSet.loadMode === 'assisted'
              ? s.weightKg < bestSet.weightKg
              : s.weightKg > bestSet.weightKg || (s.weightKg === bestSet.weightKg && s.reps > bestSet.reps)
          ) {
            bestSet = s;
          }
        }
        const snap: LatestExerciseSnapshot = {
          dateIso: w.dateIso,
          bestWeightKg: bestSet.weightKg,
          bestReps: bestSet.reps,
          e1RmKg:
            firstSet.loadMode === 'weight' && bestSet.weightKg > 0 && bestSet.reps > 0
              ? round1(computeEstimated1Rm(bestSet.weightKg, bestSet.reps))
              : null,
          avgRir: null,
          repDropPct: null,
          lastEquipment: bestSet.equipment ?? null,
          hadFailureSet: false,
          setsAtCeiling: 0,
        };
        fallbackDeloadByExAndEquip.set(key, snap);
        if (!fallbackDeloadByEx.has(firstSet.exerciseId)) {
          fallbackDeloadByEx.set(firstSet.exerciseId, snap);
        }
      }
      continue;
    }
    const effByExAndEquip = new Map<string, WorkoutSetRow[]>();
    const seenDifficultyInWorkout = new Set<number>();
    for (const s of w.sets) {
      if (!s.isCompleted || s.setType === 'warmup') continue;
      if (
        w.perceivedDifficulty &&
        (!cutoff21 || w.dateIso >= cutoff21) &&
        !seenDifficultyInWorkout.has(s.exerciseId)
      ) {
        seenDifficultyInWorkout.add(s.exerciseId);
        const diffArr = recentDifficultiesByExercise.get(s.exerciseId) ?? [];
        if (diffArr.length < 2) {
          diffArr.push(w.perceivedDifficulty);
          recentDifficultiesByExercise.set(s.exerciseId, diffArr);
        }
      }
      const key = `${s.exerciseId}::${s.equipment ?? ''}`;
      if (latestByExerciseAndEquip.has(key)) continue;
      const arr = effByExAndEquip.get(key);
      if (arr) arr.push(s);
      else effByExAndEquip.set(key, [s]);
    }
    for (const [key, sets] of effByExAndEquip.entries()) {
      const firstSet = sets[0]!;
      const loadMode = firstSet.loadMode;
      const isAssisted = loadMode === 'assisted';
      const isWeight = loadMode === 'weight';
      const hasAnyRir = sets.some((s) => s.rir != null && Number.isFinite(s.rir));
      const maxWeight = isWeight ? Math.max(...sets.map((s) => s.weightKg)) : 0;
      const ceil = ceilingByEx.get(firstSet.exerciseId) ?? Infinity;
      const targetMin = targetMinByEx.get(firstSet.exerciseId) ?? 1;
      const heavyMinReps = Math.max(1, targetMin - 2);
      const isTopSetCandidate = (s: WorkoutSetRow) =>
        s.weightKg >= maxWeight * 0.9 && s.reps >= heavyMinReps;
      const isLightBackoff = (s: WorkoutSetRow) =>
        s.weightKg < maxWeight * 0.9 && s.reps > ceil;

      const setScore = (s: WorkoutSetRow) =>
        isAssisted
          ? computeAssistedPerformanceScore(s.weightKg, s.reps)
          : isWeight
            ? s.weightKg > 0 && s.reps > 0
              ? s.rir != null && Number.isFinite(s.rir)
                ? computeRirAdjustedEstimated1Rm(s.weightKg, s.reps, s.rir)
                : computeEstimated1Rm(s.weightKg, s.reps)
              : 0
            : loadMode === 'custom_number'
              ? s.weightKg
              : s.reps;

      let bestSet = firstSet;
      let bestScore = setScore(bestSet);
      for (const s of sets) {
        if (isWeight && !hasAnyRir) {
          const curIsTop = isTopSetCandidate(s);
          const bestIsTop = isTopSetCandidate(bestSet);
          if (bestIsTop && isLightBackoff(s)) continue;
          if (curIsTop && isLightBackoff(bestSet)) {
            bestSet = s;
            bestScore = setScore(s);
            continue;
          }
        }
        const curScore = setScore(s);
        if (
          curScore > bestScore ||
          (curScore === bestScore &&
            (isAssisted ? s.weightKg < bestSet.weightKg : s.weightKg > bestSet.weightKg)) ||
          (curScore === bestScore && s.weightKg === bestSet.weightKg && s.reps > bestSet.reps)
        ) {
          bestSet = s;
          bestScore = curScore;
        }
      }
      const rirVals = sets.map((s) => s.rir).filter((r): r is number => r != null && Number.isFinite(r));
      const avgRir = rirVals.length > 0 ? rirVals.reduce((a, b) => a + b, 0) / rirVals.length : null;
      const fatigue = computeIntraSetFatigue(sets);
      const hadFailureSet = sets.some((s) => s.setType === 'failure' || (s.rir != null && s.rir <= 0));
      const setsAtCeiling = sets.filter(
        (s) =>
          Math.floor(s.reps) >= ceil &&
          (isAssisted ? s.weightKg <= bestSet.weightKg : s.weightKg >= bestSet.weightKg)
      ).length;
      const snapshot: LatestExerciseSnapshot = {
        dateIso: w.dateIso,
        bestWeightKg: bestSet.weightKg,
        bestReps: bestSet.reps,
        e1RmKg: isWeight && bestScore > 0 ? round1(bestScore) : null,
        avgRir: avgRir != null ? round1(avgRir) : null,
        repDropPct: fatigue.repDropPct,
        lastEquipment: bestSet.equipment ?? null,
        hadFailureSet,
        setsAtCeiling,
      };
      latestByExerciseAndEquip.set(key, snapshot);
      if (!latestByExercise.has(firstSet.exerciseId)) {
        latestByExercise.set(firstSet.exerciseId, snapshot);
      }
    }
  }

  const isSystemicRed = params.systemicRed ?? params.trafficLight === 'red';

  return params.routineItems.map((it) => {
    const equipKey = `${it.exercise_id}::${it.equipment ?? ''}`;
    const prevBase =
      it.equipment != null
        ? (latestByExerciseAndEquip.get(equipKey) ?? fallbackDeloadByExAndEquip.get(equipKey))
        : (latestByExercise.get(it.exercise_id) ?? fallbackDeloadByEx.get(it.exercise_id));
    const recentDeloadDate = recentDeloadDateByExercise.get(it.exercise_id) ?? null;
    const isReentryAfterDeload =
      recentDeloadDate != null && prevBase != null && recentDeloadDate > prevBase.dateIso;
    const recentDiffs = recentDifficultiesByExercise.get(it.exercise_id) ?? [];
    const prev = prevBase
      ? {
          ...prevBase,
          lastPerceivedDifficulty: recentDiffs[0] ?? null,
          recentDifficulties: recentDiffs,
        }
      : undefined;
    const freshness = params.freshnessByMuscle.get(it.muscle_group);
    const loadMode = it.load_mode;
    const isAssisted = loadMode === 'assisted';
    const isCustomNumber = loadMode === 'custom_number';
    const isOptionsOrBodyweight = loadMode === 'options' || loadMode === 'bodyweight';

    let secondaryMuscles: MuscleGroup[] = [];
    try {
      const parsed = it.secondary_muscles_json ? JSON.parse(it.secondary_muscles_json) : [];
      if (Array.isArray(parsed)) secondaryMuscles = parsed as MuscleGroup[];
    } catch {
      secondaryMuscles = [];
    }
    const touchedMuscles = [it.muscle_group, ...secondaryMuscles];
    let discomfortSeverity: DiscomfortSeverity | null = null;
    const discomfortLabels = new Set<string>();
    for (const mg of touchedMuscles) {
      const info = params.discomfortByMuscle?.get(mg);
      if (!info) continue;
      if (discomfortSeverity === null || info.severity > discomfortSeverity) {
        discomfortSeverity = info.severity;
      }
      for (const lbl of info.labels) discomfortLabels.add(lbl);
    }
    const discomfortLabelStr = [...discomfortLabels].join(', ');

    if (!prev || (!isAssisted && prev.bestWeightKg === 0 && prev.bestReps === 0) || (isAssisted && prev.bestReps === 0)) {
      return {
        exerciseId: it.exercise_id,
        exerciseName: it.exercise_name,
        muscleGroup: it.muscle_group,
        lastDateIso: null,
        lastWeightKg: null,
        lastReps: null,
        lastEstimated1RmKg: null,
        lastEquipment: null,
        recommendedWeightKg: null,
        recommendedReps: it.target_reps_min,
        recommendedRir: discomfortSeverity && discomfortSeverity >= 2 ? 3 : 2,
        progressionAction: 'new',
        rationale: en
          ? discomfortSeverity && discomfortSeverity >= 2
            ? `No prior history; discomfort in ${discomfortLabelStr}: start very light (RIR 3+).`
            : `No prior history; aim for RIR 2-3 at ${it.target_reps_min} reps.`
          : discomfortSeverity && discomfortSeverity >= 2
            ? `Sin historial previo; hay molestia en ${discomfortLabelStr}: empieza muy suave (RIR 3+).`
            : `Sin historial previo; arranca buscando RIR 2-3 en ${it.target_reps_min} reps.`,
      };
    }

    const repsCeiling = it.target_reps_max ?? it.target_reps_min + 2;
    const hasPartialRep = !Number.isInteger(prev.bestReps);
    const completedReps = Math.floor(prev.bestReps);
    const nextFullRep = Math.max(1, Math.ceil(prev.bestReps));
    const muscleFatigued = freshness?.status === 'fatigued';
    const severeDiscomfort = discomfortSeverity === 3;
    const moderateDiscomfort = discomfortSeverity === 2;

    if (isSystemicRed || muscleFatigued || severeDiscomfort) {
      if (isAssisted) {
        const deloadAssist = round2(Math.max(0, prev.bestWeightKg) + 5);
        return {
          exerciseId: it.exercise_id,
          exerciseName: it.exercise_name,
          muscleGroup: it.muscle_group,
          lastDateIso: prev.dateIso,
          lastWeightKg: prev.bestWeightKg,
          lastReps: prev.bestReps,
          lastEstimated1RmKg: null,
          lastEquipment: prev.lastEquipment,
          recommendedWeightKg: deloadAssist,
          recommendedReps: it.target_reps_min,
          recommendedRir: 3,
          progressionAction: 'deload',
          rationale: en
            ? severeDiscomfort
              ? `High discomfort in ${discomfortLabelStr}: preventive deload (+5 kg assist).`
              : isSystemicRed
                ? 'Preventive deload due to red light (+5 kg assist).'
                : `${freshness?.label ?? it.muscle_group} still fatigued (${freshness?.freshnessPct ?? 0}%): controlled deload (+5 kg assist).`
            : severeDiscomfort
              ? `Molestia alta en ${discomfortLabelStr}: descarga preventiva (+5 kg de ayuda).`
              : isSystemicRed
                ? 'Descarga preventiva por semáforo rojo (+5 kg de ayuda para descargar).'
                : `${freshness?.label ?? it.muscle_group} aún fatigado (${freshness?.freshnessPct ?? 0}%): descarga controlada (+5 kg de ayuda).`,
        };
      }
      if (isCustomNumber) {
        const deloadLevel = prev.bestWeightKg > 1 ? Math.max(1, Math.floor(prev.bestWeightKg - 1)) : prev.bestWeightKg;
        return {
          exerciseId: it.exercise_id,
          exerciseName: it.exercise_name,
          muscleGroup: it.muscle_group,
          lastDateIso: prev.dateIso,
          lastWeightKg: prev.bestWeightKg,
          lastReps: prev.bestReps,
          lastEstimated1RmKg: null,
          lastEquipment: prev.lastEquipment,
          recommendedWeightKg: deloadLevel > 0 ? deloadLevel : null,
          recommendedReps: Math.max(1, Math.round(nextFullRep * 0.85)),
          recommendedRir: 3,
          progressionAction: 'deload',
          rationale: en
            ? severeDiscomfort
              ? `High discomfort in ${discomfortLabelStr}: preventive deload, lower intensity.`
              : isSystemicRed
                ? 'Preventive deload due to red light: lower level/reps with RIR 3 margin.'
                : `${freshness?.label ?? it.muscle_group} still fatigued (${freshness?.freshnessPct ?? 0}%): controlled deload.`
            : severeDiscomfort
              ? `Molestia alta en ${discomfortLabelStr}: descarga preventiva bajando intensidad.`
              : isSystemicRed
                ? 'Descarga preventiva por semáforo rojo: reduce nivel/repeticiones con margen RIR 3.'
                : `${freshness?.label ?? it.muscle_group} aún fatigado (${freshness?.freshnessPct ?? 0}%): descarga controlada.`,
        };
      }
      if (isOptionsOrBodyweight || prev.bestWeightKg <= 0) {
        const deloadReps = Math.max(1, Math.round(nextFullRep * 0.85));
        return {
          exerciseId: it.exercise_id,
          exerciseName: it.exercise_name,
          muscleGroup: it.muscle_group,
          lastDateIso: prev.dateIso,
          lastWeightKg: prev.bestWeightKg,
          lastReps: prev.bestReps,
          lastEstimated1RmKg: prev.e1RmKg,
          lastEquipment: prev.lastEquipment,
          recommendedWeightKg: null,
          recommendedReps: deloadReps,
          recommendedRir: 3,
          progressionAction: 'deload',
          rationale: en
            ? severeDiscomfort
              ? `High discomfort in ${discomfortLabelStr}: preventive deload (-15% reps, RIR 3 margin).`
              : isSystemicRed
                ? 'Preventive deload due to red light (-15% reps, RIR 3 margin).'
                : `${freshness?.label ?? it.muscle_group} still fatigued (${freshness?.freshnessPct ?? 0}%): controlled deload (-15% reps).`
            : severeDiscomfort
              ? `Molestia alta en ${discomfortLabelStr}: descarga preventiva (-15% reps con margen RIR 3).`
              : isSystemicRed
                ? 'Descarga preventiva por semáforo rojo (-15% reps con margen RIR 3).'
                : `${freshness?.label ?? it.muscle_group} aún fatigado (${freshness?.freshnessPct ?? 0}%): descarga controlada (-15% reps).`,
        };
      }
      const rawDeload = roundToIncrement(prev.bestWeightKg * 0.9, 1.25);
      const deloadWeight =
        rawDeload >= prev.bestWeightKg ? Math.max(0, round2(prev.bestWeightKg - 1.25)) : rawDeload;
      return {
        exerciseId: it.exercise_id,
        exerciseName: it.exercise_name,
        muscleGroup: it.muscle_group,
        lastDateIso: prev.dateIso,
        lastWeightKg: prev.bestWeightKg,
        lastReps: prev.bestReps,
        lastEstimated1RmKg: prev.e1RmKg,
        lastEquipment: prev.lastEquipment,
        recommendedWeightKg: deloadWeight,
        recommendedReps: it.target_reps_min,
        recommendedRir: 3,
        progressionAction: 'deload',
        rationale: en
          ? severeDiscomfort
            ? `High discomfort in ${discomfortLabelStr}: preventive deload (-10% load).`
            : isSystemicRed
              ? 'Preventive deload due to red light (-10% load).'
              : `${freshness?.label ?? it.muscle_group} still fatigued (${freshness?.freshnessPct ?? 0}%): controlled deload.`
          : severeDiscomfort
            ? `Molestia alta en ${discomfortLabelStr}: descarga preventiva (-10% carga).`
            : isSystemicRed
              ? 'Descarga preventiva por semáforo rojo (-10% carga).'
              : `${freshness?.label ?? it.muscle_group} aún fatigado (${freshness?.freshnessPct ?? 0}%): descarga controlada.`,
      };
    }

    const lowFatigueDrop = prev.repDropPct == null || prev.repDropPct <= 15;
    const roomInRir = prev.avgRir == null || prev.avgRir >= 1.5;
    const lastWasMaxEffort = prev.lastPerceivedDifficulty === 'max_effort';
    const twoEasySessions =
      prev.recentDifficulties.length >= 2 &&
      prev.recentDifficulties[0] === 'easy' &&
      prev.recentDifficulties[1] === 'easy';
    const noRirCautious =
      prev.avgRir == null && !twoEasySessions && prev.lastPerceivedDifficulty !== 'easy';
    const canIncreaseLoad =
      !noRirCautious || prev.setsAtCeiling >= 2 || it.target_sets <= 1;
    const blockedByNoRir =
      noRirCautious && (prev.hadFailureSet || (completedReps >= repsCeiling && !canIncreaseLoad));

    const shouldPush =
      !lastWasMaxEffort &&
      !blockedByNoRir &&
      params.trafficLight === 'green' &&
      !moderateDiscomfort &&
      ((lowFatigueDrop && roomInRir) || (twoEasySessions && roomInRir));

    if (shouldPush) {
      if (isAssisted && completedReps >= repsCeiling && prev.bestWeightKg > 0) {
        const step = prev.bestWeightKg >= 30 ? 5 : 2.5;
        const nextAssist = Math.max(0, round2(prev.bestWeightKg - step));
        return {
          exerciseId: it.exercise_id,
          exerciseName: it.exercise_name,
          muscleGroup: it.muscle_group,
          lastDateIso: prev.dateIso,
          lastWeightKg: prev.bestWeightKg,
          lastReps: prev.bestReps,
          lastEstimated1RmKg: null,
          lastEquipment: prev.lastEquipment,
          recommendedWeightKg: nextAssist,
          recommendedReps: it.target_reps_min,
          recommendedRir: 2,
          progressionAction: 'push',
          rationale: en
            ? nextAssist === 0
              ? `Reached ${repsCeiling}-rep ceiling with low fatigue: try unassisted (${it.target_reps_min} reps).`
              : `Reached ${repsCeiling}-rep ceiling with low fatigue: remove -${step} kg assist.`
            : nextAssist === 0
              ? `Techo de ${repsCeiling} reps alcanzado con baja fatiga: prueba sin ayuda (${it.target_reps_min} reps).`
              : `Techo de ${repsCeiling} reps alcanzado con baja fatiga: quita -${step} kg de ayuda.`,
        };
      }
      if (isCustomNumber && prev.bestWeightKg > 0 && completedReps >= repsCeiling) {
        const nextLevel = Math.round(prev.bestWeightKg) + 1;
        return {
          exerciseId: it.exercise_id,
          exerciseName: it.exercise_name,
          muscleGroup: it.muscle_group,
          lastDateIso: prev.dateIso,
          lastWeightKg: prev.bestWeightKg,
          lastReps: prev.bestReps,
          lastEstimated1RmKg: null,
          lastEquipment: prev.lastEquipment,
          recommendedWeightKg: nextLevel,
          recommendedReps: it.target_reps_min,
          recommendedRir: 2,
          progressionAction: 'push',
          rationale: en
            ? `Reached ${repsCeiling}-rep ceiling with low fatigue: bump +1 level/unit.`
            : `Techo de ${repsCeiling} reps alcanzado con baja fatiga: sube +1 nivel/unidad.`,
        };
      }
      if (loadMode === 'weight' && prev.bestWeightKg > 0 && completedReps >= repsCeiling) {
        if (isReentryAfterDeload) {
          return {
            exerciseId: it.exercise_id,
            exerciseName: it.exercise_name,
            muscleGroup: it.muscle_group,
            lastDateIso: prev.dateIso,
            lastWeightKg: prev.bestWeightKg,
            lastReps: prev.bestReps,
            lastEstimated1RmKg: prev.e1RmKg,
            lastEquipment: prev.lastEquipment,
            recommendedWeightKg: prev.bestWeightKg,
            recommendedReps: hasPartialRep ? nextFullRep : prev.bestReps,
            recommendedRir: 2,
            progressionAction: 'hold',
            rationale: en
              ? 'Re-entry after deload: consolidate your previous working load before progressing.'
              : 'Reentrada tras descarga: consolida tu carga de trabajo previa antes de subir.',
          };
        }
        const step = prev.bestWeightKg >= 40 ? 2.5 : 1.25;
        const nextWeight = round2(prev.bestWeightKg + step);
        return {
          exerciseId: it.exercise_id,
          exerciseName: it.exercise_name,
          muscleGroup: it.muscle_group,
          lastDateIso: prev.dateIso,
          lastWeightKg: prev.bestWeightKg,
          lastReps: prev.bestReps,
          lastEstimated1RmKg: prev.e1RmKg,
          lastEquipment: prev.lastEquipment,
          recommendedWeightKg: nextWeight,
          recommendedReps: it.target_reps_min,
          recommendedRir: 2,
          progressionAction: 'push',
          rationale: en
            ? `Reached ${repsCeiling}-rep ceiling with low fatigue: add +${step} kg.`
            : `Techo de ${repsCeiling} reps alcanzado con baja fatiga: sube +${step} kg.`,
        };
      }
      const targetReps = hasPartialRep ? nextFullRep : prev.bestReps + 1;
      const pushRir = prev.avgRir != null && prev.avgRir >= 3 ? 2 : 1;
      if (isReentryAfterDeload) {
        return {
          exerciseId: it.exercise_id,
          exerciseName: it.exercise_name,
          muscleGroup: it.muscle_group,
          lastDateIso: prev.dateIso,
          lastWeightKg: prev.bestWeightKg,
          lastReps: prev.bestReps,
          lastEstimated1RmKg: prev.e1RmKg,
          lastEquipment: prev.lastEquipment,
          recommendedWeightKg: isAssisted
            ? Math.max(0, prev.bestWeightKg)
            : prev.bestWeightKg > 0
              ? prev.bestWeightKg
              : null,
          recommendedReps: hasPartialRep ? nextFullRep : prev.bestReps,
          recommendedRir: 2,
          progressionAction: 'hold',
          rationale: en
            ? 'Re-entry after deload: consolidate your previous working load before progressing.'
            : 'Reentrada tras descarga: consolida tu carga de trabajo previa antes de subir.',
        };
      }
      return {
        exerciseId: it.exercise_id,
        exerciseName: it.exercise_name,
        muscleGroup: it.muscle_group,
        lastDateIso: prev.dateIso,
        lastWeightKg: prev.bestWeightKg,
        lastReps: prev.bestReps,
        lastEstimated1RmKg: prev.e1RmKg,
        lastEquipment: prev.lastEquipment,
        recommendedWeightKg: isAssisted
          ? Math.max(0, prev.bestWeightKg)
          : prev.bestWeightKg > 0
            ? prev.bestWeightKg
            : null,
        recommendedReps: targetReps,
        recommendedRir: pushRir,
        progressionAction: 'push',
        rationale: en
          ? hasPartialRep
            ? `Green light: finish the partial rep up to ${targetReps} clean reps (last ${prev.bestReps}) with ${isAssisted ? 'the same assist' : 'the same weight'}.`
            : `Green light: aim for +1 rep over ${prev.bestReps} reps with ${isAssisted ? 'the same assist' : 'the same weight'}.`
          : hasPartialRep
            ? `Semáforo verde: completa la rep pendiente hasta ${targetReps} reps limpias (últ. ${prev.bestReps}) con ${isAssisted ? 'la misma ayuda' : 'el mismo peso'}.`
            : `Semáforo verde: busca +1 rep respecto a ${prev.bestReps} reps con ${isAssisted ? 'la misma ayuda' : 'el mismo peso'}.`,
      };
    }

    const targetReps = hasPartialRep ? nextFullRep : prev.bestReps;
    return {
      exerciseId: it.exercise_id,
      exerciseName: it.exercise_name,
      muscleGroup: it.muscle_group,
      lastDateIso: prev.dateIso,
      lastWeightKg: prev.bestWeightKg,
      lastReps: prev.bestReps,
      lastEstimated1RmKg: prev.e1RmKg,
      lastEquipment: prev.lastEquipment,
      recommendedWeightKg: isAssisted
        ? Math.max(0, prev.bestWeightKg)
        : prev.bestWeightKg > 0
          ? prev.bestWeightKg
          : null,
      recommendedReps: targetReps,
      recommendedRir: moderateDiscomfort ? 3 : 2,
      progressionAction: 'hold',
      rationale: en
        ? moderateDiscomfort
          ? `Moderate discomfort in ${discomfortLabelStr}: keep load controlled without forcing (RIR 2-3).`
          : lastWasMaxEffort
            ? 'Last session logged at max effort: consolidate before progressing.'
            : hasPartialRep
              ? `Consolidate load and form by completing the partial rep (${targetReps} clean reps).`
              : isAssisted
                ? 'Consolidate assistance and form from last session before progressing.'
                : 'Consolidate load and form from last session before adding weight.'
        : moderateDiscomfort
          ? `Molestia moderada en ${discomfortLabelStr}: mantén carga controlada sin forzar (RIR 2-3).`
          : lastWasMaxEffort
            ? 'Última sesión marcada al límite: consolidamos antes de subir.'
            : hasPartialRep
              ? `Consolida carga y técnica completando la rep pendiente (${targetReps} reps limpias).`
              : isAssisted
                ? 'Consolida ayuda y técnica de la última sesión antes de progresar.'
                : 'Consolida carga y técnica de la última sesión antes de subir.',
    };
  });
}
