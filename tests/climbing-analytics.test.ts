import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { ensureClimbingVScaleRescored, runMigrations } from '../src/server/db/migrate.js';
import {
  climbingColorForScore,
  formatApproxGradeFromScore,
  hardestClimbingColor,
  parseManualClimbingGradeScore,
} from '../src/shared/climbing.js';
import {
  buildAttemptsDistribution,
  buildClimbingMonthlyEvolution,
  buildClimbingPyramid,
  computeClimbingStrengthInterference,
} from '../src/server/services/analytics/climbing.js';
import type { ClimbingRouteLogRow, WorkoutLogRow } from '../src/server/services/analytics/health-features.js';

function epochSec(isoUtc: string): number {
  return Math.floor(new Date(isoUtc).getTime() / 1000);
}

function makeRoute(overrides: Partial<ClimbingRouteLogRow> = {}): ClimbingRouteLogRow {
  return {
    routeNumber: 1,
    colors: ['orange'],
    manualGrade: null,
    gradeScore: 40,
    displayLabel: 'Naranja (V+-6A+)',
    shortBadge: 'Naranja (V+-6A+)',
    attempts: 1,
    isCompleted: true,
    isPr: false,
    ...overrides,
  };
}

function makeClimbingWorkout(
  id: number,
  isoUtc: string,
  opts: {
    durationMinutes?: number;
    avgHrBpm?: number | null;
    routes?: ClimbingRouteLogRow[];
    source?: string;
  } = {}
): WorkoutLogRow {
  return {
    id,
    dateIso: isoUtc.slice(0, 10),
    startedAt: epochSec(isoUtc),
    durationMinutes: opts.durationMinutes ?? 90,
    name: 'Escalada indoor',
    routineName: null,
    preWorkout: false,
    source: opts.source ?? 'manual',
    exerciseType: 'INDOOR_CLIMBING',
    activityKind: 'indoor_climbing',
    linkedSource: null,
    caloriesKcal: 650,
    avgHrBpm: opts.avgHrBpm === undefined ? 124 : opts.avgHrBpm,
    activeZoneMinutes: 35,
    sets: [],
    climbingRoutes: opts.routes ?? [],
  };
}

function makePullWorkout(
  id: number,
  isoUtc: string,
  opts: {
    durationMinutes?: number;
    avgHrBpm?: number | null;
    sets?: WorkoutLogRow['sets'];
  } = {}
): WorkoutLogRow {
  return {
    id,
    dateIso: isoUtc.slice(0, 10),
    startedAt: epochSec(isoUtc),
    durationMinutes: opts.durationMinutes ?? 60,
    name: 'Tirón A',
    routineName: 'Tirón',
    preWorkout: false,
    source: 'manual',
    exerciseType: 'STRENGTH_TRAINING',
    activityKind: 'strength',
    linkedSource: null,
    caloriesKcal: 420,
    avgHrBpm: opts.avgHrBpm === undefined ? 118 : opts.avgHrBpm,
    activeZoneMinutes: 25,
    sets: opts.sets ?? [
      {
        exerciseId: 10,
        exerciseName: 'Dominadas lastradas',
        muscleGroup: 'back',
        equipment: 'bodyweight',
        loadMode: 'weight',
        loadUnit: null,
        loadLabel: null,
        setNumber: 1,
        setType: 'normal',
        weightKg: 90,
        reps: 5,
        rir: 2,
        isCompleted: true,
        isPr: false,
      },
    ],
    climbingRoutes: [],
  };
}

describe('climbing shared helpers', () => {
  it('selecciona el color más difícil, mapea score a color y aproxima grado francés', () => {
    expect(hardestClimbingColor(['orange', 'yellow'])).toBe('yellow');
    expect(hardestClimbingColor(['purple', 'blue'])).toBe('purple');
    expect(hardestClimbingColor([])).toBeNull();

    expect(climbingColorForScore(45)).toBe('yellow'); // 45 equidista entre 40 y 50 -> empate al más difícil
    expect(climbingColorForScore(68)).toBe('red');
    expect(climbingColorForScore(0)).toBeNull();

    expect(formatApproxGradeFromScore(45)).toBe('6A+');
    expect(formatApproxGradeFromScore(68)).toBe('7A');
    expect(formatApproxGradeFromScore(0)).toBe('—');
  });
});

