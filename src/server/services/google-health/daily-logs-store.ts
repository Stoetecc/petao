import type Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { round1, round2 } from '../../../shared/math.js';
import type { DrizzleDb } from '../../db/index.js';
import { healthDailyLogs } from '../../db/schema.js';
import type {
  HealthDailyLogDTO,
  HealthLogSource,
  HealthOverviewDTO,
  HealthTodaySummaryDTO,
} from '../../../shared/types.js';
import {
  getTodayIsoMadrid,
  nowUnix,
  shiftDateIso,
} from '../../utils/time.js';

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

export type DailyAccumulator = {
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


import type { FitnessService } from '../fitness.js';
import type { SettingsService } from '../settings.js';

export interface DailyLogsStoreDeps {
  db: DrizzleDb;
  sqlite: Database.Database;
  settings: SettingsService;
  fitnessService: FitnessService;
  timeZone: string;
  onDataUpdated: () => void;
}

export function hasWakeupSleepForDate(deps: DailyLogsStoreDeps, dateIso = getTodayIsoMadrid(new Date(), deps.timeZone)): boolean {
    const row = deps.sqlite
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

export function upsertDailyLog(deps: DailyLogsStoreDeps, entry: HealthDayEntryInput,
    source: HealthLogSource,
    opts: { skipNotifyHook?: boolean } = {}
  ): HealthDailyLogDTO {
    const now = nowUnix();
    const dateIso = entry.dateIso ?? getTodayIsoMadrid(new Date(), deps.timeZone);

    if (entry.weightKg != null || entry.bodyFatPct != null) {
      const metricSource =
        source === 'google_health'
          ? 'google_health'
          : source === 'webhook'
            ? 'health_connect'
            : 'manual';
      deps.fitnessService.upsertBodyMetric({
        dateIso,
        source: metricSource,
        weightKg: entry.weightKg,
        bodyFatPct: entry.bodyFatPct,
      });
    }

    const existing = deps.sqlite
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
      deps.db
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
        deps.onDataUpdated();
      }

      return getLogByDate(deps, dateIso)!;
    }

    deps.db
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
      deps.onDataUpdated();
    }

    return getLogByDate(deps, dateIso)!;
  }

export function ingestWebhookBatch(deps: DailyLogsStoreDeps, payload: {
    days?: HealthDayEntryInput[];
    bodyMetrics?: HealthWebhookBodyMetricInput[];
  }): { daysProcessed: number; bodyMetricsProcessed: number } {
    let daysProcessed = 0;
    let bodyMetricsProcessed = 0;

    deps.sqlite.transaction(() => {
      for (const day of payload.days ?? []) {
        upsertDailyLog(deps, day, 'webhook', { skipNotifyHook: true });
        daysProcessed += 1;
      }
      for (const bm of payload.bodyMetrics ?? []) {
        if (bm.weightKg != null || bm.bodyFatPct != null || bm.muscleMassKg != null) {
          deps.fitnessService.upsertBodyMetric({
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
      deps.onDataUpdated();
    }

    return { daysProcessed, bodyMetricsProcessed };
  }

export function getLogByDate(deps: DailyLogsStoreDeps, dateIso: string): HealthDailyLogDTO | null {
    const r = deps.sqlite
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

    return r ? rowToDto(r) : null;
  }

export function listDailyLogs(deps: DailyLogsStoreDeps, limit = 90): HealthDailyLogDTO[] {
    const rows = deps.sqlite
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

    return rows.map((r) => rowToDto(r));
  }

export function listDailyLogsByRange(deps: DailyLogsStoreDeps, fromIso: string, toIso: string): HealthDailyLogDTO[] {
    const rows = deps.sqlite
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
      .all(fromIso, toIso) as Parameters<typeof rowToDto>[0][];

    return rows.map((r) => rowToDto(r));
  }

export function deleteDailyLog(deps: DailyLogsStoreDeps, id: number): boolean {
    const res = deps.db.delete(healthDailyLogs).where(eq(healthDailyLogs.id, id)).run();
    return res.changes > 0;
  }

export function getTodaySummary(deps: DailyLogsStoreDeps, todayIso = getTodayIsoMadrid(new Date(), deps.timeZone)): HealthTodaySummaryDTO {
    const yesterdayIso = shiftDateIso(todayIso, -1);
    const min3dIso = shiftDateIso(todayIso, -3);
    const min7dIso = shiftDateIso(todayIso, -6);

    const todayRow = getLogByDate(deps, todayIso);
    const yesterdayRow = getLogByDate(deps, yesterdayIso);

    const sleepSource =
      todayRow?.sleepMinutes != null
        ? { mins: todayRow.sleepMinutes, dateIso: todayIso }
        : yesterdayRow?.sleepMinutes != null
          ? { mins: yesterdayRow.sleepMinutes, dateIso: yesterdayIso }
          : { mins: null, dateIso: null };

    const recentHrRow = deps.sqlite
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

    const avgRow = deps.sqlite
      .prepare(
        `SELECT AVG(CASE WHEN steps IS NOT NULL THEN steps END) AS avg_steps,
                AVG(CASE WHEN sleep_minutes IS NOT NULL THEN sleep_minutes END) AS avg_sleep
         FROM health_daily_logs
         WHERE date_iso >= ? AND date_iso <= ?`
      )
      .get(min7dIso, todayIso) as { avg_steps: number | null; avg_sleep: number | null };

    const internal = deps.settings.getInternal();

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

export function getHealthOverview(deps: DailyLogsStoreDeps, year: number | null = null): HealthOverviewDTO {
    const todayIso = getTodayIsoMadrid(new Date(), deps.timeZone);
    const today = getTodaySummary(deps, todayIso);
    const logs = listDailyLogs(deps, 90);

    const startIso = year ? `${year}-01-01` : shiftDateIso(todayIso, -364);
    const endIso = year ? `${year}-12-31` : todayIso;

    const rows = deps.sqlite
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

    const yearRows = deps.sqlite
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

export function rowToDto(r: {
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

