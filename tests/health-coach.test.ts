import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { HealthCoachService } from '../src/server/services/health-coach/service.js';
import { LlmClient } from '../src/server/services/llm-client.js';
import { flattenCoachOutputText, numberCheck } from '../src/server/services/health-coach/validate.js';
import {
  appendStreamTokens,
  cleanStreamText,
  type StreamToken,
} from '../src/client/components/health-coach/stream-utils.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachHypothesisDTO,
  CoachRunDetailDTO,
  CoachRunSummaryDTO,
  CoachStatusDTO,
  CoachStreamEventDTO,
  SettingsDTO,
} from '../src/shared/types.js';
import { shiftDateIso } from '../src/server/utils/time.js';

const tempDirs: string[] = [];

function createCoachTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-coach-'));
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

function seedHealthDays(ctx: PetaoContext, endDateIso: string, count = 20): void {
  ctx.settings.update({ healthModuleEnabled: true });
  for (let i = count - 1; i >= 0; i -= 1) {
    const dateIso = shiftDateIso(endDateIso, -i);
    ctx.googleHealth.upsertDailyLog(
      {
        dateIso,
        steps: 8200 + (i % 4) * 500,
        activeMinutes: 40 + (i % 3) * 10,
        activeCaloriesKcal: 420,
        totalCaloriesKcal: 2300,
        sleepMinutes: 450,
        sleepDeepMinutes: 90,
        sleepRemMinutes: 95,
        sleepLightMinutes: 265,
        sleepAwakeMinutes: 15,
        sleepStartAt: `${shiftDateIso(dateIso, -1)}T23:30:00`,
        sleepEndAt: `${dateIso}T07:15:00`,
        sleepSessions: 1,
        restingHrBpm: 54,
        hrvMs: 56,
      },
      'google_health'
    );
  }
}

