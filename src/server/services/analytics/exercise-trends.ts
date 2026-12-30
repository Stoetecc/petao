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

/** Umbral mínimo de caída (%) en la última sesión respecto a la referencia previa. */
export const REGRESSION_DROP_PCT = 5;
/** Umbral mínimo de caída (%) en la penúltima sesión para confirmar retroceso persistente. */
export const REGRESSION_PREV_DROP_PCT = 2.5;
/** Máximo de sesiones previas usadas para calcular la mediana de referencia. */
const REFERENCE_WINDOW_MAX = 4;

export interface StrengthCapacityPoint {
  dateIso: string;
  capacity: number;
  displayValue: number;
  reps: number;
  isPr: boolean;
}

export interface StrengthRegressionResult {
  status: 'none' | 'puntual' | 'confirmada';
  /** Referencia en escala de capacidad. */
  referenceCapacity: number | null;
  /** Referencia en la unidad visible del ejercicio. */
  referenceDisplay: number | null;
  /** Caída (%) de la última sesión respecto a la referencia (negativa si cae). */
  latestDropPct: number | null;
  /** Caída (%) de la penúltima sesión respecto a la referencia (solo cuando n >= 3). */
  prevDropPct: number | null;
}

export interface DiscomfortConvergenceMatch {
  zone: DiscomfortZoneId;
  label: string;
  severity: DiscomfortSeverity;
  dateIso: string;
}

function meetsDropThreshold(
  reference: number,
  value: number,
  loadMode: ExerciseLoadMode,
  pctThreshold: number,
  minAbsReps: number
): { dropped: boolean; dropPct: number | null } {
  if (reference <= 0) return { dropped: false, dropPct: null };
  const dropAbs = reference - value;
  const dropPct = round1(((value - reference) / reference) * 100);
  if (loadMode === 'bodyweight' || loadMode === 'options') {
    const thresholdAbs = Math.max(minAbsReps, reference * (pctThreshold / 100));
    return { dropped: dropAbs >= thresholdAbs, dropPct };
  }
  return { dropped: dropPct <= -pctThreshold, dropPct };
}

/**
 * Detecta si una serie temporal de capacidad de un ejercicio muestra un retroceso confirmado
 * (≥3 sesiones con las 2 últimas por debajo de la mediana previa) o un bajón puntual aislado.
 */
export function detectStrengthRegression(
  points: ReadonlyArray<StrengthCapacityPoint>,
  opts: { loadMode: ExerciseLoadMode }
): StrengthRegressionResult {
  const n = points.length;
  if (n < 2) {
    return {
      status: 'none',
      referenceCapacity: null,
      referenceDisplay: null,
      latestDropPct: null,
      prevDropPct: null,
    };
  }

  const latest = points[n - 1]!;

  // Un PR reciente anula el retroceso.
  if (latest.isPr) {
    const priorForRef = points.slice(0, n - 1).slice(-REFERENCE_WINDOW_MAX);
    const refCap = median(priorForRef.map((p) => p.capacity));
    const refDisp = median(priorForRef.map((p) => p.displayValue));
    return {
      status: 'none',
      referenceCapacity: refCap !== null ? round1(refCap) : null,
      referenceDisplay: refDisp !== null ? round1(refDisp) : null,
      latestDropPct:
        refCap !== null && refCap > 0
          ? round1(((latest.capacity - refCap) / refCap) * 100)
          : null,
      prevDropPct: null,
    };
  }

  // Con 2 sesiones solo puede ser bajón puntual (nunca retroceso persistente).
  if (n === 2) {
    const ref = points[0]!;
    const check = meetsDropThreshold(
      ref.capacity,
      latest.capacity,
      opts.loadMode,
      REGRESSION_DROP_PCT,
      1
    );
    return {
      status: check.dropped ? 'puntual' : 'none',
      referenceCapacity: round1(ref.capacity),
      referenceDisplay: round1(ref.displayValue),
      latestDropPct: check.dropPct,
      prevDropPct: null,
    };
  }

  // n >= 3: comprobar primero retroceso confirmado en 2 sesiones seguidas.
  const prev = points[n - 2]!;
  const priorPersistent = points.slice(0, n - 2).slice(-REFERENCE_WINDOW_MAX);
  const refPersistCap = median(priorPersistent.map((p) => p.capacity));
  const refPersistDisp = median(priorPersistent.map((p) => p.displayValue));

  if (!prev.isPr && refPersistCap !== null && refPersistCap > 0) {
    const latestCheck = meetsDropThreshold(
      refPersistCap,
      latest.capacity,
      opts.loadMode,
      REGRESSION_DROP_PCT,
      1
    );
    const prevCheck = meetsDropThreshold(
      refPersistCap,
      prev.capacity,
      opts.loadMode,
      REGRESSION_PREV_DROP_PCT,
      0.5
    );
    if (latestCheck.dropped && prevCheck.dropped) {
      return {
        status: 'confirmada',
        referenceCapacity: round1(refPersistCap),
        referenceDisplay: refPersistDisp !== null ? round1(refPersistDisp) : null,
        latestDropPct: latestCheck.dropPct,
        prevDropPct: prevCheck.dropPct,
      };
    }
  }

  // Si no está confirmado en 2 sesiones, evaluar si la última sesión cayó de forma puntual
  // respecto a la mediana de hasta 4 sesiones inmediatamente anteriores.
  const priorSingle = points.slice(0, n - 1).slice(-REFERENCE_WINDOW_MAX);
  const refSingleCap = median(priorSingle.map((p) => p.capacity));
  const refSingleDisp = median(priorSingle.map((p) => p.displayValue));

  if (refSingleCap !== null && refSingleCap > 0) {
    const singleCheck = meetsDropThreshold(
      refSingleCap,
      latest.capacity,
      opts.loadMode,
      REGRESSION_DROP_PCT,
      1
    );
    return {
      status: singleCheck.dropped ? 'puntual' : 'none',
      referenceCapacity: round1(refSingleCap),
      referenceDisplay: refSingleDisp !== null ? round1(refSingleDisp) : null,
      latestDropPct: singleCheck.dropPct,
      prevDropPct:
        refPersistCap !== null && refPersistCap > 0
          ? round1(((prev.capacity - refPersistCap) / refPersistCap) * 100)
          : null,
    };
  }

  return {
    status: 'none',
    referenceCapacity: null,
    referenceDisplay: null,
    latestDropPct: null,
    prevDropPct: null,
  };
}

