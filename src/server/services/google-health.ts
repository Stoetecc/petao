import type Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { round1, round2 } from '../../shared/math.js';
import type { DrizzleDb } from '../db/index.js';
import { healthDailyLogs } from '../db/schema.js';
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
  nowUnix,
  parseLocalDateTimeIsoToUnixInTz,
  shiftDateIso,
} from '../utils/time.js';
import type { SettingsService } from './settings.js';
import type { NtfyService } from './ntfy.js';
import type { SyncStateManager } from './sync-state.js';
import type { FitnessService, UpsertExternalWorkoutInput } from './fitness.js';
import { shouldStoreExternalWorkout } from '../utils/workout-filter.js';
import {
  GOOGLE_HEALTH_LOCATION_SCOPE,
  GOOGLE_HEALTH_SCOPES,
  GoogleHealthApiClient,
} from './google-health/client.js';
import {
  extractDateIsoFromCivil,
  extractExerciseExtendedFields,
  extractLocalDateTimeIso,
  extractNumericValue,
  extractSkinTempDeviationC,
  parseProtobufDurationSeconds,
  parseTimestampIso,
  resolveExerciseName,
} from './google-health/parsers.js';
import { getOrSyncWorkoutTelemetryImpl } from './google-health/telemetry.js';

export { GOOGLE_HEALTH_LOCATION_SCOPE, GOOGLE_HEALTH_SCOPES };

export interface HealthDayEntryInput {
  dateIso?: string;
  steps?: number | null;
  distanceMeters?: number | null;
  activeCaloriesKcal?: number | null;
  totalCaloriesKcal?: number | null;
  activeMinutes?: number | null;
  sleepMinutes?: number | null;
  sleepDeepMinutes?: number | null;
  sleepRemMinutes?: number | null;
  sleepLightMinutes?: number | null;
  sleepAwakeMinutes?: number | null;
  sleepStartAt?: string | null;
  sleepEndAt?: string | null;
  sleepSessions?: number | null;
  restingHrBpm?: number | null;
  hrvMs?: number | null;
  spo2AvgPct?: number | null;
  respiratoryRateBrpm?: number | null;
  skinTempDeviationC?: number | null;
  weightKg?: number | null;
  bodyFatPct?: number | null;
}

export interface HealthWebhookBodyMetricInput {
  dateIso: string;
  weightKg?: number | null;
  bodyFatPct?: number | null;
  muscleMassKg?: number | null;
}

type DailyAccumulator = {
  steps?: number;
  distanceMeters?: number;
  activeCaloriesKcal?: number;
  totalCaloriesKcal?: number;
  activeMinutes?: number;
  sleepMinutes?: number;
  sleepDeepMinutes?: number;
  sleepRemMinutes?: number;
  sleepLightMinutes?: number;
  sleepAwakeMinutes?: number;
  sleepStartAt?: string;
  sleepEndAt?: string;
  sleepSessions?: number;
  restingHrBpm?: number;
  hrvMs?: number;
  spo2AvgPct?: number;
  respiratoryRateBrpm?: number;
  skinTempDeviationC?: number;
};

export class GoogleHealthService {
  private readonly telemetryInFlight = new Map<number, Promise<WorkoutTelemetryResponseDTO>>();
  private readonly apiClient: GoogleHealthApiClient;
  private ntfy?: NtfyService;

  setNtfy(ntfy: NtfyService): void {
    this.ntfy = ntfy;
  }
  private onHealthDataUpdated?: () => void;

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

  private emitHealthDataUpdated(): void {
    const cb = this.onHealthDataUpdated;
    if (!cb) return;
    queueMicrotask(() => {
      if (!this.sqlite.open) return;
      try {
        cb();
      } catch (err) {
        console.error('[GoogleHealth] Error en hook onHealthDataUpdated:', err);
      }
    });
  }

