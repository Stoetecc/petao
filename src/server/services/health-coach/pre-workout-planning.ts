import { round1, round2, safeJsonParse } from '../../../shared/math.js';
import { MUSCLE_GROUP_LABELS, STRENGTH_MUSCLE_GROUPS } from '../../../shared/muscle-taxonomy.js';
import type {
  CoachExerciseTargetDTO,
  CoachMuscleFreshnessDTO,
  CoachPreWorkoutDiscomfortAlertDTO,
  CoachReadinessTrafficLight,
  DiscomfortSeverity,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  WorkoutActivityKind,
  WorkoutPerceivedDifficulty,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import {
  computeIntraSetFatigue,
  computeRobustZScore,
  type WorkoutLogRow,
  type WorkoutSetRow,
} from '../analytics/index.js';
import {
  classifyWorkoutActivity,
  computeAssistedPerformanceScore,
  computeEstimated1Rm,
} from '../fitness.js';
import { diffDaysIso, roundToIncrement } from './workout-briefing-cache.js';
import { CLIMBING_SECONDARY_MUSCLES } from './pre-workout-climbing.js';

export const MUSCLE_LABELS: Record<MuscleGroup, string> = MUSCLE_GROUP_LABELS;

export const ALL_STRENGTH_MUSCLES: readonly MuscleGroup[] = STRENGTH_MUSCLE_GROUPS;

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

export function computeMuscleFreshness(params: {
  todayIso: string;
  nowEpochSec: number;
  workouts: WorkoutLogRow[];
}): CoachMuscleFreshnessDTO[] {
  const window7Start = shiftDateIso(params.todayIso, -6);
  const climbingCutoffIso = shiftDateIso(params.todayIso, -2);

  const effectiveSets7d = new Map<MuscleGroup, number>();
  const acuteFatigueByMuscle = new Map<MuscleGroup, number>();
  const lastStimulusEpoch = new Map<MuscleGroup, { dateIso: string; startedAt: number }>();
  const climbingRecent = new Set<MuscleGroup>();

  for (const w of params.workouts) {
    if (w.dateIso > params.todayIso) continue;
    const activityKind: WorkoutActivityKind =
      w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);

    const in7d = w.dateIso >= window7Start;
    const isClimbing = activityKind === 'indoor_climbing';
    const isRecentClimbing = isClimbing && w.dateIso >= climbingCutoffIso;

    if (isRecentClimbing) {
      for (const m of CLIMBING_SECONDARY_MUSCLES) {
        climbingRecent.add(m);
      }
    }

    const effSets = w.sets.filter((s) => s.isCompleted && s.setType !== 'warmup');
    const directInWorkout = new Map<MuscleGroup, number>();
    const secondaryInWorkout = new Map<MuscleGroup, number>();

    for (const s of effSets) {
      directInWorkout.set(s.muscleGroup, (directInWorkout.get(s.muscleGroup) ?? 0) + 1);
      for (const sec of s.secondaryMuscles ?? []) {
        if (sec !== s.muscleGroup) {
          secondaryInWorkout.set(sec, (secondaryInWorkout.get(sec) ?? 0) + 0.5);
        }
      }
    }

    // If a climbing session has no logged sets (e.g. wearable or climbing routes), count systemic pull/forearm load
    if (isClimbing && effSets.length === 0) {
      const routes = w.climbingRoutes ?? [];
      const equivSets =
        routes.length > 0
          ? Math.max(
              2,
              Math.min(
                10,
                Math.round(
                  w.durationMinutes / 20 +
                    routes.reduce((acc, r) => acc + (r.isCompleted ? 0.6 : 0.35), 0)
                )
              )
            )
          : Math.max(2, Math.min(8, Math.round(w.durationMinutes / 15)));
      for (const m of CLIMBING_SECONDARY_MUSCLES) {
        secondaryInWorkout.set(m, (secondaryInWorkout.get(m) ?? 0) + equivSets * 0.5);
      }
    }

    const touchedMuscles = new Set<MuscleGroup>([
      ...directInWorkout.keys(),
      ...secondaryInWorkout.keys(),
    ]);
    const hoursSince = Math.max(0, (params.nowEpochSec - w.startedAt) / 3600);
    const decay =
      hoursSince < 20
        ? 1.0
        : hoursSince < 36
          ? 0.65
          : hoursSince < 56
            ? 0.32
            : hoursSince < 84
              ? 0.12
              : 0.03;

    for (const mg of touchedMuscles) {
      const directSets = directInWorkout.get(mg) ?? 0;
      const secondarySets = secondaryInWorkout.get(mg) ?? 0;
      const loadSets = directSets + secondarySets;
      if (loadSets <= 0) continue;

      if (in7d) {
        effectiveSets7d.set(mg, round1((effectiveSets7d.get(mg) ?? 0) + loadSets));
      }
      if (hoursSince <= 168) {
        const sessionFatigue =
          directSets > 0
            ? Math.min(70, Math.min(70, 24 + directSets * 11) + Math.round(secondarySets * 5))
            : Math.min(32, Math.round(secondarySets * 12));
        acuteFatigueByMuscle.set(
          mg,
          (acuteFatigueByMuscle.get(mg) ?? 0) + sessionFatigue * decay
        );
      }
      const prev = lastStimulusEpoch.get(mg);
      if (!prev || w.startedAt > prev.startedAt || (w.startedAt === prev.startedAt && w.dateIso > prev.dateIso)) {
        lastStimulusEpoch.set(mg, { dateIso: w.dateIso, startedAt: w.startedAt });
      }
    }
  }

  return ALL_STRENGTH_MUSCLES.map((mg) => {
    const sets7d = round1(effectiveSets7d.get(mg) ?? 0);
    const last = lastStimulusEpoch.get(mg) ?? null;
    const hoursSinceLast =
      last != null ? Math.max(0, Math.round((params.nowEpochSec - last.startedAt) / 3600)) : null;

    const acuteFatigue = Math.min(70, acuteFatigueByMuscle.get(mg) ?? 0);
    const baseFreshness = Math.round(100 - acuteFatigue);

    const volumePenalty = Math.min(25, Math.round(sets7d * 1.1));
    const climbingOverlap = climbingRecent.has(mg);
    const freshnessPct = Math.max(5, Math.min(100, baseFreshness - volumePenalty));

    const status: CoachMuscleFreshnessDTO['status'] =
      freshnessPct >= 75 ? 'fresh' : freshnessPct >= 45 ? 'recovering' : 'fatigued';

    return {
      muscleGroup: mg,
      label: MUSCLE_LABELS[mg] ?? mg,
      effectiveSets7d: sets7d,
      lastTrainedDateIso: last?.dateIso ?? null,
      hoursSinceLast,
      freshnessPct,
      status,
      recentSecondaryFromClimbing: climbingOverlap,
    };
  });
}

