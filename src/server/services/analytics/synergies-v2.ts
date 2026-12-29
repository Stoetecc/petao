import { AFTERNOON_STIMULANT_TAG_SLUGS } from '../../../shared/checkins.js';
import { computeWeightEmaSeries } from '../../../shared/body-metrics.js';
import { MUSCLE_GROUP_LABELS } from '../../../shared/muscle-taxonomy.js';
import type {
  CoachBodyPerimetersSummaryDTO,
  CoachInteractionCellDTO,
  CoachInteractionMatrix2x2DTO,
  CoachMuscleVolumeCurveDTO,
  CoachPartialCorrelationDTO,
  CoachRelativeStrengthItemDTO,
  CoachSessionQualityDTO,
  DailyMusicFeatures,
  MuscleGroup,
} from '../../../shared/types.js';
import { daysDistanceIso, shiftDateIso } from '../../utils/time.js';
import { classifyWorkoutActivity, computeEstimated1Rm, getEquipmentLoadMultiplier } from '../fitness.js';
import {
  buildDayFeatureMap,
  computeIntraSetFatigue,
  computeWorkoutLoadScore,
  type DailyCheckinRow,
  type DayFeatureVector,
} from './correlations.js';
import {
  clamp,
  daysBetweenInclusive,
  getMondayOfWeekIso,
  mean,
  median,
  round1,
  round2,
  spearmanRho,
  type BodyMetricRow,
  type CoachGoals,
  type HealthDailyRow,
  type WorkoutLogRow,
} from './health-features.js';

const MUSCLE_LABELS_V2: Record<MuscleGroup, string> = MUSCLE_GROUP_LABELS;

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
}): CoachPartialCorrelationDTO[] {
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
  const results: CoachPartialCorrelationDTO[] = [];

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

    // Aproximación t-Student para correlación parcial (df = n - 3), exigiendo |t| >= 2.09 (p <= ~0.05)
    const df = xs.length - 3;
    const denomR = Math.max(1e-9, 1 - partialRho * partialRho);
    const tStat = Math.abs(partialRho) * Math.sqrt(df / denomR);
    if (tStat < 2.09) continue;

    results.push({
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
    });
  }

  return results.sort((a, b) => Math.abs(b.partialRho) - Math.abs(a.partialRho) || b.n - a.n);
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
    highA_highB.length < 5 ||
    highA_lowB.length < 5 ||
    lowA_highB.length < 5 ||
    lowA_lowB.length < 5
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
        `Con carga alta y sueño corto la HRV media es ${c.highA_lowB.mean} ms frente a ${c.highA_highB.mean} ms cuando cumples el objetivo de sueño.`,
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
        `En sesiones exigentes con poco sueño el RIR medio es ${c.highA_lowB.mean} frente a ${c.highA_highB.mean} con sueño suficiente.`,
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
      `Tras escalar en las 48h previas y dormir corto, el RIR en tirón/brazos es ${c.highA_lowB.mean} vs ${c.lowA_highB.mean} descansado sin escalada.`,
  });
  if (m3) out.push(m3);

  return out;
}

