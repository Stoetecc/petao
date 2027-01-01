import type Database from 'better-sqlite3';
import type { DrizzleDb } from '../db/index.js';
import type {
  HealthDailyLogDTO,
  HealthLogSource,
  HealthOverviewDTO,
  HealthTodaySummaryDTO,
  WorkoutTelemetryResponseDTO,
} from '../../shared/types.js';
import {
  DEFAULT_TIME_ZONE,
  daysDistanceIso,
  formatDateIsoInTz,
  getTodayIsoMadrid,
  shiftDateIso,
} from '../utils/time.js';
import type { SettingsService } from './settings.js';
import type { NtfyService } from './ntfy.js';
import type { SyncStateManager } from './sync-state.js';
import type { FitnessService } from './fitness.js';
import {
  GOOGLE_HEALTH_LOCATION_SCOPE,
  GOOGLE_HEALTH_SCOPES,
  GoogleHealthApiClient,
} from './google-health/client.js';
import { getOrSyncWorkoutTelemetryImpl } from './google-health/telemetry.js';
import {
  type DailyAccumulator,
  type DailyLogsStoreDeps,
  type HealthDayEntryInput,
  type HealthWebhookBodyMetricInput,
  deleteDailyLog as storeDeleteDailyLog,
  getHealthOverview as storeGetHealthOverview,
  getTodaySummary as storeGetTodaySummary,
  hasWakeupSleepForDate as storeHasWakeupSleepForDate,
  ingestWebhookBatch as storeIngestWebhookBatch,
  listDailyLogs as storeListDailyLogs,
  listDailyLogsByRange as storeListDailyLogsByRange,
  upsertDailyLog as storeUpsertDailyLog,
} from './google-health/daily-logs-store.js';
import { syncBiometricsSteps, syncSecondaryBiometricsSteps } from './google-health/biometrics-sync.js';
import { syncSleepStep } from './google-health/sleep-sync.js';
import { syncWorkoutsStep } from './google-health/workout-sync.js';

export {
  GOOGLE_HEALTH_LOCATION_SCOPE,
  GOOGLE_HEALTH_SCOPES,
  type HealthDayEntryInput,
  type HealthWebhookBodyMetricInput,
};

export class GoogleHealthService {
  private readonly telemetryInFlight = new Map<number, Promise<WorkoutTelemetryResponseDTO>>();
  private readonly apiClient: GoogleHealthApiClient;
  private ntfy?: NtfyService;
  private onHealthDataUpdated?: () => void;

  setNtfy(ntfy: NtfyService): void {
    this.ntfy = ntfy;
  }

  constructor(
    private readonly db: DrizzleDb,
    private readonly sqlite: Database.Database,
    private readonly settings: SettingsService,
    private readonly syncState: SyncStateManager,
    private readonly fitnessService: FitnessService,
    private readonly timeZone = DEFAULT_TIME_ZONE,
    private readonly fetchImpl: typeof fetch = fetch
  ) {
    this.apiClient = new GoogleHealthApiClient(this.settings, this.timeZone, this.fetchImpl);
  }

  setOnHealthDataUpdated(cb: () => void): void {
    this.onHealthDataUpdated = cb;
  }

  private get storeDeps(): DailyLogsStoreDeps {
    return {
      db: this.db,
      sqlite: this.sqlite,
      settings: this.settings,
      fitnessService: this.fitnessService,
      timeZone: this.timeZone,
      onDataUpdated: () => this.emitHealthDataUpdated(),
    };
  }

  private emitHealthDataUpdated(): void {
    const cb = this.onHealthDataUpdated;
    if (!cb) return;
    queueMicrotask(() => {
      if (!this.sqlite.open) return;
      try {
        cb();
      } catch {
        // non-blocking hook
      }
    });
  }

  hasWakeupSleepForDate(dateIso = getTodayIsoMadrid(new Date(), this.timeZone)): boolean {
    return storeHasWakeupSleepForDate(this.storeDeps, dateIso);
  }

  upsertDailyLog(
    input: HealthDayEntryInput,
    source: HealthLogSource = 'manual',
    options?: { skipNotifyHook?: boolean }
  ): HealthDailyLogDTO {
    return storeUpsertDailyLog(this.storeDeps, input, source, options);
  }