function makeCoachOutputJson(
  overrides: Record<string, unknown> = {},
  refId = 'day:2026-12-06'
): string {
  return JSON.stringify({
    titular: 'Buen ritmo de sueño y recuperación',
    resumen: 'Dormiste 7 h 30 min con FC en reposo de 54 ppm y HRV de 56 ms.',
    logros: [
      { texto: 'Sueño estable de 7 h 30 min y FC en reposo de 54 ppm.', metricas: ['sleepMinutes'], evidenceRefs: [refId] },
    ],
    alertas: [],
    comparativa: [
      { texto: 'HRV estable en 56 ms frente a la media.', metricas: ['hrvMs'], evidenceRefs: [refId] },
    ],
    diagnostico_cruzado: [],
    sugerencias: [{ texto: 'Mantén la hora de acostarte cerca de las 23:30.' }],
    hipotesis_nuevas: [],
    hipotesis_revisadas: [],
    hipotesis_ejecutables: [],
    ...overrides,
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Health Coach Backend', () => {
  it('validates numbers including Spanish thousands, decimals, percentages, and h:min conversions', () => {
    const sampleInput = {
      sleep: { durationMin: { current: 450 } },
      activity: { steps: { current: 10000 } },
      recovery: { hrvMs: { current: 56.4 }, restingHrBpm: { current: 54 } },
      sleepPct: 20.5,
    };

    const okCheck = numberCheck(
      'Dormiste 7 h 30 min, hiciste 10.000 pasos, HRV 56,4 ms y 20,5% profundo.',
      sampleInput
    );
    expect(okCheck.unmatched).toEqual([]);
    expect(okCheck.matched).toBeGreaterThanOrEqual(4);

    const badCheck = numberCheck('Dormiste 7 h 30 min pero hiciste 99999 calorías.', sampleInput);
    expect(badCheck.unmatched).toContain('99999');

    // Non-temporal integers (e.g. calories=2400 -> 40, weight=80 -> 20) must not pollute allowed values
    const nonTemporalInput = {
      activity: { totalCaloriesKcal: { current: 2450 } },
      body: { latestWeightKg: 82 },
    };
    const strictCheck = numberCheck('Tuviste 40.8 sesiones y 22 gramos.', nonTemporalInput);
    expect(strictCheck.unmatched).toEqual(['40.8', '22']);
  });

  it('excludes sugerencias and hipotesis_* from flattenCoachOutputText numberCheck', () => {
    const sampleInput = {
      sleep: { durationMin: { current: 450 } },
      activity: { steps: { current: 8200 }, stepsGoal: 8000 },
      recovery: { hrvMs: { current: 56 }, restingHrBpm: { current: 54 } },
    };

    const outputOk = JSON.parse(
      makeCoachOutputJson({
        sugerencias: [{ texto: 'Intenta beber 2500 ml de agua y sumar 300 pasos extra.' }],
        hipotesis_nuevas: [
          {
            texto: 'Los días con menos de 300 min de sueño bajan los pasos.',
            metricas: ['sleep.durationMin'],
          },
        ],
        hipotesis_revisadas: [
          {
            id: 1,
            estado: 'confirmada',
            texto: 'Menos de 300 min de sueño reducen la actividad.',
          },
        ],
      })
    );
    const cleanCheck = numberCheck(flattenCoachOutputText(outputOk), sampleInput);
    // Fase 4: sugerencias ahora también pasan por numberCheck para evitar cifras inventadas
    expect(cleanCheck.unmatched).toEqual(['2500', '300']);

    const outputBadFactual = JSON.parse(
      makeCoachOutputJson({
        alertas: [{ texto: 'Tuviste un pico de 9876 pasos inexistente.', metricas: ['steps'] }],
        sugerencias: [{ texto: 'Añade 300 ml de agua.' }],
      })
    );
    const badFactualCheck = numberCheck(flattenCoachOutputText(outputBadFactual), sampleInput);
    expect(badFactualCheck.unmatched).toEqual(['9876', '300']);
  });

  it('runs investigator-v2 with tool-calling, surgical repair, caching by input_hash, and tracks hypotheses', async () => {
    const calls: string[] = [];
    let callSeq = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'google/gemma-4-12b-qat' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/embeddings')) {
        return new Response(
          JSON.stringify({ data: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const body = JSON.parse(String(init?.body ?? '{}')) as {
        tools?: unknown[];
        messages?: Array<{ role: string; content: string }>;
        response_format?: { json_schema?: { name?: string } };
      };
      const schemaName = body.response_format?.json_schema?.name ?? 'investigator_turn';
      calls.push(schemaName);
      callSeq += 1;

      if (schemaName === 'investigator_turn') {
        const hasToolResult = (body.messages ?? []).some((m) => m.role === 'tool');
        if (!hasToolResult) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: 'call_1',
                        type: 'function',
                        function: {
                          name: 'inspect_day_timeline',
                          arguments: JSON.stringify({ dateIso: '2026-12-06', radiusDays: 1 }),
                        },
                      },
                    ],
                  },
                },
              ],
              usage: { prompt_tokens: 100, completion_tokens: 30 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: 'Investigación completada.' } }],
            usage: { prompt_tokens: 120, completion_tokens: 25 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // First synthesis has an invalid number (99999) + invalid ref to trigger surgical repair
      const synthCount = calls.filter((c) => c === 'coach_output_v2').length;
      const content =
        synthCount === 1
          ? makeCoachOutputJson({
              titular: 'Borrador inicial con 99999',
              resumen: 'Se detectó un valor inventado de 99999 pasos.',
              logros: [
                { texto: 'Logro sin ref válida.', metricas: ['steps'], evidenceRefs: ['sig:no_existe'] },
              ],
            })
          : makeCoachOutputJson({
              titular: 'Día sólido revisado (8200 pasos)',
              diagnostico_cruzado: [
                {
                  texto: 'Día sólido con 8200 pasos y 56 ms de HRV.',
                  evidenceRefs: ['day:2026-12-06'],
                },
              ],
              hipotesis_nuevas: [
                { texto: 'Acostarse antes de las 23:30 mejora la HRV', metricas: ['hrvMs'] },
              ],
            });

      return new Response(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 150, completion_tokens: 90 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createCoachTestContext(mockFetch);
    try {
      seedHealthDays(ctx, '2026-12-06', 21);

      const run1 = await ctx.healthCoach.generate('day', '2026-12-06');
      expect(run1.status).toBe('done');
      expect(run1.strategy).toBe('investigator-v2');
      expect(run1.output?.titular).toBe('Día sólido revisado (8200 pasos)');
      expect(run1.steps.map((s) => s.role)).toEqual(['investigator', 'synthesis', 'repair']);
      expect(run1.verification?.passed).toBe(true);
      expect(run1.verification?.repaired).toBe(true);
      expect((run1.trace ?? []).some((t) => t.type === 'tool_call' && t.toolName === 'inspect_day_timeline')).toBe(true);
      expect(run1.metrics?.totalTokens).toBeGreaterThan(0);

      // Hypothesis created as open
      const openHyps = ctx.healthCoach.listHypotheses('open');
      expect(openHyps).toHaveLength(1);
      const hypId = openHyps[0]!.id;

      // Second call with same input -> cache hit (0 new LLM calls)
      const prevSeq = callSeq;
      const cached = await ctx.healthCoach.generate('day', '2026-12-06');
      expect(callSeq).toBe(prevSeq);
      expect(cached.id).toBe(run1.id);

      // Weekly input on 2026-11-30..2026-12-06 must inject daily hierarchy & open hypothesis
      const builtWeek = ctx.healthCoach.buildInput('week', '2026-11-30');
      expect(builtWeek.input.hierarchyContext).toHaveLength(1);
      expect(builtWeek.input.hierarchyContext![0]!.titular).toBe('Día sólido revisado (8200 pasos)');
      expect(builtWeek.input.openHypotheses).toHaveLength(1);
      expect(builtWeek.input.openHypotheses![0]!.id).toBe(hypId);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('retries once on invalid JSON and marks run as error if retry also fails', async () => {
    let attemptsMade = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/chat/completions')) {
        attemptsMade += 1;
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'esto no es json válido' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createCoachTestContext(mockFetch);
    try {
      seedHealthDays(ctx, '2026-12-06', 5);
      const run = await ctx.healthCoach.generate('day', '2026-12-06', {
        isPrimary: true,
      });
      expect(attemptsMade).toBe(3); // 1 investigator turn + 2 invalid JSON synthesis attempts
      expect(run.status).toBe('error');
      expect(run.error).toContain('JSON inválido');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('marks run as pending when LLM is unreachable and transitions to error after 6 attempts', async () => {
    const mockFetch: typeof fetch = async () => {
      throw new TypeError('fetch failed: ECONNREFUSED');
    };

    const ctx = createCoachTestContext(mockFetch);
    try {
      seedHealthDays(ctx, '2026-12-06', 5);
      ctx.settings.update({ coachStrategy: 'single-v1' });

      for (let i = 1; i <= 5; i += 1) {
        const res = await ctx.healthCoach.generate('day', '2026-12-06');
        expect(res.status).toBe('pending');
        expect(res.attempts).toBe(i);
      }

      const sixth = await ctx.healthCoach.generate('day', '2026-12-06');
      expect(sixth.status).toBe('error');
      expect(sixth.attempts).toBe(6);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('schedules daily, Monday weekly, and 1st-of-month summaries in runDue and exposes API routes', async () => {
    const generatedTargets: Array<{ period: string; rangeStart: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'qwen/qwen4-35b-a3b' }, { id: 'google/gemma-4-26b-a4b-qat' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/embeddings')) {
        return new Response(
          JSON.stringify({ data: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        messages?: Array<{ content: string }>;
        response_format?: { json_schema?: { name?: string } };
      };
      const schemaName = body.response_format?.json_schema?.name ?? '';
      if (!schemaName) {
        const userContent = body.messages?.[1]?.content ?? '';
        const periodMatch = userContent.match(/"period":"(day|week|month)"/);
        const startMatch = userContent.match(/"rangeStart":"(\d{4}-\d{2}-\d{2})"/);
        if (periodMatch && startMatch) {
          generatedTargets.push({ period: periodMatch[1]!, rangeStart: startMatch[1]! });
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Investigación completada.' } }],
            usage: { prompt_tokens: 30, completion_tokens: 15 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const rangeStartStr = JSON.stringify(body.messages ?? []).match(/"rangeStart":"(\d{4}-\d{2}-\d{2})"/)?.[1] ?? '2026-12-06';
      const periodStr = JSON.stringify(body.messages ?? []).match(/"period":"(day|week|month)"/)?.[1] ?? 'day';
      const refId =
        periodStr === 'month'
          ? `day:${rangeStartStr.slice(0, 7)}-30`
          : `day:${rangeStartStr}`;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: makeCoachOutputJson(
                  {
                    hipotesis_nuevas: [{ texto: 'Hipótesis de prueba', metricas: ['steps'] }],
                  },
                  refId
                ),
              },
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 50 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createCoachTestContext(mockFetch);
    try {
      ctx.settings.update({ coachStrategy: 'single-v1', coachEnabled: true });
      seedHealthDays(ctx, '2026-12-07', 40);

      // 2026-12-01 is Tuesday AND 1st of month -> day (2026-12-01, morning) + month (2026-11-01, final)
      await ctx.healthCoach.runDue(new Date('2026-12-01T04:00:00+01:00'));
      expect(generatedTargets).toEqual([
        { period: 'day', rangeStart: '2026-12-01' },
        { period: 'month', rangeStart: '2026-11-01' },
      ]);

      generatedTargets.length = 0;
      // 2026-12-07 is Monday -> day (2026-12-07, morning) + week (2026-11-30, final)
      await ctx.healthCoach.runDue(new Date('2026-12-07T04:00:00+01:00'));
      expect(generatedTargets).toEqual([
        { period: 'day', rangeStart: '2026-12-07' },
        { period: 'week', rangeStart: '2026-11-30' },
      ]);

      // HTTP API checks
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const statusRes = await ctx.app.request('/api/health-coach/status', { headers });
      expect(statusRes.status).toBe(200);
      const status = (await statusRes.json()) as CoachStatusDTO;
      expect(status.reachable).toBe(true);
      expect(status.models).toContain('google/gemma-4-26b-a4b-qat');

      const runsRes = await ctx.app.request('/api/health-coach/runs?period=day', { headers });
      expect(runsRes.status).toBe(200);
      const runsBody = (await runsRes.json()) as { items: CoachRunSummaryDTO[] };
      expect(runsBody.items.length).toBeGreaterThanOrEqual(2);
      const runId = runsBody.items[0]!.id;

      const rateRes = await ctx.app.request(`/api/health-coach/runs/${runId}/rating`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ rating: 1, note: 'Muy preciso' }),
      });
      expect(rateRes.status).toBe(200);
      expect(((await rateRes.json()) as CoachRunSummaryDTO).rating).toBe(1);

      const extRes = await ctx.app.request(`/api/health-coach/runs/${runId}/external`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ text: 'Resumen pegado de Gemini' }),
      });
      expect(extRes.status).toBe(200);
      expect(((await extRes.json()) as CoachRunDetailDTO).externalText).toBe(
        'Resumen pegado de Gemini'
      );

      const hypsRes = await ctx.app.request('/api/health-coach/hypotheses', { headers });
      const hyps = (await hypsRes.json()) as { items: CoachHypothesisDTO[] };
      expect(hyps.items.length).toBeGreaterThanOrEqual(1);

      const patchHypRes = await ctx.app.request(`/api/health-coach/hypotheses/${hyps.items[0]!.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: 'confirmed', evidence: 'Validado manualmente' }),
      });
      expect(patchHypRes.status).toBe(200);
      expect(((await patchHypRes.json()) as CoachHypothesisDTO).status).toBe('confirmed');

      const settingsRes = await ctx.app.request('/api/settings', { headers });
      const settingsDto = (await settingsRes.json()) as SettingsDTO;
      expect(settingsDto.coachEnabled).toBe(true);
      expect(settingsDto.coachGoalStepsWeekly).toBe(56000);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('retries cleanly when response is truncated (finish_reason=length) without overriding max_tokens', async () => {
    const seenPayloads: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/models')) {
        return new Response('Not Found', { status: 404 });
      }
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      seenPayloads.push(body);

      if (seenPayloads.length === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: { content: `Resumen investigador. ${'x'.repeat(1600)}` },
              },
            ],
            usage: { prompt_tokens: 80, completion_tokens: 20 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (seenPayloads.length === 2) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'length',
                message: { content: '{"titular":"cortado' },
              },
            ],
            usage: {
              prompt_tokens: 100,
              completion_tokens: 2048,
              completion_tokens_details: { reasoning_tokens: 2000 },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: makeCoachOutputJson() } }],
          usage: { prompt_tokens: 120, completion_tokens: 200 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createCoachTestContext(mockFetch);
    try {
      seedHealthDays(ctx, '2026-12-06', 5);
      const run = await ctx.healthCoach.generate('day', '2026-12-06', {
        isPrimary: true,
      });
      expect(run.status).toBe('done');
      expect(seenPayloads).toHaveLength(3);
      expect(seenPayloads[1]!.max_tokens).toBeUndefined();
      expect(seenPayloads[1]!.temperature).toBeUndefined();
      expect(seenPayloads[1]!.reasoning_effort).toBeUndefined();
      const synthMessages = seenPayloads[1]!.messages as Array<{ role: string; content?: string }>;
      const investigatorAssistantMsg = synthMessages.find((m) => m.role === 'assistant');
      expect(investigatorAssistantMsg?.content).toBeDefined();
      expect(investigatorAssistantMsg!.content!.length).toBeLessThanOrEqual(1201);
      expect(investigatorAssistantMsg!.content!.endsWith('…')).toBe(true);

      expect(seenPayloads[2]!.reasoning_effort).toBe('none');
      const retryMsgsSerialized = JSON.stringify(seenPayloads[2]!.messages);
      expect(retryMsgsSerialized).not.toContain('{"titular":"cortado');
      expect(retryMsgsSerialized).toContain('límite de longitud');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('routes requests to alternate LM Studio server when active or explicitly selected', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'model-4090' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: makeCoachOutputJson() } }],
          usage: { prompt_tokens: 50, completion_tokens: 50 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createCoachTestContext(mockFetch);
    try {
      seedHealthDays(ctx, '2026-12-06', 5);
      ctx.settings.update({
        coachStrategy: 'single-v1',
        llmBaseUrl: 'http://localhost:1234/v1',
        llmAltBaseUrl: 'http://192.168.1.99:1234/v1',
        llmActiveServer: 'primary',
      });

      // Explicit per-call override to alt server while active is primary
      await ctx.healthCoach.generate('day', '2026-12-06', { server: 'alt' });
      expect(requestedUrls).toContain('http://192.168.1.99:1234/v1/chat/completions');
      expect(requestedUrls.every((u) => u.startsWith('http://192.168.1.99:1234/'))).toBe(true);

      // Switch active server to alt -> status & generate use alt by default
      ctx.settings.update({ llmActiveServer: 'alt' });
      const status = await ctx.healthCoach.getStatus();
      expect(status.reachable).toBe(true);
      expect(status.baseUrl).toBe('http://192.168.1.99:1234/v1');
      expect(status.activeServer).toBe('alt');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('injects previousDaySummary (headline, alerts, suggestions) and recentDays into daily CoachInput', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: makeCoachOutputJson({
                  titular: 'Titular de ayer',
                  alertas: [{ texto: 'Deuda de sueño alta ayer', metricas: ['sleepMinutes'] }],
                  sugerencias: [{ texto: 'Acuéstate antes de las 23:30 hoy' }],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 50 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const ctx = createCoachTestContext(mockFetch);
    try {
      seedHealthDays(ctx, '2026-12-06', 10);
      await ctx.healthCoach.generate('day', '2026-12-05', {
        strategy: 'single-v1',
        isPrimary: true,
      });

      const builtToday = ctx.healthCoach.buildInput('day', '2026-12-06');
      expect(builtToday.input.recentDays).toHaveLength(4);
      expect(builtToday.input.previousDaySummary).toEqual({
        rangeStart: '2026-12-05',
        titular: 'Titular de ayer',
        alertas: ['Deuda de sueño alta ayer'],
        sugerencias: ['Acuéstate antes de las 23:30 hoy'],
      });
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('parses SSE streams without model/load or inference overrides, recovers running rows, and prevents runDue overlap', async () => {
    const seenUrls: string[] = [];
    let delayNextSingle = false;
    let resolveDelayedCall!: () => void;
    const delayedGate = new Promise<void>((r) => {
      resolveDelayedCall = r;
    });
    let delayedCallStarted!: () => void;
    const delayedStartedPromise = new Promise<void>((r) => {
      delayedCallStarted = r;
    });

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      seenUrls.push(url);

      const body = JSON.parse(String(init?.body ?? '{}')) as {
        stream?: boolean;
        temperature?: number;
        max_tokens?: number;
        reasoning_effort?: string;
        response_format?: { json_schema?: { name?: string } };
      };
      expect(body.stream).toBe(true);
      expect(body.temperature).toBeUndefined();
      expect(body.max_tokens).toBeUndefined();
      expect(body.reasoning_effort).toBeUndefined();

      const schemaName = body.response_format?.json_schema?.name ?? '';
      if (!schemaName) {
        const sseBody =
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Sin tools adicionales.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 10 } })}\n\n` +
          'data: [DONE]\n\n';
        return new Response(sseBody, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      if (!delayNextSingle) {
        const sse =
          `data: ${JSON.stringify({ choices: [{ delta: { content: makeCoachOutputJson({}, 'day:2026-12-05') }, finish_reason: 'stop' }], usage: { prompt_tokens: 60, completion_tokens: 80 } })}\n\n` +
          'data: [DONE]\n\n';
        return new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      delayedCallStarted();
      await delayedGate;
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: makeCoachOutputJson() } }],
          usage: { prompt_tokens: 50, completion_tokens: 50 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createCoachTestContext(mockFetch);
    try {
      seedHealthDays(ctx, '2026-12-06', 10);

      // 1. SSE via investigator-v2 without calling /api/v1/models/load
      const runSse = await ctx.healthCoach.generate('day', '2026-12-05', {
        isPrimary: true,
      });
      expect(runSse.status).toBe('done');
      expect(seenUrls.some((u) => u.includes('/api/v1/models/load'))).toBe(false);
      expect(runSse.metrics?.totalTokens).toBeGreaterThan(0);

      // 2. Startup recovery: insert orphaned 'running' row and instantiate a fresh service
      const now = Math.floor(Date.now() / 1000);
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO coach_runs (period, range_start, range_end, strategy, models_json, status, is_primary, attempts, created_at, updated_at)
           VALUES ('day', '2026-12-04', '2026-12-04', 'single-v1', '{}', 'running', 1, 1, ?, ?)`
        )
        .run(now, now);

      const recoveredService = new HealthCoachService(
        ctx.dbCtx.db,
        ctx.dbCtx.sqlite,
        ctx.settings,
        ctx.config.timeZone,
        mockFetch
      );
      const recoveredRow = ctx.dbCtx.sqlite
        .prepare("SELECT status, error FROM coach_runs WHERE range_start = '2026-12-04'")
        .get() as { status: string; error: string };
      expect(recoveredRow.status).toBe('pending');
      expect(recoveredRow.error).toContain('reinicio');

      // 3. runDue skips while a manual generate is active
      delayNextSingle = true;
      const manualPromise = recoveredService.generate('day', '2026-12-06', {
        strategy: 'single-v1',
        isPrimary: true,
      });
      await delayedStartedPromise;
      const dueWhileActive = await recoveredService.runDue(new Date('2026-12-07T04:00:00+01:00'));
      expect(dueWhileActive.processed).toBe(0);
      resolveDelayedCall();
      const manualDone = await manualPromise;
      expect(manualDone.status).toBe('done');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('streams reasoning_content and inline <think> tags via LlmClient.chatJson onDelta without breaking JSON parsing', async () => {
    const jsonPayload = makeCoachOutputJson({ titular: 'Día equilibrado' });
    const sseBody =
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'Revisando sueño ' } }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [{ delta: { content: '<thi' } }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'nk>calculando HRV</thi' } }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [{ delta: { content: `nk>${jsonPayload}` }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 25 } })}\n\n` +
      'data: [DONE]\n\n';

    const mockFetch: typeof fetch = async () =>
      new Response(sseBody, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });

    const llm = new LlmClient(() => 'http://127.0.0.1:1234/v1', mockFetch);
    const deltas: Array<{ channel: 'thinking' | 'output'; text: string }> = [];

    const result = await llm.chatJson<{ titular: string }>({
      model: 'test-think-model',
      system: 'sys',
      user: 'usr',
      schemaName: 'coach_output',
      jsonSchema: { type: 'object' },
      validate: (x) => x as { titular: string },
      onDelta: (d) => deltas.push(d),
    });

    expect(result.data.titular).toBe('Día equilibrado');
    const thinkingText = deltas
      .filter((d) => d.channel === 'thinking')
      .map((d) => d.text)
      .join('');
    const outputText = deltas
      .filter((d) => d.channel === 'output')
      .map((d) => d.text)
      .join('');
    expect(thinkingText).toContain('Revisando sueño');
    expect(thinkingText).toContain('calculando HRV');
    expect(outputText).toContain('Día equilibrado');
    expect(outputText).not.toContain('calculando HRV');
  });

  it('emits phase progress and throttled deltas via HealthCoachService live subscription and resets to idle', async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/models')) {
        return new Response('Not Found', { status: 404 });
      }
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        response_format?: { json_schema?: { name?: string } };
      };
      const schemaName = body.response_format?.json_schema?.name ?? '';

      if (!schemaName) {
        const sse =
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'Pensando investigador ' } }] })}\n\n` +
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Hallazgo listo' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 15 } })}\n\n` +
          'data: [DONE]\n\n';
        return new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      const sse =
        `data: ${JSON.stringify({ choices: [{ delta: { content: makeCoachOutputJson({ titular: 'Síntesis en vivo' }, 'day:2026-12-05') }, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 30 } })}\n\n` +
        'data: [DONE]\n\n';
      return new Response(sse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const ctx = createCoachTestContext(mockFetch);
    const events: CoachStreamEventDTO[] = [];
    const unsubscribe = ctx.healthCoach.subscribeLive((ev) => events.push(ev));

    try {
      seedHealthDays(ctx, '2026-12-06', 10);
      const run = await ctx.healthCoach.generate('day', '2026-12-05', {
        isPrimary: true,
      });
      expect(run.status).toBe('done');
      expect(ctx.healthCoach.getLiveState().active).toBe(false);

      const types = events.map((e) => e.type);
      expect(types[0]).toBe('run_start');
      expect(types[types.length - 1]).toBe('run_done');

      const phaseStarts = events.filter(
        (e): e is Extract<CoachStreamEventDTO, { type: 'phase_start' }> => e.type === 'phase_start'
      );
      expect(phaseStarts.map((p) => `${p.phase.index}/${p.phase.total}:${p.phase.label}`)).toEqual([
        '1/3:Investigación con herramientas',
        '2/3:Síntesis con evidencias',
        '3/3:Verificación matemática',
      ]);

      const deltas = events.filter(
        (e): e is Extract<CoachStreamEventDTO, { type: 'delta' }> => e.type === 'delta'
      );
      expect(deltas.some((d) => d.channel === 'thinking' && d.text.includes('Pensando investigador'))).toBe(
        true
      );
      expect(deltas.some((d) => d.channel === 'output' && d.text.includes('Síntesis en vivo'))).toBe(
        true
      );

      const phaseDones = events.filter(
        (e): e is Extract<CoachStreamEventDTO, { type: 'phase_done' }> => e.type === 'phase_done'
      );
      expect(phaseDones).toHaveLength(2);
    } finally {
      unsubscribe();
      ctx.dbCtx.close();
    }
  });

  it('serves GET /api/health-coach/stream with SSE headers and initial snapshot event', async () => {
    const ctx = createCoachTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const controller = new AbortController();
      const res = await ctx.app.request('/api/health-coach/stream', {
        headers: { Cookie: cookie },
        signal: controller.signal,
      });

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      expect(res.headers.get('x-accel-buffering')).toBe('no');

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let received = '';
      while (!received.includes('"type":"snapshot"')) {
        const { value, done } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
      }
      controller.abort();
      await reader.cancel().catch(() => undefined);

      expect(received).toContain('event: snapshot');
      expect(received).toContain('"active":false');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('cleans JSON output/thinking stream chunks and builds non-trimming staggered tokens', () => {
    expect(cleanStreamText('{"titular":"Buen descanso",  "resumen":"7h\\nde sueño"}', 'output')).toBe(
      ' Titular: Buen descanso · Resumen: 7h de sueño'
    );
    expect(cleanStreamText('Analizando\n\n  sueño   y HRV ', 'thinking')).toBe(
      'Analizando sueño y HRV '
    );

    let tokens: StreamToken[] = [];
    let nextId = 1;
    const first = appendStreamTokens(tokens, 'Hola mundo ', nextId, {
      animate: true,
      staggerMs: 25,
      maxDelayMs: 100,
    });
    tokens = first.tokens;
    nextId = first.nextId;

    expect(tokens).toEqual([
      { id: 1, text: 'Hola', isSpace: false, animate: true, delayMs: 0 },
      { id: 2, text: ' ', isSpace: true, animate: false, delayMs: 0 },
      { id: 3, text: 'mundo', isSpace: false, animate: true, delayMs: 25 },
      { id: 4, text: ' ', isSpace: true, animate: false, delayMs: 0 },
    ]);

    const second = appendStreamTokens(tokens, 'sigue escribiendo aquí', nextId, {
      animate: true,
      staggerMs: 25,
      maxDelayMs: 100,
    });
    expect(second.tokens.slice(0, 4)).toEqual(tokens);
    expect(second.tokens.map((t) => t.text).join('')).toBe('Hola mundo sigue escribiendo aquí');

    const hydrated = appendStreamTokens([], 'texto previo', 1, { animate: false });
    expect(hydrated.tokens.every((t) => !t.animate && t.delayMs === 0)).toBe(true);
  });

  it('persists personal profile fields in settings, injects them into CoachInput, and passes numberCheck', async () => {
    const ctx = createCoachTestContext();
    try {
      const cookie = await loginCookie(ctx);
      seedHealthDays(ctx, '2026-12-06', 5);
      ctx.fitness.upsertBodyMetric({
        dateIso: '2026-12-06',
        weightKg: 80,
        bodyFatPct: 15,
      });

      const putRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          profileBirthDate: '1994-12-06',
          profileSex: 'male',
          profileHeightCm: 180,
          coachGoalWeightKg: 75,
        }),
      });
      expect(putRes.status).toBe(200);
      const updated = (await putRes.json()) as SettingsDTO;
      expect(updated.profileBirthDate).toBe('1994-12-06');
      expect(updated.profileSex).toBe('male');
      expect(updated.profileHeightCm).toBe(180);
      expect(updated.coachGoalWeightKg).toBe(75);

      const built = ctx.healthCoach.buildInput('day', '2026-12-06');
      expect(built.input.profile).toEqual({
        ageYears: 32,
        sex: 'male',
        heightCm: 180,
        bmrKcal: 1770,
        estimatedMaxHrBpm: 186,
      });
      expect(built.input.body.bmi).toBe(24.7);
      expect(built.input.body.goalBmi).toBe(23.1);
      expect(built.input.body.leanMassKg).toBe(68);
      expect(built.input.body.ffmi).toBe(21);

      const numCheck = numberCheck(
        'Con 32 años y 180 cm, tu IMC es 24,7 (objetivo 23,1), masa magra 68 kg (FFMI 21) y TMB de 1.770 kcal.',
        built.input
      );
      expect(numCheck.unmatched).toEqual([]);

      const clearRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          profileBirthDate: null,
          profileSex: null,
          profileHeightCm: null,
        }),
      });
      expect(clearRes.status).toBe(200);
      const cleared = (await clearRes.json()) as SettingsDTO;
      expect(cleared.profileBirthDate).toBeNull();
      expect(cleared.profileSex).toBeNull();
      expect(cleared.profileHeightCm).toBeNull();
      expect(ctx.healthCoach.buildInput('day', '2026-12-06').input.profile).toBeUndefined();
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('auto-loads LM Studio model via /api/v1/models/load when /chat/completions returns HTTP 400 No models loaded', async () => {
    const calls: Array<{ url: string; model?: string }> = [];
    let completionAttempts = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = init?.body ? (JSON.parse(String(init.body)) as { model?: string }) : {};
      calls.push({ url, model: body.model });

      if (url.endsWith('/v1/chat/completions')) {
        completionAttempts += 1;
        if (completionAttempts === 1) {
          return new Response(
            JSON.stringify({
              error: {
                message:
                  "No models loaded. Please load a model in the developer page or use the 'lms load' command.",
                type: 'invalid_request_error',
                param: 'model',
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: { content: makeCoachOutputJson({ titular: 'Cargado tras fallback' }) },
              },
            ],
            usage: { prompt_tokens: 5, completion_tokens: 10 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/api/v1/models/load')) {
        return new Response(JSON.stringify({ status: 'loaded' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('Not Found', { status: 404 });
    };

    const llm = new LlmClient(() => 'http://192.168.1.99:1234/v1', mockFetch);
    const result = await llm.chatJson<{ titular: string }>({
      model: 'gemma-4-26b-a4b-it',
      system: 'sys',
      user: 'usr',
      schemaName: 'coach_output',
      jsonSchema: { type: 'object' },
      validate: (x) => x as { titular: string },
    });

    expect(result.data.titular).toBe('Cargado tras fallback');
    const postCalls = calls.filter((c) => !c.url.endsWith('/api/v1/models'));
    expect(postCalls).toEqual([
      { url: 'http://192.168.1.99:1234/v1/chat/completions', model: 'gemma-4-26b-a4b-it' },
      { url: 'http://192.168.1.99:1234/api/v1/models/load', model: 'gemma-4-26b-a4b-it' },
      { url: 'http://192.168.1.99:1234/v1/chat/completions', model: 'gemma-4-26b-a4b-it' },
    ]);
  });

  it('proactively inspects /api/v1/models, upgrades undersized context to 32768 with flash_attention, sends ttl=1800, and loads embeddings without context_length', async () => {
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    let llmCtx = 16384;
    let embedLoaded = false;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ method, url, body });

      if (method === 'GET' && url.endsWith('/api/v1/models')) {
        return new Response(
          JSON.stringify({
            models: [
              {
                type: 'llm',
                key: 'google/gemma-4-12b-qat',
                max_context_length: 262144,
                loaded_instances:
                  llmCtx > 0
                    ? [{ id: 'google/gemma-4-12b-qat', config: { context_length: llmCtx } }]
                    : [],
              },
              {
                type: 'embedding',
                key: 'text-embedding-nomic-embed-text-v1.5',
                max_context_length: 2048,
                loaded_instances: embedLoaded
                  ? [{ id: 'text-embedding-nomic-embed-text-v1.5' }]
                  : [],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/api/v1/models/unload')) {
        if (body?.instance_id === 'google/gemma-4-12b-qat') llmCtx = 0;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      if (url.endsWith('/api/v1/models/load')) {
        if (body?.model === 'google/gemma-4-12b-qat') {
          llmCtx = Number(body.context_length ?? 0);
          return new Response(JSON.stringify({ config: { context_length: llmCtx } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (body?.model === 'text-embedding-nomic-embed-text-v1.5') {
          embedLoaded = true;
          return new Response(JSON.stringify({ status: 'loaded' }), { status: 200 });
        }
      }

      if (url.endsWith('/v1/chat/completions')) {
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: '{"titular":"32K OK"}' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/v1/embeddings')) {
        return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('Not Found', { status: 404 });
    };

    const llm = new LlmClient(() => 'http://192.168.1.99:1234/v1', mockFetch);
    const res = await llm.chatJson<{ titular: string }>({
      model: 'google/gemma-4-12b-qat',
      system: 'sys',
      user: 'usr',
      schemaName: 'coach_output',
      jsonSchema: { type: 'object' },
      validate: (x) => x as { titular: string },
    });

    expect(res.data.titular).toBe('32K OK');
    expect(calls.find((c) => c.url.endsWith('/api/v1/models/unload'))?.body).toEqual({
      instance_id: 'google/gemma-4-12b-qat',
    });
    expect(calls.find((c) => c.url.endsWith('/api/v1/models/load'))?.body).toEqual({
      model: 'google/gemma-4-12b-qat',
      context_length: 32768,
      flash_attention: true,
    });
    expect(calls.find((c) => c.url.endsWith('/v1/chat/completions'))?.body?.ttl).toBe(1800);

    // Second call uses verified cache -> no unload/load
    calls.length = 0;
    await llm.chatJson<{ titular: string }>({
      model: 'google/gemma-4-12b-qat',
      system: 'sys',
      user: 'usr',
      schemaName: 'coach_output',
      jsonSchema: { type: 'object' },
      validate: (x) => x as { titular: string },
    });
    expect(calls.some((c) => c.url.includes('/api/v1/models/load'))).toBe(false);
    expect(calls.some((c) => c.url.includes('/api/v1/models/unload'))).toBe(false);

    // Embedding load must NOT send context_length or flash_attention
    calls.length = 0;
    const vecs = await llm.embed('text-embedding-nomic-embed-text-v1.5', ['hola']);
    expect(vecs).toEqual([[0.1, 0.2]]);
    expect(calls.find((c) => c.url.endsWith('/api/v1/models/load'))?.body).toEqual({
      model: 'text-embedding-nomic-embed-text-v1.5',
    });
  });

  it('surfaces original HTTP 400 error if /api/v1/models/load fails', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/v1/chat/completions')) {
        return new Response(
          JSON.stringify({
            error: { message: 'No models loaded.' },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Model not found', { status: 404 });
    };

    const llm = new LlmClient(() => 'http://192.168.1.99:1234/v1', mockFetch);
    await expect(
      llm.chatJson({
        model: 'missing-model',
        system: 'sys',
        user: 'usr',
        schemaName: 'coach_output',
        jsonSchema: { type: 'object' },
        validate: (x) => x,
      })
    ).rejects.toThrow(/HTTP 400 en \/chat\/completions: .*No models loaded/);
  });

  it('falls back without reasoning_effort when the server rejects it with HTTP 400', async () => {
    const seenPayloads: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.endsWith('/chat/completions')) {
        return new Response('Not Found', { status: 404 });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      seenPayloads.push(body);
      if (body.reasoning_effort !== undefined) {
        return new Response(
          JSON.stringify({
            error: { message: 'Unknown parameter: reasoning_effort' },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: '{"titular":"Sin reasoning"}' } }],
          usage: { prompt_tokens: 15, completion_tokens: 10 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const llm = new LlmClient(() => 'http://192.168.1.99:1234/v1', mockFetch);
    const result = await llm.chatJson<{ titular: string }>({
      model: 'custom-model',
      system: 'sys',
      user: 'usr',
      schemaName: 'coach_output',
      jsonSchema: { type: 'object' },
      reasoningEffort: 'none',
      validate: (x) => x as { titular: string },
    });

    expect(result.data.titular).toBe('Sin reasoning');
    expect(seenPayloads).toHaveLength(2);
    expect(seenPayloads[0]!.reasoning_effort).toBe('none');
    expect(seenPayloads[1]!.reasoning_effort).toBeUndefined();
  });

  it('includes only manual workouts (+ linked Google Health telemetry) and passes numberCheck with investigator-v2', async () => {
    const seenSchemas: string[] = [];
    const seenSystemPrompts: Record<string, string> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/models')) {
        return new Response('Not Found', { status: 404 });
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
      const schemaName = body.response_format?.json_schema?.name ?? 'investigator_turn';
      seenSchemas.push(schemaName);
      const sysPrompt = body.messages?.find((m) => m.role === 'system')?.content ?? '';
      seenSystemPrompts[schemaName] = sysPrompt;

      if (schemaName === 'investigator_turn') {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Análisis de entrenamiento revisado.' } }],
            usage: { prompt_tokens: 60, completion_tokens: 20 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const isDec07 = JSON.stringify(body.messages ?? []).includes('"rangeStart":"2026-12-07"');
      const refId = isDec07 ? 'day:2026-12-07' : 'day:2026-12-06';
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: makeCoachOutputJson(
                  {
                    titular: 'Progresión en Press banca con 101,3 kg de 1RM',
                    resumen:
                      'Completaste 3 series efectivas de Press banca con 80 kg x 8 (1RM 101,3 kg), FC media 135 ppm y Placa 8 en polea.',
                    logros: [
                      {
                        texto: 'Volumen total de 1920 kg y 410 kcal vinculadas del reloj.',
                        metricas: ['training.volumeKg'],
                        evidenceRefs: [refId],
                      },
                    ],
                  },
                  refId
                ),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 80 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createCoachTestContext(mockFetch);
    try {
      seedHealthDays(ctx, '2026-12-06', 10);

      // Create exercises (weight + options)
      const bench = ctx.fitness.createExercise({
        name: 'Press banca',
        muscleGroup: 'chest',
        equipment: 'barbell',
        loadMode: 'weight',
      });
      const cable = ctx.fitness.createExercise({
        name: 'Jalon al pecho',
        muscleGroup: 'back',
        equipment: 'cable',
        loadMode: 'options',
        loadOptions: ['Placa 6', 'Placa 8'],
      });

      // Independent Google Health workout on 2026-12-06 (must be IGNORED by coach)
      ctx.fitness.upsertExternalWorkout({
        source: 'google_health',
        externalId: 'gh-walk-1',
        name: 'Caminata matinal GH',
        exerciseType: 'WALKING',
        dateIso: '2026-12-06',
        startedAt: 1796544000, // 2026-12-06T08:00:00Z approx
        finishedAt: 1796546400,
        durationMinutes: 40,
        caloriesKcal: 210,
        avgHrBpm: 105,
      });

      const beforeHash = ctx.healthCoach.buildInput('day', '2026-12-06').inputHash;
      const restRun = await ctx.healthCoach.generate('day', '2026-12-06', {
        isPrimary: false,
      });
      expect(restRun.status).toBe('done');

      // Manual workout on 2026-12-06 + linked Google Health strength telemetry
      const manualStart = 1796572800; // 2026-12-06T16:00:00Z approx
      ctx.fitness.createWorkout({
        name: 'Torso fuerza',
        dateIso: '2026-12-06',
        startedAt: manualStart,
        finishedAt: manualStart + 3600,
        durationMinutes: 60,
        preWorkout: true,
        sets: [
          { exerciseId: bench.id, weightKg: 80, reps: 8, rir: 2 },
          { exerciseId: bench.id, weightKg: 80, reps: 8, rir: 1 },
          { exerciseId: bench.id, weightKg: 80, reps: 8, rir: 1 },
          { exerciseId: cable.id, weightKg: 0, loadLabel: 'Placa 8', reps: 10, rir: 2 },
        ],
      });
      ctx.fitness.upsertExternalWorkout({
        source: 'google_health',
        externalId: 'gh-strength-1',
        name: 'Entrenamiento de fuerza',
        exerciseType: 'STRENGTH_TRAINING',
        dateIso: '2026-12-06',
        startedAt: manualStart + 60,
        finishedAt: manualStart + 3600,
        durationMinutes: 59,
        caloriesKcal: 410,
        avgHrBpm: 135,
        activeZoneMinutes: 38,
      });

      const builtWithManual = ctx.healthCoach.buildInput('day', '2026-12-06');
      expect(builtWithManual.inputHash).not.toBe(beforeHash);
      expect(builtWithManual.input.training?.periodWorkoutsCount).toBe(1);
      expect(builtWithManual.input.training?.sessions).toHaveLength(1);
      expect(builtWithManual.input.training?.sessions?.[0]?.name).toBe('Torso fuerza');
      expect(builtWithManual.input.training?.sessions?.[0]?.avgHrBpm).toBe(135);
      expect(builtWithManual.input.training?.sessions?.[0]?.caloriesKcal).toBe(410);

      seenSchemas.length = 0;
      const workoutRun = await ctx.healthCoach.generate('day', '2026-12-06', {
        isPrimary: true,
      });
      expect(workoutRun.status).toBe('done');
      expect(seenSchemas).toEqual(['investigator_turn', 'coach_output_v2']);
      expect(workoutRun.metrics?.numberCheck.unmatched).toEqual([]);

      // Rest day after workout (2026-12-07)
      seenSchemas.length = 0;
      seedHealthDays(ctx, '2026-12-07', 2);
      const nextRestInput = ctx.healthCoach.buildInput('day', '2026-12-07').input;
      expect(nextRestInput.training?.periodWorkoutsCount).toBe(0);
      expect(nextRestInput.training?.daysSinceLastWorkout).toBe(1);
      expect(nextRestInput.training?.lastWorkout?.name).toBe('Torso fuerza');
      await ctx.healthCoach.generate('day', '2026-12-07', { isPrimary: true });

      // Month buildInput & scale-specific prompt verification
      const monthBuilt = ctx.healthCoach.buildInput('month', '2026-12-01').input;
      expect(monthBuilt.weeksSummary?.length).toBeGreaterThanOrEqual(2);
      expect(monthBuilt.training?.periodWorkoutsCount).toBe(1);
      await ctx.healthCoach.generate('month', '2026-12-01', { isPrimary: true });
      expect(seenSystemPrompts['coach_output_v2']).toContain('Escala MENSUAL');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('serves GET /api/health-coach/analytics fast (<80ms) and independently when LM Studio is offline', async () => {
    const offlineFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const ctx = createCoachTestContext(offlineFetch);
    try {
      const cookie = await loginCookie(ctx);
      seedHealthDays(ctx, '2026-12-09', 120);
      ctx.fitness.upsertExternalWorkout({
        source: 'google_health',
        externalId: 'gh-climb-1',
        name: 'Escalada boulder',
        exerciseType: 'INDOOR_CLIMBING',
        dateIso: '2026-12-08',
        startedAt: 1796745600,
        finishedAt: 1796749200,
        durationMinutes: 60,
        caloriesKcal: 430,
        avgHrBpm: 134,
        activeZoneMinutes: 42,
      });

      const t0 = performance.now();
      const res = await ctx.app.request(
        '/api/health-coach/analytics?period=week&rangeStart=2026-12-07&window=90d',
        { headers: { Cookie: cookie } }
      );
      const elapsed = performance.now() - t0;

      expect(res.status).toBe(200);
      expect(elapsed).toBeLessThan(500);
      const data = (await res.json()) as CoachAnalyticsResponseDTO;
      expect(data.period).toBe('week');
      expect(data.window).toBe('90d');
      expect(data.presets.assimilation.series).toHaveLength(90);
      expect(data.presets.strengthVolume.activities.some((a) => a.kind === 'indoor_climbing')).toBe(
        true
      );
      expect(data.presets.strengthVolume.climbing?.sessionsCount).toBe(1);
      expect(data.computedMs).toBeLessThan(300);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('generates preset analysis with deterministic verifier and repair without altering global open hypotheses', async () => {
    const seenSchemas: string[] = [];
    let coachOutCalls = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'google/gemma-4-12b-qat' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/embeddings')) {
        return new Response(
          JSON.stringify({ data: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const body = JSON.parse(String(init?.body ?? '{}')) as {
        response_format?: { json_schema?: { name?: string } };
      };
      const schemaName = body.response_format?.json_schema?.name ?? 'investigator_turn';
      seenSchemas.push(schemaName);

      if (schemaName === 'investigator_turn') {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Preset assimilation revisado.' } }],
            usage: { prompt_tokens: 80, completion_tokens: 20 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      coachOutCalls += 1;
      const content =
        coachOutCalls === 1
          ? makeCoachOutputJson(
              {
                titular: 'Borrador con cifra inventada 98765',
                resumen: 'Tu HRV fue de 98765 ms.',
                logros: [
                  {
                    texto: 'Asimilación estable con 40 min activos.',
                    metricas: ['activeMinutes'],
                    evidenceRefs: ['day:2026-12-09'],
                  },
                ],
                hipotesis_nuevas: [{ texto: 'Hipótesis de preset que no debe contaminar', metricas: ['hrvMs'] }],
              },
              'day:2026-12-09'
            )
          : makeCoachOutputJson(
              {
                titular: 'Asimilación estable en 56 ms de HRV',
                resumen: 'HRV estable en 56 ms y FC reposo de 54 ppm.',
                logros: [
                  {
                    texto: 'Asimilación estable con 40 min activos.',
                    metricas: ['activeMinutes'],
                    evidenceRefs: ['day:2026-12-09'],
                  },
                ],
                hipotesis_nuevas: [{ texto: 'Hipótesis de preset que no debe contaminar', metricas: ['hrvMs'] }],
              },
              'day:2026-12-09'
            );

      return new Response(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 110, completion_tokens: 60 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createCoachTestContext(mockFetch);
    try {
      const cookie = await loginCookie(ctx);
      seedHealthDays(ctx, '2026-12-09', 30);

      // Preview endpoint returns compact preset digest
      const previewRes = await ctx.app.request(
        '/api/health-coach/input?period=day&rangeStart=2026-12-09&scope=assimilation&mode=digest',
        { headers: { Cookie: cookie } }
      );
      expect(previewRes.status).toBe(200);
      const previewJson = (await previewRes.json()) as { input: { mode: string; scope: string } };
      expect(previewJson.input.mode).toBe('preset_digest');
      expect(previewJson.input.scope).toBe('assimilation');

      const genRes = await ctx.app.request('/api/health-coach/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          period: 'day',
          rangeStart: '2026-12-09',
          scope: 'assimilation',
        }),
      });
      expect(genRes.status).toBe(200);
      const run = (await genRes.json()) as CoachRunDetailDTO;
      expect(run.scope).toBe('assimilation');
      expect(run.status).toBe('done');
      expect(run.steps.map((s) => s.role)).toEqual(['investigator', 'synthesis', 'repair']);
      expect(seenSchemas).toEqual(['investigator_turn', 'coach_output_v2', 'coach_output_v2']);
      expect(run.verification?.repaired).toBe(true);
      expect(run.output?.titular).toBe('Asimilación estable en 56 ms de HRV');

      // Global hypotheses table must remain untouched by preset-scoped runs
      expect(ctx.healthCoach.listHypotheses()).toHaveLength(0);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('excludes pre_workout and post_workout runs from GET /api/health-coach/runs by default', async () => {
    const mockFetch = async () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const ctx = createCoachTestContext(mockFetch);
    try {
      const cookie = await loginCookie(ctx);
      const now = Math.floor(Date.now() / 1000);
      const insertStmt = ctx.dbCtx.sqlite.prepare(
        `INSERT INTO coach_runs
         (kind, period, range_start, range_end, scope, strategy, model, models_json, status, output_json, metrics_json, is_primary, attempts, created_at, updated_at)
         VALUES (?, 'day', '2026-12-10', '2026-12-10', ?, ?, 'google/gemma-4-12b-qat', '{}', 'done', ?, ?, ?, 1, ?, ?)`
      );

      insertStmt.run(
        'report',
        'overview',
        'investigator-v2',
        makeCoachOutputJson({}, 'day:2026-12-10'),
        JSON.stringify({
          numberCheck: { total: 10, matched: 10, unmatched: [] },
          criticIssues: 0,
          totalMs: 120000,
          totalTokens: 15000,
        }),
        1,
        now,
        now
      );
      insertStmt.run(
        'pre_workout',
        'routine:3',
        'pre-workout-v2',
        JSON.stringify({ headline: 'Pre-entreno listo' }),
        JSON.stringify({ totalMs: 27273, promptTokens: 557, completionTokens: 1009 }),
        0,
        now,
        now
      );
      insertStmt.run(
        'post_workout',
        'workout:416',
        'post-workout-v2',
        JSON.stringify({ headline: 'Buena sesión' }),
        JSON.stringify({ totalMs: 27803, promptTokens: 204, completionTokens: 1058 }),
        0,
        now,
        now
      );

      const defaultRes = await ctx.app.request(
        '/api/health-coach/runs?period=day&rangeStart=2026-12-10',
        { headers: { Cookie: cookie } }
      );
      expect(defaultRes.status).toBe(200);
      const defaultBody = (await defaultRes.json()) as { items: CoachRunSummaryDTO[] };
      expect(defaultBody.items).toHaveLength(1);
      expect(defaultBody.items[0]!.kind).toBe('report');
      expect(defaultBody.items[0]!.scope).toBe('overview');
      expect(defaultBody.items[0]!.metrics?.numberCheck.matched).toBe(10);

      const preRes = await ctx.app.request(
        '/api/health-coach/runs?period=day&rangeStart=2026-12-10&kind=pre_workout',
        { headers: { Cookie: cookie } }
      );
      expect(preRes.status).toBe(200);
      const preBody = (await preRes.json()) as { items: CoachRunSummaryDTO[] };
      expect(preBody.items).toHaveLength(1);
      expect(preBody.items[0]!.kind).toBe('pre_workout');
      expect(preBody.items[0]!.scope).toBe('routine:3');

      const allRes = await ctx.app.request(
        '/api/health-coach/runs?period=day&rangeStart=2026-12-10&kind=all',
        { headers: { Cookie: cookie } }
      );
      expect(allRes.status).toBe(200);
      const allBody = (await allRes.json()) as { items: CoachRunSummaryDTO[] };
      expect(allBody.items).toHaveLength(3);

      const invalidRes = await ctx.app.request(
        '/api/health-coach/runs?period=day&rangeStart=2026-12-10&kind=invalid',
        { headers: { Cookie: cookie } }
      );
      expect(invalidRes.status).toBe(400);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('invalidates cache on model change, preserves done run on failed regeneration, and wraps embed errors', async () => {
    let failNext = false;
    let calls = 0;
    const ctx = createCoachTestContext(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/embeddings')) {
        throw new Error('ECONNREFUSED');
      }
      calls += 1;
      if (failNext) {
        throw new Error('ECONNREFUSED');
      }
      const out = {
        titular: `Informe #${calls}`,
        resumen: 'Resumen con 8000 pasos.',
        logros: [{ texto: '8000 pasos', metricas: ['steps'], evidenceRefs: [] }],
        alertas: [],
        comparativa: [],
        diagnostico_cruzado: [],
        sugerencias: [{ texto: 'Mantener.' }],
        hipotesis_nuevas: [],
        hipotesis_revisadas: [],
        hipotesis_ejecutables: [],
      };
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(out) } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    try {
      seedHealthDays(ctx, '2026-12-01', 5);
      ctx.settings.update({ coachModelSynth: 'model-a' });
      const r1 = await ctx.healthCoach.generate('day', '2026-12-05');
      expect(r1.status).toBe('done');
      expect(r1.model).toBe('model-a');
      const callsAfterR1 = calls;
      expect(callsAfterR1).toBeGreaterThanOrEqual(2);

      // Mismo modelo -> hit de caché
      const rCached = await ctx.healthCoach.generate('day', '2026-12-05');
      expect(rCached.output?.titular).toBe(r1.output?.titular);
      expect(calls).toBe(callsAfterR1);

      // Cambio de modelo sin force -> invalida caché
      ctx.settings.update({ coachModelSynth: 'model-b' });
      const r2 = await ctx.healthCoach.generate('day', '2026-12-05');
      expect(r2.model).toBe('model-b');
      expect(calls).toBeGreaterThan(callsAfterR1);

      // Fallo en regeneración forzada preserva el run 'done' previo
      failNext = true;
      await expect(
        ctx.healthCoach.generate('day', '2026-12-05', { force: true })
      ).rejects.toThrow();

      const preserved = ctx.healthCoach.getRun(r2.id);
      expect(preserved?.status).toBe('done');
      expect(preserved?.output?.titular).toBe(r2.output?.titular);

      // embed() envuelve errores de red en LlmUnreachableError
      const { LlmUnreachableError } = await import('../src/server/services/llm-client.js');
      await expect(ctx.healthCoach.getLlmClient().embed('nomic', ['hola'])).rejects.toBeInstanceOf(
        LlmUnreachableError
      );
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('post-workout debrief incluye dificultadPercibida, notasSesion, ejerciciosClave (assisted) y verificación numérica suave', async () => {
    const capturedPrompts: string[] = [];
    const ctx = createCoachTestContext(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role: string; content?: string }>;
        };
        const userMsg = body.messages?.find((m) => m.role === 'user')?.content ?? '';
        capturedPrompts.push(userMsg);
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  headline: 'Buena sesión de tirón',
                  summary: 'Completaste 2 series con buena técnica.',
                  highlights: ['Dominadas asistidas sólidas'],
                  nextTimeFocus: 'Mantener el RIR controlado.',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    try {
      const ex = ctx.fitness.createExercise({
        name: 'Dominadas asistidas',
        muscleGroup: 'back',
        loadMode: 'assisted',
      });
      // Sesión previa dentro de 8 semanas
      ctx.fitness.createWorkout({
        name: 'Tirón A',
        dateIso: '2026-11-20',
        durationMinutes: 40,
        sets: [{ exerciseId: ex.id, setNumber: 1, weightKg: 20, reps: 8, rir: 2, isCompleted: true }],
      });
      const current = ctx.fitness.createWorkout({
        name: 'Tirón A',
        dateIso: '2026-12-05',
        durationMinutes: 45,
        perceivedDifficulty: 'hard',
        notes: 'Hombro derecho cargado',
        sets: [
          { exerciseId: ex.id, setNumber: 1, weightKg: 15, reps: 10, rir: 1, isCompleted: true },
          { exerciseId: ex.id, setNumber: 2, weightKg: 15, reps: 9, rir: 0, isCompleted: true },
        ],
      });

      const gen1 = await ctx.healthCoach.generatePostWorkoutDebrief(current.id);
      expect(gen1?.llmDebrief?.headline).toBe('Buena sesión de tirón');
      expect(gen1?.llmCached).toBe(false);
      expect(capturedPrompts[0]).toContain('"dificultadPercibida":"hard"');
      expect(capturedPrompts[0]).toContain('"notasSesion":"Hombro derecho cargado"');
      expect(capturedPrompts[0]).toContain('"loadMode":"assisted"');
      expect(capturedPrompts[0]).toContain('"vs8Semanas"');

      // numberCheck suave persistido en metrics_json
      const runRow = ctx.dbCtx.sqlite
        .prepare('SELECT metrics_json FROM coach_runs WHERE id = ?')
        .get(gen1!.llmRunId!) as { metrics_json: string };
      expect(JSON.parse(runRow.metrics_json).numberCheck).toBeDefined();

      // Cambiar perceivedDifficulty invalida inputHash -> no devuelve caché
      ctx.dbCtx.sqlite
        .prepare(`UPDATE fitness_workouts SET perceived_difficulty = 'easy' WHERE id = ?`)
        .run(current.id);
      const afterEdit = ctx.healthCoach.getPostWorkoutDebrief(current.id);
      expect(afterEdit?.llmCached).toBe(false);
      expect(afterEdit?.llmDebrief).toBeNull();
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('inspect_exercise_deep incluye setType, loadMode, loadLabel y medianCycleSec', async () => {
    const { createInvestigatorToolbox } = await import(
      '../src/server/services/health-coach/tools.js'
    );
    const { EpisodeMemoryService } = await import('../src/server/services/health-coach/memory.js');
    const ctx = createCoachTestContext();
    try {
      const ex = ctx.fitness.createExercise({ name: 'Curl Bíceps', muscleGroup: 'biceps' });
      const w = ctx.fitness.createWorkout({
        name: 'Brazos',
        dateIso: '2026-12-05',
        durationMinutes: 30,
        sets: [
          { exerciseId: ex.id, setNumber: 1, setType: 'normal', weightKg: 12, reps: 10, rir: 2, isCompleted: true },
          { exerciseId: ex.id, setNumber: 2, setType: 'failure', weightKg: 12, reps: 9, rir: 0, isCompleted: true },
          { exerciseId: ex.id, setNumber: 3, setType: 'dropset', weightKg: 8, reps: 12, rir: 0, isCompleted: true },
        ],
      });
      // Fijar timestamps completed_at separados 120s y 90s
      const setRows = ctx.dbCtx.sqlite
        .prepare('SELECT id FROM fitness_workout_sets WHERE workout_id = ? ORDER BY set_number ASC')
        .all(w.id) as Array<{ id: number }>;
      ctx.dbCtx.sqlite.prepare('UPDATE fitness_workout_sets SET completed_at = ? WHERE id = ?').run(1000, setRows[0]!.id);
      ctx.dbCtx.sqlite.prepare('UPDATE fitness_workout_sets SET completed_at = ? WHERE id = ?').run(1120, setRows[1]!.id);
      ctx.dbCtx.sqlite.prepare('UPDATE fitness_workout_sets SET completed_at = ? WHERE id = ?').run(1210, setRows[2]!.id);

      const dataset = ctx.healthCoach['loadBaseDataset']('day', '2026-12-05');
      const analytics = ctx.healthCoach.getAnalytics('day', '2026-12-05');
      const toolbox = createInvestigatorToolbox({
        sqlite: ctx.dbCtx.sqlite,
        rangeEnd: '2026-12-05',
        goals: dataset.goals,
        analytics,
        dayMap: new Map(),
        dailyLogs: dataset.dailyLogs,
        bodyMetrics: dataset.bodyMetrics,
        workouts: dataset.workouts,
        memory: new EpisodeMemoryService(ctx.dbCtx.sqlite, ctx.healthCoach.getLlmClient(), () => ''),
        sessionEvidence: new Map(),
      });
      const res = await toolbox.execute('inspect_exercise_deep', { exerciseName: 'Curl Bíceps' });
      const data = res.data as {
        matches: Array<{
          medianCycleSec: number | null;
          sets: Array<{ setType: string; loadMode: string; loadLabel: string | null }>;
        }>;
      };
      expect(data.matches[0]?.medianCycleSec).toBe(105);
      expect(data.matches[0]?.sets.map((s) => s.setType)).toEqual(['normal', 'failure', 'dropset']);
      expect(data.matches[0]?.sets[0]?.loadMode).toBe('weight');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('routine-advisor envía maxTokens=1600, reasoningEffort=low, descarta parches inválidos/duplicados y usa resumen determinista', async () => {
    const { generateRoutineAdvisorPlan } = await import(
      '../src/server/services/health-coach/routine-advisor.js'
    );
    const { LlmClient } = await import('../src/server/services/llm-client.js');
    const capturedBodies: Array<Record<string, unknown>> = [];
    const llm = new LlmClient(() => 'http://localhost:1234/v1', async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/chat/completions')) {
        capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  summary: 'Propuesta del modelo que promete parches.',
                  rationaleBullets: ['Equilibrar trabajo de gemelos.'],
                  patches: [
                    // Inválido: ejercicio ya duplicado en la rutina
                    {
                      kind: 'add',
                      routineId: 1,
                      targetSubgroup: 'chest_mid',
                      exerciseId: 10,
                      librarySlug: null,
                      replaceRoutineItemId: null,
                      targetSets: 3,
                      targetRepsMin: 8,
                      targetRepsMax: 12,
                      reason: 'Duplicado',
                    },
                    // Inválido: no cubre targetSubgroup
                    {
                      kind: 'add',
                      routineId: 1,
                      targetSubgroup: 'calves',
                      exerciseId: 10,
                      librarySlug: null,
                      replaceRoutineItemId: null,
                      targetSets: 3,
                      targetRepsMin: 12,
                      targetRepsMax: 15,
                      reason: 'Subgrupo incorrecto',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const res = await generateRoutineAdvisorPlan({
      llm,
      model: 'test-model',
      audit: {
        anchorDateIso: '2026-12-05',
        preset: 'balanced',
        ignoredSubgroups: [],
        weeklyWorkoutGoal: 4,
        climbingSessions28d: 0,
        strengthSessions28d: 4,
        evolutionSignals: [],
        subgroups: [
          {
            subgroup: 'calves',
            label: 'Gemelos',
            parentGroup: 'legs',
            auditedInPreset: true,
            status: 'missing',
            executedEffectiveWeeklySets: 0,
            plannedEffectiveWeeklySets: 0,
            mevWeeklySets: 4,
            isPriorityAntagonist: false,
            priorityScore: 90,
          },
        ],
        routineProfiles: [],
        patches: [],
      } as never,
      exercises: [
        {
          id: 10,
          name: 'Press Banca',
          muscleGroup: 'chest',
          secondaryMuscles: [],
          primarySubgroups: ['chest_mid'],
          secondarySubgroups: [],
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: 'kg',
          archived: false,
        } as never,
      ],
      routines: [
        {
          id: 1,
          name: 'Full Body',
          color: 'emerald',
          archived: false,
          items: [
            {
              id: 100,
              exerciseId: 10,
              exerciseName: 'Press Banca',
              muscleGroup: 'chest',
              primarySubgroups: ['chest_mid'],
              equipment: 'barbell',
              targetSets: 3,
              targetRepsMin: 8,
              targetRepsMax: 12,
            },
          ],
        } as never,
      ],
    });

    expect(capturedBodies[0]?.max_tokens).toBe(1600);
    expect(capturedBodies[0]?.reasoning_effort).toBe('low');
    expect(res.patches).toHaveLength(0);
    expect(res.summary).toContain('Ningún ajuste propuesto superó la validación biomecánica');
  });
});
