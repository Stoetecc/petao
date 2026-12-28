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
import { classifyWorkoutActivity, computeEffectiveSetVolumeKg, computeEstimated1Rm } from '../../fitness.js';
import { shiftDateIso } from '../../../utils/time.js';

import {
  buildComparisonMetric,
  buildRecoveryMetricStats,
  computeBedtimeMinutesShifted,
  computeCircularMeanMinutes,
  computeClockStats,
  computeRobustZScore,
  daysBetweenInclusive,
  extractClockHHMM,
  extractNumbers,
  filterRange,
  getMondayOfWeekIso,
  getPeriodRange,
  getPreviousPeriodStarts,
  isMainSleepDay,
  isWeekendIso,
  ROBUST_Z_MIN_SCALE,
  spearmanRho,
  stdDev,
} from './stats.js';
import type { DailyCheckinRow } from '../correlations.js';
import {
  buildMonthExerciseTrends,
  classifyDayExerciseTrend,
} from '../exercise-trends.js';
import {
  buildPostPeriodWakeup,
  buildWorkoutSumComparisonMetric,
  computeReadinessBreakdown,
  computeReadinessFromScores,
  summarizeWorkout,
  type AggregatedExerciseInWorkout,
  type ComputedWorkoutSummary,
} from './workout-summary.js';
import type {
  BodyMetricRow,
  CoachChildSummary,
  CoachGoals,
  CoachInput,
  CoachLinkedTelemetrySummary,
  CoachOpenHypothesisContext,
  CoachPeriod,
  CoachPreviousDaySummary,
  CoachProfileInput,
  CoachRecentDayPoint,
  CoachTrainingDaySession,
  CoachTrainingDeloadWeek,
  CoachTrainingExerciseDayItem,
  CoachTrainingExerciseTrend,
  CoachTrainingInput,
  CoachTrainingLastWorkout,
  CoachTrainingMuscleGroupMonthItem,
  CoachTrainingMuscleGroupWeekItem,
  CoachTrainingSessionBrief,
  CoachTrainingTopProgression,
  CoachWeekSummaryPoint,
  CorrelationInsight,
  HealthDailyRow,
  WorkoutLogRow,
} from './types.js';

