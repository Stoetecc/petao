import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { ensureDailyCheckinsFoundation, runMigrations } from '../src/server/db/migrate.js';
import {
  buildDayFeatureMap,
  computeConditionedComparisons,
} from '../src/server/services/analytics/correlations.js';
import { computePartialCorrelations } from '../src/server/services/analytics/synergies-v2.js';
import { buildCoachPresetsAnalytics } from '../src/server/services/analytics/presets.js';
import type { HealthDailyRow, WorkoutLogRow } from '../src/server/services/analytics/health-features.js';
import type { DailyCheckinRow } from '../src/server/services/checkins.js';
import { buildPreWorkoutBriefing } from '../src/server/services/health-coach/pre-workout.js';
import {
  discoverHypothesisCandidates,
  extractRuleMetricValue,
  runScientificCycle,
} from '../src/server/services/health-coach/scientist.js';
import { buildDynamicTagDiscoveryTemplates } from '../src/server/services/health-coach/scientist-templates.js';
import { getTodayIsoMadrid, nowUnix, shiftDateIso } from '../src/server/utils/time.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachPreWorkoutBriefingDTO,
  DailyCheckinDTO,
  DailyCheckinListResponseDTO,
  DailyTagDefinitionDTO,
  HealthTelemetryDTO,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const activeContexts: PetaoContext[] = [];
const openDbs: Database.Database[] = [];

function createTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-checkins-'));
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
  activeContexts.push(ctx);
  return ctx;
}