  ingestWebhookBatch(payload: {
    days?: HealthDayEntryInput[];
    bodyMetrics?: HealthWebhookBodyMetricInput[];
  }): { daysProcessed: number; bodyMetricsProcessed: number } {
    return storeIngestWebhookBatch(this.storeDeps, payload);
  }

  listDailyLogs(limit = 90): HealthDailyLogDTO[] {
    return storeListDailyLogs(this.storeDeps, limit);
  }

  listDailyLogsByRange(fromIso: string, toIso: string): HealthDailyLogDTO[] {
    return storeListDailyLogsByRange(this.storeDeps, fromIso, toIso);
  }

  deleteDailyLog(id: number): boolean {
    return storeDeleteDailyLog(this.storeDeps, id);
  }

  getTodaySummary(todayIso = getTodayIsoMadrid(new Date(), this.timeZone)): HealthTodaySummaryDTO {
    return storeGetTodaySummary(this.storeDeps, todayIso);
  }

  getHealthOverview(year: number | null = null): HealthOverviewDTO {
    return storeGetHealthOverview(this.storeDeps, year);
  }

  createAuthorizationUrl(): { url: string; redirectUri: string } {
    return this.apiClient.createAuthorizationUrl();
  }

  async exchangeCodeOrUrl(
    codeOrUrl: string,
    expectedState?: string
  ): Promise<{ grantedScopes: string[] }> {
    return this.apiClient.exchangeCodeOrUrl(codeOrUrl, expectedState);
  }

  async getValidAccessToken(forceRefresh = false): Promise<string> {
    return this.apiClient.getValidAccessToken(forceRefresh);
  }

  private resolveSinceLastStartDateIso(todayIso: string): string {
    const lastSuccess = this.sqlite
      .prepare(
        `SELECT finished_at, started_at
         FROM sync_runs
         WHERE provider = 'google_health' AND status = 'success'
         ORDER BY id DESC
         LIMIT 1`
      )
      .get() as { finished_at: number | null; started_at: number | null } | undefined;

    let resolved: string | null = null;
    const ts = lastSuccess?.finished_at ?? lastSuccess?.started_at ?? null;
    if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
      resolved = formatDateIsoInTz(ts, this.timeZone);
    } else {
      const latestLog = this.sqlite
        .prepare(
          `SELECT MAX(date_iso) AS max_date
           FROM health_daily_logs
           WHERE source = 'google_health'`
        )
        .get() as { max_date: string | null } | undefined;
      if (latestLog?.max_date) {
        resolved = latestLog.max_date;
      }
    }

