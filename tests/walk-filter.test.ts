import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ensureExternalWalkFilterCleanup,
  pruneNonQualifyingExternalWalks,
  runMigrations,
} from '../src/server/db/migrate.js';
import {
  shouldStoreExternalWorkout,
  WALK_FILTER_THRESHOLDS,
} from '../src/server/utils/workout-filter.js';

const tempDirs: string[] = [];

function createTestDb(): Database.Database {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-walk-filter-'));
  tempDirs.push(dir);
  const sqlite = new Database(path.join(dir, 'test.db'));
  runMigrations(sqlite);
  return sqlite;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('shouldStoreExternalWorkout (filtro híbrido de caminatas)', () => {
  it('rechaza caminatas genéricas por debajo de 30 min aunque tengan buen ritmo o AZM', () => {
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 29,
        distanceMeters: 3200,
        paceSecPerKm: 544,
        activeZoneMinutes: 25,
      })
    ).toBe(false);
  });

  it('rechaza caminatas de 30-59 min sin ritmo vivo, AZM/FC suficiente, desnivel ni >= 5 km', () => {
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 30,
        distanceMeters: 2400,
        paceSecPerKm: 750,
        avgHrBpm: 102,
        activeZoneMinutes: null,
        elevationGainMeters: 15,
      })
    ).toBe(false);

    // Con AZM presente (< 15), no aplica el fallback de avgHrBpm aunque sea >= 115
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 35,
        distanceMeters: 2500,
        paceSecPerKm: 840,
        avgHrBpm: 120,
        activeZoneMinutes: 4,
      })
    ).toBe(false);

    // Límite justo fuera de ritmo (631 s/km > 630 s/km)
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 30,
        paceSecPerKm: WALK_FILTER_THRESHOLDS.maxBriskPaceSecPerKm + 1,
      })
    ).toBe(false);
  });

  it('acepta caminatas de >= 30 min que cumplan al menos una señal de intención o volumen', () => {
    // 1. Ritmo exacto 630 s/km (10:30 min/km)
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 30,
        paceSecPerKm: 630,
      })
    ).toBe(true);

    // Ritmo calculado a partir de distancia cuando paceSecPerKm es null
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 30,
        distanceMeters: 3000,
        paceSecPerKm: null,
      })
    ).toBe(true);

    // 2. Active Zone Minutes >= 15
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 34,
        paceSecPerKm: 977,
        activeZoneMinutes: 15,
      })
    ).toBe(true);

    // 2b. Fallback avgHrBpm >= 115 cuando activeZoneMinutes == null
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 35,
        paceSecPerKm: 900,
        avgHrBpm: 115,
        activeZoneMinutes: null,
      })
    ).toBe(true);

    // 3. Desnivel >= 150 m
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 40,
        paceSecPerKm: 1100,
        elevationGainMeters: 150,
      })
    ).toBe(true);

    // 4a. Duración >= 60 min aunque sea a ritmo cómodo
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 60,
        distanceMeters: 3400,
        paceSecPerKm: 1059,
        avgHrBpm: 92,
      })
    ).toBe(true);

    // 4b. Distancia >= 5000 m aunque dure < 60 min
    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 55,
        distanceMeters: 5000,
        paceSecPerKm: 660,
      })
    ).toBe(true);
  });

  it('siempre permite tipos explícitos, sesiones manuales y otros deportes, pero filtra nombre de caminata sin exerciseType', () => {
    for (const explicitType of ['POWER_WALKING', 'NORDIC_WALKING', 'TREADMILL_WALK', 'HIKING']) {
      expect(
        shouldStoreExternalWorkout({
          source: 'google_health',
          exerciseType: explicitType,
          name: explicitType,
          durationMinutes: 16,
          paceSecPerKm: 800,
        })
      ).toBe(true);
    }

    expect(
      shouldStoreExternalWorkout({
        source: 'manual',
        exerciseType: 'WALKING',
        name: 'Caminata',
        durationMinutes: 15,
      })
    ).toBe(true);

    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: 'STRENGTH_TRAINING',
        name: 'Fuerza',
        durationMinutes: 15,
      })
    ).toBe(true);

    expect(
      shouldStoreExternalWorkout({
        source: 'google_health',
        exerciseType: null,
        name: 'Paseo de tarde',
        durationMinutes: 20,
      })
    ).toBe(false);
  });
});

