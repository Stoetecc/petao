import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { parseLocalDateTimeIsoToUnixInTz } from '../src/server/utils/time.js';
import type {
  FitnessExerciseDTO,
  FitnessWorkoutDTO,
  TrazaMusicStatusDTO,
  TrazaMusicWindowResultDTO,
  WorkoutSoundtrackDTO,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-traza-music-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      initialTrazaMusicBaseUrl: 'https://traza.example.local',
      initialTrazaMusicToken: 'traza-test-secret',
      isProduction: false,
    },
    fetchImpl,
  });
  contexts.push(ctx);
  return ctx;
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie');
  return cookie!.split(';')[0]!;
}

function makeSummary(overrides: Partial<{
  scrobbleCount: number;
  avgBpm: number | null;
  avgEnergy: number | null;
  dominantMood: string | null;
}> = {}) {
  const scrobbleCount = overrides.scrobbleCount ?? 4;
  return {
    scrobbleCount,
    uniqueTracks: scrobbleCount,
    uniqueArtists: 2,
    listeningSec: scrobbleCount > 0 ? 1200 : 0,
    listeningCoverageRatio: scrobbleCount > 0 ? 0.8 : 0,
    firstStartedAt: scrobbleCount > 0 ? 1_760_000_000 : null,
    lastEndedAt: scrobbleCount > 0 ? 1_760_001_200 : null,
    silenceBeforeWindowEndSec: scrobbleCount > 0 ? 120 : null,
    featuresCoverageRatio: scrobbleCount > 0 ? 1 : 0,
    weightedAcoustics: {
      avgBpm: overrides.avgBpm !== undefined ? overrides.avgBpm : 142,
      minBpm: 128,
      maxBpm: 160,
      avgBeatStability: 0.88,
      avgEnergy: overrides.avgEnergy !== undefined ? overrides.avgEnergy : 0.84,
      avgValence: 0.62,
      avgArousal: 0.78,
      avgDanceability: 0.68,
      avgLoudnessLufs: -7.5,
      highEnergyShare: 0.75,
      highArousalShare: 0.75,
      calmShare: 0.05,
      instrumentalShare: 0.1,
    },
    dominantMood: overrides.dominantMood !== undefined ? overrides.dominantMood : 'energetic',
    dominantMacroGenre: 'Rock / Metal',
    topMoods: [{ mood: 'energetic', listeningSec: 900, scrobbles: 3 }],
    topMacroGenres: [{ macroGenre: 'Rock / Metal', listeningSec: 900, scrobbles: 3 }],
    topGenres: [{ genre: 'alternative metal', listeningSec: 900, scrobbles: 3 }],
    topLyricThemes: [{ lyricTheme: 'superación', listeningSec: 900, scrobbles: 3 }],
    topArtists: [{ artistId: 10, artistName: 'Deftones', listeningSec: 720, scrobbles: 2 }],
    topTracks: [
      {
        trackId: 101,
        title: 'My Own Summer',
        artistName: 'Deftones',
        rating: 5,
        listeningSec: 360,
        scrobbles: 1,
        bpm: 142,
        energy: 0.88,
        mood: 'energetic',
      },
    ],
  };
}