    const minStartIso = shiftDateIso(todayIso, -3649);
    if (!resolved || resolved > todayIso) return todayIso;
    if (resolved < minStartIso) return minStartIso;
    return resolved;
  }


  async syncGoogleHealth(
    options: { days?: number; mode?: 'incremental' | 'since_last' | 'full'; startDateIso?: string } = {}
  ): Promise<{
    daysUpdated: number;
    weightPoints: number;
    exercisesSynced: number;
    warnings: string[];
  }> {
    const mode = options.mode ?? 'incremental';
    const requestedDays = mode === 'full' ? 3650 : (options.days ?? 14);
    const days = Math.min(Math.max(requestedDays, 1), 3650);
    if (this.syncState.isRunning('google_health')) {
      throw new Error('Ya hay una sincronización de Google Health en curso');
    }

    const todayIso = getTodayIsoMadrid(new Date(), this.timeZone);
    const computedStartIso =
      mode === 'since_last'
        ? this.resolveSinceLastStartDateIso(todayIso)
        : shiftDateIso(todayIso, -(days - 1));
    const startIso =
      options.startDateIso && options.startDateIso <= todayIso
        ? options.startDateIso
        : computedStartIso;
    const spanDays = daysDistanceIso(startIso, todayIso) + 1;

    const totalStepsCount = 13;
    this.syncState.startRun(
      'google_health',
      mode === 'full'
        ? 'Conectando con Google Health (histórico completo)...'
        : mode === 'since_last'
          ? `Conectando con Google Health (desde ${startIso}, ${spanDays} ${spanDays === 1 ? 'día' : 'días'})...`
          : `Conectando con Google Health (${days} días)...`,
      totalStepsCount
    );

    try {
      const accessToken = await this.getValidAccessToken();
      const endExclusiveIso = shiftDateIso(todayIso, 1);
      const isLongRange = startIso < shiftDateIso(todayIso, -89);
      const dayBuckets = new Map<string, DailyAccumulator>();
      const ensureDay = (dateIso: string): DailyAccumulator => {
        let cur = dayBuckets.get(dateIso);
        if (!cur) {
          cur = {};
          dayBuckets.set(dateIso, cur);
        }
        return cur;
      };
      const warnings: string[] = [];

      const bioRes = await syncBiometricsSteps(
        {
          apiClient: this.apiClient,
          accessToken,
          startIso,
          todayIso,
          timeZone: this.timeZone,
          endExclusiveIso,
          isLongRange,
          ensureDay,
          warnings,
          updateSyncProgress: (s, t, m) => this.updateSyncProgress(s, t, m),
          totalStepsCount,
        },
        0
      );
      if (bioRes.aborted) {
        return { daysUpdated: 0, weightPoints: 0, exercisesSynced: 0, warnings: ['Base de datos cerrada'] };
      }

      const sleepRes = await syncSleepStep({
        apiClient: this.apiClient,
        accessToken,
        startIso,
        todayIso,
        timeZone: this.timeZone,
        ensureDay,
        warnings,
        updateSyncProgress: (s, t, m) => this.updateSyncProgress(s, t, m),
        stepIdx: bioRes.stepIdx + 1,
        totalStepsCount,
      });
      if (sleepRes.aborted) {
        return { daysUpdated: 0, weightPoints: 0, exercisesSynced: 0, warnings: ['Base de datos cerrada'] };
      }

      const secRes = await syncSecondaryBiometricsSteps(
        {
          apiClient: this.apiClient,
          accessToken,
          startIso,
          todayIso,
          timeZone: this.timeZone,
          endExclusiveIso,
          isLongRange,
          ensureDay,
          warnings,
          updateSyncProgress: (s, t, m) => this.updateSyncProgress(s, t, m),
          totalStepsCount,
        },
        bioRes.stepIdx + 1
      );
      if (secRes.aborted) {
        return { daysUpdated: 0, weightPoints: 0, exercisesSynced: 0, warnings: ['Base de datos cerrada'] };
      }
      const weightsToUpsert = secRes.weightsToUpsert;

      const workRes = await syncWorkoutsStep({
        apiClient: this.apiClient,
        accessToken,
        startIso,
        todayIso,
        timeZone: this.timeZone,
        warnings,
        updateSyncProgress: (s, t, m) => this.updateSyncProgress(s, t, m),
        stepIdx: secRes.stepIdx + 1,
        totalStepsCount,
      });
      if (workRes.aborted) {
        return { daysUpdated: 0, weightPoints: 0, exercisesSynced: 0, warnings: ['Base de datos cerrada'] };
      }
      const { exercisesToUpsert, filteredExternalIds } = workRes;

      if (!this.sqlite.open) {
        return {
          daysUpdated: 0,
          weightPoints: 0,
          exercisesSynced: 0,
          warnings: ['Base de datos cerrada'],
        };
      }

      const syncedWorkoutIds: number[] = [];
      this.sqlite.transaction(() => {
        for (const [dateIso, acc] of dayBuckets.entries()) {
          if (Object.keys(acc).length === 0) continue;
          this.upsertDailyLog({ dateIso, ...acc }, 'google_health', { skipNotifyHook: true });
        }
        for (const w of weightsToUpsert) {
          this.fitnessService.upsertBodyMetric({
            dateIso: w.dateIso,
            source: 'google_health',
            weightKg: w.weightKg,
          });
        }
        for (const exInput of exercisesToUpsert) {
          const saved = this.fitnessService.upsertExternalWorkout(exInput);
          if (exInput.hasGps) syncedWorkoutIds.push(saved.id);
        }
        if (filteredExternalIds.length > 0) {
          const deleteFilteredStmt = this.sqlite.prepare(
            `DELETE FROM fitness_workouts
             WHERE source = 'google_health'
               AND external_id = ?
               AND linked_source IS NULL
               AND NOT EXISTS (SELECT 1 FROM fitness_workout_sets s WHERE s.workout_id = fitness_workouts.id)
               AND NOT EXISTS (SELECT 1 FROM fitness_climbing_routes r WHERE r.workout_id = fitness_workouts.id)
             RETURNING id`
          );
          const deleteEmbedStmt = this.sqlite.prepare(
            'DELETE FROM coach_embeddings WHERE doc_key = ?'
          );
          for (const extId of filteredExternalIds) {
            const deleted = deleteFilteredStmt.get(extId) as { id: number } | undefined;
            if (deleted) {
              deleteEmbedStmt.run(`workout:${deleted.id}`);
            }
          }
        }
      })();

      const daysUpdated = dayBuckets.size;
      const filteredSuffix =
        filteredExternalIds.length > 0
          ? ` (${filteredExternalIds.length} caminata(s) ligera(s) filtrada(s))`
          : '';
      const warnSuffix = warnings.length > 0 ? ` (${warnings.length} aviso/s parciales)` : '';
      if (!this.sqlite.open) {
        return {
          daysUpdated: 0,
          weightPoints: 0,
          exercisesSynced: 0,
          warnings: ['Base de datos cerrada'],
        };
      }

      // Auto-hidratación ligera de rutas GPS recién sincronizadas (antes de liberar el lock de sync)
      const uniqueSyncedIds = [...new Set(syncedWorkoutIds)];
      if (this.hasLocationScope() && uniqueSyncedIds.length > 0 && this.sqlite.open) {
        const placeholders = uniqueSyncedIds.map(() => '?').join(',');
        const pendingGps = this.sqlite
          .prepare(
            `SELECT id
             FROM fitness_workouts
             WHERE id IN (${placeholders})
               AND has_gps = 1
               AND gps_imported = 0
             ORDER BY date_iso DESC, started_at DESC
             LIMIT 5`
          )
          .all(...uniqueSyncedIds) as Array<{ id: number }>;
        for (let i = 0; i < pendingGps.length; i += 1) {
          if (!this.sqlite.open) break;
          if (i > 0) await this.apiClient.pauseIfRealNetwork(1050);
          await this.getOrSyncWorkoutTelemetry(pendingGps[i]!.id).catch(() => null);
        }
      }

      if (!this.sqlite.open) {
        return {
          daysUpdated: 0,
          weightPoints: 0,
          exercisesSynced: 0,
          warnings: ['Base de datos cerrada'],
        };
      }
      this.syncState.finishRun(
        'google_health',
        'success',
        daysUpdated,
        daysUpdated,
        `Sincronizados ${daysUpdated} día(s), ${exercisesToUpsert.length} entreno(s) y ${weightsToUpsert.length} peso(s)${filteredSuffix}${warnSuffix}`
      );
      this.ntfy?.clearOperationalAlertCooldown('google_health_oauth');

      this.emitHealthDataUpdated();

      return {
        daysUpdated,
        weightPoints: weightsToUpsert.length,
        exercisesSynced: exercisesToUpsert.length,
        warnings,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error sincronizando Google Health';
      if (this.sqlite.open) {
        this.syncState.finishRun('google_health', 'error', 0, null, msg);
        if (/invalid_grant|oauth|token|unauthorized|\b401\b|revok|caducad/i.test(msg)) {
          const en = this.settings.getInternal().locale === 'en';
          void this.ntfy
            ?.notifyOperationalAlert({
              key: 'google_health_oauth',
              title: en ? '⚠️ Google Health disconnected' : '⚠️ Google Health desconectado',
              message: en
                ? `Authentication error while syncing: ${msg.slice(0, 180)}`
                : `Fallo de autenticación al sincronizar: ${msg.slice(0, 180)}`,
            })
            .catch(() => undefined);
        }
      }
      throw err;
    }
  }

  hasLocationScope(): boolean {
    return this.apiClient.hasLocationScope();
  }

  async getOrSyncWorkoutTelemetry(
    workoutId: number,
    opts: { refresh?: boolean } = {}
  ): Promise<WorkoutTelemetryResponseDTO> {
    const existingInFlight = this.telemetryInFlight.get(workoutId);
    if (existingInFlight) return existingInFlight;

    const task = getOrSyncWorkoutTelemetryImpl(
      {
        sqlite: this.sqlite,
        settings: this.settings,
        fitnessService: this.fitnessService,
        apiClient: this.apiClient,
        fetchImpl: this.fetchImpl,
      },
      workoutId,
      opts
    ).finally(() => {
      this.telemetryInFlight.delete(workoutId);
    });
    this.telemetryInFlight.set(workoutId, task);
    return task;
  }

  private updateSyncProgress(step: number, total: number, message: string): boolean {
    if (!this.sqlite.open) return false;
    this.syncState.updateProgress('google_health', step, total, message);
    return true;
  }

}
