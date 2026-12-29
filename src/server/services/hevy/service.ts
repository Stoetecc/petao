import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { z } from 'zod';
import type {
  FitnessWorkoutDTO,
  HevyMappingTargetDTO,
  HevyUnmappedExerciseDTO,
  HevyRoutineSyncResultDTO,
  HevyStatusDTO,
  HevyTemplateDTO,
  HevyWorkoutSyncInfoDTO,
} from '../../../shared/types.js';
import type { createHevyCustomExerciseSchema } from '../../../shared/schemas.js';
import { nowUnix } from '../../utils/time.js';
import type { FitnessService } from '../fitness.js';
import { SETTING_KEYS, type SettingsService } from '../settings.js';
import type { TrazaMusicService } from '../traza-music.js';
import { formatHevyObsessionDescription, type RecentObsessionTrack } from '../workout-top-track.js';
import {
  formatClimbingHevyExerciseTitle,
  HevyApiError,
  type HevyWorkoutSyncRow,
} from './matching.js';
import * as client from './client.js';
import * as catalog from './catalog.js';
import * as payloadBuilder from './payload-builder.js';
import * as routineSync from './routine-sync.js';

export class HevyService {
  private readonly inFlightWorkouts = new Map<number, Promise<HevyWorkoutSyncInfoDTO | null>>();

  constructor(
    private readonly sqlite: Database.Database,
    private readonly settings: SettingsService,
    private readonly fitness: FitnessService,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly music?: TrazaMusicService
  ) {}

  private get clientDeps(): client.HevyClientDeps {
    return { sqlite: this.sqlite, settings: this.settings, fetchImpl: this.fetchImpl };
  }

  isWorkoutSyncInFlight(workoutId: number): boolean {
    return this.inFlightWorkouts.has(workoutId);
  }

  isEnabled(): boolean {
    const s = this.settings.getInternal();
    return s.hevyEnabled && Boolean(s.hevyApiKey);
  }

  isAutoSyncEnabled(): boolean {
    const s = this.settings.getInternal();
    return s.hevyEnabled && s.hevyAutoSyncWorkouts && Boolean(s.hevyApiKey.trim());
  }

  private resolveApiKey(overrideKey?: string | null): string {
    return client.resolveApiKey(this.settings, overrideKey);
  }

  getStatus(): HevyStatusDTO {
    const s = this.settings.getInternal();
    const username = (this.settings.getRaw(SETTING_KEYS.HEVY_ACCOUNT_USERNAME) ?? '').trim();
    const url = (this.settings.getRaw(SETTING_KEYS.HEVY_ACCOUNT_URL) ?? '').trim();
    const isProRaw = this.settings.getRaw(SETTING_KEYS.HEVY_ACCOUNT_IS_PRO);

    const tplRow = this.sqlite
      .prepare('SELECT COUNT(*) AS c FROM hevy_exercise_templates')
      .get() as { c: number };

    const targets = this.listMappingTargets(false);
    const mappedTargetsCount = targets.filter((t) => t.mappedTemplate !== null).length;

    const syncCounts = this.sqlite
      .prepare('SELECT status, COUNT(*) AS c FROM hevy_workout_syncs GROUP BY status')
      .all() as Array<{ status: string; c: number }>;
    const countMap = new Map(syncCounts.map((r) => [r.status, r.c]));

    const eligibleRow = this.sqlite
      .prepare(
        `SELECT COUNT(*) AS c
         FROM fitness_workouts w
         WHERE EXISTS (
           SELECT 1 FROM fitness_climbing_routes r WHERE r.workout_id = w.id AND r.is_completed = 1
         ) OR (
           NOT EXISTS (SELECT 1 FROM fitness_climbing_routes r WHERE r.workout_id = w.id)
           AND EXISTS (SELECT 1 FROM fitness_workout_sets s WHERE s.workout_id = w.id AND s.is_completed = 1)
         )`
      )
      .get() as { c: number };

    return {
      enabled: s.hevyEnabled,
      apiKeyConfigured: Boolean(s.hevyApiKey),
      autoSyncWorkouts: s.hevyAutoSyncWorkouts,
      account: username
        ? {
            username,
            url,
            isPro: isProRaw === '1',
          }
        : null,
      remoteWorkoutCount: null,
      templatesCount: tplRow.c,
      mappedTargetsCount,
      totalTargetsCount: targets.length,
      syncedWorkoutsCount: countMap.get('synced') ?? 0,
      pendingMappingWorkoutsCount: countMap.get('pending_mapping') ?? 0,
      errorWorkoutsCount: countMap.get('error') ?? 0,
      eligibleWorkoutsCount: eligibleRow.c,
    };
  }


