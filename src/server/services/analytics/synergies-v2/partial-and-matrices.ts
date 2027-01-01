import { AFTERNOON_STIMULANT_TAG_SLUGS } from '../../../../shared/checkins.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import type {
  CoachInteractionCellDTO,
  CoachInteractionMatrix2x2DTO,
  CoachPartialCorrelationDTO,
  DailyMusicFeatures,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import {
  buildDayFeatureMap,
  type DailyCheckinRow,
  type DayFeatureVector,
} from '../correlations.js';
import {
  clamp,
  daysBetweenInclusive,
  mean,
  median,
  round1,
  round2,
  spearmanRho,
  type CoachGoals,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../health-features.js';
import { localizePartialCorrelationDto } from '../correlations-i18n.js';
import {
  benjaminiHochberg,
  effectiveCorrelationSampleSize,
  mannWhitneyUTest,
  normalCdf,
} from '../stats-rigor.js';

/**
 * Partial Spearman rank correlation rho(X, Y | Z).
 */
export function partialSpearmanRho(xs: number[], ys: number[], zs: number[]): number | null {
  if (xs.length !== ys.length || xs.length !== zs.length || xs.length < 10) {
    return null;
  }
  const rxy = spearmanRho(xs, ys);
  const rxz = spearmanRho(xs, zs);
  const ryz = spearmanRho(ys, zs);
  if (rxy === null || rxz === null || ryz === null) return null;
  if (Math.abs(rxz) >= 0.999 || Math.abs(ryz) >= 0.999) return null;

  const denom = Math.sqrt((1 - rxz * rxz) * (1 - ryz * ryz));
  if (!Number.isFinite(denom) || denom <= 1e-9) return null;
  const raw = (rxy - rxz * ryz) / denom;
  if (!Number.isFinite(raw)) return null;
  return round2(clamp(raw, -1, 1));
}

interface PartialCorrelationSpec {
  id: string;
  label: string;
  metricA: string;
  metricB: string;
  controlMetric: string;
  controlLabel: string;
  domainA: string;
  domainB: string;
  lagDays: number;
  controlLagDays: number;
  workoutDaysOnly?: boolean;
  getA: (d: DayFeatureVector) => number | null;
  getB: (d: DayFeatureVector) => number | null;
  getZ: (d: DayFeatureVector) => number | null;
  describe: (rawRho: number, partialRho: number, controlLabel: string) => string;
}

const PARTIAL_SPECS: PartialCorrelationSpec[] = [
  {
    id: 'preworkout_to_sleep_ctrl_hour',
    label: 'Pre-entreno vs duración de sueño (controlando hora)',
    metricA: 'preWorkout',
    metricB: 'sleepMinutes',
    controlMetric: 'workoutStartHour',
    controlLabel: 'hora de entreno',
    domainA: 'Entrenamiento',
    domainB: 'Sueño',
    lagDays: 1,
    controlLagDays: 0,
    workoutDaysOnly: true,
    getA: (d) => (d.hasLoadWorkout ? (d.hasPreWorkout ? 1 : 0) : null),
    getB: (d) => d.sleepMinutes,
    getZ: (d) => d.workoutStartHour,
    describe: (raw, part, ctrl) =>
      `Al aislar ${ctrl}, la relación observada con el sueño pasa de rho ${raw} a parcial ${part}.`,
  },
  {
    id: 'preworkout_to_deep_ctrl_hour',
    label: 'Pre-entreno vs % sueño profundo (controlando hora)',
    metricA: 'preWorkout',
    metricB: 'sleepDeepPct',
    controlMetric: 'workoutStartHour',
    controlLabel: 'hora de entreno',
    domainA: 'Entrenamiento',
    domainB: 'Sueño',
    lagDays: 1,
    controlLagDays: 0,
    workoutDaysOnly: true,
    getA: (d) => (d.hasLoadWorkout ? (d.hasPreWorkout ? 1 : 0) : null),
    getB: (d) => d.sleepDeepPct,
    getZ: (d) => d.workoutStartHour,
    describe: (raw, part, ctrl) =>
      `Controlando por ${ctrl}, la asociación con el % profundo queda en rho parcial ${part} (bruta ${raw}).`,
  },
  {
    id: 'afternoon_stimulant_to_sleep_ctrl_hour',
    label: 'Estimulantes de tarde vs duración de sueño (controlando hora)',
    metricA: 'afternoonStimulant',
    metricB: 'sleepMinutes',
    controlMetric: 'workoutStartHour',
    controlLabel: 'hora de entreno',
    domainA: 'Check-in',
    domainB: 'Sueño',
    lagDays: 1,
    controlLagDays: 0,
    workoutDaysOnly: true,
    getA: (d) =>
      d.hasLoadWorkout && d.hasCheckin
        ? d.hasAfternoonPreWorkout || AFTERNOON_STIMULANT_TAG_SLUGS.some((s) => d.tagSet.has(s))
          ? 1
          : 0
        : null,
    getB: (d) => d.sleepMinutes,
    getZ: (d) => d.workoutStartHour,
    describe: (raw, part, ctrl) =>
      `Al aislar ${ctrl}, los estimulantes de tarde mantienen una relación parcial ${part} con el sueño (bruta ${raw}).`,
  },
  {
    id: 'afternoon_stimulant_to_deep_ctrl_hour',
    label: 'Estimulantes de tarde vs % sueño profundo (controlando hora)',
    metricA: 'afternoonStimulant',
    metricB: 'sleepDeepPct',
    controlMetric: 'workoutStartHour',
    controlLabel: 'hora de entreno',
    domainA: 'Check-in',
    domainB: 'Sueño',
    lagDays: 1,
    controlLagDays: 0,
    workoutDaysOnly: true,
    getA: (d) =>
      d.hasLoadWorkout && d.hasCheckin
        ? d.hasAfternoonPreWorkout || AFTERNOON_STIMULANT_TAG_SLUGS.some((s) => d.tagSet.has(s))
          ? 1
          : 0
        : null,
    getB: (d) => d.sleepDeepPct,
    getZ: (d) => d.workoutStartHour,
    describe: (raw, part, ctrl) =>
      `Controlando por ${ctrl}, los estimulantes de tarde quedan en rho parcial ${part} con el % profundo (bruta ${raw}).`,
  },
  {
    id: 'training_load_to_hrv_ctrl_sleep',
    label: 'Carga de entreno vs HRV +24h (controlando sueño)',
    metricA: 'trainingLoad',
    metricB: 'hrvMs',
    controlMetric: 'sleepMinutes',
    controlLabel: 'duración de sueño',
    domainA: 'Entrenamiento',
    domainB: 'Recuperación',
    lagDays: 1,
    controlLagDays: 1,
    getA: (d) => d.trainingLoad,
    getB: (d) => d.hrvMs,
    getZ: (d) => d.sleepMinutes,
    describe: (raw, part, ctrl) =>
      `Al controlar ${ctrl}, la carga de entreno mantiene una relación parcial ${part} con la HRV del día siguiente (bruta ${raw}).`,
  },
  {
    id: 'sleep_to_hrv_ctrl_load',
    label: 'Duración de sueño vs HRV (controlando carga previa)',
    metricA: 'sleepMinutes',
    metricB: 'hrvMs',
    controlMetric: 'trainingLoad',
    controlLabel: 'carga previa',
    domainA: 'Sueño',
    domainB: 'Recuperación',
    lagDays: 0,
    controlLagDays: -1,
    getA: (d) => d.sleepMinutes,
    getB: (d) => d.hrvMs,
    getZ: (d) => d.trainingLoad,
    describe: (raw, part, ctrl) =>
      `Incluso descontando la ${ctrl}, dormir más se asocia con HRV (rho parcial ${part}, bruta ${raw}).`,
  },
  {
    id: 'bedtime_to_hrv_ctrl_duration',
    label: 'Hora de acostarse vs HRV (controlando horas dormidas)',
    metricA: 'sleepStartAt',
    metricB: 'hrvMs',
    controlMetric: 'sleepMinutes',
    controlLabel: 'duración total de sueño',
    domainA: 'Sueño',
    domainB: 'Recuperación',
    lagDays: 0,
    controlLagDays: 0,
    getA: (d) => d.bedtimeShifted,
    getB: (d) => d.hrvMs,
    getZ: (d) => d.sleepMinutes,
    describe: (raw, part, ctrl) =>
      `A igualdad de ${ctrl}, acostarse más tarde coincide con rho parcial ${part} en HRV (bruta ${raw}).`,
  },
  {
    id: 'active_to_rhr_ctrl_sleep',
    label: 'Minutos activos vs FC reposo +24h (controlando sueño)',
    metricA: 'activeMinutes',
    metricB: 'restingHrBpm',
    controlMetric: 'sleepMinutes',
    controlLabel: 'duración de sueño',
    domainA: 'Actividad',
    domainB: 'Recuperación',
    lagDays: 1,
    controlLagDays: 1,
    getA: (d) => d.activeMinutes,
    getB: (d) => d.restingHrBpm,
    getZ: (d) => d.sleepMinutes,
    describe: (raw, part, ctrl) =>
      `Descontando ${ctrl}, la actividad se asocia con la FC reposo +24h (rho parcial ${part}, bruta ${raw}).`,
  },
];

export function computePartialCorrelations(params: {
  dailyLogs: HealthDailyRow[];
  workouts: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  musicByDate?: Map<string, DailyMusicFeatures>;
  rangeEnd: string;
  windowDays?: number;
  timeZone?: string;
  sleepGoalMinutes?: number;
  precomputedDayMap?: Map<string, DayFeatureVector>;
  locale?: AppLocale;
}): CoachPartialCorrelationDTO[] {
  const locale: AppLocale = params.locale ?? 'es';
  const windowDays = params.windowDays ?? 90;
  const startIso = shiftDateIso(params.rangeEnd, -(windowDays - 1));
  const byDate =
    params.precomputedDayMap ??
    buildDayFeatureMap({
      dailyLogs: params.dailyLogs,
      workouts: params.workouts,
      dailyCheckins: params.dailyCheckins,
      musicByDate: params.musicByDate,
      startIso,
      endIso: params.rangeEnd,
      timeZone: params.timeZone,
      sleepGoalMinutes: params.sleepGoalMinutes,
    });

  const sortedDates = [...byDate.keys()].sort();
  if (sortedDates.length < 14) return [];

  const spanDays = daysBetweenInclusive(sortedDates[0]!, params.rangeEnd);
  const workoutDaysCount = [...byDate.values()].filter((d) => d.hasLoadWorkout).length;
  const candidates: Array<{ dto: CoachPartialCorrelationDTO; pValue: number }> = [];

  for (const spec of PARTIAL_SPECS) {
    const xs: number[] = [];
    const ys: number[] = [];
    const zs: number[] = [];

    for (const dateIso of sortedDates) {
      const rowA = byDate.get(dateIso)!;
      const rowB = byDate.get(shiftDateIso(dateIso, spec.lagDays));
      const rowZ = byDate.get(shiftDateIso(dateIso, spec.controlLagDays));
      if (!rowB || !rowZ) continue;
      const a = spec.getA(rowA);
      const b = spec.getB(rowB);
      const z = spec.getZ(rowZ);
      if (
        a !== null &&
        b !== null &&
        z !== null &&
        Number.isFinite(a) &&
        Number.isFinite(b) &&
        Number.isFinite(z)
      ) {
        xs.push(a);
        ys.push(b);
        zs.push(z);
      }
    }

    if (xs.length < 20) continue;
    const denom = spec.workoutDaysOnly
      ? Math.max(20, workoutDaysCount)
      : Math.max(20, spanDays - Math.max(0, spec.lagDays));
    const coverage = round2(Math.min(1, xs.length / denom));
    if (coverage < 0.6) continue;

    const rawRho = spearmanRho(xs, ys);
    const partialRho = partialSpearmanRho(xs, ys, zs);
    if (rawRho === null || partialRho === null || Math.abs(partialRho) < 0.3) continue;

    // Tamaño muestral efectivo ajustado por autocorrelación AR(1)
    const nEff = Math.min(
      effectiveCorrelationSampleSize(xs, ys),
      effectiveCorrelationSampleSize(zs, ys)
    );
    if (nEff < 15) continue;
    const df = Math.max(4, nEff - 3);
    const denomR = Math.max(1e-9, 1 - partialRho * partialRho);
    const tStat = Math.abs(partialRho) * Math.sqrt(df / denomR);
    const pValue = Math.max(0, Math.min(1, 2 * (1 - normalCdf(tStat))));

    candidates.push({
      pValue,
      dto: {
        id: spec.id,
        label: spec.label,
        metricA: spec.metricA,
        metricB: spec.metricB,
        controlMetric: spec.controlMetric,
        controlLabel: spec.controlLabel,
        domainA: spec.domainA,
        domainB: spec.domainB,
        lagDays: spec.lagDays,
        n: xs.length,
        coverage,
        rawRho,
        partialRho,
        direction: partialRho >= 0 ? 'positive' : 'negative',
        interpretation: spec.describe(rawRho, partialRho, spec.controlLabel),
      },
    });
  }

  if (candidates.length === 0) return [];
  const fdr = benjaminiHochberg(
    candidates.map((c) => c.pValue),
    0.15
  );
  const results = candidates
    .filter((_, idx) => fdr.significant[idx])
    .map((c) => c.dto);

  return results
    .sort((a, b) => Math.abs(b.partialRho) - Math.abs(a.partialRho) || b.n - a.n)
    .map((dto) => localizePartialCorrelationDto(dto, locale));
}

function summarizeCell(vals: number[], roundFn: (n: number) => number): CoachInteractionCellDTO {
  if (vals.length === 0) return { n: 0, mean: null, median: null };
  return {
    n: vals.length,
    mean: roundFn(mean(vals)!),
    median: roundFn(median(vals)!),
  };
}

function buildMatrix2x2(params: {
  id: string;
  title: string;
  factorALabel: string;
  factorBLabel: string;
  targetLabel: string;
  unit: string;
  buckets: {
    highA_highB: number[];
    highA_lowB: number[];
    lowA_highB: number[];
    lowA_lowB: number[];
  };
  roundFn?: (n: number) => number;
  interpretFn: (
    cells: CoachInteractionMatrix2x2DTO['cells'],
    effect: number | null
  ) => string;
}): CoachInteractionMatrix2x2DTO | null {
  const { highA_highB, highA_lowB, lowA_highB, lowA_lowB } = params.buckets;
  if (
    highA_highB.length < 10 ||
    highA_lowB.length < 10 ||
    lowA_highB.length < 10 ||
    lowA_lowB.length < 10
  ) {
    return null;
  }
  const roundFn = params.roundFn ?? round1;
  const cells: CoachInteractionMatrix2x2DTO['cells'] = {
    highA_highB: summarizeCell(highA_highB, roundFn),
    highA_lowB: summarizeCell(highA_lowB, roundFn),
    lowA_highB: summarizeCell(lowA_highB, roundFn),
    lowA_lowB: summarizeCell(lowA_lowB, roundFn),
  };
  const effect =
    cells.highA_lowB.median != null &&
    cells.lowA_lowB.median != null &&
    cells.highA_highB.median != null &&
    cells.lowA_highB.median != null
      ? roundFn(
          cells.highA_lowB.median -
            cells.lowA_lowB.median -
            (cells.highA_highB.median - cells.lowA_highB.median)
        )
      : null;

  if (effect === null || Math.abs(effect) <= 0) return null;
  const mwSleep = mannWhitneyUTest(highA_lowB, highA_highB);
  const mwLoad = mannWhitneyUTest(highA_lowB, lowA_highB);
  const hasSigContrast =
    (mwSleep !== null && mwSleep.pValue <= 0.05) ||
    (mwLoad !== null && mwLoad.pValue <= 0.05);
  if (!hasSigContrast) return null;

  return {
    id: params.id,
    title: params.title,
    factorALabel: params.factorALabel,
    factorBLabel: params.factorBLabel,
    targetLabel: params.targetLabel,
    unit: params.unit,
    cells,
    interactionEffect: effect,
    interpretation: params.interpretFn(cells, effect),
  };
}

export function computeInteractionMatrices2x2(params: {
  dailyLogs: HealthDailyRow[];
  workouts: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  musicByDate?: Map<string, DailyMusicFeatures>;
  goals: CoachGoals;
  rangeEnd: string;
  windowDays?: number;
  timeZone?: string;
  precomputedDayMap?: Map<string, DayFeatureVector>;
}): CoachInteractionMatrix2x2DTO[] {
  const windowDays = params.windowDays ?? 90;
  const startIso = shiftDateIso(params.rangeEnd, -(windowDays - 1));
  const byDate =
    params.precomputedDayMap ??
    buildDayFeatureMap({
      dailyLogs: params.dailyLogs,
      workouts: params.workouts,
      dailyCheckins: params.dailyCheckins,
      musicByDate: params.musicByDate,
      startIso,
      endIso: params.rangeEnd,
      timeZone: params.timeZone,
      sleepGoalMinutes: params.goals.sleepMinutes,
    });

  const allDays = [...byDate.values()].sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  if (allDays.length < 14) return [];

  const loadValues = allDays
    .filter((d) => d.hasLoadWorkout && (d.trainingLoad ?? 0) > 0)
    .map((d) => d.trainingLoad!);
  const loadMedian = median(loadValues);
  const shortSleepCutoff = Math.max(120, params.goals.sleepMinutes - 30);

  const out: CoachInteractionMatrix2x2DTO[] = [];

  if (loadMedian !== null) {
    // 1. Load × Sleep (+1d) -> HRV (+1d)
    const bucketsHrv = {
      highA_highB: [] as number[],
      highA_lowB: [] as number[],
      lowA_highB: [] as number[],
      lowA_lowB: [] as number[],
    };
    for (const d of allDays) {
      const next = byDate.get(shiftDateIso(d.dateIso, 1));
      if (!next || next.sleepMinutes == null || next.hrvMs == null) continue;
      const isHighLoad = d.hasLoadWorkout && (d.trainingLoad ?? 0) >= loadMedian;
      const isGoodSleep = next.sleepMinutes >= params.goals.sleepMinutes;
      const isShortSleep = next.sleepMinutes < shortSleepCutoff;
      if (!isGoodSleep && !isShortSleep) continue;
      if (isHighLoad && isGoodSleep) bucketsHrv.highA_highB.push(next.hrvMs);
      else if (isHighLoad && isShortSleep) bucketsHrv.highA_lowB.push(next.hrvMs);
      else if (!isHighLoad && isGoodSleep) bucketsHrv.lowA_highB.push(next.hrvMs);
      else bucketsHrv.lowA_lowB.push(next.hrvMs);
    }
    const m1 = buildMatrix2x2({
      id: 'load_x_sleep_to_hrv',
      title: 'Carga × Sueño sobre HRV a +24 h',
      factorALabel: 'Carga alta',
      factorBLabel: 'Sueño en objetivo',
      targetLabel: 'HRV +24h',
      unit: 'ms',
      buckets: bucketsHrv,
      interpretFn: (c) =>
        `Con carga alta y sueño corto la HRV mediana es ${c.highA_lowB.median} ms frente a ${c.highA_highB.median} ms cuando cumples el objetivo de sueño.`,
    });
    if (m1) out.push(m1);

    // 2. Load × Sleep (0d) -> RIR
    const bucketsRir = {
      highA_highB: [] as number[],
      highA_lowB: [] as number[],
      lowA_highB: [] as number[],
      lowA_lowB: [] as number[],
    };
    for (const d of allDays) {
      if (!d.hasLoadWorkout || d.workoutAvgRir == null || d.sleepMinutes == null) continue;
      const isHighLoad = (d.trainingLoad ?? 0) >= loadMedian;
      const isGoodSleep = d.sleepMinutes >= params.goals.sleepMinutes;
      const isShortSleep = d.sleepMinutes < shortSleepCutoff;
      if (!isGoodSleep && !isShortSleep) continue;
      if (isHighLoad && isGoodSleep) bucketsRir.highA_highB.push(d.workoutAvgRir);
      else if (isHighLoad && isShortSleep) bucketsRir.highA_lowB.push(d.workoutAvgRir);
      else if (!isHighLoad && isGoodSleep) bucketsRir.lowA_highB.push(d.workoutAvgRir);
      else bucketsRir.lowA_lowB.push(d.workoutAvgRir);
    }
    const m2 = buildMatrix2x2({
      id: 'load_x_sleep_to_rir',
      title: 'Carga × Sueño sobre RIR en sesión',
      factorALabel: 'Carga alta',
      factorBLabel: 'Sueño en objetivo',
      targetLabel: 'RIR medio',
      unit: 'RIR',
      buckets: bucketsRir,
      roundFn: round2,
      interpretFn: (c) =>
        `En sesiones exigentes con poco sueño el RIR mediano es ${c.highA_lowB.median} frente a ${c.highA_highB.median} con sueño suficiente.`,
    });
    if (m2) out.push(m2);
  }

  // 3. Climbing in previous 48h × Sleep -> Pull workout RIR
  const bucketsClimbPull = {
    highA_highB: [] as number[],
    highA_lowB: [] as number[],
    lowA_highB: [] as number[],
    lowA_lowB: [] as number[],
  };
  for (const d of allDays) {
    if (!d.hasPullWorkout || d.workoutAvgRir == null || d.sleepMinutes == null) continue;
    const prev1 = byDate.get(shiftDateIso(d.dateIso, -1));
    const prev2 = byDate.get(shiftDateIso(d.dateIso, -2));
    const climbed48h = Boolean(prev1?.hasClimbing || prev2?.hasClimbing);
    const isGoodSleep = d.sleepMinutes >= params.goals.sleepMinutes;
    const isShortSleep = d.sleepMinutes < shortSleepCutoff;
    if (!isGoodSleep && !isShortSleep) continue;
    if (climbed48h && isGoodSleep) bucketsClimbPull.highA_highB.push(d.workoutAvgRir);
    else if (climbed48h && isShortSleep) bucketsClimbPull.highA_lowB.push(d.workoutAvgRir);
    else if (!climbed48h && isGoodSleep) bucketsClimbPull.lowA_highB.push(d.workoutAvgRir);
    else bucketsClimbPull.lowA_lowB.push(d.workoutAvgRir);
  }
  const m3 = buildMatrix2x2({
    id: 'climbing_48h_x_sleep_pull_rir',
    title: 'Escalada 48h previas × Sueño en RIR de tirón',
    factorALabel: 'Escalada en 48h previas',
    factorBLabel: 'Sueño en objetivo',
    targetLabel: 'RIR tirón/brazos',
    unit: 'RIR',
    buckets: bucketsClimbPull,
    roundFn: round2,
    interpretFn: (c) =>
      `Tras escalar en las 48h previas y dormir corto, el RIR mediano en tirón/brazos es ${c.highA_lowB.median} vs ${c.lowA_highB.median} descansado sin escalada.`,
  });
  if (m3) out.push(m3);

  return out;
}
