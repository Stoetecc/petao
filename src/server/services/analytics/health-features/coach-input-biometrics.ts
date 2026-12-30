import { mean, median, round1, round2 } from '../../../../shared/math.js';
import {
  computeAgeYears,
  computeBmi,
  computeBmrKcal,
  computeEstimatedMaxHrBpm,
  computeLeanMassAndFfmi,
  computeRobustWeeklyWeightRateKg,
  computeWeightEmaSeries,
} from '../../../../shared/body-metrics.js';
import type { CoachReadinessDTO } from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import {
  buildComparisonMetric,
  buildRecoveryMetricStats,
  computeBedtimeMinutesShifted,
  computeCircularMeanMinutes,
  computeClockStats,
  daysBetweenInclusive,
  extractNumbers,
  filterRange,
  getMondayOfWeekIso,
  getPreviousPeriodStarts,
  isMainSleepDay,
  isWeekendIso,
  ROBUST_Z_MIN_SCALE,
  spearmanRho,
  stdDev,
} from './stats.js';
import { computeReadinessBreakdown, computeReadinessFromScores } from './workout-summary.js';
import type {
  BodyMetricRow,
  CoachGoals,
  CoachInput,
  CoachPeriod,
  CoachProfileInput,
  CorrelationInsight,
  HealthDailyRow,
} from './types.js';

export interface CoachBiometricsResult {
  profileSummary: CoachInput['profile'];
  dataQuality: CoachInput['dataQuality'];
  readiness: CoachReadinessDTO;
  recovery: CoachInput['recovery'];
  sleep: CoachInput['sleep'];
  activity: CoachInput['activity'];
  body: CoachInput['body'];
  emaHistory: Array<{ dateIso: string; ema: number }>;
  correlations: CorrelationInsight[];
}

export function buildCoachBiometrics(params: {
  period: CoachPeriod;
  range: { rangeStart: string; rangeEnd: string; daysCount: number };
  effectiveRangeEnd: string;
  maxDataDate: string;
  elapsedDays: number;
  isEntirePeriodFuture: boolean;
  isProvisionalOpenDay?: boolean;
  sortedLogs: HealthDailyRow[];
  periodRows: HealthDailyRow[];
  window7dRows: HealthDailyRow[];
  window28dRows: HealthDailyRow[];
  window30dRows: HealthDailyRow[];
  window90dRows: HealthDailyRow[];
  bodyMetrics: BodyMetricRow[];
  goals: CoachGoals;
  profile?: CoachProfileInput;
}): CoachBiometricsResult {
  const {
    period,
    range,
    effectiveRangeEnd,
    maxDataDate,
    elapsedDays,
    isEntirePeriodFuture,
    sortedLogs,
    periodRows,
    window7dRows,
    window28dRows,
    window30dRows,
    window90dRows,
    goals,
  } = params;
  const { rangeStart } = range;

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
    minScale: ROBUST_Z_MIN_SCALE.hrvMs,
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
  const sleepDebt7dSum =
    sleep7dVals.length >= 3
      ? sleep7dVals.reduce((acc, mins) => acc + (goals.sleepMinutes - mins), 0)
      : null;
  const sleepDebt7dRaw =
    sleepDebt7dSum !== null
      ? sleep7dVals.length < 7
        ? (sleepDebt7dSum * 7) / sleep7dVals.length
        : sleepDebt7dSum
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
  const suppressIncompleteDayActivityWorst = Boolean(params.isProvisionalOpenDay);
  const stepsComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => r.steps,
    roundFn: Math.round,
    suppressWorstFlag: suppressIncompleteDayActivityWorst,
  });
  const activeMinComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => r.activeMinutes,
    roundFn: Math.round,
    suppressWorstFlag: suppressIncompleteDayActivityWorst,
  });
  const activeCalComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => r.activeCaloriesKcal,
    roundFn: Math.round,
    suppressWorstFlag: suppressIncompleteDayActivityWorst,
  });
  const totalCalComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => r.totalCaloriesKcal,
    roundFn: Math.round,
    suppressWorstFlag: suppressIncompleteDayActivityWorst,
  });
  const distanceComp = buildComparisonMetric({
    period,
    rangeStart,
    allRows: sortedLogs,
    getter: (r) => (r.distanceMeters != null ? r.distanceMeters / 1000 : null),
    roundFn: round1,
    suppressWorstFlag: suppressIncompleteDayActivityWorst,
  });

  const chronic21dRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, shiftDateIso(effectiveRangeEnd, -27), shiftDateIso(effectiveRangeEnd, -7));
  const acute7Vals = extractNumbers(window7dRows, (r) => r.activeMinutes);
  const chronic21Vals = extractNumbers(chronic21dRows, (r) => r.activeMinutes);
  const chronic21DaysWithData = chronic21Vals.length;
  const totalDaysWithData28 = acute7Vals.length + chronic21DaysWithData;
  const acute7Sum = acute7Vals.reduce((acc, v) => acc + v, 0);
  const chronic21Sum = chronic21Vals.reduce((acc, v) => acc + v, 0);
  const acute7dAvgMin = acute7Vals.length >= 3 ? round1(acute7Sum / 7) : null;
  const chronicDenom = totalDaysWithData28 >= 28 ? 21 : chronic21DaysWithData;
  const chronic28dAvgMin =
    chronic21DaysWithData >= 14 && chronicDenom > 0
      ? round1(chronic21Sum / chronicDenom)
      : null;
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

  const restDays = suppressIncompleteDayActivityWorst
    ? 0
    : periodRows.filter(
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

  const weeklyRateKg: number | null = computeRobustWeeklyWeightRateKg(emaSeries, {
    anchorDateIso: maxDataDate,
    windowDays: 28,
    minSpanDays: 12,
    minPoints: 3,
  });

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


  return {
    profileSummary,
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
        avgBedtime: bedtime7d.avgClock,
        avgWaketime: waketime7d.avgClock,
        bedtimeStdMin: bedtime7d.stdMin,
        waketimeStdMin: waketime7d.stdMin,
        durationStdMin: durationStd7d !== null ? Math.round(durationStd7d) : null,
      },
      weekdayAvgMin,
      weekendAvgMin,
      weekendDeltaMin,
      napDays,
      ...(period === 'day'
        ? { periodSleepSessions: periodRows[0]?.sleepSessions ?? null }
        : {}),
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
    emaHistory,
    correlations,
  };
}