  async testAndSyncCatalog(overrides?: { hevyApiKey?: string | null }): Promise<HevyStatusDTO> {
    const apiKey = this.resolveApiKey(overrides?.hevyApiKey);
    const savedKey = this.settings.getInternal().hevyApiKey;
    const isUsingSavedKey = Boolean(apiKey && apiKey === savedKey);

    const userRes = await client.requestHevyJson<{
      data?: {
        id?: string;
        username?: string;
        name?: string;
        url?: string;
        is_pro?: boolean;
      };
    }>(this.fetchImpl, apiKey, '/v1/user/info');

    const accountData = userRes?.data;
    if (!accountData?.username) {
      throw new HevyApiError('Respuesta inesperada de /v1/user/info en Hevy', 502);
    }
    if (accountData.is_pro === false) {
      throw new HevyApiError('La cuenta de Hevy necesita suscripción Hevy Pro para usar la API', 403);
    }

    const countRes = await client.requestHevyJson<{ workout_count?: number }>(this.fetchImpl, apiKey,
      '/v1/workouts/count'
    );

    if (isUsingSavedKey || !savedKey) {
      await client.fetchAndCacheAllTemplates(this.clientDeps, apiKey);
      this.sqlite.transaction(() => {
        if (!savedKey && apiKey) {
          this.settings.setRaw(SETTING_KEYS.HEVY_API_KEY, apiKey);
        }
        this.settings.setRaw(SETTING_KEYS.HEVY_ACCOUNT_USERNAME, accountData.username ?? '');
        this.settings.setRaw(SETTING_KEYS.HEVY_ACCOUNT_URL, accountData.url ?? '');
        this.settings.setRaw(SETTING_KEYS.HEVY_ACCOUNT_IS_PRO, accountData.is_pro ? '1' : '0');
      })();
    }

    const status = this.getStatus();
    return {
      ...status,
      account: {
        username: accountData.username,
        url: accountData.url ?? '',
        isPro: Boolean(accountData.is_pro),
      },
      remoteWorkoutCount: typeof countRes?.workout_count === 'number' ? countRes.workout_count : null,
    };
  }


  listTemplates(query?: string, muscleGroup?: string): HevyTemplateDTO[] {
    return catalog.listTemplates(this.sqlite, query, muscleGroup);
  }

  listMappingTargets(includeSuggestions = true): HevyMappingTargetDTO[] {
    return catalog.listMappingTargets(this.sqlite, includeSuggestions);
  }

  async upsertMappings(
    mappings: Array<{ exerciseId: number; equipmentKey: string; hevyTemplateId: string }>
  ): Promise<{ targets: HevyMappingTargetDTO[]; retriedWorkouts: number }> {
    const res = await catalog.upsertMappings(this.clientDeps, mappings);
    const retriedWorkouts = await this.retryPendingWorkouts();
    return { targets: res.targets, retriedWorkouts };
  }

  deleteMapping(exerciseId: number, equipmentKey: string): HevyMappingTargetDTO[] {
    return catalog.deleteMapping(this.sqlite, exerciseId, equipmentKey);
  }

  async createCustomExerciseAndMap(
    input: z.infer<typeof createHevyCustomExerciseSchema>
  ): Promise<{ template: HevyTemplateDTO; targets: HevyMappingTargetDTO[]; retriedWorkouts: number }> {
    const res = await catalog.createCustomExerciseAndMap(this.clientDeps, input);
    const retriedWorkouts = await this.retryPendingWorkouts();
    return { template: res.template, targets: res.targets, retriedWorkouts };
  }

  async ensureAllClimbingTemplates(): Promise<Array<{ title: string; templateId: string }>> {
    return catalog.ensureAllClimbingTemplates(this.clientDeps);
  }

