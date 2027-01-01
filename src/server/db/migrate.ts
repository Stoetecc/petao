import type Database from 'better-sqlite3';
import { DEFAULT_DAILY_TAGS } from '../../shared/checkins.js';
import {
  deriveSecondaryMuscleGroupsFromSubgroups,
  inferExerciseClassification,
  isValidMuscleGroup,
  isValidMuscleSubgroup,
  normalizeTextForClassification,
} from '../../shared/muscle-taxonomy.js';
import type { MuscleGroup, MuscleSubgroup } from '../../shared/types.js';
import {
  computeClimbingRouteScore,
  normalizeClimbingColors,
  normalizeManualClimbingGrade,
} from '../../shared/climbing.js';
import { recomputeClimbingPrs } from '../services/fitness/climbing.js';
import { shouldStoreExternalWorkout } from '../utils/workout-filter.js';

export function runMigrations(sqlite: Database.Database): void {
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      user_agent TEXT
    );

    CREATE TABLE IF NOT EXISTS sync_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL,
      status TEXT NOT NULL,
      processed INTEGER NOT NULL DEFAULT 0,
      total INTEGER,
      message TEXT NOT NULL DEFAULT '',
      started_at INTEGER NOT NULL,
      finished_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS fitness_exercises (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      norm_name TEXT NOT NULL,
      muscle_group TEXT NOT NULL DEFAULT 'other',
      secondary_muscles_json TEXT NOT NULL DEFAULT '[]',
      primary_subgroups_json TEXT NOT NULL DEFAULT '[]',
      secondary_subgroups_json TEXT NOT NULL DEFAULT '[]',
      equipment TEXT,
      load_mode TEXT NOT NULL DEFAULT 'weight',
      load_unit TEXT,
      load_options_json TEXT,
      notes TEXT,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fitness_exercises_norm_name ON fitness_exercises(norm_name);
    CREATE INDEX IF NOT EXISTS idx_fitness_exercises_group ON fitness_exercises(muscle_group, archived);

    CREATE TABLE IF NOT EXISTS fitness_routines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      color TEXT NOT NULL DEFAULT '#10b981',
      sort_order INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fitness_routine_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      routine_id INTEGER NOT NULL REFERENCES fitness_routines(id) ON DELETE CASCADE,
      exercise_id INTEGER NOT NULL REFERENCES fitness_exercises(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      target_sets INTEGER NOT NULL DEFAULT 3,
      target_reps_min INTEGER NOT NULL DEFAULT 8,
      target_reps_max INTEGER,
      notes TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_fitness_routine_items_routine ON fitness_routine_items(routine_id, sort_order);

    CREATE TABLE IF NOT EXISTS fitness_workouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      routine_id INTEGER REFERENCES fitness_routines(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      date_iso TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      duration_minutes INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      pre_workout INTEGER NOT NULL DEFAULT 0,
      is_deload INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual',
      external_id TEXT,
      client_request_id TEXT,
      linked_source TEXT,
      linked_external_id TEXT,
      exercise_type TEXT,
      calories_kcal INTEGER,
      avg_hr_bpm INTEGER,
      distance_meters REAL,
      pace_sec_per_km INTEGER,
      elevation_gain_meters REAL,
      steps INTEGER,
      active_zone_minutes INTEGER,
      has_gps INTEGER,
      gps_imported INTEGER NOT NULL DEFAULT 0,
      route_place_label TEXT,
      device_name TEXT,
      max_hr_bpm INTEGER,
      cadence_avg_spm INTEGER,
      hr_zone_light_sec INTEGER,
      hr_zone_moderate_sec INTEGER,
      hr_zone_vigorous_sec INTEGER,
      hr_zone_peak_sec INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_fitness_workouts_date ON fitness_workouts(date_iso, started_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fitness_workouts_source_ext ON fitness_workouts(source, external_id);

    CREATE TABLE IF NOT EXISTS fitness_workout_sets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workout_id INTEGER NOT NULL REFERENCES fitness_workouts(id) ON DELETE CASCADE,
      exercise_id INTEGER NOT NULL REFERENCES fitness_exercises(id) ON DELETE CASCADE,
      equipment TEXT,
      set_number INTEGER NOT NULL DEFAULT 1,
      set_type TEXT NOT NULL DEFAULT 'normal',
      weight_kg REAL NOT NULL DEFAULT 0,
      load_label TEXT,
      reps REAL NOT NULL DEFAULT 0,
      rir REAL,
      is_completed INTEGER NOT NULL DEFAULT 1,
      is_pr INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_fitness_sets_workout ON fitness_workout_sets(workout_id, id);
    CREATE INDEX IF NOT EXISTS idx_fitness_sets_exercise ON fitness_workout_sets(exercise_id, workout_id);

    CREATE TABLE IF NOT EXISTS fitness_climbing_routes (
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
    CREATE INDEX IF NOT EXISTS idx_fitness_climbing_routes_workout
      ON fitness_climbing_routes(workout_id, route_number, id);

    CREATE TABLE IF NOT EXISTS body_metrics (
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
    CREATE UNIQUE INDEX IF NOT EXISTS idx_body_metrics_date_source ON body_metrics(date_iso, source);

    CREATE TABLE IF NOT EXISTS health_daily_logs (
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
      sleep_start_at TEXT,
      sleep_end_at TEXT,
      sleep_sessions INTEGER,
      resting_hr_bpm INTEGER,
      hrv_ms REAL,
      spo2_avg_pct REAL,
      respiratory_rate_brpm REAL,
      skin_temp_deviation_c REAL,
      source TEXT NOT NULL DEFAULT 'google_health',
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_health_daily_logs_date ON health_daily_logs(date_iso);

    CREATE TABLE IF NOT EXISTS coach_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      edition TEXT NOT NULL DEFAULT 'final',
      period TEXT NOT NULL,
      range_start TEXT NOT NULL,
      range_end TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'overview',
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

    CREATE TABLE IF NOT EXISTS coach_hypotheses (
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
    CREATE INDEX IF NOT EXISTS idx_coach_hypotheses_status
      ON coach_hypotheses(status);
  `);

  ensureFitnessWorkoutColumns(sqlite);
  ensureFitnessSchemaUpdates(sqlite);
  ensureHealthSleepTimingColumns(sqlite);
  ensureHealthExtraMetricsColumns(sqlite);
  ensureCoachScopeColumns(sqlite);
  ensureCoachV2Foundation(sqlite);
  ensureCoachV2Reset(sqlite);
  ensureExternalWalkFilterCleanup(sqlite);
  ensureSkinTempResetV1(sqlite);
  ensureMuscleTaxonomyV2(sqlite);
  ensureAssistedLoadModeV1(sqlite);
  ensurePerfAuditIndexesV1(sqlite);
  ensureDailyCheckinsFoundation(sqlite);
  ensureMuscleSubgroupsV3(sqlite);
  ensureMuscleSubgroupsV3Fix1(sqlite);
  ensureMuscleSubgroupsV3Fix2(sqlite);
  ensureTrazaMusicFoundation(sqlite);
  ensureAnnualWrappedFoundation(sqlite);
  ensureCoachRunEditionColumn(sqlite);
  ensureHevyFoundation(sqlite);
  ensureClimbingVScaleRescored(sqlite);
  ensureWorkoutGpsAndTelemetryFoundation(sqlite);
  ensureWorkoutNotesAndFeedbackColumns(sqlite);
  ensureLiveWorkoutStateFoundation(sqlite);
}

/**
 * Añade de forma idempotente las columnas de horario y sesiones de sueño a health_daily_logs.
 */
export function ensureHealthSleepTimingColumns(sqlite: Database.Database): void {
  const existingCols = new Set(
    (sqlite.prepare('PRAGMA table_info(health_daily_logs)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );

  const columnsToAdd: Array<[string, string]> = [
    ['sleep_start_at', 'TEXT'],
    ['sleep_end_at', 'TEXT'],
    ['sleep_sessions', 'INTEGER'],
  ];

  for (const [colName, colDef] of columnsToAdd) {
    if (!existingCols.has(colName)) {
      sqlite.exec(`ALTER TABLE health_daily_logs ADD COLUMN ${colName} ${colDef}`);
    }
  }
}

/**
 * Añade de forma idempotente las columnas de métricas extra de Google Health
 * (SpO₂, frecuencia respiratoria y desviación térmica cutánea) a health_daily_logs.
 */
export function ensureHealthExtraMetricsColumns(sqlite: Database.Database): void {
  const existingCols = new Set(
    (sqlite.prepare('PRAGMA table_info(health_daily_logs)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );

  const columnsToAdd: Array<[string, string]> = [
    ['spo2_avg_pct', 'REAL'],
    ['respiratory_rate_brpm', 'REAL'],
    ['skin_temp_deviation_c', 'REAL'],
  ];

  for (const [colName, colDef] of columnsToAdd) {
    if (!existingCols.has(colName)) {
      sqlite.exec(`ALTER TABLE health_daily_logs ADD COLUMN ${colName} ${colDef}`);
    }
  }
}

/**
 * Añade de forma idempotente las columnas de métricas de ejercicio externo (Google Health / wearables)
 * a fitness_workouts en bases existentes.
 */
export function ensureFitnessWorkoutColumns(sqlite: Database.Database): void {
  const existingCols = new Set(
    (sqlite.prepare('PRAGMA table_info(fitness_workouts)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );

  const columnsToAdd: Array<[string, string]> = [
    ['pre_workout', 'INTEGER NOT NULL DEFAULT 0'],
    ['client_request_id', 'TEXT'],
    ['linked_source', 'TEXT'],
    ['linked_external_id', 'TEXT'],
    ['exercise_type', 'TEXT'],
    ['calories_kcal', 'INTEGER'],
    ['avg_hr_bpm', 'INTEGER'],
    ['distance_meters', 'REAL'],
    ['pace_sec_per_km', 'INTEGER'],
    ['elevation_gain_meters', 'REAL'],
    ['steps', 'INTEGER'],
    ['active_zone_minutes', 'INTEGER'],
  ];

  for (const [colName, colDef] of columnsToAdd) {
    if (!existingCols.has(colName)) {
      sqlite.exec(`ALTER TABLE fitness_workouts ADD COLUMN ${colName} ${colDef}`);
    }
  }
  sqlite.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_fitness_workouts_linked_ext ON fitness_workouts(linked_source, linked_external_id)'
  );
  sqlite.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_fitness_workouts_client_req ON fitness_workouts(client_request_id)'
  );
}

/**
 * Migra de forma idempotente el esquema de fitness en bases existentes:
 * - Elimina `rest_seconds` de `fitness_routine_items`.
 * - Hace nullable `equipment` en `fitness_exercises` preservando IDs y claves foráneas.
 * - Añade `equipment` y `load_label` a `fitness_workout_sets`.
 * - Añade `load_mode`, `load_unit`, `load_options_json` y `secondary_muscles_json` a `fitness_exercises`.
 */
export function ensureFitnessSchemaUpdates(sqlite: Database.Database): void {
  const routineCols = sqlite
    .prepare('PRAGMA table_info(fitness_routine_items)')
    .all() as Array<{ name: string }>;
  if (routineCols.some((c) => c.name === 'rest_seconds')) {
    sqlite.exec('ALTER TABLE fitness_routine_items DROP COLUMN rest_seconds');
  }

  const exerciseCols = sqlite
    .prepare('PRAGMA table_info(fitness_exercises)')
    .all() as Array<{ name: string; notnull: number }>;
  const equipCol = exerciseCols.find((c) => c.name === 'equipment');
  if (equipCol && equipCol.notnull === 1) {
    sqlite.pragma('foreign_keys = OFF');
    try {
      sqlite.transaction(() => {
        sqlite.exec(`
          CREATE TABLE fitness_exercises_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            norm_name TEXT NOT NULL,
            muscle_group TEXT NOT NULL DEFAULT 'other',
            equipment TEXT,
            notes TEXT,
            archived INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          INSERT INTO fitness_exercises_new (id, name, norm_name, muscle_group, equipment, notes, archived, created_at, updated_at)
          SELECT id, name, norm_name, muscle_group, equipment, notes, archived, created_at, updated_at
          FROM fitness_exercises;
          DROP TABLE fitness_exercises;
          ALTER TABLE fitness_exercises_new RENAME TO fitness_exercises;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_fitness_exercises_norm_name ON fitness_exercises(norm_name);
          CREATE INDEX IF NOT EXISTS idx_fitness_exercises_group ON fitness_exercises(muscle_group, archived);
        `);
      })();
    } finally {
      sqlite.pragma('foreign_keys = ON');
    }
  }

  const setCols = sqlite
    .prepare('PRAGMA table_info(fitness_workout_sets)')
    .all() as Array<{ name: string }>;
  if (!setCols.some((c) => c.name === 'equipment')) {
    sqlite.exec('ALTER TABLE fitness_workout_sets ADD COLUMN equipment TEXT');
    sqlite.exec(`
      UPDATE fitness_workout_sets
      SET equipment = (SELECT e.equipment FROM fitness_exercises e WHERE e.id = fitness_workout_sets.exercise_id)
      WHERE equipment IS NULL
    `);
  }
  if (!setCols.some((c) => c.name === 'load_label')) {
    sqlite.exec('ALTER TABLE fitness_workout_sets ADD COLUMN load_label TEXT');
  }
  sqlite.exec(
    'CREATE INDEX IF NOT EXISTS idx_fitness_sets_ex_equip ON fitness_workout_sets(exercise_id, equipment, workout_id)'
  );

  const updatedExerciseCols = sqlite
    .prepare('PRAGMA table_info(fitness_exercises)')
    .all() as Array<{ name: string }>;
  if (!updatedExerciseCols.some((c) => c.name === 'load_mode')) {
    sqlite.exec("ALTER TABLE fitness_exercises ADD COLUMN load_mode TEXT NOT NULL DEFAULT 'weight'");
  }
  if (!updatedExerciseCols.some((c) => c.name === 'load_unit')) {
    sqlite.exec('ALTER TABLE fitness_exercises ADD COLUMN load_unit TEXT');
  }
  if (!updatedExerciseCols.some((c) => c.name === 'load_options_json')) {
    sqlite.exec('ALTER TABLE fitness_exercises ADD COLUMN load_options_json TEXT');
  }
  if (!updatedExerciseCols.some((c) => c.name === 'secondary_muscles_json')) {
    sqlite.exec(
      "ALTER TABLE fitness_exercises ADD COLUMN secondary_muscles_json TEXT NOT NULL DEFAULT '[]'"
    );
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS fitness_climbing_routes (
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
    CREATE INDEX IF NOT EXISTS idx_fitness_climbing_routes_workout
      ON fitness_climbing_routes(workout_id, route_number, id);
  `);
}

/**
 * Añade de forma idempotente `scope` e índice por `(period, range_start, scope)` a `coach_runs`
 * para soportar análisis por preset y boletines transversales.
 */
export function ensureCoachScopeColumns(sqlite: Database.Database): void {
  const cols = sqlite
    .prepare('PRAGMA table_info(coach_runs)')
    .all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'scope')) {
    sqlite.exec("ALTER TABLE coach_runs ADD COLUMN scope TEXT NOT NULL DEFAULT 'overview'");
  }
  sqlite.exec(`
    DROP INDEX IF EXISTS idx_coach_runs_key;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_coach_runs_scope_key
      ON coach_runs(period, range_start, scope, strategy, is_primary)
      WHERE is_primary = 1;
    CREATE INDEX IF NOT EXISTS idx_coach_runs_period_range_scope
      ON coach_runs(period, range_start, scope);
  `);
}

/**
 * Añade de forma idempotente las columnas ejecutables de Coach v2 a `coach_hypotheses`
 * y crea las tablas permanentes `coach_playbook`, `coach_embeddings`, `coach_chat_threads`
 * y `coach_chat_messages` preservando el resto de la base de datos intacta.
 */
export function ensureCoachV2Foundation(sqlite: Database.Database): void {
  const hypCols = new Set(
    (sqlite.prepare('PRAGMA table_info(coach_hypotheses)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  const hypAdditions: Array<[string, string]> = [
    ['title', 'TEXT'],
    ['domain', 'TEXT'],
    ['rule_json', 'TEXT'],
    ['eval_json', 'TEXT'],
    ['source', "TEXT NOT NULL DEFAULT 'agent'"],
  ];
  for (const [colName, colDef] of hypAdditions) {
    if (!hypCols.has(colName)) {
      sqlite.exec(`ALTER TABLE coach_hypotheses ADD COLUMN ${colName} ${colDef}`);
    }
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS coach_playbook (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL,
      domain TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      rule_json TEXT,
      stats_json TEXT,
      recent_eval_json TEXT,
      confidence TEXT NOT NULL DEFAULT 'media',
      status TEXT NOT NULL DEFAULT 'active',
      hypothesis_id INTEGER,
      drift_note TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_coach_playbook_slug
      ON coach_playbook(slug);
    CREATE INDEX IF NOT EXISTS idx_coach_playbook_status
      ON coach_playbook(status);

    CREATE TABLE IF NOT EXISTS coach_embeddings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_key TEXT NOT NULL,
      doc_type TEXT NOT NULL,
      date_iso TEXT NOT NULL,
      title TEXT NOT NULL,
      content_text TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      embedding_blob BLOB NOT NULL,
      model TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_coach_embeddings_doc_key
      ON coach_embeddings(doc_key);
    CREATE INDEX IF NOT EXISTS idx_coach_embeddings_type_date
      ON coach_embeddings(doc_type, date_iso);

    CREATE TABLE IF NOT EXISTS coach_chat_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      context_period TEXT,
      context_range_start TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coach_chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER NOT NULL REFERENCES coach_chat_threads(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      tool_calls_json TEXT NOT NULL DEFAULT '[]',
      evidence_refs_json TEXT NOT NULL DEFAULT '[]',
      evidence_items_json TEXT,
      model TEXT,
      ms INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_coach_chat_messages_thread
      ON coach_chat_messages(thread_id, id);
  `);

  const chatMsgCols = new Set(
    (sqlite.prepare('PRAGMA table_info(coach_chat_messages)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!chatMsgCols.has('evidence_items_json')) {
    sqlite.exec('ALTER TABLE coach_chat_messages ADD COLUMN evidence_items_json TEXT');
  }
}

/**
 * Añade de forma idempotente las columnas v2 de `coach_runs` y realiza una única vez
 * el borrón y cuenta nueva de ejecuciones/hipótesis v1 legacy (`coach.schema_version = '2'`),
 * manteniendo intactos todos los datos de entrenamientos, salud, composición y ajustes.
 */
export function ensureCoachV2Reset(sqlite: Database.Database): void {
  const runCols = new Set(
    (sqlite.prepare('PRAGMA table_info(coach_runs)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  const runAdditions: Array<[string, string]> = [
    ['kind', "TEXT NOT NULL DEFAULT 'report'"],
    ['model', 'TEXT'],
    ['trace_json', 'TEXT'],
    ['verification_json', 'TEXT'],
  ];
  for (const [colName, colDef] of runAdditions) {
    if (!runCols.has(colName)) {
      sqlite.exec(`ALTER TABLE coach_runs ADD COLUMN ${colName} ${colDef}`);
    }
  }

  const verRow = sqlite
    .prepare("SELECT value FROM app_settings WHERE key = 'coach.schema_version' LIMIT 1")
    .get() as { value: string } | undefined;

  if (verRow?.value !== '2') {
    const ts = Math.floor(Date.now() / 1000);
    sqlite.transaction(() => {
      sqlite.exec('DELETE FROM coach_runs');
      sqlite.exec('DELETE FROM coach_hypotheses WHERE rule_json IS NULL');
      sqlite
        .prepare(
          `INSERT INTO app_settings (key, value, updated_at)
           VALUES ('coach.schema_version', '2', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        )
        .run(ts);
    })();
  }
}

interface ExternalWalkCandidateRow {
  id: number;
  source: string;
  exercise_type: string | null;
  name: string;
  duration_minutes: number;
  distance_meters: number | null;
  pace_sec_per_km: number | null;
  avg_hr_bpm: number | null;
  active_zone_minutes: number | null;
  elevation_gain_meters: number | null;
}

/**
 * Elimina de `fitness_workouts` (y su posible entrada en `coach_embeddings`) las
 * caminatas ligeras auto-detectadas de Google Health que no superan el filtro híbrido.
 * Nunca borra sesiones manuales, vinculadas o con series/rutas registradas.
 */
export function pruneNonQualifyingExternalWalks(sqlite: Database.Database): number {
  const candidates = sqlite
    .prepare(
      `SELECT w.id, w.source, w.exercise_type, w.name, w.duration_minutes,
              w.distance_meters, w.pace_sec_per_km, w.avg_hr_bpm,
              w.active_zone_minutes, w.elevation_gain_meters
       FROM fitness_workouts w
       WHERE w.source = 'google_health'
         AND w.linked_source IS NULL
         AND NOT EXISTS (SELECT 1 FROM fitness_workout_sets s WHERE s.workout_id = w.id)
         AND NOT EXISTS (SELECT 1 FROM fitness_climbing_routes r WHERE r.workout_id = w.id)`
    )
    .all() as ExternalWalkCandidateRow[];

  const idsToDelete: number[] = [];
  for (const row of candidates) {
    const keep = shouldStoreExternalWorkout({
      source: row.source,
      exerciseType: row.exercise_type,
      name: row.name,
      durationMinutes: row.duration_minutes,
      distanceMeters: row.distance_meters,
      paceSecPerKm: row.pace_sec_per_km,
      avgHrBpm: row.avg_hr_bpm,
      activeZoneMinutes: row.active_zone_minutes,
      elevationGainMeters: row.elevation_gain_meters,
    });
    if (!keep) {
      idsToDelete.push(row.id);
    }
  }

  if (idsToDelete.length === 0) return 0;

  const deleteWorkoutStmt = sqlite.prepare('DELETE FROM fitness_workouts WHERE id = ?');
  const deleteEmbeddingStmt = sqlite.prepare('DELETE FROM coach_embeddings WHERE doc_key = ?');

  sqlite.transaction(() => {
    for (const id of idsToDelete) {
      deleteWorkoutStmt.run(id);
      deleteEmbeddingStmt.run(`workout:${id}`);
    }
  })();

  return idsToDelete.length;
}

/**
 * Ejecuta una única vez la limpieza histórica de caminatas ligeras de Google Health
 * marcando `fitness.walk_filter_version = '1'` en `app_settings`.
 */
export function ensureExternalWalkFilterCleanup(sqlite: Database.Database): void {
  const verRow = sqlite
    .prepare("SELECT value FROM app_settings WHERE key = 'fitness.walk_filter_version' LIMIT 1")
    .get() as { value: string } | undefined;

  if (verRow?.value === '1') return;

  const ts = Math.floor(Date.now() / 1000);
  sqlite.transaction(() => {
    pruneNonQualifyingExternalWalks(sqlite);
    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('fitness.walk_filter_version', '1', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(ts);
  })();
}

/**
 * Limpia una única vez los valores erróneos de desviación térmica cutánea
 * guardados antes de excluir `relativeNightlyStddev30dCelsius`, usando
 * la marca `migration.skin_temp_reset_v1` en `app_settings`.
 */
export function ensureSkinTempResetV1(sqlite: Database.Database): void {
  const row = sqlite
    .prepare("SELECT value FROM app_settings WHERE key = 'migration.skin_temp_reset_v1' LIMIT 1")
    .get() as { value: string } | undefined;

  if (row?.value === '1') return;

  const ts = Math.floor(Date.now() / 1000);
  sqlite.transaction(() => {
    sqlite.exec('UPDATE health_daily_logs SET skin_temp_deviation_c = NULL');
    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('migration.skin_temp_reset_v1', '1', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(ts);
  })();
}

function inferDefaultSecondaryMuscles(normName: string, primary: string): string[] {
  if (primary === 'chest') {
    if (/(apertura|peck|cruce|fly)/.test(normName)) return ['shoulders'];
    if (/(press|fondo|flexion)/.test(normName)) return ['triceps', 'shoulders'];
  }
  if (primary === 'triceps' && /fondo/.test(normName)) {
    return ['chest', 'shoulders'];
  }
  if (primary === 'back' && /(jalon|dominada|remo|pull)/.test(normName)) {
    return ['biceps'];
  }
  if (primary === 'shoulders' && /press/.test(normName)) {
    return ['triceps'];
  }
  if (primary === 'quads') {
    if (/sentadilla/.test(normName)) return ['glutes', 'core'];
    if (/(prensa|zancada|bulgara)/.test(normName)) return ['glutes'];
  }
  if (primary === 'hamstrings' && /(isquio|rumano|peso muerto)/.test(normName)) {
    return ['glutes'];
  }
  if (primary === 'glutes' && /hip thrust/.test(normName)) {
    return ['hamstrings'];
  }
  return [];
}

/**
 * Migra de forma idempotente la taxonomía muscular antigua (`arms`, `legs`) a
 * (`biceps`/`triceps`, `quads`/`hamstrings`) y rellena `secondary_muscles_json`
 * por defecto en ejercicios existentes que lo tengan vacío.
 */
export function ensureMuscleTaxonomyV2(sqlite: Database.Database): void {
  const row = sqlite
    .prepare("SELECT value FROM app_settings WHERE key = 'migration.muscle_taxonomy_v2' LIMIT 1")
    .get() as { value: string } | undefined;

  if (row?.value === '1') return;

  const ts = Math.floor(Date.now() / 1000);
  const exercises = sqlite
    .prepare('SELECT id, norm_name, muscle_group, secondary_muscles_json FROM fitness_exercises')
    .all() as Array<{
    id: number;
    norm_name: string;
    muscle_group: string;
    secondary_muscles_json: string | null;
  }>;

  const updateStmt = sqlite.prepare(
    'UPDATE fitness_exercises SET muscle_group = ?, secondary_muscles_json = ?, updated_at = ? WHERE id = ?'
  );

  sqlite.transaction(() => {
    for (const ex of exercises) {
      let nextGroup = ex.muscle_group;
      if (ex.muscle_group === 'arms') {
        nextGroup = /(tricep|extension|fondo|polea alta|frances|press cerrado|patada|kickback)/.test(
          ex.norm_name
        )
          ? 'triceps'
          : 'biceps';
      } else if (ex.muscle_group === 'legs') {
        nextGroup = /(isquio|femoral|flexion|rumano|peso muerto|nordic|curl)/.test(ex.norm_name)
          ? 'hamstrings'
          : 'quads';
      }

      let parsedSec: string[] = [];
      try {
        const raw = ex.secondary_muscles_json ? JSON.parse(ex.secondary_muscles_json) : [];
        if (Array.isArray(raw)) {
          parsedSec = raw.filter((m): m is string => typeof m === 'string');
        }
      } catch {
        parsedSec = [];
      }

      const mappedSec: string[] = [];
      const seen = new Set<string>();
      for (const m of parsedSec) {
        const mapped = m === 'arms' ? 'biceps' : m === 'legs' ? 'quads' : m;
        if (mapped === nextGroup || seen.has(mapped)) continue;
        seen.add(mapped);
        mappedSec.push(mapped);
      }

      const finalSec =
        mappedSec.length > 0 ? mappedSec : inferDefaultSecondaryMuscles(ex.norm_name, nextGroup);
      const nextSecJson = JSON.stringify(finalSec);

      if (nextGroup !== ex.muscle_group || nextSecJson !== (ex.secondary_muscles_json ?? '[]')) {
        updateStmt.run(nextGroup, nextSecJson, ts, ex.id);
      }
    }

    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('migration.muscle_taxonomy_v2', '1', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(ts);
  })();
}

/**
 * Migra de forma idempotente `Fondos` sin series registradas (que estaba en
 * `load_mode = 'weight'` con `equipment = 'bodyweight'`) al nuevo modo `assisted`.
 */
export function ensureAssistedLoadModeV1(sqlite: Database.Database): void {
  const row = sqlite
    .prepare("SELECT value FROM app_settings WHERE key = 'migration.assisted_load_mode_v1' LIMIT 1")
    .get() as { value: string } | undefined;

  if (row?.value === '1') return;

  const ts = Math.floor(Date.now() / 1000);
  sqlite.transaction(() => {
    sqlite
      .prepare(
        `UPDATE fitness_exercises
         SET load_mode = 'assisted', equipment = NULL, updated_at = ?
         WHERE norm_name = 'fondos'
           AND load_mode = 'weight'
           AND equipment = 'bodyweight'
           AND NOT EXISTS (
             SELECT 1 FROM fitness_workout_sets s WHERE s.exercise_id = fitness_exercises.id
           )`
      )
      .run(ts);

    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('migration.assisted_load_mode_v1', '1', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(ts);
  })();
}

/**
 * Añade índices faltantes en sync_runs, fitness_workouts(routine_id) y coach_runs,
 * y elimina índices prefijo redundantes manteniendo la idempotencia.
 */
export function ensurePerfAuditIndexesV1(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS idx_sync_runs_provider_status_id
      ON sync_runs(provider, status, id);
    CREATE INDEX IF NOT EXISTS idx_sync_runs_provider_id
      ON sync_runs(provider, id);
    CREATE INDEX IF NOT EXISTS idx_fitness_workouts_routine
      ON fitness_workouts(routine_id);
    CREATE INDEX IF NOT EXISTS idx_coach_runs_status_primary_created
      ON coach_runs(status, is_primary, created_at);
    CREATE INDEX IF NOT EXISTS idx_coach_runs_kind_scope_status
      ON coach_runs(kind, scope, status, range_start, id);
    DROP INDEX IF EXISTS idx_body_metrics_date;
    DROP INDEX IF EXISTS idx_coach_runs_period_range;
  `);
}

/**
 * Crea de forma idempotente las tablas de micro check-in diario (`daily_tag_definitions`,
 * `daily_checkins`), siembra el catálogo base de etiquetas y realiza un backfill único
 * desde `fitness_workouts.pre_workout = 1` hacia la etiqueta diaria `pre_workout`.
 */
export function ensureDailyCheckinsFoundation(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS daily_tag_definitions (
      slug TEXT PRIMARY KEY NOT NULL,
      label TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'custom',
      color TEXT NOT NULL DEFAULT 'zinc',
      is_builtin INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 100,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_checkins (
      date_iso TEXT PRIMARY KEY NOT NULL,
      energy_score INTEGER,
      stress_score INTEGER,
      tags_json TEXT NOT NULL DEFAULT '[]',
      discomforts_json TEXT NOT NULL DEFAULT '{}',
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  const ts = Math.floor(Date.now() / 1000);
  const seedTagStmt = sqlite.prepare(
    `INSERT OR IGNORE INTO daily_tag_definitions
       (slug, label, category, color, is_builtin, archived, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?)`
  );

  sqlite.transaction(() => {
    for (const tag of DEFAULT_DAILY_TAGS) {
      seedTagStmt.run(tag.slug, tag.label, tag.category, tag.color, tag.sortOrder, ts, ts);
    }

    const flagRow = sqlite
      .prepare(
        "SELECT value FROM app_settings WHERE key = 'migration.daily_checkins_preworkout_v1' LIMIT 1"
      )
      .get() as { value: string } | undefined;

    if (flagRow?.value !== '1') {
      const legacyDates = sqlite
        .prepare(
          `SELECT DISTINCT date_iso
           FROM fitness_workouts
           WHERE pre_workout = 1
           ORDER BY date_iso ASC`
        )
        .all() as Array<{ date_iso: string }>;

      const getCheckinStmt = sqlite.prepare(
        'SELECT tags_json FROM daily_checkins WHERE date_iso = ? LIMIT 1'
      );
      const insertCheckinStmt = sqlite.prepare(
        `INSERT INTO daily_checkins
           (date_iso, energy_score, stress_score, tags_json, discomforts_json, notes, created_at, updated_at)
         VALUES (?, NULL, NULL, ?, '{}', NULL, ?, ?)`
      );
      const updateTagsStmt = sqlite.prepare(
        'UPDATE daily_checkins SET tags_json = ?, updated_at = ? WHERE date_iso = ?'
      );

      for (const row of legacyDates) {
        const existing = getCheckinStmt.get(row.date_iso) as { tags_json: string } | undefined;
        if (!existing) {
          insertCheckinStmt.run(row.date_iso, JSON.stringify(['pre_workout']), ts, ts);
        } else {
          let parsed: string[] = [];
          try {
            const raw = JSON.parse(existing.tags_json);
            if (Array.isArray(raw)) {
              parsed = raw.filter((t): t is string => typeof t === 'string');
            }
          } catch {
            parsed = [];
          }
          if (!parsed.includes('pre_workout')) {
            parsed.push('pre_workout');
            updateTagsStmt.run(JSON.stringify(parsed), ts, row.date_iso);
          }
        }
      }

      sqlite
        .prepare(
          `INSERT INTO app_settings (key, value, updated_at)
           VALUES ('migration.daily_checkins_preworkout_v1', '1', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        )
        .run(ts);
    }
  })();
}

function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Añade de forma idempotente `primary_subgroups_json` y `secondary_subgroups_json`
 * a `fitness_exercises`, auto-categoriza los ejercicios existentes y reclasifica
 * de forma segura gemelos (`calves`) y antebrazo (`forearms`) cuando el nombre es inequívoco.
 */
export function ensureMuscleSubgroupsV3(sqlite: Database.Database): void {
  const existingCols = new Set(
    (sqlite.prepare('PRAGMA table_info(fitness_exercises)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!existingCols.has('primary_subgroups_json')) {
    sqlite.exec("ALTER TABLE fitness_exercises ADD COLUMN primary_subgroups_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!existingCols.has('secondary_subgroups_json')) {
    sqlite.exec("ALTER TABLE fitness_exercises ADD COLUMN secondary_subgroups_json TEXT NOT NULL DEFAULT '[]'");
  }

  const flagRow = sqlite
    .prepare("SELECT value FROM app_settings WHERE key = 'migration.muscle_subgroups_v3' LIMIT 1")
    .get() as { value: string } | undefined;

  if (flagRow?.value === '1') return;

  const ts = Math.floor(Date.now() / 1000);
  const exercises = sqlite
    .prepare(
      `SELECT id, name, muscle_group, secondary_muscles_json,
              primary_subgroups_json, secondary_subgroups_json, equipment
       FROM fitness_exercises`
    )
    .all() as Array<{
    id: number;
    name: string;
    muscle_group: string;
    secondary_muscles_json: string | null;
    primary_subgroups_json: string | null;
    secondary_subgroups_json: string | null;
    equipment: string | null;
  }>;

  const updateStmt = sqlite.prepare(
    `UPDATE fitness_exercises
     SET muscle_group = ?, secondary_muscles_json = ?,
         primary_subgroups_json = ?, secondary_subgroups_json = ?, updated_at = ?
     WHERE id = ?`
  );

  sqlite.transaction(() => {
    for (const ex of exercises) {
      const existingSecMuscles = parseJsonStringArray(ex.secondary_muscles_json).filter(isValidMuscleGroup);
      const existingPrimarySubgroups = parseJsonStringArray(ex.primary_subgroups_json).filter(
        isValidMuscleSubgroup
      );
      const existingSecondarySubgroups = parseJsonStringArray(ex.secondary_subgroups_json).filter(
        isValidMuscleSubgroup
      );

      const inferred = inferExerciseClassification({
        name: ex.name,
        muscleGroup: isValidMuscleGroup(ex.muscle_group) ? (ex.muscle_group as MuscleGroup) : 'other',
        secondaryMuscles: existingSecMuscles,
        equipment: ex.equipment as Parameters<typeof inferExerciseClassification>[0]['equipment'],
      });

      const nextGroup = inferred.suggestedMuscleGroup;
      const nextPrimarySubgroups: MuscleSubgroup[] =
        existingPrimarySubgroups.length > 0 ? existingPrimarySubgroups : inferred.primarySubgroups;
      const primarySet = new Set<MuscleSubgroup>(nextPrimarySubgroups);
      const nextSecondarySubgroups: MuscleSubgroup[] =
        existingSecondarySubgroups.length > 0
          ? existingSecondarySubgroups.filter((sg) => !primarySet.has(sg))
          : inferred.secondarySubgroups.filter((sg) => !primarySet.has(sg));

      const nextSecMuscles =
        existingSecMuscles.length > 0
          ? existingSecMuscles.filter((m) => m !== nextGroup)
          : inferred.derivedSecondaryMuscles.filter((m) => m !== nextGroup);

      const nextSecMusclesJson = JSON.stringify(nextSecMuscles);
      const nextPrimarySubJson = JSON.stringify(nextPrimarySubgroups);
      const nextSecondarySubJson = JSON.stringify(nextSecondarySubgroups);

      if (
        nextGroup !== ex.muscle_group ||
        nextSecMusclesJson !== (ex.secondary_muscles_json ?? '[]') ||
        nextPrimarySubJson !== (ex.primary_subgroups_json ?? '[]') ||
        nextSecondarySubJson !== (ex.secondary_subgroups_json ?? '[]')
      ) {
        updateStmt.run(
          nextGroup,
          nextSecMusclesJson,
          nextPrimarySubJson,
          nextSecondarySubJson,
          ts,
          ex.id
        );
      }
    }

    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('migration.muscle_subgroups_v3', '1', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(ts);
  })();
}

/**
 * Re-clasifica de forma idempotente ejercicios existentes afectados por las
 * reglas afinadas de `triceps_long` ("sobre la cabeza"), `quads_rectus`
 * ("extensión de pierna") y `hamstrings_curl` ("flexión de pierna") cuando
 * conservaban únicamente el subgrupo fallback anterior.
 */
export function ensureMuscleSubgroupsV3Fix1(sqlite: Database.Database): void {
  const flagRow = sqlite
    .prepare("SELECT value FROM app_settings WHERE key = 'migration.muscle_subgroups_v3_fix1' LIMIT 1")
    .get() as { value: string } | undefined;

  if (flagRow?.value === '1') return;

  const ts = Math.floor(Date.now() / 1000);
  const exercises = sqlite
    .prepare(
      `SELECT id, name, muscle_group, secondary_muscles_json,
              primary_subgroups_json, secondary_subgroups_json, equipment
       FROM fitness_exercises`
    )
    .all() as Array<{
    id: number;
    name: string;
    muscle_group: string;
    secondary_muscles_json: string | null;
    primary_subgroups_json: string | null;
    secondary_subgroups_json: string | null;
    equipment: string | null;
  }>;

  const updateStmt = sqlite.prepare(
    `UPDATE fitness_exercises
     SET primary_subgroups_json = ?, secondary_subgroups_json = ?, updated_at = ?
     WHERE id = ?`
  );

  const REMAP_TARGETS = new Map<string, MuscleSubgroup>([
    ['triceps_lateral_medial', 'triceps_long'],
    ['quads_vasti', 'quads_rectus'],
    ['hamstrings_hinge', 'hamstrings_curl'],
  ]);

  sqlite.transaction(() => {
    for (const ex of exercises) {
      const existingPrimary = parseJsonStringArray(ex.primary_subgroups_json).filter(
        isValidMuscleSubgroup
      );
      if (existingPrimary.length !== 1) continue;
      const expectedTarget = REMAP_TARGETS.get(existingPrimary[0]!);
      if (!expectedTarget) continue;

      const existingSecMuscles = parseJsonStringArray(ex.secondary_muscles_json).filter(isValidMuscleGroup);
      const inferred = inferExerciseClassification({
        name: ex.name,
        muscleGroup: isValidMuscleGroup(ex.muscle_group) ? (ex.muscle_group as MuscleGroup) : 'other',
        secondaryMuscles: existingSecMuscles,
        equipment: ex.equipment as Parameters<typeof inferExerciseClassification>[0]['equipment'],
      });

      if (inferred.primarySubgroups.includes(expectedTarget)) {
        const primarySet = new Set<MuscleSubgroup>(inferred.primarySubgroups);
        const nextSecondary = inferred.secondarySubgroups.filter((sg) => !primarySet.has(sg));
        updateStmt.run(
          JSON.stringify(inferred.primarySubgroups),
          JSON.stringify(nextSecondary),
          ts,
          ex.id
        );
      }
    }

    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('migration.muscle_subgroups_v3_fix1', '1', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(ts);
  })();
}

/**
 * Corrige de forma idempotente clasificaciones y músculos secundarios heredados erróneos:
 * - "isquiotibial*" reclasificado por error a `calves`/`calves_tibialis` por subcadena `tibial`.
 * - Elevaciones laterales (no `lu raise`) con `back_traps`/`back` secundario.
 * - Ejercicios de antebrazo (salvo curl invertido) con `biceps_brachialis`/`biceps` secundario.
 * - Aislamientos `quads_rectus` y `hamstrings_curl` sincronizados desde sus subgrupos reales.
 */
export function ensureMuscleSubgroupsV3Fix2(sqlite: Database.Database): void {
  const flagRow = sqlite
    .prepare("SELECT value FROM app_settings WHERE key = 'migration.muscle_subgroups_v3_fix2' LIMIT 1")
    .get() as { value: string } | undefined;

  if (flagRow?.value === '1') return;

  const ts = Math.floor(Date.now() / 1000);
  const exercises = sqlite
    .prepare(
      `SELECT id, name, norm_name, muscle_group, secondary_muscles_json,
              primary_subgroups_json, secondary_subgroups_json, equipment
       FROM fitness_exercises`
    )
    .all() as Array<{
    id: number;
    name: string;
    norm_name: string | null;
    muscle_group: string;
    secondary_muscles_json: string | null;
    primary_subgroups_json: string | null;
    secondary_subgroups_json: string | null;
    equipment: string | null;
  }>;

  const updateStmt = sqlite.prepare(
    `UPDATE fitness_exercises
     SET muscle_group = ?, secondary_muscles_json = ?,
         primary_subgroups_json = ?, secondary_subgroups_json = ?, updated_at = ?
     WHERE id = ?`
  );

  sqlite.transaction(() => {
    for (const ex of exercises) {
      const norm = ex.norm_name ? normalizeTextForClassification(ex.norm_name) : normalizeTextForClassification(ex.name);
      const currentGroup: MuscleGroup = isValidMuscleGroup(ex.muscle_group)
        ? (ex.muscle_group as MuscleGroup)
        : 'other';

      if (norm.includes('isquiotibial') && currentGroup === 'calves') {
        const inferred = inferExerciseClassification({
          name: ex.name,
          muscleGroup: 'hamstrings',
          equipment: ex.equipment as Parameters<typeof inferExerciseClassification>[0]['equipment'],
        });
        updateStmt.run(
          inferred.suggestedMuscleGroup,
          JSON.stringify(inferred.derivedSecondaryMuscles),
          JSON.stringify(inferred.primarySubgroups),
          JSON.stringify(inferred.secondarySubgroups),
          ts,
          ex.id
        );
        continue;
      }

      const existingPrimary = parseJsonStringArray(ex.primary_subgroups_json).filter(isValidMuscleSubgroup);
      let nextSecondarySubgroups = parseJsonStringArray(ex.secondary_subgroups_json).filter(
        isValidMuscleSubgroup
      );
      const existingSecMuscles = parseJsonStringArray(ex.secondary_muscles_json).filter(isValidMuscleGroup);
      let nextSecMuscles = existingSecMuscles;
      let changed = false;

      if (
        currentGroup === 'shoulders' &&
        /(lateral|laterales|side raise)/.test(norm) &&
        !/lu raise/.test(norm) &&
        (nextSecondarySubgroups.includes('back_traps') || existingSecMuscles.includes('back'))
      ) {
        nextSecondarySubgroups = nextSecondarySubgroups.filter((sg) => sg !== 'back_traps');
        nextSecMuscles = deriveSecondaryMuscleGroupsFromSubgroups(
          currentGroup,
          existingPrimary,
          nextSecondarySubgroups
        );
        changed = true;
      } else if (
        currentGroup === 'forearms' &&
        !/(curl invertido|curl inverso|reverse curl)/.test(norm) &&
        (nextSecondarySubgroups.includes('biceps_brachialis') || existingSecMuscles.includes('biceps'))
      ) {
        nextSecondarySubgroups = nextSecondarySubgroups.filter((sg) => sg !== 'biceps_brachialis');
        nextSecMuscles = deriveSecondaryMuscleGroupsFromSubgroups(
          currentGroup,
          existingPrimary,
          nextSecondarySubgroups
        );
        changed = true;
      } else if (
        existingPrimary.length === 1 &&
        (existingPrimary[0] === 'quads_rectus' || existingPrimary[0] === 'hamstrings_curl')
      ) {
        const synced = deriveSecondaryMuscleGroupsFromSubgroups(
          currentGroup,
          existingPrimary,
          nextSecondarySubgroups
        );
        if (JSON.stringify(synced) !== (ex.secondary_muscles_json ?? '[]')) {
          nextSecMuscles = synced;
          changed = true;
        }
      }

      if (changed) {
        updateStmt.run(
          currentGroup,
          JSON.stringify(nextSecMuscles),
          JSON.stringify(existingPrimary),
          JSON.stringify(nextSecondarySubgroups),
          ts,
          ex.id
        );
      }
    }

    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('migration.muscle_subgroups_v3_fix2', '1', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(ts);
  })();
}

/**
 * Añade de forma idempotente `completed_at` a series y rutas de escalada,
 * y crea la tabla caché `music_window_cache` para respuestas de Traza Music.
 */
export function ensureTrazaMusicFoundation(sqlite: Database.Database): void {
  const setCols = new Set(
    (sqlite.prepare('PRAGMA table_info(fitness_workout_sets)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!setCols.has('completed_at')) {
    sqlite.exec('ALTER TABLE fitness_workout_sets ADD COLUMN completed_at INTEGER');
  }

  const routeCols = new Set(
    (
      sqlite.prepare('PRAGMA table_info(fitness_climbing_routes)').all() as Array<{ name: string }>
    ).map((c) => c.name)
  );
  if (!routeCols.has('completed_at')) {
    sqlite.exec('ALTER TABLE fitness_climbing_routes ADD COLUMN completed_at INTEGER');
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS music_window_cache (
      cache_key TEXT PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL,
      from_ts INTEGER NOT NULL,
      to_ts INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      fetched_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_music_window_cache_kind_fetched
      ON music_window_cache(kind, fetched_at);
  `);
}

/**
 * Crea de forma idempotente la tabla `annual_wrapped_snapshots` para cápsulas anuales.
 */
export function ensureAnnualWrappedFoundation(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS annual_wrapped_snapshots (
      year INTEGER PRIMARY KEY NOT NULL,
      status TEXT NOT NULL DEFAULT 'ready',
      is_preview INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      narrative_json TEXT,
      locales_cache_json TEXT,
      generated_at INTEGER NOT NULL,
      notified_at INTEGER,
      updated_at INTEGER NOT NULL
    );
  `);
  const cols = new Set(
    (
      sqlite.prepare('PRAGMA table_info(annual_wrapped_snapshots)').all() as Array<{ name: string }>
    ).map((c) => c.name)
  );
  if (!cols.has('locales_cache_json')) {
    sqlite.exec('ALTER TABLE annual_wrapped_snapshots ADD COLUMN locales_cache_json TEXT');
  }
}

/**
 * Añade de forma idempotente la columna `edition` a `coach_runs` para distinguir
 * informes matinales definitivos (`'final'`) de informes nocturnos provisionales (`'evening'`).
 */
export function ensureCoachRunEditionColumn(sqlite: Database.Database): void {
  const cols = new Set(
    (sqlite.prepare('PRAGMA table_info(coach_runs)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!cols.has('edition')) {
    sqlite.exec("ALTER TABLE coach_runs ADD COLUMN edition TEXT NOT NULL DEFAULT 'final'");
  }
}

/**
 * Crea de forma idempotente las tablas de integración con Hevy
 * (`hevy_exercise_templates`, `hevy_exercise_mappings`, `hevy_workout_syncs`, `hevy_routine_syncs`).
 */
export function ensureHevyFoundation(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS hevy_exercise_templates (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      type TEXT NOT NULL,
      primary_muscle_group TEXT NOT NULL,
      secondary_muscles_json TEXT NOT NULL DEFAULT '[]',
      equipment TEXT NOT NULL DEFAULT 'other',
      is_custom INTEGER NOT NULL DEFAULT 0,
      thumbnail_url TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hevy_exercise_mappings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exercise_id INTEGER NOT NULL REFERENCES fitness_exercises(id) ON DELETE CASCADE,
      equipment_key TEXT NOT NULL DEFAULT '',
      hevy_template_id TEXT NOT NULL,
      mapping_source TEXT NOT NULL DEFAULT 'manual',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_hevy_exercise_mappings_ex_eq
      ON hevy_exercise_mappings(exercise_id, equipment_key);

    CREATE TABLE IF NOT EXISTS hevy_workout_syncs (
      workout_id INTEGER PRIMARY KEY NOT NULL REFERENCES fitness_workouts(id) ON DELETE CASCADE,
      hevy_workout_id TEXT,
      status TEXT NOT NULL,
      unmapped_json TEXT NOT NULL DEFAULT '[]',
      last_error TEXT,
      payload_hash TEXT,
      obsession_track_key TEXT,
      obsession_label TEXT,
      synced_at INTEGER,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hevy_workout_syncs_status
      ON hevy_workout_syncs(status);

    CREATE TABLE IF NOT EXISTS hevy_routine_syncs (
      routine_id INTEGER PRIMARY KEY NOT NULL REFERENCES fitness_routines(id) ON DELETE CASCADE,
      hevy_routine_id TEXT NOT NULL,
      hevy_folder_id INTEGER,
      synced_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  const syncCols = new Set(
    (sqlite.prepare('PRAGMA table_info(hevy_workout_syncs)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!syncCols.has('obsession_track_key')) {
    sqlite.exec('ALTER TABLE hevy_workout_syncs ADD COLUMN obsession_track_key TEXT');
  }
  if (!syncCols.has('obsession_label')) {
    sqlite.exec('ALTER TABLE hevy_workout_syncs ADD COLUMN obsession_label TEXT');
  }
}

/**
 * Recalcula de forma idempotente `grade_score` e `is_pr` para rutas de escalada
 * con grado manual V-scale tras la actualización del baremo Natural Climb / V-scale (#191).
 */
export function ensureClimbingVScaleRescored(sqlite: Database.Database): void {
  const flagRow = sqlite
    .prepare("SELECT value FROM app_settings WHERE key = 'migration.climbing_vscale_v2' LIMIT 1")
    .get() as { value: string } | undefined;
  if (flagRow?.value === '1') return;

  const ts = Math.floor(Date.now() / 1000);
  sqlite.transaction(() => {
    const routes = sqlite
      .prepare(
        `SELECT id, colors_json, manual_grade, grade_score
         FROM fitness_climbing_routes
         WHERE manual_grade IS NOT NULL`
      )
      .all() as Array<{
      id: number;
      colors_json: string | null;
      manual_grade: string;
      grade_score: number;
    }>;

    const updateScore = sqlite.prepare(
      'UPDATE fitness_climbing_routes SET grade_score = ? WHERE id = ?'
    );
    let anyChanged = false;
    for (const r of routes) {
      const normGrade = normalizeManualClimbingGrade(r.manual_grade);
      if (!normGrade || !normGrade.startsWith('V')) continue;
      let colors = [] as ReturnType<typeof normalizeClimbingColors>;
      if (r.colors_json) {
        try {
          const parsed = JSON.parse(r.colors_json);
          if (Array.isArray(parsed)) colors = normalizeClimbingColors(parsed);
        } catch {
          colors = [];
        }
      }
      const nextScore = computeClimbingRouteScore(colors, normGrade);
      if (nextScore > 0 && Math.abs(nextScore - r.grade_score) > 1e-6) {
        updateScore.run(nextScore, r.id);
        anyChanged = true;
      }
    }

    if (anyChanged) {
      recomputeClimbingPrs(sqlite);
    }

    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES ('migration.climbing_vscale_v2', '1', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(ts);
  })();
}

/**
 * Añade de forma idempotente las columnas de GPS, dispositivo, zonas de FC, FC máx. y cadencia
 * a `fitness_workouts` y crea la tabla caché `fitness_workout_telemetry`.
 */
export function ensureWorkoutGpsAndTelemetryFoundation(sqlite: Database.Database): void {
  const existingCols = new Set(
    (sqlite.prepare('PRAGMA table_info(fitness_workouts)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );

  const columnsToAdd: Array<[string, string]> = [
    ['has_gps', 'INTEGER'],
    ['gps_imported', 'INTEGER NOT NULL DEFAULT 0'],
    ['route_place_label', 'TEXT'],
    ['device_name', 'TEXT'],
    ['max_hr_bpm', 'INTEGER'],
    ['cadence_avg_spm', 'INTEGER'],
    ['hr_zone_light_sec', 'INTEGER'],
    ['hr_zone_moderate_sec', 'INTEGER'],
    ['hr_zone_vigorous_sec', 'INTEGER'],
    ['hr_zone_peak_sec', 'INTEGER'],
  ];

  for (const [colName, colDef] of columnsToAdd) {
    if (!existingCols.has(colName)) {
      sqlite.exec(`ALTER TABLE fitness_workouts ADD COLUMN ${colName} ${colDef}`);
    }
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS fitness_workout_telemetry (
      workout_id INTEGER PRIMARY KEY NOT NULL REFERENCES fitness_workouts(id) ON DELETE CASCADE,
      external_id TEXT,
      has_gps_track INTEGER NOT NULL DEFAULT 0,
      gps_scope_missing INTEGER NOT NULL DEFAULT 0,
      place_label TEXT,
      bbox_json TEXT,
      summary_json TEXT NOT NULL DEFAULT '{}',
      splits_json TEXT NOT NULL DEFAULT '[]',
      series_json TEXT NOT NULL DEFAULT '[]',
      fetched_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}

/**
 * Añade de forma idempotente `perceived_difficulty` a `fitness_workouts` y
 * `block_note` a `fitness_workout_sets`.
 */
export function ensureWorkoutNotesAndFeedbackColumns(sqlite: Database.Database): void {
  const workoutCols = new Set(
    (sqlite.prepare('PRAGMA table_info(fitness_workouts)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!workoutCols.has('perceived_difficulty')) {
    sqlite.exec('ALTER TABLE fitness_workouts ADD COLUMN perceived_difficulty TEXT');
  }
  if (!workoutCols.has('is_deload')) {
    sqlite.exec('ALTER TABLE fitness_workouts ADD COLUMN is_deload INTEGER NOT NULL DEFAULT 0');
  }

  const setCols = new Set(
    (sqlite.prepare('PRAGMA table_info(fitness_workout_sets)').all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!setCols.has('block_note')) {
    sqlite.exec('ALTER TABLE fitness_workout_sets ADD COLUMN block_note TEXT');
  }
}

/**
 * Crea de forma idempotente la tabla singleton `live_workout_state` para sincronizar
 * el borrador activo de entrenamiento entre la PWA web y la app de Wear OS.
 */
export function ensureLiveWorkoutStateFoundation(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS live_workout_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      client_request_id TEXT,
      revision INTEGER NOT NULL DEFAULT 0,
      draft_json TEXT,
      updated_at INTEGER NOT NULL,
      updated_by TEXT NOT NULL DEFAULT 'web'
    );
  `);
}
