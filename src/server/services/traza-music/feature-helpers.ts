import type {
  DailyMusicFeatures,
  FitnessClimbingRouteDTO,
  FitnessWorkoutDTO,
  FitnessWorkoutSetDTO,
  TrazaMusicWindowResultDTO,
  WorkoutActivityKind,
} from '../../../shared/types.js';
import { DEFAULT_TRAZA_MUSIC_BASE_URL } from '../../../shared/defaults.js';
import { classifyWorkoutActivity } from '../fitness/shared.js';

export interface TrazaMusicWindowQueryInput {
  id: string;
  from?: number;
  to?: number;
  at?: number;
  include?: Array<'items' | 'summary'>;
  topLimit?: number;
}

export interface DailyMusicDailyInput {
  dateIso: string;
  sleepStartAt: string | null;
}

export interface DailyMusicWorkoutInput {
  id: number;
  dateIso: string;
  startedAt: number;
  finishedAt?: number | null;
  durationMinutes: number;
  name: string;
  source?: string;
  exerciseType?: string | null;
  activityKind?: WorkoutActivityKind;
}

export function normalizeBaseUrl(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_TRAZA_MUSIC_BASE_URL;
}

export function buildCacheKey(kind: string, w: TrazaMusicWindowQueryInput): string {
  const includeKey = [...(w.include ?? ['items', 'summary'])].sort().join(',');
  const topKey = w.topLimit ?? 10;
  if (w.at !== undefined) {
    return `${kind}:at:${Math.trunc(w.at)}:${includeKey}:${topKey}`;
  }
  return `${kind}:range:${Math.trunc(w.from ?? 0)}:${Math.trunc(w.to ?? 0)}:${includeKey}:${topKey}`;
}

export function computeEffectiveWorkoutEnd(
  workout: Pick<FitnessWorkoutDTO, 'startedAt' | 'finishedAt' | 'durationMinutes'>
): number {
  if (workout.finishedAt !== null && workout.finishedAt >= workout.startedAt) {
    return workout.finishedAt;
  }
  return workout.startedAt + Math.max(1, workout.durationMinutes) * 60;
}

export function selectNotableSets(
  sets: ReadonlyArray<FitnessWorkoutSetDTO>
): FitnessWorkoutSetDTO[] {
  const maxWeightByExercise = new Map<string, number>();
  for (const s of sets) {
    if (!s.isCompleted || s.setType === 'warmup') continue;
    const key = `${s.exerciseId}::${s.equipment ?? ''}`;
    const prev = maxWeightByExercise.get(key) ?? 0;
    if (s.weightKg > prev) {
      maxWeightByExercise.set(key, s.weightKg);
    }
  }

  return sets.filter((s) => {
    if (!s.isCompleted || s.completedAt == null) return false;
    if (s.isPr) return true;
    if (s.rir !== null && s.rir <= 1) return true;
    const key = `${s.exerciseId}::${s.equipment ?? ''}`;
    const topWeight = maxWeightByExercise.get(key) ?? 0;
    return topWeight > 0 && s.weightKg >= topWeight && s.setType !== 'warmup';
  });
}

export function formatSetMomentLabel(s: FitnessWorkoutSetDTO): string {
  const loadText =
    s.loadMode === 'options'
      ? s.loadLabel ?? '—'
      : s.loadMode === 'bodyweight'
        ? 'Peso corporal'
        : `${s.weightKg} kg`;
  return `${s.exerciseName} · S${s.setNumber} (${loadText} × ${s.reps})`;
}

export function formatRouteMomentLabel(r: FitnessClimbingRouteDTO): string {
  return `R${r.routeNumber} · ${r.displayLabel}`;
}

function round1Num(val: number): number {
  return Math.round(val * 10) / 10;
}

