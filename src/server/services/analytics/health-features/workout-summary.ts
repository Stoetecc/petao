import { clamp, mean, median, round1, round2 } from '../../../../shared/math.js';
import {
  computeAgeYears,
  computeBmi,
  computeBmrKcal,
  computeEstimatedMaxHrBpm,
  computeLeanMassAndFfmi,
  computeWeightEmaSeries,
} from '../../../../shared/body-metrics.js';
import type {
  BiologicalSex,
  ClimbingColorId,
  CoachPostPeriodWakeupDTO,
  CoachReadinessDTO,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  MuscleSubgroup,
  WorkoutActivityKind,
  WorkoutHrZonesDTO,
  WorkoutPerceivedDifficulty,
  WorkoutSetType,
} from '../../../../shared/types.js';
import {
  classifyWorkoutActivity,
  computeAssistedPerformanceScore,
  computeEffectiveSetVolumeKg,
  computeEstimated1Rm,
  computeRirAdjustedEstimated1Rm,
  RIR_ADJUST_CAP,
} from '../../fitness.js';
import { shiftDateIso } from '../../../utils/time.js';

import {
  buildComparisonMetric,
  daysBetweenInclusive,
  extractClockHHMM,
  extractNumbers,
  filterRange,
  getMondayOfWeekIso,
  getPeriodRange,
  getPreviousPeriodStarts,
  ROBUST_Z_MIN_SCALE,
  spearmanRho,
  stdDev,
  computeRobustZScore,
} from './stats.js';
import type {
  CoachGoals,
  CoachPeriod,
  ComparisonMetric,
  HealthDailyRow,
  WorkoutLogRow,
  WorkoutSetRow,
} from './types.js';

export interface AggregatedExerciseInWorkout {
  key: string;
  exerciseId: number;
  name: string;
  muscleGroup: MuscleGroup;
  equipment: ExerciseEquipment | null;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  effectiveSets: number;
  totalReps: number;
  bestWeightKg: number | null;
  bestReps: number;
  bestLoadLabel: string | null;
  estimated1RmKg: number | null;
  rirAdjusted1RmKg: number | null;
  hasExplicitRir: boolean;
  capacityScore: number | null;
  volumeKg: number | null;
  avgRir: number | null;
  prCount: number;
}

export interface ComputedWorkoutSummary {
  raw: WorkoutLogRow;
  activityKind: WorkoutActivityKind;
  effectiveSets: number;
  volumeKg: number;
  prCount: number;
  failureSetsCount: number;
  rirValues: number[];
  muscleGroups: string[];
  hasLinkedTelemetry: boolean;
  exercises: AggregatedExerciseInWorkout[];
}

export function computeSetCapacityScore(params: {
  loadMode: WorkoutSetRow['loadMode'];
  weightKg: number;
  reps: number;
  rir?: number | null;
  setType?: WorkoutSetRow['setType'];
}): number {
  const { loadMode, weightKg, reps, rir, setType } = params;
  if (!Number.isFinite(reps) || reps <= 0) return 0;
  const effectiveRir =
    setType === 'failure'
      ? 0
      : rir != null && Number.isFinite(rir)
        ? clamp(rir, 0, RIR_ADJUST_CAP)
        : 0;
  if (loadMode === 'assisted') {
    const assistVal = Number.isFinite(weightKg) ? Math.max(0, round1(weightKg)) : 0;
    return computeAssistedPerformanceScore(assistVal, reps + effectiveRir);
  }
  if (loadMode === 'weight') {
    if (!Number.isFinite(weightKg) || weightKg <= 0) return 0;
    return computeRirAdjustedEstimated1Rm(weightKg, reps, effectiveRir);
  }
  if (loadMode === 'custom_number') {
    return Number.isFinite(weightKg) && weightKg > 0 ? weightKg : 0;
  }
  return reps + effectiveRir;
}

