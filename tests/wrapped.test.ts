import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPosterVerdictChips } from '../src/client/components/wrapped/WrappedPosterCanvas.js';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import {
  buildDeterministicHeadline,
  computeMedianClock,
  computeAthleticRadar,
} from '../src/server/services/wrapped.js';
import { sharedLlmQueue } from '../src/server/services/health-coach/llm-queue.js';
import type {
  AnnualWrappedPayloadDTO,
  AnnualWrappedResponseDTO,
  AnnualWrappedStatusDTO,
  FitnessExerciseDTO,
  TrazaMusicWindowResultDTO,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-wrapped-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      initialTrazaMusicBaseUrl: 'https://traza.example.local',
      initialTrazaMusicToken: 'traza-secret',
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
  return res.headers.get('set-cookie')!.split(';')[0]!;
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

describe('Petao Wrapped Anual + Trigger 1 de enero', () => {
  it('genera el Wrapped anual cruzando fuerza, escalada, salud, check-ins, playbook y música de Traza', async () => {
    const ntfyPosts: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/music/windows/batch')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          windows: Array<{ id: string; from?: number; to?: number; at?: number }>;
        };
        const results: TrazaMusicWindowResultDTO[] = body.windows.map((w) => {
          if (w.at !== undefined) {
            return {
              id: w.id,
              window: { from: w.at, to: w.at, durationSec: 0, isPointQuery: true },
              items: [
                {
                  scrobbleId: 5001,
                  startedAt: w.at - 60,
                  endedAt: w.at + 150,
                  rawEndedAt: w.at + 150,
                  durationMs: 210_000,
                  isEstimatedDuration: false,
                  overlapSec: 0,
                  overlapRatio: 1,
                  offsetIntoTrackSec: 60,
                  track: {
                    trackId: 10,
                    title: 'Be Quiet and Drive',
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
          }

          const isSilentClimbing = w.from === 1_770_100_000;
          return {
            id: w.id,
            window: {
              from: w.from ?? 0,
              to: w.to ?? 0,
              durationSec: (w.to ?? 0) - (w.from ?? 0),
              isPointQuery: false,
            },
            summary: {
              scrobbleCount: isSilentClimbing ? 0 : 8,
              uniqueTracks: isSilentClimbing ? 0 : 6,
              uniqueArtists: isSilentClimbing ? 0 : 2,
              listeningSec: isSilentClimbing ? 0 : 2700,
              listeningCoverageRatio: isSilentClimbing ? 0 : 0.75,
              firstStartedAt: isSilentClimbing ? null : (w.from ?? 0),
              lastEndedAt: isSilentClimbing ? null : (w.to ?? 0),
              silenceBeforeWindowEndSec: isSilentClimbing ? null : 180,
              featuresCoverageRatio: isSilentClimbing ? 0 : 1,
              weightedAcoustics: {
                avgBpm: isSilentClimbing ? null : 146,
                minBpm: isSilentClimbing ? null : 120,
                maxBpm: isSilentClimbing ? null : 165,
                avgBeatStability: isSilentClimbing ? null : 0.9,
                avgEnergy: isSilentClimbing ? null : 0.87,
                avgValence: isSilentClimbing ? null : 0.55,
                avgArousal: isSilentClimbing ? null : 0.82,
                avgDanceability: isSilentClimbing ? null : 0.65,
                avgLoudnessLufs: isSilentClimbing ? null : -7.2,
                highEnergyShare: isSilentClimbing ? null : 0.8,
                highArousalShare: isSilentClimbing ? null : 0.8,
                calmShare: isSilentClimbing ? null : 0.1,
                instrumentalShare: isSilentClimbing ? null : 0.05,
              },
              dominantMood: isSilentClimbing ? null : 'energetic',
              dominantMacroGenre: isSilentClimbing ? null : 'Rock / Metal',
              topMoods: isSilentClimbing
                ? []
                : [{ mood: 'energetic', listeningSec: 2700, scrobbles: 8 }],
              topMacroGenres: isSilentClimbing
                ? []
                : [{ macroGenre: 'Rock / Metal', listeningSec: 2700, scrobbles: 8 }],
              topGenres: [],
              topLyricThemes: [],
              topArtists: isSilentClimbing
                ? []
                : [{ artistId: 1, artistName: 'Deftones', listeningSec: 1800, scrobbles: 5 }],
              topTracks: isSilentClimbing
                ? []
                : [
                    {
                      trackId: 10,
                      title: 'Be Quiet and Drive',
                      artistName: 'Deftones',
                      rating: 5,
                      listeningSec: 900,
                      scrobbles: 2,
                      bpm: 146,
                      energy: 0.9,
                      mood: 'energetic',
                    },
                  ],
            },
          };
        });
        return new Response(JSON.stringify({ results }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('ntfy.example.local')) {
        ntfyPosts.push({
          url,
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({ id: 'ntfy-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const ctx = createTestContext(fetchMock as unknown as typeof fetch);
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    ctx.settings.update({
      healthModuleEnabled: true,
      ntfyEnabled: true,
      ntfyBaseUrl: 'https://ntfy.example.local',
      ntfyTopic: 'petao-test',
      ntfyClickUrl: 'https://petao.example.local',
    });

    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Sentadilla', muscleGroup: 'quads', equipment: 'barbell' }),
    });
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    // Sesión 1 (baseline) y Sesión 2 (PR con completedAt exacto + pre-entreno + RIR + HR/kcal) en 2026
    const w1Res = await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Pierna A',
        dateIso: '2026-02-10',
        startedAt: 1_770_700_000,
        finishedAt: 1_770_703_600,
        durationMinutes: 60,
        sets: [
          {
            exerciseId: ex.id,
            weightKg: 100,
            reps: 5,
            rir: 2,
            isCompleted: true,
            completedAt: 1_770_701_200,
          },
        ],
      }),
    });
    const w1 = (await w1Res.json()) as { id: number };

    const w2Res = await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Pierna B',
        dateIso: '2026-06-15',
        startedAt: 1_781_500_000,
        finishedAt: 1_781_503_600,
        durationMinutes: 60,
        preWorkout: true,
        sets: [
          {
            exerciseId: ex.id,
            weightKg: 120,
            reps: 5,
            rir: 0,
            setType: 'failure',
            isCompleted: true,
            completedAt: 1_781_501_800,
          },
        ],
      }),
    });
    const w2 = (await w2Res.json()) as { id: number };

    ctx.dbCtx.sqlite
      .prepare('UPDATE fitness_workouts SET avg_hr_bpm = ?, calories_kcal = ? WHERE id = ?')
      .run(134, 380, w1.id);
    ctx.dbCtx.sqlite
      .prepare('UPDATE fitness_workouts SET avg_hr_bpm = ?, calories_kcal = ? WHERE id = ?')
      .run(142, 420, w2.id);

    // Sesión 3: Escalada indoor en silencio
    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Escalada Bloque',
        dateIso: '2026-03-04',
        startedAt: 1_770_100_000,
        finishedAt: 1_770_103_600,
        durationMinutes: 60,
        climbingRoutes: [
          { colors: ['yellow'], attempts: 4, isCompleted: true },
          { colors: ['green'], attempts: 1, isCompleted: true },
        ],
      }),
    });

    // Salud, cuerpo, check-in y chat del Coach
    await ctx.app.request('/api/fitness/health-logs', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dateIso: '2026-06-15',
        steps: 14_500,
        distanceMeters: 10_800,
        activeCaloriesKcal: 650,
        activeMinutes: 75,
        sleepMinutes: 480,
        sleepDeepMinutes: 105,
        sleepRemMinutes: 110,
        sleepStartAt: '2026-06-14T23:30:00',
        sleepEndAt: '2026-06-15T07:30:00',
        restingHrBpm: 50,
        hrvMs: 84,
      }),
    });

    await ctx.app.request('/api/fitness/body-metrics', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dateIso: '2026-02-01',
        weightKg: 76.5,
        bodyFatPct: 16.5,
        muscleMassKg: 35.0,
      }),
    });
    await ctx.app.request('/api/fitness/body-metrics', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dateIso: '2026-10-01',
        weightKg: 74.2,
        bodyFatPct: 14.2,
        muscleMassKg: 36.1,
      }),
    });

    await ctx.app.request('/api/checkins/2026-06-15', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        energyScore: 2,
        stressScore: 4,
        tags: ['buen_descanso'],
        discomforts: { shoulder: 2 },
      }),
    });

    const threadInfo = ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO coach_chat_threads (title, created_at, updated_at) VALUES ('Consulta', 1781505000, 1781505000)`
      )
      .run();
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO coach_chat_messages (thread_id, role, content, created_at)
         VALUES (?, 'user', '¿Cómo ajusto el volumen?', 1781505000)`
      )
      .run(threadInfo.lastInsertRowid);

    const statusRes = await ctx.app.request('/api/wrapped', { headers: { Cookie: cookie } });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as AnnualWrappedStatusDTO;
    expect(statusJson.availableYears).toContain(2026);

    const wrappedRes = await ctx.app.request('/api/wrapped/2026', {
      headers: { Cookie: cookie },
    });
    expect(wrappedRes.status).toBe(200);
    const wrapped = (await wrappedRes.json()) as AnnualWrappedResponseDTO;

    expect(wrapped.year).toBe(2026);
    expect(wrapped.payload.overview.totalWorkouts).toBe(3);
    expect(wrapped.payload.strength.totalPrs).toBe(1);
    // En Wrapped 2.0, solo 2 sesiones de un ejercicio no bastan para proclamar salto anual de e1RM
    expect(wrapped.payload.strength.biggestE1RmGain).toBeNull();
    expect(wrapped.payload.strength.avgRir).toBe(1);
    expect(wrapped.payload.strength.failureOrDropSets).toBe(1);
    expect(wrapped.payload.strength.preWorkoutSessions).toBe(1);
    expect(wrapped.payload.strength.preWorkoutPct).toBe(33);
    expect(wrapped.payload.strength.favoriteEquipment?.id).toBe('barbell');
    expect(wrapped.payload.strength.favoriteEquipment?.label).toBe('Barra');
    expect(wrapped.payload.strength.avgWorkoutHrBpm).toBe(138);
    expect(wrapped.payload.strength.totalWorkoutCaloriesKcal).toBe(800);
    expect(wrapped.payload.climbing.completedRoutes).toBe(2);
    expect(wrapped.payload.climbing.nemesisRoute?.attempts).toBe(4);
    expect(wrapped.payload.health.bestRecoveryNight?.hrvMs).toBe(84);
    expect(wrapped.payload.health.medianBedtime).toBe('23:30');
    expect(wrapped.payload.health.medianWakeTime).toBe('07:30');
    expect(wrapped.payload.health.chronotypeLabel).toBe('Ritmo equilibrado');
    expect(wrapped.payload.health.deepSleepHours).toBe(1.8);
    expect(wrapped.payload.health.remSleepHours).toBe(1.8);
    expect(wrapped.payload.health.totalActiveCaloriesKcal).toBe(650);
    expect(wrapped.payload.health.minRestingHrBpm).toBe(50);
    expect(wrapped.payload.habitsAndBody.weightDeltaKg).toBe(-2.3);
    expect(wrapped.payload.habitsAndBody.bodyFatDeltaPct).toBe(-2.3);
    expect(wrapped.payload.habitsAndBody.muscleMassDeltaKg).toBe(1.1);
    expect(wrapped.payload.habitsAndBody.avgEnergyScore).toBe(2);
    expect(wrapped.payload.habitsAndBody.avgStressScore).toBe(4);
    expect(wrapped.payload.habitsAndBody.disciplinedLowEnergyWorkouts).toBe(1);
    expect(wrapped.payload.habitsAndBody.topDiscomfort).toEqual({
      zoneId: 'shoulder',
      label: 'Hombro',
      daysCount: 1,
    });
    expect(wrapped.payload.coach.coachChatCount).toBe(1);
    expect(wrapped.payload.coach.athleticRadar).toBeDefined();
    for (const val of Object.values(wrapped.payload.coach.athleticRadar)) {
      expect(val).toBeGreaterThanOrEqual(15);
      expect(val).toBeLessThanOrEqual(99);
    }
    expect(wrapped.payload.coach.athleticProfile.source).toBe('deterministic');
    expect(wrapped.payload.coach.athleticProfile.signatureStrength.title).toBe('Sentadilla');

    // Música: 2 entrenos con música y 1 en silencio (modo monje 33%)
    expect(wrapped.payload.music.hasData).toBe(true);
    expect(wrapped.payload.music.workoutsWithMusic).toBe(2);
    expect(wrapped.payload.music.silentWorkouts).toBe(1);
    expect(wrapped.payload.music.monkModePct).toBe(33);
    expect(wrapped.payload.music.topTracks[0]?.title).toBe('Be Quiet and Drive');
    expect(wrapped.payload.music.talismanTracks[0]?.isExactTimestamp).toBe(true);

    // Trigger del 1 de enero: no dispara el 31 de dic ni el 1 de ene a las 08:30
    const dec31 = new Date('2026-12-31T23:00:00+01:00');
    expect((await ctx.wrapped.checkNewYearTriggerAndNotify(dec31)).triggered).toBe(false);
    const jan1Early = new Date('2027-01-01T08:30:00+01:00');
    expect((await ctx.wrapped.checkNewYearTriggerAndNotify(jan1Early)).triggered).toBe(false);

    // El 1 de enero a las 09:10 congela 2026 (isPreview=false) y envía ntfy directamente si no está desbloqueado para LLM
    const jan1Morning = new Date('2027-01-01T09:10:00+01:00');
    const firstTrigger = await ctx.wrapped.checkNewYearTriggerAndNotify(jan1Morning);
    expect(firstTrigger.triggered).toBe(true);
    expect(firstTrigger.year).toBe(2026);
    expect(firstTrigger.notified).toBe(true);
    expect(ntfyPosts).toHaveLength(1);
    expect(ntfyPosts[0]!.body.click).toBe('https://petao.example.local/wrapped/2026');

    // Llamada posterior tras notificar es idempotente y no reenvía ntfy
    const thirdTrigger = await ctx.wrapped.checkNewYearTriggerAndNotify(
      new Date('2027-01-01T13:00:00+01:00')
    );
    expect(thirdTrigger.triggered).toBe(false);
    expect(ntfyPosts).toHaveLength(1);

    // POST /api/wrapped/2026/generate regenera limpiamente
    const regenRes = await ctx.app.request('/api/wrapped/2026/generate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ useLlm: false }),
    });
    expect(regenRes.status).toBe(200);
  });

  it('reinicia bestWeeklyStreak ante semanas vacías, calcula monthlyWorkouts y YoY', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T12:00:00+01:00') });
    try {
      const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
    ctx.settings.update({ fitnessWeeklyWorkoutGoal: 2 });

    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Press Banca', muscleGroup: 'chest', equipment: 'barbell' }),
    });
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    // 2025: 2 entrenos en semana 2 (ene), hueco en semana 3, 2 en semana 4 (ene), 2 en semana 5 (ene/feb) -> racha máx = 2 (no 3)
    const dates2025 = [
      { dateIso: '2025-01-06', ts: 1_736_160_000 },
      { dateIso: '2025-01-08', ts: 1_736_332_800 },
      { dateIso: '2025-01-20', ts: 1_737_369_600 },
      { dateIso: '2025-01-22', ts: 1_737_542_400 },
      { dateIso: '2025-01-27', ts: 1_737_974_400 },
      { dateIso: '2025-01-29', ts: 1_738_147_200 },
    ];
    for (const [idx, d] of dates2025.entries()) {
      await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `Banca ${idx}`,
          dateIso: d.dateIso,
          startedAt: d.ts,
          finishedAt: d.ts + 3600,
          durationMinutes: 60,
          sets: [{ exerciseId: ex.id, weightKg: 80, reps: 5, isCompleted: true }],
        }),
      });
    }

    // Separar semana 2 y semana 4 pero sin semana 5 en 2026 para validar racha = 1 con hueco
    const dates2026 = [
      { dateIso: '2026-01-05', ts: 1_767_610_000 },
      { dateIso: '2026-01-07', ts: 1_767_782_800 },
      { dateIso: '2026-02-02', ts: 1_770_029_200 },
      { dateIso: '2026-02-04', ts: 1_770_202_000 },
    ];
    for (const [idx, d] of dates2026.entries()) {
      await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `Banca26 ${idx}`,
          dateIso: d.dateIso,
          startedAt: d.ts,
          finishedAt: d.ts + 3600,
          durationMinutes: 60,
          sets: [{ exerciseId: ex.id, weightKg: 90, reps: 5, isCompleted: true }],
        }),
      });
    }

    const w2025 = (await (
      await ctx.app.request('/api/wrapped/2025', { headers: { Cookie: cookie } })
    ).json()) as AnnualWrappedResponseDTO;
    expect(w2025.payload.overview.bestWeeklyStreak).toBe(2);
    expect(w2025.payload.overview.monthlyWorkouts).toHaveLength(12);
    expect(w2025.payload.overview.monthlyWorkouts?.[0]?.workouts).toBe(6);

    const w2026 = (await (
      await ctx.app.request('/api/wrapped/2026', { headers: { Cookie: cookie } })
    ).json()) as AnnualWrappedResponseDTO;
    expect(w2026.payload.overview.bestWeeklyStreak).toBe(1);
    expect(w2026.payload.overview.monthlyWorkouts?.[0]?.workouts).toBe(2);
    expect(w2026.payload.overview.monthlyWorkouts?.[1]?.workouts).toBe(2);
    expect(w2026.payload.overview.yearOverYear).toEqual({
      prevYear: 2025,
      workoutsDelta: -2,
      workoutsDeltaPct: null,
      volumeTonsDelta: -0.6,
      totalHoursDelta: -2,
      isYtdComparison: true,
      cutoffMmDd: '12-30',
    });
    } finally {
      vi.useRealTimers();
    }
  });

  it('usa fallback de canción talismán si exactPrMoments no devuelve ítems y dispara ntfy el 2 de enero incluyendo PRs de escalada', async () => {
    const ntfyPosts: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/music/windows/batch')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          windows: Array<{ id: string; from?: number; to?: number; at?: number }>;
        };
        const results: TrazaMusicWindowResultDTO[] = body.windows.map((w) => {
          if (w.at !== undefined) {
            return {
              id: w.id,
              window: { from: w.at, to: w.at, durationSec: 0, isPointQuery: true },
              items: [],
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
            summary: {
              scrobbleCount: 4,
              uniqueTracks: 2,
              uniqueArtists: 1,
              listeningSec: 900,
              listeningCoverageRatio: 0.5,
              firstStartedAt: w.from ?? 0,
              lastEndedAt: w.to ?? 0,
              silenceBeforeWindowEndSec: 60,
              featuresCoverageRatio: 1,
              weightedAcoustics: {
                avgBpm: 132,
                minBpm: 120,
                maxBpm: 145,
                avgBeatStability: 0.88,
                avgEnergy: 0.82,
                avgValence: 0.5,
                avgArousal: 0.78,
                avgDanceability: 0.6,
                avgLoudnessLufs: -7.5,
                highEnergyShare: 0.75,
                highArousalShare: 0.75,
                calmShare: 0.15,
                instrumentalShare: 0.1,
              },
              dominantMood: 'energetic',
              dominantMacroGenre: 'Rock / Metal',
              topMoods: [{ mood: 'energetic', listeningSec: 900, scrobbles: 4 }],
              topMacroGenres: [{ macroGenre: 'Rock / Metal', listeningSec: 900, scrobbles: 4 }],
              topGenres: [],
              topLyricThemes: [],
              topArtists: [{ artistId: 1, artistName: 'Tool', listeningSec: 900, scrobbles: 4 }],
              topTracks: [
                {
                  trackId: 99,
                  title: 'The Pot',
                  artistName: 'Tool',
                  rating: 5,
                  listeningSec: 600,
                  scrobbles: 3,
                  bpm: 132,
                  energy: 0.85,
                  mood: 'energetic',
                },
              ],
            },
          };
        });
        return new Response(JSON.stringify({ results }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('ntfy.example.local')) {
        ntfyPosts.push({
          url,
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({ id: 'ntfy-2' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const ctx = createTestContext(fetchMock as unknown as typeof fetch);
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
    ctx.settings.update({
      healthModuleEnabled: true,
      ntfyEnabled: true,
      ntfyBaseUrl: 'https://ntfy.example.local',
      ntfyTopic: 'petao-test',
      ntfyClickUrl: 'https://petao.example.local',
    });

    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Peso Muerto', muscleGroup: 'hamstrings', equipment: 'barbell' }),
    });
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    // Sesiones baseline previas (la primera sesión establece baseline, la segunda marca PR)
    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Tirón Base',
        dateIso: '2026-05-01',
        startedAt: 1_777_622_400,
        finishedAt: 1_777_626_000,
        durationMinutes: 60,
        sets: [{ exerciseId: ex.id, weightKg: 100, reps: 5, isCompleted: true }],
      }),
    });

    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Escalada Base',
        dateIso: '2026-05-02',
        startedAt: 1_777_708_800,
        finishedAt: 1_777_712_400,
        durationMinutes: 60,
        climbingRoutes: [{ colors: ['yellow'], attempts: 1, isCompleted: true }],
      }),
    });

    // Entreno con PR y completedAt, donde point-query no devuelve ítems -> debe activar fallback de sesión
    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Tirón A',
        dateIso: '2026-05-10',
        startedAt: 1_778_400_000,
        finishedAt: 1_778_403_600,
        durationMinutes: 60,
        sets: [
          {
            exerciseId: ex.id,
            weightKg: 140,
            reps: 5,
            isCompleted: true,
            completedAt: 1_778_401_200,
          },
        ],
      }),
    });

    // Escalada con 1 PR de escalada
    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Escalada PR',
        dateIso: '2026-05-12',
        startedAt: 1_778_572_800,
        finishedAt: 1_778_576_400,
        durationMinutes: 60,
        climbingRoutes: [{ colors: ['red'], attempts: 2, isCompleted: true }],
      }),
    });

    const wrapped = (await (
      await ctx.app.request('/api/wrapped/2026', { headers: { Cookie: cookie } })
    ).json()) as AnnualWrappedResponseDTO;
    expect(wrapped.payload.music.talismanTracks[0]?.title).toBe('The Pot');
    expect(wrapped.payload.music.talismanTracks[0]?.isExactTimestamp).toBe(false);

    // El 2 de enero dispara aunque el 1 de enero no se hubiera ejecutado, y suma PRs fuerza + escalada (2 PRs)
    const jan2 = new Date('2027-01-02T10:15:00+01:00');
    const triggerRes = await ctx.wrapped.checkNewYearTriggerAndNotify(jan2);
    expect(triggerRes.triggered).toBe(true);
    expect(triggerRes.notified).toBe(true);
    expect(ntfyPosts).toHaveLength(1);
    expect(String(ntfyPosts[0]!.body.message)).toContain('2 PRs');

    // Idempotente el 3 de enero
    const jan3 = new Date('2027-01-03T10:15:00+01:00');
    expect((await ctx.wrapped.checkNewYearTriggerAndNotify(jan3)).triggered).toBe(false);
    expect(ntfyPosts).toHaveLength(1);
  });

  it('selecciona hasta 3 chips no redundantes para el veredicto del póster y genera headline determinista <= 90 chars', () => {
    const basePayload = {
      year: 2026,
      isPreview: true,
      isUnlocked: true,
      unlockProgress: { workouts: 154, targetWorkouts: 5, trackedDays: 148, targetTrackedDays: 14 },
      generatedAt: 1_790_000_000,
      overview: {
        totalWorkouts: 154,
        strengthSessions: 120,
        climbingSessions: 34,
        cardioSessions: 0,
        otherSessions: 0,
        activeDays: 148,
        totalMinutes: 9642,
        totalHours: 160.7,
        bestWeeklyStreak: 8,
        weeklyGoal: 3,
        firstActiveMonth: 1,
        favoriteWeekday: 'Lunes',
        favoriteTimeSlot: 'Tarde',
        peakMonth: { monthLabel: 'Octubre', workouts: 20 },
      },
      strength: {
        totalVolumeKg: 25_500,
        volumeTons: 25.5,
        equivalenceLabel: '',
        totalSets: 480,
        totalPrs: 4,
        topExercise: { name: 'Press Banca', setsCount: 92, volumeKg: 8000 },
        biggestE1RmGain: {
          name: 'Sentadilla',
          startE1RmKg: 100,
          endE1RmKg: 120,
          deltaKg: 20,
          deltaPct: 20,
        },
      },
      anatomy: { totalEffectiveSets: 400, topGroups: [], neglectedGroup: null },
      climbing: {
        sessionsCount: 34,
        totalRoutes: 40,
        completedRoutes: 6,
        sendRatePct: 15,
        flashCount: 2,
        flashRatePct: 33,
        totalAttempts: 60,
        prCount: 1,
        bestGradeLabel: '6b',
        verticalMetersEst: 200,
        verticalEquivalence: '',
        colorBreakdown: [],
        nemesisRoute: null,
      },
      health: {
        loggedDays: 100,
        totalSteps: 900_000,
        totalKm: 650,
        geoEquivalence: '',
        avgDailySteps: 9000,
        totalSleepHours: 700,
        totalSleepDays: 100,
        deepAndRemPct: 40,
        avgHrvMs: 68,
        avgRestingHrBpm: 52,
        bestRecoveryNight: null,
        q1VsQ4: { q1Hrv: null, q4Hrv: null, q1Rhr: null, q4Rhr: null },
      },
      habitsAndBody: {
        checkinDays: 50,
        bestEnergyMonth: null,
        topTags: [],
        topCorrelation: null,
        weightStartKg: null,
        weightEndKg: null,
        weightDeltaKg: null,
      },
      music: {
        configured: true,
        hasData: true,
        listeningWorkoutHours: 120,
        workoutsWithMusic: 120,
        silentWorkouts: 34,
        monkModePct: 22,
        avgWorkoutBpm: 150,
        avgWorkoutEnergy: 0.9,
        dominantMood: 'energetic',
        dominantMacroGenre: 'Metal',
        topTracks: [{ title: 'Song', artistName: 'Artist', scrobbles: 30, listeningMin: 120 }],
        topArtists: [{ artistName: 'Artist', scrobbles: 100, listeningMin: 400 }],
        talismanTracks: [],
        bestHrvNightMusic: null,
      },
      coach: {
        archetypeId: 'atleta_hibrido',
        archetypeTitle: 'Atleta Híbrido',
        archetypeReason: 'Combinaste fuerza y escalada.',
        playbookLaws: [],
        narrative: {
          source: 'deterministic',
          headline: 'Constancia en 2026',
          archetypeTitle: 'Atleta Híbrido',
          archetypeTagline: 'Combinaste fuerza y escalada.',
          compassHighlights: [],
          model: null,
        },
        athleticRadar: {
          consistency: 80,
          strength: 82,
          endurance: 74,
          progression: 78,
          recovery: 76,
          versatility: 84,
        },
        athleticProfile: {
          promptVersion: 3,
          source: 'deterministic',
          model: null,
          tier: 'elite',
          disciplineTag: 'Fuerza + Escalada',
          title: 'Atleta Híbrido',
          motto: 'Combinaste fuerza y escalada.',
          signatureStrength: { title: 'Press Banca', detail: '92 series' },
          keyHabit: { title: 'Lunes', detail: 'Tarde' },
          competitiveEdge: { title: 'Sentadilla', detail: '+20%' },
          blindSpot: { title: 'Contexto', detail: 'Sin molestias' },
          seasonChronicle: 'Crónica.',
          honestAudit: 'Auditoría.',
        },
      },
      poster: {
        title: 'PETAO WRAPPED 2026',
        subtitle: 'Avance 2026',
        archetypeTitle: 'Atleta Híbrido',
        stats: [],
      },
    } as AnnualWrappedPayloadDTO;

    // Con música + fuerza + biometría: prioriza racha, e1RM y HRV (3 chips)
    const chipsWithMusic = buildPosterVerdictChips(basePayload);
    expect(chipsWithMusic).toHaveLength(3);
    expect(chipsWithMusic.map((c) => c.text)).toEqual([
      '🔥 Racha 8 sem',
      '📈 Sentadilla +20%',
      '❤️ HRV 68 ms',
    ]);

    // Sin música (la card #6 ya muestra Mejor racha) y sin e1RM ni HRV: cae a sueño, grado máx y mes pico
    const noMusicPayload: AnnualWrappedPayloadDTO = {
      ...basePayload,
      strength: { ...basePayload.strength, biggestE1RmGain: null },
      health: { ...basePayload.health, avgHrvMs: null },
      music: { ...basePayload.music, hasData: false, topTracks: [] },
    };
    const chipsNoMusic = buildPosterVerdictChips(noMusicPayload);
    expect(chipsNoMusic).toHaveLength(3);
    expect(chipsNoMusic.map((c) => c.text)).toEqual([
      '😴 7.0 h/n',
      '🧗 Máx 6b',
      '📅 Pico: Octubre',
    ]);

    // Sin música pero con topTrack vacío vs con topExercise cuando card #5 mostró series
    const minimalPayload: AnnualWrappedPayloadDTO = {
      ...noMusicPayload,
      climbing: { ...basePayload.climbing, sessionsCount: 0, bestGradeLabel: null },
      health: { ...noMusicPayload.health, totalSteps: 0, totalSleepHours: 0, totalSleepDays: 0 },
    };
    const minimalChips = buildPosterVerdictChips(minimalPayload);
    // Card #5 mostró series y callout inferior muestra topExercise, así que solo queda mes pico
    expect(minimalChips.map((c) => c.text)).toEqual(['📅 Pico: Octubre']);

    // Headline determinista no repite sesiones/PRs y respeta <= 90 caracteres
    const h1 = buildDeterministicHeadline({
      year: 2026,
      isPreview: true,
      totalWorkouts: 154,
      activeDays: 148,
      bestWeeklyStreak: 8,
      peakMonth: { monthLabel: 'Octubre', workouts: 20 },
      biggestE1RmGain: { name: 'Sentadilla', deltaPct: 20 },
    });
    expect(h1).toBe('Constancia en 2026: 8 sem en racha y +20% en Sentadilla');
    expect(h1.length).toBeLessThanOrEqual(90);

    const hLong = buildDeterministicHeadline({
      year: 2026,
      isPreview: false,
      totalWorkouts: 80,
      activeDays: 75,
      bestWeeklyStreak: 6,
      peakMonth: { monthLabel: 'Mayo', workouts: 12 },
      biggestE1RmGain: {
        name: 'Peso Muerto Rumano Unilateral con Mancuerna y Pausa Excéntrica Lenta en Banco',
        deltaPct: 18,
      },
    });
    expect(hLong.length).toBeLessThanOrEqual(90);
    expect(hLong.endsWith('…')).toBe(true);

    const hFallback = buildDeterministicHeadline({
      year: 2026,
      isPreview: false,
      totalWorkouts: 40,
      activeDays: 38,
      bestWeeklyStreak: 2,
      peakMonth: { monthLabel: 'Marzo', workouts: 9 },
      biggestE1RmGain: null,
    });
    expect(hFallback).toBe('Cierre de 2026: 38 días activos con pico en Marzo');
  });

  it('calcula medianas de sueño cruzando medianoche y radar atlético acotado en 15..99', () => {
    const med = computeMedianClock([23 * 60 + 30, 0 * 60 + 30], true);
    expect(med?.hhmm).toBe('00:00');
    const wake = computeMedianClock([7 * 60 + 15, 7 * 60 + 45], false);
    expect(wake?.hhmm).toBe('07:30');
    expect(computeMedianClock([], true)).toBeNull();

    const low = computeAthleticRadar({
      totalWorkouts: 0,
      strengthSessions: 0,
      volumeTons: 0,
      totalSets: 0,
      totalPrs: 0,
      biggestE1RmGainPct: 0,
      biggestE1RmConsolidated: false,
      climbingSessions: 0,
      completedRoutes: 0,
      flashRatePct: null,
      climbPrCount: 0,
      cardioSessions: 0,
      cardioDistanceKm: 0,
      cardioElevationGainM: 0,
      aerobicEfficiencyDeltaPct: null,
      walkingSessions: 0,
      activeDays: 0,
      weeksMeetingGoal: 0,
      activeSpanWeeks: 0,
      bestWeeklyStreak: 0,
      totalHours: 0,
      totalKm: 0,
      totalActiveMinutes: 0,
      loggedDays: 0,
      avgHrvMs: null,
      deepAndRemPct: null,
      totalSleepDays: 0,
      avgRestingHrBpm: null,
      avgRir: null,
      perceivedDifficultyLogged: 0,
      checkinDays: 0,
      disciplinedLowEnergyWorkouts: 0,
      activePatternCount: 0,
      uniqueExercisesCount: 0,
      yoyWorkoutsDeltaPct: null,
      healthModuleEnabled: false,
    });
    for (const v of Object.values(low)) {
      expect(v).toBeGreaterThanOrEqual(15);
      expect(v).toBeLessThanOrEqual(99);
    }

    const high = computeAthleticRadar({
      totalWorkouts: 280,
      strengthSessions: 200,
      volumeTons: 900,
      totalSets: 4000,
      totalPrs: 40,
      biggestE1RmGainPct: 50,
      biggestE1RmConsolidated: true,
      climbingSessions: 80,
      completedRoutes: 120,
      flashRatePct: 90,
      climbPrCount: 20,
      cardioSessions: 60,
      cardioDistanceKm: 800,
      cardioElevationGainM: 12_000,
      aerobicEfficiencyDeltaPct: 14,
      walkingSessions: 120,
      activeDays: 300,
      weeksMeetingGoal: 50,
      activeSpanWeeks: 52,
      bestWeeklyStreak: 30,
      totalHours: 400,
      totalKm: 3000,
      totalActiveMinutes: 15_000,
      loggedDays: 365,
      avgHrvMs: 110,
      deepAndRemPct: 55,
      totalSleepDays: 365,
      avgRestingHrBpm: 42,
      avgRir: 2,
      perceivedDifficultyLogged: 200,
      checkinDays: 300,
      disciplinedLowEnergyWorkouts: 30,
      activePatternCount: 5,
      uniqueExercisesCount: 40,
      yoyWorkoutsDeltaPct: 30,
      healthModuleEnabled: true,
    });
    for (const v of Object.values(high)) {
      expect(v).toBeGreaterThanOrEqual(95);
      expect(v).toBeLessThanOrEqual(99);
    }
  });

  it('genera el Perfil Atlético con 1 sola llamada LLM usando métricas ampliadas y soporta regenerate-profile', async () => {
    let llmCallCount = 0;
    let lastPromptBody = '';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/chat/completions')) {
        llmCallCount += 1;
        lastPromptBody = String(init?.body ?? '');
        const isRegen = llmCallCount > 1;
        return new Response(
          JSON.stringify({
            model: 'qwen-test-30b',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    tier: 'consolidado',
                    disciplineTag: 'Fuerza Base',
                    title: isRegen ? 'Motor de Progresión' : 'Bloque de Fuerza',
                    motto: isRegen
                      ? 'Más consistencia, menos excusas.'
                      : 'Construyendo base sólida en sentadilla.',
                    signatureStrength: { title: 'Sentadilla', detail: 'Trabajo base constante' },
                    keyHabit: { title: 'Pre-entreno', detail: 'Presente en sesiones clave' },
                    competitiveEdge: { title: 'Adherencia', detail: 'Entrena incluso con sueño corto' },
                    blindSpot: { title: 'Sueño corto', detail: 'Margen claro en descanso' },
                    seasonChronicle: isRegen
                      ? 'Crónica regenerada de tu temporada de fuerza.'
                      : 'Crónica deportiva con datos reales de fuerza, sueño y estrés.',
                    honestAudit: 'Mucho esfuerzo con poco sueño: prioriza descanso.',
                    headline: 'Temporada sólida de fuerza en 2026',
                    archetypeTagline: 'Progreso sostenido pese al sueño corto.',
                    compassHighlights: [
                      'Proteger 7.5 h de sueño',
                      'Mantener progresión en sentadilla',
                      'Añadir más trabajo de tirón',
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const ctx = createTestContext(fetchMock as unknown as typeof fetch);
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
    ctx.settings.update({
      healthModuleEnabled: true,
      llmBaseUrl: 'http://llm.example.local/v1',
      coachModelSynth: 'qwen-test-30b',
    });

    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Sentadilla', muscleGroup: 'quads', equipment: 'barbell' }),
    });
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    // 5 sesiones para desbloquear Wrapped 2.0 y habilitar LLM
    for (let i = 0; i < 5; i += 1) {
      await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `Fuerza ${i + 1}`,
          dateIso: `2026-04-1${i}`,
          startedAt: 1_775_800_000 + i * 86400,
          finishedAt: 1_775_803_600 + i * 86400,
          durationMinutes: 60,
          preWorkout: i === 0,
          notes: i === 0 ? 'Casi me muero en la última serie' : undefined,
          sets: [{ exerciseId: ex.id, weightKg: 100 + i * 2.5, reps: 5, rir: 1, isCompleted: true }],
        }),
      });
    }

    await ctx.app.request('/api/fitness/health-logs', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dateIso: '2026-04-10',
        sleepMinutes: 300,
        sleepStartAt: '2026-04-10T01:45:00',
        sleepEndAt: '2026-04-10T06:45:00',
        hrvMs: 58,
      }),
    });

    await ctx.app.request('/api/checkins/2026-04-10', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        energyScore: 2,
        stressScore: 4,
        notes: 'Dormí fatal pero fui al gym igual',
      }),
    });

    const genRes = await ctx.app.request('/api/wrapped/2026/generate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ useLlm: true }),
    });
    expect(genRes.status).toBe(200);
    const genJson = (await genRes.json()) as AnnualWrappedResponseDTO;

    expect(llmCallCount).toBe(1);
    expect(lastPromptBody).toContain('chronotypeLabel');
    expect(lastPromptBody).toContain('avgRir');
    expect(lastPromptBody).toContain('athleticRadar');
    expect(lastPromptBody).toContain('anecdotes');
    expect(lastPromptBody).toContain('sleepExtremes');
    expect(lastPromptBody).toContain('fullMuscleMap');
    expect(lastPromptBody).toContain('Casi me muero en la última serie');
    expect(lastPromptBody).toContain('Dormí fatal pero fui al gym igual');
    expect(genJson.payload.coach.athleticProfile.source).toBe('llm');
    expect(genJson.payload.coach.athleticProfile.promptVersion).toBe(3);
    expect(genJson.payload.coach.athleticProfile.title).toBe('Bloque de Fuerza');
    expect(genJson.payload.coach.archetypeTitle).toBe('Bloque de Fuerza');
    expect(genJson.payload.poster.archetypeTitle).toBe('Bloque de Fuerza');
    expect(genJson.payload.coach.narrative.source).toBe('llm');

    const regenRes = await ctx.app.request('/api/wrapped/2026/regenerate-profile', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(regenRes.status).toBe(200);
    const regenJson = (await regenRes.json()) as AnnualWrappedResponseDTO;

    expect(llmCallCount).toBe(2);
    expect(regenJson.payload.coach.athleticProfile.title).toBe('Motor de Progresión');
    expect(regenJson.payload.coach.athleticProfile.promptVersion).toBe(3);
    expect(regenJson.payload.poster.archetypeTitle).toBe('Motor de Progresión');

    // Persiste en snapshot
    const cachedRes = await ctx.app.request('/api/wrapped/2026', {
      headers: { Cookie: cookie },
    });
    const cachedJson = (await cachedRes.json()) as AnnualWrappedResponseDTO;
    expect(cachedJson.payload.coach.athleticProfile.title).toBe('Motor de Progresión');
    expect(llmCallCount).toBe(2);

    // Snapshot con promptVersion antiguo se regenera automáticamente
    const legacyPayload = {
      ...cachedJson.payload,
      coach: {
        ...cachedJson.payload.coach,
        athleticProfile: { ...cachedJson.payload.coach.athleticProfile, promptVersion: 1 },
      },
    };
    ctx.dbCtx.sqlite
      .prepare('UPDATE annual_wrapped_snapshots SET payload_json = ?, locales_cache_json = NULL WHERE year = 2026')
      .run(JSON.stringify(legacyPayload));
    const refreshedRes = await ctx.app.request('/api/wrapped/2026?useLlm=1', {
      headers: { Cookie: cookie },
    });
    const refreshedJson = (await refreshedRes.json()) as AnnualWrappedResponseDTO;
    expect(refreshedJson.payload.coach.athleticProfile.promptVersion).toBe(3);
    expect(llmCallCount).toBe(3);
  });

  it('corta el bucle de Año Nuevo sin ntfy, no dispara en años vacíos, invalida preview al cambiar de año, excluye warmups y respeta healthModuleEnabled=false', async () => {
    let llmCalls = 0;
    const ntfyCalls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/chat/completions')) {
        llmCalls += 1;
        return new Response(
          JSON.stringify({
            model: 'qwen-test',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    characterClass: 'Escalador de Hierro',
                    title: 'Sin Sueño Registrado',
                    rarity: 'raro',
                    battleCry: '«A por otro bloque.»',
                    weaponName: 'Dominadas',
                    weaponNote: '1 serie efectiva',
                    relicName: 'Magnesio',
                    relicNote: 'Siempre a mano',
                    passiveBuffTitle: 'Constancia',
                    passiveBuffText: 'Sin excusas.',
                    kryptoniteTitle: 'Bloque rojo',
                    kryptoniteText: 'Pendiente de encadenar.',
                    epicLore: 'Crónica sin salud.',
                    dmRoast: 'Roast sin salud.',
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('ntfy.example.local')) {
        ntfyCalls.push(url);
        return new Response(JSON.stringify({ id: 'n1' }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const ctx = createTestContext(fetchMock as unknown as typeof fetch);
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
    ctx.settings.update({
      healthModuleEnabled: false,
      ntfyEnabled: false,
      ntfyBaseUrl: 'https://ntfy.example.local',
      ntfyTopic: 'petao-test',
      llmBaseUrl: 'http://llm.example.local/v1',
      coachModelSynth: 'qwen-test',
    });

    // 1. Año anterior completamente vacío -> NO genera snapshot ni notifica
    const emptyTrigger = await ctx.wrapped.checkNewYearTriggerAndNotify(
      new Date('2027-01-01T10:05:00+01:00')
    );
    expect(emptyTrigger).toEqual({ triggered: false, year: 2026, notified: false });
    expect(llmCalls).toBe(0);

    // 2. Añadimos datos en 2026: entreno (con 1 warmup + 1 efectiva), escalada fallida (proyecto), y un log antiguo de salud (que debe ignorarse)
    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Dominadas', muscleGroup: 'back', equipment: 'barbell' }),
    });
    expect(exRes.status).toBe(201);
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Último del año',
        dateIso: '2026-12-31',
        // startedAt en 2027-01-01 UTC/Madrid intencionalmente distinto de dateIso para verificar monthCounts
        startedAt: 1_798_761_600,
        finishedAt: 1_798_765_200,
        durationMinutes: 60,
        sets: [
          { exerciseId: ex.id, setType: 'warmup', weightKg: 40, reps: 10, isCompleted: true },
          { exerciseId: ex.id, setType: 'normal', weightKg: 90, reps: 5, isCompleted: true },
        ],
      }),
    });

    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Proyecto año',
        dateIso: '2026-12-20',
        startedAt: 1_797_770_000,
        finishedAt: 1_797_773_600,
        durationMinutes: 60,
        climbingRoutes: [{ colors: ['red'], attempts: 5, isCompleted: false }],
      }),
    });

    ctx.googleHealth.upsertDailyLog(
      { dateIso: '2026-12-20', steps: 12000, sleepMinutes: 400, hrvMs: 65 },
      'google_health'
    );

    // Simulamos preview guardado el 31 dic a las 23:55
    const preview = await ctx.wrapped.generateWrapped(2026, {
      force: true,
      useLlm: false,
      isPreviewOverride: true,
    });
    expect(preview.isPreview).toBe(true);
    // Warmup excluido (solo 1 serie, 450 kg)
    expect(preview.payload.strength.totalSets).toBe(1);
    expect(preview.payload.strength.totalVolumeKg).toBe(450);
    // monthCounts usa dateIso ('2026-12'), no startedAt ('2027-01')
    expect(preview.payload.overview.monthlyWorkouts?.[11]?.workouts).toBe(2);
    // Proyecto no encadenado marca isCompleted=false
    expect(preview.payload.climbing.nemesisRoute?.isCompleted).toBe(false);
    // healthModuleEnabled=false ignora health_daily_logs y no hunde recovery por loggedDays=0
    expect(preview.payload.health.loggedDays).toBe(0);
    expect(preview.payload.coach.athleticRadar.recovery).toBeGreaterThan(20);

    // 3. Con ntfyEnabled=false y solo 2 sesiones (<5 umbral de desbloqueo), el 1 de enero congela el definitivo sin llamar al LLM
    const t1 = await ctx.wrapped.checkNewYearTriggerAndNotify(new Date('2027-01-01T09:05:00+01:00'));
    expect(t1).toEqual({ triggered: true, year: 2026, notified: false });
    expect(llmCalls).toBe(0);
    expect(ntfyCalls).toHaveLength(0);

    const t2 = await ctx.wrapped.checkNewYearTriggerAndNotify(new Date('2027-01-01T10:05:00+01:00'));
    expect(t2).toEqual({ triggered: false, year: 2026, notified: false });
    expect(llmCalls).toBe(0);

    // 4. Si se re-activa ntfy después y aún no había sido notificado, envía push reutilizando el snapshot existente
    ctx.settings.update({ ntfyEnabled: true });
    const t3 = await ctx.wrapped.checkNewYearTriggerAndNotify(new Date('2027-01-01T11:05:00+01:00'));
    expect(t3).toEqual({ triggered: true, year: 2026, notified: true });
    expect(llmCalls).toBe(0);
    expect(ntfyCalls).toHaveLength(1);
  });

  it('incluye cardioRoutes (GPS, Best Efforts, eficiencia H1->H2), subgrupos y sensación post-sesión', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };

    // Crear ejercicio con subgrupo explícito
    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Press inclinado mancuerna',
        muscleGroup: 'chest',
        equipment: 'dumbbell',
        loadMode: 'weight',
      }),
    });
    expect(exRes.status).toBe(201);
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    // 2 sesiones de fuerza con perceivedDifficulty
    for (const [idx, pd] of (['hard', 'hard', 'easy'] as const).entries()) {
      await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `Empuje ${idx + 1}`,
          dateIso: `2026-04-0${idx + 1}`,
          startedAt: 1_775_000_000 + idx * 86400,
          finishedAt: 1_775_003_600 + idx * 86400,
          durationMinutes: 60,
          perceivedDifficulty: pd,
          sets: [{ exerciseId: ex.id, setType: 'normal', weightKg: 30, reps: 10, isCompleted: true }],
        }),
      });
    }

    // 4 carreras (2 en H1 y 2 en H2 con mejora de eficiencia aeróbica)
    const runConfigs = [
      { name: 'Rodaje H1 A', dateIso: '2026-02-10', dist: 5000, min: 35, hr: 155, elev: 40 },
      { name: 'Rodaje H1 B', dateIso: '2026-03-10', dist: 5000, min: 34, hr: 154, elev: 50 },
      { name: 'Tirada H2 A', dateIso: '2026-09-10', dist: 6000, min: 33, hr: 148, elev: 120 },
      { name: 'Tirada H2 B', dateIso: '2026-10-10', dist: 8000, min: 44, hr: 146, elev: 210 },
    ];
    let lastRunId = 0;
    for (const rc of runConfigs) {
      const info = ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (
             name, date_iso, started_at, finished_at, duration_minutes,
             source, exercise_type, distance_meters, elevation_gain_meters, avg_hr_bpm, created_at, updated_at
           ) VALUES (?, ?, 1770000000, 1770002000, ?, 'google_health', 'RUNNING', ?, ?, ?, 1770000000, 1770000000)`
        )
        .run(rc.name, rc.dateIso, rc.min, rc.dist, rc.elev, rc.hr);
      lastRunId = Number(info.lastInsertRowid);
    }

    // Insertar telemetría GPS con ~1.2 km para extraer Best Efforts 400m y 1k
    const series = Array.from({ length: 13 }, (_, i) => ({
      tSec: i * 30,
      distMeters: i * 100,
      lat: 40.4 + i * 0.0005,
      lon: -3.7,
      altMeters: 650 + i * 2,
      hrBpm: 150,
      paceSecPerKm: 300,
      cadenceSpm: 170,
    }));
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_telemetry (
           workout_id, has_gps_track, series_json, fetched_at, updated_at
         ) VALUES (?, 1, ?, 1770002000, 1770002000)`
      )
      .run(lastRunId, JSON.stringify(series));

    const wrapped = await ctx.wrapped.generateWrapped(2026, { force: true, useLlm: false });
    expect(wrapped.payload.payloadVersion).toBe(5);

    // Sensación post-sesión
    expect(wrapped.payload.overview.perceivedDifficulty?.totalLogged).toBe(3);
    expect(wrapped.payload.overview.perceivedDifficulty?.dominant).toEqual({
      id: 'hard',
      count: 2,
      pct: 67,
    });

    // Subgrupos musculares
    expect((wrapped.payload.anatomy.topSubgroups ?? []).length).toBeGreaterThan(0);
    expect(wrapped.payload.anatomy.neglectedEssentialSubgroup).not.toBeNull();

    // Rutas GPS y Cardio
    expect(wrapped.payload.cardioRoutes).not.toBeNull();
    expect(wrapped.payload.cardioRoutes?.sessionsCount).toBe(4);
    expect(wrapped.payload.cardioRoutes?.gpsRoutesCount).toBe(1);
    expect(wrapped.payload.cardioRoutes?.totalDistanceKm).toBe(24);
    expect(wrapped.payload.cardioRoutes?.totalElevationGainM).toBe(420);
    expect(wrapped.payload.cardioRoutes?.longestRoute?.name).toBe('Tirada H2 B');
    const effortIds = wrapped.payload.cardioRoutes?.bestEfforts.map((b) => b.distanceId) ?? [];
    expect(effortIds).toContain('400m');
    expect(effortIds).toContain('1k');
    expect(wrapped.payload.cardioRoutes?.aerobicEfficiency?.deltaPct).toBeGreaterThan(0);
  });

  it('invalida previews con payloadVersion antiguo y respeta bordes horarios de Nochevieja/Año Nuevo', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T12:00:00+01:00') });
    try {
      const ctx = createTestContext();
    const nowSec = Math.floor(Date.now() / 1000);
    const currentYear = 2026;

    // Preview antigua sin payloadVersion
    const initial = await ctx.wrapped.generateWrapped(currentYear, {
      force: true,
      useLlm: false,
      isPreviewOverride: true,
    });
    const stalePayload = { ...initial.payload };
    delete stalePayload.payloadVersion;
    ctx.dbCtx.sqlite
      .prepare(
        `UPDATE annual_wrapped_snapshots
         SET payload_json = ?, generated_at = ?, is_preview = 1
         WHERE year = ?`
      )
      .run(JSON.stringify(stalePayload), nowSec, currentYear);

    const refreshed = await ctx.wrapped.getOrGenerateWrapped(currentYear, { useLlm: false });
    expect(refreshed.payload.payloadVersion).toBe(5);

    // Bordes horarios Europe/Madrid (CET = UTC+1)
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
         VALUES ('Fin de año', '2026-12-31', 1798718400, 45, 'manual', 1798718400, 1798718400)`
      )
      .run();

    expect(
      (await ctx.wrapped.checkNewYearTriggerAndNotify(new Date('2026-12-31T23:59:00+01:00')))
        .triggered
    ).toBe(false);
    expect(
      (await ctx.wrapped.checkNewYearTriggerAndNotify(new Date('2027-01-01T08:59:00+01:00')))
        .triggered
    ).toBe(false);
    expect(
      await ctx.wrapped.checkNewYearTriggerAndNotify(new Date('2027-01-01T09:00:00+01:00'))
    ).toEqual({ triggered: true, year: 2026, notified: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it('regresión: año vacío sin NaN, snapshots vacíos no contaminan availableYears ni banner', async () => {
    const ctx = createTestContext();
    const res = await ctx.wrapped.getOrGenerateWrapped(2099, { useLlm: false });
    expect(res.payload.cardioRoutes).toBeNull();
    expect(res.payload.climbing.bestGradeLabel).toBeNull();
    expect(buildPosterVerdictChips(res.payload)).toEqual([]);
    for (const val of Object.values(res.payload.coach.athleticRadar)) {
      expect(Number.isFinite(val)).toBe(true);
      expect(val).toBeGreaterThanOrEqual(15);
      expect(val).toBeLessThanOrEqual(99);
    }

    const status = ctx.wrapped.getStatus(new Date('2100-01-05T10:00:00+01:00'));
    expect(status.availableYears).not.toContain(2099);
    expect(status.showNewYearBanner).toBe(false);
    expect(status.bannerTargetYear).toBeNull();
  });

  it('regresión: regenerateAthleticProfile devuelve 503 y conserva perfil LLM si LM Studio falla', async () => {
    const ctx = createTestContext(async () => {
      throw new Error('LM Studio offline');
    });
    const cookie = await loginCookie(ctx);

    const base = await ctx.wrapped.generateWrapped(2025, { force: true, useLlm: false });
    const llmPayload: AnnualWrappedPayloadDTO = {
      ...base.payload,
      coach: {
        ...base.payload.coach,
        archetypeTitle: 'Atleta Consolidado',
        athleticProfile: {
          ...base.payload.coach.athleticProfile,
          source: 'llm',
          model: 'test-model',
          title: 'Atleta Consolidado',
        },
      },
    };
    ctx.dbCtx.sqlite
      .prepare('UPDATE annual_wrapped_snapshots SET payload_json = ?, locales_cache_json = NULL WHERE year = 2025')
      .run(JSON.stringify(llmPayload));

    const res = await ctx.app.request('/api/wrapped/2025/regenerate-profile', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(503);

    const after = await ctx.wrapped.getOrGenerateWrapped(2025, { useLlm: false });
    expect(after.payload.coach.athleticProfile.source).toBe('llm');
    expect(after.payload.coach.athleticProfile.title).toBe('Atleta Consolidado');
  });

  it('regresión: ciclismo no contamina Best Efforts a pie y escalada sin grado devuelve null', async () => {
    const ctx = createTestContext();
    const t0 = Math.floor(Date.parse('2025-05-10T10:00:00Z') / 1000);
    const ins = ctx.dbCtx.sqlite.prepare(
      `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, exercise_type, distance_meters, avg_hr_bpm, created_at, updated_at)
       VALUES (?, '2025-05-10', ?, ?, 'google_health', ?, ?, 145, ?, ?)`
    );
    const bikeId = Number(ins.run('Ruta bici', t0, 60, 'BIKING', 25000, t0, t0).lastInsertRowid);
    const runId = Number(ins.run('Rodaje 5k', t0 + 7200, 30, 'RUNNING', 5000, t0, t0).lastInsertRowid);

    // Bici a ~25 km/h (< 8.5 m/s) que contaminaría 1km si no se excluyera cycling
    const bikeSeries = Array.from({ length: 6 }, (_, i) => ({
      tSec: i * 30,
      distMeters: i * 210,
      lat: 40.4 + i * 0.001,
      lon: -3.7,
      eleM: 600,
      hrBpm: 145,
      cadenceSpm: null,
      speedMps: 7,
    }));
    const runSeries = Array.from({ length: 11 }, (_, i) => ({
      tSec: i * 30,
      distMeters: i * 100,
      lat: 40.4 + i * 0.0009,
      lon: -3.7,
      eleM: 600,
      hrBpm: 155,
      cadenceSpm: 170,
      speedMps: 3.33,
    }));
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_telemetry (workout_id, has_gps_track, series_json, summary_json, fetched_at, updated_at)
         VALUES (?, 1, ?, '{}', ?, ?)`
      )
      .run(bikeId, JSON.stringify(bikeSeries), t0, t0);
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_telemetry (workout_id, has_gps_track, series_json, summary_json, fetched_at, updated_at)
         VALUES (?, 1, ?, '{}', ?, ?)`
      )
      .run(runId, JSON.stringify(runSeries), t0, t0);

    // Escalada sin grado ni color
    const climbId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, exercise_type, created_at, updated_at)
           VALUES ('Bloque sin grado', '2025-05-11', ?, 40, 'manual', 'climbing', ?, ?)`
        )
        .run(t0 + 86400, t0, t0).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_climbing_routes (workout_id, colors_json, manual_grade, is_completed, attempts, is_pr, created_at)
         VALUES (?, '[]', NULL, 1, 1, 0, ?)`
      )
      .run(climbId, t0);

    const wrapped = await ctx.wrapped.generateWrapped(2025, { force: true, useLlm: false });
    const best1k = wrapped.payload.cardioRoutes?.bestEfforts.find((b) => b.distanceId === '1k');
    expect(best1k).toBeDefined();
    expect(best1k?.workoutName).toBe('Rodaje 5k');
    expect(best1k?.durationSec).toBe(300);
    expect(wrapped.payload.climbing.bestGradeLabel).toBeNull();
  });

  it('regresión: bestRecoveryNight usa HRV sin redondear y filtra siestas diurnas de cronotipo', async () => {
    const ctx = createTestContext();
    ctx.settings.update({ healthModuleEnabled: true });
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO health_daily_logs (date_iso, sleep_minutes, sleep_start_at, sleep_end_at, hrv_ms, resting_hr_bpm, updated_at)
         VALUES
           ('2025-03-01', 420, '2025-02-28T23:30:00', '2025-03-01T06:30:00', 80.14, 52, 1000),
           ('2025-03-02', 420, '2025-03-01T23:30:00', '2025-03-02T06:30:00', 80.12, 52, 1000),
           ('2025-03-03', 90, '2025-03-03T11:50:00', '2025-03-03T13:20:00', 60, 55, 1000)`
      )
      .run();

    const wrapped = await ctx.wrapped.generateWrapped(2025, { force: true, useLlm: false });
    expect(wrapped.payload.health.bestRecoveryNight?.dateIso).toBe('2025-03-01');
    expect(wrapped.payload.health.medianBedtime).toBe('23:30');
  });

  it('regresión: límites 1-7 y 8 de enero + reintento ntfy tras error', async () => {
    let failNtfy = true;
    const ctx = createTestContext(async (input) => {
      if (String(input).includes('ntfy')) {
        if (failNtfy) throw new Error('ntfy temporalmente caído');
        return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
      }
      throw new Error('unexpected');
    });
    ctx.settings.update({
      ntfyEnabled: true,
      ntfyBaseUrl: 'https://ntfy.example.local',
      ntfyTopic: 'petao-test',
    });
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
         VALUES ('Sesión 2026', '2026-06-01', 1780300000, 45, 'manual', 1780300000, 1780300000)`
      )
      .run();

    expect(
      (await ctx.wrapped.checkNewYearTriggerAndNotify(new Date('2027-01-08T00:05:00+01:00')))
        .triggered
    ).toBe(false);

    // Primer intento el 7 ene 23:55 falla ntfy -> notified=false, no marca notified_at
    const first = await ctx.wrapped.checkNewYearTriggerAndNotify(
      new Date('2027-01-07T23:55:00+01:00')
    );
    expect(first).toEqual({ triggered: true, year: 2026, notified: false });

    // Segundo intento cuando ntfy vuelve -> notified=true
    failNtfy = false;
    const second = await ctx.wrapped.checkNewYearTriggerAndNotify(
      new Date('2027-01-07T23:58:00+01:00')
    );
    expect(second).toEqual({ triggered: true, year: 2026, notified: true });

    // Tercer intento -> idempotente (no reenvía)
    const third = await ctx.wrapped.checkNewYearTriggerAndNotify(
      new Date('2027-01-07T23:59:00+01:00')
    );
    expect(third).toEqual({ triggered: false, year: 2026, notified: false });
  });

  it('banner de fin de año 12-28..12-31 apunta a currentYear y 01-01..01-15 a prevYear', async () => {
    const ctx = createTestContext();
    // Sin datos en 2026 aún, el 29 de dic no debería mostrar banner (availableSet solo añade currentYear por defecto -> sí lo añade)
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
         VALUES ('Entreno 2026', '2026-11-10', 1794300000, 50, 'manual', 1794300000, 1794300000)`
      )
      .run();

    expect(ctx.wrapped.getStatus(new Date('2026-12-27T12:00:00+01:00')).showNewYearBanner).toBe(
      false
    );
    const dec28 = ctx.wrapped.getStatus(new Date('2026-12-28T10:00:00+01:00'));
    expect(dec28.showNewYearBanner).toBe(true);
    expect(dec28.bannerTargetYear).toBe(2026);

    const dec31 = ctx.wrapped.getStatus(new Date('2026-12-31T23:30:00+01:00'));
    expect(dec31.showNewYearBanner).toBe(true);
    expect(dec31.bannerTargetYear).toBe(2026);

    const jan2 = ctx.wrapped.getStatus(new Date('2027-01-02T10:00:00+01:00'));
    expect(jan2.showNewYearBanner).toBe(true);
    expect(jan2.bannerTargetYear).toBe(2026);

    const jan16 = ctx.wrapped.getStatus(new Date('2027-01-16T10:00:00+01:00'));
    expect(jan16.showNewYearBanner).toBe(false);
    expect(jan16.bannerTargetYear).toBeNull();
  });

  it('upgrade silencioso determinista->LLM tras notified_at sin reenviar ntfy y con cola sharedLlmQueue', async () => {
    let llmOnline = false;
    const ntfyPosts: Array<Record<string, unknown>> = [];
    const enqueueSpy = vi.spyOn(sharedLlmQueue, 'enqueue');

    const mockDossier = {
      tier: 'consolidado',
      disciplineTag: 'Fuerza Base',
      title: 'Motor de Fuerza',
      motto: 'Más constancia cada semana.',
      signatureStrength: { title: 'Fuerza', detail: '5 sesiones base' },
      keyHabit: { title: 'Regularidad', detail: 'Ritmo constante' },
      competitiveEdge: { title: 'Adherencia', detail: 'No fallas' },
      blindSpot: { title: 'Variedad', detail: 'Falta trabajo cardio' },
      seasonChronicle: 'Crónica deportiva generada por LLM.',
      honestAudit: 'Auditoría honesta generada por LLM.',
      headline: 'Año de constancia en fuerza',
      archetypeTagline: 'Base sólida construida semana a semana.',
      compassHighlights: ['A', 'B', 'C'],
    };

    const ctx = createTestContext(async (input) => {
      const url = String(input);
      if (url.includes('ntfy.example.local')) {
        ntfyPosts.push({ url });
        return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
      }
      if (url.includes('llm.example.local')) {
        if (!llmOnline) throw new Error('LM Studio apagado');
        return new Response(
          JSON.stringify({
            model: 'local-test-model',
            choices: [{ message: { content: JSON.stringify(mockDossier) } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    ctx.settings.update({
      ntfyEnabled: true,
      ntfyBaseUrl: 'https://ntfy.example.local',
      ntfyTopic: 'petao-test',
      llmBaseUrl: 'https://llm.example.local/v1',
    });

    for (let i = 1; i <= 5; i += 1) {
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
           VALUES (?, ?, ?, 45, 'manual', ?, ?)`
        )
        .run(`Sesión 2026 #${i}`, `2026-06-0${i}`, 1780300000 + i * 86400, 1780300000, 1780300000);
    }

    // 1 ene 09:30 con LM Studio apagado -> pospone ntfy
    const r1 = await ctx.wrapped.checkNewYearTriggerAndNotify(
      new Date('2027-01-01T09:30:00+01:00')
    );
    expect(r1).toEqual({ triggered: true, year: 2026, notified: false });
    expect(ntfyPosts).toHaveLength(0);
    expect(enqueueSpy).toHaveBeenCalled();
    expect(enqueueSpy.mock.calls[0]?.[1]?.priority).toBe('background');

    // 2 ene con LM Studio aún apagado -> envía ntfy con ficha determinista
    const r2 = await ctx.wrapped.checkNewYearTriggerAndNotify(
      new Date('2027-01-02T10:00:00+01:00')
    );
    expect(r2).toEqual({ triggered: true, year: 2026, notified: true });
    expect(ntfyPosts).toHaveLength(1);

    // 4 ene se enciende el PC con LM Studio -> upgrade silencioso a LLM sin reenviar ntfy
    llmOnline = true;
    const r3 = await ctx.wrapped.checkNewYearTriggerAndNotify(
      new Date('2027-01-04T18:00:00+01:00')
    );
    expect(r3).toEqual({ triggered: true, year: 2026, notified: false });
    expect(ntfyPosts).toHaveLength(1);

    const updated = await ctx.wrapped.getOrGenerateWrapped(2026, { useLlm: false });
    expect(updated.payload.coach.athleticProfile.source).toBe('llm');
    expect(updated.payload.coach.athleticProfile.title).toBe('Motor de Fuerza');

    // Siguiente chequeo ya no vuelve a disparar porque source === 'llm' y notified_at != null
    const r4 = await ctx.wrapped.checkNewYearTriggerAndNotify(
      new Date('2027-01-05T10:00:00+01:00')
    );
    expect(r4).toEqual({ triggered: false, year: 2026, notified: false });

    // Regeneración interactiva usa prioridad 'interactive'
    enqueueSpy.mockClear();
    await ctx.wrapped.regenerateAthleticProfile(2026);
    expect(enqueueSpy.mock.calls[0]?.[1]?.priority).toBe('interactive');

    enqueueSpy.mockRestore();
  });

  it('separa claves inFlightByYear por useLlm/locale y localiza salida determinista en EN con X-Petao-Locale', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    for (let i = 1; i <= 5; i += 1) {
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, created_at, updated_at)
           VALUES (?, ?, ?, 60, 'manual', ?, ?)`
        )
        .run(`Workout EN ${i}`, `2026-08-1${i}`, 1786350000 + i * 86400, 1786350000, 1786350000);
    }

    const [detRes, llmRes] = await Promise.all([
      ctx.wrapped.getOrGenerateWrapped(2026, { useLlm: false, locale: 'es' }),
      ctx.wrapped.getOrGenerateWrapped(2026, { useLlm: true, locale: 'es' }),
    ]);
    expect(detRes.year).toBe(2026);
    expect(llmRes.year).toBe(2026);

    const enRes = await ctx.app.request('/api/wrapped/2026', {
      headers: { Cookie: cookie, 'X-Petao-Locale': 'en' },
    });
    expect(enRes.status).toBe(200);
    const enJson = (await enRes.json()) as AnnualWrappedResponseDTO;
    expect(enJson.payload.locale).toBe('en');
    expect(enJson.payload.coach.archetypeTitle).toBe('Solid Athletic Base');
    expect(enJson.payload.poster.stats[0]?.label).toBe('Sessions');
    expect(enJson.payload.coach.athleticProfile.disciplineTag).toBe('Strength Training');
  });

  it('computeWrappedYearOverYear no duplica volumen en mancuernas unilaterales', async () => {
    const ctx = createTestContext();
    const uniEx = ctx.fitness.createExercise({
      name: 'Remo a una mano con mancuerna',
      muscleGroup: 'back',
      equipment: 'dumbbell',
    });
    // Año previo 2025: 100 kg x 10 = 1000 kg (NO 2000 kg por ser unilateral)
    ctx.fitness.createWorkout({
      name: 'Tirón 2025',
      dateIso: '2025-05-10',
      sets: [
        { exerciseId: uniEx.id, equipment: 'dumbbell', weightKg: 100, reps: 10, setType: 'normal', isCompleted: true },
        { exerciseId: uniEx.id, equipment: 'dumbbell', weightKg: 50, reps: 10, setType: 'warmup', isCompleted: true },
      ],
    });
    // Año actual 2026: 120 kg x 10 = 1200 kg -> delta = +0.2 t
    ctx.fitness.createWorkout({
      name: 'Tirón 2026',
      dateIso: '2026-05-10',
      sets: [
        { exerciseId: uniEx.id, equipment: 'dumbbell', weightKg: 120, reps: 10, setType: 'normal', isCompleted: true },
      ],
    });

    const wrapped = await ctx.wrapped.getOrGenerateWrapped(2026, { useLlm: false });
    expect(wrapped.payload.overview.yearOverYear?.prevYear).toBe(2025);
    expect(wrapped.payload.overview.yearOverYear?.volumeTonsDelta).toBe(0.2);
  });
});
