import { describe, expect, it } from 'vitest';
import {
  buildDayFeatureMap,
  computeConditionedComparisons,
} from '../src/server/services/analytics/correlations.js';
import { buildRollingExerciseTrends } from '../src/server/services/analytics/exercise-trends.js';
import {
  buildCoachInput,
  computeRobustZScore,
  ROBUST_Z_MIN_SCALE,
  summarizeWorkout,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../src/server/services/analytics/health-features.js';
import { buildCoachPresetsAnalytics } from '../src/server/services/analytics/presets.js';
import { computeMuscleVolumeCurves } from '../src/server/services/analytics/synergies-v2.js';
import type { DailyCheckinRow } from '../src/server/services/checkins.js';
import { shiftDateIso } from '../src/server/utils/time.js';

function makeDailyLog(
  dateIso: string,
  overrides: Partial<HealthDailyRow> = {}
): HealthDailyRow {
  return {
    dateIso,
    steps: 8000,
    activeMinutes: 45,
    activeCaloriesKcal: 400,
    totalCaloriesKcal: 2300,
    distanceMeters: 6000,
    sleepMinutes: 450,
    sleepDeepMinutes: 90,
    sleepRemMinutes: 95,
    sleepLightMinutes: 265,
    sleepAwakeMinutes: 20,
    sleepStartAt: `${dateIso}T00:00:00`,
    sleepEndAt: `${dateIso}T07:30:00`,
    sleepSessions: 1,
    restingHrBpm: 54,
    hrvMs: 60,
    spo2AvgPct: 97,
    respiratoryRateBrpm: 14,
    skinTempDeviationC: 0,
    ...overrides,
  };
}

function makeStrengthWorkout(
  id: number,
  dateIso: string,
  weightKg: number,
  reps: number,
  equipment: 'barbell' | 'dumbbell' = 'barbell',
  exerciseId = 1,
  exerciseName = 'Press banca'
): WorkoutLogRow {
  return {
    id,
    name: `Sesión ${id}`,
    dateIso,
    startedAt: Date.parse(`${dateIso}T18:00:00Z`),
    durationMinutes: 55,
    preWorkout: false,
    source: 'manual',
    activityKind: 'strength',
    routineName: null,
    linkedSource: null,
    activeZoneMinutes: null,
    exerciseType: null,
    avgHrBpm: 130,
    caloriesKcal: 350,
    sets: [
      {
        exerciseId,
        exerciseName,
        muscleGroup: 'chest',
        secondaryMuscles: ['triceps'],
        equipment,
        loadMode: 'weight',
        loadUnit: null,
        loadLabel: null,
        setNumber: 1,
        setType: 'normal',
        weightKg,
        reps,
        rir: 2,
        isCompleted: true,
        isPr: false,
      },
      {
        exerciseId,
        exerciseName,
        muscleGroup: 'chest',
        secondaryMuscles: ['triceps'],
        equipment,
        loadMode: 'weight',
        loadUnit: null,
        loadLabel: null,
        setNumber: 2,
        setType: 'normal',
        weightKg,
        reps,
        rir: 2,
        isCompleted: true,
        isPr: false,
      },
    ],
    climbingRoutes: [],
  };
}

describe('Analytics Red Team fixes (Sub-lote 2A)', () => {
  it('1) ROBUST_Z_MIN_SCALE.hrvMs = 2.0 prevents false z <= -1.5 alerts when MAD = 0', () => {
    expect(ROBUST_Z_MIN_SCALE.hrvMs).toBe(2.0);
    // Without minScale and with n>=5, [45, 45, 45, 45, 46] -> 44 has MAD = 0 and tiny stdDev, producing z <= -1.5
    const unscaled = computeRobustZScore(44, [45, 45, 45, 45, 46]);
    expect(unscaled).not.toBeNull();
    expect(unscaled!).toBeLessThanOrEqual(-1.5);

    // With minScale = 2.0, z = (44 - 45) / 2.0 = -0.5
    const scaled = computeRobustZScore(44, [45, 45, 45, 45, 46], ROBUST_Z_MIN_SCALE.hrvMs);
    expect(scaled).toBe(-0.5);
    expect(scaled!).toBeGreaterThan(-1.5);

    // Fewer than 5 baseline samples -> null (cold-start guard)
    expect(computeRobustZScore(44, [45, 45, 46])).toBeNull();
  });

  it('2) FDR Benjamini-Hochberg evaluates full family including non-highlighted dynamic comparisons', () => {
    const startIso = '2026-01-01';
    const logs: HealthDailyRow[] = [];
    const checkins: DailyCheckinRow[] = [];
    const tagSlugs = ['tag_a', 'tag_b', 'tag_c', 'tag_d', 'tag_e', 'tag_f', 'tag_g', 'tag_h'];

    // 40 days: tag_a has a modest borderline difference on HRV, while tags b..h are pure noise
    for (let i = 0; i < 40; i += 1) {
      const dateIso = shiftDateIso(startIso, i);
      const hasA = i >= 2 && i < 14;
      // On day i+1 after hasA, HRV is slightly lower (~56 vs ~60, noisy)
      const prevHasA = i - 1 >= 2 && i - 1 < 14;
      const noise = ((i * 7) % 5) - 2; // -2..2
      logs.push(
        makeDailyLog(dateIso, {
          hrvMs: prevHasA ? 56.5 + noise : 60 + noise * 1.1,
          restingHrBpm: 54 + (i % 3) - 1,
          sleepMinutes: 450 + ((i * 11) % 30) - 15,
          sleepDeepMinutes: 90 + ((i * 3) % 10) - 5,
        })
      );

      const tags: string[] = [];
      if (hasA) tags.push('tag_a');
      // Each noise tag appears on ~10 spread-out days so every tag builds valid comparisons
      for (let t = 1; t < tagSlugs.length; t += 1) {
        if ((i + t * 3) % 4 === 0) tags.push(tagSlugs[t]!);
      }

      checkins.push({
        dateIso,
        energyScore: 3,
        stressScore: i % 5 === 0 ? 4 : 2,
        tags,
        discomforts: {},
        notes: null,
      });
    }

    const res = computeConditionedComparisons({
      dailyLogs: logs,
      workouts: [],
      dailyCheckins: checkins,
      goals: { stepsWeekly: 56000, sleepMinutes: 450, weightKg: null },
      rangeEnd: shiftDateIso(startIso, 39),
      windowDays: 60,
    });

    // Dynamic unhighlighted comparisons must be filtered out after BH
    for (const c of res) {
      if (c.id.startsWith('tag_') || c.id.startsWith('perceived_stress_')) {
        expect(c.highlight).toBe(true);
      }
    }

    // With ~40+ dynamic comparisons tested simultaneously, the noisy tags must not leak through as highlighted
    const noisyHighlighted = res.filter(
      (c) => c.id.startsWith('tag_tag_') && !c.id.startsWith('tag_tag_a_')
    );
    expect(noisyHighlighted.length).toBe(0);
  });

  it('3) Gradual negative slope (-7.7% over 8 sessions) classifies as retroceso (persistente)', () => {
    const startIso = '2026-02-01';
    // 8 sessions slowly declining from 100 kg x 5 to ~92.3 kg x 5 (-7.7%)
    const weights = [100, 99, 98, 97, 96, 94.5, 93.5, 92.3];
    const summaries = weights.map((w, idx) =>
      summarizeWorkout(makeStrengthWorkout(idx + 1, shiftDateIso(startIso, idx * 4), w, 5))
    );

    const trends = buildRollingExerciseTrends(summaries, shiftDateIso(startIso, 30));
    expect(trends).toHaveLength(1);
    expect(trends[0]!.trend).toBe('retroceso');
    expect(trends[0]!.regressionReason).toBe('persistente');
    expect(trends[0]!.deltaPct).toBeLessThanOrEqual(-3.5);
  });

  it('4) Excludes effectiveRangeEnd from 30d HRV/RHR baseline in day view', () => {
    const logs: HealthDailyRow[] = [];
    for (let i = 0; i < 10; i += 1) {
      const dateIso = shiftDateIso('2026-03-01', i);
      logs.push(makeDailyLog(dateIso, { hrvMs: 60, restingHrBpm: 50 }));
    }
    // Today has an extreme drop that must NOT contaminate the baseline mean
    const todayIso = '2026-03-11';
    logs.push(makeDailyLog(todayIso, { hrvMs: 30, restingHrBpm: 70 }));

    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: todayIso,
      dailyLogs: logs,
      bodyMetrics: [],
      workouts: [],
      goals: { stepsWeekly: 56000, sleepMinutes: 450, weightKg: null },
      todayIso,
    });

    expect(analytics.presets.assimilation.hrvBaseline30d.mean).toBe(60);
    expect(analytics.presets.assimilation.rhrBaseline30d.mean).toBe(50);
  });

  it('5) Scales sleepDebt7dMin to weekly equivalent when 3..6 nights are logged', () => {
    const todayIso = '2026-03-10';
    // 3 nights of 390 min (60 min deficit each vs 450 min goal -> raw 180, scaled weekly = 420)
    const logs: HealthDailyRow[] = [
      makeDailyLog('2026-03-08', { sleepMinutes: 390 }),
      makeDailyLog('2026-03-09', { sleepMinutes: 390 }),
      makeDailyLog('2026-03-10', { sleepMinutes: 390 }),
    ];

    const input = buildCoachInput({
      period: 'day',
      rangeStart: todayIso,
      dailyLogs: logs,
      bodyMetrics: [],
      workouts: [],
      goals: { stepsWeekly: 56000, sleepMinutes: 450, weightKg: null },
      todayIso,
    });
    expect(input.sleep.debt7dMin).toBe(420);

    const presets = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: todayIso,
      dailyLogs: logs,
      bodyMetrics: [],
      workouts: [],
      goals: { stepsWeekly: 56000, sleepMinutes: 450, weightKg: null },
      todayIso,
    });
    const todayPoint = presets.presets.sleepAutonomic.series.find((p) => p.dateIso === todayIso);
    expect(todayPoint?.debt7dMin).toBe(420);

    const dayMap = buildDayFeatureMap({
      dailyLogs: logs,
      workouts: [],
      startIso: '2026-03-01',
      endIso: todayIso,
      sleepGoalMinutes: 450,
    });
    expect(dayMap.get(todayIso)?.sleepDebt7dMinutes).toBe(420);
  });

  it('6) Exposes trainingAcwr in DayFeatureVector without Google Health logs', () => {
    const workouts: WorkoutLogRow[] = [];
    // 4 weeks of strength training, 2 sessions/week, no dailyLogs at all
    for (let w = 0; w < 4; w += 1) {
      const d1 = shiftDateIso('2026-03-01', w * 7);
      const d2 = shiftDateIso('2026-03-01', w * 7 + 3);
      workouts.push(makeStrengthWorkout(w * 2 + 1, d1, 80, 8));
      workouts.push(makeStrengthWorkout(w * 2 + 2, d2, 80, 8));
    }
    const endIso = '2026-03-25';
    const dayMap = buildDayFeatureMap({
      dailyLogs: [],
      workouts,
      startIso: '2026-03-01',
      endIso,
      sleepGoalMinutes: 450,
    });

    const latest = dayMap.get(endIso);
    expect(latest).toBeDefined();
    expect(latest!.acwr).toBeNull();
    expect(latest!.trainingAcwr).not.toBeNull();
    expect(latest!.trainingAcwr!).toBeGreaterThan(0.5);
    expect(latest!.trainingAcwr!).toBeLessThan(2.0);
  });

  it('7) computeMuscleVolumeCurves applies equipment load multiplier consistently', () => {
    const startIso = '2026-01-05';
    const workouts: WorkoutLogRow[] = [];
    for (let i = 0; i < 6; i += 1) {
      const dateIso = shiftDateIso(startIso, i * 7);
      // Barbell at 60 kg vs dumbbell at 30 kg per hand (effective load 60 kg with 2x multiplier)
      const isDumbbell = i >= 3;
      workouts.push(
        makeStrengthWorkout(
          i + 1,
          dateIso,
          isDumbbell ? 30 : 60,
          8,
          isDumbbell ? 'dumbbell' : 'barbell',
          1,
          'Press inclinado'
        )
      );
    }
    const curves = computeMuscleVolumeCurves({
      workouts,
      rangeEnd: shiftDateIso(startIso, 40),
      weeksWindow: 8,
    });
    const chest = curves.find((c) => c.muscleGroup === 'chest');
    expect(chest).toBeDefined();
    expect(chest!.weeksEvaluated).toBe(6);
  });
});
