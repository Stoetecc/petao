import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { isTable } from 'drizzle-orm';
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import { afterEach, describe, expect, it } from 'vitest';
import * as schema from '../src/server/db/schema.js';
import { runMigrations } from '../src/server/db/migrate.js';

const tempDirs: string[] = [];

function makeTempDbPath(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return path.join(dir, 'petao.db');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

interface PragmaTableInfoRow {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

interface PragmaIndexListRow {
  seq: number;
  name: string;
  unique: number;
  origin: string;
  partial: number;
}

interface PragmaIndexInfoRow {
  seqno: number;
  cid: number;
  name: string | null;
}

interface PragmaForeignKeyRow {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string;
  on_update: string;
  on_delete: string;
  match: string;
}

function getSchemaTables(): SQLiteTable[] {
  return (Object.values(schema) as unknown[]).filter((val): val is SQLiteTable => isTable(val));
}

function normalizeAffinity(rawType: string): 'INTEGER' | 'REAL' | 'TEXT' | 'BLOB' {
  const upper = rawType.trim().toUpperCase();
  if (upper.includes('INT')) return 'INTEGER';
  if (upper.includes('REAL') || upper.includes('FLOA') || upper.includes('DOUB')) return 'REAL';
  if (upper.includes('BLOB')) return 'BLOB';
  return 'TEXT';
}

function normalizeScalarDefault(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return typeof raw === 'boolean' ? (raw ? '1' : '0') : String(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (
      (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
      (trimmed.startsWith('"') && trimmed.endsWith('"'))
    ) {
      return trimmed.slice(1, -1);
    }
    return trimmed;
  }
  // Expresión SQL no escalar (p. ej. sql`...`): se omite la comparación literal
  return null;
}

function assertSchemaParity(sqlite: Database.Database, label: string): void {
  const schemaTables = getSchemaTables();
  const schemaByName = new Map<string, SQLiteTable>();
  for (const tbl of schemaTables) {
    const cfg = getTableConfig(tbl);
    schemaByName.set(cfg.name, tbl);
  }

  const dbTableRows = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all() as Array<{ name: string }>;
  const dbTableNames = dbTableRows.map((r) => r.name).sort();
  const expectedTableNames = Array.from(schemaByName.keys()).sort();

  expect(dbTableNames, `[${label}] Tablas en SQLite vs schema.ts`).toEqual(expectedTableNames);

  for (const [tableName, table] of schemaByName.entries()) {
    const cfg = getTableConfig(table);

    // 1. Columnas: nombre exacto, afinidad, notNull, primary y default escalar
    const pragmaCols = sqlite
      .prepare(`PRAGMA table_info("${tableName}")`)
      .all() as PragmaTableInfoRow[];
    const pragmaColMap = new Map(pragmaCols.map((c) => [c.name, c]));

    const expectedColNames = cfg.columns.map((c) => c.name).sort();
    const actualColNames = pragmaCols.map((c) => c.name).sort();
    expect(actualColNames, `[${label}] Columnas de ${tableName}`).toEqual(expectedColNames);

    for (const col of cfg.columns) {
      const actual = pragmaColMap.get(col.name);
      expect(actual, `[${label}] Falta columna ${tableName}.${col.name}`).toBeDefined();
      if (!actual) continue;

      const expectedAff = normalizeAffinity(col.getSQLType());
      const actualAff = normalizeAffinity(actual.type);
      expect(actualAff, `[${label}] Afinidad de ${tableName}.${col.name}`).toBe(expectedAff);

      const isPrimary = actual.pk >= 1;
      expect(isPrimary, `[${label}] Primary key de ${tableName}.${col.name}`).toBe(col.primary);

      // En SQLite una INTEGER PRIMARY KEY sin NOT NULL explícito reporta notnull=0 pero pk=1
      const isImplicitNotNullPk = actual.pk === 1 && actualAff === 'INTEGER';
      const effectiveNotNull = actual.notnull === 1 || isImplicitNotNullPk;
      const expectedNotNull = col.notNull || col.primary;
      expect(effectiveNotNull, `[${label}] notNull de ${tableName}.${col.name}`).toBe(
        expectedNotNull
      );

      if (col.hasDefault && col.default !== undefined && typeof col.default !== 'object') {
        const expectedDef = normalizeScalarDefault(col.default);
        const actualDef = normalizeScalarDefault(actual.dflt_value);
        expect(actualDef, `[${label}] Default de ${tableName}.${col.name}`).toBe(expectedDef);
      }
    }

    // 2. Índices explícitos (ignorando sqlite_autoindex_* / origin === 'pk')
    const pragmaIdxList = (
      sqlite.prepare(`PRAGMA index_list("${tableName}")`).all() as PragmaIndexListRow[]
    ).filter((idx) => idx.origin !== 'pk' && !idx.name.startsWith('sqlite_autoindex_'));

    const actualIdxMap = new Map<string, { unique: boolean; columns: string[] }>();
    for (const idx of pragmaIdxList) {
      const infoRows = sqlite
        .prepare(`PRAGMA index_info("${idx.name}")`)
        .all() as PragmaIndexInfoRow[];
      const orderedCols = infoRows
        .sort((a, b) => a.seqno - b.seqno)
        .map((r) => r.name ?? '');
      actualIdxMap.set(idx.name, { unique: idx.unique === 1, columns: orderedCols });
    }

    const expectedIdxMap = new Map<string, { unique: boolean; columns: string[] }>();
    for (const idx of cfg.indexes) {
      const cols = idx.config.columns.map((c) => ('name' in c ? String(c.name) : ''));
      expectedIdxMap.set(idx.config.name, { unique: Boolean(idx.config.unique), columns: cols });
    }

    expect(
      Array.from(actualIdxMap.keys()).sort(),
      `[${label}] Índices de ${tableName}`
    ).toEqual(Array.from(expectedIdxMap.keys()).sort());

    for (const [idxName, exp] of expectedIdxMap.entries()) {
      const act = actualIdxMap.get(idxName);
      expect(act, `[${label}] Falta índice ${idxName} en ${tableName}`).toBeDefined();
      if (!act) continue;
      expect(act.unique, `[${label}] Unicidad del índice ${idxName}`).toBe(exp.unique);
      expect(act.columns, `[${label}] Columnas del índice ${idxName}`).toEqual(exp.columns);
    }

    // 3. Claves foráneas
    const fkRows = sqlite
      .prepare(`PRAGMA foreign_key_list("${tableName}")`)
      .all() as PragmaForeignKeyRow[];
    const actualFks = groupForeignKeys(fkRows).sort();
    const expectedFks = cfg.foreignKeys
      .map((fk) => {
        const ref = fk.reference();
        const targetTable = getTableConfig(ref.foreignTable).name;
        const fromCols = ref.columns.map((c) => c.name).join(',');
        const toCols = ref.foreignColumns.map((c) => c.name).join(',');
        const onDelete = (fk.onDelete ?? 'no action').toUpperCase();
        return `${fromCols}->${targetTable}(${toCols}):${onDelete}`;
      })
      .sort();

    expect(actualFks, `[${label}] Claves foráneas de ${tableName}`).toEqual(expectedFks);
  }
}

function groupForeignKeys(rows: PragmaForeignKeyRow[]): string[] {
  const byId = new Map<number, PragmaForeignKeyRow[]>();
  for (const row of rows) {
    const bucket = byId.get(row.id) ?? [];
    bucket.push(row);
    byId.set(row.id, bucket);
  }
  const result: string[] = [];
  for (const group of byId.values()) {
    group.sort((a, b) => a.seq - b.seq);
    const fromCols = group.map((g) => g.from).join(',');
    const toCols = group.map((g) => g.to).join(',');
    const target = group[0]!.table;
    const onDelete = group[0]!.on_delete.toUpperCase();
    result.push(`${fromCols}->${target}(${toCols}):${onDelete}`);
  }
  return result;
}

describe('Paridad entre schema.ts y migrate.ts', () => {
  it('mantiene paridad 1:1 de tablas, columnas, índices y claves foráneas tras migrar una BD limpia', () => {
    const sqlite = new Database(':memory:');
    try {
      runMigrations(sqlite);
      assertSchemaParity(sqlite, 'clean');

      expect(sqlite.pragma('foreign_key_check')).toEqual([]);
      expect(sqlite.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    } finally {
      sqlite.close();
    }
  });

  it('migra un esquema legado v1.0 con datos reales interconectados y es idempotente en doble ejecución', () => {
    const dbPath = makeTempDbPath('petao-legacy-v1-');
    const sqlite = new Database(dbPath);
    try {
      sqlite.pragma('foreign_keys = ON');
      sqlite.exec(`
        CREATE TABLE app_settings (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE sessions (
          token_hash TEXT PRIMARY KEY NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          last_seen_at INTEGER NOT NULL,
          user_agent TEXT
        );

        CREATE TABLE sync_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          provider TEXT NOT NULL,
          status TEXT NOT NULL,
          processed INTEGER NOT NULL DEFAULT 0,
          total INTEGER,
          message TEXT NOT NULL DEFAULT '',
          started_at INTEGER NOT NULL,
          finished_at INTEGER
        );

        CREATE TABLE fitness_exercises (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          norm_name TEXT NOT NULL,
          muscle_group TEXT NOT NULL DEFAULT 'other',
          equipment TEXT NOT NULL,
          notes TEXT,
          archived INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX idx_fitness_exercises_norm_name ON fitness_exercises(norm_name);
        CREATE INDEX idx_fitness_exercises_group ON fitness_exercises(muscle_group, archived);

        CREATE TABLE fitness_routines (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          description TEXT,
          color TEXT NOT NULL DEFAULT '#10b981',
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
        CREATE INDEX idx_fitness_routine_items_routine ON fitness_routine_items(routine_id, sort_order);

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
        CREATE INDEX idx_fitness_workouts_date ON fitness_workouts(date_iso, started_at);
        CREATE UNIQUE INDEX idx_fitness_workouts_source_ext ON fitness_workouts(source, external_id);

        CREATE TABLE fitness_workout_sets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          workout_id INTEGER NOT NULL REFERENCES fitness_workouts(id) ON DELETE CASCADE,
          exercise_id INTEGER NOT NULL REFERENCES fitness_exercises(id) ON DELETE CASCADE,
          set_number INTEGER NOT NULL DEFAULT 1,
          set_type TEXT NOT NULL DEFAULT 'normal',
          weight_kg REAL NOT NULL DEFAULT 0,
          reps REAL NOT NULL DEFAULT 0,
          rir REAL,
          is_completed INTEGER NOT NULL DEFAULT 1,
          is_pr INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX idx_fitness_sets_workout ON fitness_workout_sets(workout_id, id);
        CREATE INDEX idx_fitness_sets_exercise ON fitness_workout_sets(exercise_id, workout_id);

        CREATE TABLE fitness_climbing_routes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          workout_id INTEGER NOT NULL REFERENCES fitness_workouts(id) ON DELETE CASCADE,
          route_number INTEGER NOT NULL DEFAULT 1,
          colors_json TEXT NOT NULL DEFAULT '[]',
          manual_grade TEXT,
          grade_score REAL NOT NULL DEFAULT 0,
          attempts INTEGER NOT NULL DEFAULT 1,
          is_completed INTEGER NOT NULL DEFAULT 1,
          is_pr INTEGER NOT NULL DEFAULT 0,
          notes TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX idx_fitness_climbing_routes_workout
          ON fitness_climbing_routes(workout_id, route_number, id);

        CREATE TABLE body_metrics (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          date_iso TEXT NOT NULL,
          measured_at INTEGER NOT NULL,
          source TEXT NOT NULL DEFAULT 'manual',
          weight_kg REAL,
          body_fat_pct REAL,
          muscle_mass_kg REAL,
          waist_cm REAL,
          chest_cm REAL,
          hip_cm REAL,
          arm_cm REAL,
          thigh_cm REAL,
          notes TEXT,
          updated_at INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX idx_body_metrics_date_source ON body_metrics(date_iso, source);
        CREATE INDEX idx_body_metrics_date ON body_metrics(date_iso);

        CREATE TABLE health_daily_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          date_iso TEXT NOT NULL,
          steps INTEGER,
          distance_meters REAL,
          active_calories_kcal INTEGER,
          total_calories_kcal INTEGER,
          active_minutes INTEGER,
          sleep_minutes INTEGER,
          sleep_deep_minutes INTEGER,
          sleep_rem_minutes INTEGER,
          sleep_light_minutes INTEGER,
          sleep_awake_minutes INTEGER,
          resting_hr_bpm INTEGER,
          hrv_ms REAL,
          source TEXT NOT NULL DEFAULT 'google_health',
          updated_at INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX idx_health_daily_logs_date ON health_daily_logs(date_iso);

        CREATE TABLE coach_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          period TEXT NOT NULL,
          range_start TEXT NOT NULL,
          range_end TEXT NOT NULL,
          strategy TEXT NOT NULL,
          models_json TEXT NOT NULL,
          status TEXT NOT NULL,
          input_hash TEXT,
          input_json TEXT,
          output_json TEXT,
          steps_json TEXT,
          metrics_json TEXT,
          is_primary INTEGER NOT NULL DEFAULT 1,
          rating INTEGER,
          rating_note TEXT,
          external_text TEXT,
          error TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX idx_coach_runs_period_range ON coach_runs(period, range_start);

        CREATE TABLE coach_hypotheses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          text TEXT NOT NULL,
          metrics_json TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          created_run_id INTEGER NOT NULL,
          last_run_id INTEGER,
          evidence TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX idx_coach_hypotheses_status ON coach_hypotheses(status);
      `);

      // Datos reales interconectados del esquema legado v1.0
      const ts = 1_750_000_000;
      sqlite
        .prepare(
          `INSERT INTO fitness_exercises (id, name, norm_name, muscle_group, equipment, archived, created_at, updated_at)
           VALUES (1, 'Press banca', 'press banca', 'chest', 'barbell', 0, ?, ?),
                  (2, 'Curl de bíceps', 'curl de biceps', 'arms', 'dumbbell', 0, ?, ?),
                  (3, 'Fondos', 'fondos', 'arms', 'bodyweight', 0, ?, ?)`
        )
        .run(ts, ts, ts, ts, ts, ts);

      sqlite
        .prepare(
          `INSERT INTO fitness_routines (id, name, created_at, updated_at)
           VALUES (1, 'Torso Legacy', ?, ?)`
        )
        .run(ts, ts);

      sqlite
        .prepare(
          `INSERT INTO fitness_routine_items (routine_id, exercise_id, sort_order, target_sets, target_reps_min, rest_seconds)
           VALUES (1, 1, 0, 3, 8, 120)`
        )
        .run();

      sqlite
        .prepare(
          `INSERT INTO fitness_workouts (id, routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
           VALUES (1, 1, 'Fuerza Legacy', '2026-06-10', ?, ?, 55, 'manual', ?, ?),
                  (2, NULL, 'Escalada Legacy Base', '2026-06-11', ?, ?, 60, 'manual', ?, ?),
                  (3, NULL, 'Escalada Legacy PR', '2026-06-14', ?, ?, 70, 'manual', ?, ?)`
        )
        .run(
          ts,
          ts + 3300,
          ts,
          ts,
          ts + 86400,
          ts + 90000,
          ts + 86400,
          ts + 86400,
          ts + 345600,
          ts + 349800,
          ts + 345600,
          ts + 345600
        );

      sqlite
        .prepare(
          `INSERT INTO fitness_workout_sets (workout_id, exercise_id, set_number, weight_kg, reps, is_completed, created_at)
           VALUES (1, 1, 1, 80, 8, 1, ?),
                  (1, 2, 1, 14, 12, 1, ?)`
        )
        .run(ts, ts);

      sqlite
        .prepare(
          `INSERT INTO fitness_climbing_routes (workout_id, route_number, colors_json, manual_grade, grade_score, attempts, is_completed, is_pr, created_at)
           VALUES (2, 1, '["green"]', 'V2', 2.0, 1, 1, 0, ?),
                  (3, 1, '["blue"]', 'V4', 4.0, 2, 1, 0, ?)`
        )
        .run(ts + 86400, ts + 345600);

      sqlite
        .prepare(
          `INSERT INTO health_daily_logs (date_iso, steps, sleep_minutes, resting_hr_bpm, hrv_ms, updated_at)
           VALUES ('2026-06-10', 9800, 445, 52, 64.5, ?)`
        )
        .run(ts);

      sqlite
        .prepare(
          `INSERT INTO coach_runs (period, range_start, range_end, strategy, models_json, status, created_at, updated_at)
           VALUES ('day', '2026-06-10', '2026-06-10', 'legacy-v1', '{}', 'done', ?, ?)`
        )
        .run(ts, ts);

      sqlite
        .prepare(
          `INSERT INTO coach_hypotheses (text, metrics_json, status, created_run_id, created_at, updated_at)
           VALUES ('Hipótesis legacy sin regla', '["sleep"]', 'open', 1, ?, ?)`
        )
        .run(ts, ts);

      // Primera y segunda ejecución consecutiva de migraciones (idempotencia)
      runMigrations(sqlite);
      runMigrations(sqlite);

      // 1. Paridad completa con schema.ts tras migrar desde legado
      assertSchemaParity(sqlite, 'legacy-v1-migrated');

      // 2. Backfills y supervivencia de datos históricos
      const exercises = sqlite
        .prepare('SELECT id, muscle_group, load_mode, primary_subgroups_json FROM fitness_exercises ORDER BY id')
        .all() as Array<{
        id: number;
        muscle_group: string;
        load_mode: string;
        primary_subgroups_json: string;
      }>;
      expect(exercises).toHaveLength(3);
      expect(exercises[0]!.muscle_group).toBe('chest');
      expect(JSON.parse(exercises[0]!.primary_subgroups_json).length).toBeGreaterThan(0);
      expect(exercises[1]!.muscle_group).toBe('biceps');
      expect(exercises[2]!.load_mode).toBe('assisted');

      const sets = sqlite
        .prepare('SELECT exercise_id, equipment, weight_kg FROM fitness_workout_sets ORDER BY id')
        .all() as Array<{ exercise_id: number; equipment: string | null; weight_kg: number }>;
      expect(sets).toHaveLength(2);
      expect(sets[0]).toEqual({ exercise_id: 1, equipment: 'barbell', weight_kg: 80 });
      expect(sets[1]).toEqual({ exercise_id: 2, equipment: 'dumbbell', weight_kg: 14 });

      const route = sqlite
        .prepare('SELECT manual_grade, grade_score, is_pr FROM fitness_climbing_routes WHERE workout_id = 3')
        .get() as { manual_grade: string; grade_score: number; is_pr: number };
      expect(route.manual_grade).toBe('V4');
      expect(route.grade_score).toBeGreaterThan(0);
      expect(route.grade_score).not.toBe(4.0);
      expect(route.is_pr).toBe(1);

      const health = sqlite
        .prepare('SELECT steps, sleep_minutes, spo2_avg_pct, skin_temp_deviation_c FROM health_daily_logs WHERE date_iso = ?')
        .get('2026-06-10') as {
        steps: number;
        sleep_minutes: number;
        spo2_avg_pct: number | null;
        skin_temp_deviation_c: number | null;
      };
      expect(health.steps).toBe(9800);
      expect(health.sleep_minutes).toBe(445);
      expect(health.spo2_avg_pct).toBeNull();
      expect(health.skin_temp_deviation_c).toBeNull();

      // Coach v1 legacy debe haberse limpiado al subir a coach.schema_version = '2'
      expect((sqlite.prepare('SELECT COUNT(*) AS c FROM coach_runs').get() as { c: number }).c).toBe(0);
      expect((sqlite.prepare('SELECT COUNT(*) AS c FROM coach_hypotheses').get() as { c: number }).c).toBe(0);

      // Integridad y claves foráneas
      expect(sqlite.pragma('foreign_key_check')).toEqual([]);
      expect(sqlite.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    } finally {
      sqlite.close();
    }
  });
});