describe('ensureExternalWalkFilterCleanup & pruneNonQualifyingExternalWalks', () => {
  it('limpia el histórico de caminatas ligeras de Google Health de forma idempotente respetando válidas, manuales, vinculadas y con sets/rutas', () => {
    const sqlite = createTestDb();
    try {
      const now = 1_796_500_000;

      // Simular estado anterior a la migración de limpieza
      sqlite.prepare("DELETE FROM app_settings WHERE key = 'fitness.walk_filter_version'").run();

      const insertWorkout = sqlite.prepare(`
        INSERT INTO fitness_workouts (
          name, date_iso, started_at, duration_minutes, source, external_id,
          linked_source, linked_external_id, exercise_type,
          avg_hr_bpm, distance_meters, pace_sec_per_km, elevation_gain_meters, active_zone_minutes,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      // 1. Caminata ligera 20 min -> DEBE eliminarse (+ embedding asociado)
      const lightShort = insertWorkout.run(
        'Caminata',
        '2026-12-05',
        now,
        20,
        'google_health',
        'ext-light-20',
        null,
        null,
        'WALKING',
        95,
        1200,
        1000,
        3,
        4,
        now,
        now
      ).lastInsertRowid as number;

      // 2. Caminata ligera 41 min lenta -> DEBE eliminarse
      const lightSlow = insertWorkout.run(
        'Caminata',
        '2026-12-07',
        now + 100,
        41,
        'google_health',
        'ext-light-41',
        null,
        null,
        'WALKING',
        88,
        986.3,
        2467,
        null,
        null,
        now,
        now
      ).lastInsertRowid as number;

      // 3. Caminata larga 68 min -> DEBE mantenerse
      const validLong = insertWorkout.run(
        'Caminata',
        '2026-10-16',
        now + 200,
        68,
        'google_health',
        'ext-valid-long',
        null,
        null,
        'WALKING',
        91,
        3405.6,
        1192,
        null,
        4,
        now,
        now
      ).lastInsertRowid as number;

      // 4. POWER_WALKING 16 min -> DEBE mantenerse
      const validPower = insertWorkout.run(
        'Caminata rápida',
        '2026-10-01',
        now + 300,
        16,
        'google_health',
        'ext-valid-power',
        null,
        null,
        'POWER_WALKING',
        99,
        1353.6,
        706,
        3,
        null,
        now,
        now
      ).lastInsertRowid as number;

      // 5. Manual WALKING 15 min -> DEBE mantenerse
      const manualWalk = insertWorkout.run(
        'Caminata',
        '2026-12-01',
        now + 400,
        15,
        'manual',
        null,
        null,
        null,
        'WALKING',
        null,
        null,
        null,
        null,
        null,
        now,
        now
      ).lastInsertRowid as number;

      // 6. Caminata google_health vinculada -> DEBE mantenerse
      const linkedWalk = insertWorkout.run(
        'Caminata vinculada',
        '2026-12-02',
        now + 500,
        20,
        'google_health',
        'ext-linked',
        'google_health',
        'ext-linked-src',
        'WALKING',
        90,
        1000,
        1200,
        null,
        null,
        now,
        now
      ).lastInsertRowid as number;

      // 7. Caminata google_health con set de ejercicio -> DEBE mantenerse
      const exId = sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, created_at, updated_at)
           VALUES ('Sentadilla', 'sentadilla', 'quads', ?, ?)`
        )
        .run(now, now).lastInsertRowid as number;
      const walkWithSet = insertWorkout.run(
        'Caminata con serie',
        '2026-12-03',
        now + 600,
        20,
        'google_health',
        'ext-with-set',
        null,
        null,
        'WALKING',
        90,
        1000,
        1200,
        null,
        null,
        now,
        now
      ).lastInsertRowid as number;
      sqlite
        .prepare(
          `INSERT INTO fitness_workout_sets (workout_id, exercise_id, set_number, weight_kg, reps, created_at)
           VALUES (?, ?, 1, 80, 5, ?)`
        )
        .run(walkWithSet, exId, now);

      // Embedding asociado a lightShort que también debe limpiarse
      sqlite
        .prepare(
          `INSERT INTO coach_embeddings (doc_key, doc_type, date_iso, title, content_text, embedding_blob, model, updated_at)
           VALUES (?, 'workout_note', '2026-12-05', 'Nota', 'Texto', X'0000', 'nomic', ?)`
        )
        .run(`workout:${lightShort}`, now);

      ensureExternalWalkFilterCleanup(sqlite);

      const remainingIds = new Set(
        (sqlite.prepare('SELECT id FROM fitness_workouts').all() as Array<{ id: number }>).map(
          (r) => r.id
        )
      );
      expect(remainingIds.has(lightShort)).toBe(false);
      expect(remainingIds.has(lightSlow)).toBe(false);
      expect(remainingIds.has(validLong)).toBe(true);
      expect(remainingIds.has(validPower)).toBe(true);
      expect(remainingIds.has(manualWalk)).toBe(true);
      expect(remainingIds.has(linkedWalk)).toBe(true);
      expect(remainingIds.has(walkWithSet)).toBe(true);

      const embedRow = sqlite
        .prepare('SELECT 1 FROM coach_embeddings WHERE doc_key = ?')
        .get(`workout:${lightShort}`);
      expect(embedRow).toBeUndefined();

      const verRow = sqlite
        .prepare("SELECT value FROM app_settings WHERE key = 'fitness.walk_filter_version'")
        .get() as { value: string } | undefined;
      expect(verRow?.value).toBe('1');

      // Re-ejecutar runMigrations y pruneNonQualifyingExternalWalks debe ser idempotente (0 borrados)
      ensureExternalWalkFilterCleanup(sqlite);
      expect(pruneNonQualifyingExternalWalks(sqlite)).toBe(0);
    } finally {
      sqlite.close();
    }
  });
});