describe('buildClimbingPyramid & buildAttemptsDistribution', () => {
  it('cuenta rutas multicolor una sola vez en el color más difícil y mapea grado manual', () => {
    const routes: ClimbingRouteLogRow[] = [
      makeRoute({ colors: ['orange', 'yellow'], gradeScore: 45, attempts: 1, isCompleted: true }),
      makeRoute({ colors: ['orange'], gradeScore: 40, attempts: 2, isCompleted: true }),
      makeRoute({ colors: ['orange'], gradeScore: 40, attempts: 4, isCompleted: true }),
      makeRoute({ colors: [], manualGrade: '6C', gradeScore: 60, attempts: 3, isCompleted: false }),
      makeRoute({ colors: ['blue'], gradeScore: 25, attempts: 1, isCompleted: true }),
    ];

    const pyramid = buildClimbingPyramid(routes);
    // Orden descendente: purple (6C=60 -> más cerca de 58), yellow, orange, blue
    expect(pyramid.map((l) => l.color)).toEqual(['purple', 'yellow', 'orange', 'blue']);

    const yellow = pyramid.find((l) => l.color === 'yellow')!;
    expect(yellow.sends).toBe(1);
    expect(yellow.flashSends).toBe(1);
    expect(yellow.attemptedOnly).toBe(0);

    const orange = pyramid.find((l) => l.color === 'orange')!;
    expect(orange.sends).toBe(2);
    expect(orange.flashSends).toBe(0);

    const purple = pyramid.find((l) => l.color === 'purple')!;
    expect(purple.sends).toBe(0);
    expect(purple.attemptedOnly).toBe(1);

    const dist = buildAttemptsDistribution(routes);
    expect(dist).toEqual({
      flash: 2,
      twoToThree: 1,
      fourPlus: 1,
      projects: 1,
    });
  });
});

describe('buildClimbingMonthlyEvolution', () => {
  it('devuelve 12 meses cruzando cambio de año y distingue rutas, telemetría y vacíos', () => {
    const history: WorkoutLogRow[] = [
      makeClimbingWorkout(1, '2026-01-15T18:00:00Z', {
        durationMinutes: 100,
        source: 'google_health',
        routes: [],
      }),
      makeClimbingWorkout(2, '2026-12-05T18:00:00Z', {
        durationMinutes: 80,
        routes: [
          makeRoute({ colors: ['orange'], gradeScore: 40, attempts: 1, isCompleted: true }),
          makeRoute({
            colors: ['yellow'],
            manualGrade: '6B',
            shortBadge: '6B',
            gradeScore: 50,
            attempts: 2,
            isCompleted: true,
          }),
          makeRoute({ colors: ['purple'], gradeScore: 58, attempts: 3, isCompleted: false }),
        ],
      }),
      makeClimbingWorkout(3, '2026-12-10T18:00:00Z', {
        durationMinutes: 95,
        routes: [
          makeRoute({
            colors: ['red'],
            manualGrade: '6C+',
            shortBadge: '6C+',
            gradeScore: 65,
            attempts: 1,
            isCompleted: true,
          }),
        ],
      }),
    ];

    const monthly = buildClimbingMonthlyEvolution({
      history,
      rangeEnd: '2026-12-12',
      months: 12,
    });

    expect(monthly).toHaveLength(12);
    expect(monthly[0]!.monthIso).toBe('2026-01');
    expect(monthly[11]!.monthIso).toBe('2026-12');

    expect(monthly[0]).toMatchObject({
      dataLayer: 'telemetria',
      sessions: 1,
      minutes: 100,
      routes: 0,
      sends: 0,
      maxSendScore: null,
    });

    expect(monthly[1]).toMatchObject({
      monthIso: '2026-02',
      dataLayer: 'vacio',
      sessions: 0,
    });

    expect(monthly[11]).toMatchObject({
      monthIso: '2026-12',
      dataLayer: 'rutas',
      sessions: 2,
      minutes: 175,
      routes: 4,
      sends: 3,
      flashRatePct: 66.7,
      maxSendScore: 65,
      maxSendLabel: '6C+',
      medianSendScore: 50,
    });
  });
});