export function computeMuscleVolumeCurves(params: {
  workouts: WorkoutLogRow[];
  rangeEnd: string;
  weeksWindow?: number;
}): CoachMuscleVolumeCurveDTO[] {
  const weeksWindow = params.weeksWindow ?? 16;
  const currentMonday = getMondayOfWeekIso(params.rangeEnd);
  const firstMonday = shiftDateIso(currentMonday, -(weeksWindow - 1) * 7);

  const loadWorkouts = params.workouts
    .filter((w) => {
      const kind =
        w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
      return (
        w.dateIso >= firstMonday &&
        w.dateIso <= shiftDateIso(params.rangeEnd, 14) &&
        (kind === 'strength' || kind === 'indoor_climbing' || w.sets.some((s) => s.isCompleted))
      );
    })
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  interface ExSnapshot {
    dateIso: string;
    exerciseKey: string;
    muscleGroup: MuscleGroup;
    e1Rm: number;
  }

  const exSnapshots: ExSnapshot[] = [];
  const weekMuscleData = new Map<
    string,
    Map<MuscleGroup, { direct: number; indirect: number; exerciseKeys: Set<string> }>
  >();

  for (const w of loadWorkouts) {
    const completed = w.sets.filter((s) => s.isCompleted && s.setType !== 'warmup');
    if (completed.length === 0) continue;

    const exBest = new Map<string, { muscleGroup: MuscleGroup; bestE1Rm: number }>();
    const wMonday = getMondayOfWeekIso(w.dateIso);
    const inMainWindow = w.dateIso >= firstMonday && w.dateIso <= params.rangeEnd;

    let weekMap = weekMuscleData.get(wMonday);
    if (inMainWindow && !weekMap) {
      weekMap = new Map();
      weekMuscleData.set(wMonday, weekMap);
    }

    for (const s of completed) {
      const exKey = `${s.exerciseId}:${s.equipment ?? 'none'}`;
      if (s.loadMode === 'weight' && s.weightKg > 0 && s.reps > 0) {
        const e1rm = computeEstimated1Rm(s.weightKg, s.reps);
        const prev = exBest.get(exKey);
        if (!prev || e1rm > prev.bestE1Rm) {
          exBest.set(exKey, { muscleGroup: s.muscleGroup, bestE1Rm: e1rm });
        }
      }

      if (inMainWindow && weekMap) {
        const curPrimary = weekMap.get(s.muscleGroup) ?? {
          direct: 0,
          indirect: 0,
          exerciseKeys: new Set<string>(),
        };
        curPrimary.direct += 1;
        curPrimary.exerciseKeys.add(exKey);
        weekMap.set(s.muscleGroup, curPrimary);

        for (const sec of s.secondaryMuscles ?? []) {
          if (sec === s.muscleGroup) continue;
          const curSec = weekMap.get(sec) ?? {
            direct: 0,
            indirect: 0,
            exerciseKeys: new Set<string>(),
          };
          curSec.indirect += 0.5;
          weekMap.set(sec, curSec);
        }
      }
    }

    for (const [exKey, info] of exBest.entries()) {
      exSnapshots.push({
        dateIso: w.dateIso,
        exerciseKey: exKey,
        muscleGroup: info.muscleGroup,
        e1Rm: info.bestE1Rm,
      });
    }
  }

  const allMuscles = new Set<MuscleGroup>();
  for (const mMap of weekMuscleData.values()) {
    for (const mg of mMap.keys()) allMuscles.add(mg);
  }

  const curves: CoachMuscleVolumeCurveDTO[] = [];

  for (const mg of allMuscles) {
    const entries: Array<{
      weekStart: string;
      direct: number;
      indirect: number;
      total: number;
      progPct: number | null;
    }> = [];

    for (const [weekStart, mMap] of weekMuscleData.entries()) {
      const rec = mMap.get(mg);
      if (!rec || rec.direct + rec.indirect <= 0) continue;

      const weekEnd = shiftDateIso(weekStart, 6);
      const nextEnd = shiftDateIso(weekEnd, 7);
      const deltas: number[] = [];

      for (const exKey of rec.exerciseKeys) {
        const curVals = exSnapshots
          .filter((s) => s.exerciseKey === exKey && s.dateIso >= weekStart && s.dateIso <= weekEnd)
          .map((s) => s.e1Rm);
        const nextVals = exSnapshots
          .filter((s) => s.exerciseKey === exKey && s.dateIso > weekEnd && s.dateIso <= nextEnd)
          .map((s) => s.e1Rm);
        if (curVals.length > 0 && nextVals.length > 0) {
          const curMax = Math.max(...curVals);
          const nextMax = Math.max(...nextVals);
          if (curMax > 0) {
            deltas.push(((nextMax - curMax) / curMax) * 100);
          }
        }
      }

      entries.push({
        weekStart,
        direct: round1(rec.direct),
        indirect: round1(rec.indirect),
        total: round1(rec.direct + rec.indirect),
        progPct: deltas.length > 0 ? round2(mean(deltas)!) : null,
      });
    }

    if (entries.length === 0) continue;

    const currentEntry = entries.find((e) => e.weekStart === currentMonday);
    const currentWeeklySets = currentEntry ? currentEntry.total : 0;
    const directAvg = round1(mean(entries.map((e) => e.direct))!);
    const indirectAvg = round1(mean(entries.map((e) => e.indirect))!);
    const totalAvg = round1(mean(entries.map((e) => e.total))!);

    let sweetSpotMinSets: number | null = null;
    let sweetSpotMaxSets: number | null = null;
    let progressionRateLowVol: number | null = null;
    let progressionRateMidVol: number | null = null;
    let progressionRateHighVol: number | null = null;
    let status: CoachMuscleVolumeCurveDTO['status'] = 'sin_datos';

    const withProg = entries.filter((e) => e.progPct !== null).sort((a, b) => a.total - b.total);
    if (entries.length >= 6 && withProg.length >= 6) {
      const third = Math.max(2, Math.floor(withProg.length / 3));
      const lowBand = withProg.slice(0, third);
      const midBand = withProg.slice(third, Math.max(third + 1, withProg.length - third));
      const highBand = withProg.slice(Math.max(third + 1, withProg.length - third));

      const lowRate = mean(lowBand.map((e) => e.progPct!));
      const midRate = mean(midBand.map((e) => e.progPct!));
      const highRate = mean(highBand.map((e) => e.progPct!));

      progressionRateLowVol = lowRate !== null ? round2(lowRate) : null;
      progressionRateMidVol = midRate !== null ? round2(midRate) : null;
      progressionRateHighVol = highRate !== null ? round2(highRate) : null;

      const bands = [
        { band: lowBand, rate: lowRate },
        { band: midBand, rate: midRate },
        { band: highBand, rate: highRate },
      ].filter((b): b is { band: typeof lowBand; rate: number } => b.band.length >= 2 && b.rate !== null);

      if (bands.length >= 2) {
        bands.sort((a, b) => b.rate - a.rate);
        const best = bands[0]!;
        const second = bands[1]!;
        if (best.rate > 0.5 && best.rate - second.rate >= 0.5) {
          sweetSpotMinSets = round1(Math.min(...best.band.map((e) => e.total)));
          sweetSpotMaxSets = round1(Math.max(...best.band.map((e) => e.total)));
          if (currentWeeklySets > 0) {
            if (currentWeeklySets < sweetSpotMinSets) status = 'infra_estimulo';
            else if (currentWeeklySets > sweetSpotMaxSets) status = 'sobre_volumen';
            else status = 'optimo';
          }
        }
      }
    }

    const label = MUSCLE_LABELS_V2[mg] ?? mg;
    let interpretation = `${label}: media de ${totalAvg} series/sem (${directAvg} directas + ${indirectAvg} indirectas a 0.5x).`;
    if (sweetSpotMinSets !== null && sweetSpotMaxSets !== null) {
      interpretation += ` Mejor progresión observada entre ${sweetSpotMinSets} y ${sweetSpotMaxSets} series/sem.`;
    }

    curves.push({
      muscleGroup: mg,
      label,
      weeksEvaluated: entries.length,
      directAvgWeeklySets: directAvg,
      indirectAvgWeeklySets: indirectAvg,
      totalAvgWeeklySets: totalAvg,
      currentWeeklySets,
      sweetSpotMinSets,
      sweetSpotMaxSets,
      progressionRateLowVol,
      progressionRateMidVol,
      progressionRateHighVol,
      status,
      interpretation,
    });
  }

  return curves.sort((a, b) => b.totalAvgWeeklySets - a.totalAvgWeeklySets);
}

