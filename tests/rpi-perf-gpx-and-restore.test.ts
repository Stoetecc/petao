import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp } from '../src/server/app.js';
import { pruneOperationalTables } from '../src/server/services/backup.js';
import { exportFullJson } from '../src/server/services/export.js';
import { filterPrecacheAssetUrls } from '../src/server/utils/sw-build.js';
import { parseGpxPayload } from '../src/server/utils/workout-telemetry.js';

const SAMPLE_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Test" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <trk>
    <name>Casa de Campo</name>
    <type>running</type>
    <trkseg>
      <trkpt lat="40.4168" lon="-3.7400">
        <ele>630.0</ele>
        <time>2026-12-20T08:00:00Z</time>
        <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>135</gpxtpx:hr><gpxtpx:cad>168</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions>
      </trkpt>
      <trkpt lat="40.4210" lon="-3.7400">
        <ele>642.0</ele>
        <time>2026-12-20T08:03:00Z</time>
        <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>148</gpxtpx:hr><gpxtpx:cad>172</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions>
      </trkpt>
      <trkpt lat="40.4260" lon="-3.7400">
        <ele>650.0</ele>
        <time>2026-12-20T08:06:00Z</time>
        <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>154</gpxtpx:hr><gpxtpx:cad>174</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions>
      </trkpt>
      <trkpt lat="40.4310" lon="-3.7400">
        <ele>645.0</ele>
        <time>2026-12-20T08:09:00Z</time>
        <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>156</gpxtpx:hr><gpxtpx:cad>176</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions>
      </trkpt>
      <trkpt lat="40.4360" lon="-3.7400">
        <ele>640.0</ele>
        <time>2026-12-20T08:12:00Z</time>
        <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>160</gpxtpx:hr><gpxtpx:cad>178</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions>
      </trkpt>
    </trkseg>
  </trk>
