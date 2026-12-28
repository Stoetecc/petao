import type Database from 'better-sqlite3';
import type {
  DailyMusicFeatures,
  FitnessClimbingRouteDTO,
  FitnessWorkoutDTO,
  FitnessWorkoutSetDTO,
  TrazaMusicStatusDTO,
  TrazaMusicWindowItemDTO,
  TrazaMusicWindowResultDTO,
  TrazaMusicWindowSummaryDTO,
  WorkoutActivityKind,
  WorkoutSoundtrackDTO,
  WorkoutSoundtrackMomentDTO,
} from '../../shared/types.js';
import { DEFAULT_TRAZA_MUSIC_BASE_URL } from '../../shared/defaults.js';
import { DEFAULT_TIME_ZONE, nowUnix, parseLocalDateTimeIsoToUnixInTz } from '../utils/time.js';
import { classifyWorkoutActivity } from './fitness/shared.js';
import type { SettingsService } from './settings.js';
import {
  pickRecentObsessionTrack,
  pickWorkoutTopTrack,
  RECENT_OBSESSION_WINDOW_SEC,
  type RecentObsessionTrack,
  type WorkoutTopTrack,
} from './workout-top-track.js';

export type { DailyMusicFeatures };

const REQUEST_TIMEOUT_MS = 5000;
const BATCH_CHUNK_SIZE = 200;
const HISTORIC_WINDOW_AGE_SEC = 86_400;
const HISTORIC_CACHE_TTL_SEC = 7 * 86_400;
const RECENT_CACHE_TTL_SEC = 300;

export interface TrazaMusicWindowQueryInput {
  id: string;
  from?: number;
  to?: number;
  at?: number;
  include?: Array<'items' | 'summary'>;
  topLimit?: number;
}

export interface TrazaMusicBatchQueryOutcome {
  results: Map<string, TrazaMusicWindowResultDTO>;
  fromCacheCount: number;
  fetchedCount: number;
  sourceError: string | null;
}

function normalizeBaseUrl(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_TRAZA_MUSIC_BASE_URL;
}

function buildCacheKey(kind: string, w: TrazaMusicWindowQueryInput): string {
  const includeKey = [...(w.include ?? ['items', 'summary'])].sort().join(',');
  const topKey = w.topLimit ?? 10;
  if (w.at !== undefined) {
    return `${kind}:at:${Math.trunc(w.at)}:${includeKey}:${topKey}`;
  }
  return `${kind}:range:${Math.trunc(w.from ?? 0)}:${Math.trunc(w.to ?? 0)}:${includeKey}:${topKey}`;
}

function computeEffectiveWorkoutEnd(workout: Pick<FitnessWorkoutDTO, 'startedAt' | 'finishedAt' | 'durationMinutes'>): number {
  if (workout.finishedAt !== null && workout.finishedAt >= workout.startedAt) {
    return workout.finishedAt;
  }
  return workout.startedAt + Math.max(1, workout.durationMinutes) * 60;
}