export function buildCoachInput(params: {
  period: CoachPeriod;
  rangeStart: string;
  dailyLogs: HealthDailyRow[];
  bodyMetrics: BodyMetricRow[];
  workouts?: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  goals: CoachGoals;
  profile?: CoachProfileInput;
  previousDaySummary?: CoachPreviousDaySummary;
  hierarchyContext?: CoachChildSummary[];
  openHypotheses?: CoachOpenHypothesisContext[];
  postPeriodWakeup?: CoachPostPeriodWakeupDTO;
  todayIso?: string;
}): CoachInput {
  const { period, rangeStart, goals } = params;
  const range = getPeriodRange(period, rangeStart);
  const isEntirePeriodFuture = Boolean(params.todayIso && range.rangeStart > params.todayIso);
  const maxDataDate =
    params.todayIso && params.todayIso < range.rangeEnd ? params.todayIso : range.rangeEnd;
  const effectiveRangeEnd =
    params.todayIso && range.rangeEnd > params.todayIso && !isEntirePeriodFuture
      ? params.todayIso
      : range.rangeEnd;

  const elapsedDays = isEntirePeriodFuture
    ? 0
    : daysBetweenInclusive(range.rangeStart, effectiveRangeEnd);

  const sortedLogs = [...params.dailyLogs]
    .filter((r) => r.dateIso <= maxDataDate)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  const periodRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, range.rangeStart, effectiveRangeEnd);
  const window7dRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, shiftDateIso(effectiveRangeEnd, -6), effectiveRangeEnd);
  const window28dRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, shiftDateIso(effectiveRangeEnd, -27), effectiveRangeEnd);
  const window30dRows = isEntirePeriodFuture
    ? []
    : period === 'day'
      ? filterRange(sortedLogs, shiftDateIso(effectiveRangeEnd, -30), shiftDateIso(effectiveRangeEnd, -1))
      : filterRange(sortedLogs, shiftDateIso(effectiveRangeEnd, -29), effectiveRangeEnd);
  const window90dRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, shiftDateIso(effectiveRangeEnd, -89), effectiveRangeEnd);

  // Data quality
  const metricDefs: Array<[string, (r: HealthDailyRow) => unknown]> = [
    ['steps', (r) => r.steps],
    ['activeMinutes', (r) => r.activeMinutes],
    ['activeCaloriesKcal', (r) => r.activeCaloriesKcal],
    ['sleepMinutes', (r) => r.sleepMinutes],
    ['sleepTiming', (r) => r.sleepStartAt],
    ['restingHrBpm', (r) => r.restingHrBpm],
    ['hrvMs', (r) => r.hrvMs],
    ['respiratoryRateBrpm', (r) => r.respiratoryRateBrpm],
    ['skinTempDeviationC', (r) => r.skinTempDeviationC],
    ['spo2AvgPct', (r) => r.spo2AvgPct],
  ];
  const coverageByMetric: Record<string, number> = {};
  const lowCoverageMetrics: string[] = [];
  for (const [name, getter] of metricDefs) {
    const count = periodRows.filter((r) => getter(r) != null).length;
    const cov = elapsedDays > 0 ? round2(count / elapsedDays) : 0;
    coverageByMetric[name] = cov;
    if (cov < 0.6) lowCoverageMetrics.push(name);
  }
  const daysWithAnyData = periodRows.filter(
    (r) =>
      r.steps != null ||
      r.activeMinutes != null ||
      r.sleepMinutes != null ||
      r.restingHrBpm != null ||
      r.hrvMs != null ||
      r.spo2AvgPct != null ||
      r.respiratoryRateBrpm != null ||
      r.skinTempDeviationC != null
  ).length;

  // Recovery
  const hrvStats = buildRecoveryMetricStats({
    period,
    rangeStart,
    allRows: sortedLogs,
    window7dRows,
    window30dRows,
    getter: (r) => r.hrvMs,
    roundFn: round1,
  });
  const rhrStats = buildRecoveryMetricStats({
    period,
    rangeStart,
    allRows: sortedLogs,
    window7dRows,
    window30dRows,
    getter: (r) => r.restingHrBpm,
    roundFn: Math.round,
    avgRoundFn: round1,
    lowerIsBetter: true,
    minScale: ROBUST_Z_MIN_SCALE.rhrBpm,
  });
  const spo2Stats = buildRecoveryMetricStats({
    period,
    rangeStart,
    allRows: sortedLogs,
    window7dRows,
    window30dRows,
    getter: (r) => r.spo2AvgPct ?? null,
    roundFn: round1,
    avgRoundFn: round1,
  });
  if (spo2Stats.current !== null && spo2Stats.current < 94) {
    spo2Stats.flags.push('low_spo2');
  }

  const respStats = buildRecoveryMetricStats({
    period,
    rangeStart,
    allRows: sortedLogs,
    window7dRows,
    window30dRows,
    getter: (r) => r.respiratoryRateBrpm ?? null,
    roundFn: round1,
    avgRoundFn: round1,
    lowerIsBetter: true,
    minScale: ROBUST_Z_MIN_SCALE.respiratoryRateBrpm,
  });
  if (respStats.zScore30d !== null && respStats.zScore30d >= 2) {
    respStats.flags.push('possible_illness_or_stress');
  }

  const skinTempStats = buildRecoveryMetricStats({
    period,
    rangeStart,
    allRows: sortedLogs,
    window7dRows,
    window30dRows,
    getter: (r) => r.skinTempDeviationC ?? null,
    roundFn: round2,
    avgRoundFn: round2,
    lowerIsBetter: true,
  });
  if (skinTempStats.current !== null && skinTempStats.current >= 0.5) {
    skinTempStats.flags.push('possible_illness_or_stress');
  }

  const hrvComp = hrvStats;
  const rhrComp = rhrStats;
  const hrvZ30d = hrvStats.zScore30d;
  const rhrZ30d = rhrStats.zScore30d;

  // Sleep
  const sleepComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => (r.sleepMinutes != null && r.sleepMinutes > 0 ? r.sleepMinutes : null),
    roundFn: Math.round,
    goalTarget: goals.sleepMinutes,
  });

  const stageRows = periodRows.filter((r) => r.sleepMinutes != null && r.sleepMinutes > 0);
  const deepPcts: number[] = [];
  const remPcts: number[] = [];
  const awakePcts: number[] = [];
  for (const r of stageRows) {
    const asleep = r.sleepMinutes!;
    if (r.sleepDeepMinutes != null) deepPcts.push((r.sleepDeepMinutes / asleep) * 100);
    if (r.sleepRemMinutes != null) remPcts.push((r.sleepRemMinutes / asleep) * 100);
    if (r.sleepAwakeMinutes != null) {
      awakePcts.push((r.sleepAwakeMinutes / (asleep + r.sleepAwakeMinutes)) * 100);
    }
  }

  const sleep7dVals = extractNumbers(window7dRows, (r) =>
    r.sleepMinutes != null && r.sleepMinutes > 0 ? r.sleepMinutes : null
  );
  const sleepDebt7dRaw =
    sleep7dVals.length >= 3
      ? sleep7dVals.reduce((acc, mins) => acc + (goals.sleepMinutes - mins), 0)
      : null;
  const sleepDebt7dMin = sleepDebt7dRaw !== null ? Math.round(Math.max(0, sleepDebt7dRaw)) : null;

  const periodSleepVals = extractNumbers(periodRows, (r) =>
    r.sleepMinutes != null && r.sleepMinutes > 0 ? r.sleepMinutes : null
  );
  const avgDeltaGoalMin =
    periodSleepVals.length > 0 ? Math.round(mean(periodSleepVals)! - goals.sleepMinutes) : null;

  const periodMainSleepRows = periodRows.filter(isMainSleepDay);
  const window7dMainSleepRows = window7dRows.filter(isMainSleepDay);

  const bedtimePeriod = computeClockStats(
    periodMainSleepRows.map((r) => r.sleepStartAt),
    12
  );
  const waketimePeriod = computeClockStats(
    periodMainSleepRows.map((r) => r.sleepEndAt),
    4
  );
  const durationStdPeriod = stdDev(periodSleepVals);

  const bedtime7d = computeClockStats(
    window7dMainSleepRows.map((r) => r.sleepStartAt),
    12
  );
  const waketime7d = computeClockStats(
    window7dMainSleepRows.map((r) => r.sleepEndAt),
    4
  );
  const durationStd7d = stdDev(sleep7dVals);

  const weekdaySleep = extractNumbers(
    periodRows.filter((r) => !isWeekendIso(r.dateIso)),
    (r) => (r.sleepMinutes != null && r.sleepMinutes > 0 ? r.sleepMinutes : null)
  );
  const weekendSleep = extractNumbers(
    periodRows.filter((r) => isWeekendIso(r.dateIso)),
    (r) => (r.sleepMinutes != null && r.sleepMinutes > 0 ? r.sleepMinutes : null)
  );
  const weekdayAvgMin = weekdaySleep.length > 0 ? Math.round(mean(weekdaySleep)!) : null;
  const weekendAvgMin = weekendSleep.length > 0 ? Math.round(mean(weekendSleep)!) : null;
  const weekendDeltaMin =
    weekdayAvgMin !== null && weekendAvgMin !== null ? weekendAvgMin - weekdayAvgMin : null;

  const napDays = periodRows.filter((r) => (r.sleepSessions ?? 0) > 1).length;

  // Readiness (homemade 0..100) — requiere datos biométricos propios del periodo
  const hasPeriodBiometrics = periodRows.some(
    (r) =>
      r.hrvMs != null ||
      r.restingHrBpm != null ||
      (r.sleepMinutes != null && r.sleepMinutes > 0) ||
      r.spo2AvgPct != null ||
      r.respiratoryRateBrpm != null ||
      r.skinTempDeviationC != null
  );
  const readiness =
    !isEntirePeriodFuture && hasPeriodBiometrics
      ? computeReadinessFromScores({
          hrvZ: hrvZ30d,
          rhrZ: rhrZ30d,
          sleepDebt7dMin,
          respiratoryZ: respStats.zScore30d,
          skinTempDeltaC: skinTempStats.current,
          spo2AvgPct: spo2Stats.current,
        })
      : {
          score: null,
          label: 'sin_datos' as const,
          components: {
            hrvZ: null,
            rhrZ: null,
            sleepDebt7dMin: null,
          },
        };

  // Activity & Load
  const stepsComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => r.steps,
    roundFn: Math.round,
  });
  const activeMinComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => r.activeMinutes,
    roundFn: Math.round,
  });
  const activeCalComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => r.activeCaloriesKcal,
    roundFn: Math.round,
  });
  const totalCalComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => r.totalCaloriesKcal,
    roundFn: Math.round,
  });
  const distanceComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => (r.distanceMeters != null ? r.distanceMeters / 1000 : null),
    roundFn: round1,
  });

  const acute7Vals = extractNumbers(window7dRows, (r) => r.activeMinutes);
  const chronic28Vals = extractNumbers(window28dRows, (r) => r.activeMinutes);
  const acute7dAvgMin = acute7Vals.length >= 3 ? round1(mean(acute7Vals)!) : null;
  const chronic28dAvgMin = chronic28Vals.length >= 7 ? round1(mean(chronic28Vals)!) : null;
  const acwrRatio =
    acute7dAvgMin !== null && chronic28dAvgMin !== null && chronic28dAvgMin > 0
      ? round2(acute7dAvgMin / chronic28dAvgMin)
      : null;

  // Weekly steps goal progress & weekly streak
  const weekStartIso = getMondayOfWeekIso(effectiveRangeEnd);
  const weekToDateRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, weekStartIso, effectiveRangeEnd);
  const weekToDateSteps = weekToDateRows.reduce((acc, r) => acc + (r.steps ?? 0), 0);
  const daysElapsedInWeek = isEntirePeriodFuture
    ? 0
    : daysBetweenInclusive(weekStartIso, effectiveRangeEnd);
  const daysRemainingInWeek = Math.max(0, 7 - daysElapsedInWeek);
  const pctComplete =
    goals.stepsWeekly > 0 ? round1((weekToDateSteps / goals.stepsWeekly) * 100) : 0;
  const neededPerRemainingDay =
    daysRemainingInWeek > 0
      ? Math.max(0, Math.ceil((goals.stepsWeekly - weekToDateSteps) / daysRemainingInWeek))
      : null;

  let monthExtra:
    | {
        periodTotalSteps: number;
        proportionalGoalSteps: number;
        weeksMetCount: number;
        completedWeeksCount: number;
      }
    | undefined;

  if (period === 'month') {
    const periodTotalSteps = periodRows.reduce((acc, r) => acc + (r.steps ?? 0), 0);
    const proportionalGoalSteps = Math.round((goals.stepsWeekly * elapsedDays) / 7);
    let completedWeeksCount = 0;
    let weeksMetCount = 0;
    if (!isEntirePeriodFuture) {
      let cursorMon = getMondayOfWeekIso(range.rangeStart);
      while (cursorMon <= effectiveRangeEnd) {
        const cursorSun = shiftDateIso(cursorMon, 6);
        if (cursorMon >= range.rangeStart && cursorSun <= effectiveRangeEnd) {
          const wRows = filterRange(sortedLogs, cursorMon, cursorSun);
          if (wRows.some((r) => r.steps != null)) {
            completedWeeksCount += 1;
            const wSteps = wRows.reduce((acc, r) => acc + (r.steps ?? 0), 0);
            if (wSteps >= goals.stepsWeekly) {
              weeksMetCount += 1;
            }
          }
        }
        cursorMon = shiftDateIso(cursorMon, 7);
      }
    }
    monthExtra = {
      periodTotalSteps,
      proportionalGoalSteps,
      weeksMetCount,
      completedWeeksCount,
    };
    if (
      periodRows.some((r) => r.steps != null) &&
      periodTotalSteps >= proportionalGoalSteps &&
      !stepsComp.flags.includes('goal_met')
    ) {
      stepsComp.flags.push('goal_met');
    }
  } else if (
    period === 'week' &&
    weekToDateRows.some((r) => r.steps != null) &&
    weekToDateSteps >= goals.stepsWeekly &&
    !stepsComp.flags.includes('goal_met')
  ) {
    stepsComp.flags.push('goal_met');
  }

  const currentWeekEnd = shiftDateIso(weekStartIso, 6);
  let streakWeekStart =
    currentWeekEnd <= maxDataDate ? weekStartIso : shiftDateIso(weekStartIso, -7);
  let stepsWeeklyGoalStreakWeeks = 0;
  for (let i = 0; i < 104; i += 1) {
    const wEnd = shiftDateIso(streakWeekStart, 6);
    const wRows = filterRange(sortedLogs, streakWeekStart, wEnd);
    const hasSteps = wRows.some((r) => r.steps != null);
    const total = wRows.reduce((acc, r) => acc + (r.steps ?? 0), 0);
    if (hasSteps && total >= goals.stepsWeekly) {
      stepsWeeklyGoalStreakWeeks += 1;
      streakWeekStart = shiftDateIso(streakWeekStart, -7);
    } else {
      break;
    }
  }

  const restDays = periodRows.filter(
    (r) =>
      (r.activeMinutes != null || r.steps != null) &&
      (r.activeMinutes ?? 0) < 15 &&
      (r.steps ?? 0) < 4000
  ).length;

  // Body composition
  const sortedBody = [...params.bodyMetrics]
    .filter((b) => b.dateIso <= maxDataDate)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  const weightPoints = sortedBody.filter(
    (b): b is { dateIso: string; weightKg: number; bodyFatPct: number | null } =>
      b.weightKg != null && Number.isFinite(b.weightKg)
  );

  const emaSeries = computeWeightEmaSeries(
    weightPoints.map((pt) => ({ dateIso: pt.dateIso, weightKg: pt.weightKg })),
    0.2
  );
  const emaHistory: Array<{ dateIso: string; ema: number }> = emaSeries.map((pt) => ({
    dateIso: pt.dateIso,
    ema: pt.emaWeightKg,
  }));
  const emaWeightKg: number | null =
    emaHistory.length > 0 ? emaHistory[emaHistory.length - 1]!.ema : null;

  let weeklyRateKg: number | null = null;
  if (emaHistory.length >= 2) {
    const latestEma = emaHistory[emaHistory.length - 1]!;
    const refTarget = shiftDateIso(latestEma.dateIso, -7);
    const olderCandidates = emaHistory.filter((e) => e.dateIso <= refTarget);
    const ref = olderCandidates.length > 0 ? olderCandidates[olderCandidates.length - 1]! : emaHistory[0]!;
    const daysDiff = Math.max(1, daysBetweenInclusive(ref.dateIso, latestEma.dateIso) - 1);
    if (daysDiff >= 3) {
      weeklyRateKg = round2(((latestEma.ema - ref.ema) / daysDiff) * 7);
    }
  }

  const fatPoints = sortedBody.filter(
    (b): b is { dateIso: string; weightKg: number | null; bodyFatPct: number } =>
      b.bodyFatPct != null && Number.isFinite(b.bodyFatPct)
  );
  const latestWeight = weightPoints.length > 0 ? weightPoints[weightPoints.length - 1]! : null;
  const latestFat = fatPoints.length > 0 ? fatPoints[fatPoints.length - 1]! : null;
  const prevFat = fatPoints.length >= 2 ? fatPoints[fatPoints.length - 2]! : null;

  const periodBodyCount = sortedBody.filter(
    (b) => b.dateIso >= range.rangeStart && b.dateIso <= range.rangeEnd
  ).length;

  // Personal profile & derived body/metabolic metrics
  const rawBirthDate = params.profile?.birthDateIso ?? null;
  const rawSex = params.profile?.sex ?? null;
  const rawHeightCm =
    params.profile?.heightCm != null &&
    Number.isFinite(params.profile.heightCm) &&
    params.profile.heightCm >= 80 &&
    params.profile.heightCm <= 250
      ? round1(params.profile.heightCm)
      : null;

  const hasAnyProfile = rawBirthDate != null || rawSex != null || rawHeightCm != null;
  const ageYears = rawBirthDate ? computeAgeYears(rawBirthDate, range.rangeEnd) : null;
  const estimatedMaxHrBpm = ageYears != null ? computeEstimatedMaxHrBpm(ageYears) : null;

  const effectiveWeightKg =
    emaWeightKg !== null
      ? round1(emaWeightKg)
      : latestWeight
        ? round1(latestWeight.weightKg)
        : null;

  const bmi =
    rawHeightCm !== null && effectiveWeightKg !== null
      ? computeBmi(effectiveWeightKg, rawHeightCm)
      : null;
  const goalBmi =
    rawHeightCm !== null && goals.weightKg != null
      ? computeBmi(goals.weightKg, rawHeightCm)
      : null;
  const leanStats =
    rawHeightCm !== null && effectiveWeightKg !== null && latestFat !== null
      ? computeLeanMassAndFfmi(effectiveWeightKg, latestFat.bodyFatPct, rawHeightCm)
      : null;
  const bmrKcal =
    effectiveWeightKg !== null &&
    rawHeightCm !== null &&
    ageYears !== null &&
    rawSex !== null
      ? computeBmrKcal({
          weightKg: effectiveWeightKg,
          heightCm: rawHeightCm,
          ageYears,
          sex: rawSex,
        })
      : null;

  const profileSummary = hasAnyProfile
    ? {
        ageYears,
        sex: rawSex,
        heightCm: rawHeightCm,
        bmrKcal,
        estimatedMaxHrBpm,
      }
    : undefined;

  // Lagged Spearman correlations (D -> D+1) over up to 90 days
  const bedtimeCenter90 = computeCircularMeanMinutes(
    window90dRows.filter(isMainSleepDay).map((r) => r.sleepStartAt)
  );
  const corrSpecs: Array<{
    id: string;
    label: string;
    metricA: string;
    metricB: string;
    lagDays: 0 | 1;
    getA: (r: HealthDailyRow) => number | null;
    getB: (r: HealthDailyRow) => number | null;
  }> = [
    {
      id: 'load_to_hrv',
      label: 'Minutos activos (D) vs HRV (D+1)',
      metricA: 'activeMinutes',
      metricB: 'hrvMs',
      lagDays: 1,
      getA: (r) => r.activeMinutes,
      getB: (r) => r.hrvMs,
    },
    {
      id: 'load_to_rhr',
      label: 'Minutos activos (D) vs FC reposo (D+1)',
      metricA: 'activeMinutes',
      metricB: 'restingHrBpm',
      lagDays: 1,
      getA: (r) => r.activeMinutes,
      getB: (r) => r.restingHrBpm,
    },
    {
      id: 'deep_sleep_to_rhr',
      label: 'Sueño profundo vs FC reposo (mismo día)',
      metricA: 'sleepDeepMinutes',
      metricB: 'restingHrBpm',
      lagDays: 0,
      getA: (r) => r.sleepDeepMinutes,
      getB: (r) => r.restingHrBpm,
    },
    {
      id: 'steps_to_sleep',
      label: 'Pasos (D) vs duración sueño (D+1)',
      metricA: 'steps',
      metricB: 'sleepMinutes',
      lagDays: 1,
      getA: (r) => r.steps,
      getB: (r) => r.sleepMinutes,
    },
    {
      id: 'bedtime_to_hrv',
      label: 'Hora de acostarse vs HRV (mismo día)',
      metricA: 'sleepStartAt',
      metricB: 'hrvMs',
      lagDays: 0,
      getA: (r) =>
        isMainSleepDay(r) ? computeBedtimeMinutesShifted(r.sleepStartAt, bedtimeCenter90) : null,
      getB: (r) => r.hrvMs,
    },
  ];

  const byDate90 = new Map(window90dRows.map((r) => [r.dateIso, r]));
  const correlations: CorrelationInsight[] = [];
  for (const spec of corrSpecs) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const rowA of window90dRows) {
      const targetIso = spec.lagDays === 0 ? rowA.dateIso : shiftDateIso(rowA.dateIso, spec.lagDays);
      const rowB = byDate90.get(targetIso);
      if (!rowB) continue;
      const a = spec.getA(rowA);
      const b = spec.getB(rowB);
      if (a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b)) {
        xs.push(a);
        ys.push(b);
      }
    }
    if (xs.length >= 14) {
      const rho = spearmanRho(xs, ys);
      if (rho !== null && Math.abs(rho) >= 0.3) {
        correlations.push({
          id: spec.id,
          label: spec.label,
          metricA: spec.metricA,
          metricB: spec.metricB,
          lagDays: spec.lagDays,
          n: xs.length,
          rho,
        });
      }
    }
  }

  // Workouts (manual app sessions + linked Google Health telemetry for legacy CoachInput)
  const sortedWorkouts = [...(params.workouts ?? [])]
    .filter((w) => (!w.source || w.source === 'manual') && w.dateIso <= maxDataDate)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso) || a.startedAt - b.startedAt || a.id - b.id)
    .map(summarizeWorkout);

  const workoutsByDate = new Map<string, ComputedWorkoutSummary[]>();
  for (const w of sortedWorkouts) {
    const arr = workoutsByDate.get(w.raw.dateIso);
    if (arr) arr.push(w);
    else workoutsByDate.set(w.raw.dateIso, [w]);
  }

  const getDayWorkoutBadge = (dateIso: string) => {
    const list = workoutsByDate.get(dateIso);
    if (!list || list.length === 0) return undefined;
    return {
      workoutName: list.map((w) => w.raw.name).join(' + '),
      workoutSets: list.reduce((acc, w) => acc + w.effectiveSets, 0),
      preWorkout: list.some((w) => w.raw.preWorkout),
    };
  };

  let weeksSummary: CoachWeekSummaryPoint[] | undefined;
  if (period === 'month') {
    weeksSummary = [];
    if (!isEntirePeriodFuture) {
      let cursorMon = getMondayOfWeekIso(range.rangeStart);
      while (cursorMon <= effectiveRangeEnd) {
        const cursorSun = shiftDateIso(cursorMon, 6);
        const wStart = cursorMon < range.rangeStart ? range.rangeStart : cursorMon;
        const wEnd = cursorSun > effectiveRangeEnd ? effectiveRangeEnd : cursorSun;
      const wLogs = filterRange(periodRows, wStart, wEnd);
      const wSleep = extractNumbers(wLogs, (r) =>
        r.sleepMinutes != null && r.sleepMinutes > 0 ? r.sleepMinutes : null
      );
      const wSteps = extractNumbers(wLogs, (r) => r.steps);
      const wActive = extractNumbers(wLogs, (r) => r.activeMinutes);
      const wRhr = extractNumbers(wLogs, (r) => r.restingHrBpm);
      const wHrv = extractNumbers(wLogs, (r) => r.hrvMs);
      const wEmaPoints = emaHistory.filter((e) => e.dateIso >= wStart && e.dateIso <= wEnd);
      const wLastEma = wEmaPoints.length > 0 ? wEmaPoints[wEmaPoints.length - 1]!.ema : null;

      const wWorkouts = sortedWorkouts.filter(
        (w) => w.raw.dateIso >= wStart && w.raw.dateIso <= wEnd
      );

      weeksSummary.push({
        weekStartIso: wStart,
        weekEndIso: wEnd,
        daysCount: daysBetweenInclusive(wStart, wEnd),
        avgSleepMin: wSleep.length > 0 ? Math.round(mean(wSleep)!) : null,
        avgSteps: wSteps.length > 0 ? Math.round(mean(wSteps)!) : null,
        totalSteps: wSteps.reduce((acc, v) => acc + v, 0),
        avgActiveMin: wActive.length > 0 ? Math.round(mean(wActive)!) : null,
        avgRhr: wRhr.length > 0 ? Math.round(mean(wRhr)!) : null,
        avgHrv: wHrv.length > 0 ? round1(mean(wHrv)!) : null,
        weightEmaKg: wLastEma !== null ? round1(wLastEma) : null,
        workoutsCount: wWorkouts.length,
        effectiveSets: wWorkouts.reduce((acc, w) => acc + w.effectiveSets, 0),
        volumeKg: round1(wWorkouts.reduce((acc, w) => acc + w.volumeKg, 0)),
        prCount: wWorkouts.reduce((acc, w) => acc + w.prCount, 0),
      });

      cursorMon = shiftDateIso(cursorMon, 7);
      }
    }
  }

  let training: CoachTrainingInput | undefined;
  if (sortedWorkouts.length > 0) {
    const firstWorkoutDateIso = sortedWorkouts[0]!.raw.dateIso;
    const periodWorkouts = sortedWorkouts.filter(
      (w) => w.raw.dateIso >= range.rangeStart && w.raw.dateIso <= range.rangeEnd
    );
    const prevPeriodWorkouts = sortedWorkouts.filter(
      (w) => w.raw.dateIso >= range.prevRangeStart && w.raw.dateIso <= range.prevRangeEnd
    );

    const workoutsCountComp = buildWorkoutSumComparisonMetric({
      period,
      rangeStart: range.rangeStart,
      workouts: sortedWorkouts,
      firstWorkoutDateIso,
      getter: () => 1,
      roundFn: Math.round,
    });
    const effectiveSetsComp = buildWorkoutSumComparisonMetric({
      period,
      rangeStart: range.rangeStart,
      workouts: sortedWorkouts,
      firstWorkoutDateIso,
      getter: (w) => w.effectiveSets,
      roundFn: Math.round,
    });
    const volumeKgComp = buildWorkoutSumComparisonMetric({
      period,
      rangeStart: range.rangeStart,
      workouts: sortedWorkouts,
      firstWorkoutDateIso,
      getter: (w) => w.volumeKg,
      roundFn: round1,
    });
    const durationMinComp = buildWorkoutSumComparisonMetric({
      period,
      rangeStart: range.rangeStart,
      workouts: sortedWorkouts,
      firstWorkoutDateIso,
      getter: (w) => w.raw.durationMinutes,
      roundFn: Math.round,
    });
    const prCountComp = buildWorkoutSumComparisonMetric({
      period,
      rangeStart: range.rangeStart,
      workouts: sortedWorkouts,
      firstWorkoutDateIso,
      getter: (w) => w.prCount,
      roundFn: Math.round,
    });

    const periodRirs = periodWorkouts.flatMap((w) => w.rirValues);
    const linkedPeriodWorkouts = periodWorkouts.filter((w) => w.hasLinkedTelemetry);
    const linkedHrs = linkedPeriodWorkouts
      .map((w) => w.raw.avgHrBpm)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const linkedCals = linkedPeriodWorkouts
      .map((w) => w.raw.caloriesKcal)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const linkedZoneMins = linkedPeriodWorkouts
      .map((w) => w.raw.activeZoneMinutes)
      .filter((v): v is number => v != null && Number.isFinite(v));

    const linkedTelemetry: CoachLinkedTelemetrySummary | undefined =
      linkedPeriodWorkouts.length > 0
        ? {
            linkedSessionsCount: linkedPeriodWorkouts.length,
            avgHrBpm: linkedHrs.length > 0 ? Math.round(mean(linkedHrs)!) : null,
            avgCaloriesKcal: linkedCals.length > 0 ? Math.round(mean(linkedCals)!) : null,
            avgActiveZoneMinutes:
              linkedZoneMins.length > 0 ? Math.round(mean(linkedZoneMins)!) : null,
          }
        : undefined;

    const latestW = sortedWorkouts[sortedWorkouts.length - 1]!;
    const daysSinceLastWorkout = Math.max(
      0,
      daysBetweenInclusive(latestW.raw.dateIso, maxDataDate) - 1
    );
    const lastWorkout: CoachTrainingLastWorkout = {
      dateIso: latestW.raw.dateIso,
      name: latestW.raw.name,
      muscleGroups: latestW.muscleGroups,
      effectiveSets: latestW.effectiveSets,
      volumeKg: latestW.volumeKg,
      preWorkout: latestW.raw.preWorkout,
    };

    const findLastExerciseBefore = (
      key: string,
      beforeDateIso: string,
      beforeStartedAt?: number
    ): { dateIso: string; ex: AggregatedExerciseInWorkout } | null => {
      for (let i = sortedWorkouts.length - 1; i >= 0; i -= 1) {
        const cand = sortedWorkouts[i]!;
        if (cand.raw.dateIso > beforeDateIso) continue;
        if (
          cand.raw.dateIso === beforeDateIso &&
          (beforeStartedAt === undefined || cand.raw.startedAt >= beforeStartedAt)
        ) {
          continue;
        }
        const match = cand.exercises.find((e) => e.key === key);
        if (match) return { dateIso: cand.raw.dateIso, ex: match };
      }
      return null;
    };

    let sessions: CoachTrainingDaySession[] | undefined;
    let sessionsBrief: CoachTrainingSessionBrief[] | undefined;
    let setsByMuscleGroup:
      | CoachTrainingMuscleGroupWeekItem[]
      | CoachTrainingMuscleGroupMonthItem[]
      | undefined;
    let topProgressions: CoachTrainingTopProgression[] | undefined;
    let weeklyConsistency: CoachTrainingInput['weeklyConsistency'] | undefined;
    let deloadOrDropWeeks: CoachTrainingDeloadWeek[] | undefined;
    let exerciseTrends: CoachTrainingExerciseTrend[] | undefined;

    if (period === 'day') {
      sessions = periodWorkouts.map((w) => ({
        name: w.raw.name,
        routineName: w.raw.routineName,
        durationMin: w.raw.durationMinutes,
        preWorkout: w.raw.preWorkout,
        effectiveSets: w.effectiveSets,
        volumeKg: w.volumeKg,
        prCount: w.prCount,
        ...(w.hasLinkedTelemetry
          ? {
              avgHrBpm: w.raw.avgHrBpm,
              caloriesKcal: w.raw.caloriesKcal,
              activeZoneMinutes: w.raw.activeZoneMinutes,
            }
          : {}),
        exercises: w.exercises.map((ex) => {
          const prev = findLastExerciseBefore(ex.key, w.raw.dateIso, w.raw.startedAt);
          const prevEx = prev?.ex ?? null;
          const delta1RmKg =
            ex.estimated1RmKg != null && prevEx?.estimated1RmKg != null
              ? round1(ex.estimated1RmKg - prevEx.estimated1RmKg)
              : null;
          const delta1RmPct =
            delta1RmKg != null && prevEx?.estimated1RmKg != null && prevEx.estimated1RmKg > 0
              ? round1((delta1RmKg / prevEx.estimated1RmKg) * 100)
              : null;
          const deltaVolumeKg =
            ex.volumeKg != null && prevEx?.volumeKg != null
              ? round1(ex.volumeKg - prevEx.volumeKg)
              : null;
          const deltaReps = prevEx ? round1(ex.bestReps - prevEx.bestReps) : null;
          const trendStatus = classifyDayExerciseTrend({
            allSortedWorkouts: sortedWorkouts,
            exerciseKey: ex.key,
            workoutDateIso: w.raw.dateIso,
            workoutStartedAt: w.raw.startedAt,
            dailyCheckins: params.dailyCheckins,
          });

          return {
            name: ex.name,
            muscleGroup: ex.muscleGroup,
            equipment: ex.equipment,
            loadMode: ex.loadMode,
            loadUnit: ex.loadUnit,
            effectiveSets: ex.effectiveSets,
            totalReps: ex.totalReps,
            bestWeightKg: ex.bestWeightKg,
            bestReps: ex.bestReps,
            bestLoadLabel: ex.bestLoadLabel,
            estimated1RmKg: ex.estimated1RmKg,
            volumeKg: ex.volumeKg,
            avgRir: ex.avgRir,
            prCount: ex.prCount,
            prevDateIso: prev?.dateIso ?? null,
            prevBestWeightKg: prevEx?.bestWeightKg ?? null,
            prevBestReps: prevEx?.bestReps ?? null,
            prevEstimated1RmKg: prevEx?.estimated1RmKg ?? null,
            delta1RmKg,
            delta1RmPct,
            deltaVolumeKg,
            deltaReps,
            trendStatus,
          };
        }),
      }));
    } else if (period === 'week') {
      sessionsBrief = periodWorkouts.map((w) => ({
        dateIso: w.raw.dateIso,
        name: w.raw.name,
        durationMin: w.raw.durationMinutes,
        effectiveSets: w.effectiveSets,
        volumeKg: w.volumeKg,
        prCount: w.prCount,
        preWorkout: w.raw.preWorkout,
        muscleGroups: w.muscleGroups,
        ...(w.hasLinkedTelemetry
          ? {
              avgHrBpm: w.raw.avgHrBpm,
              caloriesKcal: w.raw.caloriesKcal,
              activeZoneMinutes: w.raw.activeZoneMinutes,
            }
          : {}),
      }));

      const curGroups = new Map<string, number>();
      for (const w of periodWorkouts) {
        for (const ex of w.exercises) {
          curGroups.set(ex.muscleGroup, (curGroups.get(ex.muscleGroup) ?? 0) + ex.effectiveSets);
        }
      }
      const prevGroups = new Map<string, number>();
      for (const w of prevPeriodWorkouts) {
        for (const ex of w.exercises) {
          prevGroups.set(ex.muscleGroup, (prevGroups.get(ex.muscleGroup) ?? 0) + ex.effectiveSets);
        }
      }
      const allGroupKeys = new Set([...curGroups.keys(), ...prevGroups.keys()]);
      setsByMuscleGroup = [...allGroupKeys]
        .map((mg) => {
          const sets = curGroups.get(mg) ?? 0;
          const previousSets = prevGroups.get(mg) ?? 0;
          return {
            muscleGroup: mg,
            sets,
            previousSets,
            deltaSets: sets - previousSets,
          };
        })
        .sort((a, b) => b.sets - a.sets || Math.abs(b.deltaSets) - Math.abs(a.deltaSets));

      const weekExBest = new Map<
        string,
        {
          ex: AggregatedExerciseInWorkout;
          prCount: number;
          best1RmKg: number | null;
          bestReps: number;
        }
      >();
      for (const w of periodWorkouts) {
        for (const ex of w.exercises) {
          const cur = weekExBest.get(ex.key);
          if (!cur) {
            weekExBest.set(ex.key, {
              ex,
              prCount: ex.prCount,
              best1RmKg: ex.estimated1RmKg,
              bestReps: ex.bestReps,
            });
          } else {
            cur.prCount += ex.prCount;
            if (
              ex.estimated1RmKg != null &&
              (cur.best1RmKg == null || ex.estimated1RmKg > cur.best1RmKg)
            ) {
              cur.best1RmKg = ex.estimated1RmKg;
            }
            if (ex.bestReps > cur.bestReps) {
              cur.bestReps = ex.bestReps;
            }
          }
        }
      }

      const progressions: Array<CoachTrainingTopProgression & { rank: number }> = [];
      for (const [key, item] of weekExBest.entries()) {
        const prev = findLastExerciseBefore(key, range.rangeStart);
        if (!prev && item.prCount === 0) continue;
        const prev1RmKg = prev?.ex.estimated1RmKg ?? null;
        const delta1RmKg =
          item.best1RmKg != null && prev1RmKg != null ? round1(item.best1RmKg - prev1RmKg) : null;
        const delta1RmPct =
          delta1RmKg != null && prev1RmKg != null && prev1RmKg > 0
            ? round1((delta1RmKg / prev1RmKg) * 100)
            : null;
        const prevBestReps = prev?.ex.bestReps ?? null;
        const deltaReps = prevBestReps != null ? round1(item.bestReps - prevBestReps) : null;
        const rank =
          item.prCount * 1000 +
          Math.abs(delta1RmPct ?? 0) * 10 +
          Math.abs(deltaReps ?? 0);
        progressions.push({
          name: item.ex.name,
          muscleGroup: item.ex.muscleGroup,
          equipment: item.ex.equipment,
          prCount: item.prCount,
          current1RmKg: item.best1RmKg,
          prev1RmKg,
          delta1RmKg,
          delta1RmPct,
          bestReps: item.bestReps,
          prevBestReps,
          deltaReps,
          rank,
        });
      }
      topProgressions = progressions
        .sort((a, b) => b.rank - a.rank)
        .slice(0, 6)
        .map(({ rank: _rank, ...rest }) => rest);
    } else if (period === 'month') {
      const weeksCountFactor = elapsedDays > 0 ? elapsedDays / 7 : 1;
      const curGroups = new Map<string, number>();
      for (const w of periodWorkouts) {
        for (const ex of w.exercises) {
          curGroups.set(ex.muscleGroup, (curGroups.get(ex.muscleGroup) ?? 0) + ex.effectiveSets);
        }
      }
      setsByMuscleGroup = [...curGroups.entries()]
        .map(([muscleGroup, sets]) => ({
          muscleGroup,
          sets,
          avgWeeklySets: elapsedDays > 0 ? round1(sets / weeksCountFactor) : 0,
        }))
        .sort((a, b) => b.sets - a.sets);

      const monthWeeks = weeksSummary ?? [];
      const activeWeeksCount = monthWeeks.filter((w) => w.workoutsCount > 0).length;
      const uniqueDates = Array.from(new Set(periodWorkouts.map((w) => w.raw.dateIso))).sort();
      let longestGapDays = 0;
      if (elapsedDays === 0) {
        longestGapDays = 0;
      } else if (uniqueDates.length === 0) {
        longestGapDays = elapsedDays;
      } else {
        longestGapDays = Math.max(0, daysBetweenInclusive(range.rangeStart, uniqueDates[0]!) - 1);
        for (let i = 1; i < uniqueDates.length; i += 1) {
          const gap = Math.max(0, daysBetweenInclusive(uniqueDates[i - 1]!, uniqueDates[i]!) - 2);
          if (gap > longestGapDays) longestGapDays = gap;
        }
        const tailGap = Math.max(
          0,
          daysBetweenInclusive(uniqueDates[uniqueDates.length - 1]!, effectiveRangeEnd) - 1
        );
        if (tailGap > longestGapDays) longestGapDays = tailGap;
      }

      weeklyConsistency = {
        activeWeeksCount,
        totalWeeksCount: monthWeeks.length,
        avgWorkoutsPerWeek: elapsedDays > 0 ? round1(periodWorkouts.length / weeksCountFactor) : 0,
        longestGapDays,
      };

      const substantialWeeks = monthWeeks.filter((w) => w.daysCount >= 4);
      const avgSubstantialSets = mean(substantialWeeks.map((w) => w.effectiveSets));
      deloadOrDropWeeks = substantialWeeks
        .filter(
          (w) =>
            w.workoutsCount === 0 ||
            (avgSubstantialSets !== null &&
              avgSubstantialSets > 0 &&
              w.effectiveSets <= avgSubstantialSets * 0.7)
        )
        .map((w) => ({
          weekStartIso: w.weekStartIso,
          workoutsCount: w.workoutsCount,
          effectiveSets: w.effectiveSets,
          volumeKg: w.volumeKg,
        }));

      exerciseTrends = buildMonthExerciseTrends({
        allSortedWorkouts: sortedWorkouts,
        periodWorkouts,
        rangeStart: range.rangeStart,
        dailyCheckins: params.dailyCheckins,
      });
    }

    training = {
      periodWorkoutsCount: periodWorkouts.length,
      workoutsCount: workoutsCountComp,
      effectiveSets: effectiveSetsComp,
      volumeKg: volumeKgComp,
      durationMin: durationMinComp,
      prCount: prCountComp,
      preWorkoutSessionsCount: periodWorkouts.filter((w) => w.raw.preWorkout).length,
      avgRir: periodRirs.length > 0 ? round1(mean(periodRirs)!) : null,
      failureSetsCount: periodWorkouts.reduce((acc, w) => acc + w.failureSetsCount, 0),
      ...(linkedTelemetry ? { linkedTelemetry } : {}),
      daysSinceLastWorkout,
      lastWorkout,
      ...(sessions ? { sessions } : {}),
      ...(sessionsBrief ? { sessionsBrief } : {}),
      ...(setsByMuscleGroup ? { setsByMuscleGroup } : {}),
      ...(topProgressions ? { topProgressions } : {}),
      ...(weeklyConsistency ? { weeklyConsistency } : {}),
      ...(deloadOrDropWeeks ? { deloadOrDropWeeks } : {}),
      ...(exerciseTrends ? { exerciseTrends } : {}),
    };
  }

  const recentDays: CoachRecentDayPoint[] | undefined =
    period === 'day'
      ? filterRange(sortedLogs, shiftDateIso(range.rangeStart, -3), range.rangeStart).map((r) => ({
          dateIso: r.dateIso,
          steps: r.steps,
          activeMin: r.activeMinutes,
          sleepMin: r.sleepMinutes,
          bedtime: extractClockHHMM(r.sleepStartAt),
          rhr: r.restingHrBpm,
          hrv: r.hrvMs != null ? round1(r.hrvMs) : null,
          ...(getDayWorkoutBadge(r.dateIso) ?? {}),
        }))
      : undefined;

  const daysSummary =
    period === 'week'
      ? periodRows.map((r) => ({
          dateIso: r.dateIso,
          steps: r.steps,
          activeMin: r.activeMinutes,
          sleepMin: r.sleepMinutes,
          rhr: r.restingHrBpm,
          hrv: r.hrvMs != null ? round1(r.hrvMs) : null,
          ...(getDayWorkoutBadge(r.dateIso) ?? {}),
        }))
      : undefined;

  const nextDayIso = shiftDateIso(range.rangeEnd, 1);
  const postPeriodWakeup =
    period === 'day' || (params.todayIso && nextDayIso > params.todayIso)
      ? undefined
      : buildPostPeriodWakeup({
          dailyLogs: params.todayIso
            ? params.dailyLogs.filter((r) => r.dateIso <= params.todayIso!)
            : params.dailyLogs,
          nextDayIso,
          goals,
        });

  return {
    period,
    rangeStart: range.rangeStart,
    rangeEnd: range.rangeEnd,
    daysCount: range.daysCount,
    goals,
    ...(profileSummary ? { profile: profileSummary } : {}),
    dataQuality: {
      daysWithAnyData,
      coverageByMetric,
      lowCoverageMetrics,
    },
    readiness,
    recovery: {
      hrvMs: hrvStats,
      restingHrBpm: rhrStats,
      spo2AvgPct: spo2Stats,
      respiratoryRateBrpm: respStats,
      skinTempDeviationC: skinTempStats,
    },
    sleep: {
      durationMin: sleepComp,
      deepPct: deepPcts.length > 0 ? round1(mean(deepPcts)!) : null,
      remPct: remPcts.length > 0 ? round1(mean(remPcts)!) : null,
      awakePct: awakePcts.length > 0 ? round1(mean(awakePcts)!) : null,
      debt7dMin: sleepDebt7dMin,
      avgDeltaGoalMin,
      avgBedtime: bedtimePeriod.avgClock,
      avgWaketime: waketimePeriod.avgClock,
      bedtimeStdMin: bedtimePeriod.stdMin,
      waketimeStdMin: waketimePeriod.stdMin,
      durationStdMin: durationStdPeriod !== null ? Math.round(durationStdPeriod) : null,
      regularity7d: {
        bedtimeStdMin: bedtime7d.stdMin,
        waketimeStdMin: waketime7d.stdMin,
        durationStdMin: durationStd7d !== null ? Math.round(durationStd7d) : null,
      },
      weekdayAvgMin,
      weekendAvgMin,
      weekendDeltaMin,
      napDays,
    },
    activity: {
      steps: stepsComp,
      activeMinutes: activeMinComp,
      activeCaloriesKcal: activeCalComp,
      totalCaloriesKcal: totalCalComp,
      distanceKm: distanceComp,
      acwr: {
        acute7dAvgMin,
        chronic28dAvgMin,
        ratio: acwrRatio,
      },
      stepsWeeklyProgress: {
        goalWeeklySteps: goals.stepsWeekly,
        weekStartIso,
        weekToDateSteps,
        daysElapsedInWeek,
        daysRemainingInWeek,
        pctComplete,
        neededPerRemainingDay,
        ...(monthExtra ?? {}),
      },
      stepsWeeklyGoalStreakWeeks,
      restDays,
    },
    body: {
      latestWeightKg: latestWeight ? round1(latestWeight.weightKg) : null,
      latestDateIso: latestWeight?.dateIso ?? null,
      emaWeightKg: emaWeightKg !== null ? round1(emaWeightKg) : null,
      weeklyRateKg,
      latestBodyFatPct: latestFat ? round1(latestFat.bodyFatPct) : null,
      bodyFatDeltaPct:
        latestFat && prevFat ? round1(latestFat.bodyFatPct - prevFat.bodyFatPct) : null,
      measurementsCount: periodBodyCount,
      goalWeightKg: goals.weightKg ?? null,
      ...(bmi !== null ? { bmi } : {}),
      ...(goalBmi !== null ? { goalBmi } : {}),
      ...(leanStats ? { leanMassKg: leanStats.leanMassKg, ffmi: leanStats.ffmi } : {}),
    },
    correlations,
    ...(recentDays?.length ? { recentDays } : {}),
    ...(params.previousDaySummary ? { previousDaySummary: params.previousDaySummary } : {}),
    ...(daysSummary ? { daysSummary } : {}),
    ...(weeksSummary?.length ? { weeksSummary } : {}),
    ...(training ? { training } : {}),
    ...(params.hierarchyContext?.length ? { hierarchyContext: params.hierarchyContext } : {}),
    ...(params.openHypotheses?.length ? { openHypotheses: params.openHypotheses } : {}),
    ...(postPeriodWakeup ? { postPeriodWakeup } : {}),
  };
}

