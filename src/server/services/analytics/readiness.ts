import { clamp, round1 } from '../../../shared/math.js';
import type { CoachReadinessDTO, CoachReadinessTrafficLight } from '../../../shared/types.js';
import { medianOf } from './stats-rigor.js';

export interface RobustBaselineStats {
  count: number;
  median: number;
  mad: number;
  sigma: number;
  lower: number;
  upper: number;
}

/**
 * Calcula estadísticas robustas (mediana ± 1.4826 * MAD) sobre una línea base
 * ESTRICTAMENTE previa al día evaluado (excluyendo t). Requiere mínimo `minSamples` (defecto 7).
 */
export function computeRobustBaselineStats(
  priorValues: ReadonlyArray<number>,
  minSamples = 7,
  minScale = 0.5
): RobustBaselineStats | null {
  if (priorValues.length < minSamples) return null;
  const med = medianOf(priorValues);
  if (med === null) return null;
  const absDevs = priorValues.map((v) => Math.abs(v - med));
  const mad = medianOf(absDevs) ?? 0;
  const sigma = Math.max(minScale, 1.4826 * mad);
  return {
    count: priorValues.length,
    median: round1(med),
    mad: round1(mad),
    sigma: round1(sigma),
    lower: round1(med - sigma),
    upper: round1(med + sigma),
  };
}

export interface UnifiedReadinessBreakdown {
  base: number;
  /** Eje autonómico combinado (evita doble conteo colineal HRV + FC reposo) */
  autonomicAxisPts: number;
  hrvDeltaPts: number;
  rhrDeltaPts: number;
  sleepDebtPenaltyPts: number;
  strainPenaltyPts: number;
  biosensorVeto: boolean;
}

/**
 * Calcula el desglose unificado de Readiness usado por Analítica, Banner y Briefing Pre-Entreno.
 * - Combina HRV y RHR en un único eje autonómico (máximo ±25 pts en conjunto).
 * - Aplica vetos/penalizaciones simétricas por temperatura cutánea (+0.5 / -0.8 °C),
 *   frecuencia respiratoria elevada (z >= 1.8) y SpO2 baja (< 94%).
 */
export function computeUnifiedReadinessBreakdown(params: {
  hrvZ: number | null;
  rhrZ: number | null;
  sleepDebt7dMin: number | null;
  respiratoryZ?: number | null;
  skinTempDeltaC?: number | null;
  spo2AvgPct?: number | null;
}): UnifiedReadinessBreakdown {
  const { hrvZ, rhrZ, sleepDebt7dMin, respiratoryZ, skinTempDeltaC, spo2AvgPct } = params;

  const hrvClamped = hrvZ !== null && Number.isFinite(hrvZ) ? clamp(hrvZ, -2.5, 2.5) : null;
  const rhrInverted = rhrZ !== null && Number.isFinite(rhrZ) ? clamp(-rhrZ, -2.5, 2.5) : null;

  let combinedAxis = 0;
  let hrvDeltaPts = 0;
  let rhrDeltaPts = 0;
  if (hrvClamped !== null && rhrInverted !== null) {
    // Promedio ponderado único (evita doble penalización de dos señales colineales)
    combinedAxis = 0.55 * hrvClamped + 0.45 * rhrInverted;
    hrvDeltaPts = round1(hrvClamped * 10 * 0.55);
    rhrDeltaPts = round1(rhrInverted * 10 * 0.45);
  } else if (hrvClamped !== null) {
    combinedAxis = hrvClamped;
    hrvDeltaPts = round1(combinedAxis * 10);
  } else if (rhrInverted !== null) {
    combinedAxis = rhrInverted;
    rhrDeltaPts = round1(combinedAxis * 10);
  }
  const autonomicAxisPts = round1(10 * combinedAxis);

  const sleepDebtPenaltyPts =
    sleepDebt7dMin !== null && Number.isFinite(sleepDebt7dMin)
      ? round1(-Math.min(18, (Math.max(0, sleepDebt7dMin) / 60) * 2))
      : 0;

  let strainPenalty = 0;
  if (respiratoryZ != null && respiratoryZ >= 1.8) strainPenalty += 9;
  if (skinTempDeltaC != null && (skinTempDeltaC >= 0.5 || skinTempDeltaC <= -0.8)) {
    strainPenalty += 9;
  }
  if (spo2AvgPct != null && spo2AvgPct < 94) {
    strainPenalty += 12;
  }
  const biosensorVeto = strainPenalty >= 9;
  const strainPenaltyPts = strainPenalty > 0 ? -Math.min(20, strainPenalty) : 0;

  return {
    base: 70,
    autonomicAxisPts,
    hrvDeltaPts,
    rhrDeltaPts,
    sleepDebtPenaltyPts,
    strainPenaltyPts,
    biosensorVeto,
  };
}

export function computeUnifiedReadiness(params: {
  hrvZ: number | null;
  rhrZ: number | null;
  sleepDebt7dMin: number | null;
  respiratoryZ?: number | null;
  skinTempDeltaC?: number | null;
  spo2AvgPct?: number | null;
}): CoachReadinessDTO {
  const { hrvZ, rhrZ, sleepDebt7dMin, respiratoryZ, skinTempDeltaC, spo2AvgPct } = params;
  const hasSignal =
    hrvZ !== null ||
    rhrZ !== null ||
    sleepDebt7dMin !== null ||
    (respiratoryZ != null && respiratoryZ >= 1.8) ||
    (skinTempDeltaC != null && (skinTempDeltaC >= 0.5 || skinTempDeltaC <= -0.8)) ||
    (spo2AvgPct != null && spo2AvgPct < 94);

  if (!hasSignal) {
    return {
      score: null,
      label: 'sin_datos',
      components: { hrvZ, rhrZ, sleepDebt7dMin },
    };
  }

  const bd = computeUnifiedReadinessBreakdown(params);
  const rawScore =
    bd.base + bd.autonomicAxisPts + bd.sleepDebtPenaltyPts + bd.strainPenaltyPts;
  const score = Math.round(clamp(rawScore, 0, 100));
  const label: CoachReadinessDTO['label'] =
    score >= 75 && !bd.biosensorVeto ? 'alta' : score >= 50 ? 'normal' : 'baja';

  return {
    score,
    label,
    components: {
      hrvZ,
      rhrZ,
      sleepDebt7dMin,
      ...(respiratoryZ != null ? { respiratoryZ } : {}),
      ...(skinTempDeltaC != null ? { skinTempDeltaC } : {}),
    },
  };
}

/**
 * Semáforo único derivado del Readiness unificado + ACWR desacoplado + alertas clínicas.
 */
export function resolveUnifiedTrafficLight(params: {
  readiness: CoachReadinessDTO;
  acwrRatio?: number | null;
  illnessReported?: boolean;
  biosensorAnomaly?: boolean;
}): CoachReadinessTrafficLight {
  if (params.illnessReported) return 'red';
  if (params.biosensorAnomaly) return 'red';
  if (params.readiness.label === 'baja') return 'red';
  if (params.acwrRatio != null && params.acwrRatio >= 1.5) return 'red';
  if (params.readiness.label === 'normal' && params.acwrRatio != null && params.acwrRatio >= 1.3) {
    return 'amber';
  }
  if (params.readiness.score != null && params.readiness.score < 60) return 'amber';
  return 'green';
}
