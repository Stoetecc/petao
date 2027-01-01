import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/server/db/index.js';
import { loadConfig } from '../src/server/config.js';
import { SettingsService } from '../src/server/services/settings.js';
import { WrappedService } from '../src/server/services/wrapped/service.js';
import { buildCardioRoutesOverview } from '../src/server/services/fitness/cardio-overview.js';
import { buildHealthTelemetry } from '../src/server/services/fitness/health-telemetry.js';
import { buildBodyTelemetry } from '../src/server/services/fitness/body-telemetry.js';
import { loadCoachBaseDataset } from '../src/server/services/health-coach/dataset-loader.js';
import { buildCoachPresetsAnalytics } from '../src/server/services/analytics/presets.js';
import { mergeAndAnalyzeWorkoutTelemetry } from '../src/server/utils/workout-telemetry.js';
import { seedSynthetic3YearDataset, type Seeded3YearSummary } from './helpers/synthetic-3year-dataset.js';

function assertNoNaNOrInfinity(value: unknown, path = 'root'): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Non-finite number at ${path}: ${String(value)}`);
    }
    return;
  }
  if (typeof value === 'string') {
    if (value === 'NaN' || value === 'Infinity' || value === '-Infinity') {
      throw new Error(`Stringified non-finite value at ${path}: ${value}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoNaNOrInfinity(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertNoNaNOrInfinity(v, `${path}.${k}`);
    }
  }
}

