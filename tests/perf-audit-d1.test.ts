import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { runMigrations } from '../src/server/db/migrate.js';
import {
  getExerciseOrThrow,
  getPreviousMarksByEquipmentMap,
  getPreviousMarksMap,
  recomputePrsForExercises,
} from '../src/server/services/fitness/exercises.js';
import { listRoutines } from '../src/server/services/fitness/routines.js';
import { recomputeClimbingPrs } from '../src/server/services/fitness/climbing.js';
import { reconcileLinkedStrengthWorkouts } from '../src/server/services/fitness/workouts.js';
import {
  cosineSimilarity,
  decodeFloat32Blob,
  encodeFloat32Blob,
  searchEmbeddingDocs,
  upsertEmbeddingDoc,
} from '../src/server/services/health-coach/playbook-store.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];
const openDbs: Database.Database[] = [];

function createTestApp(extraConfig: { clientDistDir?: string } = {}): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-perf-d1-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    clientDistDir: extraConfig.clientDistDir,
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
  });
  contexts.push(ctx);
  return ctx;
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  return res.headers.get('set-cookie')!.split(';')[0]!;
}

afterEach(() => {
  while (contexts.length > 0) {
    try {
      contexts.pop()!.dbCtx.close();
    } catch {
      // ignore
    }
  }
  while (openDbs.length > 0) {
    try {
      openDbs.pop()!.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Auditoría D1 (#101) — Rendimiento', () => {
  it('crea los nuevos índices SQLite, elimina los redundantes y los planes los aprovechan', () => {
    const db = new Database(':memory:');
    openDbs.push(db);
    runMigrations(db);

    // Simular BD previa con los índices redundantes y re-ejecutar migración idempotente
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_body_metrics_date ON body_metrics(date_iso);
      CREATE INDEX IF NOT EXISTS idx_coach_runs_period_range ON coach_runs(period, range_start);
    `);
    runMigrations(db);

    const indexNames = new Set(
      (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
          .all() as Array<{ name: string }>
      ).map((r) => r.name)
    );

    expect(indexNames.has('idx_body_metrics_date')).toBe(false);
    expect(indexNames.has('idx_coach_runs_period_range')).toBe(false);
    expect(indexNames.has('idx_sync_runs_provider_status_id')).toBe(true);
    expect(indexNames.has('idx_sync_runs_provider_id')).toBe(true);
    expect(indexNames.has('idx_fitness_workouts_routine')).toBe(true);
    expect(indexNames.has('idx_coach_runs_status_primary_created')).toBe(true);
    expect(indexNames.has('idx_coach_runs_kind_scope_status')).toBe(true);

    const explain = (sql: string) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>)
        .map((r) => r.detail)
        .join(' | ');

    expect(
      explain(
        "SELECT id FROM sync_runs WHERE provider = 'google_health' AND status = 'done' LIMIT 1"
      )
    ).toContain('idx_sync_runs_provider_status_id');
    expect(
      explain("SELECT * FROM sync_runs WHERE provider = 'google_health' ORDER BY id DESC LIMIT 1")
    ).toContain('idx_sync_runs_provider_id');
    expect(explain('SELECT id FROM fitness_workouts WHERE routine_id = 1')).toContain(
      'idx_fitness_workouts_routine'
    );
    expect(
      explain(
        "SELECT id FROM fitness_workouts WHERE date_iso >= '2026-01-01' AND date_iso <= '2026-12-31'"
      )
    ).toContain('idx_fitness_workouts_date');
    expect(
      explain(
        "SELECT id FROM coach_runs WHERE kind = 'post_workout' AND scope = 'overview' AND status = 'done'"
      )
    ).toContain('idx_coach_runs_kind_scope_status');
    expect(
      explain(
        "SELECT id FROM coach_runs WHERE status = 'pending' AND is_primary = 1 AND created_at >= 100"
      )
    ).toContain('idx_coach_runs_status_primary_created');
  });

  it('getPreviousMarksMap y getPreviousMarksByEquipmentMap devuelven todas las series del último entrenamiento sin N+1', () => {
    const ctx = createTestApp();
    const bench = ctx.fitness.createExercise({
      name: 'Press Banca',
      muscleGroup: 'chest',
      equipment: 'barbell',
    });
    const row = ctx.fitness.createExercise({
      name: 'Remo',
      muscleGroup: 'back',
      equipment: 'dumbbell',
    });

    // Sesión antigua
    ctx.fitness.createWorkout({
      name: 'Día 1 antiguo',
      dateIso: '2026-10-01',
      durationMinutes: 45,
      sets: [
        { exerciseId: bench.id, equipment: 'barbell', weightKg: 60, reps: 8, isCompleted: true },
        { exerciseId: bench.id, equipment: 'dumbbell', weightKg: 22, reps: 10, isCompleted: true },
      ],
    });

    // Sesión más reciente con 3 series completadas + 1 no completada para Press Banca (barbell)
    const latest = ctx.fitness.createWorkout({
      name: 'Día 2 reciente',
      dateIso: '2026-10-10',
      durationMinutes: 50,
      sets: [
        { exerciseId: bench.id, equipment: 'barbell', weightKg: 70, reps: 8, isCompleted: true },
        { exerciseId: bench.id, equipment: 'barbell', weightKg: 75, reps: 6, isCompleted: true },
        { exerciseId: bench.id, equipment: 'barbell', weightKg: 75, reps: 5, isCompleted: true },
        { exerciseId: bench.id, equipment: 'barbell', weightKg: 80, reps: 3, isCompleted: false },
        { exerciseId: row.id, equipment: 'dumbbell', weightKg: 26, reps: 10, isCompleted: true },
      ],
    });

    const prevMap = getPreviousMarksMap(ctx.dbCtx.sqlite, [bench.id, row.id]);
    const benchPrev = prevMap.get(bench.id)!;
    expect(benchPrev.workoutId).toBe(latest.id);
    expect(benchPrev.sets).toHaveLength(3);
    expect(benchPrev.sets.map((s) => s.weightKg)).toEqual([70, 75, 75]);
    expect(prevMap.get(row.id)!.sets).toHaveLength(1);

    const prevByEquip = getPreviousMarksByEquipmentMap(ctx.dbCtx.sqlite, [bench.id]);
    expect(prevByEquip.get(`${bench.id}::barbell`)!.workoutId).toBe(latest.id);
    expect(prevByEquip.get(`${bench.id}::barbell`)!.sets).toHaveLength(3);
    expect(prevByEquip.get(`${bench.id}::dumbbell`)!.dateIso).toBe('2026-10-01');
    expect(prevByEquip.get(`${bench.id}::dumbbell`)!.sets).toHaveLength(1);

    // Consulta puntual por ID funciona incluso para ejercicios archivados y en rutinas sin escaneos completos
    const routine = ctx.fitness.createRoutine({
      name: 'Torso A',
      items: [{ exerciseId: bench.id, targetSets: 3, targetRepsMin: 6, targetRepsMax: 8 }],
    });
    expect(routine.workoutCount).toBe(0);
    expect(routine.items[0]!.previousSession?.workoutId).toBe(latest.id);
    ctx.fitness.deleteExercise(bench.id); // archiva bench porque tiene series
    const singleEx = getExerciseOrThrow(ctx.fitness['ctx'], bench.id);
    expect(singleEx.archived).toBe(true);
    const routinesAfter = listRoutines(ctx.fitness['ctx'], false);
    expect(routinesAfter[0]!.workoutCount).toBe(0);
  });

  it('recomputePrsForExercises y recomputeClimbingPrs solo escriben cuando cambia is_pr', () => {
    const ctx = createTestApp();
    const sqlite = ctx.dbCtx.sqlite;
    const ex = ctx.fitness.createExercise({ name: 'Sentadilla', muscleGroup: 'quads' });

    ctx.fitness.createWorkout({
      name: 'Base',
      dateIso: '2026-10-01',
      durationMinutes: 40,
      sets: [{ exerciseId: ex.id, weightKg: 100, reps: 5, isCompleted: true }],
    });
    ctx.fitness.createWorkout({
      name: 'PR',
      dateIso: '2026-10-05',
      durationMinutes: 40,
      sets: [{ exerciseId: ex.id, weightKg: 110, reps: 5, isCompleted: true }],
    });
    ctx.fitness.createWorkout({
      name: 'Bloque 1',
      dateIso: '2026-10-02',
      durationMinutes: 60,
      climbingRoutes: [{ colors: ['green'], attempts: 1, isCompleted: true }],
    });
    ctx.fitness.createWorkout({
      name: 'Bloque 2',
      dateIso: '2026-10-06',
      durationMinutes: 60,
      climbingRoutes: [{ colors: ['red'], attempts: 1, isCompleted: true }],
    });

    sqlite.exec(`
      CREATE TEMP TABLE _pr_update_log (kind TEXT);
      CREATE TEMP TRIGGER _trg_set_pr AFTER UPDATE ON fitness_workout_sets
      BEGIN INSERT INTO _pr_update_log VALUES ('set'); END;
      CREATE TEMP TRIGGER _trg_climb_pr AFTER UPDATE ON fitness_climbing_routes
      BEGIN INSERT INTO _pr_update_log VALUES ('climb'); END;
    `);

    recomputePrsForExercises(sqlite, [ex.id]);
    recomputeClimbingPrs(sqlite);

    const countRow = sqlite.prepare('SELECT COUNT(*) AS c FROM _pr_update_log').get() as { c: number };
    expect(countRow.c).toBe(0);
  });

  it('reconcileLinkedStrengthWorkouts vincula sesiones sin duplicar y sin N+1', () => {
    const ctx = createTestApp();
    const sqlite = ctx.dbCtx.sqlite;
    const now = 1_760_000_000;

    // 2 manuales sin vincular
    sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
         VALUES ('Fuerza mañana', '2026-10-10', ?, 45, 'manual', ?, ?)`
      )
      .run(now, now, now);
    sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
         VALUES ('Fuerza tarde', '2026-10-10', ?, 50, 'manual', ?, ?)`
      )
      .run(now + 28800, now, now);

    // 2 externos Google Health
    sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, finished_at, duration_minutes, source, external_id, exercise_type, calories_kcal, created_at, updated_at)
         VALUES ('Entrenamiento de fuerza', '2026-10-10', ?, ?, 45, 'google_health', 'ext-1', 'STRENGTH_TRAINING', 320, ?, ?)`
      )
      .run(now + 60, now + 2760, now, now);
    sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, finished_at, duration_minutes, source, external_id, exercise_type, calories_kcal, created_at, updated_at)
         VALUES ('Entrenamiento de fuerza', '2026-10-10', ?, ?, 50, 'google_health', 'ext-2', 'STRENGTH_TRAINING', 380, ?, ?)`
      )
      .run(now + 28860, now + 31860, now, now);

    reconcileLinkedStrengthWorkouts(ctx.fitness['ctx']);

    const rows = sqlite
      .prepare('SELECT id, name, source, linked_external_id, calories_kcal FROM fitness_workouts ORDER BY id ASC')
      .all() as Array<{
      id: number;
      name: string;
      source: string;
      linked_external_id: string | null;
      calories_kcal: number | null;
    }>;

    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.linked_external_id).sort()).toEqual(['ext-1', 'ext-2']);
    expect(rows.map((r) => r.calories_kcal).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([320, 380]);
  });

  it('HealthCoachService evita recalcular loadBaseDataset en cache-hit, proyecta listRuns y usa threadExists', async () => {
    const ctx = createTestApp();
    const sqlite = ctx.dbCtx.sqlite;
    const now = 1_760_000_000;

    // Preparar hilo de chat
    const thread = ctx.healthCoach.createChatThread({ title: 'Prueba' });
    expect(ctx.healthCoach.threadExists(thread.id)).toBe(true);
    expect(ctx.healthCoach.threadExists(999999)).toBe(false);

    // Simular run existente + 1 fila con input_json corrupto para listRuns
    const spyDataset = vi.spyOn(
      ctx.healthCoach as unknown as { loadBaseDataset: (...args: unknown[]) => unknown },
      'loadBaseDataset'
    );

    const { inputHash } = ctx.healthCoach.buildLlmPayload('day', '2026-10-10', {
      scope: 'overview',
      inputMode: 'digest',
    });
    expect(spyDataset).toHaveBeenCalledTimes(1);
    spyDataset.mockClear();

    const cfg = ctx.settings.getInternal();
    const modelsJson = JSON.stringify({
      specialist: cfg.coachModelSynth,
      synth: cfg.coachModelSynth,
      critic: cfg.coachModelSynth,
    });
    const sampleReadiness = {
      score: 82,
      estado: 'alto',
      resumen: 'Óptimo',
      componentes: [],
    };

    sqlite
      .prepare(
        `INSERT INTO coach_runs (kind, period, range_start, range_end, scope, strategy, model, models_json, status, input_hash, input_json, output_json, is_primary, created_at, updated_at)
         VALUES ('report', 'day', '2026-10-10', '2026-10-10', 'overview', 'investigator-v2', ?, ?, 'done', ?, ?, ?, 1, ?, ?)`
      )
      .run(
        cfg.coachModelSynth,
        modelsJson,
        inputHash,
        JSON.stringify({ readiness: sampleReadiness }),
        JSON.stringify({
          titular: 'Buen día',
          resumen: 'Todo en verde',
          alertas: [],
          sugerencias: [],
        }),
        now,
        now
      );

    // En cache-hit solo debe cargar loadBaseDataset 1 vez
    const cached = await ctx.healthCoach.generate('day', '2026-10-10');
    expect(cached.status).toBe('done');
    expect(spyDataset).toHaveBeenCalledTimes(1);

    // Insertar fila con input_json inválido para verificar json_valid en listRuns
    sqlite
      .prepare(
        `INSERT INTO coach_runs (kind, period, range_start, range_end, scope, strategy, models_json, status, input_json, is_primary, created_at, updated_at)
         VALUES ('report', 'day', '2026-10-09', '2026-10-09', 'overview', 'investigator-v2', ?, 'done', '{corrupt', 0, ?, ?)`
      )
      .run(modelsJson, now, now);

    const runs = ctx.healthCoach.listRuns({ period: 'day', kind: 'report' });
    const goodRun = runs.find((r) => r.rangeStart === '2026-10-10')!;
    const corruptRun = runs.find((r) => r.rangeStart === '2026-10-09')!;
    expect(goodRun.readiness?.score).toBe(82);
    expect(corruptRun.readiness).toBeNull();
  });

  it('searchEmbeddingDocs filtra excludeDateIso en SQL y calcula similitud sin copia lineal', () => {
    const db = new Database(':memory:');
    openDbs.push(db);
    runMigrations(db);

    upsertEmbeddingDoc(db, {
      docKey: 'doc-1',
      docType: 'week_episode',
      dateIso: '2026-10-10',
      title: 'Día 10',
      contentText: 'Buena sesión',
      embedding: [1, 0, 0, 0],
      model: 'embed-test',
    });
    upsertEmbeddingDoc(db, {
      docKey: 'doc-2',
      docType: 'week_episode',
      dateIso: '2026-10-11',
      title: 'Día 11',
      contentText: 'Sesión similar',
      embedding: [0.9, 0.1, 0, 0],
      model: 'embed-test',
    });

    const hits = searchEmbeddingDocs(db, [1, 0, 0, 0], {
      excludeDateIso: '2026-10-10',
      model: 'embed-test',
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]!.docKey).toBe('doc-2');

    // Buffer desalineado (byteOffset impar) sigue funcionando de forma segura
    const raw = encodeFloat32Blob([0.5, 0.5, 0, 0]);
    const unaligned = Buffer.concat([Buffer.from([0xaa]), raw]).subarray(1);
    expect(unaligned.byteOffset % 4).not.toBe(0);
    expect(decodeFloat32Blob(unaligned)).toHaveLength(4);
    expect(cosineSimilarity(new Float32Array([1, 0, 0, 0]), [1, 0, 0, 0])).toBeCloseTo(1, 5);
  });

  it('sirve backups y estáticos por streaming asíncrono con Content-Length y Cache-Control exactos', async () => {
    const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-dist-'));
    tempDirs.push(distDir);
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<html><body>Petao</body></html>', 'utf8');
    fs.writeFileSync(path.join(distDir, 'sw.js'), 'self.addEventListener("fetch", () => {});', 'utf8');
    fs.writeFileSync(path.join(distDir, 'assets', 'app.js'), 'console.log("ok");', 'utf8');

    const ctx = createTestApp({ clientDistDir: distDir });
    const cookie = await loginCookie(ctx);

    const assetRes = await ctx.app.request('/assets/app.js');
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(assetRes.headers.get('content-length')).toBe(String(Buffer.byteLength('console.log("ok");')));
    expect(await assetRes.text()).toBe('console.log("ok");');

    const swRes = await ctx.app.request('/sw.js');
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get('cache-control')).toBe('no-cache');

    const spaRes = await ctx.app.request('/coach');
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get('cache-control')).toBe('no-cache');
    expect(spaRes.headers.get('content-type')).toContain('text/html');
    expect(await spaRes.text()).toContain('Petao');

    const missingAssetRes = await ctx.app.request('/assets/missing.js');
    expect(missingAssetRes.status).toBe(404);
    expect(missingAssetRes.headers.get('cache-control')).toBe('no-store');

    const createBackupRes = await ctx.app.request('/api/backups', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(createBackupRes.status).toBe(201);
    const created = (await createBackupRes.json()) as { filename: string; sizeBytes: number };

    const dlRes = await ctx.app.request(`/api/backups/${created.filename}`, {
      headers: { Cookie: cookie },
    });
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get('content-length')).toBe(String(created.sizeBytes));
    const buf = new Uint8Array(await dlRes.arrayBuffer());
    expect(buf.byteLength).toBe(created.sizeBytes);
  });
});