export function evaluateTrafficLight(params: {
  hrvMs: number | null;
  hrvZ: number | null;
  restingHrBpm: number | null;
  restingHrZ: number | null;
  sleepMinutes: number | null;
  sleepGoalMinutes?: number;
  respiratoryRateZ?: number | null;
  skinTempDeviationC?: number | null;
  spo2AvgPct?: number | null;
  spo2Z?: number | null;
  acwr: number | null;
  monotony: number | null;
  hasIllness?: boolean;
  energyScore?: number | null;
  stressScore?: number | null;
  discomfortAlerts?: CoachPreWorkoutDiscomfortAlertDTO[];
}): { light: CoachReadinessTrafficLight; reason: string; systemicRed: boolean } {
  const redReasons: string[] = [];
  const systemicRedReasons: string[] = [];
  const amberReasons: string[] = [];

  if (params.hasIllness) {
    const msg = 'Etiqueta "Enfermo" registrada';
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  }

  const rrAlert = params.respiratoryRateZ != null && params.respiratoryRateZ >= 2;
  const tempAlert =
    params.skinTempDeviationC != null &&
    (params.skinTempDeviationC >= 0.5 || params.skinTempDeviationC <= -0.8);
  const spo2Alert =
    params.spo2AvgPct != null &&
    params.spo2AvgPct < 94 &&
    (params.spo2Z == null || params.spo2Z <= -2);
  if (rrAlert) {
    const msg = `Frec. respiratoria alterada (z=+${params.respiratoryRateZ!.toFixed(1)})`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  }
  if (tempAlert) {
    const t = params.skinTempDeviationC!;
    const msg = `Temp. cutánea alterada (${t > 0 ? `+${t.toFixed(2)}` : t.toFixed(2)} °C)`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  }
  if (spo2Alert) {
    const msg = `SpO₂ nocturna baja (${params.spo2AvgPct!.toFixed(1)}%)`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  }

  if (!rrAlert && params.respiratoryRateZ != null && params.respiratoryRateZ >= 1.2) {
    amberReasons.push(`Frec. respiratoria algo alta (z=+${params.respiratoryRateZ.toFixed(1)})`);
  }
  if (
    !tempAlert &&
    params.skinTempDeviationC != null &&
    (params.skinTempDeviationC >= 0.3 || params.skinTempDeviationC <= -0.5)
  ) {
    const t = params.skinTempDeviationC;
    amberReasons.push(`Desviación térmica (${t > 0 ? `+${t.toFixed(2)}` : t.toFixed(2)} °C)`);
  }
  if (!spo2Alert && params.spo2AvgPct != null && params.spo2AvgPct < 95) {
    amberReasons.push(`SpO₂ en observación (${params.spo2AvgPct.toFixed(1)}%)`);
  }

  const severeAffecting = (params.discomfortAlerts ?? []).filter(
    (a) => a.severity === 3 && a.affectsSelectedRoutine
  );
  const severeOther = (params.discomfortAlerts ?? []).filter(
    (a) => a.severity === 3 && !a.affectsSelectedRoutine
  );
  const moderateAffecting = (params.discomfortAlerts ?? []).filter(
    (a) => a.severity === 2 && a.affectsSelectedRoutine
  );

  if (severeAffecting.length > 0) {
    redReasons.push(
      `Molestia alta en ${severeAffecting.map((a) => a.label).join(', ')}`
    );
  } else if (severeOther.length > 0) {
    amberReasons.push(
      `Molestia alta (${severeOther.map((a) => a.label).join(', ')})`
    );
  }
  if (moderateAffecting.length > 0) {
    amberReasons.push(
      `Molestia moderada en ${moderateAffecting.map((a) => a.label).join(', ')}`
    );
  }

  if (
    params.energyScore != null &&
    params.stressScore != null &&
    params.energyScore <= 2 &&
    params.stressScore >= 4
  ) {
    amberReasons.push(`Energía baja (${params.energyScore}/5) y estrés alto (${params.stressScore}/5)`);
  }

  if (params.hrvZ != null && params.hrvZ <= -1.5) {
    const msg = `HRV muy deprimida (z=${params.hrvZ.toFixed(1)})`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  } else if (params.hrvZ != null && params.hrvZ <= -0.8) {
    amberReasons.push(`HRV algo baja (z=${params.hrvZ.toFixed(1)})`);
  }

  if (params.acwr != null && params.acwr >= 1.5) {
    const msg = `ACWR elevado (${params.acwr.toFixed(2)})`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  } else if (params.acwr != null && params.acwr >= 1.3) {
    amberReasons.push(`ACWR exigente (${params.acwr.toFixed(2)})`);
  }

  const sleepGoalMin = params.sleepGoalMinutes ?? 450;
  const redSleepCutoff = Math.max(120, sleepGoalMin - 90);
  const amberSleepCutoff = Math.max(150, sleepGoalMin - 60);

  if (params.restingHrZ != null && params.restingHrZ >= 1.5 && params.sleepMinutes != null && params.sleepMinutes < redSleepCutoff) {
    const msg = `FC reposo elevada (z=+${params.restingHrZ.toFixed(1)}) y sueño corto (${(params.sleepMinutes / 60).toFixed(1)} h)`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  } else {
    if (params.restingHrZ != null && params.restingHrZ >= 1.2) {
      amberReasons.push(`FC reposo por encima de tu media (z=+${params.restingHrZ.toFixed(1)})`);
    }
    if (params.sleepMinutes != null && params.sleepMinutes < amberSleepCutoff) {
      amberReasons.push(`sueño justo (${(params.sleepMinutes / 60).toFixed(1)} h)`);
    }
  }

  if (params.monotony != null && params.monotony >= 2.2) {
    amberReasons.push(`monotonía alta (${params.monotony.toFixed(2)})`);
  }

  if (redReasons.length > 0) {
    return {
      light: 'red',
      reason: `Alerta roja: ${redReasons.join(' · ')}. Prioriza descarga, técnica o movilidad.`,
      systemicRed: systemicRedReasons.length > 0,
    };
  }
  if (amberReasons.length > 0) {
    return {
      light: 'amber',
      reason: `Precaución: ${amberReasons.join(' · ')}. Mantén cargas controladas (RIR 2+).`,
      systemicRed: false,
    };
  }
  const hasBiometrics =
    params.hrvMs != null || params.restingHrBpm != null || params.sleepMinutes != null;
  return {
    light: 'green',
    reason: hasBiometrics
      ? 'Recuperación óptima: HRV, FC de reposo y carga aguda en rango verde para buscar progresión.'
      : 'Carga aguda y recuperación subjetiva en rango verde para buscar progresión.',
    systemicRed: false,
  };
}

