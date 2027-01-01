import {
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
  normalizeDiscomfortMap,
} from '../../../shared/checkins.js';
import { median, round1 } from '../../../shared/math.js';
import type {
  DiscomfortSeverity,
  DiscomfortZoneId,
  ExerciseLoadMode,
  MuscleGroup,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import type { DailyCheckinRow } from './correlations.js';

/** Umbral mínimo de caída (%) en la última sesión respecto a la referencia previa. */
export const REGRESSION_DROP_PCT = 5;
/** Umbral mínimo de caída (%) en la penúltima sesión para confirmar retroceso persistente. */
export const REGRESSION_PREV_DROP_PCT = 2.5;
/** Máximo de sesiones previas usadas para calcular la mediana de referencia. */
export const REFERENCE_WINDOW_MAX = 4;

export interface StrengthCapacityPoint {
  dateIso: string;
  capacity: number;
  displayValue: number;
  reps: number;
  isPr: boolean;
  /** Capacidad bruta (e1RM sin ajuste RIR) para comparar sesiones cuando falta RIR explícito. */
  rawCapacity?: number;
  /** Indica si la sesión tuvo RIR explícito o serie al fallo (`setType === 'failure'`). */
  hasExplicitRir?: boolean;
}

export function shouldCompareRawCapacity(
  loadMode: ExerciseLoadMode,
  points: ReadonlyArray<StrengthCapacityPoint>
): boolean {
  return loadMode === 'weight' && points.some((p) => p.hasExplicitRir === false);
}

export function pointMetric(pt: StrengthCapacityPoint, useRaw: boolean): number {
  return useRaw && pt.rawCapacity != null && pt.rawCapacity > 0 ? pt.rawCapacity : pt.capacity;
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
    const useRaw = shouldCompareRawCapacity(opts.loadMode, [ref, latest]);
    const refVal = pointMetric(ref, useRaw);
    const latestVal = pointMetric(latest, useRaw);
    const check = meetsDropThreshold(refVal, latestVal, opts.loadMode, REGRESSION_DROP_PCT, 1);
    return {
      status: check.dropped ? 'puntual' : 'none',
      referenceCapacity: round1(refVal),
      referenceDisplay: round1(ref.displayValue),
      latestDropPct: check.dropPct,
      prevDropPct: null,
    };
  }

  // n >= 3: comprobar primero retroceso confirmado en 2 sesiones seguidas.
  const prev = points[n - 2]!;
  const priorPersistent = points.slice(0, n - 2).slice(-REFERENCE_WINDOW_MAX);
  const useRawPersist = shouldCompareRawCapacity(opts.loadMode, [...priorPersistent, prev, latest]);
  const refPersistCap = median(priorPersistent.map((p) => pointMetric(p, useRawPersist)));
  const refPersistDisp = median(priorPersistent.map((p) => p.displayValue));

  if (!prev.isPr && refPersistCap !== null && refPersistCap > 0) {
    const latestCheck = meetsDropThreshold(
      refPersistCap,
      pointMetric(latest, useRawPersist),
      opts.loadMode,
      REGRESSION_DROP_PCT,
      1
    );
    const prevCheck = meetsDropThreshold(
      refPersistCap,
      pointMetric(prev, useRawPersist),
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
  const useRawSingle = shouldCompareRawCapacity(opts.loadMode, [...priorSingle, latest]);
  const refSingleCap = median(priorSingle.map((p) => pointMetric(p, useRawSingle)));
  const refSingleDisp = median(priorSingle.map((p) => p.displayValue));

  if (refSingleCap !== null && refSingleCap > 0) {
    const singleCheck = meetsDropThreshold(
      refSingleCap,
      pointMetric(latest, useRawSingle),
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
          ? round1(
              ((pointMetric(prev, useRawPersist) - refPersistCap) / refPersistCap) * 100
            )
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
