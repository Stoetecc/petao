import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { createDatabase } from '../src/server/db/index.js';
import { BackupService, pruneOperationalTables } from '../src/server/services/backup.js';
import { FitnessService } from '../src/server/services/fitness.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

afterEach(() => {
  while (contexts.length > 0) {
    try {
      contexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // ignore close errors
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('SQLite Hot Backup', () => {
  it('creates a valid consistent SQLite backup while WAL is active', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-backup-'));
    tempDirs.push(dir);
    const dbCtx = createDatabase(path.join(dir, 'petao.db'));
    const backupsDir = path.join(dir, 'backups');

    try {
      const fitness = new FitnessService(dbCtx.db, dbCtx.sqlite);
      fitness.createExercise({ name: 'Dominadas', muscleGroup: 'back', secondaryMuscles: ['biceps'] });

      const svc = new BackupService(dbCtx.sqlite, backupsDir);
      const created = await svc.createBackup(5);
      expect(created.filename).toMatch(/^petao-\d{8}-\d{6}\.db$/);
      expect(created.sizeBytes).toBeGreaterThan(0);

      const backupPath = (await svc.resolveBackupPath(created.filename))!;
      const verifyDb = new Database(backupPath, { readonly: true });
      const row = verifyDb
        .prepare('SELECT name, secondary_muscles_json FROM fitness_exercises')
        .get() as { name: string; secondary_muscles_json: string };
      expect(row.name).toBe('Dominadas');
      expect(row.secondary_muscles_json).toBe('["biceps"]');
      verifyDb.close();
    } finally {
      dbCtx.close();
    }
  });

  it('deduplicates concurrent createBackup calls, avoids overwriting same-second backups, and preserves newest when keepLast <= 0', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-backup-rot-'));
    tempDirs.push(dir);
    const dbCtx = createDatabase(path.join(dir, 'petao.db'));
    const backupsDir = path.join(dir, 'backups');

    try {
      const svc = new BackupService(dbCtx.sqlite, backupsDir, 'Europe/Madrid');
      const [c1, c2] = await Promise.all([svc.createBackup(5), svc.createBackup(5)]);
      expect(c1.filename).toBe(c2.filename);

      // Segundo backup dentro del mismo segundo recibe sufijo y keepLast=0 conserva al menos 1
      const c3 = await svc.createBackup(0);
      expect(await svc.resolveBackupPath(c3.filename)).not.toBeNull();
      const backups = await svc.listBackups();
      expect(backups.length).toBe(1);
      expect(backups[0]!.filename).toBe(c3.filename);
    } finally {
      dbCtx.close();
    }
  });

  it('expone GET/POST /api/backups y GET /api/backups/:filename con validación y 404 en path traversal', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-backup-http-'));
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
    contexts.push(ctx);

    const unauth = await ctx.app.request('/api/backups');
    expect(unauth.status).toBe(401);

    const loginRes = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-password' }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get('set-cookie')!.split(';')[0]!;

    const emptyRes = await ctx.app.request('/api/backups', { headers: { Cookie: cookie } });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ items: [] });

    const createRes = await ctx.app.request('/api/backups', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { filename: string; sizeBytes: number };
    expect(created.filename).toMatch(/^petao-\d{8}-\d{6}(?:-\d+)?\.db$/);
    expect(created.sizeBytes).toBeGreaterThan(0);

    const listRes = await ctx.app.request('/api/backups', { headers: { Cookie: cookie } });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { items: Array<{ filename: string }> };
    expect(listBody.items.map((b) => b.filename)).toContain(created.filename);

    const dlRes = await ctx.app.request(`/api/backups/${created.filename}`, {
      headers: { Cookie: cookie },
    });
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get('content-disposition')).toContain(`filename="${created.filename}"`);
    const bytes = new Uint8Array(await dlRes.arrayBuffer());
    expect(Buffer.from(bytes.subarray(0, 15)).toString('utf8')).toBe('SQLite format 3');

    const missingRes = await ctx.app.request('/api/backups/petao-no-existe.db', {
      headers: { Cookie: cookie },
    });
    expect(missingRes.status).toBe(404);

    const traversalRes = await ctx.app.request('/api/backups/..%2Fpetao.db', {
      headers: { Cookie: cookie },
    });
    expect(traversalRes.status).toBe(404);
  });

  it('poda sync_runs, music_window_cache y coach_runs secundarios sin borrar primarios ni archivos .db al limpiar .tmp-petao-*', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-prune-'));
    tempDirs.push(dir);
    const dbCtx = createDatabase(path.join(dir, 'petao.db'));
    const backupsDir = path.join(dir, 'backups');

    try {
      const nowSec = 1_800_000_000;
      const svc = new BackupService(dbCtx.sqlite, backupsDir, 'Europe/Madrid');

      dbCtx.sqlite
        .prepare(
          `INSERT INTO sync_runs (provider, status, processed, message, started_at, finished_at)
           VALUES ('hevy', 'success', 1, 'old', ?, ?),
                  ('hevy', 'success', 1, 'recent', ?, ?)`
        )
        .run(nowSec - 95 * 86400, nowSec - 95 * 86400, nowSec - 10 * 86400, nowSec - 10 * 86400);

      dbCtx.sqlite
        .prepare(
          `INSERT INTO music_window_cache (cache_key, kind, from_ts, to_ts, payload_json, fetched_at)
           VALUES ('hevy_obsession:old', 'tracks', 1, 2, '{}', ?),
                  ('hevy_obsession:new', 'tracks', 1, 2, '{}', ?),
                  ('win:old', 'tracks', 1, 2, '{}', ?),
                  ('win:new', 'tracks', 1, 2, '{}', ?)`
        )
        .run(nowSec - 20 * 86400, nowSec - 5 * 86400, nowSec - 40 * 86400, nowSec - 5 * 86400);

      dbCtx.sqlite
        .prepare(
          `INSERT INTO coach_runs (kind, edition, period, range_start, range_end, scope, strategy, models_json, status, input_hash, input_json, is_primary, attempts, created_at, updated_at)
           VALUES ('report', 'final', 'day', '2026-01-01', '2026-01-01', 'overview', 'investigator-v2', '{}', 'done', 'h1', '{}', 0, 1, ?, ?),
                  ('report', 'final', 'day', '2026-01-02', '2026-01-02', 'overview', 'investigator-v2', '{}', 'done', 'h2', '{}', 1, 1, ?, ?)`
        )
        .run(nowSec - 75 * 86400, nowSec - 75 * 86400, nowSec - 75 * 86400, nowSec - 75 * 86400);

      const res = pruneOperationalTables(dbCtx.sqlite, nowSec);
      expect(res).toEqual({
        syncRunsDeleted: 1,
        musicObsessionDeleted: 1,
        musicOtherDeleted: 1,
        coachRunsDeleted: 1,
        coachBlobsPruned: 0,
      });

      const primaryRem = dbCtx.sqlite
        .prepare('SELECT COUNT(*) AS c FROM coach_runs WHERE is_primary = 1')
        .get() as { c: number };
      expect(primaryRem.c).toBe(1);

      const staleTmp = path.join(backupsDir, '.tmp-petao-old.db-1');
      const keepDb = path.join(backupsDir, 'petao-20261201-040000.db');
      fs.writeFileSync(staleTmp, 'tmp');
      fs.writeFileSync(keepDb, 'db');
      const oldDate = new Date(Date.now() - 2 * 3600 * 1000);
      fs.utimesSync(staleTmp, oldDate, oldDate);

      expect(await svc.pruneTempFiles()).toBe(1);
      expect(fs.existsSync(staleTmp)).toBe(false);
      expect(fs.existsSync(keepDb)).toBe(true);
    } finally {
      dbCtx.close();
    }
  });
});
