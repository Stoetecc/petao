import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { runMigrations } from '../src/server/db/migrate.js';
import type {
  ExternalSummaryDTO,
  FitnessOverviewDTO,
  SettingsDTO,
  SyncStatusDTO,
} from '../src/shared/types.js';
import {
  getTodayIsoMadrid,
  parseLocalDateTimeIsoToUnixInTz,
  shiftDateIso,
} from '../src/server/utils/time.js';

const tempDirs: string[] = [];

function createHealthTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-health-'));
  tempDirs.push(dir);
  return createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
    fetchImpl,
  });
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie');
  expect(cookie).toBeTruthy();
  return cookie!.split(';')[0]!;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('M4 Fase 2 - Google Health API v4, OAuth2 LAN y Webhook de Salud', () => {
  it('handles OAuth2 auth URL, full callback URL code exchange, token refresh, and sync against Google Health API v4', async () => {
    const todayIso = getTodayIsoMadrid();
    const yesterdayIso = shiftDateIso(todayIso, -1);
    const toDateObj = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return { year: y!, month: m!, day: d! };
    };
    const seenUrls: string[] = [];
    let totalCaloriesRollupCalls = 0;
    let refreshCount = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      seenUrls.push(url);

      if (url === 'https://oauth2.googleapis.com/token') {
        const body = String(init?.body ?? '');
        if (body.includes('grant_type=authorization_code')) {
          return new Response(
            JSON.stringify({
              access_token: 'access-initial-1',
              refresh_token: 'refresh-perm-1',
              expires_in: 3600,
              scope:
                'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly https://www.googleapis.com/auth/googlehealth.sleep.readonly',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (body.includes('grant_type=refresh_token')) {
          refreshCount += 1;
          return new Response(
            JSON.stringify({
              access_token: 'access-refreshed-2',
              expires_in: 3600,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }

      // Verify refreshed bearer token is used during sync
      const authHeader =
        (init?.headers as Record<string, string> | undefined)?.Authorization ?? '';
      expect(authHeader).toBe('Bearer access-refreshed-2');

      if (url.includes(':dailyRollUp')) {
        const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
          range?: {
            start?: { date?: { year: number; month: number; day: number } };
            end?: { date?: { year: number; month: number; day: number } };
          };
          windowSizeDays?: number;
          pageSize?: number;
        };
        expect(reqBody.range?.start?.date).toBeDefined();
        expect(reqBody.range?.end?.date).toBeDefined();
        expect((reqBody.range?.start as Record<string, unknown>)?.year).toBeUndefined();
        expect(reqBody.windowSizeDays).toBe(1);
      }

      if (url.includes('/dataTypes/steps/dataPoints:dailyRollUp')) {
        return new Response(
          JSON.stringify({
            rollupDataPoints: [
              {
                civilStartTime: { date: toDateObj(yesterdayIso) },
                steps: { countSum: '9120' },
              },
              {
                civilStartTime: { date: toDateObj(todayIso) },
                steps: { countSum: '11450' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dataTypes/distance/dataPoints:dailyRollUp')) {
        return new Response(
          JSON.stringify({
            rollupDataPoints: [
              {
                civilStartTime: { date: toDateObj(todayIso) },
                distance: { millimetersSum: '8230500' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dataTypes/active-energy-burned/dataPoints:dailyRollUp')) {
        return new Response(
          JSON.stringify({
            rollupDataPoints: [
              {
                civilStartTime: { date: toDateObj(todayIso) },
                activeEnergyBurned: { kcalSum: 512.4 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dataTypes/total-calories/dataPoints:dailyRollUp')) {
        totalCaloriesRollupCalls += 1;
        return new Response(
          JSON.stringify({
            rollupDataPoints: [
              {
                civilStartTime: { date: toDateObj(todayIso) },
                totalCalories: { kcalSum: 2450 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dataTypes/active-zone-minutes/dataPoints:dailyRollUp')) {
        return new Response(
          JSON.stringify({
            rollupDataPoints: [
              {
                civilStartTime: { date: toDateObj(todayIso) },
                activeZoneMinutes: {
                  sumInFatBurnHeartZone: '30',
                  sumInCardioHeartZone: '12',
                  sumInPeakHeartZone: '6',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dataTypes/daily-resting-heart-rate/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                dailyRestingHeartRate: {
                  date: toDateObj(todayIso),
                  beatsPerMinute: '53',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dataTypes/sleep/dataPoints:reconcile')) {
        expect(url).toContain('pageSize=25');
        if (!url.includes('pageToken=page2')) {
          return new Response(
            JSON.stringify({
              dataPoints: [
                {
                  sleep: {
                    interval: {
                      startTime: `${yesterdayIso}T23:00:00Z`,
                      endTime: `${todayIso}T06:30:00Z`,
                      civilEndTime: { date: toDateObj(todayIso) },
                    },
                    summary: {
                      minutesAsleep: '435',
                      minutesAwake: '15',
                      stagesSummary: [
                        { type: 'DEEP', minutes: '90' },
                        { type: 'REM', minutes: '90' },
                        { type: 'LIGHT', minutes: '255' },
                        { type: 'AWAKE', minutes: '15' },
                      ],
                    },
                  },
                },
              ],
              nextPageToken: 'page2',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            dataPoints: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dataTypes/daily-heart-rate-variability/dataPoints:reconcile')) {
        // Simulate partial consent (user declined HRV scope -> 403 must not fail sync)
        return new Response(JSON.stringify({ error: { code: 403, message: 'Permission denied' } }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (
        url.includes('/dataTypes/daily-oxygen-saturation/dataPoints:reconcile') ||
        url.includes('/dataTypes/daily-respiratory-rate/dataPoints:reconcile') ||
        url.includes('/dataTypes/daily-sleep-temperature-derivations/dataPoints:reconcile')
      ) {
        return new Response(JSON.stringify({ dataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/dataTypes/weight/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                weight: {
                  sampleTime: {
                    physicalTime: `${todayIso}T08:00:00Z`,
                    civilTime: { date: toDateObj(todayIso) },
                  },
                  weightGrams: 77900,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dataTypes/exercise/dataPoints:reconcile')) {
        expect(url).toContain('pageSize=25');
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/ex-run-1',
                exercise: {
                  exerciseType: 'RUNNING',
                  displayName: 'Running',
                  activeDuration: '2700s',
                  interval: {
                    startTime: `${todayIso}T07:00:00Z`,
                    endTime: `${todayIso}T07:47:00Z`,
                    civilStartTime: { date: toDateObj(todayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 465.4,
                    averageHeartRateBeatsPerMinute: '154',
                    distanceMillimeters: 8250000,
                    averagePaceSecondsPerMeter: 0.327,
                    elevationGainMillimeters: 85000,
                    steps: '7900',
                    activeZoneMinutes: '41',
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Not found', { status: 404 });
    };

    const ctx = createHealthTestContext(mockFetch);
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      // 1. Save OAuth Client ID & Secret
      const putRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          googleHealthClientId: 'my-client-id.apps.googleusercontent.com',
          googleHealthClientSecret: 'my-client-secret',
        }),
      });
      expect(putRes.status).toBe(200);

      // 2. Generate OAuth authorization URL
      const authUrlRes = await ctx.app.request('/api/settings/google-health/auth-url', {
        method: 'POST',
        headers,
      });
      expect(authUrlRes.status).toBe(200);
      const authData = (await authUrlRes.json()) as { url: string; redirectUri: string };
      expect(authData.url).toContain('accounts.google.com/o/oauth2/v2/auth');
      expect(authData.url).toContain('googlehealth.activity_and_fitness.readonly');
      const stateParam = new URL(authData.url).searchParams.get('state')!;
      expect(stateParam).toBeTruthy();

      // 3. Exchange full redirected URL pasted from browser
      const exRes = await ctx.app.request('/api/settings/google-health/exchange-code', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          codeOrUrl: `http://localhost:4000/api/health-sync/oauth/callback?code=auth-code-xyz&state=${stateParam}`,
        }),
      });
      expect(exRes.status).toBe(200);
      const exBody = (await exRes.json()) as { ok: boolean; settings: SettingsDTO };
      expect(exBody.settings.googleHealthConnected).toBe(true);

      // Force access token expiry to verify automatic refresh_token flow
      ctx.settings.saveGoogleHealthTokens({
        accessToken: 'expired-token',
        expiresAt: 1,
      });

      // 4. Run sync
      const syncResult = await ctx.googleHealth.syncGoogleHealth({ days: 7 });
      expect(refreshCount).toBe(1);
      expect(syncResult.daysUpdated).toBe(2);
      expect(syncResult.weightPoints).toBe(1);
      expect(syncResult.exercisesSynced).toBe(1);
      expect(syncResult.warnings.length).toBe(1); // HRV 403 handled gracefully

      const syncStatusRes = await ctx.app.request('/api/sync/status', { headers });
      const syncStatus = (await syncStatusRes.json()) as SyncStatusDTO;
      expect(syncStatus.googleHealth.status).toBe('success');

      // 5. Verify FitnessOverview & DashboardToday expose synced Google Health metrics + weight
      const overviewRes = await ctx.app.request('/api/fitness/overview', { headers });
      expect(overviewRes.status).toBe(200);
      const overview = (await overviewRes.json()) as FitnessOverviewDTO;
      expect(overview.summary.latestWeightKg).toBe(77.9);
      expect(overview.health.today.stepsToday).toBe(11450);
      expect(overview.health.today.activeMinutesToday).toBe(48);
      expect(overview.health.today.activeCaloriesToday).toBe(512);
      expect(overview.health.today.restingHrBpm).toBe(53);
      expect(overview.health.today.sleepMinutesLastNight).toBe(435); // 90 + 90 + 255 = 435 min asleep

      const todayLog = overview.health.logs.find((l) => l.dateIso === todayIso)!;
      expect(todayLog.distanceMeters).toBe(8230.5);
      expect(todayLog.totalCaloriesKcal).toBe(2450);
      expect(todayLog.sleepDeepMinutes).toBe(90);
      expect(todayLog.sleepRemMinutes).toBe(90);
      expect(todayLog.sleepLightMinutes).toBe(255);
      expect(todayLog.sleepAwakeMinutes).toBe(15);
      expect(todayLog.sleepSessions).toBe(1);
      expect(todayLog.sleepStartAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
      expect(todayLog.sleepEndAt).toMatch(new RegExp(`^${todayIso}T\\d{2}:\\d{2}:\\d{2}$`));
      expect(todayLog.sleepStartAt! < todayLog.sleepEndAt!).toBe(true);

      // Verify synced Google Health exercise session
      expect(overview.recentWorkouts).toHaveLength(1);
      const watchEx = overview.recentWorkouts[0]!;
      expect(watchEx.name).toBe('Carrera');
      expect(watchEx.source).toBe('google_health');
      expect(watchEx.durationMinutes).toBe(45);
      expect(watchEx.caloriesKcal).toBe(465);
      expect(watchEx.avgHrBpm).toBe(154);
      expect(watchEx.distanceMeters).toBe(8250);
      expect(watchEx.paceSecPerKm).toBe(327);
      expect(watchEx.elevationGainMeters).toBe(85);
      expect(watchEx.steps).toBe(7900);
      expect(watchEx.activeZoneMinutes).toBe(41);

      // Verify >14-day range automatically chunks total-calories into 14-day windows (30d -> 3 chunks)
      // and re-syncing exercise is idempotent (still 1 workout)
      totalCaloriesRollupCalls = 0;
      await ctx.googleHealth.syncGoogleHealth({ days: 30 });
      expect(totalCaloriesRollupCalls).toBe(3);

      const overviewAfterResync = (await (
        await ctx.app.request('/api/fitness/overview', { headers })
      ).json()) as FitnessOverviewDTO;
      expect(overviewAfterResync.recentWorkouts).toHaveLength(1);

      const dashRes = await ctx.app.request('/api/v1/summary', { headers });
      const dash = (await dashRes.json()) as ExternalSummaryDTO;
      expect(dash.healthToday?.stepsToday).toBe(11450);
      expect(dash.healthToday?.restingHrBpm).toBe(53);
      expect(dash.recentWorkouts[0]?.name).toBe('Carrera');

      // 6. Disconnect clears connection
      const discRes = await ctx.app.request('/api/settings/google-health/disconnect', {
        method: 'POST',
        headers,
      });
      const discBody = (await discRes.json()) as { settings: SettingsDTO };
      expect(discBody.settings.googleHealthConnected).toBe(false);
      expect(seenUrls.some((u) => u.includes('pageToken=page2'))).toBe(true);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('protects POST /api/webhooks/health with rotated token and merges partial daily/weight updates idempotently', async () => {
    const ctx = createHealthTestContext();
    try {
      ctx.settings.update({ healthModuleEnabled: true });
      const cookie = await loginCookie(ctx);
      const authHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();

      // Without configured token -> 401
      const noTokRes = await ctx.app.request('/api/webhooks/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dateIso: todayIso, steps: 5000 }),
      });
      expect(noTokRes.status).toBe(401);

      // Rotate webhook token in settings
      const rotRes = await ctx.app.request('/api/settings/health-webhook/rotate', {
        method: 'POST',
        headers: authHeaders,
      });
      expect(rotRes.status).toBe(200);
      const { token } = (await rotRes.json()) as { token: string };
      expect(token.startsWith('petao_hc_')).toBe(true);

      // Invalid token -> 401
      const badTokRes = await ctx.app.request('/api/webhooks/health', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer wrong-token',
        },
        body: JSON.stringify({ dateIso: todayIso, steps: 5000 }),
      });
      expect(badTokRes.status).toBe(401);

      // Valid Bearer push (steps + sleep)
      const push1 = await ctx.app.request('/api/webhooks/health', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          dateIso: todayIso,
          steps: 8450,
          sleepMinutes: 440,
        }),
      });
      expect(push1.status).toBe(200);

      // Valid X-Traza-Token batch push (resting HR + weight, must keep steps & sleep from push1!)
      const push2 = await ctx.app.request('/api/webhooks/health', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Traza-Token': token,
        },
        body: JSON.stringify({
          days: [{ dateIso: todayIso, restingHrBpm: 55, weightKg: 79.1 }],
        }),
      });
      expect(push2.status).toBe(200);

      const overview = (await (
        await ctx.app.request('/api/fitness/overview', { headers: authHeaders })
      ).json()) as FitnessOverviewDTO;
      expect(overview.health.today.stepsToday).toBe(8450);
      expect(overview.health.today.sleepMinutesLastNight).toBe(440);
      expect(overview.health.today.restingHrBpm).toBe(55);
      expect(overview.summary.latestWeightKg).toBe(79.1);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('migrates legacy fitness_workouts table idempotently without losing existing workouts', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'traza-fitness-mig-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'legacy.db');
    const sqlite = new Database(dbPath);
    try {
      sqlite.exec(`
        CREATE TABLE fitness_routines (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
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
        INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, created_at, updated_at)
        VALUES ('Empuje A', '2026-11-30', 1764500000, 50, 1764500000, 1764500000);
      `);

      runMigrations(sqlite);
      runMigrations(sqlite);

      const cols = (
        sqlite.prepare('PRAGMA table_info(fitness_workouts)').all() as Array<{ name: string }>
      ).map((c) => c.name);
      expect(cols).toContain('exercise_type');
      expect(cols).toContain('calories_kcal');
      expect(cols).toContain('avg_hr_bpm');
      expect(cols).toContain('distance_meters');
      expect(cols).toContain('pace_sec_per_km');
      expect(cols).toContain('elevation_gain_meters');
      expect(cols).toContain('steps');
      expect(cols).toContain('active_zone_minutes');

      const row = sqlite
        .prepare('SELECT name, duration_minutes FROM fitness_workouts WHERE id = 1')
        .get() as { name: string; duration_minutes: number };
      expect(row).toEqual({ name: 'Empuje A', duration_minutes: 50 });
    } finally {
      sqlite.close();
    }
  });

  it('supports mode: full (3650d), bounds rollups by earliestStepDateIso, retries HTTP 429, and exposes health.availableYears', async () => {
    const todayIso = getTodayIsoMadrid();
    const earliestStepDateIso = '2024-02-15';
    const currentYear = Number(todayIso.slice(0, 4));
    const toDateObj = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return { year: y!, month: m!, day: d! };
    };
    const formatCivil = (d?: { year: number; month: number; day: number }) =>
      d
        ? `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`
        : '';

    let stepsCalls = 0;
    let stepsRateLimitedOnce = false;
    let sleepRateLimitedOnce = false;
    const totalCaloriesStarts: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes('/dataTypes/steps/dataPoints:dailyRollUp')) {
        stepsCalls += 1;
        if (!stepsRateLimitedOnce) {
          stepsRateLimitedOnce = true;
          return new Response(JSON.stringify({ error: { code: 429, message: 'Rate limited' } }), {
            status: 429,
            headers: { 'Retry-After': '1', 'Content-Type': 'application/json' },
          });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          range?: { start?: { date?: { year: number; month: number; day: number } }; end?: { date?: { year: number; month: number; day: number } } };
        };
        const chunkStart = formatCivil(body.range?.start?.date);
        const chunkEnd = formatCivil(body.range?.end?.date);
        const points =
          chunkStart <= earliestStepDateIso && chunkEnd > earliestStepDateIso
            ? [
                {
                  civilStartTime: { date: toDateObj(earliestStepDateIso) },
                  steps: { countSum: '10420' },
                },
              ]
            : [];
        return new Response(JSON.stringify({ rollupDataPoints: points }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/dataTypes/total-calories/dataPoints:dailyRollUp')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          range?: { start?: { date?: { year: number; month: number; day: number } } };
        };
        totalCaloriesStarts.push(formatCivil(body.range?.start?.date));
        return new Response(
          JSON.stringify({
            rollupDataPoints:
              totalCaloriesStarts.length === 1
                ? [
                    {
                      civilStartTime: { date: toDateObj(earliestStepDateIso) },
                      totalCalories: { calories: 2250 },
                    },
                  ]
                : [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/dataTypes/sleep/dataPoints:reconcile')) {
        if (!sleepRateLimitedOnce) {
          sleepRateLimitedOnce = true;
          return new Response(JSON.stringify({ error: { code: 429, message: 'Quota exceeded' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ dataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes(':reconcile')) {
        return new Response(JSON.stringify({ dataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('Not found', { status: 404 });
    };

    const ctx = createHealthTestContext(mockFetch);
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      ctx.settings.update({ healthModuleEnabled: true });
      ctx.settings.saveGoogleHealthTokens({
        accessToken: 'valid-access-token',
        refreshToken: 'valid-refresh-token',
        expiresAt: Date.now() + 3600_000,
      });

      const result = await ctx.googleHealth.syncGoogleHealth({ mode: 'full' });
      expect(result.daysUpdated).toBe(1);
      expect(stepsRateLimitedOnce).toBe(true);
      expect(sleepRateLimitedOnce).toBe(true);
      // 3650d / 90d = 41 chunks + 1 retry
      expect(stepsCalls).toBeGreaterThanOrEqual(41);
      // total-calories should start at earliestStepDateIso (2024-02-15), not 10 years ago
      expect(totalCaloriesStarts[0]).toBe(earliestStepDateIso);
      expect(totalCaloriesStarts.length).toBeLessThan(80);

      // Verify HTTP route accepts { mode: 'full' }
      const routeRes = await ctx.app.request('/api/sync/google-health', {
        method: 'POST',
        headers,
        body: JSON.stringify({ mode: 'full' }),
      });
      expect(routeRes.status).toBe(200);
      for (let i = 0; i < 40; i += 1) {
        const stRes = await ctx.app.request('/api/sync/status', { headers });
        const st = (await stRes.json()) as SyncStatusDTO;
        if (st.googleHealth?.status !== 'running') break;
        await new Promise((r) => setTimeout(r, 10));
      }

      const overviewRes = await ctx.app.request('/api/fitness/overview?year=2024', {
        headers,
      });
      expect(overviewRes.status).toBe(200);
      const overview = (await overviewRes.json()) as FitnessOverviewDTO;
      expect(overview.health.availableYears).toContain(2024);
      expect(overview.health.availableYears).toContain(currentYear);
      expect(overview.health.heatmapYear).toBe(2024);
      const feb15 = overview.health.stepsHeatmap365.find((c) => c.date === earliestStepDateIso);
      expect(feb15?.count).toBe(10420);
      expect(feb15?.level).toBe(4);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('links Google Health strength workouts with manual routine sessions in both directions and classifies heatmap activities', async () => {
    const todayIso = getTodayIsoMadrid();
    const yesterdayIso = shiftDateIso(todayIso, -1);
    const twoDaysAgoIso = shiftDateIso(todayIso, -2);

    const tsTodayStart = Math.floor(Date.parse(`${todayIso}T18:00:00Z`) / 1000);
    const tsTodayEnd = Math.floor(Date.parse(`${todayIso}T18:48:00Z`) / 1000);
    const tsYesterdayStart = Math.floor(Date.parse(`${yesterdayIso}T10:00:00Z`) / 1000);
    const tsYesterdayEnd = Math.floor(Date.parse(`${yesterdayIso}T10:50:00Z`) / 1000);
    const tsClimbStart = Math.floor(Date.parse(`${yesterdayIso}T17:00:00Z`) / 1000);
    const tsClimbEnd = Math.floor(Date.parse(`${yesterdayIso}T19:00:00Z`) / 1000);
    const tsWalkStart = Math.floor(Date.parse(`${twoDaysAgoIso}T08:00:00Z`) / 1000);
    const tsWalkEnd = Math.floor(Date.parse(`${twoDaysAgoIso}T08:30:00Z`) / 1000);

    const toDateObj = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return { year: y!, month: m!, day: d! };
    };

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/dataTypes/exercise/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/strength-today',
                exercise: {
                  exerciseType: 'STRENGTH_TRAINING',
                  displayName: 'Fuerza',
                  activeDuration: '2880s',
                  interval: {
                    startTime: new Date(tsTodayStart * 1000).toISOString(),
                    endTime: new Date(tsTodayEnd * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(todayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 390,
                    averageHeartRateBeatsPerMinute: 124,
                    activeZoneMinutes: 35,
                  },
                },
              },
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/strength-yesterday',
                exercise: {
                  exerciseType: 'STRENGTH_TRAINING',
                  displayName: 'Fuerza',
                  activeDuration: '3000s',
                  interval: {
                    startTime: new Date(tsYesterdayStart * 1000).toISOString(),
                    endTime: new Date(tsYesterdayEnd * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(yesterdayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 420,
                    averageHeartRateBeatsPerMinute: 128,
                  },
                },
              },
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/climb-yesterday',
                exercise: {
                  exerciseType: 'INDOOR_CLIMBING',
                  displayName: 'Escalada indoor',
                  activeDuration: '7200s',
                  interval: {
                    startTime: new Date(tsClimbStart * 1000).toISOString(),
                    endTime: new Date(tsClimbEnd * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(yesterdayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 680,
                    averageHeartRateBeatsPerMinute: 118,
                  },
                },
              },
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/walk-2d',
                exercise: {
                  exerciseType: 'WALKING',
                  displayName: 'Caminata',
                  activeDuration: '1800s',
                  interval: {
                    startTime: new Date(tsWalkStart * 1000).toISOString(),
                    endTime: new Date(tsWalkEnd * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(twoDaysAgoIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 165,
                    distanceMillimeters: 3100000,
                    activeZoneMinutes: 18,
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes(':reconcile')) {
        return new Response(JSON.stringify({ dataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const ctx = createHealthTestContext(mockFetch);
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      ctx.settings.update({ healthModuleEnabled: true });
      ctx.settings.saveGoogleHealthTokens({
        accessToken: 'valid-access-token',
        refreshToken: 'valid-refresh-token',
        expiresAt: Date.now() + 3600_000,
      });

      const exRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Sentadilla', muscleGroup: 'quads', equipment: 'barbell' }),
      });
      const ex = (await exRes.json()) as { id: number };

      // Case A: Manual workout created BEFORE Google Health sync (today, starting 10 min after watch start)
      const manualTodayRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Pierna',
          dateIso: todayIso,
          startedAt: tsTodayStart + 600,
          finishedAt: tsTodayEnd,
          sets: [{ exerciseId: ex.id, weightKg: 100, reps: 5 }],
        }),
      });
      expect(manualTodayRes.status).toBe(201);

      // Run Google Health sync -> links today's strength workout onto manual session, imports yesterday's strength, climb, and walk
      await ctx.googleHealth.syncGoogleHealth({ days: 7 });

      // Case B: Manual workout created AFTER Google Health sync (yesterday, ~15 min from yesterday's watch session)
      const manualYesterdayRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Torso',
          dateIso: yesterdayIso,
          startedAt: tsYesterdayStart + 900,
          finishedAt: tsYesterdayEnd,
          sets: [{ exerciseId: ex.id, weightKg: 90, reps: 6 }],
        }),
      });
      expect(manualYesterdayRes.status).toBe(201);

      // Re-sync Google Health -> must be idempotent and NOT create duplicates
      await ctx.googleHealth.syncGoogleHealth({ days: 7 });

      const overviewRes = await ctx.app.request('/api/fitness/overview', { headers });
      const overview = (await overviewRes.json()) as FitnessOverviewDTO;

      // Total workouts: Pierna (today), Torso (yesterday), Escalada indoor (yesterday), Caminata (2d ago) = 4
      expect(overview.recentWorkouts).toHaveLength(4);
      const pierna = overview.recentWorkouts.find((w) => w.name === 'Pierna')!;
      expect(pierna.source).toBe('manual');
      expect(pierna.linkedSource).toBe('google_health');
      expect(pierna.caloriesKcal).toBe(390);
      expect(pierna.avgHrBpm).toBe(124);
      expect(pierna.totalSets).toBe(1);

      const torso = overview.recentWorkouts.find((w) => w.name === 'Torso')!;
      expect(torso.linkedSource).toBe('google_health');
      expect(torso.caloriesKcal).toBe(420);
      expect(torso.avgHrBpm).toBe(128);

      // Verify heatmap activity breakdown
      const cellToday = overview.heatmap365.find((c) => c.date === todayIso)!;
      expect(cellToday.activities).toEqual([{ kind: 'strength', count: 1, minutes: expect.any(Number) }]);

      const cellYesterday = overview.heatmap365.find((c) => c.date === yesterdayIso)!;
      expect(cellYesterday.count).toBe(2);
      expect(cellYesterday.activities.map((a) => a.kind)).toEqual(['indoor_climbing', 'strength']);

      const cellWalk = overview.heatmap365.find((c) => c.date === twoDaysAgoIso)!;
      expect(cellWalk.activities).toEqual([{ kind: 'walking', count: 1, minutes: 30 }]);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('extracts longest sleep session timing when a nap is also present and preserves sleep timing on partial upserts', async () => {
    const todayIso = getTodayIsoMadrid();
    const yesterdayIso = shiftDateIso(todayIso, -1);

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/dataTypes/sleep/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              // Short nap first
              {
                sleep: {
                  interval: {
                    startTime: `${todayIso}T14:00:00Z`,
                    endTime: `${todayIso}T14:35:00Z`,
                  },
                  summary: { minutesAsleep: '35', minutesAwake: '0' },
                },
              },
              // Main night session second
              {
                sleep: {
                  interval: {
                    startTime: `${yesterdayIso}T21:45:00Z`,
                    endTime: `${todayIso}T05:15:00Z`,
                  },
                  summary: { minutesAsleep: '435', minutesAwake: '15' },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ dataPoints: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const ctx = createHealthTestContext(mockFetch);
    try {
      ctx.settings.saveGoogleHealthTokens({
        accessToken: 'valid-token',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });

      await ctx.googleHealth.syncGoogleHealth({ days: 3 });

      const log = ctx.googleHealth.listDailyLogs(10).find((l) => l.dateIso === todayIso)!;
      expect(log.sleepMinutes).toBe(470);
      expect(log.sleepSessions).toBe(2);
      expect(log.sleepStartAt?.startsWith(yesterdayIso)).toBe(true);
      expect(log.sleepEndAt?.startsWith(todayIso)).toBe(true);

      // Partial upsert (steps only) must preserve sleep timing and sessions
      ctx.googleHealth.upsertDailyLog({ dateIso: todayIso, steps: 9500 }, 'manual');
      const afterPartial = ctx.googleHealth.listDailyLogs(10).find((l) => l.dateIso === todayIso)!;
      expect(afterPartial.steps).toBe(9500);
      expect(afterPartial.sleepSessions).toBe(2);
      expect(afterPartial.sleepStartAt).toBe(log.sleepStartAt);
      expect(afterPartial.sleepEndAt).toBe(log.sleepEndAt);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('auto-vincula sesiones manuales de escalada con Google Health INDOOR_CLIMBING sin mezclar fuerza', async () => {
    const todayIso = getTodayIsoMadrid();
    const yesterdayIso = shiftDateIso(todayIso, -1);
    const tsTodayClimbStart = Math.floor(Date.parse(`${todayIso}T17:00:00Z`) / 1000);
    const tsTodayClimbEnd = Math.floor(Date.parse(`${todayIso}T18:20:00Z`) / 1000);
    const tsYesterdayClimbStart = Math.floor(Date.parse(`${yesterdayIso}T10:00:00Z`) / 1000);
    const tsYesterdayClimbEnd = Math.floor(Date.parse(`${yesterdayIso}T11:15:00Z`) / 1000);
    const toDateObj = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return { year: y!, month: m!, day: d! };
    };

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/dataTypes/exercise/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/climb-today',
                exercise: {
                  exerciseType: 'INDOOR_CLIMBING',
                  displayName: 'Escalada indoor',
                  activeDuration: '4800s',
                  interval: {
                    startTime: new Date(tsTodayClimbStart * 1000).toISOString(),
                    endTime: new Date(tsTodayClimbEnd * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(todayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 510,
                    averageHeartRateBeatsPerMinute: 136,
                    activeZoneMinutes: 54,
                  },
                },
              },
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/climb-yesterday',
                exercise: {
                  exerciseType: 'BOULDERING',
                  displayName: 'Búlder',
                  activeDuration: '4500s',
                  interval: {
                    startTime: new Date(tsYesterdayClimbStart * 1000).toISOString(),
                    endTime: new Date(tsYesterdayClimbEnd * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(yesterdayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 420,
                    averageHeartRateBeatsPerMinute: 129,
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ dataPoints: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const ctx = createHealthTestContext(mockFetch);
    try {
      ctx.settings.saveGoogleHealthTokens({
        accessToken: 'valid-token',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      // 1. Sesión manual de escalada creada ANTES del sync (mismo día aunque distinta hora -> fallback mismo día)
      const wTodayRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionKind: 'indoor_climbing',
          name: 'Tarde en Natural Climb',
          dateIso: todayIso,
          startedAt: tsTodayClimbStart + 14_400,
          finishedAt: tsTodayClimbStart + 14_520, // <5 min -> adopta duración del reloj
          climbingRoutes: [{ colors: ['yellow'], attempts: 1, isCompleted: true }],
        }),
      });
      expect(wTodayRes.status).toBe(201);

      // Sesión manual de fuerza el mismo día NO debe vincularse al entreno de escalada
      const exRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Press banca', muscleGroup: 'chest', equipment: 'barbell' }),
      });
      const ex = (await exRes.json()) as { id: number };
      await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Empuje',
          dateIso: todayIso,
          startedAt: tsTodayClimbStart,
          finishedAt: tsTodayClimbEnd,
          sets: [{ exerciseId: ex.id, weightKg: 80, reps: 8 }],
        }),
      });

      // Sync Google Health
      await ctx.googleHealth.syncGoogleHealth({ days: 5 });

      // 2. Sesión manual de escalada creada DESPUÉS del sync (ayer)
      const wYesterdayRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionKind: 'indoor_climbing',
          name: 'Bloque mañana',
          dateIso: yesterdayIso,
          startedAt: tsYesterdayClimbStart + 300,
          finishedAt: tsYesterdayClimbEnd,
          climbingRoutes: [{ colors: ['purple'], manualGrade: '6B+', attempts: 2, isCompleted: true }],
        }),
      });
      expect(wYesterdayRes.status).toBe(201);

      const overviewRes = await ctx.app.request('/api/fitness/overview', { headers });
      const overview = (await overviewRes.json()) as FitnessOverviewDTO;
      expect(overview.recentWorkouts).toHaveLength(3);

      const climbToday = overview.recentWorkouts.find((w) => w.name === 'Tarde en Natural Climb')!;
      expect(climbToday.linkedSource).toBe('google_health');
      expect(climbToday.caloriesKcal).toBe(510);
      expect(climbToday.avgHrBpm).toBe(136);
      expect(climbToday.durationMinutes).toBe(80);
      expect(climbToday.totalRoutes).toBe(1);

      const empuje = overview.recentWorkouts.find((w) => w.name === 'Empuje')!;
      expect(empuje.linkedSource).toBeNull();

      const climbYesterday = overview.recentWorkouts.find((w) => w.name === 'Bloque mañana')!;
      expect(climbYesterday.linkedSource).toBe('google_health');
      expect(climbYesterday.caloriesKcal).toBe(420);
      expect(climbYesterday.bestClimbingGrade).toBe('6B+');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('sincroniza SpO₂, frecuencia respiratoria y desviación térmica cutánea, y tolera 404 parciales', async () => {
    const todayIso = getTodayIsoMadrid();
    const yesterdayIso = shiftDateIso(todayIso, -1);
    const toDateObj = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return { year: y!, month: m!, day: d! };
    };

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/dataTypes/daily-oxygen-saturation/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                dailyOxygenSaturation: {
                  date: toDateObj(todayIso),
                  averagePercentage: 96.44,
                },
              },
              {
                dailyOxygenSaturation: {
                  date: toDateObj(yesterdayIso),
                  averagePercentage: 45, // fuera de rango [70, 100] -> ignorado
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dataTypes/daily-respiratory-rate/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                dailyRespiratoryRate: {
                  date: toDateObj(todayIso),
                  breathsPerMinute: 15.66,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dataTypes/daily-sleep-temperature-derivations/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                dailySleepTemperatureDerivations: {
                  date: toDateObj(todayIso),
                  nightlyTemperatureCelsius: 33.7544,
                  baselineTemperatureCelsius: 33.5445,
                  relativeNightlyStddev30dCelsius: 0.434,
                },
              },
              {
                dailySleepTemperatureDerivations: {
                  date: toDateObj(yesterdayIso),
                  nightlyTemperatureCelsius: 33.241,
                  baselineTemperatureCelsius: 33.4805,
                  relativeNightlyStddev30dCelsius: 0.4367,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes(':reconcile')) {
        return new Response(JSON.stringify({ dataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('Not found', { status: 404 });
    };

    const ctx = createHealthTestContext(mockFetch);
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      ctx.settings.saveGoogleHealthTokens({
        accessToken: 'valid-token',
        refreshToken: 'valid-refresh',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });

      const res = await ctx.googleHealth.syncGoogleHealth({ days: 3 });
      expect(res.warnings).toEqual([]);

      const overviewRes = await ctx.app.request('/api/fitness/overview', { headers });
      const overview = (await overviewRes.json()) as FitnessOverviewDTO;
      const todayLog = overview.health.logs.find((l) => l.dateIso === todayIso)!;
      const yestLog = overview.health.logs.find((l) => l.dateIso === yesterdayIso)!;

      expect(todayLog.spo2AvgPct).toBe(96.4);
      expect(todayLog.respiratoryRateBrpm).toBe(15.7);
      expect(todayLog.skinTempDeviationC).toBe(0.21);
      expect(yestLog.spo2AvgPct).toBeNull();
      expect(yestLog.skinTempDeviationC).toBe(-0.24);
    } finally {
      ctx.dbCtx.close();
    }

    // Verifica que la migración migration.skin_temp_reset_v1 es idempotente
    const migDir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-skin-mig-'));
    tempDirs.push(migDir);
    const migDb = new Database(path.join(migDir, 'test.db'));
    try {
      runMigrations(migDb);
      migDb.exec("DELETE FROM app_settings WHERE key = 'migration.skin_temp_reset_v1'");
      migDb.exec(
        "INSERT INTO health_daily_logs (date_iso, skin_temp_deviation_c, source, updated_at) VALUES ('2026-12-01', 0.48, 'google_health', 1000)"
      );
      runMigrations(migDb);
      const afterFirst = migDb
        .prepare("SELECT skin_temp_deviation_c FROM health_daily_logs WHERE date_iso = '2026-12-01'")
        .get() as { skin_temp_deviation_c: number | null };
      expect(afterFirst.skin_temp_deviation_c).toBeNull();

      // Segunda ejecución tras fijar nuevo valor: no debe volver a borrarlo
      migDb.exec("UPDATE health_daily_logs SET skin_temp_deviation_c = -0.18 WHERE date_iso = '2026-12-01'");
      runMigrations(migDb);
      const afterSecond = migDb
        .prepare("SELECT skin_temp_deviation_c FROM health_daily_logs WHERE date_iso = '2026-12-01'")
        .get() as { skin_temp_deviation_c: number | null };
      expect(afterSecond.skin_temp_deviation_c).toBe(-0.18);
    } finally {
      migDb.close();
    }

    // Caso 404/403 en métricas extra -> warning parcial sin abortar sync
    const partialFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/dataTypes/daily-oxygen-saturation/dataPoints:reconcile')) {
        return new Response('Not found', { status: 404 });
      }
      if (url.includes('/dataTypes/daily-respiratory-rate/dataPoints:reconcile')) {
        return new Response('Forbidden', { status: 403 });
      }
      if (url.includes(':reconcile')) {
        return new Response(JSON.stringify({ dataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const ctx2 = createHealthTestContext(partialFetch);
    try {
      ctx2.settings.saveGoogleHealthTokens({
        accessToken: 'valid-token',
        refreshToken: 'valid-refresh',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });
      const res2 = await ctx2.googleHealth.syncGoogleHealth({ days: 2 });
      expect(res2.warnings).toHaveLength(2);
      expect(res2.warnings.some((w) => w.includes('SpO₂'))).toBe(true);
      expect(res2.warnings.some((w) => w.includes('frecuencia respiratoria'))).toBe(true);
    } finally {
      ctx2.dbCtx.close();
    }
  });

  it('filters light auto-detected Google Health walks on sync while preserving daily steps/calories and qualifying walks', async () => {
    const todayIso = getTodayIsoMadrid();
    const yesterdayIso = shiftDateIso(todayIso, -1);
    const toDateObj = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return { year: y!, month: m!, day: d! };
    };
    const tsBase = Math.floor(Date.parse(`${todayIso}T09:00:00Z`) / 1000);
    const tsYest = Math.floor(Date.parse(`${yesterdayIso}T10:00:00Z`) / 1000);

    let phase: 1 | 2 = 1;

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/dataTypes/steps/dataPoints:dailyRollUp')) {
        return new Response(
          JSON.stringify({
            rollupDataPoints: [
              {
                civilStartTime: { date: toDateObj(todayIso) },
                steps: { countSum: '9200' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/dataTypes/active-energy-burned/dataPoints:dailyRollUp')) {
        return new Response(
          JSON.stringify({
            rollupDataPoints: [
              {
                civilStartTime: { date: toDateObj(todayIso) },
                activeEnergyBurned: { kcalSum: 280 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/dataTypes/exercise/dataPoints:reconcile')) {
        if (phase === 2) {
          // Resincronización donde una caminata previamente válida cae por debajo del umbral
          return new Response(
            JSON.stringify({
              dataPoints: [
                {
                  dataPointName: 'users/me/dataTypes/exercise/dataPoints/walk-brisk',
                  exercise: {
                    exerciseType: 'WALKING',
                    displayName: 'Caminata',
                    activeDuration: '1200s', // ahora 20 min -> se filtra y se elimina si no está vinculada
                    interval: {
                      startTime: new Date((tsYest + 10_000) * 1000).toISOString(),
                      endTime: new Date((tsYest + 11_200) * 1000).toISOString(),
                      civilStartTime: { date: toDateObj(yesterdayIso) },
                    },
                    metricsSummary: {
                      caloriesKcal: 90,
                      distanceMillimeters: 1800000,
                    },
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({
            dataPoints: [
              // 1. Filtrada: 20 min a ritmo normal
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/walk-short-20m',
                exercise: {
                  exerciseType: 'WALKING',
                  displayName: 'Caminata',
                  activeDuration: '1200s',
                  interval: {
                    startTime: new Date(tsBase * 1000).toISOString(),
                    endTime: new Date((tsBase + 1200) * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(todayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 95,
                    distanceMillimeters: 1500000,
                    averageHeartRateBeatsPerMinute: 96,
                    activeZoneMinutes: 4,
                  },
                },
              },
              // 2. Filtrada: 41 min pero muy lenta (986 m, 88 bpm, sin AZM)
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/walk-slow-41m',
                exercise: {
                  exerciseType: 'WALKING',
                  displayName: 'Caminata',
                  activeDuration: '2460s',
                  interval: {
                    startTime: new Date((tsBase + 3600) * 1000).toISOString(),
                    endTime: new Date((tsBase + 6060) * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(todayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 174,
                    distanceMillimeters: 986300,
                    averageHeartRateBeatsPerMinute: 88,
                  },
                },
              },
              // 3. Guardada: ritmo vivo <= 10:30 min/km (30 min, 3.1 km)
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/walk-brisk',
                exercise: {
                  exerciseType: 'WALKING',
                  displayName: 'Caminata',
                  activeDuration: '1800s',
                  interval: {
                    startTime: new Date((tsYest + 10_000) * 1000).toISOString(),
                    endTime: new Date((tsYest + 11_800) * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(yesterdayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 210,
                    distanceMillimeters: 3100000,
                  },
                },
              },
              // 4. Guardada: AZM >= 15 aunque el ritmo sea lento
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/walk-azm',
                exercise: {
                  exerciseType: 'WALKING',
                  displayName: 'Caminata',
                  activeDuration: '2100s',
                  interval: {
                    startTime: new Date((tsYest + 20_000) * 1000).toISOString(),
                    endTime: new Date((tsYest + 22_100) * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(yesterdayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 240,
                    distanceMillimeters: 2100000,
                    averageHeartRateBeatsPerMinute: 122,
                    activeZoneMinutes: 22,
                  },
                },
              },
              // 5. Guardada: volumen largo (>= 60 min)
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/walk-long-60m',
                exercise: {
                  exerciseType: 'WALKING',
                  displayName: 'Caminata',
                  activeDuration: '3600s',
                  interval: {
                    startTime: new Date((tsYest + 30_000) * 1000).toISOString(),
                    endTime: new Date((tsYest + 33_600) * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(yesterdayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 360,
                    distanceMillimeters: 3400000,
                    averageHeartRateBeatsPerMinute: 94,
                  },
                },
              },
              // 6. Guardada: distancia >= 5 km
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/walk-5km',
                exercise: {
                  exerciseType: 'WALKING',
                  displayName: 'Caminata',
                  activeDuration: '3300s',
                  interval: {
                    startTime: new Date((tsYest + 40_000) * 1000).toISOString(),
                    endTime: new Date((tsYest + 43_300) * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(yesterdayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 330,
                    distanceMillimeters: 5050000,
                    averageHeartRateBeatsPerMinute: 102,
                    activeZoneMinutes: 6,
                  },
                },
              },
              // 7. Guardada: desnivel >= 150 m
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/walk-elev',
                exercise: {
                  exerciseType: 'WALKING',
                  displayName: 'Caminata',
                  activeDuration: '2400s',
                  interval: {
                    startTime: new Date((tsYest + 50_000) * 1000).toISOString(),
                    endTime: new Date((tsYest + 52_400) * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(yesterdayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 260,
                    distanceMillimeters: 2000000,
                    elevationGainMillimeters: 165000,
                  },
                },
              },
              // 8. Guardada: POWER_WALKING explícita aunque dure 16 min
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/power-walk-16m',
                exercise: {
                  exerciseType: 'POWER_WALKING',
                  displayName: 'Caminata rápida',
                  activeDuration: '960s',
                  interval: {
                    startTime: new Date((tsBase + 9000) * 1000).toISOString(),
                    endTime: new Date((tsBase + 9960) * 1000).toISOString(),
                    civilStartTime: { date: toDateObj(todayIso) },
                  },
                  metricsSummary: {
                    caloriesKcal: 128,
                    distanceMillimeters: 1353600,
                    averageHeartRateBeatsPerMinute: 99,
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes(':reconcile')) {
        return new Response(JSON.stringify({ dataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const ctx = createHealthTestContext(mockFetch);
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      ctx.settings.saveGoogleHealthTokens({
        accessToken: 'valid-token',
        refreshToken: 'valid-refresh',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });

      const res1 = await ctx.googleHealth.syncGoogleHealth({ days: 3 });
      expect(res1.exercisesSynced).toBe(6);

      const syncStatusRes = await ctx.app.request('/api/sync/status', { headers });
      const syncStatus = (await syncStatusRes.json()) as SyncStatusDTO;
      expect(syncStatus.googleHealth.message).toContain('2 caminata(s) ligera(s) filtrada(s)');

      const overviewRes = await ctx.app.request('/api/fitness/overview', { headers });
      const overview = (await overviewRes.json()) as FitnessOverviewDTO;

      // Los pasos/calorías diarias no se ven afectados por el filtro de workouts
      expect(overview.health.today.stepsToday).toBe(9200);
      expect(overview.health.today.activeCaloriesToday).toBe(280);

      const extIds = new Set(overview.recentWorkouts.map((w) => w.externalId));
      expect(extIds.has('users/me/dataTypes/exercise/dataPoints/walk-short-20m')).toBe(false);
      expect(extIds.has('users/me/dataTypes/exercise/dataPoints/walk-slow-41m')).toBe(false);
      expect(extIds.has('users/me/dataTypes/exercise/dataPoints/walk-brisk')).toBe(true);
      expect(extIds.has('users/me/dataTypes/exercise/dataPoints/walk-azm')).toBe(true);
      expect(extIds.has('users/me/dataTypes/exercise/dataPoints/walk-long-60m')).toBe(true);
      expect(extIds.has('users/me/dataTypes/exercise/dataPoints/walk-5km')).toBe(true);
      expect(extIds.has('users/me/dataTypes/exercise/dataPoints/walk-elev')).toBe(true);
      expect(extIds.has('users/me/dataTypes/exercise/dataPoints/power-walk-16m')).toBe(true);

      // Fase 2: si walk-brisk pasa a ser < 30 min en resync, debe eliminarse de fitness_workouts
      phase = 2;
      const res2 = await ctx.googleHealth.syncGoogleHealth({ days: 3 });
      expect(res2.exercisesSynced).toBe(0);

      const overview2 = (await (
        await ctx.app.request('/api/fitness/overview', { headers })
      ).json()) as FitnessOverviewDTO;
      const extIds2 = new Set(overview2.recentWorkouts.map((w) => w.externalId));
      expect(extIds2.has('users/me/dataTypes/exercise/dataPoints/walk-brisk')).toBe(false);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('rejects OAuth callback without valid saved state and prevents ntfyToken leak to untrusted baseUrl', async () => {
    let tokenEndpointCalls = 0;
    const ntfyHeadersSeen: Array<Record<string, string>> = [];

    const ctx = createHealthTestContext(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://oauth2.googleapis.com')) {
        tokenEndpointCalls += 1;
        return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });
      }
      if (url.startsWith('https://ntfy.example.com') || url.startsWith('https://evil.example.com')) {
        ntfyHeadersSeen.push((init?.headers ?? {}) as Record<string, string>);
        return new Response('ok', { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    try {
      const cookie = await loginCookie(ctx);
      const headers = { 'Content-Type': 'application/json', Cookie: cookie };

      await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          googleHealthClientId: 'cid',
          googleHealthClientSecret: 'csec',
          ntfyBaseUrl: 'https://ntfy.example.com',
          ntfyTopic: 'petao-test',
          ntfyToken: 'super-secret-ntfy-token',
        }),
      });

      // Sin auth-url previo (savedState vacío) -> debe rechazar sin llamar a Google
      const noPending = await ctx.app.request('/api/health-sync/oauth/callback?code=evil&state=anything', {
        headers: { Cookie: cookie },
      });
      expect(noPending.status).toBe(302);
      expect(noPending.headers.get('location')).toContain('google_health_error=');
      expect(tokenEndpointCalls).toBe(0);

      // Con auth-url pendiente, state inválido o ausente -> debe rechazar
      const authRes = await ctx.app.request('/api/settings/google-health/auth-url', {
        method: 'POST',
        headers,
      });
      const { url } = (await authRes.json()) as { url: string };
      const validState = new URL(url).searchParams.get('state')!;

      const wrongState = await ctx.app.request('/api/health-sync/oauth/callback?code=evil&state=wrong-state', {
        headers: { Cookie: cookie },
      });
      expect(wrongState.status).toBe(302);
      expect(wrongState.headers.get('location')).toContain('google_health_error=');
      expect(tokenEndpointCalls).toBe(0);

      // Con state válido funciona 1 vez y consume el state
      const okCb = await ctx.app.request(
        `/api/health-sync/oauth/callback?code=good-code&state=${encodeURIComponent(validState)}`,
        { headers: { Cookie: cookie } }
      );
      expect(okCb.status).toBe(302);
      expect(okCb.headers.get('location')).toBe('/settings?google_health=connected');
      expect(tokenEndpointCalls).toBe(1);

      // Replay con el mismo state debe fallar
      const replayCb = await ctx.app.request(
        `/api/health-sync/oauth/callback?code=good-code&state=${encodeURIComponent(validState)}`,
        { headers: { Cookie: cookie } }
      );
      expect(replayCb.headers.get('location')).toContain('google_health_error=');
      expect(tokenEndpointCalls).toBe(1);

      // ntfy/test a la URL guardada sí envía Bearer; a otra URL sin token explícito NO envía el token guardado
      await ctx.app.request('/api/settings/ntfy/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      expect(ntfyHeadersSeen[0]?.Authorization).toBe('Bearer super-secret-ntfy-token');

      await ctx.app.request('/api/settings/ntfy/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({ ntfyBaseUrl: 'https://evil.example.com' }),
      });
      expect(ntfyHeadersSeen[1]?.Authorization).toBeUndefined();
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('refreshes token on 401 mid-sync, passes AbortSignal timeouts, and sorts same-day weights chronologically', async () => {
    const todayIso = getTodayIsoMadrid();
    let seenSignal = false;
    let refreshed = false;

    const ctx = createHealthTestContext(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (init?.signal) seenSignal = true;

      if (url === 'https://oauth2.googleapis.com/token') {
        refreshed = true;
        return new Response(
          JSON.stringify({ access_token: 'fresh-tok', refresh_token: 'ref-tok', expires_in: 3600 }),
          { status: 200 }
        );
      }

      const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (authHeader === 'Bearer stale-tok') {
        return new Response('unauthorized', { status: 401 });
      }

      if (url.includes('/dataTypes/weight/dataPoints:reconcile')) {
        // Devuelve el pesaje más reciente primero y el antiguo después para comprobar el sort cronológico
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                weight: {
                  weightGrams: 82400,
                  sampleTime: { physicalTime: `${todayIso}T20:00:00Z` },
                },
              },
              {
                weight: {
                  weightGrams: 80100,
                  sampleTime: { physicalTime: `${todayIso}T07:00:00Z` },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({}), { status: 200 });
    });

    try {
      ctx.settings.update({ googleHealthClientId: 'cid', googleHealthClientSecret: 'csec' });
      ctx.settings.saveGoogleHealthTokens({
        accessToken: 'stale-tok',
        refreshToken: 'ref-tok',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });

      const res = await ctx.googleHealth.syncGoogleHealth({ days: 1 });
      expect(refreshed).toBe(true);
      expect(seenSignal).toBe(true);
      expect(res.weightPoints).toBe(2);

      const row = ctx.dbCtx.sqlite
        .prepare(`SELECT weight_kg FROM body_metrics WHERE date_iso = ? AND source = 'google_health'`)
        .get(todayIso) as { weight_kg: number } | undefined;
      expect(row?.weight_kg).toBe(82.4);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('uses latest morning sleep end time (<= 14:00) for sleepEndAt while keeping main session sleepStartAt and ignoring afternoon naps', async () => {
    const todayIso = getTodayIsoMadrid();
    const civilDate = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return { year: y, month: m, day: d };
    };

    const ctx = createHealthTestContext(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/dataTypes/sleep/dataPoints:reconcile')) {
        // Return sessions out of chronological order: afternoon nap, second morning sleep, main overnight block
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                sleep: {
                  interval: {
                    startTime: `${todayIso}T15:00:00Z`,
                    endTime: `${todayIso}T15:45:00Z`,
                    civilStartTime: { date: civilDate(todayIso), time: { hours: 16, minutes: 0, seconds: 0 } },
                    civilEndTime: { date: civilDate(todayIso), time: { hours: 16, minutes: 45, seconds: 0 } },
                  },
                  summary: { minutesAsleep: 45, minutesAwake: 0 },
                },
              },
              {
                sleep: {
                  interval: {
                    startTime: `${todayIso}T08:30:00Z`,
                    endTime: `${todayIso}T11:00:00Z`,
                    civilStartTime: { date: civilDate(todayIso), time: { hours: 9, minutes: 30, seconds: 0 } },
                    civilEndTime: { date: civilDate(todayIso), time: { hours: 12, minutes: 0, seconds: 0 } },
                  },
                  summary: { minutesAsleep: 140, minutesAwake: 10 },
                },
              },
              {
                sleep: {
                  interval: {
                    startTime: `${todayIso}T01:00:00Z`,
                    endTime: `${todayIso}T08:00:00Z`,
                    civilStartTime: { date: civilDate(todayIso), time: { hours: 2, minutes: 0, seconds: 0 } },
                    civilEndTime: { date: civilDate(todayIso), time: { hours: 9, minutes: 0, seconds: 0 } },
                  },
                  summary: { minutesAsleep: 400, minutesAwake: 20 },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ dataPoints: [] }), { status: 200 });
    });

    try {
      ctx.settings.update({ googleHealthClientId: 'cid', googleHealthClientSecret: 'csec' });
      ctx.settings.saveGoogleHealthTokens({
        accessToken: 'valid-tok',
        refreshToken: 'ref-tok',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });

      await ctx.googleHealth.syncGoogleHealth({ days: 1 });

      const row = ctx.dbCtx.sqlite
        .prepare(
          `SELECT sleep_minutes, sleep_awake_minutes, sleep_sessions, sleep_start_at, sleep_end_at
           FROM health_daily_logs
           WHERE date_iso = ?`
        )
        .get(todayIso) as
        | {
            sleep_minutes: number | null;
            sleep_awake_minutes: number | null;
            sleep_sessions: number | null;
            sleep_start_at: string | null;
            sleep_end_at: string | null;
          }
        | undefined;

      expect(row?.sleep_minutes).toBe(585); // 400 + 140 + 45
      expect(row?.sleep_awake_minutes).toBe(30);
      expect(row?.sleep_sessions).toBe(3);
      expect(row?.sleep_start_at).toBe(`${todayIso}T02:00:00`);
      expect(row?.sleep_end_at).toBe(`${todayIso}T12:00:00`);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('supports mode=since_last syncing from the full calendar day of the last successful sync with fallbacks and route validation', async () => {
    const todayIso = getTodayIsoMadrid();
    const twoDaysAgoIso = shiftDateIso(todayIso, -2);
    const threeDaysAgoIso = shiftDateIso(todayIso, -3);
    const tomorrowIso = shiftDateIso(todayIso, 1);

    const toIsoDate = (raw: { year: number; month: number; day: number } | undefined): string => {
      if (!raw) return '';
      return `${String(raw.year).padStart(4, '0')}-${String(raw.month).padStart(2, '0')}-${String(raw.day).padStart(2, '0')}`;
    };

    const recordedStepRanges: Array<{ start: string; end: string }> = [];
    const ctx = createHealthTestContext(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/dataTypes/steps/dataPoints:dailyRollUp') && init?.body) {
        const parsed = JSON.parse(String(init.body)) as {
          range?: {
            start?: { date?: { year: number; month: number; day: number } };
            end?: { date?: { year: number; month: number; day: number } };
          };
        };
        recordedStepRanges.push({
          start: toIsoDate(parsed.range?.start?.date),
          end: toIsoDate(parsed.range?.end?.date),
        });
      }
      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ dataPoints: [] }), { status: 200 });
    });

    try {
      ctx.settings.update({ googleHealthClientId: 'cid', googleHealthClientSecret: 'csec' });
      ctx.settings.saveGoogleHealthTokens({
        accessToken: 'valid-tok',
        refreshToken: 'ref-tok',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      });

      // 1. Neither sync_runs nor health_daily_logs -> falls back to todayIso (1 day)
      await ctx.googleHealth.syncGoogleHealth({ mode: 'since_last' });
      expect(recordedStepRanges[0]).toEqual({ start: todayIso, end: tomorrowIso });

      // Clear sync_runs and test fallback to MAX(date_iso) from health_daily_logs with source='google_health'
      ctx.dbCtx.sqlite.prepare('DELETE FROM sync_runs').run();
      ctx.googleHealth.upsertDailyLog({ dateIso: threeDaysAgoIso, steps: 5000 }, 'google_health');
      ctx.googleHealth.upsertDailyLog({ dateIso: shiftDateIso(todayIso, -1), steps: 6000 }, 'manual');

      await ctx.googleHealth.syncGoogleHealth({ mode: 'since_last' });
      expect(recordedStepRanges[1]).toEqual({ start: threeDaysAgoIso, end: tomorrowIso });

      // 2. With a successful sync_run 2 days ago and a newer failed run today -> uses the successful run's calendar day
      ctx.dbCtx.sqlite.prepare('DELETE FROM sync_runs').run();
      const twoDaysAgoUnix = parseLocalDateTimeIsoToUnixInTz(`${twoDaysAgoIso}T14:35:00`)!;
      const todayUnix = parseLocalDateTimeIsoToUnixInTz(`${todayIso}T09:00:00`)!;
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO sync_runs (provider, status, processed, total, message, started_at, finished_at)
           VALUES ('google_health', 'success', 3, 3, 'OK', ?, ?)`
        )
        .run(twoDaysAgoUnix - 60, twoDaysAgoUnix);
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO sync_runs (provider, status, processed, total, message, started_at, finished_at)
           VALUES ('google_health', 'error', 0, NULL, 'Fallo temporal', ?, ?)`
        )
        .run(todayUnix - 30, todayUnix);

      await ctx.googleHealth.syncGoogleHealth({ mode: 'since_last' });
      expect(recordedStepRanges[2]).toEqual({ start: twoDaysAgoIso, end: tomorrowIso });

      // 3. POST /api/sync/google-health accepts { mode: 'since_last' }
      ctx.settings.update({ healthModuleEnabled: true });
      const cookie = await loginCookie(ctx);
      const res = await ctx.app.request('/api/sync/google-health', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'since_last' }),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ started: true });

      // Wait briefly for the background async sync triggered by the route to finish before closing DB
      for (let i = 0; i < 40; i += 1) {
        if (!ctx.syncState.isRunning('google_health')) break;
        await new Promise((r) => setTimeout(r, 15));
      }
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('defaults healthModuleEnabled to false on clean DB, toggles via PUT /api/settings, and auto-enables if legacy Google Health credentials exist', async () => {
    const cleanCtx = createHealthTestContext();
    try {
      expect(cleanCtx.settings.getPublicSettings().healthModuleEnabled).toBe(false);

      const cookie = await loginCookie(cleanCtx);
      const enableRes = await cleanCtx.app.request('/api/settings', {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ healthModuleEnabled: true }),
      });
      expect(enableRes.status).toBe(200);
      expect(((await enableRes.json()) as SettingsDTO).healthModuleEnabled).toBe(true);

      const disableRes = await cleanCtx.app.request('/api/settings', {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ healthModuleEnabled: false }),
      });
      expect(disableRes.status).toBe(200);
      expect(((await disableRes.json()) as SettingsDTO).healthModuleEnabled).toBe(false);
    } finally {
      cleanCtx.dbCtx.close();
    }

      const legacyCtx = createHealthTestContext();
    try {
      legacyCtx.settings.update({ googleHealthClientId: 'legacy-client-id' });
      expect(legacyCtx.settings.getPublicSettings().healthModuleEnabled).toBe(true);
    } finally {
      legacyCtx.dbCtx.close();
    }
  });

  it('preserves manual edits against Google Health sync, ignores midday naps for sleepEndAt, and rejects webhook/sync when healthModuleEnabled is false', async () => {
    const todayIso = getTodayIsoMadrid();
    const civilDate = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return { year: y, month: m, day: d };
    };

    const ctx = createHealthTestContext(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/dataTypes/sleep/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                sleep: {
                  interval: {
                    startTime: `${todayIso}T00:00:00Z`,
                    endTime: `${todayIso}T06:30:00Z`,
                    civilStartTime: { date: civilDate(todayIso), time: { hours: 1, minutes: 0, seconds: 0 } },
                    civilEndTime: { date: civilDate(todayIso), time: { hours: 7, minutes: 30, seconds: 0 } },
                  },
                  summary: { minutesAsleep: 390, minutesAwake: 10 },
                },
              },
              {
                // Siesta independiente > 3h después (13:20 -> 13:50): NO debe estirar sleepEndAt
                sleep: {
                  interval: {
                    startTime: `${todayIso}T12:20:00Z`,
                    endTime: `${todayIso}T12:50:00Z`,
                    civilStartTime: { date: civilDate(todayIso), time: { hours: 13, minutes: 20, seconds: 0 } },
                    civilEndTime: { date: civilDate(todayIso), time: { hours: 13, minutes: 50, seconds: 0 } },
                  },
                  summary: { minutesAsleep: 30, minutesAwake: 0 },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ dataPoints: [] }), { status: 200 });
    });

    try {
      const cookie = await loginCookie(ctx);
      const authHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };

      // 1. Con healthModuleEnabled = false, webhook (con token válido) y /api/sync/google-health devuelven 409
      const rotRes = await ctx.app.request('/api/settings/health-webhook/rotate', {
        method: 'POST',
        headers: authHeaders,
      });
      const { token } = (await rotRes.json()) as { token: string };
      ctx.settings.saveGoogleHealthTokens({ accessToken: 'tok', expiresAt: Date.now() + 3600_000 });
      ctx.settings.update({ healthModuleEnabled: false });

      const whRejected = await ctx.app.request('/api/webhooks/health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ dateIso: todayIso, steps: 5000 }),
      });
      expect(whRejected.status).toBe(409);

      const syncRejected = await ctx.app.request('/api/sync/google-health', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ days: 1 }),
      });
      expect(syncRejected.status).toBe(409);

      // 2. Activar módulo y guardar edición manual de sueño -> Google Health sync la preserva y no estira sleepEndAt por la siesta de las 13:50
      ctx.settings.update({
        healthModuleEnabled: true,
        googleHealthClientId: 'cid',
        googleHealthClientSecret: 'csec',
      });
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: todayIso,
          sleepMinutes: 460,
          sleepStartAt: `${todayIso}T00:15:00`,
          sleepEndAt: `${todayIso}T07:55:00`,
        },
        'manual'
      );

      await ctx.googleHealth.syncGoogleHealth({ days: 1 });
      const log = ctx.googleHealth.listDailyLogs(10).find((d) => d.dateIso === todayIso)!;
      expect(log.source).toBe('manual');
      expect(log.sleepMinutes).toBe(460);
      expect(log.sleepEndAt).toBe(`${todayIso}T07:55:00`);

      // En un día sin edición manual, la siesta >3h tampoco estira sleepEndAt
      ctx.dbCtx.sqlite.prepare('DELETE FROM health_daily_logs WHERE date_iso = ?').run(todayIso);
      await ctx.googleHealth.syncGoogleHealth({ days: 1 });
      const synced = ctx.googleHealth.listDailyLogs(10).find((d) => d.dateIso === todayIso)!;
      expect(synced.sleepEndAt).toBe(`${todayIso}T07:30:00`);
    } finally {
      ctx.dbCtx.close();
    }
  });
});
