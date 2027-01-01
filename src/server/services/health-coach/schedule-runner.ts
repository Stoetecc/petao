import type Database from 'better-sqlite3';
import { safeJsonParse } from '../../../shared/math.js';
import type {
  CoachPeriod,
  CoachRunDetailDTO,
  CoachRunEdition,
} from '../../../shared/types.js';
import {
  getHourInTz,
  getLocalHourMinuteInTz,
  getTodayIsoMadrid,
  getWeekdayMondayFirstInTz,
  nowUnix,
  parseLocalDateTimeIsoToUnixInTz,
  shiftDateIso,
} from '../../utils/time.js';
import { getPeriodRange } from '../analytics/index.js';
import type { NtfyService } from '../ntfy.js';
import { DEFAULT_COACH_EVENING_TIME, type SettingsService } from '../settings.js';
import { getDefaultCoachRangeStart } from './dataset-loader.js';
import { normalizeCoachEdition } from './runs-repository.js';

export const MAX_PENDING_ATTEMPTS = 6;
const SECOND_WAKEUP_WINDOW_END_HHMM = '14:15';
const SECOND_WAKEUP_MIN_SLEEP_DELTA_MIN = 30;

export interface CoachScheduleDeps {
  sqlite: Database.Database;
  settings: SettingsService;
  timeZone: string;
  ntfy?: NtfyService;
  isBusy: () => boolean;
  withRunningDueLock: <T>(fn: () => Promise<T>) => Promise<T>;
  generate: (
    period: CoachPeriod,
    rawRangeStart?: string,
    opts?: {
      edition?: CoachRunEdition;
      force?: boolean;
    }
  ) => Promise<CoachRunDetailDTO>;
}

export function getWakeupSleepSnapshot(
  deps: CoachScheduleDeps,
    dateIso = getTodayIsoMadrid(new Date(), deps.timeZone)
  ): { sleepMinutes: number; sleepEndAt: string | null } | null {
    const row = deps.sqlite
      .prepare('SELECT sleep_minutes, sleep_end_at FROM health_daily_logs WHERE date_iso = ? LIMIT 1')
      .get(dateIso) as { sleep_minutes: number | null; sleep_end_at: string | null } | undefined;
    if (!row || row.sleep_minutes == null || row.sleep_minutes < 90) {
      return null;
    }
    if (row.sleep_end_at) {
      const endUnix = parseLocalDateTimeIsoToUnixInTz(row.sleep_end_at, deps.timeZone);
      if (endUnix !== null) {
        const endHour = getHourInTz(endUnix, deps.timeZone);
        if (endHour < 4) return null;
      } else {
        const m = row.sleep_end_at.match(/T(\d{2}):(\d{2})/);
        if (m) {
          const endHour = Number(m[1]);
          if (Number.isInteger(endHour) && endHour < 4) return null;
        }
      }
    }
    return { sleepMinutes: row.sleep_minutes, sleepEndAt: row.sleep_end_at };
  }

export function hasWakeupSleepForDate(
  deps: CoachScheduleDeps,dateIso = getTodayIsoMadrid(new Date(), deps.timeZone)): boolean {
    return getWakeupSleepSnapshot(deps, dateIso) !== null;
  }

export function hasDataForTarget(
  deps: CoachScheduleDeps,
    target: { period: CoachPeriod; rangeStart: string; edition?: CoachRunEdition },
    todayIso: string
  ): boolean {
    if (target.period === 'day' && hasWakeupSleepForDate(deps, todayIso)) {
      return true;
    }
    const range = getPeriodRange(target.period, target.rangeStart);
    const hasDataInRange = (startIso: string, endIso: string): boolean => {
      const hasHealth = Boolean(
        deps.sqlite
          .prepare('SELECT 1 FROM health_daily_logs WHERE date_iso BETWEEN ? AND ? LIMIT 1')
          .get(startIso, endIso)
      );
      if (hasHealth) return true;
      const hasWorkouts = Boolean(
        deps.sqlite
          .prepare('SELECT 1 FROM fitness_workouts WHERE date_iso BETWEEN ? AND ? LIMIT 1')
          .get(startIso, endIso)
      );
      if (hasWorkouts) return true;
      const hasBody = Boolean(
        deps.sqlite
          .prepare('SELECT 1 FROM body_metrics WHERE date_iso BETWEEN ? AND ? LIMIT 1')
          .get(startIso, endIso)
      );
      if (hasBody) return true;
      return Boolean(
        deps.sqlite
          .prepare('SELECT 1 FROM daily_checkins WHERE date_iso BETWEEN ? AND ? LIMIT 1')
          .get(startIso, endIso)
      );
    };

    if (hasDataInRange(range.rangeStart, range.rangeEnd)) {
      return true;
    }
    if (
      target.period === 'day' &&
      target.rangeStart === todayIso &&
      target.edition === 'morning'
    ) {
      const yesterdayIso = shiftDateIso(todayIso, -1);
      return hasDataInRange(yesterdayIso, yesterdayIso);
    }
    return false;
  }

