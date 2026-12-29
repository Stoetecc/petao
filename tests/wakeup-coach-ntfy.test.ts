import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { ensureCoachRunEditionColumn } from '../src/server/db/migrate.js';
import { verifyCoachOutputV2 } from '../src/server/services/health-coach/verifier.js';
import { NtfyService } from '../src/server/services/ntfy.js';
import { SETTING_KEYS } from '../src/server/services/settings.js';
import { shiftDateIso } from '../src/server/utils/time.js';
import type { CoachOutputDTO, CoachRunDetailDTO, SettingsDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-wakeup-'));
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

function seedDays(ctx: PetaoContext, endDateIso: string, count: number): void {
  ctx.settings.update({ healthModuleEnabled: true });
  for (let i = count - 1; i >= 0; i -= 1) {
    const dateIso = shiftDateIso(endDateIso, -i);
    ctx.googleHealth.upsertDailyLog(
      {
        dateIso,
        steps: 8000 + (i % 3) * 400,
        activeMinutes: 42,
        activeCaloriesKcal: 410,
        totalCaloriesKcal: 2250,
        sleepMinutes: 440,
        sleepDeepMinutes: 88,
        sleepRemMinutes: 92,
        sleepLightMinutes: 260,
        sleepAwakeMinutes: 15,
        sleepStartAt: `${shiftDateIso(dateIso, -1)}T23:30:00`,
        sleepEndAt: `${dateIso}T07:10:00`,
        sleepSessions: 1,
        restingHrBpm: 54,
        hrvMs: 55,
      },
      'google_health'
    );
  }
}

function buildValidCoachJson(
  refId: string,
  overrides: Partial<CoachOutputDTO> = {}
): string {
  const payload: CoachOutputDTO = {
    titular: 'Carga bien asimilada y descanso sólido',
    resumen: 'Dormiste 7 h 20 min con HRV de 55 ms y FC en reposo de 54 ppm.',
    logros: [
      {
        texto: 'Cumpliste 8000 pasos y mantuviste 55 ms de HRV.',
        metricas: ['steps', 'hrvMs'],
        evidenceRefs: [refId],
      },
    ],
    alertas: [],
    comparativa: [
      {
        texto: 'FC en reposo estable en 54 ppm.',
        metricas: ['restingHrBpm'],
        evidenceRefs: [refId],
      },
    ],
    diagnostico_cruzado: [],
    sugerencias: [
      { texto: 'Hoy mantén RIR 2 en los ejercicios principales y busca 8500 pasos.' },
    ],
    hipotesis_nuevas: [],
    hipotesis_revisadas: [],
    hipotesis_ejecutables: [],
    ...overrides,
  };
  return JSON.stringify(payload);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Wakeup Report, Post-Period Sleep & ntfy', () => {
  it('excludes D+1 postPeriodWakeup from daily reports while keeping it on closed week reports without leaking D+1 activity', () => {
    const ctx = createTestContext();
    try {
      seedDays(ctx, '2026-12-07', 14);
      // Sunday D = 2026-12-13 (end of week 2026-12-07..2026-12-13)
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-13',
          steps: 7200,
          activeMinutes: 50,
          activeCaloriesKcal: 480,
          totalCaloriesKcal: 2400,
          sleepMinutes: 430,
          restingHrBpm: 55,
          hrvMs: 53,
        },
        'google_health'
      );
      // Monday D+1 = 2026-12-14: morning sleep + evening 14500 steps that must NOT contaminate week or Sunday
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-14',
          steps: 14500,
          activeMinutes: 95,
          sleepMinutes: 465,
          sleepDeepMinutes: 95,
          sleepRemMinutes: 105,
          sleepLightMinutes: 265,
          sleepAwakeMinutes: 12,
          sleepStartAt: '2026-12-14T00:05:00',
          sleepEndAt: '2026-12-14T07:50:00',
          sleepSessions: 1,
          restingHrBpm: 52,
          hrvMs: 61,
        },
        'google_health'
      );

      // 1. Daily report for 2026-12-13 MUST NOT include D+1 (2026-12-14) wakeup or evidence
      const builtDay = ctx.healthCoach.buildInput('day', '2026-12-13');
      expect(builtDay.input.activity.steps.current).toBe(7200);
      expect(builtDay.input.activity.activeMinutes.current).toBe(50);
      expect(builtDay.input.postPeriodWakeup).toBeUndefined();

      const dayAnalytics = ctx.healthCoach.getAnalytics('day', '2026-12-13', '30d');
      expect(dayAnalytics.postPeriodWakeup).toBeNull();
      expect(dayAnalytics.v2?.evidenceCatalog.byId['wakeup:2026-12-14']).toBeUndefined();

      // 2. Closed weekly report (2026-12-07..2026-12-13) DOES include Monday 2026-12-14 wakeup without leaking steps/activeMinutes
      const builtWeek = ctx.healthCoach.buildInput('week', '2026-12-07');
      expect(builtWeek.input.postPeriodWakeup).toBeDefined();
      expect(builtWeek.input.postPeriodWakeup?.dateIso).toBe('2026-12-14');
      expect(builtWeek.input.postPeriodWakeup?.sleepMinutes).toBe(465);
      expect(builtWeek.input.postPeriodWakeup?.hrvMs).toBe(61);
      expect(builtWeek.input.postPeriodWakeup?.restingHrBpm).toBe(52);
      expect(builtWeek.input.postPeriodWakeup?.waketimeClock).toBe('07:50');
      expect(builtWeek.input.postPeriodWakeup?.readiness.score).not.toBeNull();

      const weekAnalytics = ctx.healthCoach.getAnalytics('week', '2026-12-07', '30d');
      expect(weekAnalytics.postPeriodWakeup?.dateIso).toBe('2026-12-14');
      const wakeupEv = weekAnalytics.v2?.evidenceCatalog.byId['wakeup:2026-12-14'];
      expect(wakeupEv).toBeDefined();
      expect(wakeupEv?.title).toContain('2026-12-14');

      const digest = ctx.healthCoach.buildLlmPayload('week', '2026-12-07', {
        scope: 'overview',
        inputMode: 'digest',
      });
      const digestPayload = digest.payload as { postPeriodWakeup?: { sleepMinutes?: number } };
      expect(digestPayload.postPeriodWakeup?.sleepMinutes).toBe(465);

      const verification = verifyCoachOutputV2({
        output: JSON.parse(
          buildValidCoachJson('wakeup:2026-12-14', {
            resumen:
              'La semana 2026-12-07 cerró y despertaste el 2026-12-14 tras 7 h 45 min (465 min) con HRV de 61 ms y FC reposo de 52 ppm.',
            logros: [
              {
                texto: 'Buena recuperación nocturna de 465 min y 61 ms de HRV.',
                metricas: ['sleepMinutes', 'hrvMs'],
                evidenceRefs: ['wakeup:2026-12-14'],
              },
            ],
            comparativa: [],
          })
        ) as CoachOutputDTO,
        evidenceById: weekAnalytics.v2!.evidenceCatalog.byId,
        groundingData: digest.payload,
      });
      expect(verification.passed).toBe(true);
      expect(verification.unmatchedNumbers).toEqual([]);
      expect(verification.invalidEvidenceRefs).toEqual([]);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('triggers automatic reports on first wakeup, respects fallback time without sleep, and notifies ntfy only on automatic runs', async () => {
    const ntfyCalls: Array<{
      url: string;
      auth: string | null;
      body: Record<string, unknown>;
    }> = [];
    let llmCalls = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://ntfy.example.com')) {
        const headers = new Headers(init?.headers);
        ntfyCalls.push({
          url,
          auth: headers.get('authorization'),
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({ id: 'msg_1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      llmCalls += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ content: string }>;
        response_format?: { json_schema?: { name?: string } };
      };
      const schemaName = body.response_format?.json_schema?.name ?? '';
      if (!schemaName) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Sin consultas adicionales.' } }],
            usage: { prompt_tokens: 20, completion_tokens: 10 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const rawMessages = JSON.stringify(body.messages ?? []);
      const rangeStart = rawMessages.match(/"rangeStart":"(\d{4}-\d{2}-\d{2})"/)?.[1] ?? '2026-12-10';
      const period = rawMessages.match(/"period":"(day|week|month)"/)?.[1] ?? 'day';
      const refId =
        period === 'week'
          ? `day:${shiftDateIso(rangeStart, 6)}`
          : `day:${rangeStart}`;

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: buildValidCoachJson(refId, {
                  titular: `Resumen ${period} ${rangeStart}`,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 40, completion_tokens: 40 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createTestContext(mockFetch);
    try {
      ctx.settings.update({
        coachEnabled: true,
        coachAutoNightly: true,
        coachFallbackTime: '11:30',
        ntfyEnabled: true,
        ntfyBaseUrl: 'https://ntfy.example.com',
        ntfyTopic: 'petao-test',
        ntfyToken: 'tk_secreto_123',
        ntfyClickUrl: 'https://petao.example.com/coach',
      });

      // Seed days up to 2026-12-10 (no sleep yet on 2026-12-11)
      seedDays(ctx, '2026-12-10', 14);

      // 1. Too early (< 05:00 local)
      const early = await ctx.healthCoach.checkWakeupAndRun(new Date('2026-12-11T03:30:00+01:00'));
      expect(early).toEqual({ triggered: false, reason: 'too_early', processed: 0 });

      // 2. Morning 07:30 without sleep -> waiting_wakeup
      const waiting = await ctx.healthCoach.checkWakeupAndRun(new Date('2026-12-11T07:30:00+01:00'));
      expect(waiting).toEqual({ triggered: false, reason: 'waiting_wakeup', processed: 0 });

      // 3. Short nap (< 90 min) does not count as wakeup
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-11',
          sleepMinutes: 45,
          sleepEndAt: '2026-12-11T07:35:00',
        },
        'google_health'
      );
      const stillWaiting = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-11T07:36:00+01:00')
      );
      expect(stillWaiting).toEqual({ triggered: false, reason: 'waiting_wakeup', processed: 0 });

      // 4. Valid wakeup sleep arrives on 2026-12-11 -> triggers daily morning report for 2026-12-11 + ntfy
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-11',
          sleepMinutes: 465,
          sleepStartAt: '2026-12-11T00:00:00',
          sleepEndAt: '2026-12-11T07:45:00',
          hrvMs: 60,
          restingHrBpm: 52,
        },
        'google_health'
      );
      const wakeupRes = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-11T07:50:00+01:00')
      );
      expect(wakeupRes).toEqual({ triggered: true, reason: 'wakeup', processed: 1 });
      expect(ntfyCalls).toHaveLength(1);
      expect(ntfyCalls[0]!.url).toBe('https://ntfy.example.com');
      expect(ntfyCalls[0]!.auth).toBe('Bearer tk_secreto_123');
      expect(ntfyCalls[0]!.body.topic).toBe('petao-test');
      expect(String(ntfyCalls[0]!.body.title)).toContain('Informe IA matinal (2026-12-11)');
      expect(String(ntfyCalls[0]!.body.message)).toContain('Despertar 2026-12-11: 7h 45m');
      expect(String(ntfyCalls[0]!.body.message)).toContain('Recomendaciones:');
      expect(ntfyCalls[0]!.body.click).toBe('https://petao.example.com/coach');

      const day11Run = ctx.dbCtx.sqlite
        .prepare(
          `SELECT edition, status FROM coach_runs WHERE period = 'day' AND range_start = '2026-12-11' AND is_primary = 1`
        )
        .get() as { edition: string; status: string };
      expect(day11Run).toEqual({ edition: 'morning', status: 'done' });

      // 5. Idempotent on subsequent ticks same day
      const callsBefore = llmCalls;
      const repeat = await ctx.healthCoach.checkWakeupAndRun(new Date('2026-12-11T08:15:00+01:00'));
      expect(repeat).toEqual({ triggered: false, reason: 'already_done', processed: 0 });
      expect(llmCalls).toBe(callsBefore);
      expect(ntfyCalls).toHaveLength(1);

      // 6. Fallback when no watch/sleep arrives on 2026-12-12 by 11:30
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-11',
          steps: 9100,
          activeMinutes: 48,
          sleepMinutes: 465,
          restingHrBpm: 52,
          hrvMs: 60,
        },
        'google_health'
      );
      const beforeFallback = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-12T11:15:00+01:00')
      );
      expect(beforeFallback).toEqual({ triggered: false, reason: 'waiting_wakeup', processed: 0 });

      const fallbackRes = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-12T11:30:00+01:00')
      );
      expect(fallbackRes).toEqual({ triggered: true, reason: 'fallback', processed: 1 });
      expect(ntfyCalls).toHaveLength(2);
      expect(String(ntfyCalls[1]!.body.title)).toContain('Informe IA matinal (2026-12-12)');

      // 7. Monday wakeup triggers BOTH day (2026-12-14, morning) and week (2026-12-07, final)
      seedDays(ctx, '2026-12-14', 3); // Includes 2026-12-14 (Monday) with sleep
      const mondayRes = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-14T08:00:00+01:00')
      );
      expect(mondayRes).toEqual({ triggered: true, reason: 'wakeup', processed: 2 });
      expect(ntfyCalls).toHaveLength(4);
      expect(String(ntfyCalls[2]!.body.title)).toContain('Informe IA matinal (2026-12-14)');
      expect(String(ntfyCalls[3]!.body.title)).toContain('Informe Semanal IA (2026-12-07');

      // 8. Manual generation via HTTP does NOT trigger ntfy
      const cookie = await loginCookie(ctx);
      const ntfyBeforeManual = ntfyCalls.length;
      const manualRes = await ctx.app.request('/api/health-coach/generate', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ period: 'day', rangeStart: '2026-12-08', force: true }),
      });
      expect(manualRes.status).toBe(200);
      expect(ntfyCalls).toHaveLength(ntfyBeforeManual);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('masks ntfy token in settings API, allows clearing it, and supports POST /api/settings/ntfy/test', async () => {
    const sentPayloads: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      sentPayloads.push({
        url: typeof input === 'string' ? input : input.toString(),
        auth: headers.get('authorization'),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ id: 'test_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const ctx = createTestContext(mockFetch);
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const putRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          coachFallbackTime: '11:45',
          ntfyEnabled: true,
          ntfyBaseUrl: 'https://ntfy.example.com/',
          ntfyTopic: '/petao-coach/',
          ntfyToken: 'tk_abc123456789',
          ntfyClickUrl: 'https://petao.example.com/coach',
        }),
      });
      expect(putRes.status).toBe(200);
      const updated = (await putRes.json()) as SettingsDTO;
      expect(updated.coachFallbackTime).toBe('11:45');
      expect(updated.ntfyEnabled).toBe(true);
      expect(updated.ntfyBaseUrl).toBe('https://ntfy.example.com');
      expect(updated.ntfyTopic).toBe('petao-coach');
      expect(updated.ntfyTokenConfigured).toBe(true);
      expect(updated.ntfyTokenMasked).toBe('tk_••••789');

      const testRes = await ctx.app.request('/api/settings/ntfy/test', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      expect(testRes.status).toBe(200);
      expect(sentPayloads).toHaveLength(1);
      expect(sentPayloads[0]!.url).toBe('https://ntfy.example.com');
      expect(sentPayloads[0]!.auth).toBe('Bearer tk_abc123456789');
      expect(sentPayloads[0]!.body.topic).toBe('petao-coach');
      expect(String(sentPayloads[0]!.body.title)).toContain('Prueba de ntfy');

      // Clear token
      const clearRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ ntfyToken: null }),
      });
      expect(clearRes.status).toBe(200);
      const cleared = (await clearRes.json()) as SettingsDTO;
      expect(cleared.ntfyTokenConfigured).toBe(false);
      expect(cleared.ntfyTokenMasked).toBe('');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('regenerates daily report on second wakeup (+30m up to 14:00) and after fallback, ignoring small deltas or afternoon naps', async () => {
    const ntfyCalls: Array<{ title: string; message: string }> = [];
    let llmCalls = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://ntfy.example.com')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { title?: string; message?: string };
        ntfyCalls.push({
          title: String(body.title ?? ''),
          message: String(body.message ?? ''),
        });
        return new Response(JSON.stringify({ id: `ntfy_${ntfyCalls.length}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      llmCalls += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ role: string; content: string }>;
      };
      const userMsg = body.messages?.find((m) => m.role === 'user')?.content ?? '';
      const periodMatch = userMsg.match(/"period"\s*:\s*"(day|week|month)"/);
      const period = (periodMatch?.[1] as 'day' | 'week' | 'month' | undefined) ?? 'day';
      const rangeMatch = userMsg.match(/"rangeStart"\s*:\s*"(\d{4}-\d{2}-\d{2})"/);
      const rangeStart = rangeMatch?.[1] ?? '2026-12-10';
      const refId =
        period === 'day' ? `day:${rangeStart}` : period === 'week' ? `week:${rangeStart}` : 'month:2026-12';

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content: buildValidCoachJson(refId, {
                  titular: `Resumen ${period} ${rangeStart}`,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 40, completion_tokens: 40 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createTestContext(mockFetch);
    try {
      ctx.settings.update({
        coachEnabled: true,
        coachAutoNightly: true,
        coachFallbackTime: '11:30',
        ntfyEnabled: true,
        ntfyBaseUrl: 'https://ntfy.example.com',
        ntfyTopic: 'petao-test',
      });

      seedDays(ctx, '2026-12-10', 14);

      // 1. First wakeup at 09:00 with 360 min sleep (6h 0m)
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-11',
          sleepMinutes: 360,
          sleepStartAt: '2026-12-11T03:00:00',
          sleepEndAt: '2026-12-11T09:00:00',
          hrvMs: 56,
          restingHrBpm: 54,
        },
        'google_health'
      );
      const firstWakeup = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-11T09:10:00+01:00')
      );
      expect(firstWakeup).toEqual({ triggered: true, reason: 'wakeup', processed: 1 });
      expect(ntfyCalls).toHaveLength(1);
      expect(ntfyCalls[0]!.title).not.toContain('(actualizado)');
      expect(ntfyCalls[0]!.message).toContain('Despertar 2026-12-11: 6h 0m');

      // 2. Small adjustment (+15 min -> 375 min) does NOT regenerate
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-11',
          sleepMinutes: 375,
          sleepEndAt: '2026-12-11T09:15:00',
        },
        'google_health'
      );
      const smallDelta = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-11T09:30:00+01:00')
      );
      expect(smallDelta).toEqual({ triggered: false, reason: 'already_done', processed: 0 });
      expect(ntfyCalls).toHaveLength(1);

      // 3. Second wakeup at 12:00 with 540 min total (+180 min vs 360) DOES regenerate
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-11',
          sleepMinutes: 540,
          sleepStartAt: '2026-12-11T03:00:00',
          sleepEndAt: '2026-12-11T12:00:00',
          hrvMs: 62,
          restingHrBpm: 51,
        },
        'google_health'
      );
      const secondWakeup = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-11T12:10:00+01:00')
      );
      expect(secondWakeup).toEqual({ triggered: true, reason: 'wakeup_update', processed: 1 });
      expect(ntfyCalls).toHaveLength(2);
      expect(ntfyCalls[1]!.title).toContain('Informe IA matinal (2026-12-11) (actualizado)');
      expect(ntfyCalls[1]!.message).toContain('Despertar 2026-12-11: 9h 0m');

      // 4. Subsequent tick after regeneration is idempotent
      const callsBeforeRepeat = llmCalls;
      const afterSecond = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-11T12:30:00+01:00')
      );
      expect(afterSecond).toEqual({ triggered: false, reason: 'already_done', processed: 0 });
      expect(llmCalls).toBe(callsBeforeRepeat);

      // 5. Afternoon nap (+60 min) AFTER 14:00 does NOT regenerate
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-11',
          sleepMinutes: 600,
        },
        'google_health'
      );
      const afternoonNap = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-11T16:10:00+01:00')
      );
      expect(afternoonNap).toEqual({ triggered: false, reason: 'already_done', processed: 0 });
      expect(ntfyCalls).toHaveLength(2);

      // 6. Fallback generated at 11:30 without sleep -> regenerates when sleep arrives at 12:30
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-11',
          steps: 9100,
          activeMinutes: 48,
        },
        'google_health'
      );
      const fallbackRes = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-12T11:30:00+01:00')
      );
      expect(fallbackRes).toEqual({ triggered: true, reason: 'fallback', processed: 1 });
      expect(ntfyCalls).toHaveLength(3);
      expect(ntfyCalls[2]!.title).not.toContain('(actualizado)');

      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: '2026-12-12',
          sleepMinutes: 420,
          sleepStartAt: '2026-12-12T05:00:00',
          sleepEndAt: '2026-12-12T12:20:00',
          hrvMs: 58,
          restingHrBpm: 53,
        },
        'google_health'
      );
      const lateWakeupRes = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-12T12:30:00+01:00')
      );
      expect(lateWakeupRes).toEqual({ triggered: true, reason: 'wakeup_update', processed: 1 });
      expect(ntfyCalls).toHaveLength(4);
      expect(ntfyCalls[3]!.title).toContain('Informe IA matinal (2026-12-12) (actualizado)');
      expect(ntfyCalls[3]!.message).toContain('Despertar 2026-12-12: 7h 0m');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('validates ntfy URLs/topics/tokens/clickUrl, maps POST /api/settings/ntfy/test 400/502 and covers notifyCoachRunCompleted edges', async () => {
    const requests: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    let forceStatus = 200;
    let forceText = 'ok';
    let throwNetwork = false;

    const mockFetch: typeof fetch = async (input, init) => {
      if (throwNetwork) {
        throw new TypeError('connect ECONNREFUSED');
      }
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requests.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(forceText, { status: forceStatus });
    };

    const ctx = createTestContext(mockFetch);
    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      ctx.settings.update({
        ntfyEnabled: true,
        ntfyBaseUrl: 'https://ntfy.example.com',
        ntfyTopic: 'petao-coach',
        ntfyToken: 'tk_secret_123',
        ntfyClickUrl: 'https://petao.example.com/coach',
      });

      const ntfy = new NtfyService(ctx.settings, mockFetch);

      // URL inválida y protocolo no HTTP
      await expect(
        ntfy.send({ title: 'T', message: 'M', baseUrlOverride: 'not-a-valid-url' })
      ).rejects.toThrow('La URL del servidor ntfy no es válida');

      await expect(
        ntfy.send({ title: 'T', message: 'M', baseUrlOverride: 'ftp://ntfy.example.com' })
      ).rejects.toThrow('La URL de ntfy debe usar http:// o https://');

      // Topic vacío vía '///' y vía setRaw('')
      await expect(ntfy.send({ title: 'T', message: 'M', topicOverride: '///' })).rejects.toThrow(
        'Falta configurar el topic de ntfy'
      );
      ctx.settings.setRaw(SETTING_KEYS.NTFY_TOPIC, '');
      await expect(ntfy.send({ title: 'T', message: 'M' })).rejects.toThrow(
        'Falta configurar el topic de ntfy'
      );
      ctx.settings.setRaw(SETTING_KEYS.NTFY_TOPIC, 'petao-coach');

      // tokenOverride: null omite Authorization; clickUrl inválido/no HTTP omite click y actions
      await ntfy.send({
        title: 'Sin token',
        message: 'Cuerpo',
        tokenOverride: null,
        clickUrl: 'javascript:alert(1)',
      });
      expect(requests[0]?.headers.Authorization).toBeUndefined();
      expect(requests[0]?.body.click).toBeUndefined();
      expect(requests[0]?.body.actions).toBeUndefined();

      await ntfy.send({
        title: 'Click malformado',
        message: 'Cuerpo',
        clickUrl: 'no-url',
      });
      expect(requests[1]?.headers.Authorization).toBe('Bearer tk_secret_123');
      expect(requests[1]?.body.click).toBeUndefined();

      // Error HTTP 500 de ntfy
      forceStatus = 500;
      forceText = 'Upstream Ntfy Boom';
      await expect(ntfy.send({ title: 'Fail', message: 'M' })).rejects.toThrow(
        'Error ntfy (HTTP 500): Upstream Ntfy Boom'
      );
      forceStatus = 200;

      // POST /api/settings/ntfy/test -> 400 configuración inválida y 502 error upstream
      const cookie = await loginCookie(ctx);
      const authHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };

      const badUrlRes = await ctx.app.request('/api/settings/ntfy/test', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ ntfyBaseUrl: 'ftp://bad.example.com' }),
      });
      expect(badUrlRes.status).toBe(400);

      const badTopicRes = await ctx.app.request('/api/settings/ntfy/test', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ ntfyTopic: '///' }),
      });
      expect(badTopicRes.status).toBe(400);

      forceStatus = 503;
      forceText = 'Service Unavailable';
      const upstreamErrRes = await ctx.app.request('/api/settings/ntfy/test', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({}),
      });
      expect(upstreamErrRes.status).toBe(502);
      forceStatus = 200;

      // notifyCoachRunCompleted: disabled, status !== done, input = null, periodo mensual y fallo de red
      const baseRun: CoachRunDetailDTO = {
        id: 1,
        period: 'month',
        rangeStart: '2026-12-01',
        rangeEnd: '2026-12-31',
        scope: 'overview',
        status: 'done',
        strategy: 'v2_investigator',
        model: 'test-model',
        models: { specialist: 'test-model', synth: 'test-model', critic: 'test-model' },
        readiness: null,
        metrics: null,
        isPrimary: true,
        error: null,
        inputHash: null,
        input: null,
        output: JSON.parse(buildValidCoachJson('month:2026-12')) as CoachOutputDTO,
        externalText: null,
        rating: null,
        ratingNote: null,
        verification: null,
        steps: [],
        attempts: 1,
        createdAt: 1700000000,
        updatedAt: 1700000002,
      };

      ctx.settings.update({ ntfyEnabled: false });
      expect(await ntfy.notifyCoachRunCompleted(baseRun)).toBe(false);

      ctx.settings.update({ ntfyEnabled: true });
      expect(await ntfy.notifyCoachRunCompleted({ ...baseRun, status: 'error' })).toBe(false);

      const reqsBeforeMonth = requests.length;
      expect(await ntfy.notifyCoachRunCompleted(baseRun)).toBe(true);
      expect(requests.length).toBe(reqsBeforeMonth + 1);
      expect(requests.at(-1)?.body.title).toContain('Informe Mensual IA (2026-12):');
      expect(String(requests.at(-1)?.body.message)).not.toContain('Despertar ');

      throwNetwork = true;
      expect(await ntfy.notifyCoachRunCompleted(baseRun)).toBe(false);
      expect(consoleErrSpy).toHaveBeenCalled();
    } finally {
      consoleErrSpy.mockRestore();
      ctx.dbCtx.close();
    }
  });

  it('skips empty periods with reason no_data and runs when workouts or check-ins exist without health logs', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/v1/chat/completions')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    titular: 'Sesión completada sin biometría',
                    resumen: 'Entrenamiento registrado correctamente.',
                    logros: [],
                    alertas: [],
                    comparativa: [],
                    diagnostico_cruzado: [],
                    sugerencias: [{ texto: 'Mantén la constancia en el siguiente entreno.' }],
                    hipotesis_nuevas: [],
                    hipotesis_revisadas: [],
                    hipotesis_ejecutables: [],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 50 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200 });
    };

    const ctx = createTestContext(mockFetch);
    try {
      ctx.settings.update({
        coachEnabled: true,
        coachAutoNightly: true,
        coachFallbackTime: '11:30',
        llmBaseUrl: 'http://localhost:1234/v1',
        coachModelSynth: 'test-model',
      });

      // 1. No health logs, workouts, body metrics or check-ins -> returns no_data at fallback time
      const emptyRes = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-12T11:35:00+01:00')
      );
      expect(emptyRes).toEqual({ triggered: false, reason: 'no_data', processed: 0 });

      // 2. With a daily check-in on 2026-12-11 (no health logs) -> runs fallback analysis
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO daily_checkins (date_iso, energy_score, stress_score, tags_json, discomforts_json, created_at, updated_at)
           VALUES ('2026-12-11', 4, 2, '[]', '{}', 1700000000, 1700000000)`
        )
        .run();

      const checkinRes = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-12T11:40:00+01:00')
      );
      expect(checkinRes).toEqual({ triggered: true, reason: 'fallback', processed: 1 });
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('generates morning report on wakeup day and evening close replaces it in-place as final', async () => {
    const ntfyCalls: Array<{ body: Record<string, unknown> }> = [];
    const llmSystemPrompts: string[] = [];
    const llmUserPrompts: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://ntfy.example.com')) {
        ntfyCalls.push({
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({ id: 'msg_evening' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ role: string; content: string }>;
        response_format?: { json_schema?: { name?: string } };
      };
      const schemaName = body.response_format?.json_schema?.name ?? '';
      if (!schemaName) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Sin consultas adicionales.' } }],
            usage: { prompt_tokens: 15, completion_tokens: 8 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const sysMsg = body.messages?.find((m) => m.role === 'system')?.content ?? '';
      const lastUserMsg =
        [...(body.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ?? '';
      llmSystemPrompts.push(sysMsg);
      llmUserPrompts.push(lastUserMsg);

      const rawMessages = JSON.stringify(body.messages ?? []);
      const rangeStart = rawMessages.match(/"rangeStart":"(\d{4}-\d{2}-\d{2})"/)?.[1] ?? '2026-12-10';
      const refId = `day:${rangeStart}`;

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: buildValidCoachJson(refId, {
                  titular: `Resumen ${rangeStart}`,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 40, completion_tokens: 40 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createTestContext(mockFetch);
    try {
      const cookie = await loginCookie(ctx);

      // Default settings expose coachEveningEnabled=true and coachEveningTime='21:00'
      const getSettingsRes = await ctx.app.request('/api/settings', {
        headers: { Cookie: cookie },
      });
      expect(getSettingsRes.status).toBe(200);
      const initialSettings = (await getSettingsRes.json()) as SettingsDTO;
      expect(initialSettings.coachEveningEnabled).toBe(true);
      expect(initialSettings.coachEveningTime).toBe('21:00');

      // Update settings via API and verify persistence
      const patchRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          coachEnabled: true,
          coachAutoNightly: true,
          coachFallbackTime: '11:30',
          coachEveningEnabled: false,
          coachEveningTime: '22:30',
          ntfyEnabled: true,
          ntfyBaseUrl: 'https://ntfy.example.com',
          ntfyTopic: 'petao-test',
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as SettingsDTO;
      expect(patched.coachEveningEnabled).toBe(false);
      expect(patched.coachEveningTime).toBe('22:30');

      seedDays(ctx, '2026-12-10', 10);

      // 1. Morning wakeup on 2026-12-10 creates edition='morning' on 2026-12-10
      const morningRes = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-10T07:30:00+01:00')
      );
      expect(morningRes).toEqual({ triggered: true, reason: 'wakeup', processed: 1 });
      expect(llmSystemPrompts[0]).toContain('Edición matinal provisional');
      expect(llmUserPrompts[0]).toContain('para **hoy**');
      expect(ntfyCalls).toHaveLength(1);
      expect(String(ntfyCalls[0]?.body.title)).toContain('Informe IA matinal (2026-12-10)');

      const morningRow = ctx.dbCtx.sqlite
        .prepare(
          `SELECT id, edition, status FROM coach_runs WHERE period = 'day' AND range_start = '2026-12-10' AND is_primary = 1`
        )
        .get() as { id: number; edition: string; status: string };
      expect(morningRow).toEqual({ id: morningRow.id, edition: 'morning', status: 'done' });

      // Disabled -> returns disabled
      const disabledRes = await ctx.healthCoach.checkEveningAndRun(
        new Date('2026-12-10T22:35:00+01:00')
      );
      expect(disabledRes).toEqual({ triggered: false, reason: 'disabled', processed: 0 });

      // Re-enable with 22:30 -> at 21:02 returns too_early
      ctx.settings.update({ coachEveningEnabled: true, coachEveningTime: '22:30' });
      const customTooEarly = await ctx.healthCoach.checkEveningAndRun(
        new Date('2026-12-10T21:02:00+01:00')
      );
      expect(customTooEarly).toEqual({ triggered: false, reason: 'too_early', processed: 0 });

      // Set back to 21:00: 20:50 is too_early, 21:02 replaces morning in-place as edition='final'
      ctx.settings.update({ coachEveningTime: '21:00' });
      const tooEarly = await ctx.healthCoach.checkEveningAndRun(
        new Date('2026-12-10T20:50:00+01:00')
      );
      expect(tooEarly).toEqual({ triggered: false, reason: 'too_early', processed: 0 });

      const eveningRunRes = await ctx.healthCoach.checkEveningAndRun(
        new Date('2026-12-10T21:02:00+01:00')
      );
      expect(eveningRunRes).toEqual({ triggered: true, reason: 'evening', processed: 1 });

      const replacedRows = ctx.dbCtx.sqlite
        .prepare(
          `SELECT id, edition, status FROM coach_runs WHERE period = 'day' AND range_start = '2026-12-10' AND is_primary = 1`
        )
        .all() as Array<{ id: number; edition: string; status: string }>;
      expect(replacedRows).toHaveLength(1);
      expect(replacedRows[0]?.id).toBe(morningRow.id);
      expect(replacedRows[0]?.edition).toBe('final');
      expect(replacedRows[0]?.status).toBe('done');

      // ntfy title uses "Informe IA nocturno (2026-12-10)"
      expect(ntfyCalls).toHaveLength(2);
      expect(String(ntfyCalls[1]?.body.title)).toContain('Informe IA nocturno (2026-12-10)');
      expect(llmSystemPrompts[1]).toContain('Escala DIARIA (cierre del día)');
      expect(llmSystemPrompts[1]).not.toContain('Edición matinal provisional');

      // Second pass on the same evening returns already_done
      const dupRes = await ctx.healthCoach.checkEveningAndRun(
        new Date('2026-12-10T21:17:00+01:00')
      );
      expect(dupRes).toEqual({ triggered: false, reason: 'already_done', processed: 0 });

      // Wakeup check later that night MUST NOT overwrite the final evening close
      const nightWakeup = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-10T21:30:00+01:00')
      );
      expect(nightWakeup).toEqual({ triggered: false, reason: 'already_done', processed: 0 });
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('does not hijack pending evening close from wakeup check and retries evening close cleanly', async () => {
    let failLlm = true;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (failLlm) {
        throw new TypeError('fetch failed: ECONNREFUSED');
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ content: string }>;
        response_format?: { json_schema?: { name?: string } };
      };
      if (!body.response_format?.json_schema?.name) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Sin consultas adicionales.' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  titular: 'Sesión registrada sin reloj',
                  resumen: 'Entrenamiento completado hoy.',
                  logros: [],
                  alertas: [],
                  comparativa: [],
                  diagnostico_cruzado: [],
                  sugerencias: [{ texto: 'Descansa bien esta noche.' }],
                  hipotesis_nuevas: [],
                  hipotesis_revisadas: [],
                  hipotesis_ejecutables: [],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 20 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createTestContext(mockFetch);
    try {
      ctx.settings.update({
        coachEnabled: true,
        coachAutoNightly: true,
        coachFallbackTime: '11:30',
        coachEveningEnabled: true,
        coachEveningTime: '21:00',
      });

      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO daily_checkins (date_iso, energy_score, stress_score, tags_json, discomforts_json, created_at, updated_at)
           VALUES ('2026-12-15', 4, 2, '[]', '{}', 1700000000, 1700000000)`
        )
        .run();

      // 1. Evening close fails due to unreachable LM Studio -> stays pending with edition='final'
      const failedEvening = await ctx.healthCoach.checkEveningAndRun(
        new Date('2026-12-15T21:02:00+01:00')
      );
      expect(failedEvening).toEqual({ triggered: true, reason: 'evening', processed: 1 });

      const pendingRow = ctx.dbCtx.sqlite
        .prepare(
          `SELECT id, edition, status FROM coach_runs WHERE period = 'day' AND range_start = '2026-12-15' AND is_primary = 1`
        )
        .get() as { id: number; edition: string; status: string };
      expect(pendingRow.edition).toBe('final');
      expect(pendingRow.status).toBe('pending');

      // 2. Wakeup check later that same evening MUST NOT hijack the pending final run as edition='morning'
      failLlm = false;
      const sameDayWakeupCheck = await ctx.healthCoach.checkWakeupAndRun(
        new Date('2026-12-15T21:17:00+01:00')
      );
      expect(sameDayWakeupCheck).toEqual({ triggered: false, reason: 'already_done', processed: 0 });
      const stillPending = ctx.dbCtx.sqlite
        .prepare(
          `SELECT edition, status FROM coach_runs WHERE period = 'day' AND range_start = '2026-12-15' AND is_primary = 1`
        )
        .get() as { edition: string; status: string };
      expect(stillPending).toEqual({ edition: 'final', status: 'pending' });

      // 3. Evening retry succeeds and keeps edition='final'
      const retriedEvening = await ctx.healthCoach.checkEveningAndRun(
        new Date('2026-12-15T21:17:00+01:00')
      );
      expect(retriedEvening).toEqual({ triggered: true, reason: 'evening', processed: 1 });
      const doneEveningRow = ctx.dbCtx.sqlite
        .prepare(
          `SELECT id, edition, status FROM coach_runs WHERE period = 'day' AND range_start = '2026-12-15' AND is_primary = 1`
        )
        .get() as { id: number; edition: string; status: string };
      expect(doneEveningRow.id).toBe(pendingRow.id);
      expect(doneEveningRow.edition).toBe('final');
      expect(doneEveningRow.status).toBe('done');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('migrates legacy coach_runs table without edition column idempotently defaulting rows to final', () => {
    const db = new Database(':memory:');
    try {
      db.exec(`
        CREATE TABLE coach_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          period TEXT NOT NULL,
          range_start TEXT NOT NULL,
          range_end TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'overview',
          strategy TEXT NOT NULL,
          models_json TEXT NOT NULL,
          status TEXT NOT NULL,
          is_primary INTEGER NOT NULL DEFAULT 1,
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO coach_runs (period, range_start, range_end, strategy, models_json, status, created_at, updated_at)
        VALUES ('day', '2026-12-10', '2026-12-10', 'investigator-v2', '{}', 'done', 1700000000, 1700000000);
      `);

      ensureCoachRunEditionColumn(db);
      ensureCoachRunEditionColumn(db);

      const cols = (db.prepare('PRAGMA table_info(coach_runs)').all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      expect(cols).toContain('edition');

      const row = db.prepare('SELECT edition FROM coach_runs WHERE id = 1').get() as {
        edition: string;
      };
      expect(row.edition).toBe('final');
    } finally {
      db.close();
    }
  });

  it('evening no machaca final manual, limpia rating al pasar de morning a final y preserva morning si falla el cierre', async () => {
    let failMode = false;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/v1/chat/completions')) {
        if (failMode) {
          return new Response('LLM caído', { status: 503 });
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    titular: 'Informe completo validado',
                    resumen: 'Resumen válido para verificar ciclo completo.',
                    logros: [],
                    alertas: [],
                    comparativa: [],
                    diagnostico_cruzado: [],
                    sugerencias: [{ texto: 'Sigue el plan semanal.' }],
                    hipotesis_nuevas: [],
                    hipotesis_revisadas: [],
                    hipotesis_ejecutables: [],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 40, completion_tokens: 20 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200 });
    };

    const ctx = createTestContext(mockFetch);
    try {
      ctx.settings.update({
        coachEnabled: true,
        coachAutoNightly: true,
        coachEveningEnabled: true,
        coachEveningTime: '21:00',
        coachFallbackTime: '11:30',
        llmBaseUrl: 'http://localhost:1234/v1',
        coachModelSynth: 'test-model',
      });
      seedDays(ctx, '2026-12-14', 10);

      // 1. Manual 'final' en 2026-12-13 -> checkEveningAndRun NO debe sobrescribirlo
      await ctx.healthCoach.generate('day', '2026-12-13', { edition: 'final' });
      const eveningSkip = await ctx.healthCoach.checkEveningAndRun(
        new Date('2026-12-13T21:15:00+01:00')
      );
      expect(eveningSkip).toEqual({ triggered: false, reason: 'already_done', processed: 0 });
      const day13 = ctx.dbCtx.sqlite
        .prepare(`SELECT edition FROM coach_runs WHERE period = 'day' AND range_start = '2026-12-13' AND is_primary = 1`)
        .get() as { edition: string };
      expect(day13.edition).toBe('final');

      // 2. Morning en 2026-12-14 con rating = 1 -> si falla el cierre nocturno, preserva morning e incrementa attempts
      await ctx.healthCoach.generate('day', '2026-12-14', { edition: 'morning' });
      const mRow = ctx.dbCtx.sqlite
        .prepare(`SELECT id, attempts FROM coach_runs WHERE period = 'day' AND range_start = '2026-12-14' AND is_primary = 1`)
        .get() as { id: number; attempts: number };
      ctx.dbCtx.sqlite
        .prepare(`UPDATE coach_runs SET rating = 1, rating_note = 'ok' WHERE id = ?`)
        .run(mRow.id);

      failMode = true;
      await expect(
        ctx.healthCoach.checkEveningAndRun(new Date('2026-12-14T21:10:00+01:00'))
      ).rejects.toThrow();
      const afterFail = ctx.dbCtx.sqlite
        .prepare(`SELECT edition, status, attempts, rating, rating_note FROM coach_runs WHERE id = ?`)
        .get(mRow.id) as { edition: string; status: string; attempts: number; rating: number | null; rating_note: string | null };
      expect(afterFail.edition).toBe('morning');
      expect(afterFail.status).toBe('done');
      expect(afterFail.attempts).toBe(mRow.attempts + 1);
      expect(afterFail.rating).toBe(1);
      expect(afterFail.rating_note).toBe('ok');

      // Si llega al tope MAX_PENDING_ATTEMPTS (6), no entra en bucle
      ctx.dbCtx.sqlite
        .prepare(`UPDATE coach_runs SET attempts = 6 WHERE id = ?`)
        .run(mRow.id);
      const cappedSkip = await ctx.healthCoach.checkEveningAndRun(
        new Date('2026-12-14T21:25:00+01:00')
      );
      expect(cappedSkip).toEqual({ triggered: false, reason: 'already_done', processed: 0 });

      // Al recuperarse el LLM y forzar cierre, pasa a 'final' y limpia rating/rating_note
      failMode = false;
      await ctx.healthCoach.generate('day', '2026-12-14', { edition: 'final', force: true });
      const finalRow = ctx.dbCtx.sqlite
        .prepare(`SELECT edition, rating, rating_note FROM coach_runs WHERE id = ?`)
        .get(mRow.id) as { edition: string; rating: number | null; rating_note: string | null };
      expect(finalRow.edition).toBe('final');
      expect(finalRow.rating).toBeNull();
      expect(finalRow.rating_note).toBeNull();
    } finally {
      ctx.dbCtx.close();
    }
  });
});
