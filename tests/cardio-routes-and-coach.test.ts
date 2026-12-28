import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp } from '../src/server/app.js';
import { buildCoachPresetsAnalytics } from '../src/server/services/analytics/presets.js';
import {
  classifyCardioSubtype,
  computeAerobicEfficiencyMetersPerBeat,
  computeAerobicLoadScore,
} from '../src/server/services/fitness/cardio-overview.js';
import type { CardioRoutesOverviewDTO } from '../src/shared/types.js';
import type { WorkoutLogRow } from '../src/server/services/analytics/health-features.js';
import { getTodayIsoMadrid, shiftDateIso } from '../src/server/utils/time.js';
import { formatPace } from '../src/client/lib/fitness-constants.js';
import { createInvestigatorToolbox } from '../src/server/services/health-coach/tools.js';
import { EpisodeMemoryService } from '../src/server/services/health-coach/memory.js';
import type { CoachEvidenceItemDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createTestContext() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-cardio-routes-'));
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

async function loginCookie(ctx: ReturnType<typeof createTestContext>): Promise<string> {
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
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Cardio routes overview & Coach cardio analytics', () => {
  it('classifies cardio subtypes and computes aerobic load & efficiency accurately', () => {
    expect(classifyCardioSubtype('WALKING', 'Caminata urbana', 'walking').subtype).toBe('walking');
    expect(classifyCardioSubtype('HIKING', 'Ruta de montaña', 'other').subtype).toBe('hiking');
    expect(classifyCardioSubtype('RUNNING', 'Carrera continua', 'other').subtype).toBe('running');
    expect(classifyCardioSubtype('BIKING', 'Salida MTB', 'other').subtype).toBe('cycling');

    const load = computeAerobicLoadScore({
      hrZones: { lightSec: 600, moderateSec: 1200, vigorousSec: 300, peakSec: 0, totalSec: 2100 },
      activeZoneMinutes: null,
      durationMinutes: 35,
      elevationGainMeters: 100,
    });
    // (10*0.4) + (20*1.0) + (5*1.8) + (100*0.08) = 4 + 20 + 9 + 8 = 41
    expect(load).toBe(41);

    const eff = computeAerobicEfficiencyMetersPerBeat(10_000, 100, 125);
    // (10000 / 100) / 125 = 0.8
    expect(eff).toBe(0.8);
    expect(computeAerobicEfficiencyMetersPerBeat(100, 3, 120)).toBeNull();
  });

  it('serves GET /api/fitness/cardio-overview with KPIs, miniTrack, records, places, and weekly series', async () => {
    const ctx = createTestContext();
    try {
      const todayIso = getTodayIsoMadrid();
      const w1 = ctx.fitness.upsertExternalWorkout({
        source: 'google_health',
        externalId: 'gh-walk-1',
        name: 'Caminata Casa de Campo',
        exerciseType: 'WALKING',
        dateIso: todayIso,
        startedAt: Math.floor(Date.now() / 1000) - 7200,
        durationMinutes: 90,
        distanceMeters: 8200,
        paceSecPerKm: 658,
        elevationGainMeters: 140,
        avgHrBpm: 122,
        caloriesKcal: 510,
        steps: 10_400,
        hasGps: true,
        deviceName: 'Pixel Watch 3',
        hrZoneLightSec: 3000,
        hrZoneModerateSec: 2200,
        hrZoneVigorousSec: 200,
        hrZonePeakSec: 0,
      });

      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workout_telemetry
             (workout_id, external_id, has_gps_track, gps_scope_missing, place_label, bbox_json, summary_json, splits_json, series_json, fetched_at, updated_at)
           VALUES (?, ?, 1, 0, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          w1.id,
          'gh-walk-1',
          'Casa de Campo, Madrid',
          JSON.stringify({ minLat: 40.41, maxLat: 40.43, minLon: -3.76, maxLon: -3.73, spanNorthSouthMeters: 2200, spanEastWestMeters: 2500 }),
          JSON.stringify({ cardiacDriftPct: 3.4, bestSplitPaceSecPerKm: 590, elevationLossMeters: 135, minAltitudeMeters: 620, maxAltitudeMeters: 685 }),
          JSON.stringify([]),
          JSON.stringify([
            { tSec: 0, lat: 40.415, lon: -3.75, altMeters: 620, distMeters: 0, hrBpm: 112, paceSecPerKm: 680, cadenceSpm: 116 },
            { tSec: 1800, lat: 40.422, lon: -3.742, altMeters: 660, distMeters: 3000, hrBpm: 122, paceSecPerKm: 640, cadenceSpm: 118 },
            { tSec: 3600, lat: 40.428, lon: -3.735, altMeters: 685, distMeters: 6000, hrBpm: 126, paceSecPerKm: 620, cadenceSpm: 120 },
          ]),
          Math.floor(Date.now() / 1000),
          Math.floor(Date.now() / 1000)
        );

      const cookie = await loginCookie(ctx);
      const res = await ctx.app.request('/api/fitness/cardio-overview?window=90d', {
        headers: { Cookie: cookie },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as CardioRoutesOverviewDTO;

      expect(body.window).toBe('90d');
      expect(body.kpis.sessionsCount).toBe(1);
      expect(body.kpis.gpsSessionsCount).toBe(1);
      expect(body.kpis.totalDistanceKm).toBe(8.2);
      expect(body.kpis.totalElevationGainMeters).toBe(140);
      expect(body.kpis.avgCardiacDriftPct).toBe(3.4);
      expect(body.kpis.exploredPlacesCount).toBe(1);
      expect(body.hrZones?.totalSec).toBe(5400);
      expect(body.workouts[0]?.subtype).toBe('walking');
      expect(body.workouts[0]?.miniTrack.length).toBe(3);
      expect(body.records.some((r) => r.id === 'longest_distance')).toBe(true);
      expect(body.records.some((r) => r.id === 'fastest_km_split' && r.valueLabel === '9:50 /km')).toBe(true);
      expect(body.places[0]?.label).toBe('Casa de Campo, Madrid');
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('adds cardio summary, signals, evidence, and keeps strength ACWR isolated from walks', () => {
    const strengthWorkout: WorkoutLogRow = {
      id: 1,
      dateIso: '2026-12-10',
      startedAt: 1796900000,
      durationMinutes: 60,
      name: 'Fuerza A',
      routineName: 'Fuerza A',
      preWorkout: false,
      source: 'manual',
      activityKind: 'strength',
      linkedSource: null,
      caloriesKcal: 320,
      avgHrBpm: 118,
      activeZoneMinutes: 20,
      sets: [
        {
          exerciseId: 10,
          exerciseName: 'Sentadilla',
          muscleGroup: 'quads',
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadLabel: null,
          setNumber: 1,
          setType: 'normal',
          weightKg: 100,
          reps: 5,
          rir: 2,
          isCompleted: true,
          isPr: false,
        },
      ],
    };

    const walks: WorkoutLogRow[] = [
      {
        id: 2,
        dateIso: '2026-12-09',
        startedAt: 1796800000,
        durationMinutes: 70,
        name: 'Caminata Retiro',
        routineName: null,
        preWorkout: false,
        source: 'google_health',
        exerciseType: 'WALKING',
        activityKind: 'walking',
        linkedSource: null,
        caloriesKcal: 380,
        avgHrBpm: 120,
        distanceMeters: 6200,
        paceSecPerKm: 677,
        elevationGainMeters: 45,
        steps: 8200,
        activeZoneMinutes: 45,
        hasGps: true,
        routePlaceLabel: 'Retiro, Madrid',
        cardiacDriftPct: 9.4,
        hrZones: { lightSec: 2100, moderateSec: 1800, vigorousSec: 300, peakSec: 0, totalSec: 4200 },
        sets: [],
      },
      {
        id: 3,
        dateIso: '2026-12-11',
        startedAt: 1796990000,
        durationMinutes: 85,
        name: 'Senderismo Sierra',
        routineName: null,
        preWorkout: false,
        source: 'google_health',
        exerciseType: 'HIKING',
        activityKind: 'other',
        linkedSource: null,
        caloriesKcal: 620,
        avgHrBpm: 132,
        distanceMeters: 9800,
        paceSecPerKm: 520,
        elevationGainMeters: 420,
        steps: 13200,
        activeZoneMinutes: 65,
        hasGps: true,
        routePlaceLabel: 'Cercedilla',
        cardiacDriftPct: 10.6,
        hrZones: { lightSec: 1800, moderateSec: 2400, vigorousSec: 900, peakSec: 0, totalSec: 5100 },
        sets: [],
      },
    ];

    const baseGoals = {
      sleepMinutes: 450,
      stepsWeekly: 70_000,
      weightKg: 75,
    };

    const withoutWalks = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-12-07',
      dailyLogs: [],
      bodyMetrics: [],
      workouts: [strengthWorkout],
      goals: baseGoals,
      todayIso: '2026-12-13',
    });

    const withWalks = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-12-07',
      dailyLogs: [],
      bodyMetrics: [],
      workouts: [strengthWorkout, ...walks],
      goals: baseGoals,
      todayIso: '2026-12-13',
    });

    // ACWR de fuerza aislado de caminatas
    expect(withWalks.presets.assimilation.trainingAcwr.acute7dLoad).toBe(
      withoutWalks.presets.assimilation.trainingAcwr.acute7dLoad
    );

    const cardio = withWalks.presets.strengthVolume.cardio;
    expect(cardio).toBeTruthy();
    expect(cardio!.sessionsCount).toBe(2);
    expect(cardio!.gpsSessionsCount).toBe(2);
    expect(cardio!.totalDistanceKm).toBe(16);
    expect(cardio!.totalElevationGainMeters).toBe(465);
    expect(cardio!.avgCardiacDriftPct).toBe(10);

    const walkingChip = withWalks.presets.strengthVolume.activities.find((a) => a.kind === 'walking');
    expect(walkingChip?.totalDistanceKm).toBe(6.2);
    expect(walkingChip?.gpsSessionsCount).toBe(1);

    expect(withWalks.signals.some((s) => s.kind === 'cardio_high_drift')).toBe(true);
    expect(withWalks.v2?.evidenceCatalog.byId['cardio:summary']).toBeDefined();
  });

  it('excludes strength/climbing with step distance, avoids 200-cap, aligns weekly windows, and rounds polarization to 100%', () => {
    const ctx = createTestContext();
    try {
      const todayIso = getTodayIsoMadrid();
      // Strength workout with Google Health distance from gym steps (must be excluded)
      ctx.fitness.upsertExternalWorkout({
        source: 'google_health',
        externalId: 'gh-strength-1',
        name: 'Entrenamiento de fuerza',
        exerciseType: 'STRENGTH_TRAINING',
        dateIso: todayIso,
        startedAt: Math.floor(Date.now() / 1000) - 3600,
        durationMinutes: 75,
        distanceMeters: 650,
        paceSecPerKm: 6900,
        avgHrBpm: 118,
      });

      // Climbing workout with gym steps distance (must be excluded)
      ctx.fitness.upsertExternalWorkout({
        source: 'google_health',
        externalId: 'gh-climb-1',
        name: 'Escalada en rocódromo',
        exerciseType: 'INDOOR_CLIMBING',
        dateIso: todayIso,
        startedAt: Math.floor(Date.now() / 1000) - 7200,
        durationMinutes: 90,
        distanceMeters: 480,
        avgHrBpm: 125,
      });

      // Real walk with polarization decimals .5/.5 (159/200 = 79.5%, 41/200 = 20.5%)
      ctx.fitness.upsertExternalWorkout({
        source: 'google_health',
        externalId: 'gh-walk-pol',
        name: 'Caminata parque',
        exerciseType: 'WALKING',
        dateIso: todayIso,
        startedAt: Math.floor(Date.now() / 1000) - 10800,
        durationMinutes: 50,
        distanceMeters: 4200,
        paceSecPerKm: 714,
        avgHrBpm: 120,
        hrZoneLightSec: 100,
        hrZoneModerateSec: 59,
        hrZoneVigorousSec: 30,
        hrZonePeakSec: 11,
      });

      // Seed 205 old strength workouts to verify no 200-cap truncation on cardio history
      const oldDateIso = shiftDateIso(todayIso, -220);
      const insertStmt = ctx.dbCtx.sqlite.prepare(
        `INSERT INTO fitness_workouts
           (name, date_iso, started_at, duration_minutes, pre_workout, source, external_id, exercise_type, created_at, updated_at)
         VALUES (?, ?, ?, 45, 0, 'google_health', ?, 'STRENGTH_TRAINING', ?, ?)`
      );
      const nowSec = Math.floor(Date.now() / 1000);
      ctx.dbCtx.sqlite.transaction(() => {
        for (let i = 0; i < 205; i += 1) {
          insertStmt.run(`Fuerza ${i}`, shiftDateIso(todayIso, -1 - (i % 150)), nowSec - 86400 * (i + 1), `gh-old-str-${i}`, nowSec, nowSec);
        }
      })();

      // Old cardio workout beyond 200 total workouts
      ctx.fitness.upsertExternalWorkout({
        source: 'google_health',
        externalId: 'gh-run-old',
        name: 'Carrera antigua',
        exerciseType: 'RUNNING',
        dateIso: oldDateIso,
        startedAt: nowSec - 86400 * 220,
        durationMinutes: 30,
        distanceMeters: 6000,
        paceSecPerKm: 300,
        avgHrBpm: 152,
      });

      const ov30 = ctx.fitness.getCardioOverview('30d');
      expect(ov30.kpis.sessionsCount).toBe(1);
      expect(ov30.lowIntensityPct).toBe(80);
      expect(ov30.highIntensityPct).toBe(20);
      expect((ov30.lowIntensityPct ?? 0) + (ov30.highIntensityPct ?? 0)).toBe(100);
      expect(ov30.weeklySeries.length).toBeLessThanOrEqual(6);

      const ov365 = ctx.fitness.getCardioOverview('365d');
      expect(ov365.kpis.sessionsCount).toBe(2);
      expect(ov365.weeklySeries.length).toBeGreaterThanOrEqual(52);
      expect(ov365.records.some((r) => r.id === 'fastest_session_pace' && r.valueLabel === '5:00 /km')).toBe(true);

      expect(formatPace(359.7)).toBe('6:00 /km');
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('hides Google Health cardio data from Coach when healthModuleEnabled is false and computes untruncated tool totals', async () => {
    const ctx = createTestContext();
    try {
      const todayIso = getTodayIsoMadrid();
      const nowSec = Math.floor(Date.now() / 1000);
      for (let i = 0; i < 4; i += 1) {
        ctx.fitness.upsertExternalWorkout({
          source: 'google_health',
          externalId: `gh-tool-walk-${i}`,
          name: `Caminata ${i}`,
          exerciseType: 'WALKING',
          dateIso: shiftDateIso(todayIso, -i),
          startedAt: nowSec - 86400 * i - 3600,
          durationMinutes: 40,
          distanceMeters: 4000,
          elevationGainMeters: 50,
          hasGps: true,
        });
      }

      // With healthModuleEnabled = true, inspect_cardio_and_gps_sessions computes totals BEFORE slice(0, limit)
      ctx.settings.update({ healthModuleEnabled: true });
      const analyticsOn = ctx.healthCoach.getAnalytics('week', todayIso, '30d');
      const datasetOn = ctx.healthCoach['loadBaseDataset']('week', todayIso);
      const toolbox = createInvestigatorToolbox({
        sqlite: ctx.dbCtx.sqlite,
        rangeEnd: todayIso,
        goals: datasetOn.goals,
        analytics: analyticsOn,
        dayMap: new Map(),
        dailyLogs: datasetOn.dailyLogs,
        bodyMetrics: datasetOn.bodyMetrics,
        workouts: datasetOn.workouts,
        memory: new EpisodeMemoryService(ctx.dbCtx.sqlite, null as never, () => ''),
        sessionEvidence: new Map<string, CoachEvidenceItemDTO>(),
      });
      const resTrunc = await toolbox.execute('inspect_cardio_and_gps_sessions', {
        days: 30,
        limit: 2,
        onlyWithGps: 'false',
      });
      const dataTrunc = resTrunc.data as {
        totalMatchingSessions: number;
        truncated: boolean;
        totalKm: number;
        sessions: Array<unknown>;
      };
      expect(dataTrunc.totalMatchingSessions).toBe(4);
      expect(dataTrunc.truncated).toBe(true);
      expect(dataTrunc.totalKm).toBe(16);
      expect(dataTrunc.sessions.length).toBe(2);

      // With healthModuleEnabled = false, Coach dataset drops Google Health cardio/GPS workouts
      ctx.settings.update({ healthModuleEnabled: false });
      const datasetOff = ctx.healthCoach['loadBaseDataset']('week', todayIso);
      expect(datasetOff.workouts.some((w) => w.source === 'google_health')).toBe(false);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });
});
