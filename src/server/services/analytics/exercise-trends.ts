import {
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
  normalizeDiscomfortMap,
} from '../../../shared/checkins.js';
import { median, round1 } from '../../../shared/math.js';
import type {
  CoachExerciseTrendCardDTO,
  CoachExerciseTrendPointDTO,
  DiscomfortSeverity,
  DiscomfortZoneId,
  ExerciseLoadMode,
  MuscleGroup,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import type { DailyCheckinRow } from './correlations.js';
import type {
  CoachTrainingExerciseTrend,
  CoachTrainingExerciseTrendStatus,
} from './health-features/types.js';
import type {
  AggregatedExerciseInWorkout,
  ComputedWorkoutSummary,
} from './health-features/workout-summary.js';
import { theilSenSlope } from './stats-rigor.js';

import {
  detectStrengthRegression,
  findDiscomfortConvergence,
  pointMetric,
  REFERENCE_WINDOW_MAX,
  REGRESSION_DROP_PCT,
  REGRESSION_PREV_DROP_PCT,
  shouldCompareRawCapacity,
  type DiscomfortConvergenceMatch,
  type StrengthCapacityPoint,
  type StrengthRegressionResult,
} from './strength-regression.js';

export {
  detectStrengthRegression,
  findDiscomfortConvergence,
  REGRESSION_DROP_PCT,
  REGRESSION_PREV_DROP_PCT,
  type DiscomfortConvergenceMatch,
  type StrengthCapacityPoint,
  type StrengthRegressionResult,
};

function extractDisplayAndCapacity(ex: AggregatedExerciseInWorkout): {
  displayValue: number | null;
  capacity: number | null;
  rawCapacity: number | null;
  hasExplicitRir: boolean;
} {
  let displayValue: number | null = null;
  if (ex.loadMode === 'weight') {
    displayValue = ex.rirAdjusted1RmKg ?? ex.estimated1RmKg;
  } else if (ex.loadMode === 'assisted' || ex.loadMode === 'custom_number') {
    displayValue = ex.bestWeightKg;
  } else {
    displayValue = ex.bestReps > 0 ? ex.bestReps : null;
  }
  const capacity = ex.capacityScore ?? displayValue;
  const rawCapacity = ex.loadMode === 'weight' ? (ex.estimated1RmKg ?? capacity) : capacity;
  return { displayValue, capacity, rawCapacity, hasExplicitRir: ex.hasExplicitRir };
}

function classifyNonRegressingTrend(params: {
  loadMode: ExerciseLoadMode;
  sessionsCount: number;
  recentPrCount: number;
  deltaDisplay: number;
  deltaPct: number | null;
  deltaReps: number;
}): CoachTrainingExerciseTrendStatus {
  const { loadMode, sessionsCount, recentPrCount, deltaDisplay, deltaPct, deltaReps } = params;
  if (loadMode === 'weight' && deltaPct !== null) {
    if (deltaPct >= 1.5 || recentPrCount > 0) return 'progresando';
    if (sessionsCount >= 3 && Math.abs(deltaPct) < 1.5 && recentPrCount === 0) return 'estancado';
    return 'estable';
  }
  if (loadMode === 'assisted') {
    const repsImprovedWithoutMoreAssist = deltaReps >= 1 && deltaDisplay <= 0.5;
    if (deltaDisplay <= -0.5 || repsImprovedWithoutMoreAssist || recentPrCount > 0) {
      return 'progresando';
    }
    if (sessionsCount >= 3 && Math.abs(deltaDisplay) < 0.5 && deltaReps === 0 && recentPrCount === 0) {
      return 'estancado';
    }
    return 'estable';
  }
  if (loadMode === 'custom_number') {
    if (deltaDisplay > 0.5 || deltaReps >= 1 || recentPrCount > 0) return 'progresando';
    if (sessionsCount >= 3 && Math.abs(deltaDisplay) <= 0.5 && deltaReps === 0 && recentPrCount === 0) {
      return 'estancado';
    }
    return 'estable';
  }
  if (deltaDisplay >= 1 || recentPrCount > 0) return 'progresando';
  if (sessionsCount >= 3 && deltaDisplay === 0 && recentPrCount === 0) return 'estancado';
  return 'estable';
}

function resolveTrendClassification(params: {
  points: ReadonlyArray<StrengthCapacityPoint>;
  loadMode: ExerciseLoadMode;
  muscleGroup: MuscleGroup;
  sessionsCount: number;
  prCount: number;
  deltaDisplay: number;
  deltaPct: number | null;
  deltaReps: number;
  dailyCheckins?: ReadonlyArray<DailyCheckinRow>;
}): {
  trend: CoachTrainingExerciseTrendStatus;
  regressionReason: 'persistente' | 'molestia' | null;
  referenceValue: number | null;
} {
  const reg = detectStrengthRegression(params.points, { loadMode: params.loadMode });
  const latestDateIso = params.points[params.points.length - 1]?.dateIso ?? '';

  if (reg.status === 'confirmada') {
    return {
      trend: 'retroceso',
      regressionReason: 'persistente',
      referenceValue: reg.referenceDisplay,
    };
  }

  if (reg.status === 'puntual') {
    const discomfort = latestDateIso
      ? findDiscomfortConvergence(params.muscleGroup, latestDateIso, params.dailyCheckins)
      : null;
    if (discomfort) {
      return {
        trend: 'retroceso',
        regressionReason: 'molestia',
        referenceValue: reg.referenceDisplay,
      };
    }
    return {
      trend: 'bajon_puntual',
      regressionReason: null,
      referenceValue: reg.referenceDisplay,
    };
  }

  // Caída gradual sostenida a lo largo de la ventana (cuando el detector ventana corta devuelve 'none')
  if (params.points.length >= 4 && params.deltaPct !== null) {
    const latest = params.points[params.points.length - 1]!;
    const prev = params.points[params.points.length - 2]!;
    const firstHalf = params.points.slice(0, Math.floor(params.points.length / 2));
    const useRaw = shouldCompareRawCapacity(params.loadMode, [...firstHalf, prev, latest]);
    const firstHalfMedian = median(firstHalf.map((p) => pointMetric(p, useRaw)));
    const firstHalfDispMedian = median(firstHalf.map((p) => p.displayValue));
    const sustainedDrop =
      params.loadMode === 'assisted' ? params.deltaPct >= 3.5 : params.deltaPct <= -3.5;
    if (
      !latest.isPr &&
      sustainedDrop &&
      firstHalfMedian !== null &&
      firstHalfMedian > 0 &&
      pointMetric(prev, useRaw) < firstHalfMedian &&
      pointMetric(latest, useRaw) < firstHalfMedian
    ) {
      return {
        trend: 'retroceso',
        regressionReason: 'persistente',
        referenceValue: firstHalfDispMedian !== null ? round1(firstHalfDispMedian) : null,
      };
    }
  }

  const recentPoints = params.points.slice(-2);
  const recentPrCount =
    recentPoints.length > 0
      ? recentPoints.filter((p) => p.isPr).length
      : params.prCount;

  return {
    trend: classifyNonRegressingTrend({
      loadMode: params.loadMode,
      sessionsCount: params.sessionsCount,
      recentPrCount,
      deltaDisplay: params.deltaDisplay,
      deltaPct: params.deltaPct,
      deltaReps: params.deltaReps,
    }),
    regressionReason: null,
    referenceValue: reg.referenceDisplay,
  };
}

/**
 * Tendencias rodantes de ejercicios en las últimas 8 semanas (tarjetas de Fuerza y Vol. + señales).
 */
export function buildRollingExerciseTrends(
  loadWorkouts: ReadonlyArray<ComputedWorkoutSummary>,
  rangeEnd: string,
  dailyCheckins?: ReadonlyArray<DailyCheckinRow>
): CoachExerciseTrendCardDTO[] {
  const windowStart = shiftDateIso(rangeEnd, -55); // 8 weeks rolling
  const inWindow = loadWorkouts
    .filter((w) => w.raw.dateIso >= windowStart && w.raw.dateIso <= rangeEnd)
    .sort((a, b) => a.raw.dateIso.localeCompare(b.raw.dateIso));
  if (inWindow.length === 0) return [];

  const byEx = new Map<
    string,
    {
      name: string;
      muscleGroup: MuscleGroup;
      equipment: ComputedWorkoutSummary['exercises'][number]['equipment'];
      loadMode: ExerciseLoadMode;
      loadUnit: string | null;
      totalSets: number;
      prCount: number;
      points: StrengthCapacityPoint[];
    }
  >();

  for (const w of inWindow) {
    if (w.raw.isDeload) continue;
    for (const ex of w.exercises) {
      const { displayValue, capacity, rawCapacity, hasExplicitRir } =
        extractDisplayAndCapacity(ex);
      if (displayValue === null || capacity === null) continue;

      const cur = byEx.get(ex.key);
      const pt: StrengthCapacityPoint = {
        dateIso: w.raw.dateIso,
        capacity: round1(capacity),
        displayValue: round1(displayValue),
        reps: ex.bestReps,
        isPr: ex.prCount > 0,
        rawCapacity: rawCapacity !== null ? round1(rawCapacity) : undefined,
        hasExplicitRir,
      };
      if (!cur) {
        byEx.set(ex.key, {
          name: ex.name,
          muscleGroup: ex.muscleGroup,
          equipment: ex.equipment,
          loadMode: ex.loadMode,
          loadUnit: ex.loadUnit,
          totalSets: ex.effectiveSets,
          prCount: ex.prCount,
          points: [pt],
        });
      } else {
        cur.totalSets += ex.effectiveSets;
        cur.prCount += ex.prCount;
        cur.points.push(pt);
      }
    }
  }

  return [...byEx.entries()]
    .filter(([, entry]) => entry.points.length >= 2)
    .sort((a, b) => b[1].totalSets - a[1].totalSets || b[1].points.length - a[1].points.length)
    .slice(0, 10)
    .map(([key, entry]) => {
      const history: CoachExerciseTrendPointDTO[] = entry.points.slice(-8).map((p) => ({
        dateIso: p.dateIso,
        value: p.displayValue,
        reps: p.reps,
        isPr: p.isPr,
      }));
      const startPt = entry.points[0]!;
      const latestPt = entry.points[entry.points.length - 1]!;
      const bestValue =
        entry.loadMode === 'assisted'
          ? round1(Math.min(...entry.points.map((p) => p.displayValue)))
          : round1(Math.max(...entry.points.map((p) => p.displayValue)));

      const ts = theilSenSlope(entry.points.map((p, idx) => ({ x: idx, y: p.displayValue })));
      const deltaValue = round1(ts ? ts.estimatedDelta : latestPt.displayValue - startPt.displayValue);
      const deltaPct =
        startPt.displayValue > 0 ? round1((deltaValue / startPt.displayValue) * 100) : null;
      const deltaReps = round1(latestPt.reps - startPt.reps);

      const classified = resolveTrendClassification({
        points: entry.points,
        loadMode: entry.loadMode,
        muscleGroup: entry.muscleGroup,
        sessionsCount: entry.points.length,
        prCount: entry.prCount,
        deltaDisplay: deltaValue,
        deltaPct,
        deltaReps,
        dailyCheckins,
      });

      const unitLabel =
        entry.loadMode === 'weight'
          ? 'kg e1RM'
          : entry.loadMode === 'assisted'
            ? 'kg ayuda'
            : entry.loadMode === 'custom_number'
              ? entry.loadUnit || 'ud'
              : 'reps';

      return {
        key,
        name: entry.name,
        muscleGroup: entry.muscleGroup,
        equipment: entry.equipment,
        loadMode: entry.loadMode,
        loadUnit: entry.loadUnit,
        sessionsCount: entry.points.length,
        prCount: entry.prCount,
        startValue: startPt.displayValue,
        latestValue: latestPt.displayValue,
        bestValue,
        deltaValue,
        deltaPct,
        unitLabel,
        trend: classified.trend,
        regressionReason: classified.regressionReason,
        referenceValue: classified.referenceValue,
        history,
      };
    });
}

/**
 * Tendencias mensuales de ejercicios para CoachInput (periodo 'month').
 * Usa la misma lógica unificada de persistencia/molestia/RIR e incluye hasta 4 sesiones previas al mes como referencia.
 */
export function buildMonthExerciseTrends(params: {
  allSortedWorkouts: ReadonlyArray<ComputedWorkoutSummary>;
  periodWorkouts: ReadonlyArray<ComputedWorkoutSummary>;
  rangeStart: string;
  dailyCheckins?: ReadonlyArray<DailyCheckinRow>;
}): CoachTrainingExerciseTrend[] {
  const { allSortedWorkouts, periodWorkouts, rangeStart, dailyCheckins } = params;

  const exMonthMap = new Map<
    string,
    {
      first: AggregatedExerciseInWorkout;
      latest: AggregatedExerciseInWorkout;
      totalSets: number;
      sessionsCount: number;
      prCount: number;
      best1RmKg: number | null;
      bestReps: number;
      bestWeightKg: number | null;
      periodPoints: StrengthCapacityPoint[];
    }
  >();

  for (const w of periodWorkouts) {
    if (w.raw.isDeload) continue;
    for (const ex of w.exercises) {
      const { displayValue, capacity, rawCapacity, hasExplicitRir } =
        extractDisplayAndCapacity(ex);
      const eff1Rm = ex.rirAdjusted1RmKg ?? ex.estimated1RmKg;
      const pt: StrengthCapacityPoint | null =
        displayValue !== null && capacity !== null
          ? {
              dateIso: w.raw.dateIso,
              capacity: round1(capacity),
              displayValue: round1(displayValue),
              reps: ex.bestReps,
              isPr: ex.prCount > 0,
              rawCapacity: rawCapacity !== null ? round1(rawCapacity) : undefined,
              hasExplicitRir,
            }
          : null;

      const entry = exMonthMap.get(ex.key);
      if (!entry) {
        exMonthMap.set(ex.key, {
          first: ex,
          latest: ex,
          totalSets: ex.effectiveSets,
          sessionsCount: 1,
          prCount: ex.prCount,
          best1RmKg: eff1Rm,
          bestReps: ex.bestReps,
          bestWeightKg: ex.bestWeightKg,
          periodPoints: pt ? [pt] : [],
        });
      } else {
        entry.latest = ex;
        entry.totalSets += ex.effectiveSets;
        entry.sessionsCount += 1;
        entry.prCount += ex.prCount;
        if (eff1Rm != null && (entry.best1RmKg == null || eff1Rm > entry.best1RmKg)) {
          entry.best1RmKg = eff1Rm;
        }
        if (ex.bestReps > entry.bestReps) {
          entry.bestReps = ex.bestReps;
        }
        if (
          ex.bestWeightKg != null &&
          (entry.bestWeightKg == null ||
            (ex.loadMode === 'assisted'
              ? ex.bestWeightKg < entry.bestWeightKg
              : ex.bestWeightKg > entry.bestWeightKg))
        ) {
          entry.bestWeightKg = ex.bestWeightKg;
        }
        if (pt) entry.periodPoints.push(pt);
      }
    }
  }

  const getPriorSessions = (
    key: string
  ): Array<{ dateIso: string; ex: AggregatedExerciseInWorkout; pt: StrengthCapacityPoint }> => {
    const out: Array<{ dateIso: string; ex: AggregatedExerciseInWorkout; pt: StrengthCapacityPoint }> = [];
    for (let i = allSortedWorkouts.length - 1; i >= 0 && out.length < REFERENCE_WINDOW_MAX; i -= 1) {
      const w = allSortedWorkouts[i]!;
      if (w.raw.dateIso >= rangeStart || w.raw.isDeload) continue;
      const match = w.exercises.find((e) => e.key === key);
      if (!match) continue;
      const { displayValue, capacity, rawCapacity, hasExplicitRir } =
        extractDisplayAndCapacity(match);
      if (displayValue === null || capacity === null) continue;
      out.push({
        dateIso: w.raw.dateIso,
        ex: match,
        pt: {
          dateIso: w.raw.dateIso,
          capacity: round1(capacity),
          displayValue: round1(displayValue),
          reps: match.bestReps,
          isPr: match.prCount > 0,
          rawCapacity: rawCapacity !== null ? round1(rawCapacity) : undefined,
          hasExplicitRir,
        },
      });
    }
    return out.reverse();
  };

  return [...exMonthMap.entries()]
    .filter(([, entry]) => entry.sessionsCount >= 2)
    .sort((a, b) => b[1].totalSets - a[1].totalSets || b[1].sessionsCount - a[1].sessionsCount)
    .slice(0, 8)
    .map(([key, entry]) => {
      const priorList = getPriorSessions(key);
      const preMonth = priorList.length > 0 ? priorList[priorList.length - 1]!.ex : null;
      const baseline = preMonth ?? entry.first;

      const start1RmKg = baseline.rirAdjusted1RmKg ?? baseline.estimated1RmKg;
      const latest1RmKg = entry.latest.rirAdjusted1RmKg ?? entry.latest.estimated1RmKg;
      const best1RmKg = entry.best1RmKg;
      const delta1RmKg =
        latest1RmKg != null && start1RmKg != null ? round1(latest1RmKg - start1RmKg) : null;
      const delta1RmPct =
        delta1RmKg != null && start1RmKg != null && start1RmKg > 0
          ? round1((delta1RmKg / start1RmKg) * 100)
          : null;

      const startBestReps = baseline.bestReps;
      const latestBestReps = entry.latest.bestReps;
      const bestReps = entry.bestReps;
      const deltaReps = round1(latestBestReps - startBestReps);

      const allPoints = [...priorList.map((p) => p.pt), ...entry.periodPoints];
      const deltaDisplay =
        entry.first.loadMode === 'weight'
          ? (delta1RmKg ?? 0)
          : entry.first.loadMode === 'assisted' || entry.first.loadMode === 'custom_number'
            ? baseline.bestWeightKg != null && entry.latest.bestWeightKg != null
              ? round1(entry.latest.bestWeightKg - baseline.bestWeightKg)
              : 0
            : deltaReps;
      const trendDeltaPct =
        entry.first.loadMode === 'weight'
          ? delta1RmPct
          : entry.first.loadMode === 'assisted' || entry.first.loadMode === 'custom_number'
            ? baseline.bestWeightKg != null && baseline.bestWeightKg > 0
              ? round1((deltaDisplay / baseline.bestWeightKg) * 100)
              : null
            : startBestReps > 0
              ? round1((deltaReps / startBestReps) * 100)
              : null;

      const classified = resolveTrendClassification({
        points: allPoints,
        loadMode: entry.first.loadMode,
        muscleGroup: entry.first.muscleGroup,
        sessionsCount: entry.sessionsCount,
        prCount: entry.prCount,
        deltaDisplay,
        deltaPct: trendDeltaPct,
        deltaReps,
        dailyCheckins,
      });

      return {
        name: entry.first.name,
        muscleGroup: entry.first.muscleGroup,
        equipment: entry.first.equipment,
        loadMode: entry.first.loadMode,
        sessionsCount: entry.sessionsCount,
        prCount: entry.prCount,
        start1RmKg,
        latest1RmKg,
        best1RmKg,
        delta1RmKg,
        delta1RmPct,
        startBestReps,
        latestBestReps,
        bestReps,
        deltaReps,
        trend: classified.trend,
      };
    });
}

/**
 * Clasifica la tendencia de un ejercicio en el análisis diario ('day') usando su historial
 * hasta esa sesión (inclusive), para evitar que el Coach interprete un bajón puntual como retroceso.
 */
export function classifyDayExerciseTrend(params: {
  allSortedWorkouts: ReadonlyArray<ComputedWorkoutSummary>;
  exerciseKey: string;
  workoutDateIso: string;
  workoutStartedAt: number;
  dailyCheckins?: ReadonlyArray<DailyCheckinRow>;
}): CoachTrainingExerciseTrendStatus | null {
  const { allSortedWorkouts, exerciseKey, workoutDateIso, workoutStartedAt, dailyCheckins } = params;
  const windowStart = shiftDateIso(workoutDateIso, -55);

  const points: StrengthCapacityPoint[] = [];
  let loadMode: ExerciseLoadMode = 'weight';
  let muscleGroup: MuscleGroup = 'other';
  let prCount = 0;

  for (const w of allSortedWorkouts) {
    if (w.raw.dateIso < windowStart || w.raw.dateIso > workoutDateIso) continue;
    if (w.raw.dateIso === workoutDateIso && w.raw.startedAt > workoutStartedAt) continue;
    const match = w.exercises.find((e) => e.key === exerciseKey);
    if (!match) continue;
    const { displayValue, capacity, rawCapacity, hasExplicitRir } =
      extractDisplayAndCapacity(match);
    if (displayValue === null || capacity === null) continue;
    loadMode = match.loadMode;
    muscleGroup = match.muscleGroup;
    prCount += match.prCount;
    points.push({
      dateIso: w.raw.dateIso,
      capacity: round1(capacity),
      displayValue: round1(displayValue),
      reps: match.bestReps,
      isPr: match.prCount > 0,
      rawCapacity: rawCapacity !== null ? round1(rawCapacity) : undefined,
      hasExplicitRir,
    });
  }

  if (points.length < 2) return null;

  const startPt = points[0]!;
  const latestPt = points[points.length - 1]!;
  const ts = theilSenSlope(points.map((p, idx) => ({ x: idx, y: p.displayValue })));
  const deltaDisplay = round1(ts ? ts.estimatedDelta : latestPt.displayValue - startPt.displayValue);
  const deltaPct =
    startPt.displayValue > 0 ? round1((deltaDisplay / startPt.displayValue) * 100) : null;
  const deltaReps = round1(latestPt.reps - startPt.reps);

  return resolveTrendClassification({
    points,
    loadMode,
    muscleGroup,
    sessionsCount: points.length,
    prCount,
    deltaDisplay,
    deltaPct,
    deltaReps,
    dailyCheckins,
  }).trend;
}