/**
 * Busca si existe una molestia registrada (severidad >= 2) en los check-ins cercanos
 * ([latestDateIso - 3d, latestDateIso + 1d]) en una zona que afecte al grupo muscular indicado.
 */
export function findDiscomfortConvergence(
  muscleGroup: MuscleGroup,
  latestDateIso: string,
  checkins?: ReadonlyArray<DailyCheckinRow>
): DiscomfortConvergenceMatch | null {
  if (!checkins || checkins.length === 0) return null;
  const winStart = shiftDateIso(latestDateIso, -3);
  const winEnd = shiftDateIso(latestDateIso, 1);

  let best: DiscomfortConvergenceMatch | null = null;

  for (const c of checkins) {
    if (c.dateIso < winStart || c.dateIso > winEnd) continue;
    const norm = normalizeDiscomfortMap(c.discomforts);
    for (const zoneId of DISCOMFORT_ZONE_IDS) {
      const sev = norm[zoneId];
      if (!sev || sev < 2) continue;
      const def = DISCOMFORT_ZONE_BY_ID[zoneId];
      if (!def.affectedMuscles.includes(muscleGroup)) continue;
      if (
        !best ||
        sev > best.severity ||
        (sev === best.severity && c.dateIso > best.dateIso)
      ) {
        best = {
          zone: zoneId,
          label: def.label,
          severity: sev,
          dateIso: c.dateIso,
        };
      }
    }
  }

  return best;
}

function extractDisplayAndCapacity(ex: AggregatedExerciseInWorkout): {
  displayValue: number | null;
  capacity: number | null;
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
  return { displayValue, capacity };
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
    const firstHalfMedian = median(firstHalf.map((p) => p.capacity));
    const sustainedDrop =
      params.loadMode === 'assisted' ? params.deltaPct >= 3.5 : params.deltaPct <= -3.5;
    if (
      !latest.isPr &&
      sustainedDrop &&
      firstHalfMedian !== null &&
      firstHalfMedian > 0 &&
      prev.capacity < firstHalfMedian &&
      latest.capacity < firstHalfMedian
    ) {
      return {
        trend: 'retroceso',
        regressionReason: 'persistente',
        referenceValue: round1(firstHalfMedian),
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
    for (const ex of w.exercises) {
      const { displayValue, capacity } = extractDisplayAndCapacity(ex);
      if (displayValue === null || capacity === null) continue;

      const cur = byEx.get(ex.key);
      const pt: StrengthCapacityPoint = {
        dateIso: w.raw.dateIso,
        capacity: round1(capacity),
        displayValue: round1(displayValue),
        reps: ex.bestReps,
        isPr: ex.prCount > 0,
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
    for (const ex of w.exercises) {
      const { displayValue, capacity } = extractDisplayAndCapacity(ex);
      const eff1Rm = ex.rirAdjusted1RmKg ?? ex.estimated1RmKg;
      const pt: StrengthCapacityPoint | null =
        displayValue !== null && capacity !== null
          ? {
              dateIso: w.raw.dateIso,
              capacity: round1(capacity),
              displayValue: round1(displayValue),
              reps: ex.bestReps,
              isPr: ex.prCount > 0,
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
      if (w.raw.dateIso >= rangeStart) continue;
      const match = w.exercises.find((e) => e.key === key);
      if (!match) continue;
      const { displayValue, capacity } = extractDisplayAndCapacity(match);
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

      const classified = resolveTrendClassification({
        points: allPoints,
        loadMode: entry.first.loadMode,
        muscleGroup: entry.first.muscleGroup,
        sessionsCount: entry.sessionsCount,
        prCount: entry.prCount,
        deltaDisplay,
        deltaPct: delta1RmPct,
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
    const { displayValue, capacity } = extractDisplayAndCapacity(match);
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