function findLatestMetric(
  rows: BodyMetricRow[],
  getter: (b: BodyMetricRow) => number | null | undefined
): { value: number; dateIso: string } | null {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const v = getter(rows[i]!);
    if (v != null && Number.isFinite(v)) {
      return { value: round1(v), dateIso: rows[i]!.dateIso };
    }
  }
  return null;
}

function findMetricDelta30d(
  rows: BodyMetricRow[],
  latest: { value: number; dateIso: string } | null,
  getter: (b: BodyMetricRow) => number | null | undefined
): number | null {
  if (!latest) return null;
  const minIso = shiftDateIso(latest.dateIso, -45);
  const maxIso = shiftDateIso(latest.dateIso, -20);
  const targetIso = shiftDateIso(latest.dateIso, -30);

  const candidates = rows
    .filter((b) => {
      const v = getter(b);
      return v != null && Number.isFinite(v) && b.dateIso >= minIso && b.dateIso <= maxIso;
    })
    .map((b) => ({
      val: getter(b)!,
      dist: daysDistanceIso(b.dateIso, targetIso),
    }))
    .sort((a, b) => a.dist - b.dist);

  if (candidates.length === 0) return null;
  return round1(latest.value - candidates[0]!.val);
}

export function computeBodyPerimetersAndEnergy(params: {
  bodyMetrics: BodyMetricRow[];
  workouts: WorkoutLogRow[];
  rangeEnd: string;
  emaWeightKg: number | null;
  weeklyRateKg: number | null;
  avgTotalCaloriesKcal: number | null;
}): CoachBodyPerimetersSummaryDTO {
  const sortedBody = [...params.bodyMetrics]
    .filter((b) => b.dateIso <= params.rangeEnd)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  const latestWaist = findLatestMetric(sortedBody, (b) => b.waistCm);
  const latestChest = findLatestMetric(sortedBody, (b) => b.chestCm);
  const latestHip = findLatestMetric(sortedBody, (b) => b.hipCm);
  const latestArm = findLatestMetric(sortedBody, (b) => b.armCm);
  const latestThigh = findLatestMetric(sortedBody, (b) => b.thighCm);
  const latestMuscle = findLatestMetric(sortedBody, (b) => b.muscleMassKg);

  const dates = [
    latestWaist?.dateIso,
    latestChest?.dateIso,
    latestHip?.dateIso,
    latestArm?.dateIso,
    latestThigh?.dateIso,
    latestMuscle?.dateIso,
  ].filter((d): d is string => Boolean(d));
  const latestDateIso = dates.length > 0 ? dates.sort().at(-1)! : null;

  const implicitEnergyBalanceKcal =
    params.weeklyRateKg !== null ? Math.round((params.weeklyRateKg * 7700) / 7) : null;
  const implicitIntakeKcal =
    params.avgTotalCaloriesKcal !== null && implicitEnergyBalanceKcal !== null
      ? Math.round(params.avgTotalCaloriesKcal + implicitEnergyBalanceKcal)
      : null;

  // Relative strength over last 56 days using weight-based exercises (>= 2 sessions)
  const relativeStrengthTop: CoachRelativeStrengthItemDTO[] = [];
  if (params.emaWeightKg != null && params.emaWeightKg > 0) {
    const emaSeries = computeWeightEmaSeries(
      sortedBody
        .filter((b) => b.weightKg != null && Number.isFinite(b.weightKg) && b.weightKg > 0)
        .map((b) => ({ dateIso: b.dateIso, weightKg: b.weightKg! })),
      0.2
    );
    const emaByDate = new Map(emaSeries.map((e) => [e.dateIso, e.emaWeightKg]));
    const lookupBw = (dateIso: string): number => {
      const exact = emaByDate.get(dateIso);
      if (exact != null) return exact;
      const prior = [...emaSeries].reverse().find((e) => e.dateIso <= dateIso);
      return prior?.emaWeightKg ?? emaSeries[0]?.emaWeightKg ?? params.emaWeightKg!;
    };

    const start56 = shiftDateIso(params.rangeEnd, -55);
    const byEx = new Map<
      string,
      {
        name: string;
        sets: number;
        firstDateIso: string;
        latestDateIso: string;
        firstE1Rm: number;
        latestE1Rm: number;
        sessions: number;
      }
    >();
    const recentWorkouts = params.workouts
      .filter((w) => w.dateIso >= start56 && w.dateIso <= params.rangeEnd)
      .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

    for (const w of recentWorkouts) {
      const sessionBest = new Map<string, { name: string; e1Rm: number; sets: number }>();
      for (const s of w.sets) {
        if (!s.isCompleted || s.setType === 'warmup' || s.loadMode !== 'weight') continue;
        if (s.weightKg <= 0 || s.reps <= 0) continue;
        const e1Rm = computeEstimated1Rm(
          s.weightKg * getEquipmentLoadMultiplier(s.equipment),
          s.reps
        );
        const key = `${s.exerciseId}:${s.equipment ?? 'none'}`;
        const prev = sessionBest.get(key);
        if (!prev) {
          sessionBest.set(key, { name: s.exerciseName, e1Rm, sets: 1 });
        } else {
          prev.sets += 1;
          if (e1Rm > prev.e1Rm) prev.e1Rm = e1Rm;
        }
      }
      for (const [key, info] of sessionBest.entries()) {
        const cur = byEx.get(key);
        if (!cur) {
          byEx.set(key, {
            name: info.name,
            sets: info.sets,
            firstDateIso: w.dateIso,
            latestDateIso: w.dateIso,
            firstE1Rm: info.e1Rm,
            latestE1Rm: info.e1Rm,
            sessions: 1,
          });
        } else {
          cur.sets += info.sets;
          cur.latestDateIso = w.dateIso;
          cur.latestE1Rm = info.e1Rm;
          cur.sessions += 1;
        }
      }
    }

    const top = [...byEx.values()]
      .filter((e) => e.sessions >= 2)
      .sort((a, b) => b.sets - a.sets || b.latestE1Rm - a.latestE1Rm)
      .slice(0, 5);

    for (const ex of top) {
      const firstBw = lookupBw(ex.firstDateIso);
      const latestBw = lookupBw(ex.latestDateIso);
      const rawRatio = latestBw > 0 ? ex.latestE1Rm / latestBw : 0;
      const ratio = round2(rawRatio);
      const startRatio = firstBw > 0 ? ex.firstE1Rm / firstBw : 0;
      const deltaRatioPct =
        startRatio > 0 ? round1(((rawRatio - startRatio) / startRatio) * 100) : null;
      relativeStrengthTop.push({
        exerciseName: ex.name,
        e1RmKg: round1(ex.latestE1Rm),
        weightKg: round1(latestBw),
        ratio,
        deltaRatioPct,
      });
    }
  }

  return {
    latestDateIso,
    waistCm: latestWaist?.value ?? null,
    waistDelta30dCm: findMetricDelta30d(sortedBody, latestWaist, (b) => b.waistCm),
    chestCm: latestChest?.value ?? null,
    hipCm: latestHip?.value ?? null,
    armCm: latestArm?.value ?? null,
    thighCm: latestThigh?.value ?? null,
    muscleMassKg: latestMuscle?.value ?? null,
    muscleMassDelta30dKg: findMetricDelta30d(sortedBody, latestMuscle, (b) => b.muscleMassKg),
    implicitEnergyBalanceKcal,
    implicitIntakeKcal,
    relativeStrengthTop,
  };
}

