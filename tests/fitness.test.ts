import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { ensureAssistedLoadModeV1, ensureMuscleTaxonomyV2, runMigrations } from '../src/server/db/migrate.js';
import {
  classifyWorkoutActivity,
  computeEstimated1Rm,
  FitnessService,
  normalizeExerciseName,
} from '../src/server/services/fitness.js';
import type {
  BodyMetricDTO,
  ExerciseHistoryPointDTO,
  ExternalSummaryDTO,
  FitnessExerciseDTO,
  FitnessOverviewDTO,
  FitnessRoutineDTO,
  FitnessWorkoutDTO,
} from '../src/shared/types.js';
import { getTodayIsoMadrid, shiftDateIso } from '../src/server/utils/time.js';

const tempDirs: string[] = [];

function createFitnessTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-fitness-'));
  tempDirs.push(dir);
  return createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
  });
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie');
  expect(cookie).toBeTruthy();
  return cookie!.split(';')[0]!;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('M4 Fase 1 - Fitness (Ejercicios, Rutinas, Entrenos con Historial Previo y Cuerpo)', () => {
  it('imports library exercises idempotently, prevents accent-insensitive duplicates, and archives exercises with workout history on delete', async () => {
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const seedRes = await ctx.app.request('/api/fitness/exercises/from-library', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          slugs: ['press-inclinado-mancuernas', 'press-banca-barra', 'cruces-polea-bajo-alto'],
        }),
      });
      expect(seedRes.status).toBe(201);
      const seeded = (await seedRes.json()) as { inserted: number; exercises: FitnessExerciseDTO[] };
      expect(seeded.inserted).toBe(3);

      // Re-importing is idempotent
      const seedAgain = await ctx.app.request('/api/fitness/exercises/from-library', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          slugs: ['press-inclinado-mancuernas', 'press-banca-barra', 'cruces-polea-bajo-alto'],
        }),
      });
      expect(seedAgain.status).toBe(201);
      const seededAgainBody = (await seedAgain.json()) as { inserted: number };
      expect(seededAgainBody.inserted).toBe(0);

      // Create custom exercise and verify accent-insensitive duplicate check
      const createRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: ' Extensión de Cuádriceps ',
          muscleGroup: 'quads',
          equipment: 'machine',
        }),
      });
      expect(createRes.status).toBe(201);
      const customEx = (await createRes.json()) as FitnessExerciseDTO;

      const dupRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'extension de cuadriceps',
          muscleGroup: 'quads',
          equipment: 'machine',
        }),
      });
      expect(dupRes.status).toBe(400);

      // Log a workout with customEx, then delete customEx -> must soft-archive instead of deleting workout sets
      const wRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Pierna rápida',
          sets: [{ exerciseId: customEx.id, weightKg: 60, reps: 12 }],
        }),
      });
      expect(wRes.status).toBe(201);

      const delRes = await ctx.app.request(`/api/fitness/exercises/${customEx.id}`, {
        method: 'DELETE',
        headers,
      });
      expect(delRes.status).toBe(200);

      const activeList = (await (
        await ctx.app.request('/api/fitness/exercises', { headers })
      ).json()) as { items: FitnessExerciseDTO[] };
      expect(activeList.items.some((e) => e.id === customEx.id)).toBe(false);

      const allList = (await (
        await ctx.app.request('/api/fitness/exercises?archived=1', { headers })
      ).json()) as { items: FitnessExerciseDTO[] };
      const archivedItem = allList.items.find((e) => e.id === customEx.id);
      expect(archivedItem?.archived).toBe(true);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('tracks routines, previous session marks, chronological PRs, and exercise progression history', async () => {
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();
      const sevenDaysAgoIso = shiftDateIso(todayIso, -7);

      const bench = (await (
        await ctx.app.request('/api/fitness/exercises', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Press de banca',
            muscleGroup: 'chest',
            equipment: 'barbell',
          }),
        })
      ).json()) as FitnessExerciseDTO;

      const pullup = (await (
        await ctx.app.request('/api/fitness/exercises', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Dominadas',
            muscleGroup: 'back',
            equipment: 'bodyweight',
          }),
        })
      ).json()) as FitnessExerciseDTO;

      // Create routine (without restSeconds)
      const rtRes = await ctx.app.request('/api/fitness/routines', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Torso A',
          description: 'Fuerza torso',
          color: '#ec4899',
          items: [
            { exerciseId: bench.id, targetSets: 3, targetRepsMin: 6, targetRepsMax: 8 },
            { exerciseId: pullup.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10 },
          ],
        }),
      });
      expect(rtRes.status).toBe(201);
      const routine = (await rtRes.json()) as FitnessRoutineDTO;
      expect(routine.items).toHaveLength(2);
      expect(routine.items[0]!.previousSession).toBeNull();
      expect('restSeconds' in routine.items[0]!).toBe(false);

      // Session 1 (7 days ago): establishes baseline -> 0 PRs
      const w1Res = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          routineId: routine.id,
          name: 'Torso A',
          dateIso: sevenDaysAgoIso,
          durationMinutes: 55,
          sets: [
            { exerciseId: bench.id, setType: 'warmup', weightKg: 50, reps: 10 },
            { exerciseId: bench.id, setType: 'normal', weightKg: 80, reps: 8, rir: 2 },
            { exerciseId: bench.id, setType: 'normal', weightKg: 80, reps: 7, rir: 1 },
            { exerciseId: pullup.id, setType: 'normal', weightKg: 0, reps: 10 },
          ],
        }),
      });
      expect(w1Res.status).toBe(201);
      const w1 = (await w1Res.json()) as FitnessWorkoutDTO;
      expect(w1.prCount).toBe(0);
      expect(w1.totalVolumeKg).toBe(80 * 8 + 80 * 7);

      // Routine now exposes previousSession marks from Session 1!
      const routinesAfterW1 = (await (
        await ctx.app.request('/api/fitness/routines', { headers })
      ).json()) as { items: FitnessRoutineDTO[] };
      const rtAfterW1 = routinesAfterW1.items[0]!;
      expect(rtAfterW1.lastPerformedDateIso).toBe(sevenDaysAgoIso);
      expect(rtAfterW1.items[0]!.previousSession?.dateIso).toBe(sevenDaysAgoIso);
      expect(rtAfterW1.items[0]!.previousSession?.sets).toHaveLength(3);
      expect(rtAfterW1.items[0]!.previousSession?.sets[1]).toMatchObject({
        weightKg: 80,
        reps: 8,
        rir: 2,
      });

      // Session 2 (today): beats bench 1RM (82.5 x 8) and bodyweight pullups (12 reps) -> 2 PRs!
      const w2Res = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          routineId: routine.id,
          name: 'Torso A',
          dateIso: todayIso,
          durationMinutes: 60,
          sets: [
            { exerciseId: bench.id, setType: 'warmup', weightKg: 100, reps: 5 }, // warmup must NOT trigger PR
            { exerciseId: bench.id, setType: 'normal', weightKg: 80, reps: 8 }, // ties baseline -> no PR
            { exerciseId: bench.id, setType: 'normal', weightKg: 82.5, reps: 8 }, // beats baseline -> PR!
            { exerciseId: pullup.id, setType: 'normal', weightKg: 0, reps: 12 }, // beats 10 reps -> PR!
          ],
        }),
      });
      expect(w2Res.status).toBe(201);
      const w2 = (await w2Res.json()) as FitnessWorkoutDTO;
      expect(w2.prCount).toBe(2);
      expect(w2.sets[0]!.isPr).toBe(false);
      expect(w2.sets[1]!.isPr).toBe(false);
      expect(w2.sets[2]!.isPr).toBe(true);
      expect(w2.sets[3]!.isPr).toBe(true);

      // Exercise progression history
      const histRes = await ctx.app.request(`/api/fitness/exercises/${bench.id}/history`, {
        headers,
      });
      expect(histRes.status).toBe(200);
      const hist = (await histRes.json()) as { items: ExerciseHistoryPointDTO[] };
      expect(hist.items).toHaveLength(2);
      expect(hist.items[0]!.maxWeightKg).toBe(80);
      expect(hist.items[1]!.maxWeightKg).toBe(82.5);
      expect(hist.items[1]!.estimated1RmKg).toBeGreaterThan(hist.items[0]!.estimated1RmKg);

      // Weekly streak should be 2 consecutive weeks
      const overview = (await (
        await ctx.app.request('/api/fitness/overview', { headers })
      ).json()) as FitnessOverviewDTO;
      expect(overview.summary.currentStreakWeeks).toBe(2);
      expect(overview.summary.prsThisYear).toBeGreaterThanOrEqual(1);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('upserts body metrics without overwriting other fields on the same day, isolates sources, and populates Mi Día dashboard', async () => {
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();
      const thirtyFiveDaysAgo = shiftDateIso(todayIso, -35);

      // Baseline weight 35 days ago: 80.2 kg
      const mOldRes = await ctx.app.request('/api/fitness/body-metrics', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dateIso: thirtyFiveDaysAgo,
          weightKg: 80.2,
        }),
      });
      expect(mOldRes.status).toBe(201);

      // Morning weight today: 78.6 kg
      const mToday1 = await ctx.app.request('/api/fitness/body-metrics', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dateIso: todayIso,
          weightKg: 78.6,
          bodyFatPct: 15.4,
        }),
      });
      expect(mToday1.status).toBe(201);

      // Evening waist measurement today (without passing weightKg): merges into today's manual record!
      const mToday2 = await ctx.app.request('/api/fitness/body-metrics', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dateIso: todayIso,
          waistCm: 82.5,
        }),
      });
      expect(mToday2.status).toBe(201);
      const merged = (await mToday2.json()) as BodyMetricDTO;
      expect(merged.weightKg).toBe(78.6);
      expect(merged.bodyFatPct).toBe(15.4);
      expect(merged.waistCm).toBe(82.5);

      // External source ('fitbit') on same date creates a separate row without clobbering manual perimeters
      const mFitbit = await ctx.app.request('/api/fitness/body-metrics', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dateIso: todayIso,
          source: 'fitbit',
          weightKg: 78.5,
        }),
      });
      expect(mFitbit.status).toBe(201);

      const listBody = (await (
        await ctx.app.request('/api/fitness/body-metrics', { headers })
      ).json()) as { items: BodyMetricDTO[] };
      expect(listBody.items).toHaveLength(3);

      // Check External summary integration
      const dashRes = await ctx.app.request('/api/v1/summary', { headers });
      expect(dashRes.status).toBe(200);
      const dash = (await dashRes.json()) as ExternalSummaryDTO;
      expect(dash.fitnessSummary.latestWeightKg).toBe(78.5);
      expect(dash.fitnessSummary.weightDelta30dKg).toBe(-1.7);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('supports optional equipment on exercises and separates PRs, previous marks, and history by equipment', async () => {
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();
      const fourDaysAgo = shiftDateIso(todayIso, -4);
      const twoDaysAgo = shiftDateIso(todayIso, -2);

      // Create exercise without specifying equipment
      const exRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Press de pecho',
          muscleGroup: 'chest',
        }),
      });
      expect(exRes.status).toBe(201);
      const ex = (await exRes.json()) as FitnessExerciseDTO;
      expect(ex.equipment).toBeNull();
      expect(ex.byEquipment).toEqual([]);

      // Session 1 (4 days ago) with dumbbell: baseline for dumbbell (30kg x 8) -> 0 PRs
      const wDumbbell1 = (await (
        await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Pecho mancuerna 1',
            dateIso: fourDaysAgo,
            sets: [{ exerciseId: ex.id, equipment: 'dumbbell', weightKg: 30, reps: 8 }],
          }),
        })
      ).json()) as FitnessWorkoutDTO;
      expect(wDumbbell1.prCount).toBe(0);
      expect(wDumbbell1.sets[0]!.equipment).toBe('dumbbell');

      // Session 2 (2 days ago) with machine (80kg x 10): first machine session -> baseline for machine, 0 PRs!
      const wMachine1 = (await (
        await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Pecho máquina 1',
            dateIso: twoDaysAgo,
            sets: [{ exerciseId: ex.id, equipment: 'machine', weightKg: 80, reps: 10 }],
          }),
        })
      ).json()) as FitnessWorkoutDTO;
      expect(wMachine1.prCount).toBe(0);

      // Session 3 (today) with dumbbell (32kg x 8): beats dumbbell 30kg even though machine was 80kg -> 1 PR!
      const wDumbbell2 = (await (
        await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Pecho mancuerna 2',
            dateIso: todayIso,
            sets: [{ exerciseId: ex.id, equipment: 'dumbbell', weightKg: 32, reps: 8 }],
          }),
        })
      ).json()) as FitnessWorkoutDTO;
      expect(wDumbbell2.prCount).toBe(1);

      // Verify byEquipment stats on exercise catalog
      const listRes = (await (
        await ctx.app.request('/api/fitness/exercises', { headers })
      ).json()) as { items: FitnessExerciseDTO[] };
      const fetched = listRes.items.find((i) => i.id === ex.id)!;
      expect(fetched.workoutCount).toBe(3);
      expect(fetched.byEquipment).toHaveLength(2);
      const dbStats = fetched.byEquipment.find((b) => b.equipment === 'dumbbell')!;
      const mcStats = fetched.byEquipment.find((b) => b.equipment === 'machine')!;
      expect(dbStats.bestWeightKg).toBe(32);
      expect(dbStats.workoutCount).toBe(2);
      expect(dbStats.previousSession?.sets[0]?.weightKg).toBe(32);
      expect(mcStats.bestWeightKg).toBe(80);
      expect(mcStats.workoutCount).toBe(1);
      expect(mcStats.previousSession?.sets[0]?.weightKg).toBe(80);

      // Verify history filtered by equipment
      const histDb = (await (
        await ctx.app.request(`/api/fitness/exercises/${ex.id}/history?equipment=dumbbell`, {
          headers,
        })
      ).json()) as { items: ExerciseHistoryPointDTO[] };
      expect(histDb.items).toHaveLength(2);
      expect(histDb.items.every((pt) => pt.equipment === 'dumbbell')).toBe(true);

      const histMc = (await (
        await ctx.app.request(`/api/fitness/exercises/${ex.id}/history?equipment=machine`, {
          headers,
        })
      ).json()) as { items: ExerciseHistoryPointDTO[] };
      expect(histMc.items).toHaveLength(1);
      expect(histMc.items[0]!.maxWeightKg).toBe(80);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('migrates legacy fitness_exercises (NOT NULL equipment) and drops rest_seconds without breaking FKs', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'traza-fitness-schema-mig-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'legacy-fitness.db');
    const sqlite = new Database(dbPath);
    try {
      sqlite.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE fitness_exercises (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          norm_name TEXT NOT NULL,
          muscle_group TEXT NOT NULL DEFAULT 'other',
          equipment TEXT NOT NULL DEFAULT 'barbell',
          notes TEXT,
          archived INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE fitness_routines (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          description TEXT,
          color TEXT NOT NULL DEFAULT '#ec4899',
          sort_order INTEGER NOT NULL DEFAULT 0,
          archived INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE fitness_routine_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          routine_id INTEGER NOT NULL REFERENCES fitness_routines(id) ON DELETE CASCADE,
          exercise_id INTEGER NOT NULL REFERENCES fitness_exercises(id) ON DELETE CASCADE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          target_sets INTEGER NOT NULL DEFAULT 3,
          target_reps_min INTEGER NOT NULL DEFAULT 8,
          target_reps_max INTEGER,
          rest_seconds INTEGER NOT NULL DEFAULT 90,
          notes TEXT
        );
        CREATE TABLE fitness_workouts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          routine_id INTEGER REFERENCES fitness_routines(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          date_iso TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          finished_at INTEGER,
          duration_minutes INTEGER NOT NULL DEFAULT 0,
          notes TEXT,
          source TEXT NOT NULL DEFAULT 'manual',
          external_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE fitness_workout_sets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          workout_id INTEGER NOT NULL REFERENCES fitness_workouts(id) ON DELETE CASCADE,
          exercise_id INTEGER NOT NULL REFERENCES fitness_exercises(id) ON DELETE CASCADE,
          set_number INTEGER NOT NULL DEFAULT 1,
          set_type TEXT NOT NULL DEFAULT 'normal',
          weight_kg REAL NOT NULL DEFAULT 0,
          reps INTEGER NOT NULL DEFAULT 0,
          rir REAL,
          is_completed INTEGER NOT NULL DEFAULT 1,
          is_pr INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
        INSERT INTO fitness_exercises (id, name, norm_name, muscle_group, equipment, created_at, updated_at)
        VALUES (1, 'Press banca', 'press banca', 'chest', 'barbell', 1764500000, 1764500000);
        INSERT INTO fitness_routines (id, name, created_at, updated_at)
        VALUES (1, 'Torso', 1764500000, 1764500000);
        INSERT INTO fitness_routine_items (routine_id, exercise_id, rest_seconds) VALUES (1, 1, 120);
        INSERT INTO fitness_workouts (id, routine_id, name, date_iso, started_at, duration_minutes, created_at, updated_at)
        VALUES (1, 1, 'Torso', '2026-11-30', 1764500000, 45, 1764500000, 1764500000);
        INSERT INTO fitness_workout_sets (workout_id, exercise_id, weight_kg, reps, created_at)
        VALUES (1, 1, 75, 8, 1764500000);
      `);

      runMigrations(sqlite);
      runMigrations(sqlite);

      const fkIssues = sqlite.prepare('PRAGMA foreign_key_check').all();
      expect(fkIssues).toEqual([]);

      const rtCols = (
        sqlite.prepare('PRAGMA table_info(fitness_routine_items)').all() as Array<{ name: string }>
      ).map((c) => c.name);
      expect(rtCols).not.toContain('rest_seconds');

      const exCols = sqlite.prepare('PRAGMA table_info(fitness_exercises)').all() as Array<{
        name: string;
        notnull: number;
      }>;
      expect(exCols.find((c) => c.name === 'equipment')?.notnull).toBe(0);
      expect(exCols.some((c) => c.name === 'load_mode')).toBe(true);
      expect(exCols.some((c) => c.name === 'load_unit')).toBe(true);
      expect(exCols.some((c) => c.name === 'load_options_json')).toBe(true);

      const wsCols = (
        sqlite.prepare('PRAGMA table_info(fitness_workout_sets)').all() as Array<{ name: string }>
      ).map((c) => c.name);
      expect(wsCols).toContain('load_label');

      const fwCols = (
        sqlite.prepare('PRAGMA table_info(fitness_workouts)').all() as Array<{ name: string }>
      ).map((c) => c.name);
      expect(fwCols).toContain('pre_workout');

      // Existing routine item and workout set preserved with backfilled equipment
      const rtCount = sqlite.prepare('SELECT COUNT(*) AS c FROM fitness_routine_items').get() as {
        c: number;
      };
      expect(rtCount.c).toBe(1);

      const setRow = sqlite
        .prepare('SELECT equipment FROM fitness_workout_sets WHERE workout_id = 1')
        .get() as { equipment: string | null };
      expect(setRow.equipment).toBe('barbell');

      // Inserting an exercise with NULL equipment works
      sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, equipment, created_at, updated_at)
           VALUES ('Remo libre', 'remo libre', 'back', NULL, 1764500000, 1764500000)`
        )
        .run();
    } finally {
      sqlite.close();
    }
  });

  it('supports custom load metrics (options, bodyweight, custom_number), isolates kg volume and 1RM, and tracks PRs by option variant', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T12:00:00+02:00') });
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();
      const threeDaysAgoIso = shiftDateIso(todayIso, -3);

      // Validation: options mode without options must return 400
      const invalidOptRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Isquios inválido',
          muscleGroup: 'hamstrings',
          loadMode: 'options',
          loadOptions: [],
        }),
      });
      expect(invalidOptRes.status).toBe(400);

      const bench = (await (
        await ctx.app.request('/api/fitness/exercises', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Press banca kg',
            muscleGroup: 'chest',
            equipment: 'barbell',
            loadMode: 'weight',
          }),
        })
      ).json()) as FitnessExerciseDTO;

      const ballCurl = (await (
        await ctx.app.request('/api/fitness/exercises', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Isquios con pelota',
            muscleGroup: 'hamstrings',
            equipment: 'other',
            loadMode: 'options',
            loadUnit: 'Apoyo',
            loadOptions: ['2 piernas', '1 pierna'],
          }),
        })
      ).json()) as FitnessExerciseDTO;
      expect(ballCurl.loadMode).toBe('options');
      expect(ballCurl.loadOptions).toEqual(['2 piernas', '1 pierna']);

      const pushups = (await (
        await ctx.app.request('/api/fitness/exercises', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Flexiones',
            muscleGroup: 'chest',
            equipment: 'bodyweight',
            loadMode: 'bodyweight',
          }),
        })
      ).json()) as FitnessExerciseDTO;

      const cableRow = (await (
        await ctx.app.request('/api/fitness/exercises', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Remo en máquina',
            muscleGroup: 'back',
            equipment: 'machine',
            loadMode: 'custom_number',
            loadUnit: 'placa',
          }),
        })
      ).json()) as FitnessExerciseDTO;

      // Session 1: establish baselines (0 PRs)
      const w1Res = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Sesión mixta 1',
          dateIso: threeDaysAgoIso,
          sets: [
            { exerciseId: bench.id, weightKg: 60, reps: 10 },
            { exerciseId: ballCurl.id, weightKg: 99, loadLabel: '2 piernas', reps: 12 },
            { exerciseId: ballCurl.id, loadLabel: '1 pierna', reps: 8 },
            { exerciseId: pushups.id, weightKg: 50, reps: 15 },
            { exerciseId: cableRow.id, weightKg: 6, reps: 12 },
          ],
        }),
      });
      expect(w1Res.status).toBe(201);
      const w1 = (await w1Res.json()) as FitnessWorkoutDTO;
      expect(w1.prCount).toBe(0);
      // Only 'weight' sets contribute to kg volume (60 * 10 = 600); options/bodyweight zero out weightKg
      expect(w1.totalVolumeKg).toBe(600);
      expect(w1.sets[1]!.weightKg).toBe(0);
      expect(w1.sets[1]!.loadLabel).toBe('2 piernas');
      expect(w1.sets[3]!.weightKg).toBe(0);
      expect(w1.sets[4]!.weightKg).toBe(6);
      expect(w1.sets[4]!.loadUnit).toBe('placa');

      // Session 2: beat '1 pierna' (10 reps vs 8) without beating '2 piernas' (10 reps vs 12), plus beat cableRow (7 placa x 12)
      const w2Res = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Sesión mixta 2',
          dateIso: todayIso,
          sets: [
            { exerciseId: ballCurl.id, loadLabel: '2 piernas', reps: 10 }, // <= 12 -> no PR
            { exerciseId: ballCurl.id, loadLabel: '1 pierna', reps: 10 }, // > 8 -> PR!
            { exerciseId: cableRow.id, weightKg: 7, reps: 12 }, // > 6 -> PR!
          ],
        }),
      });
      expect(w2Res.status).toBe(201);
      const w2 = (await w2Res.json()) as FitnessWorkoutDTO;
      expect(w2.totalVolumeKg).toBe(0);
      expect(w2.prCount).toBe(2);
      expect(w2.sets[0]!.isPr).toBe(false);
      expect(w2.sets[1]!.isPr).toBe(true);
      expect(w2.sets[2]!.isPr).toBe(true);

      const overview = (await (
        await ctx.app.request('/api/fitness/overview', { headers })
      ).json()) as FitnessOverviewDTO;
      expect(overview.summary.volumeKgThisYear).toBe(600);

      const curlDto = overview.exercises.find((e) => e.id === ballCurl.id)!;
      expect(curlDto.best1RmKg).toBeNull();
      expect(curlDto.bestWeightKg).toBeNull();
      expect(curlDto.previousSession?.sets[0]?.loadLabel).toBe('2 piernas');

      const pushupDto = overview.exercises.find((e) => e.id === pushups.id)!;
      expect(pushupDto.best1RmKg).toBeNull();
      expect(pushupDto.bestWeightKg).toBeNull();

      const rowDto = overview.exercises.find((e) => e.id === cableRow.id)!;
      expect(rowDto.best1RmKg).toBeNull();
      expect(rowDto.bestWeightKg).toBe(7);

      // History checks
      const curlHist = (await (
        await ctx.app.request(`/api/fitness/exercises/${ballCurl.id}/history`, { headers })
      ).json()) as { items: ExerciseHistoryPointDTO[] };
      expect(curlHist.items).toHaveLength(2);
      expect(curlHist.items[0]!.maxWeightKg).toBe(0);
      expect(curlHist.items[0]!.totalVolumeKg).toBe(0);
      expect(curlHist.items[0]!.estimated1RmKg).toBe(0);
      expect(curlHist.items[0]!.bestSetReps).toBe(12);

      const rowHist = (await (
        await ctx.app.request(`/api/fitness/exercises/${cableRow.id}/history`, { headers })
      ).json()) as { items: ExerciseHistoryPointDTO[] };
      expect(rowHist.items).toHaveLength(2);
      expect(rowHist.items[1]!.maxWeightKg).toBe(7);
      expect(rowHist.items[1]!.totalVolumeKg).toBe(0);
      expect(rowHist.items[1]!.estimated1RmKg).toBe(0);
    } finally {
      vi.useRealTimers();
      ctx.dbCtx.close();
    }
  });

  it('tracks preWorkout session flag and half-rep (0.5) sets across create, update, PRs, volume and history', async () => {
    expect(computeEstimated1Rm(100, 0.5)).toBe(50);
    expect(computeEstimated1Rm(100, 1)).toBe(100);
    expect(computeEstimated1Rm(80, 8.5)).toBeGreaterThan(computeEstimated1Rm(80, 8));

    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();
      const twoDaysAgoIso = shiftDateIso(todayIso, -2);

      const exRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Dominadas lastradas',
          muscleGroup: 'back',
          equipment: 'bodyweight',
          loadMode: 'weight',
        }),
      });
      expect(exRes.status).toBe(201);
      const ex = (await exRes.json()) as FitnessExerciseDTO;

      // Reject non-half decimal reps
      const invalidRepsRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Inválida',
          dateIso: todayIso,
          sets: [{ exerciseId: ex.id, weightKg: 80, reps: 8.3 }],
        }),
      });
      expect(invalidRepsRes.status).toBe(400);

      // Baseline session without preWorkout (default false) and 80kg x 8
      const w1Res = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Espalda base',
          dateIso: twoDaysAgoIso,
          sets: [{ exerciseId: ex.id, weightKg: 80, reps: 8 }],
        }),
      });
      expect(w1Res.status).toBe(201);
      const w1 = (await w1Res.json()) as FitnessWorkoutDTO;
      expect(w1.preWorkout).toBe(false);

      // Session 2 with preWorkout: true and half reps (8.5 and 0.5)
      const w2Res = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Espalda con pre-entreno',
          dateIso: todayIso,
          preWorkout: true,
          sets: [
            { exerciseId: ex.id, weightKg: 80, reps: 8.5 },
            { exerciseId: ex.id, weightKg: 100, reps: 0.5 },
          ],
        }),
      });
      expect(w2Res.status).toBe(201);
      const w2 = (await w2Res.json()) as FitnessWorkoutDTO;
      expect(w2.preWorkout).toBe(true);
      expect(w2.sets[0]!.reps).toBe(8.5);
      expect(w2.sets[0]!.isPr).toBe(true);
      expect(w2.sets[1]!.reps).toBe(0.5);
      expect(w2.totalVolumeKg).toBe(730); // 80 * 8.5 + 100 * 0.5 = 680 + 50

      // GET by id and overview reflect preWorkout and half reps
      const getRes = await ctx.app.request(`/api/fitness/workouts/${w2.id}`, { headers });
      expect(getRes.status).toBe(200);
      const fetched = (await getRes.json()) as FitnessWorkoutDTO;
      expect(fetched.preWorkout).toBe(true);
      expect(fetched.sets[0]!.reps).toBe(8.5);

      const overview = (await (
        await ctx.app.request('/api/fitness/overview', { headers })
      ).json()) as FitnessOverviewDTO;
      const latest = overview.recentWorkouts.find((w) => w.id === w2.id)!;
      expect(latest.preWorkout).toBe(true);

      // PATCH preWorkout back to false
      const patchRes = await ctx.app.request(`/api/fitness/workouts/${w2.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ preWorkout: false }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as FitnessWorkoutDTO;
      expect(patched.preWorkout).toBe(false);

      // History reflects bestSetReps = 8.5
      const histRes = await ctx.app.request(`/api/fitness/exercises/${ex.id}/history`, {
        headers,
      });
      const hist = (await histRes.json()) as { items: ExerciseHistoryPointDTO[] };
      expect(hist.items).toHaveLength(2);
      expect(hist.items[1]!.bestSetReps).toBe(8.5);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('crea y edita sesiones de escalada indoor (colores Natural Climb, múltiples colores y grado manual) calculando PRs', async () => {
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();
      const threeDaysAgoIso = shiftDateIso(todayIso, -3);

      // Invalid manual grade rejected
      const invalidGradeRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionKind: 'indoor_climbing',
          name: 'Escalada inválida',
          dateIso: todayIso,
          climbingRoutes: [{ colors: [], manualGrade: '99Z' }],
        }),
      });
      expect(invalidGradeRes.status).toBe(400);

      // Session 1 baseline: Verde (35), Amarillo+Morado (54)
      const w1Res = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionKind: 'indoor_climbing',
          name: 'Natural Climb',
          dateIso: threeDaysAgoIso,
          durationMinutes: 75,
          climbingRoutes: [
            { colors: ['green'], attempts: 1, isCompleted: true },
            { colors: ['yellow', 'purple'], attempts: 2, isCompleted: true, notes: 'Desplome' },
          ],
        }),
      });
      expect(w1Res.status).toBe(201);
      const w1 = (await w1Res.json()) as FitnessWorkoutDTO;
      expect(w1.activityKind).toBe('indoor_climbing');
      expect(w1.totalRoutes).toBe(2);
      expect(w1.completedRoutes).toBe(2);
      expect(w1.climbingRoutes[1]!.colors).toEqual(['yellow', 'purple']);
      expect(w1.climbingRoutes[1]!.gradeScore).toBe(54);
      expect(w1.bestClimbingGrade).toBe('Amarillo/Morado');
      expect(w1.prCount).toBe(0);

      // Session 2: Rojo (68 -> PR), 6C+ manual (65, not PR after Rojo? wait: chronological order Rojo 68 -> PR, then 6C+ 65 -> no, and 7A project not completed -> no PR)
      const w2Res = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionKind: 'indoor_climbing',
          name: 'Natural Climb tarde',
          dateIso: todayIso,
          durationMinutes: 80,
          climbingRoutes: [
            { colors: ['orange'], manualGrade: '6a', attempts: 1, isCompleted: true },
            { colors: ['red'], attempts: 3, isCompleted: true },
            { colors: [], manualGrade: '7a', attempts: 2, isCompleted: false },
          ],
        }),
      });
      expect(w2Res.status).toBe(201);
      const w2 = (await w2Res.json()) as FitnessWorkoutDTO;
      expect(w2.totalRoutes).toBe(3);
      expect(w2.completedRoutes).toBe(2);
      expect(w2.climbingRoutes[0]!.manualGrade).toBe('6A');
      expect(w2.climbingRoutes[1]!.isPr).toBe(true);
      expect(w2.climbingRoutes[2]!.isPr).toBe(false);
      expect(w2.bestClimbingGrade).toBe('Rojo (6C-7A+)');
      expect(w2.prCount).toBe(1);

      // Edit session 2 to complete the 7A -> becomes new PR
      const patchRes = await ctx.app.request(`/api/fitness/workouts/${w2.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          climbingRoutes: [
            { colors: ['orange'], manualGrade: '6A', attempts: 1, isCompleted: true },
            { colors: ['red'], attempts: 3, isCompleted: true },
            { colors: ['red'], manualGrade: '7A', attempts: 3, isCompleted: true },
          ],
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as FitnessWorkoutDTO;
      expect(patched.completedRoutes).toBe(3);
      expect(patched.bestClimbingGrade).toBe('7A');
      expect(patched.climbingRoutes[2]!.isPr).toBe(true);
      expect(patched.prCount).toBe(2);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('keeps public re-exports and FitnessService facade aligned with submodules', () => {
    expect(normalizeExerciseName('  Extensión de Cuádriceps ')).toBe('extension de cuadriceps');
    expect(computeEstimated1Rm(100, 5)).toBe(116.7);
    expect(classifyWorkoutActivity('google_health', 'INDOOR_CLIMBING', 'Boulder')).toBe(
      'indoor_climbing'
    );
    expect(typeof FitnessService).toBe('function');
  });

  it('ensureMuscleTaxonomyV2 migrates arms/legs, backfills secondary_muscles_json and is idempotent', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-tax-mig-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'tax.db');
    const sqlite = new Database(dbPath);
    try {
      runMigrations(sqlite);
      // Reset migration flag to simulate legacy rows
      sqlite.prepare("DELETE FROM app_settings WHERE key = 'migration.muscle_taxonomy_v2'").run();
      const now = 1700000000;
      sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES
             ('Curl predicador', 'curl predicador', 'arms', '[]', 'barbell', 'weight', ?, ?),
             ('Extensión en polea alta', 'extension en polea alta', 'arms', '[]', 'cable', 'weight', ?, ?),
             ('Sentadilla libre', 'sentadilla libre', 'legs', '[]', 'barbell', 'weight', ?, ?),
             ('Flexión de pierna', 'flexion de pierna', 'legs', '[]', 'machine', 'weight', ?, ?),
             ('Press banca', 'press banca', 'chest', '[]', 'barbell', 'weight', ?, ?),
             ('Remo', 'remo', 'back', '["core"]', 'machine', 'weight', ?, ?)`
        )
        .run(now, now, now, now, now, now, now, now, now, now, now, now);

      ensureMuscleTaxonomyV2(sqlite);

      const rows = sqlite
        .prepare('SELECT norm_name, muscle_group, secondary_muscles_json FROM fitness_exercises ORDER BY id ASC')
        .all() as Array<{ norm_name: string; muscle_group: string; secondary_muscles_json: string }>;
      const byName = new Map(rows.map((r) => [r.norm_name, r]));

      expect(byName.get('curl predicador')?.muscle_group).toBe('biceps');
      expect(byName.get('extension en polea alta')?.muscle_group).toBe('triceps');
      expect(byName.get('sentadilla libre')?.muscle_group).toBe('quads');
      expect(byName.get('sentadilla libre')?.secondary_muscles_json).toBe('["glutes","core"]');
      expect(byName.get('flexion de pierna')?.muscle_group).toBe('hamstrings');
      expect(byName.get('press banca')?.secondary_muscles_json).toBe('["triceps","shoulders"]');
      // Preserves existing custom secondary muscles without overwriting
      expect(byName.get('remo')?.secondary_muscles_json).toBe('["core"]');

      // Idempotent second run does not alter anything
      sqlite.prepare("UPDATE fitness_exercises SET secondary_muscles_json = '[\"glutes\"]' WHERE norm_name = 'press banca'").run();
      ensureMuscleTaxonomyV2(sqlite);
      const afterSecond = sqlite
        .prepare("SELECT secondary_muscles_json FROM fitness_exercises WHERE norm_name = 'press banca'")
        .get() as { secondary_muscles_json: string };
      expect(afterSecond.secondary_muscles_json).toBe('["glutes"]');
    } finally {
      sqlite.close();
    }
  });

  it('doubles dumbbell tonnage in workouts and summary while preserving per-dumbbell 1RM and best weight', async () => {
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const dbBench = (await (
        await ctx.app.request('/api/fitness/exercises', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Press banca mancuerna',
            muscleGroup: 'chest',
            equipment: 'dumbbell',
            loadMode: 'weight',
          }),
        })
      ).json()) as FitnessExerciseDTO;

      const wRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Pecho mancuerna',
          sets: [{ exerciseId: dbBench.id, equipment: 'dumbbell', weightKg: 20, reps: 10 }],
        }),
      });
      expect(wRes.status).toBe(201);
      const workout = (await wRes.json()) as FitnessWorkoutDTO;
      // 20 kg per dumbbell * 2 * 10 reps = 400 kg
      expect(workout.totalVolumeKg).toBe(400);
      expect(workout.sets[0]!.weightKg).toBe(20);

      const summaryRes = await ctx.app.request('/api/fitness/overview', { headers });
      const overview = (await summaryRes.json()) as FitnessOverviewDTO;
      expect(overview.summary.volumeKgThisYear).toBe(400);

      const ex = overview.exercises.find((e) => e.id === dbBench.id)!;
      expect(ex.bestWeightKg).toBe(20);
      expect(ex.best1RmKg).toBe(26.7);

      const historyRes = await ctx.app.request(
        `/api/fitness/exercises/${dbBench.id}/history?equipment=dumbbell`,
        { headers },
      );
      expect(historyRes.status).toBe(200);
      const historyBody = (await historyRes.json()) as { items: Array<{ totalVolumeKg: number }> };
      expect(historyBody.items[0]?.totalVolumeKg).toBe(400);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('ensureAssistedLoadModeV1 migrates Fondos without logged sets to assisted mode idempotently', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-assist-mig-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'assist.db');
    const sqlite = new Database(dbPath);
    try {
      runMigrations(sqlite);
      sqlite.prepare("DELETE FROM app_settings WHERE key = 'migration.assisted_load_mode_v1'").run();
      const now = 1700000000;
      sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Fondos', 'fondos', 'triceps', '["chest","shoulders"]', 'bodyweight', 'weight', ?, ?)`
        )
        .run(now, now);

      ensureAssistedLoadModeV1(sqlite);

      const migrated = sqlite
        .prepare("SELECT load_mode, equipment FROM fitness_exercises WHERE norm_name = 'fondos'")
        .get() as { load_mode: string; equipment: string | null };
      expect(migrated.load_mode).toBe('assisted');
      expect(migrated.equipment).toBeNull();

      // Idempotent second run does not alter subsequent manual updates
      sqlite.prepare("UPDATE fitness_exercises SET equipment = 'machine' WHERE norm_name = 'fondos'").run();
      ensureAssistedLoadModeV1(sqlite);
      const afterSecond = sqlite
        .prepare("SELECT equipment FROM fitness_exercises WHERE norm_name = 'fondos'")
        .get() as { equipment: string | null };
      expect(afterSecond.equipment).toBe('machine');
    } finally {
      sqlite.close();
    }
  });

  it('tracks assisted exercises with lower-is-better PRs, min assistance bestWeightKg, history and zero tonnage', async () => {
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();
      const fourDaysAgo = shiftDateIso(todayIso, -4);
      const twoDaysAgo = shiftDateIso(todayIso, -2);

      const dips = (await (
        await ctx.app.request('/api/fitness/exercises', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Fondos asistidos',
            muscleGroup: 'triceps',
            secondaryMuscles: ['chest', 'shoulders'],
            loadMode: 'assisted',
          }),
        })
      ).json()) as FitnessExerciseDTO;
      expect(dips.loadMode).toBe('assisted');

      // Session 1: 25 kg assist x 10 -> baseline (0 PRs), zero tonnage
      const w1 = (await (
        await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Tríceps 1',
            dateIso: fourDaysAgo,
            sets: [{ exerciseId: dips.id, equipment: 'machine', weightKg: 25, reps: 10 }],
          }),
        })
      ).json()) as FitnessWorkoutDTO;
      expect(w1.prCount).toBe(0);
      expect(w1.totalVolumeKg).toBe(0);

      // Session 2: lower assist (20 kg x 10) -> PR!
      const w2 = (await (
        await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Tríceps 2',
            dateIso: twoDaysAgo,
            sets: [{ exerciseId: dips.id, equipment: 'machine', weightKg: 20, reps: 10 }],
          }),
        })
      ).json()) as FitnessWorkoutDTO;
      expect(w2.prCount).toBe(1);
      expect(w2.totalVolumeKg).toBe(0);

      // Session 3: 0 kg assist (bodyweight) x 8 -> PR!
      const w3 = (await (
        await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'Tríceps 3',
            dateIso: todayIso,
            sets: [{ exerciseId: dips.id, equipment: 'machine', weightKg: 0, reps: 8 }],
          }),
        })
      ).json()) as FitnessWorkoutDTO;
      expect(w3.prCount).toBe(1);

      const overview = (await (
        await ctx.app.request('/api/fitness/overview', { headers })
      ).json()) as FitnessOverviewDTO;
      expect(overview.summary.volumeKgThisYear).toBe(0);
      const fetched = overview.exercises.find((e) => e.id === dips.id)!;
      expect(fetched.bestWeightKg).toBe(0);
      expect(fetched.best1RmKg).toBeNull();

      const hist = (await (
        await ctx.app.request(`/api/fitness/exercises/${dips.id}/history`, { headers })
      ).json()) as { items: ExerciseHistoryPointDTO[] };
      expect(hist.items.map((p) => p.maxWeightKg)).toEqual([25, 20, 0]);
      expect(hist.items.every((p) => p.totalVolumeKg === 0)).toBe(true);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('unlinks google_health workout when edited with sets and avoids multi-day duration on past startedAt without finishedAt', () => {
    const ctx = createFitnessTestContext();
    try {
      const ex = ctx.fitness.createExercise({
        name: 'Sentadilla barra',
        muscleGroup: 'quads',
        equipment: 'barbell',
      });
      const ext = ctx.fitness.upsertExternalWorkout({
        source: 'google_health',
        externalId: 'gh-strength-1',
        name: 'Fuerza GH',
        dateIso: '2026-12-01',
        startedAt: 1796112000,
        finishedAt: 1796115600,
        durationMinutes: 60,
        exerciseType: 'STRENGTH_TRAINING',
      });

      const updated = ctx.fitness.updateWorkout(ext.id, {
        sets: [{ exerciseId: ex.id, equipment: 'barbell', weightKg: 100, reps: 5 }],
      });
      expect(updated.source).toBe('manual');
      expect(updated.externalId).toBeNull();
      expect(updated.linkedSource).toBe('google_health');
      expect(updated.linkedExternalId).toBe('gh-strength-1');
      expect(updated.sets).toHaveLength(1);

      // Re-sync del mismo externalId no debe destruir el entreno ni sus sets
      const resynced = ctx.fitness.upsertExternalWorkout({
        source: 'google_health',
        externalId: 'gh-strength-1',
        name: 'Fuerza GH actualizado',
        dateIso: '2026-12-01',
        startedAt: 1796112000,
        finishedAt: 1796115600,
        durationMinutes: 60,
        exerciseType: 'STRENGTH_TRAINING',
        caloriesKcal: 350,
      });
      expect(resynced.id).toBe(ext.id);
      expect(resynced.sets).toHaveLength(1);
      expect(resynced.caloriesKcal).toBe(350);

      // createWorkout con startedAt pasado sin finishedAt no produce duración multi-día
      const pastStart = 1790000000;
      const pastWorkout = ctx.fitness.createWorkout({
        name: 'Entreno pasado',
        startedAt: pastStart,
        sets: [{ exerciseId: ex.id, equipment: 'barbell', weightKg: 80, reps: 8 }],
      });
      expect(pastWorkout.durationMinutes).toBe(0);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('PATCH/DELETE /api/fitness/routines/:id handles partial update, item replacement, missing id, cascade items and SET NULL on workouts', async () => {
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const ex1 = ctx.fitness.createExercise({ name: 'Sentadilla', muscleGroup: 'quads', equipment: 'barbell' });
      const ex2 = ctx.fitness.createExercise({ name: 'Prensa', muscleGroup: 'quads', equipment: 'machine' });

      const createRes = await ctx.app.request('/api/fitness/routines', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Pierna A',
          description: 'Día pesado',
          items: [{ exerciseId: ex1.id, targetSets: 4, targetRepsMin: 6 }],
        }),
      });
      expect(createRes.status).toBe(201);
      const routine = (await createRes.json()) as { id: number; items: Array<{ exerciseId: number }> };
      expect(routine.items).toHaveLength(1);

      // Actualización parcial sin items conserva los items existentes
      const partialRes = await ctx.app.request(`/api/fitness/routines/${routine.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ name: 'Pierna A editada', description: 'Notas nuevas' }),
      });
      expect(partialRes.status).toBe(200);
      const partial = (await partialRes.json()) as {
        name: string;
        description: string | null;
        items: Array<{ exerciseId: number }>;
      };
      expect(partial.name).toBe('Pierna A editada');
      expect(partial.description).toBe('Notas nuevas');
      expect(partial.items).toHaveLength(1);
      expect(partial.items[0]?.exerciseId).toBe(ex1.id);

      // Reemplazo completo de items
      const replaceRes = await ctx.app.request(`/api/fitness/routines/${routine.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          items: [{ exerciseId: ex2.id, targetSets: 3, targetRepsMin: 10, targetRepsMax: 12 }],
        }),
      });
      expect(replaceRes.status).toBe(200);
      const replaced = (await replaceRes.json()) as { items: Array<{ exerciseId: number }> };
      expect(replaced.items).toHaveLength(1);
      expect(replaced.items[0]?.exerciseId).toBe(ex2.id);

      // ID inexistente
      const missingRes = await ctx.app.request('/api/fitness/routines/99999', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ name: 'No existe' }),
      });
      expect(missingRes.status).toBe(404);

      // Entreno vinculado antes de borrar rutina
      const linkedWorkout = ctx.fitness.createWorkout({
        routineId: routine.id,
        name: 'Pierna completada',
        dateIso: '2026-12-08',
        sets: [{ exerciseId: ex2.id, equipment: 'machine', weightKg: 140, reps: 10, isCompleted: true }],
      });
      expect(linkedWorkout.routineId).toBe(routine.id);

      const delRes = await ctx.app.request(`/api/fitness/routines/${routine.id}`, {
        method: 'DELETE',
        headers,
      });
      expect(delRes.status).toBe(200);

      const remainingItems = ctx.dbCtx.sqlite
        .prepare('SELECT COUNT(*) AS c FROM fitness_routine_items WHERE routine_id = ?')
        .get(routine.id) as { c: number };
      expect(remainingItems.c).toBe(0);

      const keptWorkout = ctx.fitness.getWorkoutById(linkedWorkout.id);
      expect(keptWorkout.routineId).toBeNull();
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('reconcileLinkedStrengthWorkouts links matching GH session, removes already-linked duplicates and ignores short <3min sessions', () => {
    const ctx = createFitnessTestContext();
    try {
      const now = 1796200000;
      const baseTs = 1796112000; // 2026-12-01 aprox
      const insertW = ctx.dbCtx.sqlite.prepare(
        `INSERT INTO fitness_workouts
           (name, date_iso, started_at, finished_at, duration_minutes, source, external_id,
            linked_source, linked_external_id, exercise_type, calories_kcal, avg_hr_bpm, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      // 1) Sesión manual sin enlazar + sesión GH de fuerza válida (45 min, 320 kcal)
      const m1 = Number(
        insertW.run('Empuje manual', '2026-12-01', baseTs, baseTs + 2700, 45, 'manual', null, null, null, null, null, null, now, now).lastInsertRowid
      );
      const gh1 = Number(
        insertW.run('Fuerza GH', '2026-12-01', baseTs + 60, baseTs + 2760, 45, 'google_health', 'gh-link-1', null, null, 'STRENGTH_TRAINING', 320, 132, now, now).lastInsertRowid
      );

      // 2) Manual ya vinculada a gh-dup-1 + duplicado GH vacío pendiente en tabla
      insertW.run('Tirón vinculado', '2026-12-02', baseTs + 86400, baseTs + 89400, 50, 'manual', null, 'google_health', 'gh-dup-1', 'STRENGTH_TRAINING', 280, 125, now, now);
      const ghDup = Number(
        insertW.run('Duplicado GH', '2026-12-02', baseTs + 86400, baseTs + 89400, 50, 'google_health', 'gh-dup-1', null, null, 'STRENGTH_TRAINING', 280, 125, now, now).lastInsertRowid
      );

      // 3) Manual sin enlazar + sesión GH demasiado corta (<3 min y sin kcal) que debe ignorarse
      const mShort = Number(
        insertW.run('Sesión corta manual', '2026-12-03', baseTs + 172800, baseTs + 175800, 50, 'manual', null, null, null, null, null, null, now, now).lastInsertRowid
      );
      const ghShort = Number(
        insertW.run('Fuerza GH micro', '2026-12-03', baseTs + 172800, baseTs + 172920, 2, 'google_health', 'gh-short-1', null, null, 'STRENGTH_TRAINING', null, null, now, now).lastInsertRowid
      );

      ctx.fitness.reconcileLinkedStrengthWorkouts();

      const linkedM1 = ctx.fitness.getWorkoutById(m1);
      expect(linkedM1.linkedExternalId).toBe('gh-link-1');
      expect(linkedM1.caloriesKcal).toBe(320);
      expect(linkedM1.avgHrBpm).toBe(132);

      const existsGh1 = ctx.dbCtx.sqlite.prepare('SELECT id FROM fitness_workouts WHERE id = ?').get(gh1);
      expect(existsGh1).toBeUndefined();

      const existsGhDup = ctx.dbCtx.sqlite.prepare('SELECT id FROM fitness_workouts WHERE id = ?').get(ghDup);
      expect(existsGhDup).toBeUndefined();

      const untouchedShortManual = ctx.fitness.getWorkoutById(mShort);
      expect(untouchedShortManual.linkedExternalId).toBeNull();
      const stillExistsGhShort = ctx.dbCtx.sqlite.prepare('SELECT id FROM fitness_workouts WHERE id = ?').get(ghShort);
      expect(stillExistsGhShort).toBeDefined();
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('DELETE /api/fitness/workouts/:id recomputes strength PRs and climbing PRs across remaining sessions', async () => {
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();

      const ex = ctx.fitness.createExercise({ name: 'Peso muerto', muscleGroup: 'back', equipment: 'barbell' });

      // Fuerza: 100 (baseline), 140 (PR), 120 (sin PR mientras 140 exista)
      await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'PM 1',
          dateIso: shiftDateIso(todayIso, -10),
          sets: [{ exerciseId: ex.id, equipment: 'barbell', weightKg: 100, reps: 5, isCompleted: true }],
        }),
      });
      const wHigh = (await (
        await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'PM Pico',
            dateIso: shiftDateIso(todayIso, -5),
            sets: [{ exerciseId: ex.id, equipment: 'barbell', weightKg: 140, reps: 5, isCompleted: true }],
          }),
        })
      ).json()) as FitnessWorkoutDTO;
      const wMid = (await (
        await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: 'PM Medio',
            dateIso: shiftDateIso(todayIso, -1),
            sets: [{ exerciseId: ex.id, equipment: 'barbell', weightKg: 120, reps: 5, isCompleted: true }],
          }),
        })
      ).json()) as FitnessWorkoutDTO;

      expect(wHigh.prCount).toBe(1);
      expect(wMid.prCount).toBe(0);

      // Borrar el entreno récord (140) debe promover el siguiente mejor (120) a PR
      const delStrengthRes = await ctx.app.request(`/api/fitness/workouts/${wHigh.id}`, {
        method: 'DELETE',
        headers,
      });
      expect(delStrengthRes.status).toBe(200);
      const midAfter = ctx.fitness.getWorkoutById(wMid.id);
      expect(midAfter.prCount).toBe(1);
      expect(midAfter.sets[0]?.isPr).toBe(true);

      // Escalada: green (baseline), black (pico PR), purple (sin PR mientras black exista)
      await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionKind: 'indoor_climbing',
          name: 'Escalada 1',
          dateIso: shiftDateIso(todayIso, -10),
          climbingRoutes: [{ colors: ['green'], attempts: 1, isCompleted: true }],
        }),
      });
      const cPeak = (await (
        await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            sessionKind: 'indoor_climbing',
            name: 'Escalada Pico',
            dateIso: shiftDateIso(todayIso, -5),
            climbingRoutes: [{ colors: ['black'], attempts: 1, isCompleted: true }],
          }),
        })
      ).json()) as FitnessWorkoutDTO;
      const cMid = (await (
        await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            sessionKind: 'indoor_climbing',
            name: 'Escalada Media',
            dateIso: shiftDateIso(todayIso, -1),
            climbingRoutes: [{ colors: ['purple'], attempts: 1, isCompleted: true }],
          }),
        })
      ).json()) as FitnessWorkoutDTO;

      expect(cPeak.climbingRoutes[0]?.isPr).toBe(true);
      expect(cMid.climbingRoutes[0]?.isPr).toBe(false);

      const delClimbRes = await ctx.app.request(`/api/fitness/workouts/${cPeak.id}`, {
        method: 'DELETE',
        headers,
      });
      expect(delClimbRes.status).toBe(200);
      const climbMidAfter = ctx.fitness.getWorkoutById(cMid.id);
      expect(climbMidAfter.climbingRoutes[0]?.isPr).toBe(true);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('limpia coach_embeddings al borrar entreno/métrica, protege ejercicios en rutinas, excluye warmups y acota fallback de peso 90d', async () => {
    const ctx = createFitnessTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();

      const ex = ctx.fitness.createExercise({
        name: 'Prensa inclinada',
        muscleGroup: 'quads',
        equipment: 'machine',
      });
      const rt = ctx.fitness.createRoutine({
        name: 'Pierna',
        items: [{ exerciseId: ex.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 12 }],
      });

      // deleteExercise mientras está en una rutina -> archiva en lugar de eliminar físicamente
      const delExRes = await ctx.app.request(`/api/fitness/exercises/${ex.id}`, {
        method: 'DELETE',
        headers: { Cookie: cookie },
      });
      expect(delExRes.status).toBe(200);
      expect(ctx.fitness.listExercises(true).find((e) => e.id === ex.id)?.archived).toBe(true);

      // Validación targetRepsMax < targetRepsMin en PATCH /apply-patch
      const badPatchRes = await ctx.app.request(`/api/fitness/routines/${rt.id}/apply-patch`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          kind: 'adjust_sets',
          routineItemId: rt.items[0]!.id,
          newTargetSets: 4,
          targetRepsMin: 12,
          targetRepsMax: 8,
        }),
      });
      expect(badPatchRes.status).toBe(400);

      // Rutina archivada no acepta parches
      await ctx.app.request(`/api/fitness/routines/${rt.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ archived: true }),
      });
      const archivedPatchRes = await ctx.app.request(`/api/fitness/routines/${rt.id}/apply-patch`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          kind: 'adjust_sets',
          routineItemId: rt.items[0]!.id,
          newTargetSets: 4,
        }),
      });
      expect(archivedPatchRes.status).toBe(400);

      // Workout con warmup + serie normal: warmup no suma al volumen semanal de getSummary
      const w = ctx.fitness.createWorkout({
        name: 'Pierna test',
        dateIso: todayIso,
        sets: [
          { exerciseId: ex.id, equipment: 'machine', setType: 'warmup', weightKg: 100, reps: 10, isCompleted: true },
          { exerciseId: ex.id, equipment: 'machine', setType: 'normal', weightKg: 150, reps: 8, isCompleted: true },
        ],
      });
      expect(ctx.fitness.getSummary(todayIso).volumeKgThisWeek).toBe(1200);

      // Sembrar embeddings y verificar borrado en deleteWorkout y deleteBodyMetric
      const bm = ctx.fitness.upsertBodyMetric({ dateIso: todayIso, weightKg: 75 });
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO coach_embeddings (doc_key, doc_type, date_iso, title, content_text, embedding_blob, model, updated_at)
           VALUES (?, 'workout_note', ?, 'Entreno', 'w', X'0000803f', 'm', 1),
                  (?, 'body_note', ?, 'Cuerpo', 'bm', X'0000803f', 'm', 1)`
        )
        .run(`workout:${w.id}`, todayIso, `body:${bm.id}`, todayIso);

      ctx.fitness.deleteWorkout(w.id);
      ctx.fitness.deleteBodyMetric(bm.id);
      const rem = ctx.dbCtx.sqlite
        .prepare(
          `SELECT COUNT(*) AS c FROM coach_embeddings
           WHERE doc_key IN (?, ?)`
        )
        .get(`workout:${w.id}`, `body:${bm.id}`) as { c: number };
      expect(rem.c).toBe(0);

      // Peso con único antecedente > 90 días atrás -> weightDelta30dKg y emaWeightDelta30dKg quedan null
      ctx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -120), weightKg: 82 });
      ctx.fitness.upsertBodyMetric({ dateIso: todayIso, weightKg: 76 });
      const dash = ctx.fitness.getDashboardData();
      expect(dash.fitnessSummary.weightDelta30dKg).toBeNull();
      // Continuous-time EMA across 120d gap converges directly to the current weigh-in (76 kg)
      const ema = ctx.fitness.getBodyEmaSummary(todayIso);
      expect(ema.emaWeightKg).toBeCloseTo(76, 1);
      expect(ema.emaWeightDelta30dKg).toBeNull();
    } finally {
      ctx.dbCtx.close();
    }
  });
});