  isWorkoutAlreadySynced(workoutId: number): boolean {
    const row = this.sqlite
      .prepare('SELECT status FROM hevy_workout_syncs WHERE workout_id = ?')
      .get(workoutId) as { status: string } | undefined;
    return row?.status === 'synced';
  }

  private upsertWorkoutSyncRow(params: {
    workoutId: number;
    hevyWorkoutId: string | null;
    status: 'synced' | 'pending_mapping' | 'syncing' | 'error';
    unmappedExercises?: HevyUnmappedExerciseDTO[];
    lastError?: string | null;
    payloadHash?: string | null;
    obsessionTrackKey?: string | null;
    obsessionLabel?: string | null;
    syncedAt?: number | null;
  }): HevyWorkoutSyncInfoDTO {
    const ts = nowUnix();
    const unmapped = params.unmappedExercises ?? [];
    if (!this.sqlite.open) {
      return {
        status: params.status,
        hevyWorkoutId: params.hevyWorkoutId,
        syncedAt: params.syncedAt ?? null,
        lastError: params.lastError ?? null,
        unmappedExercises: unmapped,
      };
    }
    const workoutExists = this.sqlite
      .prepare('SELECT 1 FROM fitness_workouts WHERE id = ? LIMIT 1')
      .get(params.workoutId);
    if (!workoutExists) {
      return {
        status: params.status,
        hevyWorkoutId: params.hevyWorkoutId,
        syncedAt: params.syncedAt ?? null,
        lastError: params.lastError ?? null,
        unmappedExercises: unmapped,
      };
    }
    this.sqlite
      .prepare(
        `INSERT INTO hevy_workout_syncs (
           workout_id, hevy_workout_id, status, unmapped_json, last_error, payload_hash,
           obsession_track_key, obsession_label, synced_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(workout_id) DO UPDATE SET
           hevy_workout_id = COALESCE(excluded.hevy_workout_id, hevy_workout_syncs.hevy_workout_id),
           status = excluded.status,
           unmapped_json = excluded.unmapped_json,
           last_error = excluded.last_error,
           payload_hash = COALESCE(excluded.payload_hash, hevy_workout_syncs.payload_hash),
           obsession_track_key = CASE
             WHEN excluded.status = 'synced' THEN excluded.obsession_track_key
             WHEN hevy_workout_syncs.status = 'synced' THEN hevy_workout_syncs.obsession_track_key
             ELSE NULL
           END,
           obsession_label = CASE
             WHEN excluded.status = 'synced' THEN excluded.obsession_label
             WHEN hevy_workout_syncs.status = 'synced' THEN hevy_workout_syncs.obsession_label
             ELSE NULL
           END,
           synced_at = COALESCE(excluded.synced_at, hevy_workout_syncs.synced_at),
           updated_at = excluded.updated_at`
      )
      .run(
        params.workoutId,
        params.hevyWorkoutId,
        params.status,
        JSON.stringify(unmapped),
        params.lastError ?? null,
        params.payloadHash ?? null,
        params.status === 'synced' ? (params.obsessionTrackKey ?? null) : null,
        params.status === 'synced' ? (params.obsessionLabel ?? null) : null,
        params.syncedAt ?? null,
        ts
      );

    const row = this.sqlite
      .prepare(
        'SELECT workout_id, hevy_workout_id, status, unmapped_json, last_error, payload_hash, synced_at FROM hevy_workout_syncs WHERE workout_id = ?'
      )
      .get(params.workoutId) as HevyWorkoutSyncRow;

    return {
      status: row.status as HevyWorkoutSyncInfoDTO['status'],
      hevyWorkoutId: row.hevy_workout_id,
      syncedAt: row.synced_at,
      lastError: row.last_error,
      unmappedExercises: unmapped,
    };
  }

