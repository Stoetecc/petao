import type { AnnualWrappedPayloadDTO } from '../../../shared/types.js';
import { parseLocalDateTimeIsoToUnixInTz } from '../../utils/time.js';
import type { HealthDailyRow } from '../analytics/health-features.js';
import { round1 } from '../fitness/shared.js';
import type { TrazaMusicService, TrazaMusicWindowQueryInput } from '../traza-music.js';
import type { ExactPrMoment, MusicCandidateWorkout } from './aggregators.js';

export async function aggregateAnnualMusic(
  trazaMusic: TrazaMusicService | undefined,
  params: {
    musicCandidateWorkouts: MusicCandidateWorkout[];
    exactPrMoments: ExactPrMoment[];
    healthLogsForAnalytics: HealthDailyRow[];
    timeZone: string;
  }
): Promise<AnnualWrappedPayloadDTO['music']> {
  const musicConfigured = Boolean(trazaMusic?.isConfigured());
  const emptySection: AnnualWrappedPayloadDTO['music'] = {
    configured: musicConfigured,
    hasData: false,
    listeningWorkoutHours: 0,
    workoutsWithMusic: 0,
    silentWorkouts: 0,
    monkModePct: null,
    avgWorkoutBpm: null,
    avgWorkoutEnergy: null,
    dominantMood: null,
    dominantMacroGenre: null,
    topTracks: [],
    topArtists: [],
    talismanTracks: [],
    bestHrvNightMusic: null,
  };

  if (!trazaMusic || !musicConfigured || params.musicCandidateWorkouts.length === 0) {
    return emptySection;
  }

  const musicQueries: TrazaMusicWindowQueryInput[] = [];
  for (const w of params.musicCandidateWorkouts) {
    const end =
      w.finishedAt !== null && w.finishedAt >= w.startedAt
        ? w.finishedAt
        : w.startedAt + Math.max(1, w.durationMinutes) * 60;
    musicQueries.push({
      id: `w:${w.id}`,
      from: w.startedAt,
      to: end,
      include: ['summary'],
      topLimit: 50,
    });
  }

  for (const pm of params.exactPrMoments.slice(0, 80)) {
    musicQueries.push({
      id: pm.id,
      at: pm.at,
      include: ['items'],
    });
  }

  const bestHrvLogs = params.healthLogsForAnalytics
    .filter((d) => d.hrvMs != null && d.sleepStartAt != null)
    .sort((a, b) => (b.hrvMs ?? 0) - (a.hrvMs ?? 0))
    .slice(0, 5);
  for (const d of bestHrvLogs) {
    const sleepUnix = parseLocalDateTimeIsoToUnixInTz(d.sleepStartAt, params.timeZone);
    if (sleepUnix && sleepUnix > 7200) {
      musicQueries.push({
        id: `besthrv:${d.dateIso}`,
        from: sleepUnix - 7200,
        to: sleepUnix,
        include: ['summary'],
        topLimit: 3,
      });
    }
  }

  try {
    const batchRes = await trazaMusic.queryWindowsBatch(musicQueries, {
      cacheKind: 'wrapped',
    });

    let totalListenSec = 0;
    let workoutsWithMusic = 0;
    let silentWorkouts = 0;
    let bpmSum = 0;
    let bpmWeight = 0;
    let energySum = 0;
    let energyWeight = 0;
    const moodSecMap = new Map<string, number>();
    const macroGenreSecMap = new Map<string, number>();
    const trackAgg = new Map<
      string,
      { title: string; artistName: string; scrobbles: number; listeningSec: number }
    >();
    const artistAgg = new Map<
      string,
      { artistName: string; scrobbles: number; listeningSec: number }
    >();
    const talismanAgg = new Map<
      string,
      {
        title: string;
        artistName: string;
        hits: number;
        isExactTimestamp: boolean;
        sampleLabel: string;
      }
    >();
    const prFallbackCandidates: Array<{
      title: string;
      artistName: string;
      sampleLabel: string;
    }> = [];

    for (const w of params.musicCandidateWorkouts) {
      const res = batchRes.get(`w:${w.id}`)?.summary;
      if (!res) continue;
      if (res.scrobbleCount === 0) {
        silentWorkouts += 1;
        continue;
      }
      workoutsWithMusic += 1;
      const safeListenSec = Number.isFinite(res.listeningSec) && res.listeningSec > 0 ? res.listeningSec : 0;
      totalListenSec += safeListenSec;
      if (safeListenSec > 0 && res.weightedAcoustics.avgBpm !== null && Number.isFinite(res.weightedAcoustics.avgBpm)) {
        bpmSum += res.weightedAcoustics.avgBpm * safeListenSec;
        bpmWeight += safeListenSec;
      }
      if (safeListenSec > 0 && res.weightedAcoustics.avgEnergy !== null && Number.isFinite(res.weightedAcoustics.avgEnergy)) {
        energySum += res.weightedAcoustics.avgEnergy * safeListenSec;
        energyWeight += safeListenSec;
      }
      for (const tm of res.topMoods) {
        moodSecMap.set(tm.mood, (moodSecMap.get(tm.mood) ?? 0) + tm.listeningSec);
      }
      for (const tmg of res.topMacroGenres) {
        macroGenreSecMap.set(
          tmg.macroGenre,
          (macroGenreSecMap.get(tmg.macroGenre) ?? 0) + tmg.listeningSec
        );
      }
      for (const tr of res.topTracks) {
        const key = `${tr.artistName.toLowerCase()}::${tr.title.toLowerCase()}`;
        const cur = trackAgg.get(key) ?? {
          title: tr.title,
          artistName: tr.artistName,
          scrobbles: 0,
          listeningSec: 0,
        };
        cur.scrobbles += tr.scrobbles;
        cur.listeningSec += tr.listeningSec;
        trackAgg.set(key, cur);
      }
      for (const ar of res.topArtists) {
        const key = ar.artistName.toLowerCase();
        const cur = artistAgg.get(key) ?? {
          artistName: ar.artistName,
          scrobbles: 0,
          listeningSec: 0,
        };
        cur.scrobbles += ar.scrobbles;
        cur.listeningSec += ar.listeningSec;
        artistAgg.set(key, cur);
      }

      if (w.hasPr && res.topTracks[0]) {
        prFallbackCandidates.push({
          title: res.topTracks[0].title,
          artistName: res.topTracks[0].artistName,
          sampleLabel: w.prLabel,
        });
      }
    }

    for (const pm of params.exactPrMoments.slice(0, 80)) {
      const hit = batchRes.get(pm.id)?.items?.[0];
      if (!hit) continue;
      const key = `${hit.track.artistName.toLowerCase()}::${hit.track.title.toLowerCase()}`;
      const cur = talismanAgg.get(key) ?? {
        title: hit.track.title,
        artistName: hit.track.artistName,
        hits: 0,
        isExactTimestamp: true,
        sampleLabel: pm.label,
      };
      cur.hits += 1;
      cur.isExactTimestamp = true;
      talismanAgg.set(key, cur);
    }

    if (talismanAgg.size === 0) {
      for (const cand of prFallbackCandidates) {
        const key = `${cand.artistName.toLowerCase()}::${cand.title.toLowerCase()}`;
        const cur = talismanAgg.get(key) ?? {
          title: cand.title,
          artistName: cand.artistName,
          hits: 0,
          isExactTimestamp: false,
          sampleLabel: cand.sampleLabel,
        };
        cur.hits += 1;
        talismanAgg.set(key, cur);
      }
    }

    const hrvPreSleepSummaries = bestHrvLogs
      .map((d) => batchRes.get(`besthrv:${d.dateIso}`)?.summary)
      .filter((s): s is NonNullable<typeof s> => Boolean(s && s.scrobbleCount > 0));
    let bestHrvNightMusic: AnnualWrappedPayloadDTO['music']['bestHrvNightMusic'] = null;
    if (hrvPreSleepSummaries.length >= 2) {
      const bpms = hrvPreSleepSummaries
        .map((s) => s.weightedAcoustics.avgBpm)
        .filter((v): v is number => v !== null);
      const energies = hrvPreSleepSummaries
        .map((s) => s.weightedAcoustics.avgEnergy)
        .filter((v): v is number => v !== null);
      const calms = hrvPreSleepSummaries
        .map((s) => s.weightedAcoustics.calmShare)
        .filter((v): v is number => v !== null);
      const avgBpm = bpms.length > 0 ? Math.round(bpms.reduce((a, b) => a + b, 0) / bpms.length) : null;
      const avgEnergy =
        energies.length > 0
          ? Math.round((energies.reduce((a, b) => a + b, 0) / energies.length) * 100) / 100
          : null;
      const calmShare =
        calms.length > 0
          ? Math.round((calms.reduce((a, b) => a + b, 0) / calms.length) * 100) / 100
          : null;
      const isGenuinelyCalming =
        (calmShare !== null && calmShare >= 0.4) ||
        (avgBpm !== null && avgBpm <= 120) ||
        (avgEnergy !== null && avgEnergy <= 0.65);
      if (isGenuinelyCalming) {
        const moodCounts = new Map<string, number>();
        for (const s of hrvPreSleepSummaries) {
          if (s.dominantMood) moodCounts.set(s.dominantMood, (moodCounts.get(s.dominantMood) ?? 0) + 1);
        }
        bestHrvNightMusic = {
          avgBpm,
          avgEnergy,
          calmShare,
          dominantMood: [...moodCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
        };
      }
    }

    const totalAnalyzedWorkouts = workoutsWithMusic + silentWorkouts;
    return {
      configured: true,
      hasData: workoutsWithMusic > 0,
      listeningWorkoutHours: round1(totalListenSec / 3600),
      workoutsWithMusic,
      silentWorkouts,
      monkModePct:
        totalAnalyzedWorkouts > 0 ? Math.round((silentWorkouts / totalAnalyzedWorkouts) * 100) : null,
      avgWorkoutBpm: bpmWeight > 0 ? Math.round(bpmSum / bpmWeight) : null,
      avgWorkoutEnergy:
        energyWeight > 0 ? Math.round((energySum / energyWeight) * 100) / 100 : null,
      dominantMood: [...moodSecMap.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      dominantMacroGenre:
        [...macroGenreSecMap.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      topTracks: [...trackAgg.values()]
        .sort((a, b) => b.listeningSec - a.listeningSec || b.scrobbles - a.scrobbles)
        .slice(0, 5)
        .map((t) => ({
          title: t.title,
          artistName: t.artistName,
          scrobbles: t.scrobbles,
          listeningMin: Math.max(1, Math.round(t.listeningSec / 60)),
        })),
      topArtists: [...artistAgg.values()]
        .sort((a, b) => b.listeningSec - a.listeningSec || b.scrobbles - a.scrobbles)
        .slice(0, 5)
        .map((a) => ({
          artistName: a.artistName,
          scrobbles: a.scrobbles,
          listeningMin: Math.max(1, Math.round(a.listeningSec / 60)),
        })),
      talismanTracks: [...talismanAgg.values()].sort((a, b) => b.hits - a.hits).slice(0, 5),
      bestHrvNightMusic,
    };
  } catch (err) {
    console.warn(
      '[Wrapped] Error consultando Traza Music para resumen anual:',
      err instanceof Error ? err.message : String(err)
    );
    return emptySection;
  }
}