export function summarizeWorkout(w: WorkoutLogRow): ComputedWorkoutSummary {
  const completed = w.sets.filter((s) => s.isCompleted);
  const effective = completed.filter((s) => s.setType !== 'warmup');
  const volumeKg = round1(
    effective.reduce(
      (acc, s) =>
        acc +
        computeEffectiveSetVolumeKg(s.loadMode, s.weightKg, s.reps, s.equipment, s.exerciseName),
      0
    )
  );
  const completedRoutes = (w.climbingRoutes ?? []).filter((r) => r.isCompleted);
  const prCount = completed.filter((s) => s.isPr).length + completedRoutes.filter((r) => r.isPr).length;
  const failureSetsCount = effective.filter((s) => s.setType === 'failure').length;
  const rirValues = effective
    .map((s) => s.rir)
    .filter((r): r is number => r != null && Number.isFinite(r));
  const muscleGroups = Array.from(new Set(effective.map((s) => s.muscleGroup)));

  const byEx = new Map<string, WorkoutSetRow[]>();
  for (const s of effective) {
    const key = `${s.exerciseId}::${s.equipment ?? ''}`;
    const arr = byEx.get(key);
    if (arr) arr.push(s);
    else byEx.set(key, [s]);
  }

  const exercises: AggregatedExerciseInWorkout[] = [];
  for (const [key, sets] of byEx.entries()) {
    const first = sets[0]!;
    let totalReps = 0;
    let bestWeight = first.loadMode === 'assisted' ? Number.POSITIVE_INFINITY : 0;
    let bestReps = 0;
    let bestLoadLabel: string | null = null;
    let best1Rm = 0;
    let bestRirAdj1Rm = 0;
    let bestCapacity = 0;
    let exVolume = 0;
    let exPrs = 0;
    const exRirs: number[] = [];

    let bestAssistedSetWeight = Number.POSITIVE_INFINITY;
    let bestAssistedSetReps = 0;

    for (const s of sets) {
      totalReps += s.reps;
      const effectiveRir =
        s.setType === 'failure'
          ? 0
          : s.rir != null && Number.isFinite(s.rir)
            ? clamp(s.rir, 0, RIR_ADJUST_CAP)
            : 0;
      const setCap = computeSetCapacityScore({
        loadMode: s.loadMode,
        weightKg: s.weightKg,
        reps: s.reps,
        rir: s.rir,
        setType: s.setType,
      });
      if (s.loadMode === 'assisted') {
        const assistVal = Math.max(0, round1(s.weightKg));
        if (
          setCap > bestCapacity ||
          (setCap === bestCapacity && assistVal < bestAssistedSetWeight) ||
          (setCap === bestCapacity && assistVal === bestAssistedSetWeight && s.reps > bestAssistedSetReps)
        ) {
          bestCapacity = setCap;
          bestAssistedSetWeight = assistVal;
          bestAssistedSetReps = s.reps;
        }
      } else {
        if (s.reps > bestReps) {
          bestReps = s.reps;
          if (s.loadMode === 'options' && s.loadLabel) {
            bestLoadLabel = s.loadLabel;
          }
        }
        if ((s.loadMode === 'weight' || s.loadMode === 'custom_number') && s.weightKg > bestWeight) {
          bestWeight = round1(s.weightKg);
        }
        if (s.loadMode === 'weight') {
          exVolume += computeEffectiveSetVolumeKg(
            s.loadMode,
            s.weightKg,
            s.reps,
            s.equipment,
            s.exerciseName
          );
          const est = computeEstimated1Rm(s.weightKg, s.reps);
          if (est > best1Rm) best1Rm = est;
          const adj = computeRirAdjustedEstimated1Rm(s.weightKg, s.reps, effectiveRir);
          if (adj > bestRirAdj1Rm) bestRirAdj1Rm = adj;
        }
        if (setCap > bestCapacity) bestCapacity = setCap;
      }
      if (s.isPr) exPrs += 1;
      if (s.rir != null && Number.isFinite(s.rir)) exRirs.push(s.rir);
    }

    if (first.loadMode === 'assisted') {
      bestWeight = bestAssistedSetWeight;
      bestReps = bestAssistedSetReps;
    }

    exercises.push({
      key,
      exerciseId: first.exerciseId,
      name: first.exerciseName,
      muscleGroup: first.muscleGroup,
      equipment: first.equipment,
      loadMode: first.loadMode,
      loadUnit: first.loadUnit,
      effectiveSets: sets.length,
      totalReps: round1(totalReps),
      bestWeightKg:
        first.loadMode === 'assisted'
          ? (Number.isFinite(bestWeight) ? bestWeight : null)
          : first.loadMode === 'weight' || first.loadMode === 'custom_number'
            ? bestWeight
            : null,
      bestReps: round1(bestReps),
      bestLoadLabel: first.loadMode === 'options' ? bestLoadLabel : null,
      estimated1RmKg: first.loadMode === 'weight' ? round1(best1Rm) : null,
      rirAdjusted1RmKg: first.loadMode === 'weight' ? round1(bestRirAdj1Rm) : null,
      hasExplicitRir: sets.some(
        (s) => s.setType === 'failure' || (s.rir != null && Number.isFinite(s.rir))
      ),
      capacityScore: bestCapacity > 0 ? round1(bestCapacity) : null,
      volumeKg: first.loadMode === 'weight' ? round1(exVolume) : null,
      avgRir: exRirs.length > 0 ? round1(mean(exRirs)!) : null,
      prCount: exPrs,
    });
  }

  const hasLinkedTelemetry =
    w.linkedSource === 'google_health' ||
    w.avgHrBpm != null ||
    w.caloriesKcal != null ||
    w.activeZoneMinutes != null;

  const activityKind =
    (w.climbingRoutes?.length ?? 0) > 0
      ? 'indoor_climbing'
      : (w.activityKind ??
          classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name));

  return {
    raw: w,
    activityKind,
    effectiveSets: effective.length,
    volumeKg,
    prCount,
    failureSetsCount,
    rirValues,
    muscleGroups,
    hasLinkedTelemetry,
    exercises,
  };
}