export function isWakeupUpdateEligibleTarget(
  deps: CoachScheduleDeps,
    target: { period: CoachPeriod; rangeStart: string; edition: CoachRunEdition },
    now: Date
  ): boolean {
    const todayIso = getTodayIsoMadrid(now, deps.timeZone);
    if (target.period === 'day') {
      return target.rangeStart === todayIso && target.edition === 'morning';
    }
    if (target.period === 'week') {
      const weekday = getWeekdayMondayFirstInTz(Math.floor(now.getTime() / 1000), deps.timeZone);
      return weekday === 0 && target.rangeStart === shiftDateIso(todayIso, -7);
    }
    if (target.period === 'month') {
      const dayOfMonth = Number(todayIso.slice(8, 10));
      return dayOfMonth === 1 && target.rangeStart === getDefaultCoachRangeStart('month', deps.timeZone, now);
    }
    return false;
  }

export function getDueTargets(
  deps: CoachScheduleDeps,
    now: Date
  ): Array<{ period: CoachPeriod; rangeStart: string; edition: CoachRunEdition }> {
    const todayIso = getTodayIsoMadrid(now, deps.timeZone);
    const weekday = getWeekdayMondayFirstInTz(Math.floor(now.getTime() / 1000), deps.timeZone);
    const dayOfMonth = Number(todayIso.slice(8, 10));

    const targets: Array<{ period: CoachPeriod; rangeStart: string; edition: CoachRunEdition }> = [
      { period: 'day', rangeStart: todayIso, edition: 'morning' },
    ];

    if (weekday === 0) {
      targets.push({ period: 'week', rangeStart: shiftDateIso(todayIso, -7), edition: 'final' });
    }
    if (dayOfMonth === 1) {
      targets.push({
        period: 'month',
        rangeStart: getDefaultCoachRangeStart('month', deps.timeZone, now),
        edition: 'final',
      });
    }

    // Also retry any pending primary runs from last 3 days (excluding today's evening close,
    // which is retried by checkEveningAndRun, and expired morning/evening provisional drafts from past days)
    const minRetryCreatedAt = nowUnix() - 3 * 86_400;
    const pendingRows = deps.sqlite
      .prepare(
        `SELECT period, range_start, edition
         FROM coach_runs
         WHERE is_primary = 1 AND scope = 'overview' AND status = 'pending'
           AND attempts < ? AND created_at >= ?
         ORDER BY range_start ASC`
      )
      .all(MAX_PENDING_ATTEMPTS, minRetryCreatedAt) as Array<{
      period: string;
      range_start: string;
      edition: string;
    }>;

    for (const p of pendingRows) {
      const period = p.period as CoachPeriod;
      const edition = normalizeCoachEdition(p.edition);
      if (period === 'day' && p.range_start === todayIso && edition === 'final') {
        continue;
      }
      if (
        period === 'day' &&
        p.range_start < todayIso &&
        (edition === 'morning' || edition === 'evening')
      ) {
        continue;
      }
      if (!targets.some((t) => t.period === period && t.rangeStart === p.range_start)) {
        targets.push({ period, rangeStart: p.range_start, edition });
      }
    }

    return targets;
  }

