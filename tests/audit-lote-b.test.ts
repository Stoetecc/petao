import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { loadConfig } from '../src/server/config.js';
import { createDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/migrate.js';
import { SettingsService, SETTING_KEYS } from '../src/server/services/settings.js';
import { AuthService } from '../src/server/auth/service.js';
import { getClientIpKey } from '../src/server/utils/rate-limit.js';
import { GoogleHealthApiClient } from '../src/server/services/google-health/client.js';
import { LmStudioModelManager } from '../src/server/services/lmstudio-model-manager.js';
import { FitnessService } from '../src/server/services/fitness.js';
import { createFitnessRoutes } from '../src/server/routes/fitness.js';
import { HevyService } from '../src/server/services/hevy/service.js';

const tempDirs: string[] = [];

function createTestEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-lote-b-'));
  tempDirs.push(dir);
  const config = loadConfig({
    dataDir: dir,
    dbPath: path.join(dir, 'petao.db'),
    username: 'tester',
    initialPassword: '',
    isProduction: false,
  });
  const dbCtx = createDatabase(config.dbPath);
  runMigrations(dbCtx.sqlite);
  const settings = new SettingsService(dbCtx.db, config);
  return { dir, config, dbCtx, settings };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('Auditoría Lote B — Backend, seguridad y concurrencia', () => {
  it('getClientIpKey toma el último salto de X-Forwarded-For para impedir spoofing del rate limit', async () => {
    const app = new Hono();
    app.get('/ip', (c) => c.json({ ip: getClientIpKey(c) }));

    const res = await app.request('/ip', {
      headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.55' },
    });
    const body = (await res.json()) as { ip: string };
    expect(body.ip).toBe('203.0.113.55');
  });

  it('AuthService.setupInitialPassword rechaza una segunda llamada concurrente (anti-TOCTOU)', async () => {
    const { config, dbCtx, settings } = createTestEnv();
    try {
      const auth = new AuthService(dbCtx.db, settings, config);

      const [r1, r2] = await Promise.allSettled([
        auth.setupInitialPassword('PasswordSegura1!'),
        auth.setupInitialPassword('OtraPassword2!'),
      ]);

      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
      const rejected = [r1, r2].filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
    } finally {
      dbCtx.sqlite.close();
    }
  });

  it('DELETE /routines/:id limpia fitness.routine_sequence e invalida la caché de SettingsService', async () => {
    const { dbCtx, settings } = createTestEnv();
    try {
      const fitness = new FitnessService(dbCtx.db, dbCtx.sqlite, 'Europe/Madrid');
      const r1 = fitness.createRoutine({ name: 'Empuje', items: [] });
      const r2 = fitness.createRoutine({ name: 'Tirón', items: [] });
      settings.setRaw(SETTING_KEYS.FITNESS_ROUTINE_SEQUENCE, JSON.stringify([r1.id, r2.id]));

      // Calentar caché de settings
      expect(settings.getInternal().fitnessRoutineSequence).toEqual([r1.id, r2.id]);

      const app = createFitnessRoutes(fitness, undefined, undefined, settings);
      const res = await app.request(`/routines/${r1.id}`, { method: 'DELETE' });
      expect(res.status).toBe(200);

      // La caché debe reflejar inmediatamente la eliminación
      expect(settings.getInternal().fitnessRoutineSequence).toEqual([r2.id]);
    } finally {
      dbCtx.sqlite.close();
    }
  });

  it('GoogleHealthApiClient deduplica refrescos OAuth concurrentes en una sola petición HTTP', async () => {
    const { dbCtx, settings } = createTestEnv();
    try {
      settings.setRaw(SETTING_KEYS.GOOGLE_HEALTH_CLIENT_ID, 'cid');
      settings.setRaw(SETTING_KEYS.GOOGLE_HEALTH_CLIENT_SECRET, 'csec');
      settings.saveGoogleHealthTokens({
        accessToken: 'expired-token',
        refreshToken: 'refresh-123',
        expiresAt: 1,
      });

      let tokenCalls = 0;
      const fetchMock = vi.fn(async () => {
        tokenCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return new Response(
          JSON.stringify({ access_token: 'fresh-token', expires_in: 3600 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const client = new GoogleHealthApiClient(
        settings,
        'Europe/Madrid',
        fetchMock as unknown as typeof fetch
      );
      const tokens = await Promise.all([
        client.getValidAccessToken(true),
        client.getValidAccessToken(true),
        client.getValidAccessToken(true),
        client.getValidAccessToken(true),
      ]);

      expect(tokens).toEqual(['fresh-token', 'fresh-token', 'fresh-token', 'fresh-token']);
      expect(tokenCalls).toBe(1);
    } finally {
      dbCtx.sqlite.close();
    }
  });

  it('LmStudioModelManager: abortar llamador A no cancela a B y cachea modelos con max_context_length < 32k', async () => {
    let modelsCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/models')) {
        modelsCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return new Response(
          JSON.stringify({
            models: [
              {
                key: 'small-8k',
                max_context_length: 8192,
                loaded_instances: [{ id: 'inst-1', config: { context_length: 8192 } }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const mgr = new LmStudioModelManager(
      () => 'http://127.0.0.1:1234/v1',
      fetchMock as unknown as typeof fetch
    );

    const ctrlA = new AbortController();
    const pA = mgr.ensureLoaded('small-8k', { desiredContext: 32768, signal: ctrlA.signal });
    const pB = mgr.ensureLoaded('small-8k', { desiredContext: 32768 });
    ctrlA.abort();

    await expect(pA).rejects.toThrow();
    await expect(pB).resolves.toBe(8192);
    expect(modelsCalls).toBe(1);

    // Segunda llamada debe acertar caché aunque desiredContext=32768 > 8192
    const cached = await mgr.ensureLoaded('small-8k', { desiredContext: 32768 });
    expect(cached).toBe(8192);
    expect(modelsCalls).toBe(1);
  });

  it('HevyService.testAndSyncCatalog con API key alternativa no destruye templates/mapeos guardados', async () => {
    const { dbCtx, settings } = createTestEnv();
    try {
      settings.setRaw(SETTING_KEYS.HEVY_API_KEY, 'saved-key');
      dbCtx.sqlite
        .prepare(
          `INSERT INTO hevy_exercise_templates (id, title, type, primary_muscle_group, secondary_muscles_json, equipment, is_custom, thumbnail_url, updated_at)
           VALUES ('custom-1', 'Mi ejercicio custom', 'weight_reps', 'chest', '[]', 'barbell', 1, NULL, 1000)`
        )
        .run();

      const fitness = new FitnessService(dbCtx.db, dbCtx.sqlite, 'Europe/Madrid');
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/v1/user/info')) {
          return new Response(
            JSON.stringify({ data: { username: 'other_user', is_pro: true } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/v1/workouts/count')) {
          return new Response(JSON.stringify({ workout_count: 5 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error(`No debería consultar templates para otra key: ${url}`);
      });

      const hevy = new HevyService(
        dbCtx.sqlite,
        settings,
        fitness,
        fetchMock as unknown as typeof fetch
      );

      const res = await hevy.testAndSyncCatalog({ hevyApiKey: 'temp-other-key' });
      expect(res.account?.username).toBe('other_user');

      const stillThere = dbCtx.sqlite
        .prepare("SELECT id FROM hevy_exercise_templates WHERE id = 'custom-1'")
        .get();
      expect(stillThere).toBeTruthy();
    } finally {
      dbCtx.sqlite.close();
    }
  });
});
