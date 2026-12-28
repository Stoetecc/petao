import type Database from 'better-sqlite3';
import type {
  BodyPerimeterReminderDTO,
  PerimeterReminderState,
} from '../../shared/types.js';
import {
  daysDistanceIso,
  getLocalHourMinuteInTz,
  getTodayIsoMadrid,
  shiftDateIso,
} from '../utils/time.js';
import type { NtfyService } from './ntfy.js';
import { SETTING_KEYS, type SettingsService } from './settings.js';

export interface PerimeterReminderCheckResult {
  sent: 'eve' | 'day' | null;
  reason: string;
  targetDateIso: string | null;
}

function signedDaysDiffIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T12:00:00Z`);
  const toMs = Date.parse(`${toIso}T12:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function getLastPerimeterMeasuredDateIso(
  sqlite: Database.Database,
  todayIso: string
): string | null {
  const row = sqlite
    .prepare(
      `SELECT date_iso
       FROM body_metrics
       WHERE date_iso <= ?
         AND (
           waist_cm IS NOT NULL
           OR chest_cm IS NOT NULL
           OR hip_cm IS NOT NULL
           OR arm_cm IS NOT NULL
           OR thigh_cm IS NOT NULL
         )
       ORDER BY date_iso DESC, measured_at DESC, id DESC
       LIMIT 1`
    )
    .get(todayIso) as { date_iso: string } | undefined;

  return row?.date_iso ?? null;
}

export function computePerimeterReminderState(params: {
  todayIso: string;
  enabled: boolean;
  intervalDays: number;
  eveTime: string;
  dayTime: string;
  nextDateOverride: string | null;
  lastMeasuredDateIso: string | null;
  ntfyConfigured: boolean;
  lastEveSentFor: string | null;
  lastDaySentFor: string | null;
}): BodyPerimeterReminderDTO {
  const {
    todayIso,
    enabled,
    intervalDays,
    eveTime,
    dayTime,
    nextDateOverride,
    lastMeasuredDateIso,
    ntfyConfigured,
    lastEveSentFor,
    lastDaySentFor,
  } = params;

  const fromLast = lastMeasuredDateIso
    ? shiftDateIso(lastMeasuredDateIso, intervalDays)
    : null;
  const hasValidOverride = Boolean(
    nextDateOverride && (!lastMeasuredDateIso || nextDateOverride > lastMeasuredDateIso)
  );
  const nextDueDateIso = hasValidOverride ? nextDateOverride! : fromLast;
  const eveDateIso = nextDueDateIso ? shiftDateIso(nextDueDateIso, -1) : null;
  const daysSinceLast = lastMeasuredDateIso
    ? daysDistanceIso(todayIso, lastMeasuredDateIso)
    : null;
  const daysUntilDue = nextDueDateIso ? signedDaysDiffIso(todayIso, nextDueDateIso) : null;

  let status: PerimeterReminderState;
  if (!enabled) {
    status = 'disabled';
  } else if (!nextDueDateIso || daysUntilDue === null) {
    status = 'unscheduled';
  } else if (daysUntilDue < 0) {
    status = 'overdue';
  } else if (daysUntilDue === 0) {
    status = 'due_today';
  } else if (daysUntilDue === 1) {
    status = 'eve';
  } else {
    status = 'upcoming';
  }

  return {
    enabled,
    intervalDays,
    eveTime,
    dayTime,
    nextDateOverride,
    lastMeasuredDateIso,
    daysSinceLast,
    nextDueDateIso,
    eveDateIso,
    daysUntilDue,
    status,
    ntfyConfigured,
    lastEveSentFor,
    lastDaySentFor,
  };
}

