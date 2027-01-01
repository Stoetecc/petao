import { clamp } from '../../../shared/math.js';
import type { AppLocale } from '../../../shared/i18n.js';
import type {
  CoachDeloadSuggestionDTO,
  CoachMuscleFreshnessDTO,
  CoachReadinessTrafficLight,
  DiscomfortSeverity,
  MuscleGroup,
} from '../../../shared/types.js';
import { daysDistanceIso, shiftDateIso } from '../../utils/time.js';
import type { WorkoutLogRow } from '../analytics/index.js';
import {
  detectStrengthRegression,
  type StrengthCapacityPoint,
} from '../analytics/strength-regression.js';
import {
  computeAssistedPerformanceScore,
  computeEstimated1Rm,
  computeRirAdjustedEstimated1Rm,
  RIR_ADJUST_CAP,
} from '../fitness.js';
import type { RawRoutineItemRow } from './pre-workout-planning.js';

function isManualStrengthWorkout(w: WorkoutLogRow): boolean {
  return w.source === 'manual' && w.activityKind !== 'indoor_climbing' && w.sets.length > 0;
}

function buildExerciseCapacityPoints(
  workouts: ReadonlyArray<WorkoutLogRow>,
  exerciseId: number,
  equipment: RawRoutineItemRow['equipment']
): { loadMode: RawRoutineItemRow['load_mode']; muscleGroup: MuscleGroup; points: StrengthCapacityPoint[] } | null {
  const points: StrengthCapacityPoint[] = [];
  let loadMode: RawRoutineItemRow['load_mode'] = 'weight';
  let muscleGroup: MuscleGroup = 'other';

  for (const w of workouts) {
    if (!isManualStrengthWorkout(w) || w.isDeload) continue;
    const matching = w.sets.filter(
      (s) =>
        s.exerciseId === exerciseId &&
        s.isCompleted &&
        s.setType !== 'warmup' &&
        (equipment == null || s.equipment == null || s.equipment === equipment)
    );
    if (matching.length === 0) continue;

    loadMode = matching[0]!.loadMode;
    muscleGroup = matching[0]!.muscleGroup;
    let bestCap = 0;
    let bestRawCap = 0;
    let bestReps = 0;
    let bestDisplay = 0;
    let hasExplicitRir = false;
    let isPr = false;

    for (const s of matching) {
      if (s.isPr) isPr = true;
      const setHasRir = s.setType === 'failure' || (s.rir != null && Number.isFinite(s.rir));
      if (setHasRir) hasExplicitRir = true;
      const effRir =
        s.setType === 'failure'
          ? 0
          : s.rir != null && Number.isFinite(s.rir)
            ? clamp(s.rir, 0, RIR_ADJUST_CAP)
            : 0;

      let cap = 0;
      let rawCap = 0;
      let disp = 0;
      if (s.loadMode === 'weight' && s.weightKg > 0 && s.reps > 0) {
        rawCap = computeEstimated1Rm(s.weightKg, s.reps);
        cap = computeRirAdjustedEstimated1Rm(s.weightKg, s.reps, effRir);
        disp = cap;
      } else if (s.loadMode === 'assisted' && s.reps > 0) {
        cap = computeAssistedPerformanceScore(Math.max(0, s.weightKg), s.reps + effRir);
        rawCap = cap;
        disp = s.weightKg;
      } else if (s.loadMode === 'custom_number') {
        cap = s.weightKg;
        rawCap = cap;
        disp = s.weightKg;
      } else {
        cap = s.reps + effRir;
        rawCap = s.reps;
        disp = s.reps;
      }
      if (cap > bestCap) {
        bestCap = cap;
        bestRawCap = rawCap;
        bestDisplay = disp;
        bestReps = s.reps;
      }
    }

    if (bestCap > 0) {
      points.push({
        dateIso: w.dateIso,
        capacity: bestCap,
        rawCapacity: bestRawCap,
        displayValue: bestDisplay,
        reps: bestReps,
        isPr,
        hasExplicitRir,
      });
    }
  }

  return points.length > 0 ? { loadMode, muscleGroup, points } : null;
}

/**
 * Evalúa si existen señales fisiológicas o de rendimiento reales para sugerir
 * una sesión de descarga autorregulada (sin mesociclos rígidos ni falsos positivos).
 */