export function buildWorkoutSumComparisonMetric(params: {
  period: CoachPeriod;
  rangeStart: string;
  workouts: ComputedWorkoutSummary[];
  firstWorkoutDateIso: string;
  getter: (w: ComputedWorkoutSummary) => number;
  roundFn?: (n: number) => number;
}): ComparisonMetric {
  const roundFn = params.roundFn ?? Math.round;
  const curRange = getPeriodRange(params.period, params.rangeStart);
  const sumInRange = (startIso: string, endIso: string): number =>
    params.workouts
      .filter((w) => w.raw.dateIso >= startIso && w.raw.dateIso <= endIso)
      .reduce((acc, w) => acc + params.getter(w), 0);

  const current = roundFn(sumInRange(curRange.rangeStart, curRange.rangeEnd));
  const hasPreviousBaseline = params.firstWorkoutDateIso <= curRange.prevRangeEnd;
  const previous = hasPreviousBaseline
    ? roundFn(sumInRange(curRange.prevRangeStart, curRange.prevRangeEnd))
    : null;

  const prevStarts = getPreviousPeriodStarts(params.period, params.rangeStart, 4);
  const prevPeriodSums: number[] = [];
  for (const pStart of prevStarts) {
    const pr = getPeriodRange(params.period, pStart);
    if (params.firstWorkoutDateIso <= pr.rangeEnd) {
      prevPeriodSums.push(sumInRange(pr.rangeStart, pr.rangeEnd));
    }
  }
  const avg4pRaw = mean(prevPeriodSums);
  const avg4p = avg4pRaw !== null ? roundFn(avg4pRaw) : null;

  let delta: number | null = null;
  let deltaPct: number | null = null;
  if (previous !== null) {
    delta = roundFn(current - previous);
    if (Math.abs(previous) > 1e-6) {
      deltaPct = round1(((current - previous) / Math.abs(previous)) * 100);
    }
  }

  return {
    current,
    previous,
    delta,
    deltaPct,
    avg4p,
    flags: [],
  };
}

import {
  computeUnifiedReadiness,
  computeUnifiedReadinessBreakdown,
} from '../readiness.js';

export interface ReadinessBreakdown {
  base: number;
  hrvDeltaPts: number;
  rhrDeltaPts: number;
  sleepDebtPenaltyPts: number;
  strainPenaltyPts: number;
}

export function computeReadinessBreakdown(params: {
  hrvZ: number | null;
  rhrZ: number | null;
  sleepDebt7dMin: number | null;
  respiratoryZ?: number | null;
  skinTempDeltaC?: number | null;
  spo2AvgPct?: number | null;
}): ReadinessBreakdown {
  const bd = computeUnifiedReadinessBreakdown(params);
  return {
    base: bd.base,
    hrvDeltaPts: bd.hrvDeltaPts,
    rhrDeltaPts: bd.rhrDeltaPts,
    sleepDebtPenaltyPts: bd.sleepDebtPenaltyPts,
    strainPenaltyPts: bd.strainPenaltyPts,
  };
}

export function computeReadinessFromScores(params: {
  hrvZ: number | null;
  rhrZ: number | null;
  sleepDebt7dMin: number | null;
  respiratoryZ?: number | null;
  skinTempDeltaC?: number | null;
  spo2AvgPct?: number | null;
}): CoachReadinessDTO {
  return computeUnifiedReadiness(params);
}