  hasWakeupSleepForDate(dateIso = getTodayIsoMadrid(new Date(), this.timeZone)): boolean {
    const row = this.sqlite
      .prepare('SELECT sleep_minutes, sleep_end_at FROM health_daily_logs WHERE date_iso = ? LIMIT 1')
      .get(dateIso) as { sleep_minutes: number | null; sleep_end_at: string | null } | undefined;
    if (!row || row.sleep_minutes == null || row.sleep_minutes < 90) {
      return false;
    }
    if (row.sleep_end_at) {
      const m = row.sleep_end_at.match(/T(\d{2}):(\d{2})/);
      if (m) {
        const endHour = Number(m[1]);
        if (Number.isInteger(endHour) && endHour < 4) return false;
      }
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Local Storage & Queries
  // ---------------------------------------------------------------------------

  upsertDailyLog(
    entry: HealthDayEntryInput,
    source: HealthLogSource,
    opts: { skipNotifyHook?: boolean } = {}
  ): HealthDailyLogDTO {
    const now = nowUnix();
    const dateIso = entry.dateIso ?? getTodayIsoMadrid(new Date(), this.timeZone);

    if (entry.weightKg != null || entry.bodyFatPct != null) {
      const metricSource =
        source === 'google_health'
          ? 'google_health'
          : source === 'webhook'
            ? 'health_connect'
            : 'manual';
      this.fitnessService.upsertBodyMetric({
        dateIso,
        source: metricSource,
        weightKg: entry.weightKg,
        bodyFatPct: entry.bodyFatPct,
      });
    }

    const existing = this.sqlite
      .prepare(
        `SELECT id, source, steps, distance_meters, active_calories_kcal, total_calories_kcal,
                active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
                sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
                sleep_sessions, resting_hr_bpm, hrv_ms,
                spo2_avg_pct, respiratory_rate_brpm, skin_temp_deviation_c
         FROM health_daily_logs
         WHERE date_iso = ?
         LIMIT 1`
      )
      .get(dateIso) as
      | {
          id: number;
          source: string;
          steps: number | null;
          distance_meters: number | null;
          active_calories_kcal: number | null;
          total_calories_kcal: number | null;
          active_minutes: number | null;
          sleep_minutes: number | null;
          sleep_deep_minutes: number | null;
          sleep_rem_minutes: number | null;
          sleep_light_minutes: number | null;
          sleep_awake_minutes: number | null;
          sleep_start_at: string | null;
          sleep_end_at: string | null;
          sleep_sessions: number | null;
          resting_hr_bpm: number | null;
          hrv_ms: number | null;
          spo2_avg_pct: number | null;
          respiratory_rate_brpm: number | null;
          skin_temp_deviation_c: number | null;
        }
      | undefined;

    if (existing) {
      const preserveManual = existing.source === 'manual' && source === 'google_health';
      const pick = <T>(incoming: T | null | undefined, current: T | null): T | null => {
        if (preserveManual && current !== null) return current;
        return incoming !== undefined ? incoming : current;
      };
      this.db
        .update(healthDailyLogs)
        .set({
          steps: pick(entry.steps, existing.steps),
          distanceMeters: pick(entry.distanceMeters, existing.distance_meters),
          activeCaloriesKcal: pick(entry.activeCaloriesKcal, existing.active_calories_kcal),
          totalCaloriesKcal: pick(entry.totalCaloriesKcal, existing.total_calories_kcal),
          activeMinutes: pick(entry.activeMinutes, existing.active_minutes),
          sleepMinutes: pick(entry.sleepMinutes, existing.sleep_minutes),
          sleepDeepMinutes: pick(entry.sleepDeepMinutes, existing.sleep_deep_minutes),
          sleepRemMinutes: pick(entry.sleepRemMinutes, existing.sleep_rem_minutes),
          sleepLightMinutes: pick(entry.sleepLightMinutes, existing.sleep_light_minutes),
          sleepAwakeMinutes: pick(entry.sleepAwakeMinutes, existing.sleep_awake_minutes),
          sleepStartAt: pick(entry.sleepStartAt, existing.sleep_start_at),
          sleepEndAt: pick(entry.sleepEndAt, existing.sleep_end_at),
          sleepSessions: pick(entry.sleepSessions, existing.sleep_sessions),
          restingHrBpm: pick(entry.restingHrBpm, existing.resting_hr_bpm),
          hrvMs: pick(entry.hrvMs, existing.hrv_ms),
          spo2AvgPct: pick(entry.spo2AvgPct, existing.spo2_avg_pct),
          respiratoryRateBrpm: pick(entry.respiratoryRateBrpm, existing.respiratory_rate_brpm),
          skinTempDeviationC: pick(entry.skinTempDeviationC, existing.skin_temp_deviation_c),
          source: preserveManual ? 'manual' : source,
          updatedAt: now,
        })
        .where(eq(healthDailyLogs.id, existing.id))
        .run();

      if (!opts.skipNotifyHook && (source === 'webhook' || source === 'manual')) {
        this.emitHealthDataUpdated();
      }

      return this.getLogByDate(dateIso)!;
    }

    this.db
      .insert(healthDailyLogs)
      .values({
        dateIso,
        steps: entry.steps ?? null,
        distanceMeters: entry.distanceMeters ?? null,
        activeCaloriesKcal: entry.activeCaloriesKcal ?? null,
        totalCaloriesKcal: entry.totalCaloriesKcal ?? null,
        activeMinutes: entry.activeMinutes ?? null,
        sleepMinutes: entry.sleepMinutes ?? null,
        sleepDeepMinutes: entry.sleepDeepMinutes ?? null,
        sleepRemMinutes: entry.sleepRemMinutes ?? null,
        sleepLightMinutes: entry.sleepLightMinutes ?? null,
        sleepAwakeMinutes: entry.sleepAwakeMinutes ?? null,
        sleepStartAt: entry.sleepStartAt ?? null,
        sleepEndAt: entry.sleepEndAt ?? null,
        sleepSessions: entry.sleepSessions ?? null,
        restingHrBpm: entry.restingHrBpm ?? null,
        hrvMs: entry.hrvMs ?? null,
        spo2AvgPct: entry.spo2AvgPct ?? null,
        respiratoryRateBrpm: entry.respiratoryRateBrpm ?? null,
        skinTempDeviationC: entry.skinTempDeviationC ?? null,
        source,
        updatedAt: now,
      })
      .run();

    if (!opts.skipNotifyHook && (source === 'webhook' || source === 'manual')) {
      this.emitHealthDataUpdated();
    }

    return this.getLogByDate(dateIso)!;
  }

  ingestWebhookBatch(payload: {
    days?: HealthDayEntryInput[];
    bodyMetrics?: HealthWebhookBodyMetricInput[];
  }): { daysProcessed: number; bodyMetricsProcessed: number } {
    let daysProcessed = 0;
    let bodyMetricsProcessed = 0;

    this.sqlite.transaction(() => {
      for (const day of payload.days ?? []) {
        this.upsertDailyLog(day, 'webhook', { skipNotifyHook: true });
        daysProcessed += 1;
      }
      for (const bm of payload.bodyMetrics ?? []) {
        if (bm.weightKg != null || bm.bodyFatPct != null || bm.muscleMassKg != null) {
          this.fitnessService.upsertBodyMetric({
            dateIso: bm.dateIso,
            source: 'health_connect',
            weightKg: bm.weightKg,
            bodyFatPct: bm.bodyFatPct,
            muscleMassKg: bm.muscleMassKg,
          });
          bodyMetricsProcessed += 1;
        }
      }
    })();

    if (daysProcessed > 0) {
      this.emitHealthDataUpdated();
    }

    return { daysProcessed, bodyMetricsProcessed };
  }

  private getLogByDate(dateIso: string): HealthDailyLogDTO | null {
    const r = this.sqlite
      .prepare(
        `SELECT id, date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
                active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
                sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
                sleep_sessions, resting_hr_bpm, hrv_ms,
                spo2_avg_pct, respiratory_rate_brpm, skin_temp_deviation_c,
                source, updated_at
         FROM health_daily_logs
         WHERE date_iso = ?
         LIMIT 1`
      )
      .get(dateIso) as
      | {
          id: number;
          date_iso: string;
          steps: number | null;
          distance_meters: number | null;
          active_calories_kcal: number | null;
          total_calories_kcal: number | null;
          active_minutes: number | null;
          sleep_minutes: number | null;
          sleep_deep_minutes: number | null;
          sleep_rem_minutes: number | null;
          sleep_light_minutes: number | null;
          sleep_awake_minutes: number | null;
          sleep_start_at: string | null;
          sleep_end_at: string | null;
          sleep_sessions: number | null;
          resting_hr_bpm: number | null;
          hrv_ms: number | null;
          spo2_avg_pct: number | null;
          respiratory_rate_brpm: number | null;
          skin_temp_deviation_c: number | null;
          source: string;
          updated_at: number;
        }
      | undefined;

    return r ? this.rowToDto(r) : null;
  }

  listDailyLogs(limit = 90): HealthDailyLogDTO[] {
    const rows = this.sqlite
      .prepare(
        `SELECT id, date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
                active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
                sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
                sleep_sessions, resting_hr_bpm, hrv_ms,
                spo2_avg_pct, respiratory_rate_brpm, skin_temp_deviation_c,
                source, updated_at
         FROM health_daily_logs
         ORDER BY date_iso DESC
         LIMIT ?`
      )
      .all(Math.min(Math.max(limit, 1), 1000)) as Array<{
      id: number;
      date_iso: string;
      steps: number | null;
      distance_meters: number | null;
      active_calories_kcal: number | null;
      total_calories_kcal: number | null;
      active_minutes: number | null;
      sleep_minutes: number | null;
      sleep_deep_minutes: number | null;
      sleep_rem_minutes: number | null;
      sleep_light_minutes: number | null;
      sleep_awake_minutes: number | null;
      sleep_start_at: string | null;
      sleep_end_at: string | null;
      sleep_sessions: number | null;
      resting_hr_bpm: number | null;
      hrv_ms: number | null;
      spo2_avg_pct: number | null;
      respiratory_rate_brpm: number | null;
      skin_temp_deviation_c: number | null;
      source: string;
      updated_at: number;
    }>;

    return rows.map((r) => this.rowToDto(r));
  }

  listDailyLogsByRange(fromIso: string, toIso: string): HealthDailyLogDTO[] {
    const rows = this.sqlite
      .prepare(
        `SELECT id, date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
                active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
                sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
                sleep_sessions, resting_hr_bpm, hrv_ms,
                spo2_avg_pct, respiratory_rate_brpm, skin_temp_deviation_c,
                source, updated_at
         FROM health_daily_logs
         WHERE date_iso >= ? AND date_iso <= ?
         ORDER BY date_iso DESC`
      )
      .all(fromIso, toIso) as Parameters<GoogleHealthService['rowToDto']>[0][];

    return rows.map((r) => this.rowToDto(r));
  }

  deleteDailyLog(id: number): boolean {
    const res = this.db.delete(healthDailyLogs).where(eq(healthDailyLogs.id, id)).run();
    return res.changes > 0;
  }

  getTodaySummary(todayIso = getTodayIsoMadrid(new Date(), this.timeZone)): HealthTodaySummaryDTO {
    const yesterdayIso = shiftDateIso(todayIso, -1);
    const min3dIso = shiftDateIso(todayIso, -3);
    const min7dIso = shiftDateIso(todayIso, -6);

    const todayRow = this.getLogByDate(todayIso);
    const yesterdayRow = this.getLogByDate(yesterdayIso);

    const sleepSource =
      todayRow?.sleepMinutes != null
        ? { mins: todayRow.sleepMinutes, dateIso: todayIso }
        : yesterdayRow?.sleepMinutes != null
          ? { mins: yesterdayRow.sleepMinutes, dateIso: yesterdayIso }
          : { mins: null, dateIso: null };

    const recentHrRow = this.sqlite
      .prepare(
        `SELECT resting_hr_bpm, hrv_ms
         FROM health_daily_logs
         WHERE date_iso >= ? AND date_iso <= ? AND (resting_hr_bpm IS NOT NULL OR hrv_ms IS NOT NULL)
         ORDER BY date_iso DESC
         LIMIT 1`
      )
      .get(min3dIso, todayIso) as
      | { resting_hr_bpm: number | null; hrv_ms: number | null }
      | undefined;

    const avgRow = this.sqlite
      .prepare(
        `SELECT AVG(CASE WHEN steps IS NOT NULL THEN steps END) AS avg_steps,
                AVG(CASE WHEN sleep_minutes IS NOT NULL THEN sleep_minutes END) AS avg_sleep
         FROM health_daily_logs
         WHERE date_iso >= ? AND date_iso <= ?`
      )
      .get(min7dIso, todayIso) as { avg_steps: number | null; avg_sleep: number | null };

    const internal = this.settings.getInternal();

    return {
      stepsToday: todayRow?.steps ?? null,
      activeMinutesToday: todayRow?.activeMinutes ?? null,
      activeCaloriesToday: todayRow?.activeCaloriesKcal ?? null,
      sleepMinutesLastNight: sleepSource.mins,
      sleepDateIso: sleepSource.dateIso,
      restingHrBpm: todayRow?.restingHrBpm ?? recentHrRow?.resting_hr_bpm ?? null,
      hrvMs: todayRow?.hrvMs ?? recentHrRow?.hrv_ms ?? null,
      avgSteps7d: avgRow.avg_steps != null ? Math.round(avgRow.avg_steps) : null,
      avgSleepMinutes7d: avgRow.avg_sleep != null ? Math.round(avgRow.avg_sleep) : null,
      googleHealthConnected: Boolean(
        internal.googleHealthRefreshToken || internal.googleHealthAccessToken
      ),
    };
  }

  getHealthOverview(year: number | null = null): HealthOverviewDTO {
    const todayIso = getTodayIsoMadrid(new Date(), this.timeZone);
    const today = this.getTodaySummary(todayIso);
    const logs = this.listDailyLogs(90);

    const startIso = year ? `${year}-01-01` : shiftDateIso(todayIso, -364);
    const endIso = year ? `${year}-12-31` : todayIso;

    const rows = this.sqlite
      .prepare(
        `SELECT date_iso, steps, sleep_minutes, active_minutes
         FROM health_daily_logs
         WHERE date_iso >= ? AND date_iso <= ?`
      )
      .all(startIso, endIso) as Array<{
      date_iso: string;
      steps: number | null;
      sleep_minutes: number | null;
      active_minutes: number | null;
    }>;

    const yearRows = this.sqlite
      .prepare(
        `SELECT DISTINCT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr
         FROM health_daily_logs
         ORDER BY yr DESC`
      )
      .all() as Array<{ yr: number }>;
    const currentYear = Number(todayIso.slice(0, 4));
    const availableYears = [...new Set<number>([currentYear, ...yearRows.map((r) => r.yr)])].sort(
      (a, b) => b - a
    );

    const byDate = new Map(rows.map((r) => [r.date_iso, r]));
    const stepsHeatmap365: HealthOverviewDTO['stepsHeatmap365'] = [];

    let cursor = startIso;
    while (cursor <= endIso) {
      const r = byDate.get(cursor);
      const steps = r?.steps ?? 0;
      let level: 0 | 1 | 2 | 3 | 4 = 0;
      if (steps >= 10_000) level = 4;
      else if (steps >= 7_500) level = 3;
      else if (steps >= 4_000) level = 2;
      else if (steps > 0 || r?.sleep_minutes != null || r?.active_minutes != null) level = 1;

      stepsHeatmap365.push({ date: cursor, count: steps, level });
      cursor = shiftDateIso(cursor, 1);
    }

    return { today, logs, availableYears, heatmapYear: year, stepsHeatmap365 };
  }

  private rowToDto(r: {
    id: number;
    date_iso: string;
    steps: number | null;
    distance_meters: number | null;
    active_calories_kcal: number | null;
    total_calories_kcal: number | null;
    active_minutes: number | null;
    sleep_minutes: number | null;
    sleep_deep_minutes: number | null;
    sleep_rem_minutes: number | null;
    sleep_light_minutes: number | null;
    sleep_awake_minutes: number | null;
    sleep_start_at: string | null;
    sleep_end_at: string | null;
    sleep_sessions: number | null;
    resting_hr_bpm: number | null;
    hrv_ms: number | null;
    spo2_avg_pct: number | null;
    respiratory_rate_brpm: number | null;
    skin_temp_deviation_c: number | null;
    source: string;
    updated_at: number;
  }): HealthDailyLogDTO {
    return {
      id: r.id,
      dateIso: r.date_iso,
      steps: r.steps,
      distanceMeters: r.distance_meters != null ? round1(r.distance_meters) : null,
      activeCaloriesKcal: r.active_calories_kcal,
      totalCaloriesKcal: r.total_calories_kcal,
      activeMinutes: r.active_minutes,
      sleepMinutes: r.sleep_minutes,
      sleepDeepMinutes: r.sleep_deep_minutes,
      sleepRemMinutes: r.sleep_rem_minutes,
      sleepLightMinutes: r.sleep_light_minutes,
      sleepAwakeMinutes: r.sleep_awake_minutes,
      sleepStartAt: r.sleep_start_at,
      sleepEndAt: r.sleep_end_at,
      sleepSessions: r.sleep_sessions,
      restingHrBpm: r.resting_hr_bpm,
      hrvMs: r.hrv_ms != null ? round1(r.hrv_ms) : null,
      spo2AvgPct: r.spo2_avg_pct != null ? round1(r.spo2_avg_pct) : null,
      respiratoryRateBrpm: r.respiratory_rate_brpm != null ? round1(r.respiratory_rate_brpm) : null,
      skinTempDeviationC: r.skin_temp_deviation_c != null ? round2(r.skin_temp_deviation_c) : null,
      source: r.source as HealthLogSource,
      updatedAt: r.updated_at,
    };
  }

  // ---------------------------------------------------------------------------
  // Google OAuth 2.0
  // ---------------------------------------------------------------------------

  createAuthorizationUrl(): { url: string; redirectUri: string } {
    return this.apiClient.createAuthorizationUrl();
  }

  async exchangeCodeOrUrl(
    codeOrUrl: string,
    receivedState?: string
  ): Promise<{ grantedScopes: string[] }> {
    return this.apiClient.exchangeCodeOrUrl(codeOrUrl, receivedState);
  }

  async getValidAccessToken(forceRefresh = false): Promise<string> {
    return this.apiClient.getValidAccessToken(forceRefresh);
  }

  // ---------------------------------------------------------------------------
  // Google Health API v4 Synchronization
  // ---------------------------------------------------------------------------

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
      let rollupStartIso = startIso;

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

      const rollupConfigs: Array<{
        dataType: string;
        label: string;
        maxWindowDays: number;
        assign: (acc: DailyAccumulator, val: number) => void;
      }> = [
        {
          dataType: 'steps',
          label: 'pasos',
          maxWindowDays: 90,
          assign: (acc, val) => {
            acc.steps = Math.round(val);
          },
        },
        {
          dataType: 'distance',
          label: 'distancia',
          maxWindowDays: 90,
          assign: (acc, val) => {
            acc.distanceMeters = round1(val);
          },
        },
        {
          dataType: 'active-energy-burned',
          label: 'calorías activas',
          maxWindowDays: 90,
          assign: (acc, val) => {
            acc.activeCaloriesKcal = Math.round(val);
          },
        },
        {
          dataType: 'total-calories',
          label: 'calorías totales',
          maxWindowDays: 14,
          assign: (acc, val) => {
            acc.totalCaloriesKcal = Math.round(val);
          },
        },
        {
          dataType: 'active-zone-minutes',
          label: 'minutos activos',
          maxWindowDays: 90,
          assign: (acc, val) => {
            acc.activeMinutes = Math.round(val);
          },
        },
      ];

      let stepIdx = 0;
      for (const cfg of rollupConfigs) {
        stepIdx += 1;
        if (!this.updateSyncProgress(stepIdx, totalStepsCount, `Sincronizando ${cfg.label}...`)) {
          return {
            daysUpdated: 0,
            weightPoints: 0,
            exercisesSynced: 0,
            warnings: ['Base de datos cerrada'],
          };
        }
        try {
          const typeStartIso = cfg.dataType === 'steps' ? startIso : rollupStartIso;
          let points = await this.apiClient.fetchDailyRollUp(
            accessToken,
            cfg.dataType,
            typeStartIso,
            endExclusiveIso,
            cfg.maxWindowDays
          );
          if (cfg.dataType === 'active-zone-minutes' && points.length === 0) {
            points = await this.apiClient.fetchDailyRollUp(
              accessToken,
              'active-minutes',
              typeStartIso,
              endExclusiveIso,
              14
            );
          }
          for (const pt of points) {
            cfg.assign(ensureDay(pt.dateIso), pt.value);
          }
          if (cfg.dataType === 'steps' && isLongRange && points.length > 0) {
            let earliestStepDateIso: string | null = null;
            for (const pt of points) {
              if (pt.value >= 0 && (!earliestStepDateIso || pt.dateIso < earliestStepDateIso)) {
                earliestStepDateIso = pt.dateIso;
              }
            }
            if (earliestStepDateIso && earliestStepDateIso > startIso) {
              rollupStartIso = earliestStepDateIso;
            }
          }
        } catch (err) {
          if (this.apiClient.isPartialPermissionOrMissingError(err)) {
            warnings.push(`${cfg.label}: ${(err as Error).message}`);
          } else {
            throw err;
          }
        }
      }

      // 6. Daily Resting Heart Rate (:reconcile)
      stepIdx += 1;
      if (
        !this.updateSyncProgress(
          stepIdx,
          totalStepsCount,
          'Sincronizando frecuencia cardíaca en reposo...'
        )
      ) {
        return {
          daysUpdated: 0,
          weightPoints: 0,
          exercisesSynced: 0,
          warnings: ['Base de datos cerrada'],
        };
      }
      try {
        const rhrPoints = await this.apiClient.fetchReconciledPoints(
          accessToken,
          'daily-resting-heart-rate',
          `daily_resting_heart_rate.date >= "${startIso}"`
        );
        for (const rawPt of rhrPoints) {
          const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
          const rhr = (dp.dailyRestingHeartRate ?? dp) as Record<string, unknown>;
          const dateIso =
            extractDateIsoFromCivil(rhr.date) ??
            extractDateIsoFromCivil((dp.interval as Record<string, unknown> | undefined)?.civilStartTime);
          if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;
          const bpm =
            rhr.beatsPerMinute !== undefined
              ? Number(rhr.beatsPerMinute)
              : extractNumericValue(rhr);
          if (bpm !== null && Number.isFinite(bpm) && bpm > 0) {
            ensureDay(dateIso).restingHrBpm = Math.round(bpm);
          }
        }
      } catch (err) {
        if (this.apiClient.isPartialPermissionOrMissingError(err)) {
          warnings.push(`frecuencia cardíaca en reposo: ${(err as Error).message}`);
        } else {
          throw err;
        }
      }

      // 7. Sleep (:reconcile, max pageSize=25)
      stepIdx += 1;
      if (!this.updateSyncProgress(stepIdx, totalStepsCount, 'Sincronizando sueño...')) {
        return {
          daysUpdated: 0,
          weightPoints: 0,
          exercisesSynced: 0,
          warnings: ['Base de datos cerrada'],
        };
      }
      try {
        const sleepSessions = await this.apiClient.fetchReconciledPoints(
          accessToken,
          'sleep',
          `sleep.interval.civil_end_time >= "${startIso}"`,
          25
        );
        const mainSleepDurationByDate = new Map<string, number>();
        const sleepSessionsByDate = new Map<
          string,
          Array<{
            startIsoLocal: string | null;
            endIsoLocal: string;
            startUnix: number | null;
            endUnix: number | null;
            asleep: number;
            durationMs: number;
          }>
        >();
        for (const rawPt of sleepSessions) {
          const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
          const sleepObj = (dp.sleep ?? dp) as Record<string, unknown>;
          const interval = (sleepObj.interval ?? dp.interval ?? {}) as Record<string, unknown>;
          const endParsed = parseTimestampIso(interval.endTime, this.timeZone);
          const startParsed = parseTimestampIso(interval.startTime, this.timeZone);
          const dateIso =
            extractDateIsoFromCivil(interval.civilEndTime) ??
            endParsed?.dateIso ??
            startParsed?.dateIso;
          if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;

          let deep = 0;
          let rem = 0;
          let light = 0;
          let awake = 0;
          let asleep = 0;

          const summary = sleepObj.summary as Record<string, unknown> | undefined;
          const stagesSummary = Array.isArray(summary?.stagesSummary)
            ? (summary!.stagesSummary as Array<Record<string, unknown>>)
            : [];
          const stages = Array.isArray(sleepObj.stages)
            ? (sleepObj.stages as Array<Record<string, unknown>>)
            : [];

          if (stagesSummary.length > 0) {
            for (const ss of stagesSummary) {
              const mins = Number(ss.minutes ?? 0);
              if (!Number.isFinite(mins) || mins <= 0) continue;
              const kind = String(ss.type ?? ss.stage ?? '').toUpperCase();
              if (kind.includes('DEEP')) {
                deep += mins;
                asleep += mins;
              } else if (kind.includes('REM')) {
                rem += mins;
                asleep += mins;
              } else if (kind.includes('AWAKE') || kind.includes('WAKE')) {
                awake += mins;
              } else if (kind.includes('LIGHT') || kind.includes('SLEEPING') || kind.includes('ASLEEP')) {
                light += mins;
                asleep += mins;
              } else {
                // OUT_OF_BED, RESTLESS, UNKNOWN, UNSPECIFIED no suman sueño efectivo
              }
            }
            const summaryAsleep = Number(summary?.minutesAsleep ?? 0);
            if (Number.isFinite(summaryAsleep) && summaryAsleep > 0) {
              asleep = summaryAsleep;
            }
            const summaryAwake = Number(summary?.minutesAwake ?? 0);
            if (Number.isFinite(summaryAwake) && summaryAwake > 0 && awake === 0) {
              awake = summaryAwake;
            }
          } else if (summary && Number(summary.minutesAsleep ?? 0) > 0) {
            asleep = Number(summary.minutesAsleep);
            const summaryAwake = Number(summary.minutesAwake ?? 0);
            if (Number.isFinite(summaryAwake) && summaryAwake > 0) awake = summaryAwake;
          } else if (stages.length > 0) {
            for (const st of stages) {
              const sStart = parseTimestampIso(st.startTime, this.timeZone);
              const sEnd = parseTimestampIso(st.endTime, this.timeZone);
              if (!sStart || !sEnd || sEnd.ms <= sStart.ms) continue;
              const mins = (sEnd.ms - sStart.ms) / 60_000;
              const kind = String(st.type ?? st.stage ?? '').toUpperCase();
              if (kind.includes('DEEP')) {
                deep += mins;
                asleep += mins;
              } else if (kind.includes('REM')) {
                rem += mins;
                asleep += mins;
              } else if (kind.includes('AWAKE') || kind.includes('WAKE')) {
                awake += mins;
              } else if (kind.includes('LIGHT') || kind.includes('SLEEPING') || kind.includes('ASLEEP')) {
                light += mins;
                asleep += mins;
              } else {
                // OUT_OF_BED, RESTLESS, UNKNOWN, UNSPECIFIED no suman sueño efectivo
              }
            }
          } else if (startParsed && endParsed && endParsed.ms > startParsed.ms) {
            asleep = (endParsed.ms - startParsed.ms) / 60_000;
          }

          if (asleep > 0 || awake > 0) {
            const acc = ensureDay(dateIso);
            acc.sleepMinutes = (acc.sleepMinutes ?? 0) + Math.round(asleep);
            if (deep > 0) acc.sleepDeepMinutes = (acc.sleepDeepMinutes ?? 0) + Math.round(deep);
            if (rem > 0) acc.sleepRemMinutes = (acc.sleepRemMinutes ?? 0) + Math.round(rem);
            if (light > 0) acc.sleepLightMinutes = (acc.sleepLightMinutes ?? 0) + Math.round(light);
            if (awake > 0) acc.sleepAwakeMinutes = (acc.sleepAwakeMinutes ?? 0) + Math.round(awake);
            acc.sleepSessions = (acc.sleepSessions ?? 0) + 1;

            const sessionDurationMs =
              startParsed && endParsed && endParsed.ms > startParsed.ms
                ? endParsed.ms - startParsed.ms
                : (asleep + awake) * 60_000;
            const startIsoLocal = extractLocalDateTimeIso(
              startParsed,
              interval.civilStartTime,
              this.timeZone
            );
            const endIsoLocal = extractLocalDateTimeIso(
              endParsed,
              interval.civilEndTime,
              this.timeZone
            );
            if (
              startIsoLocal &&
              endIsoLocal &&
              sessionDurationMs > (mainSleepDurationByDate.get(dateIso) ?? -1)
            ) {
              mainSleepDurationByDate.set(dateIso, sessionDurationMs);
              acc.sleepStartAt = startIsoLocal;
              acc.sleepEndAt = endIsoLocal;
            }
            if (endIsoLocal) {
              const list = sleepSessionsByDate.get(dateIso) ?? [];
              list.push({
                startIsoLocal,
                endIsoLocal,
                startUnix: startIsoLocal
                  ? parseLocalDateTimeIsoToUnixInTz(startIsoLocal, this.timeZone)
                  : null,
                endUnix: parseLocalDateTimeIsoToUnixInTz(endIsoLocal, this.timeZone),
                asleep,
                durationMs: sessionDurationMs,
              });
              sleepSessionsByDate.set(dateIso, list);
            }
          }
        }
        for (const [dateIso, sessions] of sleepSessionsByDate) {
          const acc = ensureDay(dateIso);
          if (!acc.sleepEndAt) continue;
          let currentEndIso = acc.sleepEndAt;
          let currentEndUnix = parseLocalDateTimeIsoToUnixInTz(currentEndIso, this.timeZone);
          if (currentEndUnix == null) continue;

          // Solo ampliar `sleepEndAt` con sesiones matinales (04:00..14:00) que continúen
          // la noche principal (inicio <= 3h tras el fin previo), ignorando siestas independientes.
          const sorted = sessions
            .filter((s) => {
              if (s.asleep < 15) return false;
              const endHhmm = s.endIsoLocal.match(/T(\d{2}:\d{2})/)?.[1];
              return Boolean(endHhmm && endHhmm >= '04:00' && endHhmm <= '14:00');
            })
            .sort((a, b) => a.endIsoLocal.localeCompare(b.endIsoLocal));

          for (const s of sorted) {
            if (s.endIsoLocal <= currentEndIso) continue;
            if (s.startUnix != null && s.startUnix - currentEndUnix <= 3 * 3600) {
              currentEndIso = s.endIsoLocal;
              if (s.endUnix != null && s.endUnix > currentEndUnix) {
                currentEndUnix = s.endUnix;
              }
            }
          }
          acc.sleepEndAt = currentEndIso;
        }
      } catch (err) {
        if (this.apiClient.isPartialPermissionOrMissingError(err)) {
          warnings.push(`sueño: ${(err as Error).message}`);
        } else {
          throw err;
        }
      }

      // 8. HRV (:reconcile, optional)
      stepIdx += 1;
      if (
        !this.updateSyncProgress(stepIdx, totalStepsCount, 'Sincronizando variabilidad (VFC)...')
      ) {
        return {
          daysUpdated: 0,
          weightPoints: 0,
          exercisesSynced: 0,
          warnings: ['Base de datos cerrada'],
        };
      }
      try {
        const hrvPoints = await this.apiClient.fetchReconciledPoints(
          accessToken,
          'daily-heart-rate-variability',
          `daily_heart_rate_variability.date >= "${startIso}"`
        );
        for (const rawPt of hrvPoints) {
          const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
          const hrv = (dp.dailyHeartRateVariability ?? dp) as Record<string, unknown>;
          const interval = (dp.interval ?? {}) as Record<string, unknown>;
          const dateIso =
            extractDateIsoFromCivil(hrv.date) ??
            extractDateIsoFromCivil(interval.civilStartTime) ??
            parseTimestampIso(interval.startTime, this.timeZone)?.dateIso;
          if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;
          const val =
            hrv.averageHeartRateVariabilityMilliseconds !== undefined
              ? Number(hrv.averageHeartRateVariabilityMilliseconds)
              : hrv.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds !== undefined
                ? Number(hrv.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds)
                : extractNumericValue(dp.value ?? hrv);
          if (val !== null && Number.isFinite(val) && val > 0) {
            ensureDay(dateIso).hrvMs = round1(val);
          }
        }
      } catch (err) {
        if (this.apiClient.isPartialPermissionOrMissingError(err)) {
          warnings.push(`VFC: ${(err as Error).message}`);
        } else {
          throw err;
        }
      }

      // 8b-8d. Métricas extra nocturnas (:reconcile, opcionales)
      const extraDailyMetrics: Array<{
        progressLabel: string;
        warningLabel: string;
        dataType: string;
        filterField: string;
        payloadKey: string;
        parseValue: (obj: Record<string, unknown>, dp: Record<string, unknown>) => number | null;
        assign: (acc: DailyAccumulator, val: number) => void;
      }> = [
        {
          progressLabel: 'Sincronizando SpO₂...',
          warningLabel: 'SpO₂',
          dataType: 'daily-oxygen-saturation',
          filterField: 'daily_oxygen_saturation.date',
          payloadKey: 'dailyOxygenSaturation',
          parseValue: (obj, dp) => {
            const val =
              obj.averagePercentage !== undefined
                ? Number(obj.averagePercentage)
                : extractNumericValue(dp.value ?? obj);
            return val !== null && Number.isFinite(val) && val >= 70 && val <= 100
              ? round1(val)
              : null;
          },
          assign: (acc, val) => {
            acc.spo2AvgPct = val;
          },
        },
        {
          progressLabel: 'Sincronizando frecuencia respiratoria...',
          warningLabel: 'frecuencia respiratoria',
          dataType: 'daily-respiratory-rate',
          filterField: 'daily_respiratory_rate.date',
          payloadKey: 'dailyRespiratoryRate',
          parseValue: (obj, dp) => {
            const val =
              obj.breathsPerMinute !== undefined
                ? Number(obj.breathsPerMinute)
                : extractNumericValue(dp.value ?? obj);
            return val !== null && Number.isFinite(val) && val >= 4 && val <= 40
              ? round1(val)
              : null;
          },
          assign: (acc, val) => {
            acc.respiratoryRateBrpm = val;
          },
        },
        {
          progressLabel: 'Sincronizando temperatura cutánea...',
          warningLabel: 'temperatura cutánea',
          dataType: 'daily-sleep-temperature-derivations',
          filterField: 'daily_sleep_temperature_derivations.date',
          payloadKey: 'dailySleepTemperatureDerivations',
          parseValue: (obj) => extractSkinTempDeviationC(obj),
          assign: (acc, val) => {
            acc.skinTempDeviationC = val;
          },
        },
      ];

      for (const metric of extraDailyMetrics) {
        stepIdx += 1;
        if (!this.updateSyncProgress(stepIdx, totalStepsCount, metric.progressLabel)) {
          return {
            daysUpdated: 0,
            weightPoints: 0,
            exercisesSynced: 0,
            warnings: ['Base de datos cerrada'],
          };
        }
        try {
          const points = await this.apiClient.fetchReconciledPoints(
            accessToken,
            metric.dataType,
            `${metric.filterField} >= "${startIso}"`
          );
          for (const rawPt of points) {
            const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
            const obj = (dp[metric.payloadKey] ?? dp) as Record<string, unknown>;
            const interval = (dp.interval ?? {}) as Record<string, unknown>;
            const dateIso =
              extractDateIsoFromCivil(obj.date) ??
              extractDateIsoFromCivil(interval.civilStartTime) ??
              parseTimestampIso(interval.startTime, this.timeZone)?.dateIso;
            if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;
            const val = metric.parseValue(obj, dp);
            if (val !== null) {
              metric.assign(ensureDay(dateIso), val);
            }
          }
        } catch (err) {
          if (this.apiClient.isPartialPermissionOrMissingError(err)) {
            warnings.push(`${metric.warningLabel}: ${(err as Error).message}`);
          } else {
            throw err;
          }
        }
      }

      // 9. Weight (:reconcile)
      stepIdx += 1;
      if (!this.updateSyncProgress(stepIdx, totalStepsCount, 'Sincronizando peso corporal...')) {
        return {
          daysUpdated: 0,
          weightPoints: 0,
          exercisesSynced: 0,
          warnings: ['Base de datos cerrada'],
        };
      }
      const weightsToUpsert: Array<{ dateIso: string; weightKg: number; measuredAtMs: number }> = [];
      try {
        const weightPoints = await this.apiClient.fetchReconciledPoints(
          accessToken,
          'weight',
          `weight.sample_time.civil_time >= "${startIso}"`
        );
        for (const rawPt of weightPoints) {
          const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
          const weightObj = (dp.weight ?? dp) as Record<string, unknown>;
          const sampleTime = (weightObj.sampleTime ?? dp.sampleTime ?? dp.interval ?? {}) as Record<
            string,
            unknown
          >;
          const tsParsed =
            parseTimestampIso(sampleTime.physicalTime ?? sampleTime.startTime, this.timeZone) ??
            parseTimestampIso(dp.sampleTime, this.timeZone);
          const dateIso =
            extractDateIsoFromCivil(sampleTime.civilTime ?? dp.civilTime) ?? tsParsed?.dateIso;
          if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;

          let kg: number | null = null;
          if (weightObj.weightGrams !== undefined) {
            const grams = Number(weightObj.weightGrams);
            if (Number.isFinite(grams) && grams > 0) kg = grams / 1000;
          } else {
            kg = extractNumericValue(weightObj.kilograms ?? dp.value ?? weightObj);
          }
          if (kg !== null && Number.isFinite(kg) && kg >= 20 && kg <= 400) {
            weightsToUpsert.push({
              dateIso,
              weightKg: round1(kg),
              measuredAtMs: tsParsed?.ms ?? 0,
            });
          }
        }
        weightsToUpsert.sort(
          (a, b) => a.dateIso.localeCompare(b.dateIso) || a.measuredAtMs - b.measuredAtMs
        );
      } catch (err) {
        if (this.apiClient.isPartialPermissionOrMissingError(err)) {
          warnings.push(`peso: ${(err as Error).message}`);
        } else {
          throw err;
        }
      }

      // 10. Exercise sessions (:reconcile, max pageSize=25)
      stepIdx += 1;
      if (
        !this.updateSyncProgress(
          stepIdx,
          totalStepsCount,
          'Sincronizando sesiones de ejercicio...'
        )
      ) {
        return {
          daysUpdated: 0,
          weightPoints: 0,
          exercisesSynced: 0,
          warnings: ['Base de datos cerrada'],
        };
      }
      const exercisesToUpsert: UpsertExternalWorkoutInput[] = [];
      const filteredExternalIds: string[] = [];
      try {
        const exercisePoints = await this.apiClient.fetchReconciledPoints(
          accessToken,
          'exercise',
          `exercise.interval.civil_start_time >= "${startIso}"`,
          25
        );
        for (const rawPt of exercisePoints) {
          const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
          const ex = (dp.exercise ?? dp) as Record<string, unknown>;
          const interval = (ex.interval ?? dp.interval ?? {}) as Record<string, unknown>;
          const startParsed = parseTimestampIso(interval.startTime, this.timeZone);
          const endParsed = parseTimestampIso(interval.endTime, this.timeZone);
          const dateIso =
            extractDateIsoFromCivil(interval.civilStartTime) ?? startParsed?.dateIso;
          if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;

          const startedAt = startParsed
            ? Math.floor(startParsed.ms / 1000)
            : Math.floor(Date.parse(`${dateIso}T12:00:00Z`) / 1000);
          const finishedAt = endParsed ? Math.floor(endParsed.ms / 1000) : null;

          const activeSec = parseProtobufDurationSeconds(ex.activeDuration);
          const intervalSec =
            startParsed && endParsed && endParsed.ms > startParsed.ms
              ? (endParsed.ms - startParsed.ms) / 1000
              : null;
          const effectiveSec = activeSec != null && activeSec > 0 ? activeSec : (intervalSec ?? 0);
          const durationMinutes = effectiveSec > 0 ? Math.max(1, Math.round(effectiveSec / 60)) : 0;

          const exerciseType =
            typeof ex.exerciseType === 'string' && ex.exerciseType.trim()
              ? ex.exerciseType.trim()
              : null;
          const displayName =
            typeof ex.displayName === 'string' && ex.displayName.trim()
              ? ex.displayName.trim().slice(0, 140)
              : null;
          const name = resolveExerciseName(exerciseType, displayName).slice(0, 140);

          const rawExternalId =
            (typeof rawPt.dataPointName === 'string' && rawPt.dataPointName.trim()) ||
            (typeof dp.name === 'string' && dp.name.trim()) ||
            `${interval.startTime ?? dateIso}_${exerciseType ?? 'EXERCISE'}`;

          const metrics = (ex.metricsSummary ?? {}) as Record<string, unknown>;
          const caloriesKcal =
            metrics.caloriesKcal !== undefined && metrics.caloriesKcal !== null
              ? Math.round(Number(metrics.caloriesKcal))
              : null;
          const avgHrBpm =
            metrics.averageHeartRateBeatsPerMinute !== undefined &&
            metrics.averageHeartRateBeatsPerMinute !== null
              ? Math.round(Number(metrics.averageHeartRateBeatsPerMinute))
              : null;
          const distanceMeters =
            metrics.distanceMillimeters !== undefined && metrics.distanceMillimeters !== null
              ? round1(Number(metrics.distanceMillimeters) / 1000)
              : null;
          const paceFromApi =
            metrics.averagePaceSecondsPerMeter !== undefined &&
            metrics.averagePaceSecondsPerMeter !== null &&
            Number(metrics.averagePaceSecondsPerMeter) > 0
              ? Math.round(Number(metrics.averagePaceSecondsPerMeter) * 1000)
              : null;
          const paceSecPerKm =
            paceFromApi ??
            (distanceMeters != null && distanceMeters >= 100 && effectiveSec > 0
              ? Math.round(effectiveSec / (distanceMeters / 1000))
              : null);
          const elevationGainMeters =
            metrics.elevationGainMillimeters !== undefined &&
            metrics.elevationGainMillimeters !== null
              ? round1(Number(metrics.elevationGainMillimeters) / 1000)
              : null;
          const steps =
            metrics.steps !== undefined && metrics.steps !== null
              ? Math.round(Number(metrics.steps))
              : null;
          const activeZoneMinutes =
            metrics.activeZoneMinutes !== undefined && metrics.activeZoneMinutes !== null
              ? Math.round(Number(metrics.activeZoneMinutes))
              : null;
          const notes =
            typeof ex.notes === 'string' && ex.notes.trim() ? ex.notes.trim().slice(0, 2000) : null;
          const extended = extractExerciseExtendedFields(dp, ex);

          const exInput: UpsertExternalWorkoutInput = {
            source: 'google_health',
            externalId: rawExternalId,
            name,
            exerciseType,
            dateIso,
            startedAt,
            finishedAt,
            durationMinutes,
            notes,
            caloriesKcal: caloriesKcal != null && Number.isFinite(caloriesKcal) ? caloriesKcal : null,
            avgHrBpm: avgHrBpm != null && Number.isFinite(avgHrBpm) ? avgHrBpm : null,
            distanceMeters:
              distanceMeters != null && Number.isFinite(distanceMeters) ? distanceMeters : null,
            paceSecPerKm: paceSecPerKm != null && Number.isFinite(paceSecPerKm) ? paceSecPerKm : null,
            elevationGainMeters:
              elevationGainMeters != null && Number.isFinite(elevationGainMeters)
                ? elevationGainMeters
                : null,
            steps: steps != null && Number.isFinite(steps) ? steps : null,
            activeZoneMinutes:
              activeZoneMinutes != null && Number.isFinite(activeZoneMinutes)
                ? activeZoneMinutes
                : null,
            hasGps: extended.hasGps,
            deviceName: extended.deviceName,
            hrZoneLightSec: extended.hrZoneLightSec,
            hrZoneModerateSec: extended.hrZoneModerateSec,
            hrZoneVigorousSec: extended.hrZoneVigorousSec,
            hrZonePeakSec: extended.hrZonePeakSec,
          };

          if (!shouldStoreExternalWorkout(exInput)) {
            filteredExternalIds.push(rawExternalId);
            continue;
          }

          exercisesToUpsert.push(exInput);
        }
      } catch (err) {
        if (this.apiClient.isPartialPermissionOrMissingError(err)) {
          warnings.push(`sesiones de ejercicio: ${(err as Error).message}`);
        } else {
          throw err;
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
          void this.ntfy
            ?.notifyOperationalAlert({
              key: 'google_health_oauth',
              title: '⚠️ Google Health desconectado',
              message: `Fallo de autenticación al sincronizar: ${msg.slice(0, 180)}`,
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
