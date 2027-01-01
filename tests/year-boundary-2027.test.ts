import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { formatDateIsoInTz, getIsoWeekKey, getTodayIsoMadrid, shiftDateIso } from '../src/server/utils/time.js';
import { getOverview } from '../src/server/services/fitness/summary.js';
import { buildHealthTelemetry } from '../src/server/services/fitness/health-telemetry.js';
import { buildBodyTelemetry } from '../src/server/services/fitness/body-telemetry.js';
import { buildCoachPresetsAnalytics } from '../src/server/services/analytics/presets.js';
import { aggregateCoreWrappedData } from '../src/server/services/wrapped/aggregators.js';
import { WrappedService } from '../src/server/services/wrapped/service.js';

const tempDirs: string[] = [];

function createTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-yb2027-'));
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

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Frontera Año Nuevo 2026 -> 2027 (2026-W53) y Flujo Energético 28d', () => {
  it('calcula correctamente la semana ISO 2026-W53 y cambio de año en Europe/Madrid', () => {
    for (const d of [
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]) {
      expect(getIsoWeekKey(d)).toBe('2026-W53');
    }
    expect(getIsoWeekKey('2027-01-04')).toBe('2027-W01');
    expect(formatDateIsoInTz(new Date('2026-12-31T23:30:00Z'), 'Europe/Madrid')).toBe('2027-01-01');
  });

  it('mantiene visibles los últimos entrenos de 2027 aunque heatmap_year esté fijado en 2026', () => {
    const ctx = createTestContext();
    try {
      ctx.fitness.createWorkout({
        sessionKind: 'strength',
        name: 'Sesión Año Nuevo 2027',
        dateIso: '2027-01-01',
        durationMinutes: 45,
        sets: [],
      });
      const overview = getOverview(
        { db: ctx.dbCtx.db, sqlite: ctx.dbCtx.sqlite, timeZone: ctx.config.timeZone },
        2026
      );
      expect(overview.recentWorkouts.some((w) => w.name === 'Sesión Año Nuevo 2027')).toBe(true);
      expect(overview.heatmapYear).toBe(2026);
      expect(overview.heatmap365.every((c) => c.date.startsWith('2026-'))).toBe(true);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('cuenta la semana ISO 2026-W53 completa (Lun-Dom cruzando 2026/2027) en bestWeeklyStreak de Wrapped', () => {
    const ctx = createTestContext();
    try {
      for (const d of ['2026-12-28', '2026-12-30', '2027-01-01', '2027-01-02']) {
        ctx.fitness.createWorkout({
          sessionKind: 'strength',
          name: `W53 ${d}`,
          dateIso: d,
          durationMinutes: 40,
          sets: [],
        });
      }
      const agg2026 = aggregateCoreWrappedData(ctx.dbCtx.sqlite, {
        year: 2026,
        timeZone: ctx.config.timeZone,
        weeklyGoal: 4,
        healthModuleEnabled: false,
      });
      const agg2027 = aggregateCoreWrappedData(ctx.dbCtx.sqlite, {
        year: 2027,
        timeZone: ctx.config.timeZone,
        weeklyGoal: 4,
        healthModuleEnabled: false,
      });
      expect(agg2026.bestWeeklyStreak).toBe(1);
      expect(agg2027.bestWeeklyStreak).toBe(1);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('checkNewYearTriggerAndNotify actualiza de deterministic a llm el 1 de enero', async () => {
    const ctx = createTestContext();
    try {
      for (let i = 1; i <= 5; i += 1) {
        ctx.fitness.createWorkout({
          sessionKind: 'strength',
          name: `Fuerza 2026 #${i}`,
          dateIso: `2026-06-1${i}`,
          durationMinutes: 50,
          sets: [],
        });
      }
      const fakeLlm = { chatCompletion: vi.fn().mockRejectedValue(new Error('offline')) };
      const service = new WrappedService(ctx.dbCtx.sqlite, ctx.settings, undefined, fakeLlm as never);
      // Simular snapshot final determinista creado a las 00:15 del 1 de enero
      await service.generateWrapped(2026, {
        force: true,
        useLlm: false,
        isPreviewOverride: false,
      });
      ctx.dbCtx.sqlite
        .prepare('UPDATE annual_wrapped_snapshots SET is_preview = 0, notified_at = NULL WHERE year = 2026')
        .run();
      const upgradeSpy = vi.spyOn(service, 'getOrGenerateWrapped');
      const res = await service.checkNewYearTriggerAndNotify(new Date('2027-01-01T09:05:00+01:00'));
      expect(res.year).toBe(2026);
      expect(upgradeSpy).toHaveBeenCalledWith(2026, { useLlm: true, priority: 'background', locale: 'es' });
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('impide que v2.bodyPerimeters y body:tdee usen calorías parciales de todayIso sin >=7 días cerrados', () => {
    const todayIso = '2027-01-02';
    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: todayIso,
      todayIso,
      timeZone: 'Europe/Madrid',
      goals: {
        stepsWeekly: 70000,
        sleepMinutes: 450,
        weightKg: null,
      },
      weeklyWorkoutGoal: 4,
      profile: {
        heightCm: 178,
        sex: 'male',
        birthDateIso: '1992-01-01',
      },
      dailyLogs: [
        {
          dateIso: todayIso,
          steps: 400,
          distanceMeters: null,
          activeMinutes: 10,
          activeCaloriesKcal: 40,
          totalCaloriesKcal: 550,
          sleepMinutes: 420,
          sleepDeepMinutes: 80,
          sleepRemMinutes: 90,
          sleepLightMinutes: 230,
          sleepAwakeMinutes: 20,
          sleepStartAt: null,
          sleepEndAt: null,
          sleepSessions: 1,
          restingHrBpm: 58,
          hrvMs: 50,
          respiratoryRateBrpm: 14,
          spo2AvgPct: 97,
          skinTempDeviationC: 0,
        },
      ],
      workouts: [],
      bodyMetrics: [
        { dateIso: shiftDateIso(todayIso, -21), weightKg: 80.0, bodyFatPct: null },
        { dateIso: shiftDateIso(todayIso, -7), weightKg: 79.4, bodyFatPct: null },
      ],
      dailyCheckins: [],
    });

    expect(analytics.v2!.bodyPerimeters.implicitIntakeKcal).toBeNull();
    expect(analytics.v2!.evidenceCatalog.byId['body:tdee']?.summary ?? '').not.toContain('~550');
    expect(analytics.v2!.evidenceCatalog.byId['body:tdee']?.summary ?? '').not.toContain('~220');
  });

  it('devuelve balance energético nulo en body-telemetry si los pesajes son obsoletos (>28 días)', () => {
    const ctx = createTestContext();
    try {
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);
      ctx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -120), weightKg: 82 });
      ctx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -106), weightKg: 80 });
      for (let i = 1; i <= 10; i += 1) {
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: shiftDateIso(todayIso, -i),
            steps: 9000,
            totalCaloriesKcal: 2500,
          },
          'google_health'
        );
      }
      const tel = buildBodyTelemetry(
        { db: ctx.dbCtx.db, sqlite: ctx.dbCtx.sqlite, timeZone: ctx.config.timeZone },
        {
          heightCm: 178,
          sex: 'male',
          birthDate: '1992-01-01',
          goalWeightKg: null,
        }
      );
      expect(tel.energyFlux28d.avgWatchTotalKcal).toBe(2500);
      expect(tel.energyFlux28d.implicitDailyBalanceKcal).toBeNull();
      expect(tel.energyFlux28d.inferredIntakeKcal).toBeNull();
      expect(tel.energyFlux28d.inferredIntakeRange).toBeNull();
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('no clasifica STAIRCLIMBER como escalada ni deja que WALKING diluya el ±20% en body-telemetry', () => {
    const ctx = createTestContext();
    try {
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);
      for (let i = 1; i <= 8; i += 1) {
        ctx.googleHealth.upsertDailyLog(
          { dateIso: shiftDateIso(todayIso, -i), totalCaloriesKcal: 2400 },
          'google_health'
        );
      }
      const d5 = shiftDateIso(todayIso, -5);
      const d4 = shiftDateIso(todayIso, -4);
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, exercise_type, created_at, updated_at)
           VALUES ('Escaladora', ?, 1798200000, 30, 'google_health', 'STAIRCLIMBER', 1798200000, 1798200000),
                  ('Escaladora 2', ?, 1798286400, 30, 'google_health', 'STAIRCLIMBER', 1798286400, 1798286400)`
        )
        .run(d5, d4);
      const telStair = buildBodyTelemetry(
        { db: ctx.dbCtx.db, sqlite: ctx.dbCtx.sqlite, timeZone: ctx.config.timeZone },
        { heightCm: 178, sex: 'male', birthDate: '1992-01-01', goalWeightKg: null }
      );
      expect(telStair.energyFlux28d.watchUncertaintyPct).toBe(15);

      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, exercise_type, created_at, updated_at)
           VALUES ('Caminata 1', ?, 1797768000, 45, 'google_health', 'WALKING', 1797768000, 1797768000),
                  ('Caminata 2', ?, 1797854400, 45, 'google_health', 'WALKING', 1797854400, 1797854400),
                  ('Caminata 3', ?, 1797940800, 45, 'google_health', 'WALKING', 1797940800, 1797940800),
                  ('Caminata 4', ?, 1798027200, 45, 'google_health', 'WALKING', 1798027200, 1798027200),
                  ('Bulder', ?, 1798113600, 60, 'google_health', 'BOULDERING', 1798113600, 1798113600),
                  ('Calistenia', ?, 1798372800, 50, 'google_health', 'CALISTHENICS', 1798372800, 1798372800)`
        )
        .run(
          shiftDateIso(todayIso, -10),
          shiftDateIso(todayIso, -9),
          shiftDateIso(todayIso, -8),
          shiftDateIso(todayIso, -7),
          shiftDateIso(todayIso, -6),
          shiftDateIso(todayIso, -3)
        );
      const telMixed = buildBodyTelemetry(
        { db: ctx.dbCtx.db, sqlite: ctx.dbCtx.sqlite, timeZone: ctx.config.timeZone },
        { heightCm: 178, sex: 'male', birthDate: '1992-01-01', goalWeightKg: null }
      );
      // 2 fuerza/escalada vs 2 STAIRCLIMBER (50%, excluyendo las 4 caminatas) => ±20%
      expect(telMixed.energyFlux28d.watchUncertaintyPct).toBe(20);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('mantiene estrictamente t2 < t3 < t4 en umbrales de activeCalories con empates (permite nivel 3)', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-20T12:00:00+02:00') });
    const ctx = createTestContext();
    try {
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);
      const vals = [300, 300, 300, 300, 300, 300, 300, 300, 300, 300, 300, 301, 301, 301, 301, 301];
      vals.forEach((kcal, i) => {
        ctx.googleHealth.upsertDailyLog(
          { dateIso: shiftDateIso(todayIso, -(i + 1)), activeCaloriesKcal: kcal },
          'google_health'
        );
      });
      const tel = buildHealthTelemetry(
        { db: ctx.dbCtx.db, sqlite: ctx.dbCtx.sqlite, timeZone: ctx.config.timeZone },
        {
          windowDays: 30,
          year: Number(todayIso.slice(0, 4)),
          sleepGoalMinutes: 450,
          stepsWeeklyGoal: 70000,
          birthDateIso: '1992-01-01',
        }
      );
      const level3Day = tel.heatmapDays.find((d) => d.activeCaloriesKcal === 301);
      expect(level3Day?.activeKcalLevel).toBe(3);
    } finally {
      vi.useRealTimers();
      ctx.dbCtx.sqlite.close();
    }
  });
});