  /**
   * Evalúa rápidamente si faltan mapeos antes de responder al cliente y lanza la subida en segundo plano.
   * Nunca re-envía sesiones ya subidas a Hevy.
   */
  evaluateOrEnqueueWorkoutSync(workoutId: number): void {
    if (!this.isEnabled() || this.isWorkoutAlreadySynced(workoutId)) return;
    if (this.inFlightWorkouts.has(workoutId)) return;
    const workout = this.fitness.getWorkoutById(workoutId);
    if (!payloadBuilder.isEligibleHevyWorkout(workout)) return;

    if (!payloadBuilder.isClimbingWorkout(workout)) {
      const missing = payloadBuilder.collectMissingMappings(this.sqlite, workout);
      if (missing.length > 0) {
        this.upsertWorkoutSyncRow({
          workoutId,
          hevyWorkoutId: null,
          status: 'pending_mapping',
          unmappedExercises: missing,
          lastError: null,
        });
        return;
      }
    }

    this.upsertWorkoutSyncRow({
      workoutId,
      hevyWorkoutId: null,
      status: 'syncing',
      unmappedExercises: [],
      lastError: null,
    });

    void this.syncWorkout(workoutId).catch((err) => {
      console.error(`[Hevy] Error sincronizando entreno ${workoutId}:`, err);
    });
  }

  hasWorkoutSyncRecord(workoutId: number): boolean {
    const row = this.sqlite
      .prepare('SELECT 1 FROM hevy_workout_syncs WHERE workout_id = ? LIMIT 1')
      .get(workoutId);
    return Boolean(row);
  }

  getSyncedHevyWorkoutId(workoutId: number): string | null {
    const row = this.sqlite
      .prepare('SELECT hevy_workout_id FROM hevy_workout_syncs WHERE workout_id = ? LIMIT 1')
      .get(workoutId) as { hevy_workout_id: string | null } | undefined;
    return row?.hevy_workout_id ?? null;
  }

  private getUsedObsessionTrackKeys(excludeWorkoutId: number): Set<string> {
    const rows = this.sqlite
      .prepare(
        `SELECT obsession_track_key
         FROM hevy_workout_syncs
         WHERE status = 'synced'
           AND obsession_track_key IS NOT NULL
           AND workout_id != ?`
      )
      .all(excludeWorkoutId) as Array<{ obsession_track_key: string }>;
    return new Set(rows.map((r) => r.obsession_track_key));
  }