export function buildExerciseTargetsForRoutine(params: {
  routineItems: RawRoutineItemRow[];
  workouts: WorkoutLogRow[];
  todayIso?: string;
  trafficLight: CoachReadinessTrafficLight;
  systemicRed?: boolean;
  freshnessByMuscle: Map<string, CoachMuscleFreshnessDTO>;
  discomfortByMuscle?: Map<MuscleGroup, { severity: DiscomfortSeverity; labels: string[] }>;
}): CoachExerciseTargetDTO[] {
  interface LatestExerciseSnapshot {
    dateIso: string;
    bestWeightKg: number;
    bestReps: number;
    e1RmKg: number | null;
    avgRir: number | null;
    repDropPct: number | null;
    lastEquipment: ExerciseEquipment | null;
  }
  const latestByExerciseAndEquip = new Map<string, LatestExerciseSnapshot>();
  const latestByExercise = new Map<number, LatestExerciseSnapshot>();

  // Track last 2 difficulties per exercise (within 21 days of todayIso), 1 entry max per workout
  const recentDifficultiesByExercise = new Map<number, WorkoutPerceivedDifficulty[]>();
  const cutoff21 = params.todayIso ? shiftDateIso(params.todayIso, -21) : null;

  // Workouts are sorted ASC, so iterate backwards to inspect most recent manual session first
  for (let i = params.workouts.length - 1; i >= 0; i--) {
    const w = params.workouts[i]!;
    if (params.todayIso && w.dateIso > params.todayIso) continue;
    if (w.source !== 'manual') continue;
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
      const setScore = (s: WorkoutSetRow) =>
        isAssisted
          ? computeAssistedPerformanceScore(s.weightKg, s.reps)
          : isWeight
            ? s.weightKg > 0 && s.reps > 0
              ? computeEstimated1Rm(s.weightKg, s.reps)
              : 0
            : loadMode === 'custom_number'
              ? s.weightKg
              : s.reps;

      let bestSet = firstSet;
      let bestScore = setScore(bestSet);
      for (const s of sets) {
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
      const snapshot: LatestExerciseSnapshot = {
        dateIso: w.dateIso,
        bestWeightKg: bestSet.weightKg,
        bestReps: bestSet.reps,
        e1RmKg: isWeight && bestScore > 0 ? round1(bestScore) : null,
        avgRir: avgRir != null ? round1(avgRir) : null,
        repDropPct: fatigue.repDropPct,
        lastEquipment: bestSet.equipment ?? null,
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
      latestByExerciseAndEquip.get(equipKey) ?? latestByExercise.get(it.exercise_id);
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
        rationale:
          discomfortSeverity && discomfortSeverity >= 2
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
          recommendedReps: Math.max(it.target_reps_min, nextFullRep),
          recommendedRir: 3,
          progressionAction: 'deload',
          rationale: severeDiscomfort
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
          rationale: severeDiscomfort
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
          rationale: severeDiscomfort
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
        recommendedReps: Math.max(it.target_reps_min, nextFullRep),
        recommendedRir: 3,
        progressionAction: 'deload',
        rationale: severeDiscomfort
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

    const shouldPush =
      !lastWasMaxEffort &&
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
          rationale:
            nextAssist === 0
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
          rationale: `Techo de ${repsCeiling} reps alcanzado con baja fatiga: sube +1 nivel/unidad.`,
        };
      }
      if (loadMode === 'weight' && prev.bestWeightKg > 0 && completedReps >= repsCeiling) {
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
          rationale: `Techo de ${repsCeiling} reps alcanzado con baja fatiga: sube +${step} kg.`,
        };
      }
      const targetReps = hasPartialRep ? nextFullRep : prev.bestReps + 1;
      const pushRir = prev.avgRir != null && prev.avgRir >= 3 ? 2 : 1;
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
        rationale: hasPartialRep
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
      rationale: moderateDiscomfort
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