export function computeSessionQualitySummary(params: {
  workouts: WorkoutLogRow[];
  rangeStart: string;
  rangeEnd: string;
}): CoachSessionQualityDTO {
  const start60 = shiftDateIso(params.rangeEnd, -59);
  const load60 = params.workouts
    .filter((w) => {
      if (w.dateIso < start60 || w.dateIso > params.rangeEnd) return false;
      const kind =
        w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
      return kind === 'strength' || kind === 'indoor_climbing' || w.sets.some((s) => s.isCompleted);
    })
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  const repDrops: number[] = [];
  const rirDrops: number[] = [];
  const cardiacEffs: Array<{ dateIso: string; eff: number }> = [];

  for (const w of load60) {
    const eff = w.sets.filter((s) => s.isCompleted && s.setType !== 'warmup');
    const fatigue = computeIntraSetFatigue(eff);
    if (fatigue.repDropPct !== null) repDrops.push(fatigue.repDropPct);
    if (fatigue.rirDrop !== null) rirDrops.push(fatigue.rirDrop);

    const kind =
      w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
    const load = computeWorkoutLoadScore(w, kind);
    if (load > 0 && w.avgHrBpm != null && w.avgHrBpm > 0) {
      cardiacEffs.push({ dateIso: w.dateIso, eff: round2(load / w.avgHrBpm) });
    }
  }

  let cardiacEfficiencyTrendPct: number | null = null;
  if (cardiacEffs.length >= 4) {
    const mid = Math.floor(cardiacEffs.length / 2);
    const olderMean = mean(cardiacEffs.slice(0, mid).map((c) => c.eff));
    const newerMean = mean(cardiacEffs.slice(mid).map((c) => c.eff));
    if (olderMean !== null && newerMean !== null && olderMean > 0) {
      cardiacEfficiencyTrendPct = round1(((newerMean - olderMean) / olderMean) * 100);
    }
  }

  const sessionsWithNotesCount = params.workouts.filter(
    (w) =>
      w.dateIso >= params.rangeStart &&
      w.dateIso <= params.rangeEnd &&
      Boolean(w.notes && w.notes.trim().length > 0)
  ).length;

  return {
    avgIntraSetRepDropPct: repDrops.length > 0 ? round1(mean(repDrops)!) : null,
    avgIntraSetRirDrop: rirDrops.length > 0 ? round2(mean(rirDrops)!) : null,
    avgCardiacEfficiency:
      cardiacEffs.length > 0 ? round2(mean(cardiacEffs.map((c) => c.eff))!) : null,
    cardiacEfficiencyTrendPct,
    sessionsWithNotesCount,
  };
}
