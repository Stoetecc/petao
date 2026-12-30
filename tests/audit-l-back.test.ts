import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { loadConfig } from '../src/server/config.js';
import * as schema from '../src/server/db/schema.js';
import { runMigrations, ensureMuscleTaxonomyV2 } from '../src/server/db/migrate.js';
import { SyncStateManager } from '../src/server/services/sync-state.js';
import { NtfyService } from '../src/server/services/ntfy.js';
import { EpisodeMemoryService } from '../src/server/services/health-coach/memory.js';
import {
  buildCoachInput,
  buildCoachLlmDigest,
  buildCoachPresetsAnalytics,
  computeBodyPerimetersAndEnergy,
  daysBetweenInclusive,
  detectCoachSignals,
  type BodyMetricRow,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../src/server/services/analytics/index.js';
import { computeWeightEmaSeries } from '../src/shared/body-metrics.js';
import { computeClimbingRouteScore } from '../src/shared/climbing.js';
import { climbingRouteInputSchema } from '../src/shared/schemas.js';
import { getTodayIsoMadrid, shiftDateIso } from '../src/server/utils/time.js';
import type { LlmClient } from '../src/server/services/llm-client.js';
import type { BannerCardDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];
const openContexts: PetaoContext[] = [];
const openDbs: Database.Database[] = [];

function createTestContext(opts: { fetchImpl?: typeof fetch } = {}): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-l-back-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    fetchImpl: opts.fetchImpl,
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
  });
  openContexts.push(ctx);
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

function makeDailyRow(dateIso: string, overrides: Partial<HealthDailyRow> = {}): HealthDailyRow {
  return {
    dateIso,
    steps: null,
    distanceMeters: null,
    activeCaloriesKcal: null,
    totalCaloriesKcal: null,
    activeMinutes: null,
    sleepMinutes: null,
    sleepDeepMinutes: null,
    sleepRemMinutes: null,
    sleepLightMinutes: null,
    sleepAwakeMinutes: null,
    sleepStartAt: null,
    sleepEndAt: null,
    sleepSessions: null,
    restingHrBpm: null,
    hrvMs: null,
    ...overrides,
  };
}

function bannerAllCards(banner: { custom: BannerCardDTO[]; dynamic: BannerCardDTO[] }): BannerCardDTO[] {
  return [...banner.custom, ...banner.dynamic];
}