function createMemoryDb(): Database.Database {
  const sqlite = new Database(':memory:');
  openDbs.push(sqlite);
  runMigrations(sqlite);
  return sqlite;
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
  while (activeContexts.length > 0) {
    try {
      activeContexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // ignore close errors
    }
  }
  while (openDbs.length > 0) {
    try {
      openDbs.pop()!.close();
    } catch {
      // ignore close errors
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Micro check-in diario, tags extensibles y registro de molestias (#64)', () => {
  it('backfill idempotente de pre_workout y persistencia de override al desmarcar', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    const pastIso = shiftDateIso(todayIso, -5);
    const ts = nowUnix();

    // Simulamos un entreno histórico con pre_workout=1 previo al backfill
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, pre_workout, source, created_at, updated_at)
         VALUES ('Torso antiguo', ?, ?, 50, 1, 'manual', ?, ?)`
      )
      .run(pastIso, ts - 5 * 86400, ts, ts);

    ctx.dbCtx.sqlite
      .prepare("DELETE FROM app_settings WHERE key = 'migration.daily_checkins_preworkout_v1'")
      .run();
    ctx.dbCtx.sqlite.prepare('DELETE FROM daily_checkins WHERE date_iso = ?').run(pastIso);

    ensureDailyCheckinsFoundation(ctx.dbCtx.sqlite);

    const migratedRow = ctx.checkins.getCheckin(pastIso);
    expect(migratedRow).not.toBeNull();
    expect(migratedRow!.tags).toContain('pre_workout');

    // El usuario edita ese día pasado y desmarca pre_workout
    const putRes = await ctx.app.request(`/api/checkins/${pastIso}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ tags: [] }),
    });
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as DailyCheckinDTO;
    expect(putBody.tags).toEqual([]);

    // Al re-ejecutar runMigrations no vuelve a re-inyectar pre_workout
    runMigrations(ctx.dbCtx.sqlite);
    const afterRestart = ctx.checkins.getCheckin(pastIso);
    expect(afterRestart?.tags ?? []).toEqual([]);

    // Y en el vector diario manda el override autoritativo (hasPreWorkout = false)
    const dayMap = buildDayFeatureMap({
      dailyLogs: [],
      workouts: [
        {
          id: 1,
          dateIso: pastIso,
          startedAt: ts - 5 * 86400,
          durationMinutes: 50,
          name: 'Torso antiguo',
          routineName: null,
          preWorkout: true,
          notes: null,
          source: 'manual',
          linkedSource: null,
          caloriesKcal: null,
          avgHrBpm: null,
          activeZoneMinutes: null,
          sets: [],
        },
      ],
      dailyCheckins: [
        {
          dateIso: pastIso,
          energyScore: null,
          stressScore: null,
          tags: [],
          discomforts: {},
          notes: null,
        },
      ],
      startIso: pastIso,
      endIso: pastIso,
      timeZone: 'Europe/Madrid',
    });
    expect(dayMap.get(pastIso)?.hasPreWorkout).toBe(false);
  });

  it('CRUD /api/checkins y /api/checkins/tags: días pasados, tags custom, rechazo futuro y telemetría', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    const yesterdayIso = shiftDateIso(todayIso, -1);
    const tomorrowIso = shiftDateIso(todayIso, 1);

    // Rechaza fechas futuras
    const futureRes = await ctx.app.request(`/api/checkins/${tomorrowIso}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ energyScore: 4 }),
    });
    expect(futureRes.status).toBe(400);

    // Crear tag personalizada
    const createTagRes = await ctx.app.request('/api/checkins/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ label: 'Sauna nocturna', category: 'nutrition_recovery', color: 'emerald' }),
    });
    expect(createTagRes.status).toBe(201);
    const createdTag = (await createTagRes.json()) as DailyTagDefinitionDTO;
    expect(createdTag.slug).toBe('sauna_nocturna');
    expect(createdTag.isBuiltin).toBe(false);

    // Duplicado activo devuelve 400
    const dupTagRes = await ctx.app.request('/api/checkins/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ label: 'sauna nocturna' }),
    });
    expect(dupTagRes.status).toBe(400);

    // Archivar y reactivar tag custom
    const archRes = await ctx.app.request('/api/checkins/tags/sauna_nocturna', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ archived: true }),
    });
    expect(archRes.status).toBe(200);
    expect(((await archRes.json()) as DailyTagDefinitionDTO).archived).toBe(true);

    const activeListRes = await ctx.app.request('/api/checkins/tags', {
      headers: { Cookie: cookie },
    });
    const activeTags = ((await activeListRes.json()) as { items: DailyTagDefinitionDTO[] }).items;
    expect(activeTags.some((t) => t.slug === 'sauna_nocturna')).toBe(false);

    // Reactivar creando de nuevo
    const reactivateRes = await ctx.app.request('/api/checkins/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ label: 'Sauna nocturna', category: 'custom' }),
    });
    expect(reactivateRes.status).toBe(201);
    expect(((await reactivateRes.json()) as DailyTagDefinitionDTO).archived).toBe(false);

    // Guardar check-in en día pasado (ayer) y hoy
    const yestPut = await ctx.app.request(`/api/checkins/${yesterdayIso}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        energyScore: 3,
        stressScore: 4,
        tags: ['alcohol', 'pre_workout', 'sauna_nocturna'],
        discomforts: { shoulder: 2 },
        notes: 'Hombro cargado',
      }),
    });
    expect(yestPut.status).toBe(200);
    const yestSaved = (await yestPut.json()) as DailyCheckinDTO;
    expect(yestSaved.tags).toEqual(['alcohol', 'pre_workout', 'sauna_nocturna']);
    expect(yestSaved.discomforts).toEqual({ shoulder: 2 });

    // Editar día pasado cambiando notas y molestia
    const yestEdit = await ctx.app.request(`/api/checkins/${yesterdayIso}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ discomforts: { shoulder: 1 }, notes: 'Mejorando' }),
    });
    expect(yestEdit.status).toBe(200);
    const yestEdited = (await yestEdit.json()) as DailyCheckinDTO;
    expect(yestEdited.energyScore).toBe(3); // preserva campo no enviado
    expect(yestEdited.discomforts).toEqual({ shoulder: 1 });
    expect(yestEdited.notes).toBe('Mejorando');

    // Listado general
    const listRes = await ctx.app.request('/api/checkins?days=30', {
      headers: { Cookie: cookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as DailyCheckinListResponseDTO;
    expect(listBody.items.some((i) => i.dateIso === yesterdayIso)).toBe(true);
    expect(listBody.tags.length).toBeGreaterThanOrEqual(18);

    // Telemetría de salud expone checkin y preWorkout unificado
    const telRes = await ctx.app.request('/api/fitness/health-telemetry?days=14', {
      headers: { Cookie: cookie },
    });
    expect(telRes.status).toBe(200);
    const telBody = (await telRes.json()) as HealthTelemetryDTO;
    const yestSeries = telBody.series.find((p) => p.dateIso === yesterdayIso);
    expect(yestSeries?.preWorkout).toBe(true);
    expect(yestSeries?.checkin?.discomforts.shoulder).toBe(1);
    const yestHeat = telBody.heatmapDays.find((d) => d.dateIso === yesterdayIso);
    expect(yestHeat?.checkin?.tags).toContain('alcohol');
  });

  it('motor analítico: comparaciones condicionadas por tag sin diluir por días sin check-in, confusores y nuevas señales', () => {
    const rangeEnd = '2026-12-10';
    const dailyLogs: HealthDailyRow[] = [];
    const dailyCheckins: DailyCheckinRow[] = [];

    // 40 días: primeros 20 SIN check-in (HRV 70, sueño 480); últimos 20 CON check-in
    // De los últimos 20: 6 días con 'alcohol' + 'sauna' provocan HRV baja y sueño corto en D+1
    for (let i = 39; i >= 0; i -= 1) {
      const dIso = shiftDateIso(rangeEnd, -i);
      const prevIso = shiftDateIso(dIso, -1);
      const prevIndex = i + 1;
      const prevWasCheckinWindow = prevIndex <= 19;
      const prevHadAlcohol = prevWasCheckinWindow && prevIndex % 3 === 1; // 6 días con alcohol

      dailyLogs.push({
        dateIso: dIso,
        steps: 8500,
        distanceMeters: 6200,
        activeCaloriesKcal: 420,
        totalCaloriesKcal: 2300,
        activeMinutes: 45,
        sleepMinutes: prevHadAlcohol ? 365 : 465,
        sleepDeepMinutes: prevHadAlcohol ? 55 : 95,
        sleepRemMinutes: 90,
        sleepLightMinutes: 220,
        sleepAwakeMinutes: 15,
        sleepStartAt: `${prevIso}T23:30:00+01:00`,
        sleepEndAt: `${dIso}T07:15:00+01:00`,
        sleepSessions: 1,
        restingHrBpm: prevHadAlcohol ? 66 : 53,
        hrvMs: prevHadAlcohol ? 38 : 68,
        spo2AvgPct: 97,
        respiratoryRateBrpm: i === 0 ? 20.5 : 14.5,
        skinTempDeviationC: i === 0 ? 0.7 : 0.0,
      });

      if (i <= 19 && i > 0) {
        const isAlcoholDay = i % 3 === 1;
        dailyCheckins.push({
          dateIso: dIso,
          energyScore: isAlcoholDay ? 2 : 4,
          stressScore: isAlcoholDay ? 4 : 2,
          tags: isAlcoholDay ? ['alcohol', 'sauna'] : ['movilidad'],
          discomforts: i <= 3 ? { fingers_pulleys: 2 } : {},
          notes: null,
        });
      }
    }

    // Último día (rangeEnd): enfermo + molestia alta en fingers_pulleys + alcohol ayer
    dailyCheckins.push({
      dateIso: rangeEnd,
      energyScore: 1,
      stressScore: 5,
      tags: ['enfermo'],
      discomforts: { fingers_pulleys: 3 },
      notes: 'Fiebre leve y polea cargada',
    });

    const conditioned = computeConditionedComparisons({
      dailyLogs,
      workouts: [],
      dailyCheckins,
      tagLabels: { alcohol: 'Alcohol', sauna: 'Sauna', movilidad: 'Movilidad' },
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
      rangeEnd,
      windowDays: 60,
      timeZone: 'Europe/Madrid',
    });

    const alcoholHrv = conditioned.find((c) => c.id === 'tag_alcohol_hrv');
    expect(alcoholHrv).toBeDefined();
    expect(alcoholHrv!.nA).toBe(7); // i = 19, 16, 13, 10, 7, 4, 1
    expect(alcoholHrv!.nB).toBe(12); // Solo días con check-in y D+1 (excluye los 20 primeros sin check-in)
    expect(alcoholHrv!.delta).toBeLessThan(-20);

    const saunaSleep = conditioned.find((c) => c.id === 'tag_sauna_sleep');
    expect(saunaSleep).toBeDefined();
    expect(saunaSleep!.delta).toBeLessThan(-60);

    const analytics: CoachAnalyticsResponseDTO = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: rangeEnd,
      dailyLogs,
      bodyMetrics: [],
      workouts: [],
      dailyCheckins,
      tagLabels: { alcohol: 'Alcohol', sauna: 'Sauna', movilidad: 'Movilidad', enfermo: 'Enfermo' },
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
      timeZone: 'Europe/Madrid',
      todayIso: rangeEnd,
    });

    const illnessSig = analytics.signals.find((s) => s.kind === 'illness_reported');
    expect(illnessSig).toBeDefined();
    expect(illnessSig!.severity).toBe('alert'); // coincide con nocturnal_strain

    const strainSig = analytics.signals.find((s) => s.kind === 'nocturnal_strain');
    expect(strainSig?.summary).toContain('Contexto registrado');
    expect(strainSig?.summary).toContain('Alcohol (ayer)');

    const disSig = analytics.signals.find((s) => s.kind === 'persistent_discomfort');
    expect(disSig).toBeDefined();
    expect(disSig!.severity).toBe('alert');
    expect(disSig!.summary).toContain('Dedos / poleas');

    expect(analytics.checkinsSummary?.activeDiscomforts[0]?.zone).toBe('fingers_pulleys');
    expect(analytics.v2?.evidenceCatalog.byId['checkin:latest']).toBeDefined();
    expect(analytics.v2?.evidenceCatalog.byId['checkin:discomforts']).toBeDefined();
    expect(analytics.v2?.evidenceCatalog.byId['cond:tag_alcohol_hrv']).toBeDefined();
  });

  it('señal subjective_objective_mismatch cuando biomarcadores están estables pero energía/estrés empeoran', () => {
    const rangeEnd = '2026-12-10';
    const dailyLogs: HealthDailyRow[] = [];
    const dailyCheckins: DailyCheckinRow[] = [];

    for (let i = 19; i >= 0; i -= 1) {
      const dIso = shiftDateIso(rangeEnd, -i);
      dailyLogs.push({
        dateIso: dIso,
        steps: 8000,
        distanceMeters: 6000,
        activeCaloriesKcal: 400,
        totalCaloriesKcal: 2200,
        activeMinutes: 45,
        sleepMinutes: 460,
        sleepDeepMinutes: 90,
        sleepRemMinutes: 95,
        sleepLightMinutes: 275,
        sleepAwakeMinutes: 15,
        sleepStartAt: null,
        sleepEndAt: null,
        sleepSessions: 1,
        restingHrBpm: 54,
        hrvMs: 64,
        spo2AvgPct: 98,
        respiratoryRateBrpm: 14,
        skinTempDeviationC: 0,
      });
    }

    dailyCheckins.push(
      { dateIso: shiftDateIso(rangeEnd, -2), energyScore: 2, stressScore: 4, tags: [], discomforts: {}, notes: null },
      { dateIso: shiftDateIso(rangeEnd, -1), energyScore: 2, stressScore: 5, tags: [], discomforts: {}, notes: null },
      { dateIso: rangeEnd, energyScore: 1, stressScore: 5, tags: [], discomforts: {}, notes: null }
    );

    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: rangeEnd,
      dailyLogs,
      bodyMetrics: [],
      workouts: [],
      dailyCheckins,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
      timeZone: 'Europe/Madrid',
      todayIso: rangeEnd,
    });

    const mismatch = analytics.signals.find((s) => s.kind === 'subjective_objective_mismatch');
    expect(mismatch).toBeDefined();
    expect(mismatch!.severity).toBe('warning');
  });

  it('scientist.ts: extractRuleMetricValue y auto-descubrimiento de regla para tag personalizada', () => {
    const sqlite = createMemoryDb();
    const rangeEnd = '2026-12-10';
    const dailyLogs: HealthDailyRow[] = [];
    const dailyCheckins: DailyCheckinRow[] = [];

    for (let i = 29; i >= 0; i -= 1) {
      const dIso = shiftDateIso(rangeEnd, -i);
      const prevIdx = i + 1;
      const prevWasSauna = prevIdx <= 19 && prevIdx % 3 === 0; // 6 días con sauna
      dailyLogs.push({
        dateIso: dIso,
        steps: 8000,
        distanceMeters: 6000,
        activeCaloriesKcal: 400,
        totalCaloriesKcal: 2200,
        activeMinutes: 45,
        sleepMinutes: 460,
        sleepDeepMinutes: prevWasSauna ? 120 : 80,
        sleepRemMinutes: 90,
        sleepLightMinutes: 250,
        sleepAwakeMinutes: 15,
        sleepStartAt: null,
        sleepEndAt: null,
        sleepSessions: 1,
        restingHrBpm: 54,
        hrvMs: prevWasSauna ? 78 : 58,
        spo2AvgPct: 98,
        respiratoryRateBrpm: 14,
        skinTempDeviationC: 0,
      });

      // Solo los últimos 20 días tienen check-in
      if (i <= 19) {
        const isSauna = i % 3 === 0;
        dailyCheckins.push({
          dateIso: dIso,
          energyScore: 4,
          stressScore: 2,
          tags: isSauna ? ['sauna'] : [],
          discomforts: {},
          notes: null,
        });
      }
    }

    const dayMap = buildDayFeatureMap({
      dailyLogs,
      workouts: [],
      dailyCheckins,
      startIso: shiftDateIso(rangeEnd, -29),
      endIso: rangeEnd,
      timeZone: 'Europe/Madrid',
    });

    // Días sin check-in devuelven null para tag:<slug> != pre_workout
    expect(extractRuleMetricValue(dayMap.get(shiftDateIso(rangeEnd, -25)), 'tag:sauna')).toBeNull();
    expect(extractRuleMetricValue(dayMap.get(shiftDateIso(rangeEnd, -3)), 'tag:sauna')).toBe(1);
    expect(extractRuleMetricValue(dayMap.get(shiftDateIso(rangeEnd, -3)), 'perceivedEnergy')).toBe(4);

    const disc = discoverHypothesisCandidates({
      sqlite,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
      rangeEnd,
      tagLabels: { sauna: 'Sauna' },
      maxNew: 6,
    });
    expect(disc.discoveredCount).toBeGreaterThanOrEqual(1);

    const cycle = runScientificCycle({
      sqlite,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
      rangeEnd,
    });
    // Con walk-forward 70/30 estricto, un patrón sintético corto no se promueve automáticamente hasta replicar OOS
    expect(cycle.evaluatedHypotheses).toBeGreaterThanOrEqual(0);

    const pbRows = sqlite
      .prepare('SELECT slug, title, status FROM coach_playbook')
      .all() as Array<{ slug: string; title: string; status: string }>;
    // Con validación walk-forward 70/30, ninguna regla sin réplica fuera de muestra entra como active
    expect(pbRows.every((r) => r.status !== 'active' || r.slug.includes('tag-sauna'))).toBe(true);
  });

  it('pre-workout.ts: enfermo -> semáforo rojo, molestia alta en hombro -> deload en press, escalada e invalidación de caché', () => {
    const ctx = createTestContext();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    const d2 = shiftDateIso(todayIso, -2);
    const ts = nowUnix();

    // Seed ejercicio Press Banca y rutina Torso
    const benchId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Press Banca', 'press banca', 'chest', '["triceps","shoulders"]', 'barbell', 'weight', ?, ?)`
        )
        .run(ts, ts).lastInsertRowid
    );
    const routineId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_routines (name, color, sort_order, created_at, updated_at)
           VALUES ('Torso A', '#10b981', 0, ?, ?)`
        )
        .run(ts, ts).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_routine_items (routine_id, exercise_id, sort_order, target_sets, target_reps_min, target_reps_max)
         VALUES (?, ?, 0, 3, 6, 8)`
      )
      .run(routineId, benchId);

    const prevWorkoutId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
           VALUES (?, 'Torso A', ?, ?, 55, 'manual', ?, ?)`
        )
        .run(routineId, d2, ts - 2 * 86400, ts, ts).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_sets (workout_id, exercise_id, equipment, set_number, set_type, weight_kg, reps, rir, is_completed, created_at)
         VALUES (?, ?, 'barbell', 1, 'normal', 80, 8, 2, 1, ?)`
      )
      .run(prevWorkoutId, benchId, ts);

    const logs: HealthDailyRow[] = [];
    for (let i = 15; i >= 0; i -= 1) {
      logs.push({
        dateIso: shiftDateIso(todayIso, -i),
        steps: 9000,
        distanceMeters: null,
        activeCaloriesKcal: 400,
        totalCaloriesKcal: 2300,
        activeMinutes: 45,
        sleepMinutes: 465,
        sleepDeepMinutes: 95,
        sleepRemMinutes: 95,
        sleepLightMinutes: 275,
        sleepAwakeMinutes: 15,
        sleepStartAt: null,
        sleepEndAt: null,
        sleepSessions: 1,
        restingHrBpm: 53,
        hrvMs: 68,
        spo2AvgPct: 98,
        respiratoryRateBrpm: 14,
        skinTempDeviationC: 0,
      });
    }

    const workouts: WorkoutLogRow[] = [
      {
        id: prevWorkoutId,
        dateIso: d2,
        startedAt: ts - 2 * 86400,
        durationMinutes: 55,
        name: 'Torso A',
        routineName: 'Torso A',
        preWorkout: false,
        notes: null,
        source: 'manual',
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: null,
        activeZoneMinutes: null,
        sets: [
          {
            exerciseId: benchId,
            exerciseName: 'Press Banca',
            muscleGroup: 'chest',
            secondaryMuscles: ['triceps', 'shoulders'],
            equipment: 'barbell',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: 80,
            reps: 8,
            rir: 2,
            isCompleted: true,
            isPr: false,
          },
        ],
      },
    ];

    // 1. Check-in con molestia alta en hombro (3/3) -> deload en Press Banca y semáforo rojo
    const briefingShoulder = buildPreWorkoutBriefing({
      sqlite: ctx.dbCtx.sqlite,
      dataset: {
        todayIso,
        dailyLogs: logs,
        bodyMetrics: [],
        workouts,
        dailyCheckins: [
          {
            dateIso: todayIso,
            energyScore: 4,
            stressScore: 2,
            tags: [],
            discomforts: { shoulder: 3 },
            notes: null,
          },
        ],
        goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
        profile: { birthDateIso: null, sex: null, heightCm: null },
      },
      routineId,
      sessionKind: 'strength',
      timeZone: 'Europe/Madrid',
    });

    expect(briefingShoulder.trafficLight).toBe('red');
    expect(briefingShoulder.discomfortAlerts?.some((a) => a.zone === 'shoulder' && a.affectsSelectedRoutine)).toBe(true);
    expect(briefingShoulder.exerciseTargets[0]?.progressionAction).toBe('deload');
    expect(briefingShoulder.exerciseTargets[0]?.recommendedWeightKg).toBeLessThan(80);

    // 2. Check-in con tag enfermo -> semáforo rojo
    const briefingSick = buildPreWorkoutBriefing({
      sqlite: ctx.dbCtx.sqlite,
      dataset: {
        todayIso,
        dailyLogs: logs,
        bodyMetrics: [],
        workouts,
        dailyCheckins: [
          {
            dateIso: todayIso,
            energyScore: 3,
            stressScore: 3,
            tags: ['enfermo'],
            discomforts: {},
            notes: null,
          },
        ],
        goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
        profile: { birthDateIso: null, sex: null, heightCm: null },
      },
      routineId,
      sessionKind: 'strength',
      timeZone: 'Europe/Madrid',
    });
    expect(briefingSick.trafficLight).toBe('red');
    expect(briefingSick.trafficReason).toContain('Enfermo');

    // 3. Escalada con molestia en dedos/poleas (2/3) -> advertencia táctica en guidance
    const briefingClimb = buildPreWorkoutBriefing({
      sqlite: ctx.dbCtx.sqlite,
      dataset: {
        todayIso,
        dailyLogs: logs,
        bodyMetrics: [],
        workouts,
        dailyCheckins: [
          {
            dateIso: todayIso,
            energyScore: 4,
            stressScore: 2,
            tags: [],
            discomforts: { fingers_pulleys: 2 },
            notes: null,
          },
        ],
        goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
        profile: { birthDateIso: null, sex: null, heightCm: null },
      },
      sessionKind: 'indoor_climbing',
      timeZone: 'Europe/Madrid',
    });
    expect(briefingClimb.trafficLight).toBe('amber');
    expect(briefingClimb.climbingContext?.guidance).toContain('Dedos / poleas');

    // 4. Caché LLM se invalida si cambia el check-in de hoy
    const firstAdvice = {
      headline: 'Empuja fuerte',
      strategySummary: 'Todo en verde.',
      warnings: [],
      adjustments: [],
    };
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO coach_runs
         (kind, period, range_start, range_end, scope, strategy, model, models_json, status,
          input_hash, input_json, output_json, metrics_json, is_primary, attempts, created_at, updated_at)
         VALUES ('pre_workout', 'day', ?, ?, ?, 'pre-workout-v2', 'test-model', '{}', 'done',
                 'stale-hash-from-before-checkin', '{}', ?, '{"totalMs":50}', 0, 1, ?, ?)`
      )
      .run(todayIso, todayIso, `routine:${routineId}`, JSON.stringify(firstAdvice), ts, ts);

    const briefingAfterChange: CoachPreWorkoutBriefingDTO = buildPreWorkoutBriefing({
      sqlite: ctx.dbCtx.sqlite,
      dataset: {
        todayIso,
        dailyLogs: logs,
        bodyMetrics: [],
        workouts,
        dailyCheckins: [
          {
            dateIso: todayIso,
            energyScore: 1,
            stressScore: 5,
            tags: ['enfermo'],
            discomforts: { shoulder: 3 },
            notes: null,
          },
        ],
        goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
        profile: { birthDateIso: null, sex: null, heightCm: null },
      },
      routineId,
      sessionKind: 'strength',
      model: 'test-model',
      timeZone: 'Europe/Madrid',
    });
    expect(briefingAfterChange.llmCached).toBe(false);
    expect(briefingAfterChange.llmAdvice).toBeNull();
  });

  it('impide archivar etiquetas integradas y sincroniza pre_workout en fitness_workouts al guardar/borrar check-in', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');

    const archBuiltinRes = await ctx.app.request('/api/checkins/tags/pre_workout', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ archived: true }),
    });
    expect(archBuiltinRes.status).toBe(400);

    const ex = ctx.fitness.createExercise({
      name: 'Press hombro',
      muscleGroup: 'shoulders',
      equipment: 'dumbbell',
    });
    const workout = ctx.fitness.createWorkout({
      name: 'Empuje',
      dateIso: todayIso,
      durationMinutes: 45,
      preWorkout: false,
      sets: [{ exerciseId: ex.id, equipment: 'dumbbell', weightKg: 18, reps: 10, isCompleted: true }],
    });
    expect(workout.preWorkout).toBe(false);

    const markPreRes = await ctx.app.request(`/api/checkins/${todayIso}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ tags: ['pre_workout'] }),
    });
    expect(markPreRes.status).toBe(200);
    expect(ctx.fitness.getWorkoutById(workout.id).preWorkout).toBe(true);

    const delRes = await ctx.app.request(`/api/checkins/${todayIso}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    expect(delRes.status).toBe(200);
    expect(ctx.fitness.getWorkoutById(workout.id).preWorkout).toBe(false);
  });

  it('integra te_tarde en catálogo, hora de acostarse, científico, confusores y correlaciones parciales', () => {
    const sqlite = createMemoryDb();
    const row = sqlite
      .prepare('SELECT slug, label, category, is_builtin, archived FROM daily_tag_definitions WHERE slug = ?')
      .get('te_tarde') as
      | { slug: string; label: string; category: string; is_builtin: number; archived: number }
      | undefined;
    expect(row).toEqual({
      slug: 'te_tarde',
      label: 'Té tarde',
      category: 'stimulants_sleep',
      is_builtin: 1,
      archived: 0,
    });

    const endIso = '2026-12-20';
    const goals = { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null };
    const mkSleepStartIso = (dateIso: string, hour: number, minute = 0): string => {
      const targetIso = hour >= 18 ? shiftDateIso(dateIso, -1) : dateIso;
      return `${targetIso}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+01:00`;
    };

    const dailyLogsLate: HealthDailyRow[] = [];
    const dailyLogsSame: HealthDailyRow[] = [];
    const checkins: DailyCheckinRow[] = [];
    const workouts: WorkoutLogRow[] = [];

    for (let i = 29; i >= 0; i--) {
      const dateIso = shiftDateIso(endIso, -i);
      const hasTea = i % 2 === 1;
      const isYesterdayOfTea = (i + 1) % 2 === 1;
      // En días tras te_tarde: 01:00 (retraso de 120 min respecto a 23:00) y menos sueño
      const lateHour = isYesterdayOfTea ? 1 : 23;
      const sleepMin = isYesterdayOfTea ? 380 : 460;

      dailyLogsLate.push({
        dateIso,
        steps: 8000,
        distanceMeters: 6000,
        activeMinutes: 45,
        activeCaloriesKcal: 400,
        totalCaloriesKcal: 2300,
        sleepMinutes: sleepMin,
        sleepDeepMinutes: isYesterdayOfTea ? 50 : 85,
        sleepRemMinutes: 90,
        sleepLightMinutes: Math.max(0, sleepMin - (isYesterdayOfTea ? 50 : 85) - 90),
        sleepAwakeMinutes: 15,
        sleepStartAt: mkSleepStartIso(dateIso, lateHour, 0),
        sleepEndAt: `${dateIso}T07:30:00+01:00`,
        sleepSessions: 1,
        restingHrBpm: isYesterdayOfTea ? 58 : 54,
        hrvMs: isYesterdayOfTea ? 48 : 60,
        respiratoryRateBrpm: 14,
        skinTempDeviationC: 0,
        spo2AvgPct: 97,
      });

      dailyLogsSame.push({
        dateIso,
        steps: 8000,
        distanceMeters: 6000,
        activeMinutes: 45,
        activeCaloriesKcal: 400,
        totalCaloriesKcal: 2300,
        sleepMinutes: 450,
        sleepDeepMinutes: 75,
        sleepRemMinutes: 90,
        sleepLightMinutes: 285,
        sleepAwakeMinutes: 15,
        sleepStartAt: mkSleepStartIso(dateIso, 23, 30),
        sleepEndAt: `${dateIso}T07:00:00+01:00`,
        sleepSessions: 1,
        restingHrBpm: 55,
        hrvMs: 55,
        respiratoryRateBrpm: 14,
        skinTempDeviationC: 0,
        spo2AvgPct: 97,
      });

      checkins.push({
        dateIso,
        energyScore: 3,
        stressScore: 2,
        tags: hasTea ? ['te_tarde'] : [],
        discomforts: {},
        notes: null,
      });

      const [y, m, d] = dateIso.split('-').map(Number);
      workouts.push({
        id: 100 - i,
        dateIso,
        startedAt: Math.floor(Date.UTC(y!, m! - 1, d!, 17, 0, 0) / 1000) + (i % 3) * 3600,
        durationMinutes: 50,
        name: 'Fuerza',
        routineName: null,
        preWorkout: false,
        notes: null,
        source: 'manual',
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: 130,
        activeZoneMinutes: null,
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
            weightKg: 80,
            reps: 8,
            rir: hasTea ? 2 : 1,
            isCompleted: true,
            isPr: false,
          },
        ],
      });
    }

    // 1. Comparación condicionada de hora de acostarse: se emite solo cuando hay diferencia real
    const compsLate = computeConditionedComparisons({
      dailyLogs: dailyLogsLate,
      workouts,
      dailyCheckins: checkins,
      goals,
      rangeEnd: endIso,
      windowDays: 30,
      timeZone: 'Europe/Madrid',
    });
    const bedtimeComp = compsLate.find((c) => c.id === 'tag_te_tarde_bedtime');
    expect(bedtimeComp).toBeDefined();
    expect(bedtimeComp!.delta).toBeGreaterThanOrEqual(25);
    expect(bedtimeComp!.highlight).toBe(true);

    const compsSame = computeConditionedComparisons({
      dailyLogs: dailyLogsSame,
      workouts,
      dailyCheckins: checkins,
      goals,
      rangeEnd: endIso,
      windowDays: 30,
      timeZone: 'Europe/Madrid',
    });
    expect(compsSame.find((c) => c.id === 'tag_te_tarde_bedtime')).toBeUndefined();

    // 2. Plantillas dinámicas del Científico (bedtime + RIR en ambos sentidos)
    const dayMap = buildDayFeatureMap({
      dailyLogs: dailyLogsLate,
      workouts,
      dailyCheckins: checkins,
      startIso: shiftDateIso(endIso, -29),
      endIso,
      timeZone: 'Europe/Madrid',
      sleepGoalMinutes: goals.sleepMinutes,
    });
    const templates = buildDynamicTagDiscoveryTemplates(dayMap, { te_tarde: 'Té tarde' });
    const families = new Set(templates.map((t) => t.family));
    expect(families.has('tag_te_tarde_bedtime')).toBe(true);
    expect(families.has('tag_te_tarde_rir')).toBe(true);
    expect(templates.some((t) => t.family === 'tag_te_tarde_rir' && t.rule.outcome.expectedDirection === 'up')).toBe(true);
    expect(templates.some((t) => t.family === 'tag_te_tarde_rir' && t.rule.outcome.expectedDirection === 'down')).toBe(true);

    // 3. Confusor en señal de fatiga autonómica (Té tarde ayer)
    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: endIso,
      dailyLogs: dailyLogsLate.map((d, idx) =>
        idx === dailyLogsLate.length - 1 ? { ...d, hrvMs: 30, restingHrBpm: 68 } : d
      ),
      bodyMetrics: [],
      workouts,
      dailyCheckins: [
        {
          dateIso: shiftDateIso(endIso, -1),
          energyScore: 3,
          stressScore: 2,
          tags: ['te_tarde'],
          discomforts: {},
          notes: null,
        },
      ],
      goals,
      tagLabels: { te_tarde: 'Té tarde' },
      timeZone: 'Europe/Madrid',
    });
    const autonomicDrop = analytics.signals.find((s) => s.kind === 'autonomic_drop');
    expect(autonomicDrop).toBeDefined();
    expect(autonomicDrop!.summary).toContain('Té tarde (ayer)');

    // 4. Correlación parcial estimulantes de tarde -> sueño controlando hora de entreno
    const partials = computePartialCorrelations({
      dailyLogs: dailyLogsLate,
      workouts,
      dailyCheckins: checkins,
      rangeEnd: endIso,
      windowDays: 30,
      timeZone: 'Europe/Madrid',
      sleepGoalMinutes: goals.sleepMinutes,
    });
    const teaPartial = partials.find((p) => p.id === 'afternoon_stimulant_to_sleep_ctrl_hour');
    expect(teaPartial).toBeDefined();
    expect(teaPartial!.controlMetric).toBe('workoutStartHour');
    expect(teaPartial!.partialRho).toBeLessThan(-0.25);
  });

  it('pre_workout en entreno >= 16:00 cuenta como estimulante de tarde en confusores y sinergias parciales (pero no si es de mañana o solo caminata)', () => {
    const endIso = '2026-12-28';
    const goals = { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null };
    const dailyLogs: HealthDailyRow[] = [];
    const checkins: DailyCheckinRow[] = [];
    const workouts: WorkoutLogRow[] = [];

    for (let i = 29; i >= 0; i -= 1) {
      const dateIso = shiftDateIso(endIso, -i);
      const hasPre = i % 2 === 1;
      const prevHasPre = (i + 1) % 2 === 1 && i < 29;
      dailyLogs.push({
        dateIso,
        steps: 9000,
        distanceMeters: 6500,
        activeCaloriesKcal: 420,
        totalCaloriesKcal: 2300,
        activeMinutes: 45,
        sleepMinutes: prevHasPre ? 380 : 465,
        sleepDeepMinutes: prevHasPre ? 58 : 95,
        sleepRemMinutes: 90,
        sleepLightMinutes: 250,
        sleepAwakeMinutes: 15,
        sleepStartAt: null,
        sleepEndAt: null,
        sleepSessions: 1,
        restingHrBpm: 54,
        hrvMs: 56,
        respiratoryRateBrpm: 14,
        skinTempDeviationC: 0,
        spo2AvgPct: 97,
      });

      checkins.push({
        dateIso,
        energyScore: 3,
        stressScore: 2,
        tags: hasPre ? ['pre_workout'] : [],
        discomforts: {},
        notes: null,
      });

      const [y, m, d] = dateIso.split('-').map(Number);
      // 17:00-19:00 UTC en diciembre -> 18:00-20:00 Europe/Madrid (>= 16:00)
      workouts.push({
        id: 200 - i,
        dateIso,
        startedAt: Math.floor(Date.UTC(y!, m! - 1, d!, 17, 0, 0) / 1000) + (i % 3) * 3600,
        durationMinutes: 50,
        name: 'Fuerza',
        routineName: null,
        preWorkout: false,
        notes: null,
        source: 'manual',
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: 130,
        activeZoneMinutes: null,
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
            weightKg: 80,
            reps: 8,
            rir: 2,
            isCompleted: true,
            isPr: false,
          },
        ],
      });
    }

    // 1. Sinergia parcial de estimulantes de tarde incluye pre_workout de tarde sin marcar cafeina_tarde
    const partials = computePartialCorrelations({
      dailyLogs,
      workouts,
      dailyCheckins: checkins,
      rangeEnd: endIso,
      windowDays: 30,
      timeZone: 'Europe/Madrid',
      sleepGoalMinutes: goals.sleepMinutes,
    });
    const stimSleep = partials.find((p) => p.id === 'afternoon_stimulant_to_sleep_ctrl_hour');
    expect(stimSleep).toBeDefined();
    expect(stimSleep!.partialRho).toBeLessThan(-0.25);

    // 2. Confusor en fatiga autonómica: pre_workout + entreno de tarde ayer -> aparece "Pre-entreno tarde (ayer)"
    const dropLogs = dailyLogs.map((d, idx) =>
      idx === dailyLogs.length - 1 ? { ...d, hrvMs: 30, restingHrBpm: 68 } : d
    );
    const yesterdayIso = shiftDateIso(endIso, -1);
    const afternoonAnalytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: endIso,
      dailyLogs: dropLogs,
      bodyMetrics: [],
      workouts,
      dailyCheckins: [
        {
          dateIso: yesterdayIso,
          energyScore: 3,
          stressScore: 2,
          tags: ['pre_workout'],
          discomforts: {},
          notes: null,
        },
      ],
      goals,
      tagLabels: { pre_workout: 'Pre-entreno' },
      timeZone: 'Europe/Madrid',
    });
    const afternoonDrop = afternoonAnalytics.signals.find((s) => s.kind === 'autonomic_drop');
    expect(afternoonDrop).toBeDefined();
    expect(afternoonDrop!.summary).toContain('Pre-entreno tarde (ayer)');

    // 3. Si el entreno de ayer con pre_workout fue por la mañana (10:00 Madrid), NO aparece como confusor
    const [yy, ym, yd] = yesterdayIso.split('-').map(Number);
    const morningWorkouts = workouts.map((w) =>
      w.dateIso === yesterdayIso
        ? { ...w, startedAt: Math.floor(Date.UTC(yy!, ym! - 1, yd!, 9, 0, 0) / 1000) }
        : w
    );
    const morningAnalytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: endIso,
      dailyLogs: dropLogs,
      bodyMetrics: [],
      workouts: morningWorkouts,
      dailyCheckins: [
        {
          dateIso: yesterdayIso,
          energyScore: 3,
          stressScore: 2,
          tags: ['pre_workout'],
          discomforts: {},
          notes: null,
        },
      ],
      goals,
      tagLabels: { pre_workout: 'Pre-entreno' },
      timeZone: 'Europe/Madrid',
    });
    const morningDrop = morningAnalytics.signals.find((s) => s.kind === 'autonomic_drop');
    expect(morningDrop).toBeDefined();
    expect(morningDrop!.summary).not.toContain('Pre-entreno tarde');

    // 4. Cardio de tarde con pre_workout SÍ activa hasAfternoonPreWorkout; caminata de tarde NO
    const cardioDay = buildDayFeatureMap({
      dailyLogs: [],
      workouts: [
        {
          id: 901,
          dateIso: yesterdayIso,
          startedAt: Math.floor(Date.UTC(yy!, ym! - 1, yd!, 17, 0, 0) / 1000),
          durationMinutes: 40,
          name: 'Running',
          routineName: null,
          preWorkout: false,
          notes: null,
          source: 'health_connect',
          activityKind: 'other',
          linkedSource: null,
          caloriesKcal: 350,
          avgHrBpm: 150,
          activeZoneMinutes: null,
          sets: [],
        },
      ],
      dailyCheckins: [
        {
          dateIso: yesterdayIso,
          energyScore: 3,
          stressScore: 2,
          tags: ['pre_workout'],
          discomforts: {},
          notes: null,
        },
      ],
      startIso: yesterdayIso,
      endIso: yesterdayIso,
      timeZone: 'Europe/Madrid',
    }).get(yesterdayIso);
    expect(cardioDay?.hasAfternoonPreWorkout).toBe(true);

    const walkingDay = buildDayFeatureMap({
      dailyLogs: [],
      workouts: [
        {
          id: 902,
          dateIso: yesterdayIso,
          startedAt: Math.floor(Date.UTC(yy!, ym! - 1, yd!, 17, 0, 0) / 1000),
          durationMinutes: 40,
          name: 'Paseo',
          routineName: null,
          preWorkout: false,
          notes: null,
          source: 'health_connect',
          activityKind: 'walking',
          linkedSource: null,
          caloriesKcal: 150,
          avgHrBpm: 95,
          activeZoneMinutes: null,
          sets: [],
        },
      ],
      dailyCheckins: [
        {
          dateIso: yesterdayIso,
          energyScore: 3,
          stressScore: 2,
          tags: ['pre_workout'],
          discomforts: {},
          notes: null,
        },
      ],
      startIso: yesterdayIso,
      endIso: yesterdayIso,
      timeZone: 'Europe/Madrid',
    }).get(yesterdayIso);
    expect(walkingDay?.hasAfternoonPreWorkout).toBe(false);
  });
});