</gpx>`;

const tempDirs: string[] = [];

function makeTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-pr6-'));
  tempDirs.push(tmpDir);
  const ctx = createPetaoApp({
    configOverrides: {
      dataDir: tmpDir,
      backupsDir: path.join(tmpDir, 'backups'),
      dbPath: path.join(tmpDir, 'petao.db'),
      initialPassword: 'test-password-123',
      isProduction: false,
      timeZone: 'Europe/Madrid',
    },
  });
  return { ctx, tmpDir };
}

async function loginCookie(ctx: ReturnType<typeof createPetaoApp>): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password-123' }),
  });
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('set-cookie') ?? '';
  return setCookie.split(';')[0] ?? '';
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('PR 6: RPi perf, GPX import, export v2, poda coach_runs y restore .db', () => {
  it('parseGpxPayload extrae nombre, tipo, coordenadas, altitud, FC, cadencia y distancia acumulada', () => {
    const parsed = parseGpxPayload(SAMPLE_GPX);
    expect(parsed.name).toBe('Casa de Campo');
    expect(parsed.activityType).toBe('running');
    expect(parsed.trackpoints).toHaveLength(5);
    expect(parsed.trackpoints[0]?.hrBpm).toBe(135);
    expect(parsed.trackpoints[0]?.cadenceSpm).toBe(168);
    expect(parsed.trackpoints[0]?.altMeters).toBe(630);
    expect(parsed.trackpoints[4]?.distMeters).toBeGreaterThan(2000);
  });

  it('filterPrecacheAssetUrls excluye chunks diferidos pesados manteniendo el resto', () => {
    const filtered = filterPrecacheAssetUrls([
      '/assets/index-abc123.js',
      '/assets/en-def456.js',
      '/assets/glossary.en-7890ab.js',
      '/assets/charts-cde123.js',
      '/assets/WrappedPage-111222.js',
      '/assets/CoachPage-333444.js',
      '/assets/RoutesPage-555666.js',
    ]);
    expect(filtered).toEqual(['/assets/index-abc123.js', '/assets/RoutesPage-555666.js']);
  });

  it('POST /api/fitness/workouts/import-track importa GPX y deduplica re-subidas idénticas', async () => {
    const { ctx } = makeTestApp();
    try {
      const cookie = await loginCookie(ctx);

      const res1 = await ctx.app.request('/api/fitness/workouts/import-track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ filename: 'casa-de-campo.gpx', content: SAMPLE_GPX }),
      });
      expect(res1.status).toBe(201);
      const body1 = (await res1.json()) as {
        duplicate: boolean;
        hasGpsTrack: boolean;
        workout: { id: number; name: string; source: string };
      };
      expect(body1.duplicate).toBe(false);
      expect(body1.hasGpsTrack).toBe(true);
      expect(body1.workout.name).toBe('Casa de Campo');
      expect(body1.workout.source).toBe('track_import');

      const res2 = await ctx.app.request('/api/fitness/workouts/import-track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ filename: 'casa-de-campo-dup.gpx', content: SAMPLE_GPX }),
      });
      expect(res2.status).toBe(200);
      const body2 = (await res2.json()) as { duplicate: boolean; workout: { id: number } };
      expect(body2.duplicate).toBe(true);
      expect(body2.workout.id).toBe(body1.workout.id);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('exportFullJson devuelve schemaVersion 2 con exercises, routines, tagDefinitions y playbook', () => {
    const { ctx } = makeTestApp();
    try {
      const ex = ctx.fitness.createExercise({ name: 'Press banca', muscleGroup: 'chest' });
      ctx.fitness.createRoutine({
        name: 'Empuje A',
        items: [{ exerciseId: ex.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10 }],
      });

      const exported = exportFullJson(ctx.dbCtx.sqlite, ctx.settings, 'Europe/Madrid');
      expect(exported.schemaVersion).toBe(2);
      expect(Array.isArray(exported.exercises)).toBe(true);
      expect(exported.exercises.length).toBeGreaterThanOrEqual(1);
      expect(Array.isArray(exported.routines)).toBe(true);
      expect(exported.routines.length).toBeGreaterThanOrEqual(1);
      expect(Array.isArray(exported.tagDefinitions)).toBe(true);
      expect(Array.isArray(exported.playbook)).toBe(true);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('pruneOperationalTables vacía blobs pesados de coach_runs primarios > 90d conservando output_json', () => {
    const { ctx } = makeTestApp();
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const oldTs = nowSec - 120 * 86400;
      const freshTs = nowSec - 10 * 86400;

      const ins = ctx.dbCtx.sqlite.prepare(
        `INSERT INTO coach_runs (
           period, range_start, range_end, scope, strategy, models_json, status,
           input_json, output_json, steps_json, trace_json, is_primary, created_at, updated_at
         ) VALUES (?, ?, ?, 'overview', 'investigator-v2', '{}', 'done', ?, ?, ?, ?, 1, ?, ?)`
      );
      ins.run('day', '2026-01-01', '2026-01-01', '{"big":1}', '{"titular":"Viejo"}', '[]', '[]', oldTs, oldTs);
      ins.run('day', '2026-12-20', '2026-12-20', '{"big":2}', '{"titular":"Reciente"}', '[]', '[]', freshTs, freshTs);

      const res = pruneOperationalTables(ctx.dbCtx.sqlite, nowSec);
      expect(res.coachBlobsPruned).toBe(1);

      const oldRow = ctx.dbCtx.sqlite
        .prepare("SELECT input_json, steps_json, trace_json, output_json FROM coach_runs WHERE range_start = '2026-01-01'")
        .get() as { input_json: string | null; steps_json: string | null; trace_json: string | null; output_json: string | null };
      expect(oldRow.input_json).toBeNull();
      expect(oldRow.steps_json).toBeNull();
      expect(oldRow.trace_json).toBeNull();
      expect(oldRow.output_json).toBe('{"titular":"Viejo"}');

      const freshRow = ctx.dbCtx.sqlite
        .prepare("SELECT input_json, output_json FROM coach_runs WHERE range_start = '2026-12-20'")
        .get() as { input_json: string | null; output_json: string | null };
      expect(freshRow.input_json).toBe('{"big":2}');
      expect(freshRow.output_json).toBe('{"titular":"Reciente"}');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('POST /api/backups/:filename/restore restaura en caliente con copia preventiva y rechaza .db inválido', async () => {
    const { ctx } = makeTestApp();
    try {
      const cookie = await loginCookie(ctx);
      ctx.fitness.createExercise({ name: 'Sentadilla Inicial', muscleGroup: 'quads' });
      const snap = await ctx.backups.createBackup(10);

      // Modificar estado después del backup
      ctx.fitness.createExercise({ name: 'Ejercicio Posterior', muscleGroup: 'chest' });
      expect(ctx.fitness.listExercises(true).map((e) => e.name)).toContain('Ejercicio Posterior');

      // Restaurar desde el backup guardado
      const restoreRes = await ctx.app.request(`/api/backups/${encodeURIComponent(snap.filename)}/restore`, {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      expect(restoreRes.status).toBe(200);
      const restoreBody = (await restoreRes.json()) as {
        restoredFrom: string;
        safetyBackup: { filename: string };
      };
      expect(restoreBody.restoredFrom).toBe(snap.filename);
      expect(restoreBody.safetyBackup.filename).toMatch(/^petao-.*\.db$/);

      const restoredNames = ctx.fitness.listExercises(true).map((e) => e.name);
      expect(restoredNames).toContain('Sentadilla Inicial');
      expect(restoredNames).not.toContain('Ejercicio Posterior');

      // Rechazar archivo inválido en POST /api/backups/restore
      const form = new FormData();
      form.append('file', new Blob(['no-soy-sqlite'], { type: 'application/octet-stream' }), 'bad.db');
      const badRes = await ctx.app.request('/api/backups/restore', {
        method: 'POST',
        headers: { Cookie: cookie },
        body: form,
      });
      expect(badRes.status).toBe(400);
    } finally {
      ctx.dbCtx.close();
    }
  });
});