export function buildPostPeriodWakeup(params: {
  dailyLogs: HealthDailyRow[];
  nextDayIso: string;
  goals: CoachGoals;
}): CoachPostPeriodWakeupDTO | undefined {
  const nextRow = params.dailyLogs.find((r) => r.dateIso === params.nextDayIso);
  if (!nextRow || nextRow.sleepMinutes == null || nextRow.sleepMinutes <= 0) {
    return undefined;
  }

  const logsUpToNext = [...params.dailyLogs]
    .filter((r) => r.dateIso <= params.nextDayIso)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  const w7 = filterRange(logsUpToNext, shiftDateIso(params.nextDayIso, -6), params.nextDayIso);
  const w30 = filterRange(
    logsUpToNext,
    shiftDateIso(params.nextDayIso, -30),
    shiftDateIso(params.nextDayIso, -1)
  );

  const sleep7dVals = extractNumbers(w7, (r) =>
    r.sleepMinutes != null && r.sleepMinutes > 0 ? r.sleepMinutes : null
  );
  const sleepDebt7dRaw =
    sleep7dVals.length >= 3
      ? sleep7dVals.reduce((acc, mins) => acc + (params.goals.sleepMinutes - mins), 0)
      : null;
  const sleepDebt7dMin = sleepDebt7dRaw !== null ? Math.round(Math.max(0, sleepDebt7dRaw)) : null;

  const hrv30dVals = extractNumbers(w30, (r) => r.hrvMs);
  const rhr30dVals = extractNumbers(w30, (r) => r.restingHrBpm);
  const hrvCurrent = nextRow.hrvMs != null ? round1(nextRow.hrvMs) : null;
  const rhrCurrent = nextRow.restingHrBpm != null ? Math.round(nextRow.restingHrBpm) : null;

  const hrvBaseRaw = mean(hrv30dVals);
  const rhrBaseRaw = mean(rhr30dVals);
  const hrvBaseline30d = hrvBaseRaw !== null ? round1(hrvBaseRaw) : null;
  const rhrBaseline30d = rhrBaseRaw !== null ? round1(rhrBaseRaw) : null;

  const hrvZ = computeRobustZScore(hrvCurrent, hrv30dVals);
  const rhrZ = computeRobustZScore(rhrCurrent, rhr30dVals, ROBUST_Z_MIN_SCALE.rhrBpm);

  const resp30dVals = extractNumbers(w30, (r) => r.respiratoryRateBrpm ?? null);
  const respCurrent = nextRow.respiratoryRateBrpm != null ? round1(nextRow.respiratoryRateBrpm) : null;
  const respZ = computeRobustZScore(
    respCurrent,
    resp30dVals,
    ROBUST_Z_MIN_SCALE.respiratoryRateBrpm
  );
  const skinTempDeltaC =
    nextRow.skinTempDeviationC != null ? round2(nextRow.skinTempDeviationC) : null;

  const asleep = nextRow.sleepMinutes;
  const deepMinutes = nextRow.sleepDeepMinutes != null ? Math.round(nextRow.sleepDeepMinutes) : null;
  const remMinutes = nextRow.sleepRemMinutes != null ? Math.round(nextRow.sleepRemMinutes) : null;
  const lightMinutes = nextRow.sleepLightMinutes != null ? Math.round(nextRow.sleepLightMinutes) : null;
  const awakeMinutes = nextRow.sleepAwakeMinutes != null ? Math.round(nextRow.sleepAwakeMinutes) : null;

  return {
    dateIso: params.nextDayIso,
    sleepMinutes: Math.round(asleep),
    goalSleepMinutes: params.goals.sleepMinutes,
    deltaGoalMin: Math.round(asleep - params.goals.sleepMinutes),
    deepMinutes,
    remMinutes,
    lightMinutes,
    awakeMinutes,
    deepPct: deepMinutes != null ? round1((deepMinutes / asleep) * 100) : null,
    remPct: remMinutes != null ? round1((remMinutes / asleep) * 100) : null,
    awakePct:
      awakeMinutes != null && asleep + awakeMinutes > 0
        ? round1((awakeMinutes / (asleep + awakeMinutes)) * 100)
        : null,
    bedtimeClock: extractClockHHMM(nextRow.sleepStartAt),
    waketimeClock: extractClockHHMM(nextRow.sleepEndAt),
    sleepSessions: nextRow.sleepSessions ?? null,
    hrvMs: hrvCurrent,
    hrvBaseline30d,
    hrvDeltaBaselineMs:
      hrvCurrent !== null && hrvBaseline30d !== null ? round1(hrvCurrent - hrvBaseline30d) : null,
    restingHrBpm: rhrCurrent,
    rhrBaseline30d,
    rhrDeltaBaselineBpm:
      rhrCurrent !== null && rhrBaseline30d !== null ? round1(rhrCurrent - rhrBaseline30d) : null,
    sleepDebt7dMin,
    readiness: computeReadinessFromScores({
      hrvZ,
      rhrZ,
      sleepDebt7dMin,
      respiratoryZ: respZ,
      skinTempDeltaC,
      spo2AvgPct: nextRow.spo2AvgPct ?? null,
    }),
  };
}