export function getTargetDueState(
  deps: CoachScheduleDeps,
    target: { period: CoachPeriod; rangeStart: string; edition: CoachRunEdition },
    strategy: string,
    now: Date
  ): 'pending' | 'wakeup_update' | 'skip' {
    const existing = deps.sqlite
      .prepare(
        `SELECT id, status, attempts, edition, input_json
         FROM coach_runs
         WHERE period = ? AND range_start = ? AND scope = 'overview' AND strategy = ? AND is_primary = 1
         LIMIT 1`
      )
      .get(target.period, target.rangeStart, strategy) as
      | { id: number; status: string; attempts: number; edition: string; input_json: string | null }
      | undefined;

    if (!existing) return 'pending';
    if (existing.status === 'running') return 'skip';

    const existingEdition = normalizeCoachEdition(existing.edition);
    if (target.edition === 'morning') {
      if (existingEdition === 'final') return 'skip';
      if (existing.status === 'error') return 'skip';
      if (existing.status !== 'done') {
        return existing.attempts >= MAX_PENDING_ATTEMPTS ? 'skip' : 'pending';
      }

      if (!deps.settings.getInternal().healthModuleEnabled) return 'skip';
      if (existing.attempts >= MAX_PENDING_ATTEMPTS) return 'skip';
      const { iso: todayIso, hhmm } = getLocalHourMinuteInTz(now, deps.timeZone);
      if (hhmm > SECOND_WAKEUP_WINDOW_END_HHMM) return 'skip';
      if (!isWakeupUpdateEligibleTarget(deps, target, now)) return 'skip';

      const currentWakeup = getWakeupSleepSnapshot(deps, todayIso);
      if (!currentWakeup) return 'skip';

      const parsedInput = safeJsonParse<{
        sleep?: { durationMin?: { current?: number | null } };
      } | null>(existing.input_json, null);
      const rawPrevSleep = parsedInput?.sleep?.durationMin?.current;
      const prevSleepMinutes =
        typeof rawPrevSleep === 'number' && Number.isFinite(rawPrevSleep) ? rawPrevSleep : null;

      if (
        prevSleepMinutes === null ||
        currentWakeup.sleepMinutes - prevSleepMinutes >= SECOND_WAKEUP_MIN_SLEEP_DELTA_MIN
      ) {
        return 'wakeup_update';
      }

      return 'skip';
    }

    if (existingEdition === 'morning' || existingEdition === 'evening') {
      return existing.attempts >= MAX_PENDING_ATTEMPTS ? 'skip' : 'pending';
    }
    if (existing.status === 'error') return 'skip';
    if (existing.status !== 'done') {
      return existing.attempts >= MAX_PENDING_ATTEMPTS ? 'skip' : 'pending';
    }

    if (!deps.settings.getInternal().healthModuleEnabled) return 'skip';
    if (existing.attempts >= MAX_PENDING_ATTEMPTS) return 'skip';
    // status === 'done': regenerate if today's sleep grew meaningfully (second wake-up) within the morning window
    const { iso: todayIso, hhmm } = getLocalHourMinuteInTz(now, deps.timeZone);
    if (hhmm > SECOND_WAKEUP_WINDOW_END_HHMM) return 'skip';
    if (!isWakeupUpdateEligibleTarget(deps, target, now)) return 'skip';

    const currentWakeup = getWakeupSleepSnapshot(deps, todayIso);
    if (!currentWakeup) return 'skip';

    const parsedInput = safeJsonParse<{
      postPeriodWakeup?: { dateIso?: string; sleepMinutes?: number };
    } | null>(existing.input_json, null);
    const prevWakeup = parsedInput?.postPeriodWakeup;
    const prevSleepMinutes =
      prevWakeup?.dateIso === todayIso && typeof prevWakeup.sleepMinutes === 'number'
        ? prevWakeup.sleepMinutes
        : null;

    if (
      prevSleepMinutes === null ||
      currentWakeup.sleepMinutes - prevSleepMinutes >= SECOND_WAKEUP_MIN_SLEEP_DELTA_MIN
    ) {
      return 'wakeup_update';
    }

    return 'skip';
  }

const ACTIVE_COACH_STRATEGY = 'investigator-v2';

export function hasPendingDueTargets(
  deps: CoachScheduleDeps,now = new Date()): boolean {
    const targets = getDueTargets(deps, now);
    return targets.some((t) => getTargetDueState(deps, t, ACTIVE_COACH_STRATEGY, now) !== 'skip');
  }

