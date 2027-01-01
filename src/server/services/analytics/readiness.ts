import type { AppLocale } from '../../../shared/i18n.js';
import { clamp, round1 } from '../../../shared/math.js';
import type {
  CoachPreWorkoutDiscomfortAlertDTO,
  CoachReadinessDTO,
  CoachReadinessTrafficLight,
} from '../../../shared/types.js';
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
 *   frecuencia respiratoria elevada (z >= 2.0) y SpO2 baja (< 94% con z <= -2 o sin z).
 */
export function computeUnifiedReadinessBreakdown(params: {
  hrvZ: number | null;
  rhrZ: number | null;
  sleepDebt7dMin: number | null;
  respiratoryZ?: number | null;
  skinTempDeltaC?: number | null;
  spo2AvgPct?: number | null;
  spo2Z?: number | null;
}): UnifiedReadinessBreakdown {
  const { hrvZ, rhrZ, sleepDebt7dMin, respiratoryZ, skinTempDeltaC, spo2AvgPct, spo2Z } = params;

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
  if (respiratoryZ != null && respiratoryZ >= 2.0) strainPenalty += 9;
  if (skinTempDeltaC != null && (skinTempDeltaC >= 0.5 || skinTempDeltaC <= -0.8)) {
    strainPenalty += 9;
  }
  if (spo2AvgPct != null && spo2AvgPct < 94 && (spo2Z == null || spo2Z <= -2)) {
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
  spo2Z?: number | null;
}): CoachReadinessDTO {
  const { hrvZ, rhrZ, sleepDebt7dMin, respiratoryZ, skinTempDeltaC, spo2AvgPct, spo2Z } = params;
  const hasSignal =
    hrvZ !== null ||
    rhrZ !== null ||
    sleepDebt7dMin !== null ||
    (respiratoryZ != null && respiratoryZ >= 2.0) ||
    (skinTempDeltaC != null && (skinTempDeltaC >= 0.5 || skinTempDeltaC <= -0.8)) ||
    (spo2AvgPct != null && spo2AvgPct < 94 && (spo2Z == null || spo2Z <= -2));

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

export interface UnifiedTrafficLightInput {
  hrvMs: number | null;
  hrvZ: number | null;
  restingHrBpm: number | null;
  restingHrZ: number | null;
  sleepMinutes: number | null;
  sleepGoalMinutes?: number;
  sleepDebt7dMin?: number | null;
  respiratoryRateZ?: number | null;
  skinTempDeviationC?: number | null;
  spo2AvgPct?: number | null;
  spo2Z?: number | null;
  acwr: number | null;
  monotony: number | null;
  hasIllness?: boolean;
  recoveringFromIllness?: boolean;
  energyScore?: number | null;
  stressScore?: number | null;
  discomfortAlerts?: CoachPreWorkoutDiscomfortAlertDTO[];
  locale?: AppLocale;
}

/**
 * Contrato autoritativo del semáforo fisiológico unificado.
 */
export function evaluateUnifiedTrafficLight(
  params: UnifiedTrafficLightInput
): { light: CoachReadinessTrafficLight; reason: string; systemicRed: boolean } {
  const en = params.locale === 'en';
  const redReasons: string[] = [];
  const systemicRedReasons: string[] = [];
  const amberReasons: string[] = [];

  const sleepGoalMin = params.sleepGoalMinutes ?? 450;
  const redSleepCutoff = Math.max(120, sleepGoalMin - 90);
  const amberSleepCutoff = Math.max(150, sleepGoalMin - 60);

  const readiness = computeUnifiedReadiness({
    hrvZ: params.hrvZ,
    rhrZ: params.restingHrZ,
    sleepDebt7dMin: params.sleepDebt7dMin ?? null,
    respiratoryZ: params.respiratoryRateZ ?? null,
    skinTempDeltaC: params.skinTempDeviationC ?? null,
    spo2AvgPct: params.spo2AvgPct ?? null,
    spo2Z: params.spo2Z ?? null,
  });

  // 1. Enfermedad reportada
  if (params.hasIllness) {
    const msg = en ? '"Sick" tag logged' : 'Etiqueta "Enfermo" registrada';
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  } else if (params.recoveringFromIllness) {
    amberReasons.push(
      en
        ? 'Recovering from a "Sick" tag logged yesterday'
        : 'Recuperándote de etiqueta "Enfermo" registrada ayer'
    );
  }

  // 2. Biosensores nocturnos
  const rrAlert = params.respiratoryRateZ != null && params.respiratoryRateZ >= 2.0;
  if (rrAlert) {
    const msg = en
      ? `Elevated respiratory rate (z=+${params.respiratoryRateZ!.toFixed(1)})`
      : `Frec. respiratoria elevada (z=+${params.respiratoryRateZ!.toFixed(1)})`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  } else if (params.respiratoryRateZ != null && params.respiratoryRateZ >= 1.2) {
    amberReasons.push(
      en
        ? `Slightly elevated respiratory rate (z=+${params.respiratoryRateZ.toFixed(1)})`
        : `Frec. respiratoria algo alta (z=+${params.respiratoryRateZ.toFixed(1)})`
    );
  }

  const tempAlert =
    params.skinTempDeviationC != null &&
    (params.skinTempDeviationC >= 0.5 || params.skinTempDeviationC <= -0.8);
  if (tempAlert) {
    const sign = params.skinTempDeviationC! > 0 ? '+' : '';
    const msg = en
      ? `Altered skin temp (${sign}${params.skinTempDeviationC!.toFixed(2)} °C)`
      : `Temp. cutánea alterada (${sign}${params.skinTempDeviationC!.toFixed(2)} °C)`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  } else if (
    params.skinTempDeviationC != null &&
    (params.skinTempDeviationC >= 0.3 || params.skinTempDeviationC <= -0.5)
  ) {
    const sign = params.skinTempDeviationC > 0 ? '+' : '';
    amberReasons.push(
      en
        ? `Mild thermal deviation (${sign}${params.skinTempDeviationC.toFixed(2)} °C)`
        : `Ligera desviación térmica (${sign}${params.skinTempDeviationC.toFixed(2)} °C)`
    );
  }

  const spo2Alert =
    params.spo2AvgPct != null &&
    params.spo2AvgPct < 94 &&
    (params.spo2Z == null || params.spo2Z <= -2);
  if (spo2Alert) {
    const msg = en
      ? `Low nocturnal SpO₂ (${params.spo2AvgPct!.toFixed(1)}%)`
      : `SpO₂ nocturna baja (${params.spo2AvgPct!.toFixed(1)}%)`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  } else if (!spo2Alert && params.spo2AvgPct != null && params.spo2AvgPct < 95) {
    amberReasons.push(
      en
        ? `Slightly low SpO₂ (${params.spo2AvgPct.toFixed(1)}%)`
        : `SpO₂ ligeramente baja (${params.spo2AvgPct.toFixed(1)}%)`
    );
  }

  // 3. ACWR
  if (params.acwr != null && params.acwr >= 1.5) {
    const msg = en
      ? `High ACWR (${params.acwr.toFixed(2)})`
      : `ACWR elevado (${params.acwr.toFixed(2)})`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  } else if (params.acwr != null && params.acwr >= 1.3) {
    amberReasons.push(
      en
        ? `Demanding ACWR (${params.acwr.toFixed(2)})`
        : `ACWR exigente (${params.acwr.toFixed(2)})`
    );
  }

  // 4. Fatiga autonómica severa o combinada simétrica
  const hasSecondaryFatigueForHrv =
    (params.restingHrZ != null && params.restingHrZ >= 0.8) ||
    (params.sleepMinutes != null && params.sleepMinutes < redSleepCutoff) ||
    (params.sleepDebt7dMin != null && params.sleepDebt7dMin >= 300) ||
    (params.acwr != null && params.acwr >= 1.3);
  const hasSecondaryFatigueForRhr =
    (params.hrvZ != null && params.hrvZ <= -0.8) ||
    (params.sleepMinutes != null && params.sleepMinutes < redSleepCutoff) ||
    (params.sleepDebt7dMin != null && params.sleepDebt7dMin >= 300) ||
    (params.acwr != null && params.acwr >= 1.3);

  const severeHrv = params.hrvZ != null && params.hrvZ <= -2.0;
  const severeRhr = params.restingHrZ != null && params.restingHrZ >= 2.0;
  const combinedHrvRed =
    params.hrvZ != null && params.hrvZ <= -1.5 && hasSecondaryFatigueForHrv;
  const combinedRhrRed =
    params.restingHrZ != null && params.restingHrZ >= 1.5 && hasSecondaryFatigueForRhr;
  const hasBiometricsOrDebt =
    params.hrvZ != null ||
    params.restingHrZ != null ||
    (params.sleepDebt7dMin != null && params.sleepDebt7dMin > 0);
  const readinessLowRed = readiness.label === 'baja' && hasBiometricsOrDebt;

  if (severeHrv) {
    const msg = en
      ? `Very low HRV (z=${params.hrvZ!.toFixed(1)})`
      : `HRV muy deprimida (z=${params.hrvZ!.toFixed(1)})`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  } else if (combinedHrvRed) {
    const msg = en
      ? `Suppressed HRV (z=${params.hrvZ!.toFixed(1)}) with another fatigue factor`
      : `HRV deprimida (z=${params.hrvZ!.toFixed(1)}) junto a otro factor de fatiga`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  }

  if (severeRhr) {
    const msg = en
      ? `Very high resting HR (z=+${params.restingHrZ!.toFixed(1)})`
      : `FC reposo muy elevada (z=+${params.restingHrZ!.toFixed(1)})`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  } else if (combinedRhrRed) {
    const msg = en
      ? `Elevated resting HR (z=+${params.restingHrZ!.toFixed(1)}) with another fatigue factor`
      : `FC reposo elevada (z=+${params.restingHrZ!.toFixed(1)}) junto a otro factor de fatiga`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  }

  if (readinessLowRed && systemicRedReasons.length === 0) {
    const msg = en
      ? `Low readiness (${readiness.score ?? '—'}/100)`
      : `Readiness bajo (${readiness.score ?? '—'}/100)`;
    redReasons.push(msg);
    systemicRedReasons.push(msg);
  }

  // 5. Molestias locales
  for (const alert of params.discomfortAlerts ?? []) {
    if (alert.severity === 3 && alert.affectsSelectedRoutine) {
      redReasons.push(
        en
          ? `High discomfort in ${alert.label} (affects routine)`
          : `Molestia intensa en ${alert.label} (afecta a la rutina)`
      );
    } else if (alert.severity === 3) {
      amberReasons.push(
        en
          ? `High discomfort in ${alert.label} (other muscles)`
          : `Molestia intensa en ${alert.label} (otros músculos)`
      );
    } else if (alert.severity === 2 && alert.affectsSelectedRoutine) {
      amberReasons.push(
        en
          ? `Moderate discomfort in ${alert.label} (affects routine)`
          : `Molestia moderada en ${alert.label} (afecta a la rutina)`
      );
    }
  }

  // 6. Ámbar adicionales (incluyendo HRV entre -1.5 y -1.99 aislada)
  if (
    params.energyScore != null &&
    params.stressScore != null &&
    params.energyScore <= 2 &&
    params.stressScore >= 4
  ) {
    amberReasons.push(
      en
        ? `Low energy (${params.energyScore}/5) & high stress (${params.stressScore}/5)`
        : `Energía baja (${params.energyScore}/5) y estrés alto (${params.stressScore}/5)`
    );
  }

  if (!severeHrv && !combinedHrvRed && params.hrvZ != null && params.hrvZ <= -0.8) {
    amberReasons.push(
      en
        ? `Slightly low HRV (z=${params.hrvZ.toFixed(1)})`
        : `HRV algo baja (z=${params.hrvZ.toFixed(1)})`
    );
  }

  if (!severeRhr && !combinedRhrRed && params.restingHrZ != null && params.restingHrZ >= 1.2) {
    amberReasons.push(
      en
        ? `Resting HR above baseline (z=+${params.restingHrZ.toFixed(1)})`
        : `FC reposo por encima de tu media (z=+${params.restingHrZ.toFixed(1)})`
    );
  }

  if (params.sleepMinutes != null && params.sleepMinutes < amberSleepCutoff) {
    amberReasons.push(
      en
        ? `short sleep (${(params.sleepMinutes / 60).toFixed(1)} h)`
        : `sueño justo (${(params.sleepMinutes / 60).toFixed(1)} h)`
    );
  }

  if (params.sleepDebt7dMin != null && params.sleepDebt7dMin >= 240) {
    amberReasons.push(
      en
        ? `7d sleep debt (${params.sleepDebt7dMin} min)`
        : `deuda de sueño 7d (${params.sleepDebt7dMin} min)`
    );
  }

  if (params.monotony != null && params.monotony >= 2.2) {
    amberReasons.push(
      en
        ? `high monotony (${params.monotony.toFixed(2)})`
        : `monotonía alta (${params.monotony.toFixed(2)})`
    );
  }

  if (
    redReasons.length === 0 &&
    amberReasons.length === 0 &&
    readiness.score != null &&
    readiness.score < 60
  ) {
    amberReasons.push(
      en
        ? `Moderate readiness (${readiness.score}/100)`
        : `Readiness moderado (${readiness.score}/100)`
    );
  }

  if (redReasons.length > 0) {
    return {
      light: 'red',
      reason: en
        ? `Red alert: ${redReasons.join(' · ')}. Prioritize deload, technique or mobility.`
        : `Alerta roja: ${redReasons.join(' · ')}. Prioriza descarga, técnica o movilidad.`,
      systemicRed: systemicRedReasons.length > 0,
    };
  }
  if (amberReasons.length > 0) {
    return {
      light: 'amber',
      reason: en
        ? `Caution: ${amberReasons.join(' · ')}. Keep loads controlled (RIR 2+).`
        : `Precaución: ${amberReasons.join(' · ')}. Mantén cargas controladas (RIR 2+).`,
      systemicRed: false,
    };
  }
  const hasBiometrics =
    params.hrvMs != null || params.restingHrBpm != null || params.sleepMinutes != null;
  return {
    light: 'green',
    reason: en
      ? hasBiometrics
        ? 'Optimal recovery: HRV, resting HR and acute load are in the green zone to push progression.'
        : 'Acute load and subjective recovery are in the green zone to push progression.'
      : hasBiometrics
        ? 'Recuperación óptima: HRV, FC de reposo y carga aguda en rango verde para buscar progresión.'
        : 'Carga aguda y recuperación subjetiva en rango verde para buscar progresión.',
    systemicRed: false,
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
  const evalResult = evaluateUnifiedTrafficLight({
    hrvMs: params.readiness.components.hrvZ != null ? 1 : null,
    hrvZ: params.readiness.components.hrvZ,
    restingHrBpm: params.readiness.components.rhrZ != null ? 1 : null,
    restingHrZ: params.readiness.components.rhrZ,
    sleepMinutes: null,
    sleepDebt7dMin: params.readiness.components.sleepDebt7dMin,
    respiratoryRateZ: params.readiness.components.respiratoryZ ?? null,
    skinTempDeviationC: params.readiness.components.skinTempDeltaC ?? null,
    acwr: params.acwrRatio ?? null,
    monotony: null,
    hasIllness: params.illnessReported,
  });
  return evalResult.light;
}