function selectNotableSets(sets: ReadonlyArray<FitnessWorkoutSetDTO>): FitnessWorkoutSetDTO[] {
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

function formatSetMomentLabel(s: FitnessWorkoutSetDTO): string {
  const loadText =
    s.loadMode === 'options'
      ? s.loadLabel ?? '—'
      : s.loadMode === 'bodyweight'
        ? 'Peso corporal'
        : `${s.weightKg} kg`;
  return `${s.exerciseName} · S${s.setNumber} (${loadText} × ${s.reps})`;
}

function formatRouteMomentLabel(r: FitnessClimbingRouteDTO): string {
  return `R${r.routeNumber} · ${r.displayLabel}`;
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

const PRE_SLEEP_WINDOW_SEC = 7200;

function round1Num(val: number): number {
  return Math.round(val * 10) / 10;
}

function selectPrimaryWorkoutsByDate(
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

function assembleDailyMusicFeatureMap(params: {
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

export class TrazaMusicService {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly settings: SettingsService,
    private readonly timeZone = DEFAULT_TIME_ZONE,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  isConfigured(): boolean {
    const s = this.settings.getInternal();
    return Boolean(s.trazaMusicEnabled && s.trazaMusicBaseUrl.trim() && s.trazaMusicToken.trim());
  }

  private resolveCredentials(overrides?: {
    trazaMusicBaseUrl?: string;
    trazaMusicToken?: string | null;
  }): { baseUrl: string; token: string } {
    const s = this.settings.getInternal();
    const baseUrl = normalizeBaseUrl(overrides?.trazaMusicBaseUrl ?? s.trazaMusicBaseUrl);
    const token =
      overrides?.trazaMusicToken !== undefined
        ? (overrides.trazaMusicToken ?? '').trim()
        : s.trazaMusicToken.trim();
    return { baseUrl, token };
  }

  private async requestJson<T>(
    path: string,
    init: {
      method?: 'GET' | 'POST';
      body?: unknown;
      baseUrl: string;
      token: string;
      timeoutMs?: number;
    }
  ): Promise<T> {
    if (!init.baseUrl) {
      throw new Error('Falta configurar la URL base de Traza Music');
    }
    if (!init.token) {
      throw new Error('Falta configurar el token de Traza Music');
    }
    const url = `${init.baseUrl}${path}`;
    const headers: Record<string, string> = {
      'X-Traza-Token': init.token,
      Accept: 'application/json',
    };
    let serializedBody: string | undefined;
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      serializedBody = JSON.stringify(init.body);
    }

    const res = await this.fetchImpl(url, {
      method: init.method ?? 'GET',
      headers,
      body: serializedBody,
      signal: AbortSignal.timeout(init.timeoutMs ?? REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: string };
        if (errJson?.error) detail = `${errJson.error} (HTTP ${res.status})`;
      } catch {
        // Ignorar cuerpo no JSON
      }
      throw new Error(`Error comunicando con Traza Music: ${detail}`);
    }

    return (await res.json()) as T;
  }

  async getStatus(overrides?: {
    trazaMusicBaseUrl?: string;
    trazaMusicToken?: string | null;
  }): Promise<TrazaMusicStatusDTO> {
    const { baseUrl, token } = this.resolveCredentials(overrides);
    return this.requestJson<TrazaMusicStatusDTO>('/api/v1/music/status', {
      method: 'GET',
      baseUrl,
      token,
    });
  }

  async triggerSyncIfStale(
    minFreshnessSec = 90
  ): Promise<{ ok: boolean; synced?: boolean; message?: string } | null> {
    if (!this.isConfigured()) return null;
    const { baseUrl, token } = this.resolveCredentials();
    try {
      return await this.requestJson<{ ok: boolean; synced?: boolean; message?: string }>(
        '/api/v1/music/sync',
        {
          method: 'POST',
          body: { minFreshnessSec },
          baseUrl,
          token,
          timeoutMs: 8000,
        }
      );
    } catch (err) {
      console.warn(
        '[TrazaMusic] No se pudo sincronizar tras entreno:',
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }
  }

  async queryWindowsBatch(
    windows: ReadonlyArray<TrazaMusicWindowQueryInput>,
    options: { refresh?: boolean; cacheKind?: string } = {}
  ): Promise<Map<string, TrazaMusicWindowResultDTO>> {
    const outcome = await this.queryWindowsBatchWithMeta(windows, options);
    return outcome.results;
  }

  async queryWindowsBatchWithMeta(
    windows: ReadonlyArray<TrazaMusicWindowQueryInput>,
    options: { refresh?: boolean; cacheKind?: string } = {}
  ): Promise<TrazaMusicBatchQueryOutcome> {
    const results = new Map<string, TrazaMusicWindowResultDTO>();
    if (windows.length === 0) {
      return { results, fromCacheCount: 0, fetchedCount: 0, sourceError: null };
    }

    const cacheKind = options.cacheKind ?? 'window';
    const now = nowUnix();
    const keyed = windows.map((w) => ({
      input: w,
      cacheKey: buildCacheKey(cacheKind, w),
      fromTs: Math.trunc(w.at !== undefined ? w.at : (w.from ?? 0)),
      toTs: Math.trunc(w.at !== undefined ? w.at : (w.to ?? 0)),
    }));

    const uniqueKeys = Array.from(new Set(keyed.map((k) => k.cacheKey)));
    const cachedMap = new Map<string, { payloadJson: string; fetchedAt: number; toTs: number }>();

    for (let i = 0; i < uniqueKeys.length; i += 400) {
      const slice = uniqueKeys.slice(i, i + 400);
      const placeholders = slice.map(() => '?').join(',');
      const rows = this.sqlite
        .prepare(
          `SELECT cache_key, payload_json, fetched_at, to_ts
           FROM music_window_cache
           WHERE cache_key IN (${placeholders})`
        )
        .all(...slice) as Array<{
        cache_key: string;
        payload_json: string;
        fetched_at: number;
        to_ts: number;
      }>;
      for (const r of rows) {
        cachedMap.set(r.cache_key, {
          payloadJson: r.payload_json,
          fetchedAt: r.fetched_at,
          toTs: r.to_ts,
        });
      }
    }

    const misses: typeof keyed = [];
    const staleFallbackById = new Map<string, TrazaMusicWindowResultDTO>();
    let fromCacheCount = 0;

    for (const item of keyed) {
      const cached = cachedMap.get(item.cacheKey);
      if (cached) {
        try {
          const parsed = JSON.parse(cached.payloadJson) as Omit<TrazaMusicWindowResultDTO, 'id'>;
          const hydrated: TrazaMusicWindowResultDTO = { ...parsed, id: item.input.id };
          const ttlSec =
            cached.toTs < now - HISTORIC_WINDOW_AGE_SEC
              ? HISTORIC_CACHE_TTL_SEC
              : RECENT_CACHE_TTL_SEC;
          const isFresh = !options.refresh && now - cached.fetchedAt <= ttlSec;
          if (isFresh) {
            results.set(item.input.id, hydrated);
            fromCacheCount += 1;
            continue;
          }
          staleFallbackById.set(item.input.id, hydrated);
        } catch {
          // Cache corrupto; se refetchea
        }
      }
      misses.push(item);
    }

    if (misses.length === 0 || !this.isConfigured()) {
      for (const [id, fallback] of staleFallbackById) {
        if (!results.has(id)) {
          results.set(id, fallback);
          fromCacheCount += 1;
        }
      }
      return { results, fromCacheCount, fetchedCount: 0, sourceError: null };
    }

    const { baseUrl, token } = this.resolveCredentials();
    const upsertStmt = this.sqlite.prepare(
      `INSERT INTO music_window_cache (cache_key, kind, from_ts, to_ts, payload_json, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         kind = excluded.kind,
         from_ts = excluded.from_ts,
         to_ts = excluded.to_ts,
         payload_json = excluded.payload_json,
         fetched_at = excluded.fetched_at`
    );

    const uniqueMissByCacheKey = new Map<string, (typeof keyed)[number]>();
    for (const m of misses) {
      if (!uniqueMissByCacheKey.has(m.cacheKey)) {
        uniqueMissByCacheKey.set(m.cacheKey, m);
      }
    }
    const uniqueMisses = Array.from(uniqueMissByCacheKey.values());
    let fetchedCount = 0;
    let sourceError: string | null = null;

    for (let i = 0; i < uniqueMisses.length; i += BATCH_CHUNK_SIZE) {
      const chunk = uniqueMisses.slice(i, i + BATCH_CHUNK_SIZE);
      const reqWindows = chunk.map((m) => ({
        id: m.cacheKey,
        ...(m.input.at !== undefined
          ? { at: Math.trunc(m.input.at) }
          : { from: Math.trunc(m.input.from ?? 0), to: Math.trunc(m.input.to ?? 0) }),
        ...(m.input.include ? { include: m.input.include } : {}),
        ...(m.input.topLimit !== undefined ? { topLimit: m.input.topLimit } : {}),
      }));

      try {
        const resp = await this.requestJson<{ results: TrazaMusicWindowResultDTO[] }>(
          '/api/v1/music/windows/batch',
          {
            method: 'POST',
            body: { windows: reqWindows },
            baseUrl,
            token,
            timeoutMs: 10_000,
          }
        );
        const byCacheKey = new Map(resp.results.map((r) => [r.id, r]));
        const fetchedAt = nowUnix();

        this.sqlite.transaction(() => {
          for (const m of chunk) {
            const res = byCacheKey.get(m.cacheKey);
            if (!res) continue;
            const toStore = {
              window: res.window,
              ...(res.items !== undefined ? { items: res.items } : {}),
              ...(res.summary !== undefined ? { summary: res.summary } : {}),
            };
            upsertStmt.run(
              m.cacheKey,
              cacheKind,
              m.fromTs,
              m.toTs,
              JSON.stringify(toStore),
              fetchedAt
            );
          }
        })();

        for (const m of misses) {
          const res = byCacheKey.get(m.cacheKey);
          if (res) {
            results.set(m.input.id, { ...res, id: m.input.id });
            fetchedCount += 1;
          }
        }
      } catch (err) {
        sourceError = err instanceof Error ? err.message : 'No se pudo consultar Traza Music';
        console.warn('[TrazaMusic] Error consultando windows/batch:', sourceError);
        break;
      }
    }

    for (const [id, fallback] of staleFallbackById) {
      if (!results.has(id)) {
        results.set(id, fallback);
        fromCacheCount += 1;
      }
    }

    return { results, fromCacheCount, fetchedCount, sourceError };
  }

  async getWorkoutSoundtrack(
    workout: FitnessWorkoutDTO,
    options: { refresh?: boolean } = {}
  ): Promise<WorkoutSoundtrackDTO> {
    const from = workout.startedAt;
    const to = computeEffectiveWorkoutEnd(workout);
    const fallbackMeta = {
      from,
      to,
      durationSec: Math.max(0, to - from),
      isPointQuery: false,
    };

    const configured = this.isConfigured();
    const notableSets = selectNotableSets(workout.sets);
    const completedRoutes = workout.climbingRoutes.filter(
      (r) => r.isCompleted && r.completedAt != null
    );

    const queries: TrazaMusicWindowQueryInput[] = [
      {
        id: 'session',
        from,
        to,
        include: ['items', 'summary'],
        topLimit: 5,
      },
      ...notableSets.map((s) => ({
        id: `set:${s.id}`,
        at: s.completedAt!,
        include: ['items'] as Array<'items' | 'summary'>,
      })),
      ...completedRoutes.map((r) => ({
        id: `route:${r.id}`,
        at: r.completedAt!,
        include: ['items'] as Array<'items' | 'summary'>,
      })),
    ];

    const outcome = await this.queryWindowsBatchWithMeta(queries, {
      refresh: options.refresh,
      cacheKind: 'workout',
    });

    const sessionRes = outcome.results.get('session');
    if (!sessionRes) {
      return {
        workoutId: workout.id,
        configured,
        available: false,
        fromCache: false,
        sourceError: outcome.sourceError,
        window: fallbackMeta,
        summary: null,
        items: [],
        moments: [],
      };
    }

    const moments: WorkoutSoundtrackMomentDTO[] = [];
    for (const s of notableSets) {
      const point = outcome.results.get(`set:${s.id}`);
      const hit: TrazaMusicWindowItemDTO | undefined = point?.items?.[0];
      if (!hit) continue;
      moments.push({
        kind: 'set',
        targetId: s.id,
        label: formatSetMomentLabel(s),
        isPr: s.isPr,
        completedAt: s.completedAt!,
        trackTitle: hit.track.title,
        artistName: hit.track.artistName,
        albumTitle: hit.track.albumTitle,
        offsetIntoTrackSec: hit.offsetIntoTrackSec,
        bpm: hit.track.features?.bpm ?? null,
        energy: hit.track.features?.energy ?? null,
        mood: hit.track.features?.mood ?? null,
        macroGenre: hit.track.features?.macroGenre ?? null,
        isExactTimestamp: true,
      });
    }

    for (const r of completedRoutes) {
      const point = outcome.results.get(`route:${r.id}`);
      const hit: TrazaMusicWindowItemDTO | undefined = point?.items?.[0];
      if (!hit) continue;
      moments.push({
        kind: 'route',
        targetId: r.id,
        label: formatRouteMomentLabel(r),
        isPr: r.isPr,
        completedAt: r.completedAt!,
        trackTitle: hit.track.title,
        artistName: hit.track.artistName,
        albumTitle: hit.track.albumTitle,
        offsetIntoTrackSec: hit.offsetIntoTrackSec,
        bpm: hit.track.features?.bpm ?? null,
        energy: hit.track.features?.energy ?? null,
        mood: hit.track.features?.mood ?? null,
        macroGenre: hit.track.features?.macroGenre ?? null,
        isExactTimestamp: true,
      });
    }

    const summary: TrazaMusicWindowSummaryDTO | null = sessionRes.summary ?? null;

    return {
      workoutId: workout.id,
      configured,
      available: true,
      fromCache: outcome.fetchedCount === 0 && outcome.fromCacheCount > 0,
      sourceError: outcome.sourceError,
      window: sessionRes.window,
      summary,
      items: sessionRes.items ?? [],
      moments,
    };
  }

  /**
   * Calcula la canción más representativa escuchada durante un entreno.
   * Si el entreno es reciente, pide primero a Traza sincronizar Last.fm y refresca la ventana.
   */
  async getWorkoutTopTrack(workout: FitnessWorkoutDTO): Promise<WorkoutTopTrack | null> {
    if (!this.isConfigured()) return null;
    try {
      const end = computeEffectiveWorkoutEnd(workout);
      const isRecent = nowUnix() - end < HISTORIC_WINDOW_AGE_SEC;
      if (isRecent) await this.triggerSyncIfStale(60);
      const st = await this.getWorkoutSoundtrack(workout, { refresh: isRecent });
      return st.available ? pickWorkoutTopTrack(st.items) : null;
    } catch (err) {
      console.warn(
        '[TrazaMusic] No se pudo calcular la canción más escuchada:',
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }
  }

  /**
   * Calcula la obsesión musical reciente (ventana de 7 días previa al fin del entreno),
   * excluyendo las canciones ya usadas en publicaciones anteriores de Hevy.
   */
  async getRecentObsessionTrack(
    workout: FitnessWorkoutDTO,
    excludedTrackKeys?: ReadonlySet<string>
  ): Promise<RecentObsessionTrack | null> {
    if (!this.isConfigured()) return null;
    try {
      const to = computeEffectiveWorkoutEnd(workout);
      const from = Math.max(0, to - RECENT_OBSESSION_WINDOW_SEC);
      const isRecent = nowUnix() - to < HISTORIC_WINDOW_AGE_SEC;
      if (isRecent) await this.triggerSyncIfStale(60);

      const outcome = await this.queryWindowsBatchWithMeta(
        [
          {
            id: 'obsession7d',
            from,
            to,
            include: ['items'],
            topLimit: 50,
          },
        ],
        { refresh: isRecent, cacheKind: 'hevy_obsession' }
      );
      const win = outcome.results.get('obsession7d');
      if (!win) return null;
      return pickRecentObsessionTrack(win.items ?? [], excludedTrackKeys);
    } catch (err) {
      console.warn(
        '[TrazaMusic] No se pudo calcular la obsesión musical reciente:',
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }
  }

  private buildDailyMusicQueries(params: {
    dailyLogs: ReadonlyArray<DailyMusicDailyInput>;
    workouts: ReadonlyArray<DailyMusicWorkoutInput>;
  }): {
    queries: TrazaMusicWindowQueryInput[];
    primaryWorkoutByDate: Map<string, DailyMusicWorkoutInput>;
  } {
    const primaryWorkoutByDate = selectPrimaryWorkoutsByDate(params.workouts);
    const queries: TrazaMusicWindowQueryInput[] = [];

    for (const d of params.dailyLogs) {
      if (!d.sleepStartAt) continue;
      const sleepStartUnix = parseLocalDateTimeIsoToUnixInTz(d.sleepStartAt, this.timeZone);
      if (sleepStartUnix === null || sleepStartUnix <= PRE_SLEEP_WINDOW_SEC) continue;
      queries.push({
        id: `presleep:${d.dateIso}`,
        from: sleepStartUnix - PRE_SLEEP_WINDOW_SEC,
        to: sleepStartUnix,
        include: ['summary'],
        topLimit: 3,
      });
    }

    for (const w of primaryWorkoutByDate.values()) {
      const to = computeEffectiveWorkoutEnd({
        startedAt: w.startedAt,
        finishedAt: w.finishedAt ?? null,
        durationMinutes: w.durationMinutes,
      });
      if (to <= w.startedAt) continue;
      queries.push({
        id: `workout:${w.id}`,
        from: w.startedAt,
        to,
        include: ['summary'],
        topLimit: 3,
      });
    }

    return { queries, primaryWorkoutByDate };
  }

  /**
   * Lee únicamente las ventanas ya cacheadas en `music_window_cache` de forma síncrona (sin red).
   */
  loadCachedDailyMusicFeatureMap(params: {
    dailyLogs: ReadonlyArray<DailyMusicDailyInput>;
    workouts: ReadonlyArray<DailyMusicWorkoutInput>;
  }): Map<string, DailyMusicFeatures> {
    const { queries, primaryWorkoutByDate } = this.buildDailyMusicQueries(params);
    if (queries.length === 0) return new Map();

    const keyed = queries.map((q) => ({
      id: q.id,
      cacheKey: buildCacheKey('daily_music', q),
    }));
    const uniqueKeys = Array.from(new Set(keyed.map((k) => k.cacheKey)));
    const cachedByKey = new Map<string, TrazaMusicWindowResultDTO>();

    for (let i = 0; i < uniqueKeys.length; i += 400) {
      const slice = uniqueKeys.slice(i, i + 400);
      const placeholders = slice.map(() => '?').join(',');
      const rows = this.sqlite
        .prepare(
          `SELECT cache_key, payload_json
           FROM music_window_cache
           WHERE cache_key IN (${placeholders})`
        )
        .all(...slice) as Array<{ cache_key: string; payload_json: string }>;
      for (const r of rows) {
        try {
          const parsed = JSON.parse(r.payload_json) as Omit<TrazaMusicWindowResultDTO, 'id'>;
          cachedByKey.set(r.cache_key, { ...parsed, id: r.cache_key });
        } catch {
          // Ignorar caché corrupta
        }
      }
    }

    const results = new Map<string, TrazaMusicWindowResultDTO>();
    for (const item of keyed) {
      const hit = cachedByKey.get(item.cacheKey);
      if (hit) results.set(item.id, { ...hit, id: item.id });
    }

    return assembleDailyMusicFeatureMap({
      dailyLogs: params.dailyLogs,
      primaryWorkoutByDate,
      results,
    });
  }

  /**
   * Hidrata por lotes (<=200) desde Traza Music las ventanas de 2h pre-sueño y entrenos,
   * reutilizando `music_window_cache` y degradando limpiamente ante errores.
   */
  async loadDailyMusicFeatureMap(params: {
    dailyLogs: ReadonlyArray<DailyMusicDailyInput>;
    workouts: ReadonlyArray<DailyMusicWorkoutInput>;
  }): Promise<Map<string, DailyMusicFeatures>> {
    const { queries, primaryWorkoutByDate } = this.buildDailyMusicQueries(params);
    if (queries.length === 0) return new Map();

    const results = await this.queryWindowsBatch(queries, { cacheKind: 'daily_music' });
    return assembleDailyMusicFeatureMap({
      dailyLogs: params.dailyLogs,
      primaryWorkoutByDate,
      results,
    });
  }
}