export class PerimeterReminderService {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly settings: SettingsService,
    private readonly ntfy: NtfyService,
    private readonly timeZone: string
  ) {}

  getStatus(now = new Date()): BodyPerimeterReminderDTO {
    const todayIso = getTodayIsoMadrid(now, this.timeZone);
    const cfg = this.settings.getInternal();
    const lastMeasuredDateIso = getLastPerimeterMeasuredDateIso(this.sqlite, todayIso);
    const lastEveSentFor =
      (this.settings.getRaw(SETTING_KEYS.PERIMETER_REMINDER_LAST_EVE_SENT_FOR) ?? '').trim() ||
      null;
    const lastDaySentFor =
      (this.settings.getRaw(SETTING_KEYS.PERIMETER_REMINDER_LAST_DAY_SENT_FOR) ?? '').trim() ||
      null;

    return computePerimeterReminderState({
      todayIso,
      enabled: cfg.perimeterReminderEnabled,
      intervalDays: cfg.perimeterReminderIntervalDays,
      eveTime: cfg.perimeterReminderEveTime,
      dayTime: cfg.perimeterReminderDayTime,
      nextDateOverride: cfg.perimeterReminderNextDate,
      lastMeasuredDateIso,
      ntfyConfigured: Boolean(cfg.ntfyEnabled && cfg.ntfyBaseUrl.trim() && cfg.ntfyTopic.trim()),
      lastEveSentFor,
      lastDaySentFor,
    });
  }

  async checkAndNotify(now = new Date()): Promise<PerimeterReminderCheckResult> {
    const cfg = this.settings.getInternal();
    if (!cfg.perimeterReminderEnabled) {
      return { sent: null, reason: 'disabled', targetDateIso: null };
    }
    if (!cfg.ntfyEnabled || !cfg.ntfyBaseUrl.trim() || !cfg.ntfyTopic.trim()) {
      return { sent: null, reason: 'ntfy_unconfigured', targetDateIso: null };
    }

    const { iso: todayIso, hhmm } = getLocalHourMinuteInTz(now, this.timeZone);
    let state = this.getStatus(now);

    // If user enabled reminders without any prior perimeter measurement or manual target date,
    // lock the initial target date to tomorrow so it does not drift every midnight.
    if (state.nextDueDateIso === null) {
      const initialTarget = shiftDateIso(todayIso, 1);
      this.settings.setRaw(SETTING_KEYS.PERIMETER_REMINDER_NEXT_DATE, initialTarget);
      state = this.getStatus(now);
    }

    const targetDateIso = state.nextDueDateIso;
    if (!targetDateIso) {
      return { sent: null, reason: 'unscheduled', targetDateIso: null };
    }

    if (
      todayIso === state.eveDateIso &&
      hhmm >= cfg.perimeterReminderEveTime &&
      state.lastEveSentFor !== targetDateIso
    ) {
      try {
        await this.ntfy.sendPerimeterReminderNotification({
          phase: 'eve',
          targetDateIso,
          intervalDays: cfg.perimeterReminderIntervalDays,
          lastMeasuredDateIso: state.lastMeasuredDateIso,
          daysSinceLast: state.daysSinceLast,
        });
        this.settings.setRaw(SETTING_KEYS.PERIMETER_REMINDER_LAST_EVE_SENT_FOR, targetDateIso);
        return { sent: 'eve', reason: 'sent_eve', targetDateIso };
      } catch (err) {
        console.error('[PerimeterReminder] Error enviando aviso de víspera:', err);
        return { sent: null, reason: 'send_failed', targetDateIso };
      }
    }

    if (
      todayIso === targetDateIso &&
      hhmm >= cfg.perimeterReminderDayTime &&
      state.lastDaySentFor !== targetDateIso
    ) {
      try {
        await this.ntfy.sendPerimeterReminderNotification({
          phase: 'day',
          targetDateIso,
          intervalDays: cfg.perimeterReminderIntervalDays,
          lastMeasuredDateIso: state.lastMeasuredDateIso,
          daysSinceLast: state.daysSinceLast,
        });
        this.settings.setRaw(SETTING_KEYS.PERIMETER_REMINDER_LAST_DAY_SENT_FOR, targetDateIso);
        return { sent: 'day', reason: 'sent_day', targetDateIso };
      } catch (err) {
        console.error('[PerimeterReminder] Error enviando aviso del día:', err);
        return { sent: null, reason: 'send_failed', targetDateIso };
      }
    }

    if (state.status === 'overdue') {
      return { sent: null, reason: 'overdue_already_notified_or_missed', targetDateIso };
    }
    return { sent: null, reason: 'not_due', targetDateIso };
  }
}
