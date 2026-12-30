import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import {
  buildDayFeatureMap,
  computeMultiLagCorrelations,
} from '../src/server/services/analytics/correlations.js';
import type { HealthDailyRow, WorkoutLogRow } from '../src/server/services/analytics/health-features.js';
import { EpisodeMemoryService } from '../src/server/services/health-coach/memory.js';
import {
  evaluateHypothesisRule,
  extractRuleMetricValue,
} from '../src/server/services/health-coach/scientist.js';
import { createInvestigatorToolbox } from '../src/server/services/health-coach/tools.js';
import { LlmClient } from '../src/server/services/llm-client.js';
import { shiftDateIso } from '../src/server/utils/time.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachEvidenceItemDTO,
  DailyMusicFeatures,
  TrazaMusicWindowResultDTO,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-music-analytics-'));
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

function makeTrazaSummary(opts: {
  scrobbleCount: number;
  bpm?: number | null;
  energy?: number | null;
  arousal?: number | null;
  calmShare?: number | null;
  lufs?: number | null;
  silenceSec?: number | null;
  mood?: string | null;
}) {
  return {
    scrobbleCount: opts.scrobbleCount,
    uniqueTracks: opts.scrobbleCount,
    uniqueArtists: opts.scrobbleCount > 0 ? 1 : 0,
    listeningSec: opts.scrobbleCount > 0 ? 1800 : 0,
    listeningCoverageRatio: opts.scrobbleCount > 0 ? 0.5 : 0,
    firstStartedAt: opts.scrobbleCount > 0 ? 1_760_000_000 : null,
    lastEndedAt: opts.scrobbleCount > 0 ? 1_760_001_800 : null,
    silenceBeforeWindowEndSec: opts.silenceSec ?? (opts.scrobbleCount > 0 ? 900 : null),
    featuresCoverageRatio: opts.scrobbleCount > 0 ? 1 : 0,
    weightedAcoustics: {
      avgBpm: opts.bpm ?? null,
      minBpm: opts.bpm ?? null,
      maxBpm: opts.bpm ?? null,
      avgBeatStability: opts.scrobbleCount > 0 ? 0.85 : null,
      avgEnergy: opts.energy ?? null,
      avgValence: opts.scrobbleCount > 0 ? 0.5 : null,
      avgArousal: opts.arousal ?? null,
      avgDanceability: opts.scrobbleCount > 0 ? 0.6 : null,
      avgLoudnessLufs: opts.lufs ?? null,
      highEnergyShare: (opts.energy ?? 0) >= 0.65 ? 1 : 0,
      highArousalShare: (opts.arousal ?? 0) >= 0.65 ? 1 : 0,
      calmShare: opts.calmShare ?? null,
      instrumentalShare: 0.2,
    },
    dominantMood: opts.mood ?? null,
    dominantMacroGenre: opts.scrobbleCount > 0 ? 'Electronic' : null,
    topMoods: [],
    topMacroGenres: [],
    topGenres: [],
    topLyricThemes: [],
    topArtists: [],
    topTracks: [],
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

describe('Analítica Musical 2.0 (Pre-sueño × HRV, Científico y Coach IA)', () => {
  it('hidrata 2h pre-sueño desde Traza sin poner 0 en métricas acústicas cuando hubo silencio', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url.endsWith('/api/v1/music/windows/batch')).toBe(true);
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        windows: Array<{ id: string; from: number; to: number }>;
      };

      const results: TrazaMusicWindowResultDTO[] = body.windows.map((w, idx) => {
        // Ventana 0 (noche silenciosa), ventana 1 (noche con música intensa), resto entrenos
        const isSilentNight = idx === 0;
        return {
          id: w.id,
          window: {
            from: w.from,
            to: w.to,
            durationSec: w.to - w.from,
            isPointQuery: false,
          },
          summary: isSilentNight
            ? makeTrazaSummary({ scrobbleCount: 0 })
            : makeTrazaSummary({
                scrobbleCount: 4,
                bpm: 138,
                energy: 0.82,
                arousal: 0.79,
                calmShare: 0.1,
                lufs: -6.8,
                silenceSec: 600,
                mood: 'energetic',
              }),
        };
      });

      return new Response(JSON.stringify({ results }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const ctx = createTestContext(fetchMock as unknown as typeof fetch);

    const dailyLogs: HealthDailyRow[] = [
      {
        dateIso: '2026-08-10',
        steps: 9000,
        distanceMeters: 6500,
        activeCaloriesKcal: 450,
        totalCaloriesKcal: 2300,
        activeMinutes: 40,
        sleepMinutes: 460,
        sleepDeepMinutes: 95,
        sleepRemMinutes: 100,
        sleepLightMinutes: 265,
        sleepAwakeMinutes: 15,
        sleepStartAt: '2026-08-09T23:30:00',
        sleepEndAt: '2026-08-10T07:10:00',
        sleepSessions: 1,
        restingHrBpm: 52,
        hrvMs: 76,
      },
      {
        dateIso: '2026-08-11',
        steps: 8500,
        distanceMeters: 6000,
        activeCaloriesKcal: 420,
        totalCaloriesKcal: 2250,
        activeMinutes: 35,
        sleepMinutes: 440,
        sleepDeepMinutes: 70,
        sleepRemMinutes: 95,
        sleepLightMinutes: 275,
        sleepAwakeMinutes: 20,
        sleepStartAt: '2026-08-10T23:30:00',
        sleepEndAt: '2026-08-11T06:50:00',
        sleepSessions: 1,
        restingHrBpm: 56,
        hrvMs: 58,
      },
    ];

    const workouts: WorkoutLogRow[] = [
      {
        id: 11,
        dateIso: '2026-08-11',
        startedAt: 1_786_464_000,
        durationMinutes: 60,
        name: 'Pierna',
        routineName: 'Pierna',
        preWorkout: false,
        linkedSource: null,
        caloriesKcal: 380,
        avgHrBpm: 132,
        activeZoneMinutes: 40,
        sets: [],
      },
    ];

    const musicMap = await ctx.trazaMusic.loadDailyMusicFeatureMap({ dailyLogs, workouts });

    const silentDay = musicMap.get('2026-08-10')!;
    expect(silentDay.preSleepHasMusic).toBe(false);
    expect(silentDay.preSleepListeningMin).toBe(0);
    expect(silentDay.preSleepSilenceBeforeMin).toBe(120);
    expect(silentDay.preSleepMusicArousal).toBeNull();
    expect(silentDay.preSleepMusicBpm).toBeNull();

    const musicDay = musicMap.get('2026-08-11')!;
    expect(musicDay.preSleepHasMusic).toBe(true);
    expect(musicDay.preSleepListeningMin).toBe(30);
    expect(musicDay.preSleepSilenceBeforeMin).toBe(10);
    expect(musicDay.preSleepMusicArousal).toBe(0.79);
    expect(musicDay.workoutMusicBpm).toBe(138);
    expect(musicDay.workoutMusicEnergy).toBe(0.82);

    // La lectura síncrona de caché también debe devolver exactamente lo mismo
    const cachedMap = ctx.trazaMusic.loadCachedDailyMusicFeatureMap({ dailyLogs, workouts });
    expect(cachedMap.get('2026-08-10')?.preSleepSilenceBeforeMin).toBe(120);
    expect(cachedMap.get('2026-08-11')?.workoutMusicBpm).toBe(138);
  });

  it('detecta correlación pre-sueño × HRV, evalúa reglas del Científico y responde inspect_music_physiology', async () => {
    const endIso = '2026-09-30';
    const dailyLogs: HealthDailyRow[] = [];
    const workouts: WorkoutLogRow[] = [];
    const musicByDate = new Map<string, DailyMusicFeatures>();

    for (let i = 0; i < 40; i += 1) {
      const dateIso = shiftDateIso(endIso, -39 + i);
      const isCalmNight = i % 2 === 0;
      const arousal = isCalmNight ? 0.22 + (i % 5) * 0.02 : 0.78 + (i % 5) * 0.03;
      const hrv = isCalmNight ? 78 + (i % 4) : 54 - (i % 4);
      const deepMin = isCalmNight ? 98 : 65;

      dailyLogs.push({
        dateIso,
        steps: 9000,
        distanceMeters: 6200,
        activeCaloriesKcal: 430,
        totalCaloriesKcal: 2300,
        activeMinutes: 45,
        sleepMinutes: 450,
        sleepDeepMinutes: deepMin,
        sleepRemMinutes: 100,
        sleepLightMinutes: 450 - deepMin - 100,
        sleepAwakeMinutes: 15,
        sleepStartAt: `${dateIso}T23:30:00`,
        sleepEndAt: `${dateIso}T07:00:00`,
        sleepSessions: 1,
        restingHrBpm: isCalmNight ? 51 : 57,
        hrvMs: hrv,
      });

      const hasWorkout = i % 3 === 0;
      if (hasWorkout) {
        workouts.push({
          id: 100 + i,
          dateIso,
          startedAt: 1_780_000_000 + i * 86400,
          durationMinutes: 55,
          name: 'Push',
          routineName: 'Push',
          preWorkout: false,
          linkedSource: null,
          caloriesKcal: 360,
          avgHrBpm: 134,
          activeZoneMinutes: 38,
          sets: [
            {
              exerciseId: 1,
              exerciseName: 'Press Banca',
              muscleGroup: 'chest',
              equipment: 'barbell',
              loadMode: 'weight',
              loadUnit: null,
              loadLabel: null,
              setNumber: 1,
              setType: 'normal',
              weightKg: 90,
              reps: 6,
              rir: isCalmNight ? 1 : 2,
              isCompleted: true,
              isPr: isCalmNight,
            },
          ],
        });
      }

      musicByDate.set(dateIso, {
        dateIso,
        preSleepListeningMin: 35,
        preSleepHasMusic: true,
        preSleepMusicBpm: isCalmNight ? 76 : 144,
        preSleepMusicEnergy: isCalmNight ? 0.25 : 0.86,
        preSleepMusicArousal: arousal,
        preSleepMusicLufs: isCalmNight ? -14.2 : -6.4,
        preSleepCalmShare: isCalmNight ? 0.85 : 0.05,
        preSleepSilenceBeforeMin: isCalmNight ? 45 : 5,
        preSleepDominantMood: isCalmNight ? 'calm' : 'aggressive',
        preSleepDominantMacroGenre: isCalmNight ? 'Ambient' : 'Metal',
        workoutMusicBpm: hasWorkout ? 142 : null,
        workoutMusicEnergy: hasWorkout ? 0.85 : null,
        workoutMusicCoverage: hasWorkout ? 0.9 : null,
        workoutDominantMood: hasWorkout ? 'energetic' : null,
      });
    }

    const corrs = computeMultiLagCorrelations({
      dailyLogs,
      workouts,
      musicByDate,
      rangeEnd: endIso,
      windowDays: 30,
      timeZone: 'Europe/Madrid',
    });

    const arousalCorr = corrs.find((c) => c.id === 'presleep_arousal_to_hrv');
    expect(arousalCorr).toBeDefined();
    expect(arousalCorr!.rho).toBeLessThan(-0.6);
    expect(arousalCorr!.lagDays).toBe(0);

    const dayMap = buildDayFeatureMap({
      dailyLogs,
      workouts,
      musicByDate,
      startIso: shiftDateIso(endIso, -39),
      endIso,
      timeZone: 'Europe/Madrid',
    });

    const sampleDay = dayMap.get(endIso);
    expect(extractRuleMetricValue(sampleDay, 'preSleepMusicArousal')).not.toBeNull();
    expect(extractRuleMetricValue(sampleDay, 'preSleepSilenceBeforeMin')).not.toBeNull();

    const evalRes = evaluateHypothesisRule({
      rule: {
        condition: { metric: 'preSleepMusicArousal', op: '>=', ref: 'value', value: 0.65 },
        outcome: { metric: 'hrvMs', lagDays: 0, expectedDirection: 'down' },
      },
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56_000 },
      rangeEnd: endIso,
      windowDays: 40,
    });
    expect(evalRes.verdict).toBe('confirmed');
    expect(evalRes.nA).toBe(20);
    expect(evalRes.nB).toBe(20);
    expect(evalRes.medianA!).toBeLessThan(evalRes.medianB!);

    const ctx = createTestContext();
    const sessionEvidence = new Map<string, CoachEvidenceItemDTO>();
    const memory = new EpisodeMemoryService(
      ctx.dbCtx.sqlite,
      new LlmClient(() => 'http://127.0.0.1:1/v1'),
      () => 'text-embedding-nomic-embed-text-v1.5'
    );
    const toolbox = createInvestigatorToolbox({
      rangeEnd: endIso,
      goals: { sleepMinutes: 450, stepsWeekly: 56_000 },
      analytics: {} as CoachAnalyticsResponseDTO,
      dayMap,
      dailyLogs,
      bodyMetrics: [],
      workouts,
      musicByDate,
      memory,
      sessionEvidence,
    });

    const preSleepRes = await toolbox.execute('inspect_music_physiology', {
      mode: 'pre_sleep',
      days: 30,
    });
    expect(preSleepRes.evidenceIds).toEqual(['music:pre-sleep']);
    expect(sessionEvidence.has('music:pre-sleep')).toBe(true);
    const preSleepData = preSleepRes.data as {
      evaluatedNights: number;
      highStimulation: { n: number; hrvMedian: number };
      calmMusic: { n: number; hrvMedian: number };
    };
    expect(preSleepData.evaluatedNights).toBe(30);
    expect(preSleepData.highStimulation.n).toBe(15);
    expect(preSleepData.calmMusic.n).toBe(15);
    expect(preSleepData.calmMusic.hrvMedian).toBeGreaterThan(preSleepData.highStimulation.hrvMedian);

    const workoutsRes = await toolbox.execute('inspect_music_physiology', {
      mode: 'workouts',
      days: 30,
    });
    expect(workoutsRes.evidenceIds).toEqual(['music:workouts']);
    expect(sessionEvidence.has('music:workouts')).toBe(true);
  });
});