export async function checkWakeupAndRun(
  deps: CoachScheduleDeps,now = new Date()): Promise<{
    triggered: boolean;
    reason:
      | 'disabled'
      | 'busy'
      | 'too_early'
      | 'already_done'
      | 'waiting_wakeup'
      | 'no_data'
      | 'wakeup'
      | 'wakeup_update'
      | 'fallback';
    processed: number;
  }> {
    if (!deps.sqlite.open) {
      return { triggered: false, reason: 'disabled', processed: 0 };
    }
    if (deps.isBusy()) {
      return { triggered: false, reason: 'busy', processed: 0 };
    }

    const cfg = deps.settings.getInternal();
    if (!cfg.coachEnabled || !cfg.coachAutoNightly) {
      return { triggered: false, reason: 'disabled', processed: 0 };
    }

    const { iso: todayIso, hour, hhmm } = getLocalHourMinuteInTz(now, deps.timeZone);
    if (hour < 5) {
      return { triggered: false, reason: 'too_early', processed: 0 };
    }

    const targets = getDueTargets(deps, now);
    const dueStates = targets.map((t) => getTargetDueState(deps, t, ACTIVE_COACH_STRATEGY, now));
    const hasPending = dueStates.some((s) => s === 'pending');
    const hasWakeupUpdate = dueStates.some((s) => s === 'wakeup_update');

    if (!hasPending && !hasWakeupUpdate) {
      return { triggered: false, reason: 'already_done', processed: 0 };
    }

    if (!hasPending && hasWakeupUpdate) {
      const res = await runDue(deps, now, { notify: true, skipEmptyTargets: true });
      return {
        triggered: true,
        reason: 'wakeup_update',
        processed: res.processed,
      };
    }

    const hasWakeup = cfg.healthModuleEnabled && hasWakeupSleepForDate(deps, todayIso);
    const fallbackReached = hhmm >= (cfg.coachFallbackTime || '11:30');
    if (!hasWakeup && !fallbackReached) {
      return { triggered: false, reason: 'waiting_wakeup', processed: 0 };
    }

    const hasExecutableWork = targets.some((t, i) => {
      const st = dueStates[i]!;
      if (st === 'wakeup_update') return true;
      if (st === 'pending') return hasDataForTarget(deps, t, todayIso);
      return false;
    });
    if (!hasExecutableWork) {
      return { triggered: false, reason: 'no_data', processed: 0 };
    }

    const res = await runDue(deps, now, { notify: true, skipEmptyTargets: true });
    return {
      triggered: res.processed > 0,
      reason: res.processed === 0 ? 'no_data' : hasWakeup ? 'wakeup' : 'fallback',
      processed: res.processed,
    };
  }

export async function checkEveningAndRun(
  deps: CoachScheduleDeps,now = new Date()): Promise<{
    triggered: boolean;
    reason: 'disabled' | 'busy' | 'too_early' | 'already_done' | 'no_data' | 'evening';
    processed: number;
  }> {
    if (!deps.sqlite.open) {
      return { triggered: false, reason: 'disabled', processed: 0 };
    }
    if (deps.isBusy()) {
      return { triggered: false, reason: 'busy', processed: 0 };
    }

    const cfg = deps.settings.getInternal();
    if (!cfg.coachEnabled || !cfg.coachEveningEnabled) {
      return { triggered: false, reason: 'disabled', processed: 0 };
    }

    const { iso: todayIso, hhmm } = getLocalHourMinuteInTz(now, deps.timeZone);
    if (hhmm < (cfg.coachEveningTime || DEFAULT_COACH_EVENING_TIME)) {
      return { triggered: false, reason: 'too_early', processed: 0 };
    }

    return deps.withRunningDueLock(async () => {
      if (!deps.sqlite.open) {
        return { triggered: false, reason: 'disabled', processed: 0 };
      }

      const target = { period: 'day' as const, rangeStart: todayIso, edition: 'final' as const };
      const existing = deps.sqlite
        .prepare(
          `SELECT id, status, attempts, edition
           FROM coach_runs
           WHERE period = 'day' AND range_start = ? AND scope = 'overview' AND strategy = ? AND is_primary = 1
           LIMIT 1`
        )
        .get(todayIso, ACTIVE_COACH_STRATEGY) as
        | { id: number; status: string; attempts: number; edition: string }
        | undefined;

      if (existing) {
        if (existing.status === 'running') {
          return { triggered: false, reason: 'busy', processed: 0 };
        }
        const existingEdition = normalizeCoachEdition(existing.edition);
        if (
          existingEdition === 'final' &&
          (existing.status === 'done' ||
            existing.status === 'error' ||
            existing.attempts >= MAX_PENDING_ATTEMPTS)
        ) {
          return { triggered: false, reason: 'already_done', processed: 0 };
        }
        if (
          (existingEdition === 'morning' || existingEdition === 'evening') &&
          existing.attempts >= MAX_PENDING_ATTEMPTS
        ) {
          return { triggered: false, reason: 'already_done', processed: 0 };
        }
      }

      if (!hasDataForTarget(deps, target, todayIso)) {
        return { triggered: false, reason: 'no_data', processed: 0 };
      }

      const run = await deps.generate('day', todayIso, { edition: 'final' });
      if (!deps.sqlite.open) {
        return { triggered: false, reason: 'disabled', processed: 0 };
      }
      if (run.status === 'done' && deps.ntfy) {
        deps.ntfy.clearOperationalAlertCooldown('coach_auto_failed');
        await deps.ntfy.notifyCoachRunCompleted(run, { isEveningClose: true });
      } else if (run.status === 'error' && deps.ntfy) {
        const en = cfg.locale === 'en';
        void deps.ntfy
          .notifyOperationalAlert({
            key: 'coach_auto_failed',
            title: en ? '⚠️ Evening AI report failed' : '⚠️ Informe IA nocturno fallido',
            message: en
              ? `Could not complete the closing report for ${todayIso}. Check LM Studio or server logs.`
              : `No se pudo completar el cierre del ${todayIso}. Revisa LM Studio o los logs.`,
          })
          .catch(() => undefined);
      }
      return { triggered: true, reason: 'evening', processed: 1 };
    });
  }

