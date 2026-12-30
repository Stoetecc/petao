import { describe, expect, it } from 'vitest';
import {
  computeAgeYears,
  computeBmi,
  computeBmrKcal,
  computeEstimatedMaxHrBpm,
  computeLeanMassAndFfmi,
  isValidIsoCalendarDate,
} from '../src/shared/body-metrics.js';
import {
  buildCoachInput,
  buildCoachLlmDigest,
  buildCoachPresetsAnalytics,
  computeClockStats,
  computeConditionedComparisons,
  computeMultiLagCorrelations,
  computeReadinessBreakdown,
  computeRobustZScore,
  computeTrainingAcwr,
  detectCoachSignals,
  getPeriodRange,
  ROBUST_Z_MIN_SCALE,
  spearmanRho,
  type BodyMetricRow,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../src/server/services/analytics/index.js';
import { computeReadinessFromScores } from '../src/server/services/analytics/health-features.js';
import { shiftDateIso } from '../src/server/utils/time.js';

function makeRow(dateIso: string, overrides: Partial<HealthDailyRow> = {}): HealthDailyRow {
  return {
    dateIso,
    steps: null,
    distanceMeters: null,
    activeCaloriesKcal: null,
    totalCaloriesKcal: null,
    activeMinutes: null,
    sleepMinutes: null,
    sleepDeepMinutes: null,
    sleepRemMinutes: null,
    sleepLightMinutes: null,
    sleepAwakeMinutes: null,
    sleepStartAt: null,
    sleepEndAt: null,
    sleepSessions: null,
    restingHrBpm: null,
    hrvMs: null,
    ...overrides,
  };
}

describe('health-features deterministic layer', () => {
  it('computes period ranges for day, week, and month including leap-year February', () => {
    expect(getPeriodRange('day', '2026-12-08')).toEqual({
      rangeStart: '2026-12-08',
      rangeEnd: '2026-12-08',
      prevRangeStart: '2026-12-07',
      prevRangeEnd: '2026-12-07',
      daysCount: 1,
    });

    expect(getPeriodRange('week', '2026-11-30')).toEqual({
      rangeStart: '2026-11-30',
      rangeEnd: '2026-12-06',
      prevRangeStart: '2026-11-23',
      prevRangeEnd: '2026-11-29',
      daysCount: 7,
    });

    expect(getPeriodRange('month', '2024-02-01')).toEqual({
      rangeStart: '2024-02-01',
      rangeEnd: '2024-02-29',
      prevRangeStart: '2024-01-01',
      prevRangeEnd: '2024-01-31',
      daysCount: 29,
    });
  });

  it('handles MAD = 0 safely in computeRobustZScore', () => {
    // Majority identical values -> MAD is 0, falls back to stdDev or 0 without NaN/Infinity (minSamples=5)
    expect(computeRobustZScore(55, [50, 50, 50, 50, 52])).toBeGreaterThan(0);
    expect(computeRobustZScore(50, [50, 50, 50, 50, 50])).toBe(0);
    expect(computeRobustZScore(50, [50, 50, 50, 50])).toBeNull();
    expect(computeRobustZScore(50, [50, 50])).toBeNull();
  });

  it('handles midnight-crossing sleep regularity without wrapping error', () => {
    // 2026-11-30 (Mon) to 2026-12-06 (Sun)
    const bedtimes = [
      '2026-11-29T23:50:00',
      '2026-11-30T00:10:00',
      '2026-12-01T23:50:00',
      '2026-12-02T00:10:00',
      '2026-12-03T23:50:00',
      '2026-12-04T00:10:00',
      '2026-12-05T00:00:00',
    ];
    const logs: HealthDailyRow[] = bedtimes.map((bt, idx) => {
      const dateIso = shiftDateIso('2026-11-30', idx);
      return makeRow(dateIso, {
        sleepMinutes: 450,
        sleepStartAt: bt,
        sleepEndAt: `${dateIso}T07:30:00`,
        sleepSessions: idx === 5 ? 2 : 1,
      });
    });

    const input = buildCoachInput({
      period: 'week',
      rangeStart: '2026-11-30',
      dailyLogs: logs,
      bodyMetrics: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
    });

    // Mean of 23:50, 00:10, ..., 00:00 is 00:00, std dev ~ 9 min (not ~11 hours!)
    expect(input.sleep.avgBedtime).toBe('00:00');
    expect(input.sleep.bedtimeStdMin).toBeLessThanOrEqual(10);
    expect(input.sleep.avgWaketime).toBe('07:30');
    expect(input.sleep.waketimeStdMin).toBe(0);
    expect(input.sleep.napDays).toBe(1);
  });

  it('computes deltas, ACWR, weight EMA, coverage, readiness, and suppresses correlations with n < 14', () => {
    const logs: HealthDailyRow[] = [];
    // 35 days ending 2026-12-06: first 28d baseline, last 7d higher load & lower HRV
    for (let i = 0; i < 35; i += 1) {
      const dateIso = shiftDateIso('2026-11-02', i);
      const isLastWeek = i >= 28;
      const activeMin = isLastWeek ? 60 : 30;
      const steps = isLastWeek ? 10000 : 7000;
      const hrv = isLastWeek ? 42 : 55;
      const rhr = isLastWeek ? 58 : 52;
      const sleep = isLastWeek ? 390 : 460;
      logs.push(
        makeRow(dateIso, {
          steps,
          distanceMeters: steps * 0.75,
          activeMinutes: activeMin,
          activeCaloriesKcal: activeMin * 8,
          totalCaloriesKcal: 2000 + activeMin * 8,
          sleepMinutes: sleep,
          sleepDeepMinutes: Math.round(sleep * 0.2),
          sleepRemMinutes: Math.round(sleep * 0.22),
          sleepLightMinutes: Math.round(sleep * 0.58),
          sleepAwakeMinutes: 15,
          restingHrBpm: rhr,
          hrvMs: hrv,
        })
      );
    }

    // Only 10 days of sleepStartAt -> n < 14 for bedtime_to_hrv, but 34 pairs for load_to_hrv
    const bodyMetrics: BodyMetricRow[] = [
      { dateIso: '2026-11-20', weightKg: 80.0, bodyFatPct: 18.5 },
      { dateIso: '2026-11-27', weightKg: 79.4, bodyFatPct: 18.2 },
      { dateIso: '2026-12-04', weightKg: 78.8, bodyFatPct: 17.9 },
    ];

    const input = buildCoachInput({
      period: 'week',
      rangeStart: '2026-11-30',
      dailyLogs: logs,
      bodyMetrics,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: 76 },
    });

    expect(input.activity.steps.current).toBe(10000);
    expect(input.activity.steps.previous).toBe(7000);
    expect(input.activity.steps.delta).toBe(3000);
    expect(input.activity.steps.flags).toContain('goal_met');
    expect(input.activity.stepsWeeklyProgress.weekToDateSteps).toBe(70000);
    expect(input.activity.stepsWeeklyProgress.pctComplete).toBe(125);
    expect(input.activity.stepsWeeklyGoalStreakWeeks).toBe(1);

    // Acute 7d avg = 60, chronic decoupled 21d prev ([-27..-7]) avg = 30 -> ACWR = 2.0
    expect(input.activity.acwr.acute7dAvgMin).toBe(60);
    expect(input.activity.acwr.chronic28dAvgMin).toBe(30);
    expect(input.activity.acwr.ratio).toBe(2);

    // Readiness should be low because HRV dropped, RHR rose, and 7d sleep debt = 7*(450-390) = 420m
    expect(input.sleep.debt7dMin).toBe(420);
    expect(input.readiness.score).not.toBeNull();
    expect(input.readiness.score!).toBeLessThan(50);
    expect(input.readiness.label).toBe('baja');

    // Continuous-time Weight EMA (alpha=0.2, dt=14d -> alpha_eff ≈ 0.956): follows real spacing
    expect(input.body.latestWeightKg).toBe(78.8);
    expect(input.body.emaWeightKg).toBe(79);
    expect(input.body.weeklyRateKg).not.toBeNull();
    expect(input.body.weeklyRateKg!).toBeLessThan(0);
    expect(input.body.bodyFatDeltaPct).toBe(-0.3);

    // Sleep timing coverage is 0 -> flagged in lowCoverageMetrics
    expect(input.dataQuality.coverageByMetric.sleepTiming).toBe(0);
    expect(input.dataQuality.lowCoverageMetrics).toContain('sleepTiming');
    expect(input.dataQuality.coverageByMetric.steps).toBe(1);

    // Correlations: bedtime_to_hrv suppressed (n=0), while load_to_hrv should be negative & included
    expect(input.correlations.some((c) => c.id === 'bedtime_to_hrv')).toBe(false);
    const loadHrv = input.correlations.find((c) => c.id === 'load_to_hrv');
    expect(loadHrv).toBeDefined();
    expect(loadHrv!.n).toBe(34);
    expect(loadHrv!.rho).toBeLessThan(-0.3);
  });

  it('suppresses all correlations when sample size is below 14 days', () => {
    const logs = Array.from({ length: 12 }, (_, idx) =>
      makeRow(shiftDateIso('2026-11-25', idx), {
        activeMinutes: 20 + idx * 5,
        hrvMs: 70 - idx * 2,
      })
    );
    const input = buildCoachInput({
      period: 'day',
      rangeStart: '2026-12-06',
      dailyLogs: logs,
      bodyMetrics: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
    });
    expect(input.correlations).toEqual([]);
    expect(spearmanRho([1, 2, 3, 4], [4, 3, 2, 1])).toBe(-1);
  });

  it('includes recentDays (D-3..D) and mid-week weekly steps progress on daily inputs, and month totals', () => {
    const logs: HealthDailyRow[] = [];
    // Week 2026-11-23..2026-11-29: 7 * 9000 = 63000 (>= 56000 -> streak 1)
    // Week 2026-11-30..2026-12-03 (Mon..Thu): 4 * 8000 = 32000 of 56000
    for (let i = 0; i < 11; i += 1) {
      const dateIso = shiftDateIso('2026-11-23', i);
      const isSecondWeek = i >= 7;
      logs.push(
        makeRow(dateIso, {
          steps: isSecondWeek ? 8000 : 9000,
          activeMinutes: 40,
          sleepMinutes: 440,
          sleepStartAt: `${shiftDateIso(dateIso, -1)}T23:40:00`,
          restingHrBpm: 55,
          hrvMs: 65,
        })
      );
    }

    // Thursday 2026-12-03
    const dayInput = buildCoachInput({
      period: 'day',
      rangeStart: '2026-12-03',
      dailyLogs: logs,
      bodyMetrics: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
    });

    expect(dayInput.activity.steps.flags).not.toContain('goal_met');
    expect(dayInput.activity.stepsWeeklyProgress).toEqual({
      goalWeeklySteps: 56000,
      weekStartIso: '2026-11-30',
      weekToDateSteps: 32000,
      daysElapsedInWeek: 4,
      daysRemainingInWeek: 3,
      pctComplete: 57.1,
      neededPerRemainingDay: 8000,
    });
    expect(dayInput.activity.stepsWeeklyGoalStreakWeeks).toBe(1);
    expect(dayInput.recentDays).toHaveLength(4);
    expect(dayInput.recentDays![0]!.dateIso).toBe('2026-11-30');
    expect(dayInput.recentDays![3]!.dateIso).toBe('2026-12-03');
    expect(dayInput.recentDays![3]!.bedtime).toBe('23:40');

    // Month input on 2026-11-01..2026-11-30
    const monthInput = buildCoachInput({
      period: 'month',
      rangeStart: '2026-11-01',
      dailyLogs: logs,
      bodyMetrics: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
    });
    expect(monthInput.activity.stepsWeeklyProgress.completedWeeksCount).toBe(1);
    expect(monthInput.activity.stepsWeeklyProgress.weeksMetCount).toBe(1);
    expect(monthInput.activity.stepsWeeklyProgress.periodTotalSteps).toBe(7 * 9000 + 8000);
  });

  it('computes age, BMI, lean mass, FFMI, BMR, and Tanaka max HR accurately', () => {
    expect(isValidIsoCalendarDate('2026-02-28')).toBe(true);
    expect(isValidIsoCalendarDate('2026-02-30')).toBe(false);
    expect(computeAgeYears('1994-12-10', '2026-12-09')).toBe(31);
    expect(computeAgeYears('1994-12-09', '2026-12-09')).toBe(32);
    expect(computeAgeYears('2026-02-30', '2026-12-09')).toBeNull();
    expect(computeAgeYears('2027-01-01', '2026-12-09')).toBeNull();

    expect(computeBmi(80, 180)).toBe(24.7);
    expect(computeBmi(80, 50)).toBeNull();

    expect(computeLeanMassAndFfmi(80, 15, 180)).toEqual({
      leanMassKg: 68,
      ffmi: 21,
      normalizedFfmi: 21,
    });

    expect(
      computeBmrKcal({ weightKg: 80, heightCm: 180, ageYears: 32, sex: 'male' })
    ).toBe(1770);
    expect(
      computeBmrKcal({ weightKg: 62, heightCm: 165, ageYears: 29, sex: 'female' })
    ).toBe(1345);
    expect(
      computeBmrKcal({ weightKg: 70, heightCm: 170, ageYears: 30, sex: 'other' })
    ).toBeNull();

    expect(computeEstimatedMaxHrBpm(32)).toBe(186);
  });

  it('enriches CoachInput with profile and derived body metrics only when configured', () => {
    const logs = [makeRow('2026-12-09', { steps: 8500, sleepMinutes: 460 })];
    const bodyMetrics: BodyMetricRow[] = [
      { dateIso: '2026-12-08', weightKg: 80, bodyFatPct: 15 },
    ];

    const withoutProfile = buildCoachInput({
      period: 'day',
      rangeStart: '2026-12-09',
      dailyLogs: logs,
      bodyMetrics,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: 75 },
    });
    expect(withoutProfile.profile).toBeUndefined();
    expect(withoutProfile.body.bmi).toBeUndefined();
    expect(withoutProfile.body.leanMassKg).toBeUndefined();

    const withProfile = buildCoachInput({
      period: 'day',
      rangeStart: '2026-12-09',
      dailyLogs: logs,
      bodyMetrics,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: 75 },
      profile: {
        birthDateIso: '1994-12-09',
        sex: 'male',
        heightCm: 180,
      },
    });
    expect(withProfile.profile).toEqual({
      ageYears: 32,
      sex: 'male',
      heightCm: 180,
      bmrKcal: 1770,
      estimatedMaxHrBpm: 186,
    });
    expect(withProfile.body.bmi).toBe(24.7);
    expect(withProfile.body.goalBmi).toBe(23.1);
    expect(withProfile.body.leanMassKg).toBe(68);
    expect(withProfile.body.ffmi).toBe(21);
  });

  it('computes day, week, and month training metrics, weeksSummary, deloads, and exerciseTrends', () => {
    const logs: HealthDailyRow[] = [];
    for (let i = 0; i < 35; i += 1) {
      const dateIso = shiftDateIso('2026-10-26', i);
      logs.push(
        makeRow(dateIso, {
          steps: 8000,
          activeMinutes: 40,
          sleepMinutes: 440,
          restingHrBpm: 54,
          hrvMs: 56,
        })
      );
    }

    const makeSet = (
      exerciseId: number,
      exerciseName: string,
      muscleGroup: 'chest' | 'back' | 'quads',
      weightKg: number,
      reps: number,
      isPr = false
    ) => ({
      exerciseId,
      exerciseName,
      muscleGroup,
      equipment: 'barbell' as const,
      loadMode: 'weight' as const,
      loadUnit: null,
      loadLabel: null,
      setNumber: 1,
      setType: 'normal' as const,
      weightKg,
      reps,
      rir: 2,
      isCompleted: true,
      isPr,
    });

    // Month: November 2026 (2026-11-01 .. 2026-11-30)
    // Week 1 (Nov 2..8): Bench 80x8 (101.3), Row 70x8 (88.7), Squat 100x8 (126.7)
    // Week 2 (Nov 9..15): Deload / 0 workouts
    // Week 3 (Nov 16..22): Bench 85x8 PR (107.7), Row 70x8, Squat 95x8 (drop)
    // Week 4 (Nov 23..29): Bench 87.5x8 PR (110.8), Row 70x8 (3x flat -> estancado), Squat 95x6 (114.0 -> retroceso)
    const workouts: WorkoutLogRow[] = [
      {
        id: 1,
        dateIso: '2026-10-28',
        startedAt: 1000,
        durationMinutes: 50,
        name: 'Pre-mes Torso',
        routineName: 'Torso',
        preWorkout: false,
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: null,
        activeZoneMinutes: null,
        sets: [makeSet(1, 'Press banca', 'chest', 77.5, 8)],
      },
      {
        id: 2,
        dateIso: '2026-11-03',
        startedAt: 2000,
        durationMinutes: 60,
        name: 'Full Body A',
        routineName: 'Full Body',
        preWorkout: true,
        linkedSource: 'google_health',
        caloriesKcal: 380,
        avgHrBpm: 128,
        activeZoneMinutes: 42,
        sets: [
          makeSet(1, 'Press banca', 'chest', 80, 8, true),
          makeSet(1, 'Press banca', 'chest', 80, 8, false),
          makeSet(2, 'Remo con barra', 'back', 70, 8, false),
          makeSet(3, 'Sentadilla', 'quads', 100, 8, false),
        ],
      },
      {
        id: 3,
        dateIso: '2026-11-18',
        startedAt: 3000,
        durationMinutes: 65,
        name: 'Full Body B',
        routineName: 'Full Body',
        preWorkout: false,
        linkedSource: 'google_health',
        caloriesKcal: 410,
        avgHrBpm: 132,
        activeZoneMinutes: 46,
        sets: [
          makeSet(1, 'Press banca', 'chest', 85, 8, true),
          makeSet(2, 'Remo con barra', 'back', 70, 8, false),
          makeSet(3, 'Sentadilla', 'quads', 95, 8, false),
        ],
      },
      {
        id: 4,
        dateIso: '2026-11-25',
        startedAt: 4000,
        durationMinutes: 55,
        name: 'Full Body C',
        routineName: 'Full Body',
        preWorkout: true,
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: null,
        activeZoneMinutes: null,
        sets: [
          makeSet(1, 'Press banca', 'chest', 87.5, 8, true),
          makeSet(2, 'Remo con barra', 'back', 70, 8, false),
          makeSet(3, 'Sentadilla', 'quads', 95, 6, false),
        ],
      },
    ];

    // Day mode on 2026-11-18: compares vs 2026-11-03 and enriches recentDays
    const dayInput = buildCoachInput({
      period: 'day',
      rangeStart: '2026-11-18',
      dailyLogs: logs,
      bodyMetrics: [],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
    });
    expect(dayInput.training?.periodWorkoutsCount).toBe(1);
    expect(dayInput.training?.linkedTelemetry).toEqual({
      linkedSessionsCount: 1,
      avgHrBpm: 132,
      avgCaloriesKcal: 410,
      avgActiveZoneMinutes: 46,
    });
    const benchDay = dayInput.training?.sessions?.[0]?.exercises.find(
      (e) => e.name === 'Press banca'
    );
    expect(benchDay?.prevDateIso).toBe('2026-11-03');
    expect(benchDay?.estimated1RmKg).toBe(107.7);
    expect(benchDay?.prevEstimated1RmKg).toBe(101.3);
    expect(benchDay?.delta1RmKg).toBe(6.4);
    expect(dayInput.recentDays?.find((d) => d.dateIso === '2026-11-18')?.workoutName).toBe(
      'Full Body B'
    );

    // Week mode on 2026-11-16..2026-11-22: muscle groups, top progressions & daysSummary
    const weekInput = buildCoachInput({
      period: 'week',
      rangeStart: '2026-11-16',
      dailyLogs: logs,
      bodyMetrics: [],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
    });
    expect(weekInput.training?.periodWorkoutsCount).toBe(1);
    expect(weekInput.training?.setsByMuscleGroup).toEqual([
      { muscleGroup: 'chest', sets: 1, previousSets: 0, deltaSets: 1 },
      { muscleGroup: 'back', sets: 1, previousSets: 0, deltaSets: 1 },
      { muscleGroup: 'quads', sets: 1, previousSets: 0, deltaSets: 1 },
    ]);
    expect(weekInput.training?.topProgressions?.[0]?.name).toBe('Press banca');
    expect(weekInput.training?.topProgressions?.[0]?.prCount).toBe(1);
    expect(weekInput.daysSummary?.find((d) => d.dateIso === '2026-11-18')?.workoutSets).toBe(3);

    // Month mode on 2026-11-01..2026-11-30: weeksSummary, deload week, exerciseTrends
    const monthInput = buildCoachInput({
      period: 'month',
      rangeStart: '2026-11-01',
      dailyLogs: logs,
      bodyMetrics: [{ dateIso: '2026-11-20', weightKg: 78.5, bodyFatPct: 14 }],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
    });
    expect(monthInput.weeksSummary?.length).toBeGreaterThanOrEqual(5);
    expect(monthInput.training?.deloadOrDropWeeks?.some((w) => w.weekStartIso === '2026-11-09')).toBe(
      true
    );
    const benchTrend = monthInput.training?.exerciseTrends?.find((t) => t.name === 'Press banca');
    const rowTrend = monthInput.training?.exerciseTrends?.find((t) => t.name === 'Remo con barra');
    const squatTrend = monthInput.training?.exerciseTrends?.find((t) => t.name === 'Sentadilla');
    expect(benchTrend?.trend).toBe('progresando');
    expect(rowTrend?.trend).toBe('estancado');
    expect(squatTrend?.trend).toBe('retroceso');
  });

  it('detects multi-lag correlations (lag=2), enforces n>=14 & coverage>=0.6, and computes conditioned comparisons', () => {
    const logs: HealthDailyRow[] = [];
    const workouts: WorkoutLogRow[] = [];

    // 40 days where activeMinutes(D) uniquely drives hrvMs(D+2),
    // and preWorkout days (every 3rd day) reduce sleep duration & delay bedtime on D+1
    const activePattern = Array.from({ length: 40 }, (_, k) => 20 + ((k * 17 + k * k * 3) % 70));
    for (let i = 0; i < 40; i += 1) {
      const dateIso = shiftDateIso('2026-10-25', i);
      const prevDayPre = i >= 1 ? (i - 1) % 3 === 0 : false;

      const activeMinutes = activePattern[i]!;
      const hrvMs = i >= 2 ? 85 - Math.round(activePattern[i - 2]! * 0.5) : 60;
      const sleepMinutes = prevDayPre ? 375 : 465;
      const bedtimeHour = prevDayPre ? '00:50:00' : '23:20:00';
      const bedtimeDate = prevDayPre ? dateIso : shiftDateIso(dateIso, -1);

      logs.push(
        makeRow(dateIso, {
          steps: activeMinutes > 50 ? 10500 : 7500,
          activeMinutes,
          sleepMinutes,
          sleepDeepMinutes: prevDayPre ? 55 : 100,
          sleepStartAt: `${bedtimeDate}T${bedtimeHour}`,
          sleepEndAt: `${dateIso}T07:20:00`,
          restingHrBpm: i >= 2 && activePattern[i - 2]! > 50 ? 58 : 52,
          hrvMs,
        })
      );

      if (i % 3 === 0) {
        workouts.push({
          id: i + 1,
          dateIso,
          startedAt: 1790000000 + i * 86400,
          durationMinutes: 60,
          name: 'Fuerza tarde',
          routineName: null,
          preWorkout: true,
          source: 'manual',
          exerciseType: 'STRENGTH_TRAINING',
          linkedSource: null,
          caloriesKcal: 400,
          avgHrBpm: 130,
          activeZoneMinutes: 40,
          sets: [
            {
              exerciseId: 1,
              exerciseName: 'Press banca',
              muscleGroup: 'chest',
              equipment: 'barbell',
              loadMode: 'weight',
              loadUnit: null,
              loadLabel: null,
              setNumber: 1,
              setType: 'normal',
              weightKg: 80,
              reps: 8,
              rir: prevDayPre ? 1 : 2,
              isCompleted: true,
              isPr: false,
            },
          ],
        });
      }
    }

    const corrs = computeMultiLagCorrelations({
      dailyLogs: logs,
      workouts,
      rangeEnd: '2026-12-03',
      windowDays: 90,
    });
    const actHrv = corrs.find((c) => c.id === 'active_to_hrv');
    expect(actHrv).toBeDefined();
    expect(actHrv!.lagDays).toBe(2);
    expect(actHrv!.n).toBeGreaterThanOrEqual(30);
    expect(actHrv!.coverage).toBeGreaterThanOrEqual(0.6);
    expect(actHrv!.rho).toBeLessThan(-0.7);
    expect(actHrv!.points.length).toBe(actHrv!.n);

    // Sparse metric (< 60% coverage) should be suppressed
    const sparseLogs = logs.map((r, idx) =>
      idx < 25 ? { ...r, sleepDeepMinutes: null } : r
    );
    const sparseCorrs = computeMultiLagCorrelations({
      dailyLogs: sparseLogs,
      workouts,
      rangeEnd: '2026-12-03',
      windowDays: 90,
    });
    expect(sparseCorrs.some((c) => c.id === 'deep_sleep_to_rhr')).toBe(false);

    const conditioned = computeConditionedComparisons({
      dailyLogs: logs,
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd: '2026-12-03',
    });
    const preDur = conditioned.find((c) => c.id === 'preworkout_sleep_duration');
    expect(preDur).toBeDefined();
    expect(preDur!.delta).toBeLessThan(-50);
    expect(preDur!.highlight).toBe(true);

    const preBed = conditioned.find((c) => c.id === 'preworkout_bedtime');
    expect(preBed).toBeDefined();
    expect(preBed!.delta).toBeGreaterThan(60);
    expect(preBed!.highlight).toBe(true);
  });

  it('builds 5 visual presets including indoor climbing & walking without polluting effectiveSets or daysSinceLastWorkout, and detects signals', () => {
    const logs: HealthDailyRow[] = [];
    const bodyMetrics: BodyMetricRow[] = [];
    for (let i = 0; i < 35; i += 1) {
      const dateIso = shiftDateIso('2026-11-02', i);
      const isLastWeek = i >= 28;
      logs.push(
        makeRow(dateIso, {
          steps: isLastWeek ? 11000 : 7500,
          activeMinutes: isLastWeek ? 70 : 30,
          activeCaloriesKcal: isLastWeek ? 600 : 350,
          totalCaloriesKcal: isLastWeek ? 2450 : 2150,
          sleepMinutes: isLastWeek ? 380 : 460,
          sleepDeepMinutes: 85,
          sleepRemMinutes: 95,
          sleepAwakeMinutes: 15,
          sleepStartAt: `${shiftDateIso(dateIso, -1)}T23:30:00`,
          sleepEndAt: `${dateIso}T07:00:00`,
          restingHrBpm: isLastWeek ? 60 : 52,
          hrvMs: isLastWeek ? 38 : 60,
        })
      );
      if (i % 7 === 0) {
        bodyMetrics.push({
          dateIso,
          weightKg: isLastWeek ? 81.5 : 80.0,
          bodyFatPct: 16,
        });
      }
    }

    const workouts: WorkoutLogRow[] = [
      // 3 stalled bench sessions over last 3 weeks
      ...['2026-11-16', '2026-11-23', '2026-11-30'].map((d, idx) => ({
        id: idx + 1,
        dateIso: d,
        startedAt: 1000 + idx * 100,
        durationMinutes: 55,
        name: 'Fuerza Pecho',
        routineName: null,
        preWorkout: false,
        source: 'manual',
        exerciseType: 'STRENGTH_TRAINING',
        linkedSource: null,
        caloriesKcal: 360,
        avgHrBpm: 128,
        activeZoneMinutes: 35,
        sets: [
          {
            exerciseId: 1,
            exerciseName: 'Press banca',
            muscleGroup: 'chest' as const,
            equipment: 'barbell' as const,
            loadMode: 'weight' as const,
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal' as const,
            weightKg: 80,
            reps: 8,
            rir: 2,
            isCompleted: true,
            isPr: false,
          },
        ],
      })),
      // Standalone Google Health indoor climbing in active week (2026-12-02)
      {
        id: 20,
        dateIso: '2026-12-02',
        startedAt: 5000,
        durationMinutes: 75,
        name: 'Escalada en rocódromo',
        routineName: null,
        preWorkout: false,
        source: 'google_health',
        exerciseType: 'INDOOR_CLIMBING',
        linkedSource: null,
        caloriesKcal: 520,
        avgHrBpm: 138,
        activeZoneMinutes: 50,
        sets: [],
      },
      // Standalone Google Health walking on 2026-12-06 (should NOT reset daysSinceLastWorkout nor count as load workout)
      {
        id: 21,
        dateIso: '2026-12-06',
        startedAt: 6000,
        durationMinutes: 45,
        name: 'Caminata',
        routineName: null,
        preWorkout: false,
        source: 'google_health',
        exerciseType: 'WALKING',
        linkedSource: null,
        caloriesKcal: 190,
        avgHrBpm: 98,
        activeZoneMinutes: 15,
        sets: [],
      },
    ];

    const analytics = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-11-30',
      window: '30d',
      dailyLogs: logs,
      bodyMetrics,
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: 76 },
      profile: { birthDateIso: '1994-06-01', sex: 'male', heightCm: 180 },
    });

    expect(analytics.presets.assimilation.series).toHaveLength(30);
    expect(analytics.presets.assimilation.series.filter((p) => p.inPeriod)).toHaveLength(7);
    expect(analytics.presets.assimilation.hrvBaseline30d.bandLow).not.toBeNull();
    expect(analytics.presets.assimilation.status).toBe('fatiga_acumulada');

    // Strength + Climbing counted in workoutsCount (2), Walking separated into activities
    expect(analytics.presets.strengthVolume.kpis.workoutsCount).toBe(2);
    expect(analytics.presets.strengthVolume.kpis.effectiveSets).toBe(1);
    // Last load workout was 2026-12-02 (climbing), rangeEnd is 2026-12-06 -> 4 days
    expect(analytics.presets.strengthVolume.kpis.daysSinceLastWorkout).toBe(4);
    expect(analytics.presets.strengthVolume.activities.map((a) => a.kind)).toEqual([
      'strength',
      'indoor_climbing',
      'walking',
    ]);
    expect(
      analytics.presets.strengthVolume.exerciseTrends.find((e) => e.name === 'Press banca')?.trend
    ).toBe('estancado');

    const signalKinds = analytics.signals.map((s) => s.kind);
    expect(signalKinds).toContain('autonomic_drop');
    expect(signalKinds).toContain('acwr_spike');
    expect(signalKinds).toContain('sleep_debt_high');
    expect(signalKinds).toContain('exercise_plateau');
    expect(signalKinds).toContain('body_trend_divergence');

    // Digests should be significantly smaller than raw CoachInput and isolate preset scope
    const fullInput = buildCoachInput({
      period: 'week',
      rangeStart: '2026-11-30',
      dailyLogs: logs,
      bodyMetrics,
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: 76 },
      profile: { birthDateIso: '1994-06-01', sex: 'male', heightCm: 180 },
    });
    const overviewDigest = buildCoachLlmDigest({
      scope: 'overview',
      input: fullInput,
      analytics,
    });
    const strengthDigest = buildCoachLlmDigest({
      scope: 'strength_volume',
      input: fullInput,
      analytics,
    });
    const fullBytes = JSON.stringify(fullInput).length;
    const strengthBytes = JSON.stringify(strengthDigest.payload).length;
    expect(strengthBytes).toBeLessThan(fullBytes);
    expect((overviewDigest.payload as { mode: string }).mode).toBe('overview_digest');
    expect((strengthDigest.payload as { mode: string }).mode).toBe('preset_digest');
    expect((strengthDigest.payload as { signals: Array<{ preset: string }> }).signals.every((s) => s.preset === 'strength_volume')).toBe(true);
  });

  it('expone SpO₂, frecuencia respiratoria y temperatura cutánea en recovery con flags y null cuando faltan datos', () => {
    const logs: HealthDailyRow[] = [];
    for (let i = 0; i < 14; i += 1) {
      const dateIso = shiftDateIso('2026-11-23', i);
      const isLastDay = i === 13;
      logs.push(
        makeRow(dateIso, {
          spo2AvgPct: isLastDay ? 93.2 : 97.1,
          respiratoryRateBrpm: isLastDay ? 19.5 : 14.2 + (i % 3) * 0.2,
          skinTempDeviationC: isLastDay ? 0.65 : 0.05,
        })
      );
    }

    const inputWithData = buildCoachInput({
      period: 'day',
      rangeStart: '2026-12-06',
      dailyLogs: logs,
      bodyMetrics: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
    });

    expect(inputWithData.recovery.spo2AvgPct.current).toBe(93.2);
    expect(inputWithData.recovery.spo2AvgPct.avg7d).not.toBeNull();
    expect(inputWithData.recovery.spo2AvgPct.baseline30d).not.toBeNull();
    expect(inputWithData.recovery.spo2AvgPct.flags).toContain('low_spo2');

    expect(inputWithData.recovery.respiratoryRateBrpm.current).toBe(19.5);
    expect(inputWithData.recovery.respiratoryRateBrpm.zScore30d).toBeGreaterThanOrEqual(2);
    expect(inputWithData.recovery.respiratoryRateBrpm.flags).toContain('possible_illness_or_stress');

    expect(inputWithData.recovery.skinTempDeviationC.current).toBe(0.65);
    expect(inputWithData.recovery.skinTempDeviationC.flags).toContain('possible_illness_or_stress');

    const emptyLogs = [makeRow('2026-12-06')];
    const inputMissing = buildCoachInput({
      period: 'day',
      rangeStart: '2026-12-06',
      dailyLogs: emptyLogs,
      bodyMetrics: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
    });

    expect(inputMissing.recovery.spo2AvgPct.current).toBeNull();
    expect(inputMissing.recovery.spo2AvgPct.avg7d).toBeNull();
    expect(inputMissing.recovery.spo2AvgPct.baseline30d).toBeNull();
    expect(inputMissing.recovery.respiratoryRateBrpm.current).toBeNull();
    expect(inputMissing.recovery.skinTempDeviationC.current).toBeNull();
  });

  it('dispara señal nocturnal_strain (warning/alert), no dispara con valores normales y penaliza readiness hasta -15', () => {
    const buildAnalyticsForLastDay = (lastOverrides: Partial<HealthDailyRow>) => {
      const logs: HealthDailyRow[] = [];
      for (let i = 0; i < 14; i += 1) {
        const dateIso = shiftDateIso('2026-11-23', i);
        const isLast = i === 13;
        logs.push(
          makeRow(
            dateIso,
            isLast
              ? {
                  hrvMs: 65,
                  restingHrBpm: 54,
                  respiratoryRateBrpm: 14.5,
                  skinTempDeviationC: 0.05,
                  spo2AvgPct: 96.2,
                  ...lastOverrides,
                }
              : {
                  hrvMs: 65,
                  restingHrBpm: 54,
                  respiratoryRateBrpm: 14.3 + (i % 3) * 0.2,
                  skinTempDeviationC: (i % 3) * 0.1 - 0.1,
                  spo2AvgPct: 96.0 + (i % 3) * 0.2,
                }
          )
        );
      }
      return buildCoachPresetsAnalytics({
        period: 'day',
        rangeStart: '2026-12-06',
        dailyLogs: logs,
        bodyMetrics: [],
        workouts: [],
        goals: { sleepMinutes: 450, stepsWeekly: 56000 },
        timeZone: 'Europe/Madrid',
      });
    };

    // Valores normales -> no hay señal nocturnal_strain
    const normal = buildAnalyticsForLastDay({});
    expect(normal.signals.find((s) => s.kind === 'nocturnal_strain')).toBeUndefined();
    expect(normal.presets.sleepAutonomic.kpis.respiratoryRateBrpm).toBe(14.5);
    expect(normal.presets.sleepAutonomic.kpis.skinTempDeviationC).toBe(0.05);
    expect(normal.presets.sleepAutonomic.kpis.spo2AvgPct).toBe(96.2);

    // 1 indicador -> warning
    const oneHit = buildAnalyticsForLastDay({ respiratoryRateBrpm: 17.5 });
    const sigWarn = oneHit.signals.find((s) => s.kind === 'nocturnal_strain');
    expect(sigWarn).toBeDefined();
    expect(sigWarn!.severity).toBe('warning');
    expect(sigWarn!.score).toBe(80);
    expect(sigWarn!.preset).toBe('sleep_autonomic');

    // 2 indicadores -> alert
    const twoHits = buildAnalyticsForLastDay({
      respiratoryRateBrpm: 17.5,
      skinTempDeviationC: 0.65,
    });
    const sigAlert = twoHits.signals.find((s) => s.kind === 'nocturnal_strain');
    expect(sigAlert).toBeDefined();
    expect(sigAlert!.severity).toBe('alert');
    expect(sigAlert!.score).toBe(90);

    // Penalización readiness: base 70, 1 indicador -> -8 (62), 2 indicadores -> tope -15 (55)
    const baseR = computeReadinessFromScores({ hrvZ: 0, rhrZ: 0, sleepDebt7dMin: 0 });
    expect(baseR.score).toBe(70);
    const oneR = computeReadinessFromScores({
      hrvZ: 0,
      rhrZ: 0,
      sleepDebt7dMin: 0,
      respiratoryZ: 2.2,
    });
    expect(oneR.score).toBe(61);
    const bothR = computeReadinessFromScores({
      hrvZ: 0,
      rhrZ: 0,
      sleepDebt7dMin: 0,
      respiratoryZ: 2.2,
      skinTempDeltaC: 0.6,
    });
    expect(bothR.score).toBe(52);
  });

  it('unifica readinessScore de la serie semanal con period=day ante nocturnal_strain y <3 noches válidas', () => {
    const buildLogs = (lastOverrides: Partial<HealthDailyRow>): HealthDailyRow[] => {
      const logs: HealthDailyRow[] = [];
      for (let i = 0; i < 14; i += 1) {
        const dateIso = shiftDateIso('2026-11-23', i); // hasta 2026-12-06 (domingo)
        const isLast = i === 13;
        logs.push(
          makeRow(
            dateIso,
            isLast
              ? {
                  hrvMs: 65,
                  restingHrBpm: 54,
                  respiratoryRateBrpm: 14.5,
                  skinTempDeviationC: 0.05,
                  ...lastOverrides,
                }
              : {
                  hrvMs: 65,
                  restingHrBpm: 54,
                  respiratoryRateBrpm: 14.3 + (i % 3) * 0.2,
                  skinTempDeviationC: (i % 3) * 0.1 - 0.1,
                }
          )
        );
      }
      return logs;
    };

    const runCompare = (lastOverrides: Partial<HealthDailyRow>) => {
      const logs = buildLogs(lastOverrides);
      const dayAnalytics = buildCoachPresetsAnalytics({
        period: 'day',
        rangeStart: '2026-12-06',
        dailyLogs: logs,
        bodyMetrics: [],
        workouts: [],
        goals: { sleepMinutes: 450, stepsWeekly: 56000 },
        timeZone: 'Europe/Madrid',
        todayIso: '2026-12-06',
      });
      const weekAnalytics = buildCoachPresetsAnalytics({
        period: 'week',
        rangeStart: '2026-11-30',
        dailyLogs: logs,
        bodyMetrics: [],
        workouts: [],
        goals: { sleepMinutes: 450, stepsWeekly: 56000 },
        timeZone: 'Europe/Madrid',
        todayIso: '2026-12-06',
      });
      const lastPoint = weekAnalytics.presets.assimilation.series.find(
        (p) => p.dateIso === '2026-12-06'
      );
      return {
        dayScore: dayAnalytics.readiness.score,
        seriesScore: lastPoint?.readinessScore ?? null,
      };
    };

    const normal = runCompare({});
    expect(normal.dayScore).not.toBeNull();
    expect(normal.seriesScore).toBe(normal.dayScore);

    const oneHit = runCompare({ respiratoryRateBrpm: 17.5 });
    expect(oneHit.dayScore).toBe(normal.dayScore! - 9);
    expect(oneHit.seriesScore).toBe(oneHit.dayScore);

    const twoHits = runCompare({ respiratoryRateBrpm: 17.5, skinTempDeviationC: 0.65 });
    expect(twoHits.dayScore).toBe(normal.dayScore! - 18);
    expect(twoHits.seriesScore).toBe(twoHits.dayScore);

    // Con <3 noches válidas (>0 min) en 7d (incluyendo noches con 0 min), serie y día coinciden
    const sparseSleepLogs: HealthDailyRow[] = [
      makeRow('2026-12-02', { sleepMinutes: 420, hrvMs: 65, restingHrBpm: 54 }),
      makeRow('2026-12-03', { sleepMinutes: 0, hrvMs: 65, restingHrBpm: 54 }),
      makeRow('2026-12-04', { sleepMinutes: 0, hrvMs: 65, restingHrBpm: 54 }),
      makeRow('2026-12-05', { sleepMinutes: 410, hrvMs: 65, restingHrBpm: 54 }),
      makeRow('2026-12-06', { sleepMinutes: 0, hrvMs: 65, restingHrBpm: 54 }),
    ];
    const sparseDay = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-06',
      dailyLogs: sparseSleepLogs,
      bodyMetrics: [],
      workouts: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      timeZone: 'Europe/Madrid',
      todayIso: '2026-12-06',
    });
    const sparseWeek = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-11-30',
      dailyLogs: sparseSleepLogs,
      bodyMetrics: [],
      workouts: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      timeZone: 'Europe/Madrid',
      todayIso: '2026-12-06',
    });
    const sparseAssimPt = sparseWeek.presets.assimilation.series.find(
      (p) => p.dateIso === '2026-12-06'
    );
    const sparseSleepPt = sparseWeek.presets.sleepAutonomic.series.find(
      (p) => p.dateIso === '2026-12-06'
    );
    expect(sparseDay.presets.sleepAutonomic.kpis.debt7dMin).toBeNull();
    expect(sparseSleepPt?.debt7dMin).toBeNull();
    expect(sparseAssimPt?.readinessScore).toBe(sparseDay.readiness.score);
  });

  it('no genera readiness ni métricas móviles en días futuros cuando la semana/mes está en curso', () => {
    // Semana 2026-11-30..2026-12-06 con todayIso = viernes 2026-12-04
    const logs: HealthDailyRow[] = [];
    for (let i = 0; i < 14; i += 1) {
      const dateIso = shiftDateIso('2026-11-21', i); // hasta 2026-12-04
      logs.push(
        makeRow(dateIso, {
          steps: 9000,
          activeMinutes: 45,
          sleepMinutes: 360, // genera deuda de sueño acumulada
          restingHrBpm: 54,
          hrvMs: 62,
        })
      );
    }
    const bodyMetrics: BodyMetricRow[] = [
      { dateIso: '2026-12-02', weightKg: 78.5, bodyFatPct: 16.0 },
    ];
    const workouts: WorkoutLogRow[] = [
      {
        id: 1,
        dateIso: '2026-12-02',
        startedAt: 1796234400,
        durationMinutes: 60,
        name: 'Fuerza',
        routineName: null,
        preWorkout: false,
        source: 'manual',
        exerciseType: null,
        linkedSource: null,
        caloriesKcal: 350,
        avgHrBpm: 125,
        activeZoneMinutes: 30,
        sets: [
          {
            exerciseId: 1,
            exerciseName: 'Press banca',
            muscleGroup: 'chest',
            equipment: 'barbell',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: 80,
            reps: 8,
            rir: 2,
            isCompleted: true,
            isPr: false,
          },
        ],
      },
    ];

    const analytics = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-11-30',
      window: '30d',
      dailyLogs: logs,
      bodyMetrics,
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: 76 },
      timeZone: 'Europe/Madrid',
      todayIso: '2026-12-04',
    });

    for (const futureIso of ['2026-12-05', '2026-12-06']) {
      const aPt = analytics.presets.assimilation.series.find((p) => p.dateIso === futureIso)!;
      expect(aPt.readinessScore).toBeNull();
      expect(aPt.hrvAvg7d).toBeNull();
      expect(aPt.hrvMs).toBeNull();
      expect(aPt.rhrBpm).toBeNull();

      const sPt = analytics.presets.sleepAutonomic.series.find((p) => p.dateIso === futureIso)!;
      expect(sPt.debt7dMin).toBeNull();
      expect(sPt.sleepHours).toBeNull();

      const bPt = analytics.presets.bodyEnergy.series.find((p) => p.dateIso === futureIso)!;
      expect(bPt.emaWeightKg).toBeNull();
      expect(bPt.rawWeightKg).toBeNull();
    }

    // Días desde último entreno medido contra todayIso (2026-12-02 -> 2026-12-04 = 2 días, no 4)
    expect(analytics.presets.strengthVolume.kpis.daysSinceLastWorkout).toBe(2);

    // El catálogo de evidencias no debe incluir días futuros
    expect(analytics.v2!.evidenceCatalog.byId['day:2026-12-05']).toBeUndefined();
    expect(analytics.v2!.evidenceCatalog.byId['day:2026-12-06']).toBeUndefined();
    expect(analytics.v2!.evidenceCatalog.byId['day:2026-12-04']).toBeDefined();
  });

  it('devuelve readiness null (sin_datos) en días sin biometría propia y en periodos futuros', () => {
    // Días 2026-11-28..2026-12-04 con deuda de sueño, pero hueco total el 2026-12-02
    const logs: HealthDailyRow[] = [];
    for (let i = 0; i < 7; i += 1) {
      const dateIso = shiftDateIso('2026-11-28', i);
      if (dateIso === '2026-12-02') continue;
      logs.push(
        makeRow(dateIso, {
          steps: 8000,
          sleepMinutes: 360,
          restingHrBpm: 55,
          hrvMs: 60,
        })
      );
    }

    const analytics = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-11-30',
      window: '30d',
      dailyLogs: logs,
      bodyMetrics: [],
      workouts: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      timeZone: 'Europe/Madrid',
      todayIso: '2026-12-04',
    });

    const gapPt = analytics.presets.assimilation.series.find((p) => p.dateIso === '2026-12-02')!;
    expect(gapPt.readinessScore).toBeNull();

    const gapDayInput = buildCoachInput({
      period: 'day',
      rangeStart: '2026-12-02',
      dailyLogs: logs,
      bodyMetrics: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-04',
    });
    expect(gapDayInput.readiness.score).toBeNull();
    expect(gapDayInput.readiness.label).toBe('sin_datos');

    const futureDayInput = buildCoachInput({
      period: 'day',
      rangeStart: '2026-12-05',
      dailyLogs: logs,
      bodyMetrics: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-04',
    });
    expect(futureDayInput.readiness.score).toBeNull();
    expect(futureDayInput.readiness.label).toBe('sin_datos');
  });

  it('normalizes week rangeStart to ISO Monday and avoids future workout/deload leaks in in-progress month', () => {
    expect(getPeriodRange('week', '2026-12-11')).toEqual({
      rangeStart: '2026-12-07',
      rangeEnd: '2026-12-13',
      prevRangeStart: '2026-11-30',
      prevRangeEnd: '2026-12-06',
      daysCount: 7,
    });

    const todayIso = '2026-12-11';
    const logs = Array.from({ length: 11 }, (_, idx) =>
      makeRow(`2026-12-${String(idx + 1).padStart(2, '0')}`, {
        steps: 8000,
        sleepMinutes: 450,
        restingHrBpm: 54,
        hrvMs: 55,
      })
    );
    const makeW = (id: number, name: string, dateIso: string, startedAt: number, weightKg: number): WorkoutLogRow => ({
      id,
      routineName: null,
      name,
      dateIso,
      startedAt,
      durationMinutes: 50,
      preWorkout: false,
      source: 'manual',
      linkedSource: null,
      caloriesKcal: null,
      avgHrBpm: null,
      activeZoneMinutes: null,
      sets: [
        {
          exerciseId: 1,
          exerciseName: 'Press banca',
          muscleGroup: 'chest',
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadLabel: null,
          setNumber: 1,
          setType: 'normal',
          weightKg,
          reps: 8,
          rir: 2,
          isCompleted: true,
          isPr: false,
        },
      ],
    });
    const workouts: WorkoutLogRow[] = [
      makeW(1, 'Entreno W1', '2026-12-02', 1796200000, 80),
      makeW(2, 'Entreno W2', '2026-12-09', 1796800000, 80),
      makeW(3, 'Entreno futuro', '2026-12-20', 1797700000, 100),
    ];

    const input = buildCoachInput({
      period: 'month',
      rangeStart: '2026-12-01',
      dailyLogs: logs,
      bodyMetrics: [],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso,
    });

    // Cobertura sobre 11 días transcurridos (11/11 = 1), no 11/31
    expect(input.dataQuality.coverageByMetric.steps).toBe(1);
    // Entreno futuro (2026-12-20) excluido
    expect(input.training?.lastWorkout?.dateIso).toBe('2026-12-09');
    expect(input.training?.workoutsCount.current).toBe(2);
    // No debe crear semanas futuras vacías marcadas como descarga
    expect(input.training?.deloadOrDropWeeks ?? []).toHaveLength(0);
  });

  it('AUD-014: evaluates loadMode assisted properly in monthly buildCoachInput exerciseTrends', () => {
    const makeAssistedWorkout = (
      id: number,
      dateIso: string,
      exerciseId: number,
      name: string,
      assistKg: number,
      reps: number
    ): WorkoutLogRow => ({
      id,
      routineName: null,
      name: `Sesión ${id}`,
      dateIso,
      startedAt: Math.floor(new Date(`${dateIso}T18:00:00Z`).getTime() / 1000),
      durationMinutes: 45,
      preWorkout: false,
      source: 'manual',
      linkedSource: null,
      caloriesKcal: null,
      avgHrBpm: null,
      activeZoneMinutes: null,
      sets: [
        {
          exerciseId,
          exerciseName: name,
          muscleGroup: 'back',
          equipment: 'machine',
          loadMode: 'assisted',
          loadUnit: null,
          loadLabel: null,
          setNumber: 1,
          setType: 'normal',
          weightKg: assistKg,
          reps,
          rir: 2,
          isCompleted: true,
          isPr: false,
        },
      ],
    });

    const workouts: WorkoutLogRow[] = [
      // Baja asistencia de 30 -> 15 kg aunque bajen reps 8 -> 7: progresando
      makeAssistedWorkout(1, '2026-12-02', 10, 'Dominadas asistidas', 30, 8),
      makeAssistedWorkout(2, '2026-12-05', 10, 'Dominadas asistidas', 22.5, 8),
      makeAssistedWorkout(3, '2026-12-09', 10, 'Dominadas asistidas', 15, 7),
      // Igual asistencia (20 kg) y suben reps 6 -> 9: progresando
      makeAssistedWorkout(4, '2026-12-02', 11, 'Fondos asistidos', 20, 6),
      makeAssistedWorkout(5, '2026-12-09', 11, 'Fondos asistidos', 20, 9),
      // Igual asistencia (20 kg) y bajan reps 9 -> 6 en solo 2 sesiones: bajon_puntual
      makeAssistedWorkout(6, '2026-12-02', 12, 'Remo asistido', 20, 9),
      makeAssistedWorkout(7, '2026-12-09', 12, 'Remo asistido', 20, 6),
    ];

    const input = buildCoachInput({
      period: 'month',
      rangeStart: '2026-12-01',
      dailyLogs: [makeRow('2026-12-09', { steps: 8000 })],
      bodyMetrics: [],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-10',
    });

    const trends = input.training?.exerciseTrends ?? [];
    expect(trends.find((t) => t.name === 'Dominadas asistidas')?.trend).toBe('progresando');
    expect(trends.find((t) => t.name === 'Fondos asistidos')?.trend).toBe('progresando');
    expect(trends.find((t) => t.name === 'Remo asistido')?.trend).toBe('bajon_puntual');
  });

  it('AUD-051: computes circular bedtime stats without pivot=12 explosion and excludes short naps < 180 min', () => {
    const stats = computeClockStats([
      '2026-12-01T23:50:00',
      '2026-12-02T00:10:00',
      '2026-12-03T12:15:00',
    ]);
    // Con el bug antiguo de pivotHour=12, 12:15 quedaba a 725 min de 00:20 (stdMin > 400).
    // Con media circular, la desviación se acota dentro de un semieje razonable (<= 360).
    expect(stats.stdMin).not.toBeNull();
    expect(stats.stdMin!).toBeLessThan(360);

    const logs: HealthDailyRow[] = [
      makeRow('2026-12-01', {
        sleepMinutes: 450,
        sleepStartAt: '2026-11-30T23:30:00',
        sleepEndAt: '2026-12-01T07:00:00',
      }),
      makeRow('2026-12-02', {
        sleepMinutes: 450,
        sleepStartAt: '2026-12-01T23:40:00',
        sleepEndAt: '2026-12-02T07:10:00',
      }),
      // Siesta corta diurna (< 180 min): debe contar para duración de sueño pero NO para horario de acostarse
      makeRow('2026-12-03', {
        sleepMinutes: 90,
        sleepStartAt: '2026-12-03T14:00:00',
        sleepEndAt: '2026-12-03T15:30:00',
      }),
    ];

    const input = buildCoachInput({
      period: 'week',
      rangeStart: '2026-11-30',
      dailyLogs: logs,
      bodyMetrics: [],
      workouts: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-03',
    });

    expect(input.sleep.bedtimeStdMin).toBeLessThan(15);
    expect(input.sleep.durationMin.current).toBe(330);
  });

  it('AUD-053: emits consistent underload_deload signal and confidence for trainingAcwr and deloadWeeks', () => {
    const baseInput = buildCoachInput({
      period: 'month',
      rangeStart: '2026-12-01',
      dailyLogs: [makeRow('2026-12-10', { activeMinutes: 30 })],
      bodyMetrics: [],
      workouts: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-10',
    });
    // Forzamos baja cobertura de activeMinutes para comprobar que trainingAcwr / deloadWeeks mantienen confianza alta
    baseInput.dataQuality.coverageByMetric.activeMinutes = 0.2;

    const presets = buildCoachPresetsAnalytics({
      period: 'month',
      rangeStart: '2026-12-01',
      dailyLogs: [makeRow('2026-12-10', { activeMinutes: 30 })],
      bodyMetrics: [],
      workouts: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-10',
    });

    const signalsWithAcwrAndDeload = detectCoachSignals({
      input: baseInput,
      assimilation: {
        ...presets.presets.assimilation,
        trainingAcwr: { ratio: 0.62, acute7dLoad: 90, chronic28dWeeklyLoad: 145 },
        activityAcwr: { ratio: 0.95, acute7dAvgMin: 28, chronic28dAvgMin: 30 },
      },
      sleepAutonomic: presets.presets.sleepAutonomic,
      strengthVolume: {
        ...presets.presets.strengthVolume,
        deloadWeeks: [
          { weekStartIso: '2026-12-07', workoutsCount: 1, effectiveSets: 8, volumeKg: 640 },
        ],
      },
      bodyEnergy: presets.presets.bodyEnergy,
      conditioned: [],
    });

    const sig1 = signalsWithAcwrAndDeload.find((s) => s.kind === 'underload_deload');
    expect(sig1).toBeDefined();
    expect(sig1!.title).toContain('entreno');
    expect(sig1!.summary).toContain('ACWR entreno en 0.62');
    expect(sig1!.summary).toContain('2026-12-07');
    expect(sig1!.metricLabels).toEqual(['trainingAcwr']);
    expect(sig1!.value).toBe(0.62);
    expect(sig1!.unit).toBe('x');
    expect(sig1!.confidence).toBe('alta');

    const signalsDeloadOnly = detectCoachSignals({
      input: baseInput,
      assimilation: {
        ...presets.presets.assimilation,
        trainingAcwr: { ratio: null, acute7dLoad: null, chronic28dWeeklyLoad: null },
        activityAcwr: { ratio: 1.0, acute7dAvgMin: 30, chronic28dAvgMin: 30 },
      },
      sleepAutonomic: presets.presets.sleepAutonomic,
      strengthVolume: {
        ...presets.presets.strengthVolume,
        deloadWeeks: [
          { weekStartIso: '2026-12-07', workoutsCount: 1, effectiveSets: 8, volumeKg: 640 },
        ],
      },
      bodyEnergy: presets.presets.bodyEnergy,
      conditioned: [],
    });

    const sig2 = signalsDeloadOnly.find((s) => s.kind === 'underload_deload');
    expect(sig2).toBeDefined();
    expect(sig2!.title).toBe('Semana de descarga detectada');
    expect(sig2!.metricLabels).toEqual(['effectiveSets']);
    expect(sig2!.value).toBe(8);
    expect(sig2!.unit).toBe('series');
    expect(sig2!.confidence).toBe('alta');
  });

  it('aplica minScale fisiológico en computeRobustZScore, tope -18 en deuda de sueño y evita readiness=0 exagerado', () => {
    // RHR discreto con MAD pequeño: sin minScale z=1.35, con minScale=2.0 -> (59-57)/2 = 1.0
    const rhrZ = computeRobustZScore(59, [57, 57, 57, 58, 56], ROBUST_Z_MIN_SCALE.rhrBpm);
    expect(rhrZ).toBe(1);

    // Resp con MAD pequeño (n>=5): con minScale=0.5 -> (15.2-14.4)/0.5 = 1.6 (<2)
    const respZ = computeRobustZScore(
      15.2,
      [14.4, 14.4, 14.2, 14.6, 14.4],
      ROBUST_Z_MIN_SCALE.respiratoryRateBrpm
    );
    expect(respZ).toBe(1.6);

    // Tope de deuda de sueño (-18 pts a partir de 9h = 540 min)
    const bd600 = computeReadinessBreakdown({ hrvZ: 0, rhrZ: 0, sleepDebt7dMin: 600 });
    const bd1200 = computeReadinessBreakdown({ hrvZ: 0, rhrZ: 0, sleepDebt7dMin: 1200 });
    expect(bd600.sleepDebtPenaltyPts).toBe(-18);
    expect(bd1200.sleepDebtPenaltyPts).toBe(-18);

    // Caso realista: HRV z=-1.38, RHR z=1.0, deuda 586 min, resp z=1.6 (<2) -> score bajo (~28), no 0
    const r = computeReadinessFromScores({
      hrvZ: -1.38,
      rhrZ,
      sleepDebt7dMin: 586,
      respiratoryZ: respZ,
      skinTempDeltaC: -0.08,
    });
    // Eje autonómico único (sin doble conteo colineal HRV + RHR) -> score 40 (baja)
    expect(r.score).toBe(40);
    expect(r.label).toBe('baja');
  });

  it('computeTrainingAcwr protege arranque en frío, escala 2-3 semanas y usa divisor 4 con >=28d de histórico', () => {
    const today = '2026-12-13';

    // Arranque en frío: sesiones solo en los últimos 7d (sin base crónica previa) -> null
    const coldStart = computeTrainingAcwr({
      entries: [
        { dateIso: '2026-12-09', loadScore: 40 },
        { dateIso: '2026-12-11', loadScore: 50 },
      ],
      endDateIso: today,
      earliestLoadDateIso: '2026-12-09',
    });
    expect(coldStart).toEqual({ acute7dLoad: null, chronic28dWeeklyLoad: null, ratio: null });

    // Histórico de 14 días (2 semanas): divisor = 2, no 4
    const twoWeeks = computeTrainingAcwr({
      entries: [
        { dateIso: '2026-11-30', loadScore: 40 },
        { dateIso: '2026-12-02', loadScore: 40 },
        { dateIso: '2026-12-09', loadScore: 40 },
        { dateIso: '2026-12-11', loadScore: 40 },
      ],
      endDateIso: today,
      earliestLoadDateIso: '2026-11-30',
    });
    // ACWR desacoplado: con solo 1 sesión crónica previa el ratio se suprime (null) por falta de potencia
    expect(twoWeeks.acute7dLoad).toBe(80);
    expect(twoWeeks.chronic28dWeeklyLoad).toBe(80);
    expect(twoWeeks.ratio).toBeNull();

    // Histórico antiguo (>= 28d): divisor = 4
    const fullWindow = computeTrainingAcwr({
      entries: [
        { dateIso: '2026-11-20', loadScore: 40 },
        { dateIso: '2026-11-27', loadScore: 40 },
        { dateIso: '2026-12-04', loadScore: 40 },
        { dateIso: '2026-12-11', loadScore: 40 },
      ],
      endDateIso: today,
      earliestLoadDateIso: '2026-11-01',
    });
    expect(fullWindow.acute7dLoad).toBe(40);
    expect(fullWindow.chronic28dWeeklyLoad).toBe(40);
    expect(fullWindow.ratio).toBe(1);
  });
});
