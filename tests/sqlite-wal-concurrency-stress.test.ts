import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { pruneOperationalTables } from '../src/server/services/backup.js';
import type { LiveWorkoutStateDTO, SharedActiveWorkoutDraft } from '../src/shared/types.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

afterEach(() => {
  while (contexts.length > 0) {
    try {
      contexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // ignorar errores al cerrar
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Estrés de concurrencia SQLite WAL', () => {
  it('soporta tormenta concurrente de merges, lecturas, escrituras, backup en caliente y finish idempotente sin SQLITE_BUSY ni 500', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-wal-stress-'));
    tempDirs.push(dir);
    const ctx = createPetaoApp({
      configOverrides: {
        dataDir: dir,
        dbPath: path.join(dir, 'petao.db'),
        backupsDir: path.join(dir, 'backups'),
        timeZone: 'Europe/Madrid',
        initialPassword: 'wal-stress-password',
        isProduction: false,
      },
    });
    contexts.push(ctx);

    // Autenticación de sesión web, token API externo y token de webhook
    const loginRes = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wal-stress-password' }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get('set-cookie')!.split(';')[0]!;
    const webHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };

    const { token: apiToken } = ctx.settings.rotateExternalApiToken();
    const { token: webhookToken } = ctx.settings.rotateHealthWebhookToken();
    ctx.settings.update({ healthModuleEnabled: true });
    const apiHeaders = { 'X-Petao-Token': apiToken, 'Content-Type': 'application/json' };
    const webhookHeaders = { 'X-Petao-Token': webhookToken, 'Content-Type': 'application/json' };

    // Sembrar rutina con 3 ejercicios y datos base
    const ex1 = ctx.fitness.createExercise({ name: 'Press Banca Stress', muscleGroup: 'chest', equipment: 'barbell' });
    const ex2 = ctx.fitness.createExercise({ name: 'Remo Stress', muscleGroup: 'back', equipment: 'barbell' });
    const ex3 = ctx.fitness.createExercise({ name: 'Sentadilla Stress', muscleGroup: 'quads', equipment: 'barbell' });
    const routine = ctx.fitness.createRoutine({
      name: 'Fullbody WAL',
      color: '#10b981',
      items: [
        { exerciseId: ex1.id, targetSets: 2, targetRepsMin: 8, targetRepsMax: 10 },
        { exerciseId: ex2.id, targetSets: 2, targetRepsMin: 8, targetRepsMax: 10 },
        { exerciseId: ex3.id, targetSets: 2, targetRepsMin: 6, targetRepsMax: 8 },
      ],
    });

    // Arrancar sesión en vivo
    const startRes = await ctx.app.request('/api/v1/live-workout/start', {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({ sessionKind: 'strength', routineId: routine.id, source: 'web' }),
    });
    expect(startRes.status).toBe(201);
    const started = (await startRes.json()) as LiveWorkoutStateDTO;
    const baseDraft = started.draft!;
    const clientRequestId = baseDraft.clientRequestId;
    const baseMs = baseDraft.metaUpdatedAtMs ?? Date.now();
    const baseRev = started.revision;

    // 1. 12 PUT /api/v1/live-workout alternando web y wear con baseRevision desfasados (fuerza merge)
    const livePuts = Array.from({ length: 12 }, (_, idx) => {
      const source: 'web' | 'wear' = idx % 2 === 0 ? 'web' : 'wear';
      const blockIdx = idx % baseDraft.blocks.length;
      const setIdx = idx % 2;
      const mutated: SharedActiveWorkoutDraft = {
        ...baseDraft,
        notes: `Nota ${source} #${idx}`,
        metaUpdatedAtMs: baseMs + (idx + 1) * 100,
        blocks: baseDraft.blocks.map((block, bIdx) => {
          if (bIdx !== blockIdx) return block;
          return {
            ...block,
            blockNote: `Bloque ${bIdx} editado por ${source} #${idx}`,
            updatedAtMs: baseMs + (idx + 1) * 150,
            sets: block.sets.map((s, sIdx) =>
              sIdx === setIdx
                ? {
                    ...s,
                    weightInput: String(60 + idx),
                    repsInput: String(8 + (idx % 4)),
                    isCompleted: idx >= 4,
                    completedAt: idx >= 4 ? Math.floor(Date.now() / 1000) - idx : null,
                    updatedAtMs: baseMs + (idx + 1) * 200,
                  }
                : s
            ),
          };
        }),
      };
      return ctx.app.request('/api/v1/live-workout', {
        method: 'PUT',
        headers: apiHeaders,
        body: JSON.stringify({
          baseRevision: baseRev + (idx % 3 === 0 ? 0 : Math.floor(idx / 3)),
          source,
          draft: mutated,
        }),
      });
    });

    // 2. 10 lecturas concurrentes
    const readPaths = [
      { url: '/api/fitness/banner', headers: webHeaders },
      { url: '/api/v1/summary', headers: apiHeaders },
      { url: '/api/fitness/health-telemetry?days=30', headers: webHeaders },
      { url: '/api/fitness/banner', headers: webHeaders },
      { url: '/api/v1/summary', headers: apiHeaders },
      { url: '/api/fitness/health-telemetry?days=90', headers: webHeaders },
      { url: '/api/fitness/banner', headers: webHeaders },
      { url: '/api/v1/summary', headers: apiHeaders },
      { url: '/api/fitness/health-telemetry?days=14', headers: webHeaders },
      { url: '/api/v1/summary', headers: apiHeaders },
    ];
    const reads = readPaths.map((r) => ctx.app.request(r.url, { headers: r.headers }));

    // 3. 6 escrituras paralelas (checkins, body-metrics, webhooks/health)
    const writes = [
      ctx.app.request('/api/checkins/2026-12-28', {
        method: 'PUT',
        headers: webHeaders,
        body: JSON.stringify({ energyScore: 4, stressScore: 2, tags: [], notes: 'Checkin A' }),
      }),
      ctx.app.request('/api/checkins/2026-12-29', {
        method: 'PUT',
        headers: webHeaders,
        body: JSON.stringify({ energyScore: 5, stressScore: 1, tags: [], notes: 'Checkin B' }),
      }),
      ctx.app.request('/api/fitness/body-metrics', {
        method: 'POST',
        headers: webHeaders,
        body: JSON.stringify({ dateIso: '2026-12-28', weightKg: 76.4, bodyFatPct: 14.2 }),
      }),
      ctx.app.request('/api/fitness/body-metrics', {
        method: 'POST',
        headers: webHeaders,
        body: JSON.stringify({ dateIso: '2026-12-29', weightKg: 76.2, bodyFatPct: 14.1 }),
      }),
      ctx.app.request('/api/webhooks/health', {
        method: 'POST',
        headers: webhookHeaders,
        body: JSON.stringify({ dateIso: '2026-12-28', steps: 10500, restingHrBpm: 50, sleepMinutes: 460 }),
      }),
      ctx.app.request('/api/webhooks/health', {
        method: 'POST',
        headers: webhookHeaders,
        body: JSON.stringify({ dateIso: '2026-12-29', steps: 11200, restingHrBpm: 49, sleepMinutes: 470 }),
      }),
    ];

    // 4. 2 ejecuciones simultáneas de backup en caliente + poda operativa
    const backupOps = Promise.all([
      ctx.backups.createBackup(5),
      ctx.backups.createBackup(5),
      Promise.resolve().then(() => pruneOperationalTables(ctx.dbCtx.sqlite)),
    ]);

    // Ejecutar la tormenta entrelazada (sin finish aún para probar merge + lecturas + escrituras + backups)
    const [putResponses, readResponses, writeResponses, backupResults] = await Promise.all([
      Promise.all(livePuts),
      Promise.all(reads),
      Promise.all(writes),
      backupOps,
    ]);

    const allMidResponses = [...putResponses, ...readResponses, ...writeResponses];
    for (const res of allMidResponses) {
      expect(res.status, `Respuesta inesperada ${res.status} en ${res.url}`).not.toBe(500);
      expect(res.status).toBeLessThan(500);
    }

    // 5. 4 finish simultáneos con el mismo clientRequestId (móvil + reloj recuperando cobertura)
    const finishDraft: SharedActiveWorkoutDraft = {
      ...baseDraft,
      blocks: baseDraft.blocks.map((block) => ({
        ...block,
        sets: block.sets.map((s) => ({
          ...s,
          weightInput: '70',
          repsInput: '8',
          isCompleted: true,
        })),
      })),
    };
    const finishResponses = await Promise.all(
      Array.from({ length: 4 }, (_, idx) =>
        ctx.app.request('/api/v1/live-workout/finish', {
          method: 'POST',
          headers: apiHeaders,
          body: JSON.stringify({
            draft: finishDraft,
            source: idx % 2 === 0 ? 'web' : 'wear',
            perceivedDifficulty: 'just_right',
          }),
        })
      )
    );
    for (const res of finishResponses) {
      expect(res.status).not.toBe(500);
      expect(res.status).toBe(201);
    }

    // Exactamente 1 entrenamiento creado para ese clientRequestId
    const workoutCount = ctx.dbCtx.sqlite
      .prepare('SELECT COUNT(*) AS c FROM fitness_workouts WHERE client_request_id = ?')
      .get(clientRequestId) as { c: number };
    expect(workoutCount.c).toBe(1);

    // live_workout_state.draft_json queda limpio (null)
    const liveRow = ctx.dbCtx.sqlite
      .prepare('SELECT draft_json FROM live_workout_state WHERE id = 1')
      .get() as { draft_json: string | null } | undefined;
    expect(liveRow?.draft_json ?? null).toBeNull();

    // Backup en caliente íntegro y legible en readonly
    const backupInfo = backupResults[0];
    const backupPath = await ctx.backups.resolveBackupPath(backupInfo.filename);
    expect(backupPath).not.toBeNull();
    const verifyDb = new Database(backupPath!, { readonly: true });
    try {
      expect(verifyDb.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }]);
      expect(verifyDb.pragma('foreign_key_check')).toEqual([]);
    } finally {
      verifyDb.close();
    }

    // Consumo de memoria controlado
    expect(process.memoryUsage().rss).toBeLessThan(450 * 1024 * 1024);
  });
});
