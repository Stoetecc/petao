import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import type { BodyTelemetryDTO, SettingsDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-perimeter-'));
  tempDirs.push(dir);
  return createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
    fetchImpl,
  });
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  return res.headers.get('set-cookie')!.split(';')[0]!;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Perimeter Reminder & ntfy Notifications', () => {
  it('validates and persists perimeter reminder settings via PUT /api/settings', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const badInterval = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ perimeterReminderIntervalDays: 3 }),
      });
      expect(badInterval.status).toBe(400);

      const badIntervalMax = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ perimeterReminderIntervalDays: 90 }),
      });
      expect(badIntervalMax.status).toBe(400);

      const badTime = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ perimeterReminderEveTime: '25:99' }),
      });
      expect(badTime.status).toBe(400);

      const okRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          perimeterReminderEnabled: true,
          perimeterReminderIntervalDays: 14,
          perimeterReminderEveTime: '20:30',
          perimeterReminderDayTime: '08:15',
          perimeterReminderNextDate: '2026-12-20',
        }),
      });
      expect(okRes.status).toBe(200);
      const updated = (await okRes.json()) as SettingsDTO;
      expect(updated.perimeterReminderEnabled).toBe(true);
      expect(updated.perimeterReminderIntervalDays).toBe(14);
      expect(updated.perimeterReminderEveTime).toBe('20:30');
      expect(updated.perimeterReminderDayTime).toBe('08:15');
      expect(updated.perimeterReminderNextDate).toBe('2026-12-20');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('auto-initializes initial target date, sends eve and day notifications exactly once with /body?logPerimeters=1 click URL, and avoids spam after due date', async () => {
    const ntfyCalls: Array<{
      url: string;
      auth: string | null;
      body: Record<string, unknown>;
    }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      ntfyCalls.push({
        url: typeof input === 'string' ? input : input.toString(),
        auth: headers.get('authorization'),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ id: `msg_${ntfyCalls.length}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const ctx = createTestContext(mockFetch);
    try {
      ctx.settings.update({
        ntfyEnabled: true,
        ntfyBaseUrl: 'https://ntfy.example.com',
        ntfyTopic: 'petao-body',
        ntfyToken: 'tk_body_123',
        ntfyClickUrl: 'https://petao.example.com/coach',
        perimeterReminderEnabled: true,
        perimeterReminderIntervalDays: 14,
        perimeterReminderEveTime: '20:00',
        perimeterReminderDayTime: '08:30',
      });

      // Day D-1 (2026-12-10) before eveTime -> auto-initializes nextDate to 2026-12-11, does not send yet
      const earlyEve = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-10T18:00:00+01:00')
      );
      expect(earlyEve).toEqual({
        sent: null,
        reason: 'not_due',
        targetDateIso: '2026-12-11',
      });
      expect(ctx.settings.getPublicSettings().perimeterReminderNextDate).toBe('2026-12-11');
      expect(ntfyCalls).toHaveLength(0);

      // Day D-1 (2026-12-10) at 20:00 -> sends eve notification
      const eveSent = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-10T20:00:00+01:00')
      );
      expect(eveSent).toEqual({
        sent: 'eve',
        reason: 'sent_eve',
        targetDateIso: '2026-12-11',
      });
      expect(ntfyCalls).toHaveLength(1);
      expect(ntfyCalls[0]!.url).toBe('https://ntfy.example.com');
      expect(ntfyCalls[0]!.auth).toBe('Bearer tk_body_123');
      expect(ntfyCalls[0]!.body.title).toBe('Mañana toca medir perímetros');
      expect(String(ntfyCalls[0]!.body.message)).toContain('11/12');
      expect(String(ntfyCalls[0]!.body.message)).toContain('cada 14 días');
      expect(ntfyCalls[0]!.body.click).toBe('https://petao.example.com/body?logPerimeters=1');
      expect(ntfyCalls[0]!.body.actions).toEqual([
        {
          action: 'view',
          label: 'Registrar perímetros',
          url: 'https://petao.example.com/body?logPerimeters=1',
        },
      ]);

      // Idempotent on subsequent tick same evening
      const eveRepeat = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-10T21:15:00+01:00')
      );
      expect(eveRepeat).toEqual({
        sent: null,
        reason: 'not_due',
        targetDateIso: '2026-12-11',
      });
      expect(ntfyCalls).toHaveLength(1);

      // Day D (2026-12-11) before dayTime -> does not send yet
      const beforeDay = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-11T08:10:00+01:00')
      );
      expect(beforeDay.sent).toBeNull();
      expect(ntfyCalls).toHaveLength(1);

      // Day D (2026-12-11) at 08:30 -> sends day notification
      const daySent = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-11T08:30:00+01:00')
      );
      expect(daySent).toEqual({
        sent: 'day',
        reason: 'sent_day',
        targetDateIso: '2026-12-11',
      });
      expect(ntfyCalls).toHaveLength(2);
      expect(ntfyCalls[1]!.body.title).toBe('Hoy toca medir perímetros');
      expect(String(ntfyCalls[1]!.body.message)).toContain('Protocolo rápido');
      expect(ntfyCalls[1]!.body.click).toBe('https://petao.example.com/body?logPerimeters=1');

      // Idempotent later on Day D
      const dayRepeat = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-11T12:00:00+01:00')
      );
      expect(dayRepeat.sent).toBeNull();
      expect(ntfyCalls).toHaveLength(2);

      // Day D+1 (2026-12-12) overdue -> does not spam daily
      const overdue = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-12T09:00:00+01:00')
      );
      expect(overdue).toEqual({
        sent: null,
        reason: 'overdue_already_notified_or_missed',
        targetDateIso: '2026-12-11',
      });
      expect(ntfyCalls).toHaveLength(2);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('advances schedule only when perimeters are logged, suppresses same-day alert if logged early, and supports rescheduling + retry on ntfy failure', async () => {
    let shouldFailFetch = false;
    const ntfyCalls: Array<{ title: string; message: string; click?: unknown }> = [];

    const mockFetch: typeof fetch = async (_input, init) => {
      if (shouldFailFetch) {
        throw new TypeError('network down');
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        title?: string;
        message?: string;
        click?: unknown;
      };
      ntfyCalls.push({
        title: String(body.title ?? ''),
        message: String(body.message ?? ''),
        click: body.click,
      });
      return new Response(JSON.stringify({ id: `msg_${ntfyCalls.length}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const ctx = createTestContext(mockFetch);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      ctx.settings.update({
        ntfyEnabled: true,
        ntfyBaseUrl: 'https://ntfy.example.com',
        ntfyTopic: 'petao-body',
        ntfyClickUrl: '', // Empty clickUrl must NOT send click or actions
        perimeterReminderEnabled: true,
        perimeterReminderIntervalDays: 14,
        perimeterReminderEveTime: '20:00',
        perimeterReminderDayTime: '08:30',
        perimeterReminderNextDate: '2026-12-10',
      });

      // Logging ONLY weight/fat without any perimeter does NOT alter nextDueDateIso
      ctx.fitness.upsertBodyMetric({
        dateIso: '2026-12-10',
        source: 'manual',
        weightKg: 76.4,
        bodyFatPct: 14.5,
      });
      expect(
        ctx.perimeterReminder.getStatus(new Date('2026-12-10T07:00:00+01:00')).nextDueDateIso
      ).toBe('2026-12-10');

      // Logging a perimeter (waistCm) at 07:30 on due day moves nextDueDateIso to +14d (2026-12-24)
      ctx.fitness.upsertBodyMetric({
        dateIso: '2026-12-10',
        source: 'manual',
        waistCm: 81.2,
      });
      const afterMeasure = ctx.perimeterReminder.getStatus(new Date('2026-12-10T07:30:00+01:00'));
      expect(afterMeasure.lastMeasuredDateIso).toBe('2026-12-10');
      expect(afterMeasure.nextDueDateIso).toBe('2026-12-24');
      expect(afterMeasure.eveDateIso).toBe('2026-12-23');

      // At 08:30 on 2026-12-10, morning reminder is suppressed because measurement was already logged
      const suppressed = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-10T08:30:00+01:00')
      );
      expect(suppressed.sent).toBeNull();
      expect(ntfyCalls).toHaveLength(0);

      // Network failure on eve of 2026-12-24 (2026-12-23 20:00) does NOT mark as sent and retries
      shouldFailFetch = true;
      const failed = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-23T20:05:00+01:00')
      );
      expect(failed).toEqual({
        sent: null,
        reason: 'send_failed',
        targetDateIso: '2026-12-24',
      });
      expect(errSpy).toHaveBeenCalled();
      expect(
        ctx.perimeterReminder.getStatus(new Date('2026-12-23T20:06:00+01:00')).lastEveSentFor
      ).toBeNull();

      shouldFailFetch = false;
      const retried = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-23T20:10:00+01:00')
      );
      expect(retried).toEqual({
        sent: 'eve',
        reason: 'sent_eve',
        targetDateIso: '2026-12-24',
      });
      expect(ntfyCalls).toHaveLength(1);
      expect(ntfyCalls[0]!.click).toBeUndefined();
      expect(ntfyCalls[0]!.message).toContain('hace 13 días');

      // Rescheduling to a new date (2026-12-28) triggers fresh eve + day alerts
      ctx.settings.update({ perimeterReminderNextDate: '2026-12-28' });
      const newEve = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-27T20:00:00+01:00')
      );
      expect(newEve).toEqual({
        sent: 'eve',
        reason: 'sent_eve',
        targetDateIso: '2026-12-28',
      });
      const newDay = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-28T08:30:00+01:00')
      );
      expect(newDay).toEqual({
        sent: 'day',
        reason: 'sent_day',
        targetDateIso: '2026-12-28',
      });
      expect(ntfyCalls).toHaveLength(3);
    } finally {
      errSpy.mockRestore();
      ctx.dbCtx.close();
    }
  });

  it('supports POST /api/settings/ntfy/test for perimeter_eve and perimeter_day and exposes perimeterReminder status in body-telemetry', async () => {
    const sent: Array<{ title: string; click?: unknown }> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { title?: string; click?: unknown };
      sent.push({ title: String(body.title ?? ''), click: body.click });
      return new Response(JSON.stringify({ id: `t_${sent.length}` }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const ctx = createTestContext(mockFetch);
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          ntfyBaseUrl: 'https://ntfy.example.com',
          ntfyTopic: 'petao-body',
          ntfyClickUrl: 'https://petao.example.com/coach',
        }),
      });

      const eveTest = await ctx.app.request('/api/settings/ntfy/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({ kind: 'perimeter_eve' }),
      });
      expect(eveTest.status).toBe(200);

      const dayTest = await ctx.app.request('/api/settings/ntfy/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({ kind: 'perimeter_day' }),
      });
      expect(dayTest.status).toBe(200);

      expect(sent).toHaveLength(2);
      expect(sent[0]!.title).toBe('Mañana toca medir perímetros · Prueba');
      expect(sent[0]!.click).toBe('https://petao.example.com/body?logPerimeters=1');
      expect(sent[1]!.title).toBe('Hoy toca medir perímetros · Prueba');
      expect(sent[1]!.click).toBe('https://petao.example.com/body?logPerimeters=1');

      // Body telemetry reflects disabled -> upcoming -> eve -> due_today -> overdue
      const disabledTelRes = await ctx.app.request('/api/fitness/body-telemetry', {
        headers: { Cookie: cookie },
      });
      expect(disabledTelRes.status).toBe(200);
      const disabledTel = (await disabledTelRes.json()) as BodyTelemetryDTO;
      expect(disabledTel.perimeterReminder.status).toBe('disabled');

      const todayIso = disabledTel.todayIso;
      const addDays = (days: number): string => {
        const [y, m, d] = todayIso.split('-').map(Number);
        const dt = new Date(Date.UTC(y!, m! - 1, d! + days, 12, 0, 0));
        return dt.toISOString().slice(0, 10);
      };

      const checkTelemetryStatus = async (
        nextDate: string,
        expected: BodyTelemetryDTO['perimeterReminder']['status']
      ) => {
        ctx.settings.update({
          perimeterReminderEnabled: true,
          perimeterReminderNextDate: nextDate,
        });
        const res = await ctx.app.request('/api/fitness/body-telemetry', {
          headers: { Cookie: cookie },
        });
        expect(res.status).toBe(200);
        const tel = (await res.json()) as BodyTelemetryDTO;
        expect(tel.perimeterReminder.status).toBe(expected);
      };

      await checkTelemetryStatus(addDays(5), 'upcoming');
      await checkTelemetryStatus(addDays(1), 'eve');
      await checkTelemetryStatus(todayIso, 'due_today');
      await checkTelemetryStatus(addDays(-2), 'overdue');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('never leaks reminders to default ntfy.sh when ntfyEnabled is false', async () => {
    const fetchCalls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      fetchCalls.push(typeof input === 'string' ? input : input.toString());
      return new Response('{}', { status: 200 });
    };

    const ctx = createTestContext(mockFetch);
    try {
      ctx.settings.update({
        ntfyEnabled: false,
        perimeterReminderEnabled: true,
        perimeterReminderNextDate: '2026-12-11',
      });

      const status = ctx.perimeterReminder.getStatus(new Date('2026-12-10T20:10:00+01:00'));
      expect(status.ntfyConfigured).toBe(false);

      const res = await ctx.perimeterReminder.checkAndNotify(
        new Date('2026-12-10T20:10:00+01:00')
      );
      expect(res).toEqual({
        sent: null,
        reason: 'ntfy_unconfigured',
        targetDateIso: null,
      });
      expect(fetchCalls).toHaveLength(0);
    } finally {
      ctx.dbCtx.close();
    }
  });
});
