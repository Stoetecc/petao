import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import {
  buildWorkoutGpxXml,
  buildWorkoutTcxXml,
  downsampleTelemetrySeries,
  mergeAndAnalyzeWorkoutTelemetry,
  parseTcxPayload,
} from '../src/server/utils/workout-telemetry.js';
import { createInvestigatorToolbox } from '../src/server/services/health-coach/tools.js';
import { EpisodeMemoryService } from '../src/server/services/health-coach/memory.js';
import { GOOGLE_HEALTH_LOCATION_SCOPE, GOOGLE_HEALTH_SCOPES } from '../src/server/services/google-health.js';
import { getTodayIsoMadrid, nowUnix } from '../src/server/utils/time.js';
import type {
  CoachEvidenceItemDTO,
  CoachPostWorkoutDebriefDTO,
  FitnessWorkoutDTO,
  WorkoutTelemetryPointDTO,
  WorkoutTelemetryResponseDTO,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const openContexts: PetaoContext[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-telemetry-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    fetchImpl,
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

function buildSampleTcxXml(startEpochSec: number): string {
  const pts: string[] = [];
  // 2.2 km de caminata en ~25 minutos hacia el norte en Madrid con pequeña subida y bajada
  const count = 30;
  for (let i = 0; i < count; i += 1) {
    const t = new Date((startEpochSec + i * 50) * 1000).toISOString();
    const lat = 40.415 + i * 0.00068;
    const lon = -3.684 + Math.sin(i / 5) * 0.0003;
    const alt = 650 + (i < 15 ? i * 2.2 : (count - i) * 2.2);
    const hr = i < 15 ? 108 + i : 122 + Math.round((i - 15) * 0.8);
    pts.push(`
      <Trackpoint>
        <Time>${t}</Time>
        <Position>
          <LatitudeDegrees>${lat.toFixed(6)}</LatitudeDegrees>
          <LongitudeDegrees>${lon.toFixed(6)}</LongitudeDegrees>
        </Position>
        <AltitudeMeters>${alt.toFixed(1)}</AltitudeMeters>
        <HeartRateBpm><Value>${hr}</Value></HeartRateBpm>
      </Trackpoint>`);
  }
  // Añadir un punto null-island (0,0) que debe filtrarse
  pts.push(`
    <Trackpoint>
      <Time>${new Date((startEpochSec + count * 50) * 1000).toISOString()}</Time>
      <Position>
        <LatitudeDegrees>0</LatitudeDegrees>
        <LongitudeDegrees>0</LongitudeDegrees>
      </Position>
      <AltitudeMeters>650</AltitudeMeters>
    </Trackpoint>`);

  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Activities>
    <Activity Sport="Other">
      <Lap>
        <Track>${pts.join('\n')}</Track>
      </Lap>
    </Activity>
  </Activities>
</TrainingCenterDatabase>`;
}

afterEach(() => {
  while (openContexts.length > 0) {
    try {
      openContexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('workout-telemetry (TCX/GPX, splits, deriva cardíaca y flujo Google Health)', () => {
  it('parsea TCX directo y envuelto en JSON, descarta null-island y calcula parciales, deriva y export GPX/TCX', () => {
    const startSec = Math.floor(Date.parse('2026-12-19T10:00:00Z') / 1000);
    const rawXml = buildSampleTcxXml(startSec);

    const parsedDirect = parseTcxPayload(rawXml);
    expect(parsedDirect.length).toBe(31);
    const lastNullIsland = parsedDirect[parsedDirect.length - 1]!;
    expect(lastNullIsland.lat).toBeNull();
    expect(lastNullIsland.lon).toBeNull();
    expect(lastNullIsland.distMeters).toBeGreaterThan(2000);

    const parsedJson = parseTcxPayload(JSON.stringify({ tcxData: rawXml }));
    expect(parsedJson.length).toBe(31);

    const analyzed = mergeAndAnalyzeWorkoutTelemetry({
      startedAtSec: startSec,
      finishedAtSec: startSec + 1500,
      durationMinutes: 25,
      workoutDistanceMeters: null,
      workoutElevationGainMeters: null,
      workoutSteps: 3000,
      workoutAvgHrBpm: 118,
      tcxPoints: parsedDirect,
      intradayHrSamples: [{ timeMs: (startSec + 100) * 1000, bpm: 158 }],
      intradayStepsBuckets: [
        { startMs: startSec * 1000, endMs: (startSec + 60) * 1000, count: 116 },
        { startMs: (startSec + 60) * 1000, endMs: (startSec + 120) * 1000, count: 120 },
      ],
      intradayDistanceBuckets: [],
      intradayAltitudeBuckets: [],
    });

    expect(analyzed.hasGpsTrack).toBe(true);
    expect(analyzed.bbox).not.toBeNull();
    expect(analyzed.bbox!.spanNorthSouthMeters).toBeGreaterThan(1500);
    expect(analyzed.summary.maxHrBpm).toBe(158);
    expect(analyzed.summary.avgCadenceSpm).toBe(118);
    expect(analyzed.summary.elevationGainMeters).toBeGreaterThan(20);
    expect(analyzed.summary.elevationLossMeters).toBeGreaterThan(20);
    expect(analyzed.summary.cardiacDriftPct).not.toBeNull();
    expect(analyzed.splits.length).toBeGreaterThanOrEqual(2);
    expect(analyzed.splits[0]!.km).toBe(1);

    const gpx = buildWorkoutGpxXml(
      { name: 'Caminata & Parque <Norte>', dateIso: '2026-12-19', startedAt: startSec, activityKind: 'walking' },
      { series: analyzed.series, placeLabel: 'Retiro · Madrid' }
    );
    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('Caminata &amp; Parque &lt;Norte&gt; · Retiro · Madrid');
    expect(gpx).toContain('<gpxtpx:hr>');

    const tcx = buildWorkoutTcxXml(
      {
        name: 'Caminata & Parque',
        startedAt: startSec,
        durationMinutes: 25,
        distanceMeters: 2200,
        caloriesKcal: 210,
        activityKind: 'walking',
      },
      { series: analyzed.series, summary: analyzed.summary }
    );
    expect(tcx).toContain('<TrainingCenterDatabase');
    expect(tcx).toContain('<LatitudeDegrees>40.415000</LatitudeDegrees>');
    expect(tcx).toContain('Caminata &amp; Parque');

    // Downsampling preserva extremos
    const dense: WorkoutTelemetryPointDTO[] = Array.from({ length: 1200 }, (_, i) => ({
      tSec: i * 5,
      distMeters: i * 10,
      lat: 40.4 + i * 0.00001,
      lon: -3.68 + Math.sin(i / 20) * 0.001,
      altMeters: i === 333 ? 999 : 650,
      hrBpm: i === 777 ? 192 : 120,
      paceSecPerKm: 600,
      cadenceSpm: 115,
    }));
    const reduced = downsampleTelemetrySeries(dense, 720);
    expect(reduced.length).toBeLessThanOrEqual(720);
    expect(reduced.some((p) => p.altMeters === 999)).toBe(true);
    expect(reduced.some((p) => p.hrBpm === 192)).toBe(true);
  });

  it('cubre scope GPS, sync extendido, degradación 403 -> reintento 200 al conceder scope, GPX/TCX, v1, Debrief y Coach tool', async () => {
    expect(GOOGLE_HEALTH_SCOPES).toContain(GOOGLE_HEALTH_LOCATION_SCOPE);

    const todayIso = getTodayIsoMadrid();
    const startSec = nowUnix() - 7200;
    const endSec = startSec + 3600;
    const sampleTcx = buildSampleTcxXml(startSec);
    let allowLocationScope = false;

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes(':exportExerciseTcx')) {
        if (!allowLocationScope) {
          return new Response(
            JSON.stringify({ error: { code: 403, message: 'MISSING_OAUTH_SCOPE: location_readonly' } }),
            { status: 403, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(sampleTcx, {
          status: 200,
          headers: { 'Content-Type': 'application/vnd.garmin.tcx+xml' },
        });
      }
      if (url.includes('/dataTypes/exercise/dataPoints/walk-gps-1')) {
        return new Response(
          JSON.stringify({
            name: 'users/me/dataTypes/exercise/dataPoints/walk-gps-1',
            dataSource: { device: { displayName: 'Google Pixel Watch 3' }, platform: 'FITBIT' },
            exercise: {
              exerciseType: 'WALKING',
              displayName: 'Caminata',
              activeDuration: '3600s',
              interval: {
                startTime: new Date(startSec * 1000).toISOString(),
                endTime: new Date(endSec * 1000).toISOString(),
              },
              exerciseMetadata: { hasGps: true },
              metricsSummary: {
                caloriesKcal: 420,
                averageHeartRateBeatsPerMinute: '115',
                distanceMillimeters: 5400000,
                averagePaceSecondsPerMeter: 0.666,
                elevationGainMillimeters: 112000,
                steps: '6800',
                activeZoneMinutes: '32',
                heartRateZoneDurations: {
                  lightTime: '1800s',
                  moderateTime: '1500s',
                  vigorousTime: '300s',
                  peakTime: '0s',
                },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/dataTypes/exercise/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                dataPointName: 'users/me/dataTypes/exercise/dataPoints/walk-gps-1',
                dataSource: { device: { displayName: 'Google Pixel Watch 3' }, platform: 'FITBIT' },
                exercise: {
                  exerciseType: 'WALKING',
                  displayName: 'Caminata',
                  activeDuration: '3600s',
                  interval: {
                    startTime: new Date(startSec * 1000).toISOString(),
                    endTime: new Date(endSec * 1000).toISOString(),
                  },
                  exerciseMetadata: { hasGps: true },
                  metricsSummary: {
                    caloriesKcal: 420,
                    averageHeartRateBeatsPerMinute: '115',
                    distanceMillimeters: 5400000,
                    averagePaceSecondsPerMeter: 0.666,
                    elevationGainMillimeters: 112000,
                    steps: '6800',
                    activeZoneMinutes: '32',
                    heartRateZoneDurations: {
                      lightTime: '1800s',
                      moderateTime: '1500s',
                      vigorousTime: '300s',
                      peakTime: '0s',
                    },
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/dataTypes/heart-rate/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                heartRate: {
                  sampleTime: { physicalTime: new Date((startSec + 60) * 1000).toISOString() },
                  beatsPerMinute: '108',
                },
              },
              {
                heartRate: {
                  sampleTime: { physicalTime: new Date((startSec + 900) * 1000).toISOString() },
                  beatsPerMinute: '142',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/dataTypes/steps/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                steps: {
                  interval: {
                    startTime: new Date(startSec * 1000).toISOString(),
                    endTime: new Date((startSec + 60) * 1000).toISOString(),
                  },
                  count: '114',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/dataTypes/distance/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                distance: {
                  interval: {
                    startTime: new Date(startSec * 1000).toISOString(),
                    endTime: new Date((startSec + 60) * 1000).toISOString(),
                  },
                  millimeters: '90000',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/dataTypes/altitude/dataPoints:reconcile')) {
        return new Response(
          JSON.stringify({
            dataPoints: [
              {
                altitude: {
                  interval: {
                    startTime: new Date(startSec * 1000).toISOString(),
                    endTime: new Date((startSec + 60) * 1000).toISOString(),
                  },
                  gainMillimeters: '2000',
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

    const ctx = createTestContext(mockFetch);
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie };

    // Guardar token inicial SIN scope location.readonly
    ctx.settings.saveGoogleHealthTokens({
      accessToken: 'tok-valid',
      refreshToken: 'ref-valid',
      expiresAt: nowUnix() + 3600,
      grantedScopes:
        'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly https://www.googleapis.com/auth/googlehealth.sleep.readonly',
    });

    // Verificar auth-url incluye location.readonly
    await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ googleHealthClientId: 'test-client.apps.googleusercontent.com' }),
    });
    const authUrlRes = await ctx.app.request('/api/settings/google-health/auth-url', {
      method: 'POST',
      headers,
    });
    const authUrlJson = (await authUrlRes.json()) as { url: string };
    expect(authUrlJson.url).toContain('googlehealth.location.readonly');

    // Sync inicial: extrae hasGps, deviceName y hrZones
    await ctx.googleHealth.syncGoogleHealth({ days: 2 });
    const workoutsRes = await ctx.app.request('/api/fitness/workouts?limit=10', { headers });
    const { items } = (await workoutsRes.json()) as { items: FitnessWorkoutDTO[] };
    expect(items.length).toBe(1);
    const walk = items[0]!;
    expect(walk.hasGps).toBe(true);
    expect(walk.gpsImported).toBe(false);
    expect(walk.deviceName).toBe('Google Pixel Watch 3');
    expect(walk.hrZones).toEqual({
      lightSec: 1800,
      moderateSec: 1500,
      vigorousSec: 300,
      peakSec: 0,
      totalSec: 3600,
    });

    // Telemetry sin permiso GPS -> gpsScopeMissing: true pero con FC máx y cadencia intradía
    const tel1Res = await ctx.app.request(`/api/fitness/workouts/${walk.id}/telemetry`, { headers });
    expect(tel1Res.status).toBe(200);
    const tel1 = (await tel1Res.json()) as WorkoutTelemetryResponseDTO;
    expect(tel1.gpsScopeMissing).toBe(true);
    expect(tel1.hasGpsTrack).toBe(false);
    expect(tel1.summary.maxHrBpm).toBe(142);
    expect(tel1.summary.avgCadenceSpm).toBe(114);

    // Conceder location.readonly -> siguiente lectura reintenta automáticamente :exportExerciseTcx
    allowLocationScope = true;
    ctx.settings.saveGoogleHealthTokens({
      accessToken: 'tok-valid-2',
      refreshToken: 'ref-valid',
      expiresAt: nowUnix() + 3600,
      grantedScopes: GOOGLE_HEALTH_SCOPES.join(' '),
    });

    const tel2Res = await ctx.app.request(`/api/fitness/workouts/${walk.id}/telemetry`, { headers });
    expect(tel2Res.status).toBe(200);
    const tel2 = (await tel2Res.json()) as WorkoutTelemetryResponseDTO;
    expect(tel2.gpsScopeMissing).toBe(false);
    expect(tel2.hasGpsTrack).toBe(true);
    expect(tel2.splits.length).toBeGreaterThanOrEqual(2);

    // GPX y TCX descargables + API externa /api/v1
    const gpxRes = await ctx.app.request(`/api/fitness/workouts/${walk.id}/gpx`, { headers });
    expect(gpxRes.status).toBe(200);
    expect(gpxRes.headers.get('content-type')).toContain('application/gpx+xml');
    expect(await gpxRes.text()).toContain('<trkpt');

    const tcxRes = await ctx.app.request(`/api/fitness/workouts/${walk.id}/tcx`, { headers });
    expect(tcxRes.status).toBe(200);
    expect(tcxRes.headers.get('content-type')).toContain('application/vnd.garmin.tcx+xml');
    expect(await tcxRes.text()).toContain('<Trackpoint>');

    const { token: extToken } = ctx.settings.rotateExternalApiToken();
    const v1TelRes = await ctx.app.request(`/api/v1/workouts/${walk.id}/telemetry`, {
      headers: { Authorization: `Bearer ${extToken}` },
    });
    expect(v1TelRes.status).toBe(200);
    const v1GpxRes = await ctx.app.request(`/api/v1/workouts/${walk.id}/gpx`, {
      headers: { Authorization: `Bearer ${extToken}` },
    });
    expect(v1GpxRes.status).toBe(200);

    // Workout ahora marcado con gpsImported: true y maxHrBpm persistido
    const updatedWalk = ctx.fitness.getWorkoutById(walk.id);
    expect(updatedWalk.gpsImported).toBe(true);
    expect(updatedWalk.maxHrBpm).toBe(142);

    // Debrief post-entreno cardio
    const debriefRes = await ctx.app.request(`/api/health-coach/post-workout/${walk.id}`, {
      headers,
    });
    expect(debriefRes.status).toBe(200);
    const debrief = (await debriefRes.json()) as CoachPostWorkoutDebriefDTO;
    expect(debrief.cardioSummary).not.toBeNull();
    expect(debrief.cardioSummary!.hasGpsTrack).toBe(true);
    expect(debrief.cardioSummary!.aerobicLoadScore).toBeGreaterThan(0);
    expect(debrief.cardioSummary!.hrZones?.totalSec).toBe(3600);

    // Herramienta Coach IA inspect_cardio_and_gps_sessions
    const analytics = ctx.healthCoach.getAnalytics('day', todayIso, '30d');
    const dataset = ctx.healthCoach['loadBaseDataset']('day', todayIso);
    const toolbox = createInvestigatorToolbox({
      sqlite: ctx.dbCtx.sqlite,
      rangeEnd: todayIso,
      goals: dataset.goals,
      analytics,
      dayMap: new Map(),
      dailyLogs: dataset.dailyLogs,
      bodyMetrics: dataset.bodyMetrics,
      workouts: dataset.workouts,
      memory: new EpisodeMemoryService(ctx.dbCtx.sqlite, null as never, () => ''),
      sessionEvidence: new Map<string, CoachEvidenceItemDTO>(),
    });
    const toolRes = await toolbox.execute('inspect_cardio_and_gps_sessions', {
      days: 30,
      onlyWithGps: true,
    });
    const toolData = toolRes.data as { sessions: Array<{ workoutId: number; hasGpsTrack: boolean }> };
    expect(toolData.sessions.length).toBe(1);
    expect(toolData.sessions[0]!.workoutId).toBe(walk.id);
    expect(toolData.sessions[0]!.hasGpsTrack).toBe(true);
  });

  it('preserves cached GPS on failed refresh, backfills elevation, supports cycling speeds, and exposes v1 /tcx', async () => {
    const todayIso = '2026-12-18';
    const startSec = Math.floor(Date.parse('2026-12-18T09:00:00Z') / 1000);
    let failMode = false;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (failMode) {
        return new Response('server error', { status: 500 });
      }
      if (url.includes(':exportExerciseTcx')) {
        const tcx = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase>
  <Activities><Activity Sport="Biking"><Lap StartTime="2026-12-18T09:00:00Z"><Track>
    <Trackpoint><Time>2026-12-18T09:00:00Z</Time><Position><LatitudeDegrees>40.4000</LatitudeDegrees><LongitudeDegrees>-3.7000</LongitudeDegrees></Position><AltitudeMeters>600</AltitudeMeters><DistanceMeters>0</DistanceMeters><HeartRateBpm><Value>120</Value></HeartRateBpm></Trackpoint>
    <Trackpoint><Time>2026-12-18T09:10:00Z</Time><Position><LatitudeDegrees>40.4200</LatitudeDegrees><LongitudeDegrees>-3.7000</LongitudeDegrees></Position><AltitudeMeters>680</AltitudeMeters><DistanceMeters>6000</DistanceMeters><HeartRateBpm><Value>145</Value></HeartRateBpm></Trackpoint>
    <Trackpoint><Time>2026-12-18T09:20:00Z</Time><Position><LatitudeDegrees>40.4400</LatitudeDegrees><LongitudeDegrees>-3.7000</LongitudeDegrees></Position><AltitudeMeters>720</AltitudeMeters><DistanceMeters>12000</DistanceMeters><HeartRateBpm><Value>152</Value></HeartRateBpm></Trackpoint>
  </Track></Lap></Activity></Activities>
</TrainingCenterDatabase>`;
        return new Response(tcx, { status: 200, headers: { 'Content-Type': 'application/xml' } });
      }
      if (url.includes('/dataPoints/ex-bike-1')) {
        return Response.json({
          exercise: { exerciseMetadata: { hasGps: true } },
        });
      }
      return Response.json({ dataPoints: [] });
    };

    const ctx = createTestContext(mockFetch);

    ctx.settings.saveGoogleHealthTokens({
      accessToken: 'tok-ok',
      refreshToken: 'ref-ok',
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      grantedScopes: GOOGLE_HEALTH_SCOPES.join(' '),
    });
    const { token: extToken } = ctx.settings.rotateExternalApiToken();

    const bike = ctx.fitness.upsertExternalWorkout({
      source: 'google_health',
      externalId: 'users/me/dataTypes/exercise/dataPoints/ex-bike-1',
      name: 'MTB Sierra',
      exerciseType: 'MOUNTAIN_BIKE',
      dateIso: todayIso,
      startedAt: startSec,
      durationMinutes: 20,
      distanceMeters: 12000,
      hasGps: true,
    });

    const first = await ctx.googleHealth.getOrSyncWorkoutTelemetry(bike.id);
    expect(first.hasGpsTrack).toBe(true);
    expect(first.summary.elevationGainMeters).toBe(120);
    // Cycling pace (100 s/km = 36 km/h) must be preserved
    expect(first.summary.bestSplitPaceSecPerKm).toBe(100);
    // Elevation backfilled into fitness_workouts
    expect(ctx.fitness.getWorkoutById(bike.id).elevationGainMeters).toBe(120);

    // Failed refresh must preserve cached GPS track
    failMode = true;
    const afterFail = await ctx.googleHealth.getOrSyncWorkoutTelemetry(bike.id, { refresh: true });
    expect(afterFail.hasGpsTrack).toBe(true);
    expect(afterFail.sourceError).toBeTruthy();

    // v1 /tcx endpoint returns Biking XML
    const tcxRes = await ctx.app.request(`/api/v1/workouts/${bike.id}/tcx`, {
      headers: { Authorization: `Bearer ${extToken}` },
    });
    expect(tcxRes.status).toBe(200);
    const tcxText = await tcxRes.text();
    expect(tcxText).toContain('Sport="Biking"');

    // v1 missing workout returns 404
    const missRes = await ctx.app.request('/api/v1/workouts/999999/telemetry', {
      headers: { Authorization: `Bearer ${extToken}` },
    });
    expect(missRes.status).toBe(404);
  });

  it('downsampleTelemetrySeries handles null GPS points and never truncates the route end', () => {
    const pts = Array.from({ length: 1200 }, (_, i) => ({
      tSec: i * 5,
      distMeters: i * 10,
      lat: i % 50 === 0 ? null : 40.4 + Math.sin(i / 20) * 0.05,
      lon: i % 50 === 0 ? null : -3.7 + i * 0.0002,
      altMeters: 650 + (i % 40),
      hrBpm: 120 + (i % 35),
      paceSecPerKm: 400,
      cadenceSpm: 120,
    }));
    const down = downsampleTelemetrySeries(pts, 200);
    expect(down.length).toBeLessThanOrEqual(200);
    expect(down[0]!.tSec).toBe(0);
    expect(down[down.length - 1]!.tSec).toBe(pts[pts.length - 1]!.tSec);
  });
});