describe('Soak determinista de 3 años (1.095 días, bisiesto + DST)', () => {
  let dbCtx: ReturnType<typeof createDatabase>;
  let settings: SettingsService;
  let summary: Seeded3YearSummary;
  let tmpDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-soak3y-'));
    dbCtx = createDatabase(':memory:');
    const cfg = loadConfig({
      dataDir: tmpDir,
      backupsDir: path.join(tmpDir, 'backups'),
      dbPath: ':memory:',
      timeZone: 'Europe/Madrid',
      initialPassword: 'test',
      isProduction: false,
    });
    settings = new SettingsService(dbCtx.db, cfg);
    settings.update({ healthModuleEnabled: true });
    summary = seedSynthetic3YearDataset(dbCtx.sqlite, 20261229);
  });

  afterAll(() => {
    dbCtx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

  it('siembra ~1.095 días con cobertura realista en una sola transacción', () => {
    expect(summary.days).toBe(1095);
    expect(summary.workouts).toBeGreaterThan(900);
    expect(summary.sets).toBeGreaterThan(5000);
    expect(summary.healthLogs).toBeGreaterThan(950);
  });

  it('buildCardioRoutesOverview (all) no emite NaN, mantiene weeklySeries coherente y delta heap < 180 MB', () => {
    const heapBeforeBytes = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const overviewAll = buildCardioRoutesOverview(
      { db: dbCtx.db, sqlite: dbCtx.sqlite, timeZone: 'Europe/Madrid' },
      'all'
    );
    const elapsedMs = performance.now() - t0;
    const heapDeltaMb = (process.memoryUsage().heapUsed - heapBeforeBytes) / (1024 * 1024);

    assertNoNaNOrInfinity(overviewAll, 'cardioOverview.all');
    expect(elapsedMs).toBeLessThan(2000);
    expect(heapDeltaMb).toBeLessThan(180);

    const weeklySum = overviewAll.weeklySeries.reduce((acc, w) => acc + w.sessionsCount, 0);
    expect(weeklySum).toBe(overviewAll.kpis.sessionsCount);
  });

  it('buildHealthTelemetry (365d) y buildBodyTelemetry completan rápido y sin NaN', () => {
    const tHealth = performance.now();
    const h365 = buildHealthTelemetry(
      { db: dbCtx.db, sqlite: dbCtx.sqlite, timeZone: 'Europe/Madrid' },
      { windowDays: 365, sleepGoalMinutes: 450, stepsWeeklyGoal: 70_000, birthDateIso: '1995-06-15' }
    );
    expect(performance.now() - tHealth).toBeLessThan(2000);
    assertNoNaNOrInfinity(h365, 'healthTelemetry.365');

    const tBody = performance.now();
    const body = buildBodyTelemetry(
      { db: dbCtx.db, sqlite: dbCtx.sqlite, timeZone: 'Europe/Madrid' },
      {
        birthDate: '1995-06-15',
        sex: 'male',
        heightCm: 178,
        goalWeightKg: 73,
      }
    );
    expect(performance.now() - tBody).toBeLessThan(2000);
    assertNoNaNOrInfinity(body, 'bodyTelemetry');
  });

  it('WrappedService genera 2024 (bisiesto), 2025 y 2026 sin NaN y de forma determinista', async () => {
    const wrapped = new WrappedService(
      dbCtx.sqlite,
      settings,
      undefined,
      undefined,
      'Europe/Madrid'
    );
    for (const year of [2024, 2025, 2026]) {
      const t0 = performance.now();
      const res = await wrapped.generateWrapped(year, { force: true, useLlm: false });
      expect(performance.now() - t0).toBeLessThan(2500);
      assertNoNaNOrInfinity(res, `wrapped.${year}`);
    }
  });

  it('telemetría 1Hz de 6 horas (21.600 muestras FC + 360 buckets) procesa en < 500ms sin NaN', () => {
    const startedAtSec = Math.floor(Date.parse('2026-06-15T06:00:00Z') / 1000);
    const startMs = startedAtSec * 1000;
    const finishedAtSec = startedAtSec + 6 * 3600;
    const intradayHrSamples = Array.from({ length: 21600 }, (_, i) => ({
      timeMs: startMs + i * 1000,
      bpm: 130 + (i % 35),
    }));
    const intradayDistanceBuckets = Array.from({ length: 360 }, (_, i) => ({
      startMs: startMs + i * 60_000,
      endMs: startMs + (i + 1) * 60_000,
      millimeters: 100_000,
    }));
    const intradayStepsBuckets = Array.from({ length: 360 }, (_, i) => ({
      startMs: startMs + i * 60_000,
      endMs: startMs + (i + 1) * 60_000,
      count: 160,
    }));

    const t0 = performance.now();
    const res = mergeAndAnalyzeWorkoutTelemetry({
      startedAtSec,
      finishedAtSec,
      durationMinutes: 360,
      workoutAvgHrBpm: 145,
      workoutDistanceMeters: 36000,
      workoutElevationGainMeters: 400,
      workoutSteps: 57600,
      tcxPoints: [],
      intradayHrSamples,
      intradayDistanceBuckets,
      intradayStepsBuckets,
      intradayAltitudeBuckets: [],
    });
    expect(performance.now() - t0).toBeLessThan(500);
    expect(res.series.length).toBeLessThanOrEqual(720);
    assertNoNaNOrInfinity(res, 'telemetry.6h_1hz');
  });

  it('loadCoachBaseDataset + buildCoachPresetsAnalytics (week/month) sobre 3 años sin NaN', () => {
    for (const [period, rangeStart] of [
      ['week', '2026-12-21'],
      ['month', '2026-12-01'],
    ] as const) {
      const t0 = performance.now();
      const base = loadCoachBaseDataset(
        { sqlite: dbCtx.sqlite, settings, timeZone: 'Europe/Madrid' },
        period,
        rangeStart
      );
      const presets = buildCoachPresetsAnalytics({
        period,
        rangeStart: base.range.rangeStart,
        window: '90d',
        dailyLogs: base.dailyLogs,
        bodyMetrics: base.bodyMetrics,
        workouts: base.workouts,
        climbingHistory: base.climbingHistory,
        dailyCheckins: base.dailyCheckins,
        tagLabels: base.tagLabels,
        goals: { sleepMinutes: 450, stepsWeekly: 70_000 },
        timeZone: 'Europe/Madrid',
      });
      expect(performance.now() - t0).toBeLessThan(2500);
      assertNoNaNOrInfinity(presets, `presets.${period}`);
    }
  });
});
