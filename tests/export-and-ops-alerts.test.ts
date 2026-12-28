import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { escapeCsvCell } from '../src/server/services/export.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-ops-export-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
    fetchImpl,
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
      contexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // Ignorar
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Exportación portable JSON/CSV y alertas operativas ntfy (#68)', () => {
  it('escapa celdas CSV según RFC-4180 y neutraliza fórmulas de hoja de cálculo', () => {
    expect(escapeCsvCell('hola, "mundo"')).toBe('"hola, ""mundo"""');
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('-12.5')).toBe('-12.5');
    expect(escapeCsvCell(null)).toBe('');
  });

  it('exporta JSON completo y CSV por ámbito respetando autenticación y parámetros', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie };

    const ex = ctx.fitness.createExercise({
      name: 'Sentadilla',
      muscleGroup: 'quads',
      equipment: 'barbell',
      loadMode: 'weight',
    });
    ctx.fitness.createWorkout({
      name: 'Pierna A, "intensa"',
      dateIso: '2026-12-20',
      startedAt: 1797770000,
      finishedAt: 1797773600,
      durationMinutes: 60,
      notes: '=1+1 nota prueba',
      sets: [{ exerciseId: ex.id, setType: 'normal', weightKg: 100, reps: 5, isCompleted: true }],
    });
    ctx.fitness.upsertBodyMetric({
      dateIso: '2026-12-20',
      weightKg: 75.2,
    });

    const jsonRes = await ctx.app.request('/api/backups/export?format=json', { headers });
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-disposition')).toContain('petao-export-');
    expect(jsonRes.headers.get('cache-control')).toBe('no-store');
    const data = (await jsonRes.json()) as {
      app: string;
      workouts: Array<{ name: string }>;
      workoutSets: Array<{ exercise_name: string }>;
      bodyMetrics: Array<{ weight_kg: number }>;
    };
    expect(data.app).toBe('petao');
    expect(data.workouts).toHaveLength(1);
    expect(data.workoutSets).toHaveLength(1);
    expect(data.bodyMetrics).toHaveLength(1);

    const csvRes = await ctx.app.request('/api/backups/export?format=csv&scope=workouts', { headers });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    expect(csvBytes[0]).toBe(0xef);
    expect(csvBytes[1]).toBe(0xbb);
    expect(csvBytes[2]).toBe(0xbf);
    const csvText = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvBytes);
    expect(csvText.startsWith('\uFEFF')).toBe(true);
    expect(csvText).toContain('"Pierna A, ""intensa"""');
    expect(csvText).toContain("'=1+1 nota prueba");

    const badFormat = await ctx.app.request('/api/backups/export?format=xml', { headers });
    expect(badFormat.status).toBe(400);
    const badScope = await ctx.app.request('/api/backups/export?format=csv&scope=invalid', { headers });
    expect(badScope.status).toBe(400);
  });

  it('envía alertas operativas ntfy con cooldown de 24 h y resetea tras recuperación', async () => {
    const sent: Array<{ title?: string; message?: string }> = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body ?? '{}')) as { title?: string; message?: string });
      return new Response('ok', { status: 200 });
    });
    const ctx = createTestContext(fetchMock as unknown as typeof fetch);
    ctx.settings.update({
      ntfyEnabled: true,
      ntfyBaseUrl: 'https://ntfy.example.local',
      ntfyTopic: 'petao-ops-test',
    });

    const first = await ctx.ntfy.notifyOperationalAlert({
      key: 'google_health_oauth',
      title: 'Google Health desconectado',
      message: 'Token caducado',
    });
    expect(first).toBe(true);
    expect(sent).toHaveLength(1);

    // Segunda alerta dentro de cooldown: se suprime
    const second = await ctx.ntfy.notifyOperationalAlert({
      key: 'google_health_oauth',
      title: 'Google Health desconectado',
      message: 'Token caducado otra vez',
    });
    expect(second).toBe(false);
    expect(sent).toHaveLength(1);

    // Tras recuperación se limpia cooldown y una nueva caída vuelve a avisar
    ctx.ntfy.clearOperationalAlertCooldown('google_health_oauth');
    const third = await ctx.ntfy.notifyOperationalAlert({
      key: 'google_health_oauth',
      title: 'Google Health desconectado',
      message: 'Nueva caída',
    });
    expect(third).toBe(true);
    expect(sent).toHaveLength(2);
  });
});