describe('computeClimbingStrengthInterference', () => {
  it('marca insuficiente con n < 3 y respeta límites de 48h y 72h', () => {
    const workouts: WorkoutLogRow[] = [
      makeClimbingWorkout(1, '2026-12-01T18:00:00Z', { durationMinutes: 60 }), // termina 19:00
      makePullWorkout(2, '2026-12-03T11:00:00Z'), // Δ = 40h -> within48h
      makeClimbingWorkout(3, '2026-12-05T18:00:00Z', { durationMinutes: 60 }), // termina 19:00
      makePullWorkout(4, '2026-12-08T18:00:00Z'), // Δ = 71h -> 48-72h
      makeClimbingWorkout(5, '2026-12-10T18:00:00Z', { durationMinutes: 60 }), // termina 19:00
      makePullWorkout(6, '2026-12-13T20:00:00Z'), // Δ = 73h -> without
    ];

    const res = computeClimbingStrengthInterference({
      workouts,
      rangeEnd: '2026-12-14',
      windowDays: 120,
    });

    const e1rm = res.find((r) => r.id === 'climb_to_pull_e1rm')!;
    expect(e1rm.verdict).toBe('insuficiente');
    expect(e1rm.withN).toBe(2);
    expect(e1rm.within48hN).toBe(1);
    expect(e1rm.from48to72hN).toBe(1);
    expect(e1rm.withoutN).toBe(1);
    expect(e1rm.interpretation).toContain('Datos insuficientes');
  });

  it('detecta interferencia de e1RM de tirón normalizado entre dominadas y curl, y proxies descriptivos', () => {
    const workouts: WorkoutLogRow[] = [
      // 3 sesiones de tirón SIN escalada previa (peso alto: 100kg dominadas / 40kg curl)
      makePullWorkout(1, '2026-10-01T18:00:00Z', {
        avgHrBpm: 115,
        sets: [
          {
            exerciseId: 10,
            exerciseName: 'Dominadas',
            muscleGroup: 'back',
            equipment: 'bodyweight',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: 100,
            reps: 5,
            rir: 2,
            isCompleted: true,
            isPr: false,
          },
        ],
      }),
      makePullWorkout(2, '2026-10-06T18:00:00Z', {
        avgHrBpm: 116,
        sets: [
          {
            exerciseId: 20,
            exerciseName: 'Curl barra',
            muscleGroup: 'biceps',
            equipment: 'barbell',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: 40,
            reps: 8,
            rir: 2,
            isCompleted: true,
            isPr: false,
          },
        ],
      }),
      makePullWorkout(3, '2026-10-12T18:00:00Z', {
        avgHrBpm: 114,
        sets: [
          {
            exerciseId: 10,
            exerciseName: 'Dominadas',
            muscleGroup: 'back',
            equipment: 'bodyweight',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: 102,
            reps: 5,
            rir: 2,
            isCompleted: true,
            isPr: false,
          },
        ],
      }),
      // 3 pares escalada -> tirón en <= 48h con caída notable de rendimiento (~-15%)
      makeClimbingWorkout(10, '2026-10-20T18:00:00Z', { durationMinutes: 90, avgHrBpm: 122 }),
      makePullWorkout(11, '2026-10-21T18:00:00Z', {
        avgHrBpm: 128,
        sets: [
          {
            exerciseId: 10,
            exerciseName: 'Dominadas',
            muscleGroup: 'back',
            equipment: 'bodyweight',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: 84,
            reps: 5,
            rir: 1,
            isCompleted: true,
            isPr: false,
          },
        ],
      }),
      makeClimbingWorkout(12, '2026-10-27T18:00:00Z', { durationMinutes: 90, avgHrBpm: 124 }),
      makePullWorkout(13, '2026-10-28T18:00:00Z', {
        avgHrBpm: 127,
        sets: [
          {
            exerciseId: 20,
            exerciseName: 'Curl barra',
            muscleGroup: 'biceps',
            equipment: 'barbell',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: 34,
            reps: 8,
            rir: 1,
            isCompleted: true,
            isPr: false,
          },
        ],
      }),
      makeClimbingWorkout(14, '2026-11-04T18:00:00Z', { durationMinutes: 90, avgHrBpm: 125 }),
      makePullWorkout(15, '2026-11-05T18:00:00Z', {
        avgHrBpm: 130,
        sets: [
          {
            exerciseId: 10,
            exerciseName: 'Dominadas',
            muscleGroup: 'back',
            equipment: 'bodyweight',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: 85,
            reps: 5,
            rir: 1,
            isCompleted: true,
            isPr: false,
          },
        ],
      }),
    ];

    const res = computeClimbingStrengthInterference({
      workouts,
      rangeEnd: '2026-11-10',
      windowDays: 120,
    });

    const e1rm = res.find((r) => r.id === 'climb_to_pull_e1rm')!;
    expect(e1rm.withN).toBe(3);
    expect(e1rm.withoutN).toBe(3);
    expect(e1rm.verdict).toBe('interferencia');
    expect(e1rm.delta!).toBeLessThan(-5);

    const proxy = res.find((r) => r.id === 'climb_to_strength_proxy')!;
    expect(proxy.verdict).toBe('descriptivo');
    expect(proxy.withN).toBe(3);
    expect(proxy.withoutN).toBe(3);
    expect(proxy.withMean!).toBeGreaterThan(proxy.withoutMean!);
  });

  it('mapea V-scale estándar a Fontainebleau y formatea grados > 8A sin truncar', () => {
    expect(parseManualClimbingGradeScore('V0')).toBe(25);
    expect(parseManualClimbingGradeScore('V11')).toBe(100);
    expect(parseManualClimbingGradeScore('V17')).toBe(130);
    expect(formatApproxGradeFromScore(100)).toBe('8A');
    expect(formatApproxGradeFromScore(110)).toBe('8B');
    expect(formatApproxGradeFromScore(130)).toBe('9A');
  });

  it('ensureClimbingVScaleRescored recalcula grade_score e is_pr idempotentemente para V-scale legado (#191)', () => {
    const db = new Database(':memory:');
    try {
      runMigrations(db);
      // Simulamos filas legadas antes de #191: V2 con score antiguo 45 y V3 con score antiguo 50 (o V2=45 > V3=40 nuevo)
      db.prepare(`DELETE FROM app_settings WHERE key = 'migration.climbing_vscale_v2'`).run();
      const w1 = Number(
        db
          .prepare(
            `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
             VALUES ('Escalada 1', '2026-10-01', 1790800000, 60, 'manual', 1790800000, 1790800000)`
          )
          .run().lastInsertRowid
      );
      const w2 = Number(
        db
          .prepare(
            `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
             VALUES ('Escalada 2', '2026-10-05', 1791145600, 60, 'manual', 1791145600, 1791145600)`
          )
          .run().lastInsertRowid
      );
      db.prepare(
        `INSERT INTO fitness_climbing_routes (workout_id, route_number, colors_json, manual_grade, grade_score, attempts, is_completed, is_pr, created_at)
         VALUES (?, 1, '[]', 'V2', 45, 1, 1, 0, 1790800000), (?, 1, '[]', 'V3', 40, 1, 1, 0, 1791145600)`
      ).run(w1, w2);

      ensureClimbingVScaleRescored(db);
      ensureClimbingVScaleRescored(db); // idempotente

      const rows = db
        .prepare('SELECT manual_grade, grade_score, is_pr FROM fitness_climbing_routes ORDER BY id ASC')
        .all() as Array<{ manual_grade: string; grade_score: number; is_pr: number }>;
      expect(rows[0]).toEqual({ manual_grade: 'V2', grade_score: 35, is_pr: 0 });
      expect(rows[1]).toEqual({ manual_grade: 'V3', grade_score: 40, is_pr: 1 });
    } finally {
      db.close();
    }
  });
});