export function evaluateDeloadSuggestion(params: {
  sessionKind: 'strength' | 'indoor_climbing';
  todayIso: string;
  workouts: ReadonlyArray<WorkoutLogRow>;
  selectedItems: ReadonlyArray<RawRoutineItemRow>;
  acwr: number | null;
  trafficLight: CoachReadinessTrafficLight;
  hrvZ: number | null;
  hasIllness: boolean;
  recoveringFromIllness: boolean;
  freshnessByMuscle: Map<string, CoachMuscleFreshnessDTO>;
  discomfortByMuscle: Map<MuscleGroup, { severity: DiscomfortSeverity; labels: string[] }>;
  locale?: AppLocale;
}): CoachDeloadSuggestionDTO | null {
  const {
    sessionKind,
    todayIso,
    workouts,
    selectedItems,
    acwr,
    trafficLight,
    hrvZ,
    hasIllness,
    recoveringFromIllness,
    freshnessByMuscle,
    discomfortByMuscle,
    locale = 'es',
  } = params;

  if (sessionKind !== 'strength') return null;

  const bounded = workouts.filter((w) => w.dateIso <= todayIso && isManualStrengthWorkout(w));

  let lastDeloadIso: string | null = null;
  for (const w of bounded) {
    if (w.isDeload && (lastDeloadIso === null || w.dateIso > lastDeloadIso)) {
      lastDeloadIso = w.dateIso;
    }
  }
  const daysSinceLastDeload =
    lastDeloadIso !== null ? daysDistanceIso(lastDeloadIso, todayIso) : null;

  // Cooldown de 14 días tras una descarga reciente.
  if (daysSinceLastDeload !== null && daysSinceLastDeload <= 14) {
    return null;
  }

  const cutoff21 = shiftDateIso(todayIso, -20);
  const strengthSessions21d = bounded.filter((w) => w.dateIso >= cutoff21).length;
  if (strengthSessions21d < 6) {
    return null;
  }

  const cutoff14 = shiftDateIso(todayIso, -13);
  const hardSessions14d = bounded.filter(
    (w) =>
      w.dateIso >= cutoff14 &&
      !w.isDeload &&
      (w.perceivedDifficulty === 'hard' || w.perceivedDifficulty === 'max_effort')
  ).length;

  const cutoff28 = shiftDateIso(todayIso, -27);
  const strengthSessions28d = bounded.filter((w) => w.dateIso >= cutoff28).length;

  const seenExercises = new Set<number>();
  let regressingExercises = 0;
  const targetMuscles = new Set<MuscleGroup>();
  for (const it of selectedItems) {
    targetMuscles.add(it.muscle_group);
    if (seenExercises.has(it.exercise_id)) continue;
    seenExercises.add(it.exercise_id);

    const disc = discomfortByMuscle.get(it.muscle_group);
    if (disc && disc.severity >= 2) continue;

    const series = buildExerciseCapacityPoints(bounded, it.exercise_id, it.equipment);
    if (!series || series.points.length < 3) continue;
    const reg = detectStrengthRegression(series.points, { loadMode: series.loadMode });
    if (reg.status === 'confirmada') {
      regressingExercises += 1;
    }
  }

  const muscleFreshnessVals = [...targetMuscles]
    .map((mg) => freshnessByMuscle.get(mg)?.freshnessPct)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const avgRoutineFreshness =
    muscleFreshnessVals.length > 0
      ? muscleFreshnessVals.reduce((a, b) => a + b, 0) / muscleFreshnessVals.length
      : 100;

  const highAcwr = acwr != null && acwr >= 1.35;
  const moderateAcwr = acwr != null && acwr >= 1.25;
  const accumulatedHardEffort = hardSessions14d >= 3;
  const systemicFatigueNoIllness =
    !hasIllness &&
    !recoveringFromIllness &&
    (trafficLight === 'red' || (trafficLight === 'amber' && hrvZ != null && hrvZ <= -1.0));
  const longBlockWithoutDeload =
    (daysSinceLastDeload === null || daysSinceLastDeload >= 28) &&
    strengthSessions28d >= 12 &&
    avgRoutineFreshness < 68;

  const isRecommended =
    regressingExercises >= 2 ||
    (highAcwr && (systemicFatigueNoIllness || accumulatedHardEffort)) ||
    (regressingExercises >= 1 && systemicFatigueNoIllness && accumulatedHardEffort);

  const isConsider =
    !isRecommended &&
    longBlockWithoutDeload &&
    (moderateAcwr || accumulatedHardEffort || regressingExercises >= 1);

  if (!isRecommended && !isConsider) return null;

  const isEn = locale === 'en';
  const reasons: string[] = [];
  if (regressingExercises >= 2) {
    reasons.push(
      isEn
        ? `${regressingExercises} routine exercises show confirmed performance drop across 2 sessions`
        : `${regressingExercises} ejercicios de la rutina encadenan retroceso en 2 sesiones seguidas`
    );
  } else if (regressingExercises === 1) {
    reasons.push(
      isEn
        ? '1 routine exercise shows confirmed performance drop'
        : '1 ejercicio de la rutina muestra retroceso confirmado'
    );
  }
  if (highAcwr || (isConsider && moderateAcwr)) {
    reasons.push(
      isEn
        ? `Acute-to-chronic workload ratio is elevated (ACWR ${acwr!.toFixed(2)})`
        : `Ratio de carga aguda/crónica elevado (ACWR ${acwr!.toFixed(2)})`
    );
  }
  if (systemicFatigueNoIllness) {
    reasons.push(
      isEn
        ? 'Recovery markers indicate accumulated systemic fatigue'
        : 'Tus marcadores de recuperación apuntan a fatiga sistémica acumulada'
    );
  }
  if (accumulatedHardEffort) {
    reasons.push(
      isEn
        ? `${hardSessions14d} hard/max-effort sessions in the last 14 days`
        : `${hardSessions14d} sesiones exigentes o al límite en los últimos 14 días`
    );
  }
  if (longBlockWithoutDeload && reasons.length < 3) {
    reasons.push(
      isEn
        ? `${strengthSessions28d} strength sessions in 28 days without a deload`
        : `${strengthSessions28d} sesiones de fuerza en 28 días sin descargar`
    );
  }

  return {
    level: isRecommended ? 'recommended' : 'consider',
    reasons,
    daysSinceLastDeload,
  };
}
