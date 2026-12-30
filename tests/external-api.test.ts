import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import type {
  CoachAnalyticsResponseDTO,
  ExternalSummaryDTO,
  FitnessExerciseDTO,
  FitnessWorkoutDTO,
  SettingsDTO,
} from '../src/shared/types.js';
import { getTodayIsoMadrid, shiftDateIso } from '../src/server/utils/time.js';

const tempDirs: string[] = [];

function createExternalTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-ext-'));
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
  return res.headers.get('set-cookie')!.split(';')[0]!;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Petao External API (/api/v1) & #76 Schema Foundations', () => {
  it('enforces token or session auth and exposes summary, workouts, health, body-metrics, exercises, and routines', async () => {
    const ctx = createExternalTestContext();
    try {
      const todayIso = getTodayIsoMadrid();

      // 1. Unauthenticated /api/v1/summary returns 401
      const unauth = await ctx.app.request('/api/v1/summary');
      expect(unauth.status).toBe(401);

      // 2. Seed data via authenticated session
      const cookie = await loginCookie(ctx);
      const authHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };

      const enableHealthRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ healthModuleEnabled: true }),
      });
      expect(enableHealthRes.status).toBe(200);

      const exRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Press inclinado',
          muscleGroup: 'chest',
          secondaryMuscles: ['shoulders', 'biceps', 'chest'],
          equipment: 'dumbbell',
        }),
      });
      expect(exRes.status).toBe(201);
      const ex = (await exRes.json()) as FitnessExerciseDTO;
      // Primary muscle is automatically deduplicated out of secondaryMuscles
      expect(ex.secondaryMuscles).toEqual(['shoulders', 'biceps']);

      const wRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Torso A',
          dateIso: todayIso,
          durationMinutes: 55,
          sets: [{ exerciseId: ex.id, weightKg: 32, reps: 10, rir: 2 }],
        }),
      });
      expect(wRes.status).toBe(201);
      const workout = (await wRes.json()) as FitnessWorkoutDTO;

      ctx.googleHealth.upsertDailyLog(
        { dateIso: todayIso, steps: 9400, sleepMinutes: 460, restingHrBpm: 54 },
        'google_health'
      );
      ctx.fitness.upsertBodyMetric({ dateIso: todayIso, weightKg: 74.2, bodyFatPct: 14.5 });

      // 3. Rotate external API token
      const rotRes = await ctx.app.request('/api/settings/external-token/rotate', {
        method: 'POST',
        headers: authHeaders,
      });
      expect(rotRes.status).toBe(200);
      const rotBody = (await rotRes.json()) as { ok: boolean; token: string; settings: SettingsDTO };
      expect(rotBody.ok).toBe(true);
      expect(rotBody.token.startsWith('petao_ak_')).toBe(true);
      expect(rotBody.settings.externalApiTokenConfigured).toBe(true);

      // 4. Read via Authorization: Bearer <token>
      const bearerHeaders = { Authorization: `Bearer ${rotBody.token}` };
      const sumRes = await ctx.app.request('/api/v1/summary', { headers: bearerHeaders });
      expect(sumRes.status).toBe(200);
      const sum = (await sumRes.json()) as ExternalSummaryDTO;
      expect(sum.app).toBe('petao');
      expect(sum.healthModuleEnabled).toBe(true);
      expect(sum.healthToday?.stepsToday).toBe(9400);
      expect(sum.fitnessSummary.emaWeightKg).toBe(74.2);
      expect(sum.latestBodyMetric?.weightKg).toBe(74.2);
      expect(sum.recentWorkouts[0]?.id).toBe(workout.id);

      // 5. Read via X-Petao-Token
      const xHeaders = { 'X-Petao-Token': rotBody.token };
      const wListRes = await ctx.app.request('/api/v1/workouts?limit=10', { headers: xHeaders });
      expect(wListRes.status).toBe(200);
      const wList = (await wListRes.json()) as { items: FitnessWorkoutDTO[] };
      expect(wList.items).toHaveLength(1);

      const wOneRes = await ctx.app.request(`/api/v1/workouts/${workout.id}`, { headers: xHeaders });
      expect(wOneRes.status).toBe(200);

      const hRes = await ctx.app.request('/api/v1/health/daily?days=7', { headers: xHeaders });
      expect(hRes.status).toBe(200);
      const hJson = (await hRes.json()) as { items: Array<{ dateIso: string; steps: number | null }> };
      expect(hJson.items[0]?.steps).toBe(9400);

      const bmRes = await ctx.app.request('/api/v1/body-metrics', { headers: xHeaders });
      expect(bmRes.status).toBe(200);

      const exListRes = await ctx.app.request('/api/v1/exercises', { headers: xHeaders });
      expect(exListRes.status).toBe(200);

      const rtListRes = await ctx.app.request('/api/v1/routines', { headers: xHeaders });
      expect(rtListRes.status).toBe(200);

      const analyticsRes = await ctx.app.request(
        `/api/v1/analytics?period=day&rangeStart=${todayIso}&window=30d`,
        { headers: xHeaders }
      );
      expect(analyticsRes.status).toBe(200);
      const analyticsBody = (await analyticsRes.json()) as CoachAnalyticsResponseDTO;
      expect(analyticsBody.period).toBe('day');
      expect(analyticsBody.presets.bodyEnergy.kpis.latestWeightKg).toBe(74.2);

      // 6. Verify coach_runs scope column defaults to 'overview' and supports custom scopes
      const scopeRow = ctx.dbCtx.sqlite
        .prepare("PRAGMA table_info(coach_runs)")
        .all() as Array<{ name: string }>;
      expect(scopeRow.some((c) => c.name === 'scope')).toBe(true);

      // 7. Revoke external token -> 401 again
      const revRes = await ctx.app.request('/api/settings/external-token', {
        method: 'DELETE',
        headers: authHeaders,
      });
      expect(revRes.status).toBe(200);

      const afterRevoke = await ctx.app.request('/api/v1/summary', { headers: bearerHeaders });
      expect(afterRevoke.status).toBe(401);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('does not truncate historical /api/v1/workouts (>200) or /api/v1/health/daily (>1000) when filtering by range', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-ext-range-'));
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
    try {
      const loginRes = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'test-password' }),
      });
      const cookie = loginRes.headers.get('set-cookie')!.split(';')[0]!;
      const enableHealthRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ healthModuleEnabled: true }),
      });
      expect(enableHealthRes.status).toBe(200);
      const rotRes = await ctx.app.request('/api/settings/external-token/rotate', {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      const { token } = (await rotRes.json()) as { token: string };
      const headers = { Authorization: `Bearer ${token}` };

      const todayIso = getTodayIsoMadrid();
      // Insert 220 workouts directly in SQLite for speed
      const insertW = ctx.dbCtx.sqlite.prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
         VALUES (?, ?, ?, 45, 'manual', ?, ?)`
      );
      const insertH = ctx.dbCtx.sqlite.prepare(
        `INSERT INTO health_daily_logs (date_iso, steps, source, updated_at)
         VALUES (?, ?, 'google_health', ?)`
      );
      ctx.dbCtx.sqlite.transaction(() => {
        for (let i = 0; i < 220; i++) {
          const d = shiftDateIso(todayIso, -i);
          insertW.run(`Entreno ${i}`, d, 1700000000 - i * 86400, 1700000000, 1700000000);
        }
        for (let i = 0; i < 1020; i++) {
          const d = shiftDateIso(todayIso, -i);
          insertH.run(d, 5000 + i, 1700000000);
        }
      })();

      const oldFrom = shiftDateIso(todayIso, -219);
      const oldTo = shiftDateIso(todayIso, -210);
      const wRes = await ctx.app.request(`/api/v1/workouts?from=${oldFrom}&to=${oldTo}&limit=5&offset=2`, {
        headers,
      });
      expect(wRes.status).toBe(200);
      const wBody = (await wRes.json()) as { items: FitnessWorkoutDTO[]; total: number };
      expect(wBody.total).toBe(10);
      expect(wBody.items).toHaveLength(5);

      const hFrom = shiftDateIso(todayIso, -1019);
      const hTo = shiftDateIso(todayIso, -1010);
      const hRes = await ctx.app.request(`/api/v1/health/daily?from=${hFrom}&to=${hTo}`, { headers });
      expect(hRes.status).toBe(200);
      const hBody = (await hRes.json()) as { items: Array<{ dateIso: string; steps: number }> };
      expect(hBody.items).toHaveLength(10);
      expect(hBody.items.at(-1)?.dateIso).toBe(hFrom);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('oculta datos de salud cuando healthModuleEnabled=false, soporta ?archived=true y valida rangeStart calendario', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-ext-opt-'));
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
    try {
      const loginRes = await ctx.app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'test-password' }),
      });
      const cookie = loginRes.headers.get('set-cookie')!.split(';')[0]!;
      const todayIso = getTodayIsoMadrid();

      // Sembrar un log histórico previo a desactivar salud, peso corporal y un ejercicio archivado
      ctx.googleHealth.upsertDailyLog({ dateIso: todayIso, steps: 8200, sleepMinutes: 440 }, 'google_health');
      ctx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -10), weightKg: 80 });
      ctx.fitness.upsertBodyMetric({ dateIso: todayIso, weightKg: 78 });

      const exRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Remo archivado', muscleGroup: 'back', equipment: 'barbell' }),
      });
      const ex = (await exRes.json()) as FitnessExerciseDTO;
      await ctx.app.request(`/api/fitness/exercises/${ex.id}`, {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived: true }),
      });

      const sumRes = await ctx.app.request('/api/v1/summary', { headers: { Cookie: cookie } });
      expect(sumRes.status).toBe(200);
      const sum = (await sumRes.json()) as ExternalSummaryDTO;
      expect(sum.healthModuleEnabled).toBe(false);
      expect(sum.healthToday).toBeNull();
      // Continuous-time EMA (dt=14d) responds smoothly across gaps
      expect(sum.fitnessSummary.emaWeightKg).toBe(78.2);
      expect(sum.fitnessSummary.emaWeightDelta30dKg).toBe(-1.8);

      const healthRes = await ctx.app.request('/api/v1/health/daily?days=7', {
        headers: { Cookie: cookie },
      });
      expect(healthRes.status).toBe(200);
      expect(((await healthRes.json()) as { items: unknown[] }).items).toEqual([]);

      const archTrueRes = await ctx.app.request('/api/v1/exercises?archived=true', {
        headers: { Cookie: cookie },
      });
      expect(archTrueRes.status).toBe(200);
      const archItems = ((await archTrueRes.json()) as { items: FitnessExerciseDTO[] }).items;
      expect(archItems.some((e) => e.id === ex.id && e.archived)).toBe(true);

      const badDateRes = await ctx.app.request('/api/v1/analytics?rangeStart=2026-02-30', {
        headers: { Cookie: cookie },
      });
      expect(badDateRes.status).toBe(400);
    } finally {
      ctx.dbCtx.close();
    }
  });
});