export async function runDue(
  deps: CoachScheduleDeps,
    now = new Date(),
    opts: { notify?: boolean; skipEmptyTargets?: boolean } = {}
  ): Promise<{ processed: number }> {
    if (!deps.sqlite.open || deps.isBusy()) {
      return { processed: 0 };
    }
    return deps.withRunningDueLock(async () => {
    let processed = 0;

    try {
      const cfg = deps.settings.getInternal();
      const targets = getDueTargets(deps, now);
      const todayIso = getTodayIsoMadrid(now, deps.timeZone);

      for (const target of targets) {
        if (!deps.sqlite.open) break;
        const dueState = getTargetDueState(deps, target, ACTIVE_COACH_STRATEGY, now);
        if (dueState === 'skip') continue;

        const isWakeupUpdate = dueState === 'wakeup_update';
        if (opts.skipEmptyTargets && !isWakeupUpdate && !hasDataForTarget(deps, target, todayIso)) {
          continue;
        }
        try {
          const run = await deps.generate(target.period, target.rangeStart, {
            edition: target.edition,
            ...(isWakeupUpdate ? { force: true } : {}),
          });
          if (!deps.sqlite.open) break;
          processed += 1;
          if (opts.notify && run.status === 'done' && deps.ntfy) {
            deps.ntfy.clearOperationalAlertCooldown('coach_auto_failed');
            await deps.ntfy.notifyCoachRunCompleted(run, { isWakeupUpdate });
            if (!deps.sqlite.open) break;
          } else if (opts.notify && run.status === 'error' && deps.ntfy) {
            const en = cfg.locale === 'en';
            void deps.ntfy
              .notifyOperationalAlert({
                key: 'coach_auto_failed',
                title: en ? '⚠️ Automatic AI report failed' : '⚠️ Informe IA automático fallido',
                message: en
                  ? `Could not complete the ${target.period} report (${target.rangeStart}).`
                  : `No se pudo completar el informe ${target.period} (${target.rangeStart}).`,
              })
              .catch(() => undefined);
          }
        } catch (err) {
          console.error(
            `[HealthCoach] Error ejecutando target ${target.period} (${target.rangeStart}):`,
            err instanceof Error ? err.message : String(err)
          );
          if (opts.notify && deps.ntfy) {
            const en = cfg.locale === 'en';
            void deps.ntfy
              .notifyOperationalAlert({
                key: 'coach_auto_failed',
                title: en ? '⚠️ Automatic AI report failed' : '⚠️ Informe IA automático fallido',
                message: en
                  ? `Error running ${target.period} (${target.rangeStart}): ${
                      err instanceof Error ? err.message.slice(0, 140) : String(err).slice(0, 140)
                    }`
                  : `Error ejecutando ${target.period} (${target.rangeStart}): ${
                      err instanceof Error ? err.message.slice(0, 140) : String(err).slice(0, 140)
                    }`,
              })
              .catch(() => undefined);
          }
        }
      }

      return { processed };
    } catch {
      return { processed };
    }
    });
  }