  private async loadObsessionTrack(
    workout: FitnessWorkoutDTO,
    usedKeys: ReadonlySet<string>
  ): Promise<RecentObsessionTrack | null> {
    if (!this.music) return null;
    try {
      return await this.music.getRecentObsessionTrack(workout, usedKeys);
    } catch (err) {
      console.warn(
        '[Hevy] No se pudo obtener la obsesión musical reciente del entreno:',
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }
  }


  async syncWorkout(
    workoutId: number,
    options: { forceNewPost?: boolean } = {}
  ): Promise<HevyWorkoutSyncInfoDTO | null> {
    const existingInFlight = this.inFlightWorkouts.get(workoutId);
    if (existingInFlight) {
      return existingInFlight;
    }
    const promise = this.executeSyncWorkout(workoutId, options).finally(() => {
      if (this.inFlightWorkouts.get(workoutId) === promise) {
        this.inFlightWorkouts.delete(workoutId);
      }
    });
    this.inFlightWorkouts.set(workoutId, promise);
    return promise;
  }

  private async executeSyncWorkout(
    workoutId: number,
    options: { forceNewPost?: boolean } = {}
  ): Promise<HevyWorkoutSyncInfoDTO | null> {
    const workout = this.fitness.getWorkoutById(workoutId);
    if (!payloadBuilder.isEligibleHevyWorkout(workout)) {
      return null;
    }

    const existing = this.sqlite
      .prepare(
        'SELECT workout_id, hevy_workout_id, status, unmapped_json, last_error, payload_hash, synced_at FROM hevy_workout_syncs WHERE workout_id = ?'
      )
      .get(workoutId) as HevyWorkoutSyncRow | undefined;

    if (existing?.status === 'synced' && !options.forceNewPost) {
      let unmappedExercises: HevyUnmappedExerciseDTO[] = [];
      try {
        const parsed: unknown = JSON.parse(existing.unmapped_json);
        if (Array.isArray(parsed)) unmappedExercises = parsed as HevyUnmappedExerciseDTO[];
      } catch {
        unmappedExercises = [];
      }
      return {
        status: 'synced',
        hevyWorkoutId: existing.hevy_workout_id,
        syncedAt: existing.synced_at,
        lastError: existing.last_error,
        unmappedExercises,
      };
    }

    const isClimbing = payloadBuilder.isClimbingWorkout(workout);
    if (!isClimbing) {
      const missing = payloadBuilder.collectMissingMappings(this.sqlite, workout);
      if (missing.length > 0) {
        return this.upsertWorkoutSyncRow({
          workoutId,
          hevyWorkoutId: null,
          status: 'pending_mapping',
          unmappedExercises: missing,
          lastError: null,
        });
      }
    }

    const apiKey = this.resolveApiKey();
    if (!apiKey) {
      return this.upsertWorkoutSyncRow({
        workoutId,
        hevyWorkoutId: null,
        status: 'error',
        unmappedExercises: [],
        lastError: 'API key de Hevy no configurada',
      });
    }

    const usedKeys = this.getUsedObsessionTrackKeys(workoutId);
    const obsession = await this.loadObsessionTrack(workout, usedKeys);
    const description = formatHevyObsessionDescription(obsession);

    try {
      let payload: Record<string, unknown>;
      if (isClimbing) {
        const completedRoutes = workout.climbingRoutes.filter((r) => r.isCompleted);
        const titles = completedRoutes.map((r) => formatClimbingHevyExerciseTitle(r));
        const templateIdByTitle = await catalog.ensureClimbingTemplates(this.clientDeps, apiKey, titles);
        payload = payloadBuilder.buildClimbingWorkoutPayload(workout, templateIdByTitle, description);
      } else {
        payload = payloadBuilder.buildWorkoutPayload(this.sqlite, workout, description);
      }

      const payloadStr = JSON.stringify(payload);
      const payloadHash = crypto.createHash('sha256').update(payloadStr).digest('hex');

      const responseData = await client.requestHevyJson(this.fetchImpl, apiKey, '/v1/workouts', {
        method: 'POST',
        body: payloadStr,
      });

      const hevyWorkoutId = client.extractHevyWorkoutId(responseData, null);
      return this.upsertWorkoutSyncRow({
        workoutId,
        hevyWorkoutId,
        status: 'synced',
        unmappedExercises: [],
        lastError: null,
        payloadHash,
        obsessionTrackKey: obsession?.trackKey ?? null,
        obsessionLabel: obsession ? `${obsession.artistName} - ${obsession.title}` : null,
        syncedAt: nowUnix(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error subiendo entreno a Hevy';
      return this.upsertWorkoutSyncRow({
        workoutId,
        hevyWorkoutId: null,
        status: 'error',
        unmappedExercises: [],
        lastError: msg,
      });
    }
  }


  async retryPendingWorkouts(): Promise<number> {
    if (!this.isEnabled()) return 0;
    const pendingRows = this.sqlite
      .prepare(
        `SELECT s.workout_id
         FROM hevy_workout_syncs s
         JOIN fitness_workouts w ON w.id = s.workout_id
         WHERE s.status = 'pending_mapping'
         ORDER BY w.date_iso ASC, w.started_at ASC, w.id ASC`
      )
      .all() as Array<{ workout_id: number }>;

    let syncedCount = 0;
    const delSyncStmt = this.sqlite.prepare('DELETE FROM hevy_workout_syncs WHERE workout_id = ?');
    for (const row of pendingRows) {
      const workout = this.fitness.getWorkoutById(row.workout_id);
      if (!payloadBuilder.isEligibleHevyWorkout(workout)) {
        delSyncStmt.run(row.workout_id);
        continue;
      }
      if (!payloadBuilder.isClimbingWorkout(workout)) {
        const missing = payloadBuilder.collectMissingMappings(this.sqlite, workout);
        if (missing.length > 0) {
          this.upsertWorkoutSyncRow({
            workoutId: row.workout_id,
            hevyWorkoutId: null,
            status: 'pending_mapping',
            unmappedExercises: missing,
            lastError: null,
          });
          continue;
        }
      }
      const outcome = await this.syncWorkout(row.workout_id);
      if (outcome?.status === 'synced') syncedCount += 1;
    }
    return syncedCount;
  }


  async syncRoutines(): Promise<HevyRoutineSyncResultDTO> {
    return routineSync.syncRoutines(
      {
        sqlite: this.sqlite,
        settings: this.settings,
        fitnessService: this.fitness,
        fetchImpl: this.fetchImpl,
      }
    );
  }
}