afterEach(() => {
  while (openContexts.length > 0) {
    try {
      openContexts.pop()!.dbCtx.sqlite.close();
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

describe('Auditoría L-BACK (#107)', () => {
  it('AUD-043/079: SyncStateManager recupera runs huérfanos en running y cierra run previo en startRun', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-sync-'));
    tempDirs.push(dir);
    const sqlite = new Database(path.join(dir, 'sync.db'));
    openDbs.push(sqlite);
    runMigrations(sqlite);

    sqlite
      .prepare(
        `INSERT INTO sync_runs (provider, status, processed, total, message, started_at)
         VALUES ('google_health', 'running', 2, 10, 'En curso...', 1700000000)`
      )
      .run();

    const db = drizzle(sqlite, { schema });
    const mgr = new SyncStateManager(db);
    const recovered = mgr.getStatus().googleHealth;
    expect(recovered.status).toBe('error');
    expect(recovered.message).toBe('Interrumpido por reinicio del servidor');
    expect(recovered.finishedAt).toBeTypeOf('number');

    mgr.startRun('google_health', 'Run 1', 5);
    const run1Row = sqlite
      .prepare("SELECT id FROM sync_runs WHERE message = 'Run 1' ORDER BY id DESC LIMIT 1")
      .get() as { id: number };
    mgr.startRun('google_health', 'Run 2', 8);

    const oldRow = sqlite
      .prepare('SELECT status, finished_at FROM sync_runs WHERE id = ?')
      .get(run1Row.id) as {
      status: string;
      finished_at: number | null;
    };
    expect(oldRow.status).toBe('error');
    expect(oldRow.finished_at).toBeTypeOf('number');
    expect(mgr.isRunning('google_health')).toBe(true);
    expect(mgr.getStatus().googleHealth.message).toBe('Run 2');
  });

  it('AUD-079: ensureMuscleTaxonomyV2 migra arms/legs, hip thrust y JSON corrupto sin fallar', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-mig-'));
    tempDirs.push(dir);
    const sqlite = new Database(path.join(dir, 'mig.db'));
    openDbs.push(sqlite);
    runMigrations(sqlite);

    sqlite.prepare("DELETE FROM app_settings WHERE key = 'migration.muscle_taxonomy_v2'").run();
    const now = Math.floor(Date.now() / 1000);
    sqlite
      .prepare(
        `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, archived, created_at, updated_at)
         VALUES
           ('Extension triceps legacy', 'extension triceps legacy', 'arms', '["arms", "legs"]', 'cable', 'weight', 0, ?, ?),
           ('Curl biceps legacy', 'curl biceps legacy', 'arms', 'not-valid-json', 'dumbbell', 'weight', 0, ?, ?),
           ('Peso muerto rumano legacy', 'peso muerto rumano legacy', 'legs', '["legs"]', 'barbell', 'weight', 0, ?, ?),
           ('Hip thrust legacy', 'hip thrust legacy', 'glutes', '[]', 'barbell', 'weight', 0, ?, ?)`
      )
      .run(now, now, now, now, now, now, now, now);

    ensureMuscleTaxonomyV2(sqlite);

    const rows = sqlite
      .prepare('SELECT norm_name, muscle_group, secondary_muscles_json FROM fitness_exercises')
      .all() as Array<{ norm_name: string; muscle_group: string; secondary_muscles_json: string }>;
    const byName = new Map(rows.map((r) => [r.norm_name, r]));

    expect(byName.get('extension triceps legacy')?.muscle_group).toBe('triceps');
    expect(byName.get('curl biceps legacy')?.muscle_group).toBe('biceps');
    expect(byName.get('peso muerto rumano legacy')?.muscle_group).toBe('hamstrings');
    expect(JSON.parse(byName.get('hip thrust legacy')!.secondary_muscles_json)).toEqual([
      'hamstrings',
    ]);
  });

  it('AUD-085: endpoints PATCH y DELETE de fitness devuelven 404 cuando el ID no existe', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    const patchTargets = [
      ['/api/fitness/exercises/99999', { name: 'Inexistente' }],
      ['/api/fitness/routines/99999', { name: 'Inexistente' }],
      ['/api/fitness/workouts/99999', { name: 'Inexistente' }],
    ] as const;

    for (const [url, body] of patchTargets) {
      const res = await ctx.app.request(url, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(body),
      });
      expect(res.status, `PATCH ${url} should return 404`).toBe(404);
    }

    const deleteTargets = [
      '/api/fitness/exercises/99999',
      '/api/fitness/routines/99999',
      '/api/fitness/workouts/99999',
      '/api/fitness/body-metrics/99999',
      '/api/fitness/health-logs/99999',
    ];
    for (const url of deleteTargets) {
      const res = await ctx.app.request(url, { method: 'DELETE', headers: { Cookie: cookie } });
      expect(res.status, `DELETE ${url} should return 404`).toBe(404);
    }
  });

  it('AUD-086: loadConfig valida PORT vacío o fuera de rango', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-cfg-'));
    tempDirs.push(dir);
    const prevPort = process.env.PORT;
    try {
      process.env.PORT = '   ';
      expect(loadConfig({ dataDir: dir }).port).toBe(4010);

      process.env.PORT = 'abc';
      expect(() => loadConfig({ dataDir: dir })).toThrow(/Puerto inválido/);

      process.env.PORT = '70000';
      expect(() => loadConfig({ dataDir: dir })).toThrow(/Puerto inválido/);
    } finally {
      if (prevPort === undefined) delete process.env.PORT;
      else process.env.PORT = prevPort;
    }
  });

  it('AUD-089: SettingsService update es atómico y googleHealthClientSecret: null limpia el secreto', async () => {
    const ctx = createTestContext();
    await ctx.settings.update({
      googleHealthClientId: 'cid-123',
      googleHealthClientSecret: 'secret-xyz',
    });
    expect(ctx.settings.getInternal().googleHealthClientSecret).toBe('secret-xyz');
    expect(ctx.settings.getPublicSettings().googleHealthClientSecretMasked).not.toBe('');

    await ctx.settings.update({
      googleHealthClientSecret: null,
    });
    expect(ctx.settings.getInternal().googleHealthClientSecret).toBe('');
    expect(ctx.settings.getPublicSettings().googleHealthClientSecretMasked).toBe('');
  });

  it('AUD-090/091/092: listExercises fallback, reactivación recomputa PRs y banner formatea assisted/custom_number/escalada', async () => {
    const ctx = createTestContext();
    await ctx.settings.update({
      fitnessBannerSlots: ['last_pr', 'climbing_summary', 'week_goal', 'streak'],
    });
    const todayIso = getTodayIsoMadrid();

    // AUD-090: ejercicio con equipment="barbell" pero series hechas en "cable" -> preferred cae a byEquipment[0]
    const createdCable = ctx.fitness.createExercise({
      name: 'Remo gironda prueba',
      muscleGroup: 'back',
      equipment: 'barbell',
      loadMode: 'weight',
    });
    ctx.fitness.createWorkout({
      dateIso: todayIso,
      startedAt: 1700000050,
      durationMinutes: 30,
      name: 'Sesión polea',
      sets: [
        {
          exerciseId: createdCable.id,
          equipment: 'cable',
          setType: 'normal',
          weightKg: 60,
          reps: 10,
          isCompleted: true,
        },
      ],
    });
    const listed = ctx.fitness.listExercises().find((e) => e.id === createdCable.id);
    expect(listed?.byEquipment[0]?.equipment).toBe('cable');
    expect(listed?.bestWeightKg).toBe(60);

    // AUD-092: reactivar ejercicio borrado con loadMode cambiado recomputa PRs sin inconsistencias
    const exA = ctx.fitness.createExercise({
      name: 'Dominada reactivable',
      muscleGroup: 'back',
      equipment: 'bodyweight',
      loadMode: 'assisted',
    });
    ctx.fitness.createWorkout({
      dateIso: todayIso,
      startedAt: 1700000100,
      durationMinutes: 45,
      name: 'Sesión espalda',
      sets: [
        {
          exerciseId: exA.id,
          equipment: 'machine',
          setType: 'normal',
          weightKg: 15,
          reps: 8,
          isCompleted: true,
        },
      ],
    });
    expect(ctx.fitness.deleteExercise(exA.id)).toBe(true);

    const reactivated = ctx.fitness.createExercise({
      name: 'Dominada reactivable',
      muscleGroup: 'back',
      equipment: 'machine',
      loadMode: 'weight',
    });
    expect(reactivated.id).toBe(exA.id);
    expect(reactivated.loadMode).toBe('weight');

    // AUD-091: banner last_pr con assisted, custom_number y climbing_summary convertido vía PATCH
    const exAssist = ctx.fitness.createExercise({
      name: 'Fondos asistidos banner',
      muscleGroup: 'triceps',
      equipment: 'machine',
      loadMode: 'assisted',
    });
    const exCustom = ctx.fitness.createExercise({
      name: 'Remo maquina niveles',
      muscleGroup: 'back',
      equipment: 'machine',
      loadMode: 'custom_number',
      loadUnit: 'niveles',
    });
    ctx.fitness.createWorkout({
      dateIso: shiftDateIso(todayIso, -2),
      startedAt: 1700000180,
      durationMinutes: 40,
      name: 'Asistido base',
      sets: [
        {
          exerciseId: exAssist.id,
          equipment: 'machine',
          setType: 'normal',
          weightKg: 10,
          reps: 8,
          isCompleted: true,
        },
      ],
    });
    ctx.fitness.createWorkout({
      dateIso: todayIso,
      startedAt: 1700000200,
      durationMinutes: 40,
      name: 'Asistido PR',
      sets: [
        {
          exerciseId: exAssist.id,
          equipment: 'machine',
          setType: 'normal',
          weightKg: 0,
          reps: 10,
          isCompleted: true,
        },
      ],
    });
    const bannerAssisted = ctx.fitnessBanner.getBanner(todayIso);
    const prCard1 = bannerAllCards(bannerAssisted).find((c) => c.id === 'last_pr');
    expect(String(prCard1?.value)).toContain('0 kg asist. × 10');

    ctx.fitness.createWorkout({
      dateIso: shiftDateIso(todayIso, -2),
      startedAt: 1700000250,
      durationMinutes: 40,
      name: 'Custom base',
      sets: [
        {
          exerciseId: exCustom.id,
          equipment: 'machine',
          setType: 'normal',
          weightKg: 5,
          reps: 10,
          isCompleted: true,
        },
      ],
    });
    ctx.fitness.createWorkout({
      dateIso: todayIso,
      startedAt: 1700000300,
      durationMinutes: 40,
      name: 'Custom PR',
      sets: [
        {
          exerciseId: exCustom.id,
          equipment: 'machine',
          setType: 'normal',
          weightKg: 7,
          reps: 12,
          isCompleted: true,
        },
      ],
    });
    const bannerCustom = ctx.fitnessBanner.getBanner(todayIso);
    const prCard2 = bannerAllCards(bannerCustom).find((c) => c.id === 'last_pr');
    expect(String(prCard2?.value)).toContain('7 niveles × 12');

    // Workout inicialmente sin escalada convertido añadiendo climbingRoutes en PATCH
    const gymWorkout = ctx.fitness.createWorkout({
      dateIso: todayIso,
      startedAt: 1700000400,
      durationMinutes: 50,
      name: 'Sesión mixta',
      sets: [],
    });
    ctx.fitness.updateWorkout(gymWorkout.id, {
      climbingRoutes: [{ colors: ['green'], attempts: 1, isCompleted: true }],
    });
    const bannerClimb = ctx.fitnessBanner.getBanner(todayIso);
    const climbCard = bannerAllCards(bannerClimb).find((c) => c.id === 'climbing_summary');
    expect(climbCard?.value).toBe(1);
  });

  it('AUD-093: daysBetweenInclusive invertido da 0 y sleepMinutes=0 se excluye de deuda de sueño (<3 noches -> null)', () => {
    expect(daysBetweenInclusive('2026-05-10', '2026-05-01')).toBe(0);

    const dailyLogs: HealthDailyRow[] = [
      makeDailyRow('2026-05-04', { sleepMinutes: 480 }),
      makeDailyRow('2026-05-05', { sleepMinutes: 0 }),
      makeDailyRow('2026-05-06', { sleepMinutes: 450 }),
      makeDailyRow('2026-05-07', { sleepMinutes: 0 }),
    ];

    const input = buildCoachInput({
      period: 'week',
      rangeStart: '2026-05-04',
      dailyLogs,
      workouts: [],
      bodyMetrics: [],
      goals: { sleepMinutes: 480, stepsWeekly: 56000 },
      todayIso: '2026-05-07',
    });

    expect(input.sleep.durationMin.current).toBe(465);
    const analytics = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-05-04',
      dailyLogs,
      workouts: [],
      bodyMetrics: [],
      goals: { sleepMinutes: 480, stepsWeekly: 56000 },
      todayIso: '2026-05-07',
    });
    // Solo hay 2 noches válidas (>0) en los últimos 7 días -> debt7dMin debe ser null
    expect(analytics.presets.sleepAutonomic.kpis.debt7dMin).toBeNull();
  });

  it('AUD-094/095/104: deltaRatioPct usa ratio sin redondear y buildCoachLlmDigest incluye v2 en body_energy y synergies', () => {
    const baseWorkouts: WorkoutLogRow[] = Array.from({ length: 14 }, (_, idx) => {
      const dateIso = shiftDateIso('2026-05-01', idx * 2);
      const isSecondHalf = idx >= 7;
      return {
        id: idx + 1,
        dateIso,
        startedAt: 1700000000 + idx * 86400,
        durationMinutes: 60,
        name: `W${idx}`,
        routineName: null,
        source: 'manual',
        exerciseType: 'WEIGHT_TRAINING',
        notes: null,
        preWorkout: false,
        linkedSource: null,
        avgHrBpm: null,
        maxHrBpm: null,
        caloriesKcal: 300,
        activeZoneMinutes: null,
        climbingRoutes: [],
        sets: [
          {
            exerciseId: 1,
            exerciseName: 'Press banca',
            muscleGroup: 'chest',
            equipment: 'barbell',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: isSecondHalf ? 85 : 70,
            reps: 5,
            rir: 2,
            isCompleted: true,
            isPr: false,
          },
        ],
      };
    });

    const dailyLogs: HealthDailyRow[] = Array.from({ length: 30 }, (_, i) =>
      makeDailyRow(shiftDateIso('2026-04-05', i), {
        steps: 7000 + (i % 5) * 1000,
        sleepMinutes: 410 + (i % 4) * 30,
        hrvMs: 45 + (i % 6) * 5,
        restingHrBpm: 54 + (i % 4),
        activeMinutes: 40 + (i % 3) * 20,
        activeCaloriesKcal: 400 + (i % 4) * 80,
      })
    );
    const bodyMetrics: BodyMetricRow[] = [
      { dateIso: '2026-04-05', weightKg: 78, bodyFatPct: 15, waistCm: 84 },
      { dateIso: '2026-05-27', weightKg: 76, bodyFatPct: 14, waistCm: 82 },
    ];

    const rel = computeBodyPerimetersAndEnergy({
      workouts: baseWorkouts,
      bodyMetrics,
      rangeEnd: '2026-05-27',
      emaWeightKg: 76.5,
      weeklyRateKg: -0.35,
      avgTotalCaloriesKcal: 2400,
    });
    expect(rel.relativeStrengthTop.length).toBeGreaterThan(0);
    const topItem = rel.relativeStrengthTop[0]!;
    // e1RM sube 70->85 (+21.43%) y peso EMA continuo (dt=52d) baja 78.0->76.0 => +24.6% fuerza relativa
    expect(topItem.deltaRatioPct).toBe(24.6);

    const commonParams = {
      period: 'month' as const,
      rangeStart: '2026-05-01',
      dailyLogs,
      workouts: baseWorkouts,
      bodyMetrics,
      goals: { sleepMinutes: 480, stepsWeekly: 56000, weightKg: 75 },
      todayIso: '2026-05-31',
    };
    const input = buildCoachInput(commonParams);
    const analytics = buildCoachPresetsAnalytics(commonParams);

    const bodyDigest = buildCoachLlmDigest({
      scope: 'body_energy',
      input,
      analytics,
    });
    expect((bodyDigest.payload as Record<string, unknown>).bodyPerimeters).toBeDefined();

    const synDigest = buildCoachLlmDigest({
      scope: 'synergies',
      input,
      analytics,
    });
    if (analytics.v2?.partialCorrelations?.length) {
      expect((synDigest.payload as Record<string, unknown>).partialCorrelations).toBeDefined();
    }
    if (analytics.v2?.interactionMatrices?.length) {
      expect((synDigest.payload as Record<string, unknown>).interactionMatrices).toBeDefined();
    }
  });

  it('AUD-096: NtfyService trunca emojis por codepoints sin partir surrogate pairs y rechaza topics inválidos', async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const ctx = createTestContext();
    await ctx.settings.update({
      ntfyBaseUrl: 'https://ntfy.example.com',
      ntfyTopic: 'petao-test',
    });

    const ntfy = new NtfyService(ctx.settings, async (_url, init) => {
      sentBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(JSON.stringify({ id: '1' }), { status: 200 });
    });

    const emojiTitle = '💪'.repeat(200);
    await ntfy.send({ title: emojiTitle, message: '🔥'.repeat(4000) });
    const sent = sentBodies[0]!;
    expect(Array.from(String(sent.title)).length).toBe(160);
    expect(Array.from(String(sent.message)).length).toBe(3500);
    expect(String(sent.title)).not.toMatch(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
    );

    await expect(ntfy.send({ title: 'x', message: 'y', topicOverride: 'bad topic' })).rejects.toThrow(
      /espacios ni barras internas/
    );
    await expect(ntfy.send({ title: 'x', message: 'y', topicOverride: 'a/b' })).rejects.toThrow(
      /espacios ni barras internas/
    );
  });

  it('AUD-097/099: Google Health excluye OUT_OF_BED, fallback activeDuration=0s, extrae temp celsius y conserva día con 0 pasos en rollupStartIso', async () => {
    const totalCaloriesStarts: string[] = [];
    const todayIso = getTodayIsoMadrid();
    const ydayIso = shiftDateIso(todayIso, -1);
    const twoDaysAgoIso = shiftDateIso(todayIso, -2);
    const zeroStepDateIso = shiftDateIso(todayIso, -120);
    const nonzeroStepDateIso = shiftDateIso(todayIso, -10);
    const toDate = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number);
      return { year: y!, month: m!, day: d! };
    };
    const fmtCivil = (d?: { year?: number; month?: number; day?: number }) =>
      d?.year && d?.month && d?.day
        ? `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`
        : '';

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/dataTypes/steps/dataPoints:dailyRollUp')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          range?: { start?: { date?: { year: number; month: number; day: number } }; end?: { date?: { year: number; month: number; day: number } } };
        };
        const chunkStart = fmtCivil(body.range?.start?.date);
        const chunkEnd = fmtCivil(body.range?.end?.date);
        const rollupDataPoints: Array<Record<string, unknown>> = [];
        if (chunkStart <= zeroStepDateIso && chunkEnd > zeroStepDateIso) {
          rollupDataPoints.push({
            civilStartTime: { date: toDate(zeroStepDateIso) },
            steps: { countSum: '0' },
          });
        }
        if (chunkStart <= nonzeroStepDateIso && chunkEnd > nonzeroStepDateIso) {
          rollupDataPoints.push({
            civilStartTime: { date: toDate(nonzeroStepDateIso) },
            steps: { countSum: '5000' },
          });
        }
        return new Response(JSON.stringify({ rollupDataPoints }), { status: 200 });
      }
      if (url.includes('/dataTypes/total-calories/dataPoints:dailyRollUp')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          range?: { start?: { date?: { year: number; month: number; day: number } } };
        };
        totalCaloriesStarts.push(fmtCivil(body.range?.start?.date));
        return new Response(JSON.stringify({ rollupDataPoints: [] }), { status: 200 });
      }
      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), { status: 200 });
      }
      if (url.includes('dataTypes/sleep/dataPoints')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                sleep: {
                  interval: {
                    startTime: `${twoDaysAgoIso}T23:00:00+02:00`,
                    endTime: `${ydayIso}T07:00:00+02:00`,
                    civilEndTime: { date: toDate(ydayIso) },
                  },
                  stages: [
                    {
                      type: 'DEEP',
                      startTime: `${twoDaysAgoIso}T23:00:00+02:00`,
                      endTime: `${ydayIso}T01:00:00+02:00`,
                    },
                    {
                      type: 'OUT_OF_BED',
                      startTime: `${ydayIso}T01:00:00+02:00`,
                      endTime: `${ydayIso}T02:00:00+02:00`,
                    },
                    {
                      type: 'LIGHT',
                      startTime: `${ydayIso}T02:00:00+02:00`,
                      endTime: `${ydayIso}T05:00:00+02:00`,
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('dataTypes/exercise/dataPoints')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                dataPointName: 'ex-0s',
                exercise: {
                  displayName: 'Carrera prueba',
                  exerciseType: 'RUNNING',
                  activeDuration: '0s',
                  interval: {
                    startTime: `${ydayIso}T10:00:00+02:00`,
                    endTime: `${ydayIso}T10:45:00+02:00`,
                  },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('daily-sleep-temperature-derivations')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                dailySleepTemperatureDerivations: {
                  date: toDate(ydayIso),
                  nestedPayload: {
                    baselineRelativeTemperature: { celsius: -0.35 },
                  },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ dataPoints: [] }), { status: 200 });
    };

    const ctx = createTestContext({ fetchImpl: mockFetch });
    const tomorrowExp = Math.floor(Date.now() / 1000) + 7200;
    await ctx.settings.update({
      googleHealthClientId: 'cid',
      googleHealthClientSecret: 'csec',
    });
    await ctx.settings.saveGoogleHealthTokens({
      accessToken: 'acc',
      refreshToken: 'ref',
      expiresAt: tomorrowExp,
    });

    await ctx.googleHealth.syncGoogleHealth({ days: 150 });

    const ydayRow = ctx.googleHealth.listDailyLogs(200).find((l) => l.dateIso === ydayIso);
    expect(ydayRow?.sleepDeepMinutes).toBe(120);
    expect(ydayRow?.sleepLightMinutes).toBe(180);
    expect(ydayRow?.sleepMinutes).toBe(300);
    expect(ydayRow?.skinTempDeviationC).toBeCloseTo(-0.35, 2);

    const workoutRow = ctx.dbCtx.sqlite
      .prepare("SELECT duration_minutes FROM fitness_workouts WHERE external_id = 'ex-0s'")
      .get() as { duration_minutes: number } | undefined;
    expect(workoutRow?.duration_minutes).toBe(45);

    expect(totalCaloriesStarts[0]).toBe(zeroStepDateIso);
  });

  it('AUD-098: EMA tolera alpha no finito / fechas duplicadas y climbing rechaza/normaliza colores repetidos', () => {
    const ema = computeWeightEmaSeries(
      [
        { dateIso: '2026-05-01', weightKg: 80 },
        { dateIso: '2026-05-01', weightKg: 79 },
        { dateIso: '2026-05-02', weightKg: 78 },
      ],
      Number.NaN
    );
    expect(ema).toHaveLength(2);
    expect(ema[0]?.rawWeightKg).toBe(79);
    expect(ema[1]?.emaWeightKg).toBe(78.8);

    expect(computeClimbingRouteScore(['blue', 'blue'], null)).toBe(25);
    const parsedDup = climbingRouteInputSchema.safeParse({
      colors: ['blue', 'blue'],
      attempts: 1,
      isCompleted: true,
    });
    expect(parsedDup.success).toBe(false);
  });

  it('AUD-105: detectCoachSignals (body_trend_divergence), EpisodeMemoryService y filtros /health-coach/runs & /health-logs', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const todayIso = getTodayIsoMadrid();

    const dailyLogs: HealthDailyRow[] = [
      makeDailyRow(shiftDateIso(todayIso, -7), { sleepMinutes: 460, hrvMs: 55 }),
      makeDailyRow(todayIso, { sleepMinutes: 460, hrvMs: 55 }),
    ];
    const bodyMetrics: BodyMetricRow[] = [
      { dateIso: shiftDateIso(todayIso, -14), weightKg: 76, bodyFatPct: null },
      { dateIso: shiftDateIso(todayIso, -7), weightKg: 77, bodyFatPct: null },
      { dateIso: todayIso, weightKg: 78.5, bodyFatPct: null },
    ];
    const params = {
      period: 'week' as const,
      rangeStart: todayIso,
      dailyLogs,
      workouts: [],
      bodyMetrics,
      goals: { sleepMinutes: 480, stepsWeekly: 56000, weightKg: 74 },
      todayIso,
    };
    const input = buildCoachInput(params);
    const analytics = buildCoachPresetsAnalytics(params);
    const signals = detectCoachSignals({
      input,
      assimilation: analytics.presets.assimilation,
      sleepAutonomic: analytics.presets.sleepAutonomic,
      strengthVolume: analytics.presets.strengthVolume,
      bodyEnergy: analytics.presets.bodyEnergy,
      conditioned: analytics.presets.synergies.conditioned,
    });
    expect(signals.some((s) => s.kind === 'body_trend_divergence')).toBe(true);

    const mockLlm = {
      embed: vi.fn(async (_m: string, texts: string[]) => texts.map(() => [0.6, 0.8])),
    } as unknown as LlmClient;
    const memory = new EpisodeMemoryService(ctx.dbCtx.sqlite, mockLlm, () => 'nomic-embed');
    const syncRes = await memory.syncIndex({ dailyLogs, workouts: [], rangeEnd: todayIso });
    expect(syncRes.indexed).toBeGreaterThan(0);
    const hits = await memory.searchSimilar('progreso de peso', { limit: 3 });
    expect(hits.length).toBeGreaterThan(0);

    ctx.googleHealth.upsertDailyLog({ dateIso: todayIso, steps: 6000 }, 'manual');
    ctx.googleHealth.upsertDailyLog({ dateIso: shiftDateIso(todayIso, -1), steps: 7000 }, 'manual');
    const hlRes = await ctx.app.request('/api/fitness/health-logs?limit=1', {
      headers: { Cookie: cookie },
    });
    expect(hlRes.status).toBe(200);
    const hlData = (await hlRes.json()) as { items: unknown[] };
    expect(hlData.items).toHaveLength(1);

    const runsBadPeriod = await ctx.app.request('/api/health-coach/runs?period=year', {
      headers: { Cookie: cookie },
    });
    expect(runsBadPeriod.status).toBe(400);

    const runsOk = await ctx.app.request('/api/health-coach/runs?period=week&primary=1&limit=5', {
      headers: { Cookie: cookie },
    });
    expect(runsOk.status).toBe(200);
  });
});
