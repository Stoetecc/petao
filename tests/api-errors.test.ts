import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp } from '../src/server/app.js';
import { ApiError, apiFetch } from '../src/client/lib/api.js';

const tempDirs: string[] = [];

afterEach(() => {
  vi.unstubAllGlobals();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('API validation errors & global app.onError', () => {
  it('returns readable Spanish { error: string } for Zod validation and malformed JSON', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-api-err-'));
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

      // Zod validation error -> { error: string } (not ZodError object)
      const zodRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: '' }),
      });
      expect(zodRes.status).toBe(400);
      const zodJson = (await zodRes.json()) as { error: unknown };
      expect(typeof zodJson.error).toBe('string');
      expect(String(zodJson.error).length).toBeGreaterThan(0);

      // Malformed JSON -> 400 Spanish JSON
      const badJsonRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: '{invalid-json',
      });
      expect(badJsonRes.status).toBe(400);
      const badJson = (await badJsonRes.json()) as { error: string };
      expect(badJson.error).toContain('JSON malformado');

      // NaN / float query params do not throw 500 SQLITE_MISMATCH
      const nanWorkouts = await ctx.app.request('/api/fitness/workouts?limit=abc&offset=1.5', {
        headers: { Cookie: cookie },
      });
      expect(nanWorkouts.status).toBe(200);

      const nanRuns = await ctx.app.request('/api/health-coach/runs?limit=abc', {
        headers: { Cookie: cookie },
      });
      expect(nanRuns.status).toBe(200);

      // Invalid calendar date (2026-02-31) rejected with 400
      const badCalAnalytics = await ctx.app.request(
        '/api/health-coach/analytics?period=day&rangeStart=2026-02-31',
        { headers: { Cookie: cookie } }
      );
      expect(badCalAnalytics.status).toBe(400);

      const badCalBody = await ctx.app.request('/api/fitness/body-metrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ dateIso: '2026-02-31', weightKg: 75 }),
      });
      expect(badCalBody.status).toBe(400);

      // Invalid sync payload rejected with 400 instead of silently running
      ctx.settings.update({ healthModuleEnabled: true });
      ctx.settings.saveGoogleHealthTokens({ accessToken: 'tok', expiresAt: 9999999999 });
      const badSync = await ctx.app.request('/api/sync/google-health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ days: -5 }),
      });
      expect(badSync.status).toBe(400);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('apiFetch extracts nested ZodError issues and never returns "[object Object]"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            success: false,
            error: { name: 'ZodError', issues: [{ message: 'Campo obligatorio' }] },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );

    await expect(apiFetch('/api/test')).rejects.toMatchObject({
      status: 400,
      message: 'Campo obligatorio',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Error textual', { status: 400 }))
    );

    try {
      await apiFetch('/api/test');
      throw new Error('Should have rejected');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).message).toBe('Error textual');
      expect((err as ApiError).message).not.toContain('[object Object]');
    }
  });
});