afterEach(() => {
  while (contexts.length > 0) {
    try {
      contexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // Ignorar
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Traza Music: timezones, batch cache, completedAt y soundtrack de sesiones', () => {
  it('convierte fechas civiles Europe/Madrid a Unix considerando horario de invierno (CET) y verano (CEST)', () => {
    // 2026-01-15 23:30:00 en Madrid es CET (+01:00) -> 22:30:00 UTC
    const winterUnix = parseLocalDateTimeIsoToUnixInTz('2026-01-15T23:30:00', 'Europe/Madrid');
    expect(winterUnix).toBe(Math.floor(Date.UTC(2026, 0, 15, 22, 30, 0) / 1000));

    // 2026-07-15 23:30:00 en Madrid es CEST (+02:00) -> 21:30:00 UTC
    const summerUnix = parseLocalDateTimeIsoToUnixInTz('2026-07-15T23:30:00', 'Europe/Madrid');
    expect(summerUnix).toBe(Math.floor(Date.UTC(2026, 6, 15, 21, 30, 0) / 1000));

    // Con offset explícito respeta exactamente ese instante
    expect(parseLocalDateTimeIsoToUnixInTz('2026-07-15T21:30:00Z', 'Europe/Madrid')).toBe(summerUnix);
  });

  it('divide peticiones > 200 ventanas en lotes, cachea en SQLite y tolera fallos de red/sync', async () => {
    const batchSizes: number[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/music/windows/batch')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          windows: Array<{ id: string; from?: number; to?: number; at?: number }>;
        };
        batchSizes.push(body.windows.length);
        return new Response(
          JSON.stringify({
            results: body.windows.map((w) => ({
              id: w.id,
              window: {
                from: w.at ?? w.from ?? 0,
                to: w.at ?? w.to ?? 0,
                durationSec: w.at !== undefined ? 0 : (w.to ?? 0) - (w.from ?? 0),
                isPointQuery: w.at !== undefined,
              },
              summary: makeSummary(),
            })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/v1/music/sync')) {
        return new Response('Bad Gateway', { status: 502 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const ctx = createTestContext(fetchMock as unknown as typeof fetch);
    const baseTs = 1_735_689_600; // > 24h en el pasado -> TTL histórico 7 días
    const queries = Array.from({ length: 205 }, (_, i) => ({
      id: `w-${i}`,
      from: baseTs + i * 3600,
      to: baseTs + i * 3600 + 1800,
      include: ['summary'] as Array<'items' | 'summary'>,
    }));

    const first = await ctx.trazaMusic.queryWindowsBatchWithMeta(queries, { cacheKind: 'test' });
    expect(batchSizes).toEqual([200, 5]);
    expect(first.results.size).toBe(205);
    expect(first.fetchedCount).toBe(205);

    // Segunda consulta debe venir 100% de caché SQLite sin llamar a fetch
    const second = await ctx.trazaMusic.queryWindowsBatchWithMeta(queries, { cacheKind: 'test' });
    expect(batchSizes).toEqual([200, 5]);
    expect(second.fromCacheCount).toBe(205);
    expect(second.fetchedCount).toBe(0);

    // triggerSyncIfStale no debe lanzar excepción ante 502
    const syncRes = await ctx.trazaMusic.triggerSyncIfStale(90);
    expect(syncRes).toBeNull();
  });

  it('persiste completedAt en series/rutas, dispara sync post-entreno y devuelve soundtrack + momentos exactos', async () => {
    const syncBodies: Array<{ minFreshnessSec?: number }> = [];
    const workoutStart = Math.floor(Date.now() / 1000) - 3600;
    const set2At = workoutStart + 1200;
    const route1At = workoutStart + 2400;

    const statusPayload: TrazaMusicStatusDTO = {
      app: 'traza',
      totalScrobbles: 65_120,
      latestScrobbleId: 65_120,
      latestPlayedAt: workoutStart + 3000,
      totalTracks: 28_000,
      ratedTracks: 1400,
      tracksWithFeatures: 26_540,
      lastLastfmSyncAt: workoutStart + 3050,
      lastPlexSyncAt: null,
      serverTime: workoutStart + 3100,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      expect(headers.get('X-Traza-Token')).toBe('traza-test-secret');

      if (url.endsWith('/api/v1/music/status')) {
        return new Response(JSON.stringify(statusPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/api/v1/music/sync')) {
        syncBodies.push(JSON.parse(String(init?.body ?? '{}')) as { minFreshnessSec?: number });
        return new Response(JSON.stringify({ ok: true, synced: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/api/v1/music/windows/batch')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          windows: Array<{ id: string; from?: number; to?: number; at?: number }>;
        };
        const results: TrazaMusicWindowResultDTO[] = body.windows.map((w) => {
          if (w.at !== undefined) {
            const isRoute = w.at === route1At;
            return {
              id: w.id,
              window: { from: w.at, to: w.at, durationSec: 0, isPointQuery: true },
              items: [
                {
                  scrobbleId: isRoute ? 902 : 901,
                  startedAt: w.at - 95,
                  endedAt: w.at + 115,
                  rawEndedAt: w.at + 115,
                  durationMs: 210_000,
                  isEstimatedDuration: false,
                  overlapSec: 0,
                  overlapRatio: 1,
                  offsetIntoTrackSec: 95,
                  track: {
                    trackId: isRoute ? 502 : 501,
                    title: isRoute ? 'Digital Bath' : 'My Own Summer',
                    artistName: 'Deftones',
                    albumTitle: 'White Pony',
                    rating: 5,
                    durationMs: 210_000,
                    genres: ['alternative metal'],
                    features: {
                      bpm: 142,
                      beatStability: 0.9,
                      musicalKey: 'C#m',
                      camelotCode: '12A',
                      energy: 0.88,
                      valence: 0.55,
                      arousal: 0.82,
                      danceability: 0.64,
                      acousticness: 0.05,
                      instrumentalness: 0.02,
                      vocalPresence: 0.8,
                      loudnessLufs: -7.1,
                      dynamicRangeDb: 5.5,
                      isLive: false,
                      mood: 'energetic',
                      moods: ['energetic'],
                      macroGenre: 'Rock / Metal',
                      genres: ['alternative metal'],
                      lyricTheme: 'tensión',
                      durationMs: 210_000,
                      extra: null,
                      modelVersion: 'v1',
                      analyzedAt: 1_760_000_000,
                      updatedAt: 1_760_000_000,
                    },
                  },
                },
              ],
            };
          }

          return {
            id: w.id,
            window: {
              from: w.from ?? 0,
              to: w.to ?? 0,
              durationSec: (w.to ?? 0) - (w.from ?? 0),
              isPointQuery: false,
            },
            summary: makeSummary(),
            items: [
              {
                scrobbleId: 901,
                startedAt: set2At - 95,
                endedAt: set2At + 115,
                rawEndedAt: set2At + 115,
                durationMs: 210_000,
                isEstimatedDuration: false,
                overlapSec: 210,
                overlapRatio: 1,
                offsetIntoTrackSec: null,
                track: {
                  trackId: 501,
                  title: 'My Own Summer',
                  artistName: 'Deftones',
                  albumTitle: 'Around the Fur',
                  rating: 5,
                  durationMs: 210_000,
                  genres: ['alternative metal'],
                  features: null,
                },
              },
            ],
          };
        });
        return new Response(JSON.stringify({ results }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const ctx = createTestContext(fetchMock as unknown as typeof fetch);
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    // Test de conexión en Settings
    const testRes = await ctx.app.request('/api/settings/traza-music/test', {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as { ok: boolean; status: TrazaMusicStatusDTO };
    expect(testJson.ok).toBe(true);
    expect(testJson.status.totalScrobbles).toBe(65_120);

    // Crear ejercicio y entrenamiento de fuerza con completedAt
    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Press Banca', muscleGroup: 'chest', equipment: 'barbell' }),
    });
    expect(exRes.status).toBe(201);
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    const wRes = await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Fuerza Push',
        startedAt: workoutStart,
        finishedAt: workoutStart + 3300,
        durationMinutes: 55,
        sets: [
          {
            exerciseId: ex.id,
            setType: 'warmup',
            weightKg: 40,
            reps: 10,
            isCompleted: true,
            completedAt: workoutStart + 400,
          },
          {
            exerciseId: ex.id,
            setType: 'normal',
            weightKg: 90,
            reps: 5,
            rir: 1,
            isCompleted: true,
            completedAt: set2At,
          },
        ],
      }),
    });
    expect(wRes.status).toBe(201);
    const workout = (await wRes.json()) as FitnessWorkoutDTO;
    expect(workout.sets[1]!.completedAt).toBe(set2At);

    // Dar un tick para que el sync fire-and-forget registre la llamada
    await new Promise((r) => setTimeout(r, 20));
    expect(syncBodies).toEqual([{ minFreshnessSec: 90 }]);

    const stRes = await ctx.app.request(`/api/fitness/workouts/${workout.id}/soundtrack`, {
      headers: { Cookie: cookie },
    });
    expect(stRes.status).toBe(200);
    const soundtrack = (await stRes.json()) as WorkoutSoundtrackDTO;
    expect(soundtrack.configured).toBe(true);
    expect(soundtrack.available).toBe(true);
    expect(soundtrack.summary?.weightedAcoustics.avgBpm).toBe(142);
    expect(soundtrack.moments.length).toBeGreaterThanOrEqual(1);
    const prMoment = soundtrack.moments.find((m) => m.targetId === workout.sets[1]!.id);
    expect(prMoment).toBeDefined();
    expect(prMoment?.trackTitle).toBe('My Own Summer');
    expect(prMoment?.offsetIntoTrackSec).toBe(95);
    expect(prMoment?.isExactTimestamp).toBe(true);

    // También comprobar completedAt en escalada indoor
    const climbRes = await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Escalada Natural Climb',
        startedAt: workoutStart,
        finishedAt: workoutStart + 3000,
        durationMinutes: 50,
        climbingRoutes: [
          {
            colors: ['blue'],
            attempts: 2,
            isCompleted: true,
            completedAt: route1At,
          },
        ],
      }),
    });
    expect(climbRes.status).toBe(201);
    const climbWorkout = (await climbRes.json()) as FitnessWorkoutDTO;
    expect(climbWorkout.climbingRoutes[0]!.completedAt).toBe(route1At);

    const climbStRes = await ctx.app.request(`/api/fitness/workouts/${climbWorkout.id}/soundtrack`, {
      headers: { Cookie: cookie },
    });
    expect(climbStRes.status).toBe(200);
    const climbSt = (await climbStRes.json()) as WorkoutSoundtrackDTO;
    expect(climbSt.moments).toHaveLength(1);
    expect(climbSt.moments[0]!.trackTitle).toBe('Digital Bath');
    expect(climbSt.moments[0]!.offsetIntoTrackSec).toBe(95);
  });

  it('deja Traza Music desactivado y sin URL por defecto y exige URL antes de consultar estado', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-traza-default-'));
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
    contexts.push(ctx);

    const pub = ctx.settings.getPublicSettings();
    expect(pub.trazaMusicEnabled).toBe(false);
    expect(pub.trazaMusicBaseUrl).toBe('');
    expect(ctx.trazaMusic.isConfigured()).toBe(false);
    await expect(ctx.trazaMusic.getStatus()).rejects.toThrow(
      'Falta configurar la URL base de Traza Music'
    );
  });
});
