import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import type { DayFeatureVector } from '../src/server/services/analytics/correlations.js';
import { buildExerciseTargetsForRoutine } from '../src/server/services/health-coach/pre-workout-planning.js';
import { buildPreWorkoutBriefing } from '../src/server/services/health-coach/pre-workout.js';
import {
  evaluateHypothesisRule,
  extractRuleMetricValue,
} from '../src/server/services/health-coach/scientist.js';
import { DISCOVERY_CANDIDATE_TEMPLATES } from '../src/server/services/health-coach/scientist-templates.js';
import { numberCheck } from '../src/server/services/health-coach/validate.js';
import { getTodayIsoMadrid, nowUnix, shiftDateIso } from '../src/server/utils/time.js';
import type { CoachHypothesisRuleDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];
const activeContexts: PetaoContext[] = [];

function createTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-coach-redteam-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
  });
  activeContexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (activeContexts.length > 0) {
    try {
      activeContexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // ignore close errors
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeDayVector(
  dateIso: string,
  overrides: Partial<DayFeatureVector> = {}
): DayFeatureVector {
  return {
    dateIso,
    steps: null,
    activeMinutes: null,
    activeCaloriesKcal: null,
    sleepMinutes: null,
    sleepDeepMinutes: null,
    sleepDeepPct: null,
    sleepDebt7dMinutes: null,
    bedtimeShifted: null,
    restingHrBpm: null,
    hrvMs: null,
    readinessScore: null,
    acwr: null,
    trainingLoad: null,
    effectiveSets: 0,
    climbingMinutes: 0,
    hasLoadWorkout: false,
    hasPreWorkout: false,
    hasAfternoonPreWorkout: false,
    workoutAvgRir: null,
    workoutPrCount: 0,
    workoutStartHour: null,
    hasClimbing: false,
    hasPullWorkout: false,
    weightedMuscleSets: {},
    cardiacEfficiency: null,
    intraSetRepDropPct: null,
    intraSetRirDrop: null,
    hasCheckin: false,
    perceivedEnergy: null,
    perceivedStress: null,
    tags: [],
    tagSet: new Set(),
    discomforts: {},
    maxDiscomfortSeverity: null,
    activeDiscomfortCount: 0,
    ...overrides,
  };
}

describe('Red Team 2B — Coach IA validate.numberCheck', () => {
  it('detects invented 19 kg and 47 series despite 60 YYYY-MM-DD dates, HH:MM clocks and minute durations', () => {
    const history = Array.from({ length: 60 }, (_, idx) => ({
      dateIso: shiftDateIso('2026-06-15', -idx),
      bedtime: '23:47',
      wakeTime: '07:19',
      sleepMinutes: 467, // 467 % 60 === 47
    }));
    const input = {
      rangeStart: '2026-04-17',
      rangeEnd: '2026-06-15',
      history,
    };

    const res = numberCheck('Subiste 19 kg y completaste 47 series esta semana.', input);
    expect(res.unmatched).toContain('19');
    expect(res.unmatched).toContain('47');
    expect(res.matched).toBe(0);
  });

  it('validates HH:MM clock times against allowedClockMinutes with ±2 min tolerance', () => {
    const input = {
      bedtime: '23:30',
      wakeTime: '07:15',
      history: [{ bedtime: '23:59', sleepMinutes: 450 }],
    };

    const okRes = numberCheck('Te acostaste a las 23:32 y despertaste a las 07:14.', input);
    expect(okRes.unmatched).toEqual([]);
    expect(okRes.matched).toBe(2);

    const wrapRes = numberCheck('Cierre nocturno a las 00:01.', input);
    expect(wrapRes.unmatched).toEqual([]);
    expect(wrapRes.matched).toBe(1);

    const badRes = numberCheck('Te acostaste a las 22:10 y despertaste a las 07:15.', input);
    expect(badRes.unmatched).toEqual(['22:10']);
    expect(badRes.matched).toBe(1);
  });
});

describe('Red Team 2B — Scientist walk-forward & templates', () => {
  it('fits reference medians strictly on trainDays (first 70%) without testDays leakage', () => {
    const rangeEnd = '2026-06-30';
    const rule: CoachHypothesisRuleDTO = {
      condition: { metric: 'activeMinutes', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'hrvMs', lagDays: 0, expectedDirection: 'up' },
      minSamplesPerGroup: 5,
    };

    const buildDayMap = (testActiveBoost: number) => {
      const map = new Map<string, DayFeatureVector>();
      for (let i = 0; i < 40; i += 1) {
        const dateIso = shiftDateIso(rangeEnd, -(39 - i));
        const isTest = i >= 28; // last 30%
        const activeBase = i % 2 === 0 ? 30 : 60;
        const activeMinutes = isTest ? activeBase + testActiveBoost : activeBase;
        const hrvMs = activeBase === 60 ? 75 : 55;
        map.set(dateIso, makeDayVector(dateIso, { activeMinutes, hrvMs }));
      }
      return map;
    };

    const goals = { sleepMinutes: 450, stepsWeekly: 70000, workoutDaysWeekly: 4 };
    const evalBaseline = evaluateHypothesisRule({
      rule,
      dayMap: buildDayMap(0),
      goals,
      rangeEnd,
      windowDays: 40,
    });
    const evalExtremeTest = evaluateHypothesisRule({
      rule,
      dayMap: buildDayMap(500),
      goals,
      rangeEnd,
      windowDays: 40,
    });

    // If medians leaked from testDays, baseline activeMinutes (30/60) in trainDays would ALL fall below the inflated median
    // and nB/nA would collapse dramatically. With train-only medians (45), train split stays balanced and identical.
    expect(evalBaseline.nA).toBe(20);
    expect(evalBaseline.nB).toBe(20);
    expect(evalExtremeTest.nA).toBeGreaterThanOrEqual(20);
    expect(evalExtremeTest.nB).toBeGreaterThanOrEqual(10);
    // Train half (14 high, 14 low) + test half (all 12 > train median 45) => nA=26, nB=14
    expect(evalExtremeTest.nA).toBe(26);
    expect(evalExtremeTest.nB).toBe(14);
  });

  it('prefers trainingAcwr over acwr in extractRuleMetricValue and retires sleep_debt_readiness templates', () => {
    const baseDay = makeDayVector('2026-06-15', { acwr: 1.1 });
    const withTrainingAcwr = { ...baseDay, trainingAcwr: 1.48 } as DayFeatureVector;
    expect(extractRuleMetricValue(withTrainingAcwr, 'acwr')).toBe(1.48);
    expect(extractRuleMetricValue(baseDay, 'acwr')).toBe(1.1);

    const tautological = DISCOVERY_CANDIDATE_TEMPLATES.filter(
      (t) => t.family === 'sleep_debt_readiness'
    );
    expect(tautological).toHaveLength(0);
  });
});

describe('Red Team 2B — Pre-Workout free_freshness & deload', () => {
  it('penalizes routines touching 3/3 severe discomfort in free_freshness and prefers healthy routine', () => {
    const ctx = createTestContext();
    const now = nowUnix();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    const d10 = shiftDateIso(todayIso, -10);
    const d3 = shiftDateIso(todayIso, -3);

    const benchId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Press Banca', 'press banca', 'chest', '["shoulders","triceps"]', 'barbell', 'weight', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );
    const squatId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Sentadilla', 'sentadilla', 'quads', '["glutes"]', 'barbell', 'weight', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );

    const pushId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_routines (name, description, color, created_at, updated_at)
           VALUES ('Push Hombro', 'Empuje', '#ef4444', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );
    const legId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_routines (name, description, color, created_at, updated_at)
           VALUES ('Pierna Sana', 'Pierna', '#10b981', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );

    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_routine_items (routine_id, exercise_id, sort_order, target_sets, target_reps_min, target_reps_max)
         VALUES (?, ?, 1, 3, 6, 8), (?, ?, 1, 3, 6, 8)`
      )
      .run(pushId, benchId, legId, squatId);

    // Push has not been trained for 10 days (higher raw rotation score), Legs trained 3 days ago
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, routine_id, created_at, updated_at)
         VALUES ('Push prev', ?, ?, 50, 'manual', ?, ?, ?), ('Legs prev', ?, ?, 50, 'manual', ?, ?, ?)`
      )
      .run(d10, now - 10 * 86400, pushId, now, now, d3, now - 3 * 86400, legId, now, now);

    const briefing = buildPreWorkoutBriefing({
      sqlite: ctx.dbCtx.sqlite,
      dataset: {
        todayIso,
        dailyLogs: [],
        bodyMetrics: [],
        workouts: [],
        dailyCheckins: [
          {
            dateIso: todayIso,
            energyScore: 4,
            stressScore: 2,
            tags: [],
            discomforts: { shoulder: 3 },
            notes: null,
          },
        ],
        goals: { sleepMinutes: 450, stepsWeekly: 70000 },
        profile: { heightCm: 178, birthDateIso: '1995-01-01', sex: 'male' },
      },
      routinePlan: { mode: 'free_freshness', sequence: [], skipPolicy: 'advance' },
      timeZone: 'Europe/Madrid',
    });

    expect(briefing.recommendedRoutine?.mode).toBe('free_freshness');
    // Push had +56 rotation advantage, but -60 severe shoulder discomfort flips choice to Pierna Sana
    expect(briefing.recommendedRoutine?.id).toBe(legId);
  });

  it('fills warning and alternativeRoutine in free_freshness when winning routine still has a conflict', () => {
    const ctx = createTestContext();
    const now = nowUnix();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    const d14 = shiftDateIso(todayIso, -14);
    const d1 = shiftDateIso(todayIso, -1);

    const benchId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Press Banca', 'press banca', 'chest', '["shoulders","triceps"]', 'barbell', 'weight', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );
    const squatId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Sentadilla', 'sentadilla', 'quads', '["glutes"]', 'barbell', 'weight', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );

    const pushId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_routines (name, description, color, created_at, updated_at)
           VALUES ('Push', 'Empuje', '#ef4444', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );
    const legId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_routines (name, description, color, created_at, updated_at)
           VALUES ('Pierna', 'Pierna', '#10b981', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );

    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_routine_items (routine_id, exercise_id, sort_order, target_sets, target_reps_min, target_reps_max)
         VALUES (?, ?, 1, 3, 6, 8), (?, ?, 1, 3, 6, 8)`
      )
      .run(pushId, benchId, legId, squatId);

    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, routine_id, created_at, updated_at)
         VALUES ('Push prev', ?, ?, 50, 'manual', ?, ?, ?), ('Legs prev', ?, ?, 50, 'manual', ?, ?, ?)`
      )
      .run(d14, now - 14 * 86400, pushId, now, now, d1, now - 86400, legId, now, now);

    const briefing = buildPreWorkoutBriefing({
      sqlite: ctx.dbCtx.sqlite,
      dataset: {
        todayIso,
        dailyLogs: [],
        bodyMetrics: [],
        workouts: [],
        dailyCheckins: [
          {
            dateIso: todayIso,
            energyScore: 3,
            stressScore: 2,
            tags: [],
            discomforts: { shoulder: 2 },
            notes: null,
          },
        ],
        goals: { sleepMinutes: 450, stepsWeekly: 70000 },
        profile: { heightCm: 178, birthDateIso: '1995-01-01', sex: 'male' },
      },
      routinePlan: { mode: 'free_freshness', sequence: [], skipPolicy: 'advance' },
      timeZone: 'Europe/Madrid',
    });

    // Push has +104 rotation advantage vs -25 moderate penalty, so it wins with warning + alternativeRoutine
    expect(briefing.recommendedRoutine?.id).toBe(pushId);
    expect(briefing.recommendedRoutine?.warning).toBeTruthy();
    expect(briefing.recommendedRoutine?.alternativeRoutine?.id).toBe(legId);
  });

  it('deload does not raise recommendedReps above target_reps_min', () => {
    const targets = buildExerciseTargetsForRoutine({
      routineItems: [
        {
          routine_id: 1,
          exercise_id: 10,
          exercise_name: 'Press Banca',
          muscle_group: 'chest',
          secondary_muscles_json: '["triceps"]',
          load_mode: 'weight',
          equipment: 'barbell',
          target_sets: 3,
          target_reps_min: 6,
          target_reps_max: 10,
        },
        {
          routine_id: 1,
          exercise_id: 11,
          exercise_name: 'Dominadas Asistidas',
          muscle_group: 'back',
          secondary_muscles_json: '["biceps"]',
          load_mode: 'assisted',
          equipment: 'machine',
          target_sets: 3,
          target_reps_min: 6,
          target_reps_max: 10,
        },
      ],
      workouts: [
        {
          id: 1,
          dateIso: '2026-06-10',
          startedAt: 1781080000,
          durationMinutes: 50,
          source: 'manual',
          name: 'Upper',
          routineName: 'Upper',
          preWorkout: false,
          linkedSource: null,
          exerciseType: null,
          caloriesKcal: null,
          avgHrBpm: null,
          activeZoneMinutes: null,
          sets: [
            {
              exerciseId: 10,
              exerciseName: 'Press Banca',
              muscleGroup: 'chest',
              secondaryMuscles: ['triceps'],
              loadMode: 'weight',
              equipment: 'barbell',
              setNumber: 1,
              loadUnit: null,
              loadLabel: null,
              weightKg: 80,
              reps: 10,
              rir: 1,
              setType: 'normal',
              isCompleted: true,
              isPr: false,
            },
            {
              exerciseId: 11,
              exerciseName: 'Dominadas Asistidas',
              muscleGroup: 'back',
              secondaryMuscles: ['biceps'],
              loadMode: 'assisted',
              equipment: 'machine',
              setNumber: 1,
              loadUnit: null,
              loadLabel: null,
              weightKg: 20,
              reps: 9.5,
              rir: 1,
              setType: 'normal',
              isCompleted: true,
              isPr: false,
            },
          ],
        },
      ],
      todayIso: '2026-06-15',
      trafficLight: 'red',
      systemicRed: true,
      freshnessByMuscle: new Map(),
    });

    expect(targets[0]?.progressionAction).toBe('deload');
    expect(targets[0]?.recommendedReps).toBe(6);
    expect(targets[1]?.progressionAction).toBe('deload');
    expect(targets[1]?.recommendedReps).toBe(6);
  });
});