export function selectPrimaryWorkoutsByDate(
  workouts: ReadonlyArray<DailyMusicWorkoutInput>
): Map<string, DailyMusicWorkoutInput> {
  const byDate = new Map<string, DailyMusicWorkoutInput>();
  for (const w of workouts) {
    const kind =
      w.activityKind ??
      classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
    if (kind === 'walking') continue;
    if (w.durationMinutes <= 0 && !w.finishedAt) continue;
    const prev = byDate.get(w.dateIso);
    if (!prev || w.durationMinutes > prev.durationMinutes) {
      byDate.set(w.dateIso, w);
    }
  }
  return byDate;
}

export function assembleDailyMusicFeatureMap(params: {
  dailyLogs: ReadonlyArray<DailyMusicDailyInput>;
  primaryWorkoutByDate: ReadonlyMap<string, DailyMusicWorkoutInput>;
  results: ReadonlyMap<string, TrazaMusicWindowResultDTO>;
}): Map<string, DailyMusicFeatures> {
  const out = new Map<string, DailyMusicFeatures>();
  const allDates = new Set<string>([
    ...params.dailyLogs.map((d) => d.dateIso),
    ...params.primaryWorkoutByDate.keys(),
  ]);

  for (const dateIso of allDates) {
    const preSleepRes = params.results.get(`presleep:${dateIso}`)?.summary;
    const w = params.primaryWorkoutByDate.get(dateIso);
    const workoutRes = w ? params.results.get(`workout:${w.id}`)?.summary : undefined;
    if (!preSleepRes && !workoutRes) continue;

    let preSleepListeningMin: number | null = null;
    let preSleepHasMusic = false;
    let preSleepMusicBpm: number | null = null;
    let preSleepMusicEnergy: number | null = null;
    let preSleepMusicArousal: number | null = null;
    let preSleepMusicLufs: number | null = null;
    let preSleepCalmShare: number | null = null;
    let preSleepSilenceBeforeMin: number | null = null;
    let preSleepDominantMood: string | null = null;
    let preSleepDominantMacroGenre: string | null = null;

    if (preSleepRes) {
      if (preSleepRes.scrobbleCount === 0) {
        preSleepListeningMin = 0;
        preSleepHasMusic = false;
        preSleepSilenceBeforeMin = 120;
      } else {
        preSleepListeningMin = round1Num(preSleepRes.listeningSec / 60);
        preSleepHasMusic = true;
        preSleepMusicBpm = preSleepRes.weightedAcoustics.avgBpm;
        preSleepMusicEnergy = preSleepRes.weightedAcoustics.avgEnergy;
        preSleepMusicArousal = preSleepRes.weightedAcoustics.avgArousal;
        preSleepMusicLufs = preSleepRes.weightedAcoustics.avgLoudnessLufs;
        preSleepCalmShare = preSleepRes.weightedAcoustics.calmShare;
        preSleepSilenceBeforeMin =
          preSleepRes.silenceBeforeWindowEndSec !== null
            ? round1Num(preSleepRes.silenceBeforeWindowEndSec / 60)
            : null;
        preSleepDominantMood = preSleepRes.dominantMood;
        preSleepDominantMacroGenre = preSleepRes.dominantMacroGenre;
      }
    }

    let workoutMusicBpm: number | null = null;
    let workoutMusicEnergy: number | null = null;
    let workoutMusicCoverage: number | null = null;
    let workoutDominantMood: string | null = null;

    if (workoutRes) {
      workoutMusicCoverage = workoutRes.listeningCoverageRatio;
      if (workoutRes.scrobbleCount > 0) {
        workoutMusicBpm = workoutRes.weightedAcoustics.avgBpm;
        workoutMusicEnergy = workoutRes.weightedAcoustics.avgEnergy;
        workoutDominantMood = workoutRes.dominantMood;
      }
    }

    out.set(dateIso, {
      dateIso,
      preSleepListeningMin,
      preSleepHasMusic,
      preSleepMusicBpm,
      preSleepMusicEnergy,
      preSleepMusicArousal,
      preSleepMusicLufs,
      preSleepCalmShare,
      preSleepSilenceBeforeMin,
      preSleepDominantMood,
      preSleepDominantMacroGenre,
      workoutMusicBpm,
      workoutMusicEnergy,
      workoutMusicCoverage,
      workoutDominantMood,
    });
  }

  return out;
}
