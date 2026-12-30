import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { runMigrations } from '../src/server/db/migrate.js';
import { buildCoachPresetsAnalytics } from '../src/server/services/analytics/presets.js';
import { buildDayFeatureMap } from '../src/server/services/analytics/correlations.js';
import { EpisodeMemoryService } from '../src/server/services/health-coach/memory.js';
import { createInvestigatorToolbox } from '../src/server/services/health-coach/tools.js';
import { verifyCoachOutputV2 } from '../src/server/services/health-coach/verifier.js';
import { LlmClient } from '../src/server/services/llm-client.js';
import { shiftDateIso } from '../src/server/utils/time.js';
import type { CoachEvidenceItemDTO, CoachOutputDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-coach-v2-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
    fetchImpl,
  });
  ctx.settings.update({ healthModuleEnabled: true });
  return ctx;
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

describe('Coach Agent v2 (H3)', () => {
  it('LlmClient.chatTurn ensambla tool_calls fragmentados en SSE y reasoning_content', async () => {
    const sse =
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'Necesito consultar ' } }] })}\n\n` +
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: 'tc_1', function: { name: 'inspect_day_', arguments: '{"dateIso":"2026-' } },
              ],
            },
          },
        ],
      })}\n\n` +
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, function: { name: 'timeline', arguments: '12-06"}' } }],
            },
            finish_reason: 'tool_calls',
          },
        ],
        usage: { prompt_tokens: 45, completion_tokens: 20 },
      })}\n\n` +
      'data: [DONE]\n\n';

    let seenBody: Record<string, unknown> | null = null;
    const mockFetch: typeof fetch = async (_input, init) => {
      seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    };

    const client = new LlmClient(() => 'http://localhost:1234/v1', mockFetch);
    const thinkingChunks: string[] = [];
    const turn = await client.chatTurn({
      model: 'google/gemma-4-12b-qat',
      messages: [{ role: 'user', content: 'Analiza el día' }],
      reasoningEffort: 'low',
      onDelta: (d) => {
        if (d.channel === 'thinking') thinkingChunks.push(d.text);
      },
    });
    expect(seenBody?.['reasoning_effort']).toBe('low');

    expect(thinkingChunks.join('')).toBe('Necesito consultar ');
    expect(turn.finishReason).toBe('tool_calls');
    expect(turn.toolCalls).toEqual([
      {
        id: 'tc_1',
        name: 'inspect_day_timeline',
        arguments: '{"dateIso":"2026-12-06"}',
      },
    ]);
    expect(turn.promptTokens).toBe(45);
  });

  it('las 8 herramientas deterministas devuelven datos reales y registran evidencias', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/embeddings')) {
        return new Response(
          JSON.stringify({ data: [{ embedding: [0.9, 0.1, 0.0, 0.0] }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200 });
    };

    const ctx = createTestContext(mockFetch);
    try {
      const endIso = '2026-12-06';
      const bench = ctx.fitness.createExercise({
        name: 'Press banca',
        muscleGroup: 'chest',
        secondaryMuscles: ['shoulders'],
        equipment: 'barbell',
        loadMode: 'weight',
      });

      for (let i = 34; i >= 0; i -= 1) {
        const dIso = shiftDateIso(endIso, -i);
        const pre = i % 3 === 0;
        const prevPre = (i + 1) % 3 === 0;
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: dIso,
            steps: 8500,
            activeMinutes: 50,
            sleepMinutes: prevPre ? 375 : 465,
            sleepDeepMinutes: 90,
            restingHrBpm: 54,
            hrvMs: prevPre ? 49 : 64,
          },
          'google_health'
        );
        if (i % 2 === 0) {
          const [y, m, d] = dIso.split('-').map(Number);
          const startedAt = Math.floor(Date.UTC(y!, m! - 1, d!, 17 + (i % 3), 0, 0) / 1000);
          ctx.fitness.createWorkout({
            name: 'Torso A',
            dateIso: dIso,
            startedAt,
            finishedAt: startedAt + 3600,
            durationMinutes: 60,
            notes: i === 0 ? 'Buena sensación en banca' : null,
            preWorkout: pre,
            sets: [
              { exerciseId: bench.id, weightKg: 80, reps: 10, rir: 2 },
              { exerciseId: bench.id, weightKg: 80, reps: 8, rir: 1 },
            ],
          });
        }
      }

      const analytics = ctx.healthCoach.getAnalytics('week', '2026-11-30', '30d');
      const { dailyLogs, bodyMetrics, workouts, goals } = ctx.healthCoach['loadBaseDataset'](
        'week',
        '2026-11-30'
      );
      const dayMap = buildDayFeatureMap({
        dailyLogs,
        workouts,
        startIso: shiftDateIso(endIso, -89),
        endIso,
        timeZone: ctx.config.timeZone,
      });

      const memory = new EpisodeMemoryService(
        ctx.dbCtx.sqlite,
        new LlmClient(() => 'http://localhost:1234/v1', mockFetch),
        () => 'text-embedding-nomic-embed-text-v1.5'
      );
      await memory.syncIndex({ dailyLogs, workouts, rangeEnd: endIso });

      const sessionEvidence = new Map<string, CoachEvidenceItemDTO>();
      for (const item of analytics.v2?.evidenceCatalog.items ?? []) {
        sessionEvidence.set(item.id, item);
      }

      const toolbox = createInvestigatorToolbox({
        rangeEnd: endIso,
        goals,
        analytics,
        dayMap,
        dailyLogs,
        bodyMetrics,
        workouts,
        memory,
        sessionEvidence,
      });

      const r1 = await toolbox.execute('query_conditioned_split', {
        conditionMetric: 'hasPreWorkout',
        op: 'eq',
        ref: 'value',
        value: 1,
        outcomeMetric: 'sleepMinutes',
        lagDays: 1,
        expectedDirection: 'down',
      });
      expect(r1.evidenceIds[0]).toMatch(/^tool:split:/);

      const r2 = await toolbox.execute('query_partial_correlation', {
        metricA: 'hasPreWorkout',
        metricB: 'sleepMinutes',
        controlMetric: 'workoutStartHour',
        lagDays: 1,
      });
      expect(r2.summary).toContain('rho parcial');

      const r3 = await toolbox.execute('inspect_interaction_matrix', {});
      expect(r3.data).toBeTruthy();

      const r4 = await toolbox.execute('inspect_exercise_deep', {
        exerciseName: 'Press banca',
        limitSessions: 4,
      });
      expect(r4.evidenceIds[0]).toMatch(/^tool:ex:/);

      const r5 = await toolbox.execute('inspect_muscle_volume_recovery', {
        muscleGroup: 'chest',
      });
      expect(r5.evidenceIds[0]).toMatch(/^tool:muscle:/);

      const r6 = await toolbox.execute('inspect_day_timeline', {
        dateIso: endIso,
        radiusDays: 1,
      });
      expect(r6.evidenceIds).toContain(`day:${endIso}`);

      const r7 = await toolbox.execute('search_similar_episodes', {
        query: 'buena sensación banca',
        limit: 2,
      });
      expect(r7.evidenceIds.length).toBeGreaterThanOrEqual(1);

      const r8 = await toolbox.execute('test_hypothesis_rule', {
        rule: {
          condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
          outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
          minSamplesPerGroup: 5,
        },
      });
      // Con n=5 en un grupo y sin partición walk-forward suficiente, el motor riguroso no confirma aún
      expect(r8.summary).toContain('inconclusive');
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('verifyCoachOutputV2 detecta evidenceRefs inválidos y números inventados', () => {
    const evidenceById: Record<string, CoachEvidenceItemDTO> = {
      'sig:autonomic_drop': {
        id: 'sig:autonomic_drop',
        kind: 'signal',
        domain: 'assimilation',
        title: 'Fatiga',
        summary: 'HRV 42 ms',
        metrics: { value: 42 },
        confidence: 'alta',
      },
    };
    const badOutput: CoachOutputDTO = {
      titular: 'Caída a 42 ms',
      resumen: 'HRV en 42 ms tras hacer 9999 pasos.',
      logros: [],
      alertas: [{ texto: 'HRV baja a 42 ms', metricas: ['hrvMs'], evidenceRefs: ['sig:falsa'] }],
      comparativa: [],
      diagnostico_cruzado: [],
      sugerencias: [],
      hipotesis_nuevas: [],
      hipotesis_revisadas: [],
    };

    const res = verifyCoachOutputV2({
      output: badOutput,
      evidenceById,
      groundingData: { hrvMs: 42 },
    });
    expect(res.passed).toBe(false);
    expect(res.invalidEvidenceRefs).toEqual(['sig:falsa']);
    expect(res.unmatchedNumbers).toEqual(['9999']);
  });

  it('verifyCoachOutputV2 rechaza ítems telegráficos (< 5 palabras) y aprueba frases completas', () => {
    const evidenceById: Record<string, CoachEvidenceItemDTO> = {
      'wakeup:2026-12-12': {
        id: 'wakeup:2026-12-12',
        kind: 'day',
        domain: 'sleep_autonomic',
        title: 'Despertar',
        summary: 'Readiness 50, HRV 82.1 ms',
        metrics: { readinessScore: 50, hrvMs: 82.1 },
        confidence: 'alta',
      },
    };

    const telegraphic: CoachOutputDTO = {
      titular: 'Recuperación en marcha tras la carga',
      resumen: 'Tu HRV subió a 82.1 ms con Readiness 50 al despertar.',
      logros: [
        {
          texto: 'Recuperación de la Readiness',
          metricas: ['Readiness 50'],
          evidenceRefs: ['wakeup:2026-12-12'],
        },
      ],
      alertas: [
        {
          texto: 'Deuda de sueño',
          metricas: ['470 min'],
          evidenceRefs: ['wakeup:2026-12-12'],
        },
      ],
      comparativa: [],
      diagnostico_cruzado: [],
      sugerencias: [{ texto: 'Mantén una intensidad moderada en el entrenamiento de hoy.' }],
      hipotesis_nuevas: [],
      hipotesis_revisadas: [],
    };

    const badRes = verifyCoachOutputV2({
      output: telegraphic,
      evidenceById,
      groundingData: { readinessScore: 50, hrvMs: 82.1 },
    });
    expect(badRes.passed).toBe(false);
    expect(badRes.issues.some((i) => i.includes('telegráficos'))).toBe(true);

    const complete: CoachOutputDTO = {
      ...telegraphic,
      logros: [
        {
          texto: 'Tu HRV subió a 82.1 ms y la Readiness alcanzó 50 al despertar.',
          metricas: ['HRV 82.1 ms', 'Readiness 50'],
          evidenceRefs: ['wakeup:2026-12-12'],
        },
      ],
      alertas: [],
    };
    const okRes = verifyCoachOutputV2({
      output: complete,
      evidenceById,
      groundingData: { readinessScore: 50, hrvMs: 82.1 },
    });
    expect(okRes.passed).toBe(true);
  });

  it('expone /playbook, PATCH /playbook/:id y POST /scientist/run, y ensureCoachV2Reset limpia legacy preservando fitness y salud', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const endIso = '2026-12-06';
      for (let i = 54; i >= 0; i -= 1) {
        const dIso = shiftDateIso(endIso, -i);
        const pre = i % 3 === 0;
        const prevPre = (i + 1) % 3 === 0;
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: dIso,
            steps: 8000,
            sleepMinutes: prevPre ? 360 : 470,
            hrvMs: 60,
          },
          'google_health'
        );
        if (pre) {
          const [y, m, d] = dIso.split('-').map(Number);
          const startedAt = Math.floor(Date.UTC(y!, m! - 1, d!, 18, 0, 0) / 1000);
          ctx.fitness.createWorkout({
            name: 'Entreno',
            dateIso: dIso,
            startedAt,
            finishedAt: startedAt + 3600,
            durationMinutes: 60,
            preWorkout: true,
            sets: [{ exerciseId: ctx.fitness.createExercise({ name: `Ej ${i}`, muscleGroup: 'chest' }).id, weightKg: 60, reps: 10 }],
          });
        }
      }

      const now = Math.floor(Date.now() / 1000);
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO coach_hypotheses (text, metrics_json, status, created_run_id, title, domain, rule_json, created_at, updated_at)
           VALUES (?, '["preWorkout","sleepMinutes"]', 'open', 0, 'Pre recorta sueño', 'sleep_autonomic', ?, ?, ?)`
        )
        .run(
          'Los días con pre-entreno duermo menos esa noche.',
          JSON.stringify({
            condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
            minSamplesPerGroup: 6,
          }),
          now,
          now
        );

      const badRunRes = await ctx.app.request('/api/health-coach/scientist/run?rangeEnd=2026-02-30', {
        method: 'POST',
        headers,
      });
      expect(badRunRes.status).toBe(400);

      const badDiscRes = await ctx.app.request('/api/health-coach/scientist/discover?rangeEnd=2026-02-30', {
        method: 'POST',
        headers,
      });
      expect(badDiscRes.status).toBe(400);

      const sciRes = await ctx.app.request(`/api/health-coach/scientist/run?rangeEnd=${endIso}`, {
        method: 'POST',
        headers,
      });
      expect(sciRes.status).toBe(200);
      const sciBody = (await sciRes.json()) as { confirmedCount: number; promotedToPlaybook: number };
      expect(sciBody.confirmedCount).toBe(1);
      expect(sciBody.promotedToPlaybook).toBe(1);

      const pbRes = await ctx.app.request('/api/health-coach/playbook?status=observing', { headers });
      expect(pbRes.status).toBe(200);
      const pbBody = (await pbRes.json()) as { items: Array<{ id: number; status: string }> };
      expect(pbBody.items).toHaveLength(1);

      const patchRes = await ctx.app.request(`/api/health-coach/playbook/${pbBody.items[0]!.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: 'archived' }),
      });
      expect(patchRes.status).toBe(200);
      expect(((await patchRes.json()) as { status: string }).status).toBe('archived');

      // Proteger hipótesis ejecutables frente a revisiones narrativas del LLM
      const execId = Number(
        ctx.dbCtx.sqlite
          .prepare(
            `INSERT INTO coach_hypotheses (text, metrics_json, status, created_run_id, title, domain, rule_json, eval_json, created_at, updated_at)
             VALUES (?, '["sleepMinutes","hrvMs"]', 'open', 0, 'Sueño corto baja HRV', 'sleep_autonomic', ?, ?, ?, ?)`
          )
          .run(
            'Dormir poco reduce HRV.',
            JSON.stringify({
              condition: { metric: 'sleepMinutes', op: '<', ref: 'goal_minus', value: 60 },
              outcome: { metric: 'hrvMs', lagDays: 0, expectedDirection: 'down' },
              minSamplesPerGroup: 6,
            }),
            JSON.stringify({
              evaluatedAtIso: endIso,
              windowDays: 120,
              nA: 8,
              nB: 20,
              medianA: 48,
              medianB: 68,
              meanA: 48,
              meanB: 68,
              delta: -20,
              deltaPct: -29.4,
              cliffsDelta: -0.6,
              effectSizeLabel: 'grande',
              temporalConsistency: 1,
              verdict: 'confirmed',
              summary: 'Mediana 48 vs 68',
            }),
            now,
            now
          ).lastInsertRowid
      );

      const narrativeId = Number(
        ctx.dbCtx.sqlite
          .prepare(
            `INSERT INTO coach_hypotheses (text, metrics_json, status, created_run_id, created_at, updated_at)
             VALUES ('Hipótesis narrativa sin regla', '["hrvMs"]', 'open', 0, ?, ?)`
          )
          .run(now, now).lastInsertRowid
      );

      // buildLlmPayload solo debe incluir hipótesis narrativas (rule_json IS NULL)
      const built = ctx.healthCoach.buildLlmPayload('day', endIso, { scope: 'overview', inputMode: 'digest' });
      const openIds = built.fullInput.openHypotheses?.map((h) => h.id) ?? [];
      expect(openIds).toContain(narrativeId);
      expect(openIds).not.toContain(execId);

      // applyHypothesesFromOutput no debe pisar la ejecutable, pero sí la narrativa
      (
        ctx.healthCoach as unknown as {
          applyHypothesesFromOutput: (
            runId: number,
            output: CoachOutputDTO,
            ts: number
          ) => void;
        }
      ).applyHypothesesFromOutput(
        1,
        {
          titular: 'Test',
          resumen: 'Resumen',
          comparativa: [],
          logros: [],
          alertas: [],
          diagnostico_cruzado: [],
          sugerencias: [],
          hipotesis_revisadas: [
            { id: execId, estado: 'refutada', texto: 'Intento narrativo de refutar' },
            { id: narrativeId, estado: 'confirmada', texto: 'Confirmada narrativamente' },
          ],
          hipotesis_nuevas: [],
          hipotesis_ejecutables: [],
        },
        now
      );

      const execRow = ctx.dbCtx.sqlite
        .prepare('SELECT status FROM coach_hypotheses WHERE id = ?')
        .get(execId) as { status: string };
      expect(execRow.status).toBe('open');
      const narrativeRow = ctx.dbCtx.sqlite
        .prepare('SELECT status FROM coach_hypotheses WHERE id = ?')
        .get(narrativeId) as { status: string };
      expect(narrativeRow.status).toBe('confirmed');

      // Confirmar manualmente la hipótesis ejecutable la promueve al Playbook
      const confirmPatch = await ctx.app.request(`/api/health-coach/hypotheses/${execId}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status: 'confirmed' }),
      });
      expect(confirmPatch.status).toBe(200);
      const pbAfterConfirm = await ctx.app.request('/api/health-coach/playbook?status=observing', { headers });
      const pbAfterBody = (await pbAfterConfirm.json()) as { items: Array<{ hypothesisId: number | null }> };
      expect(pbAfterBody.items.some((e) => e.hypothesisId === execId)).toBe(true);

      // POST /scientist/discover descubre y promueve patrones reales
      for (let i = 39; i >= 0; i -= 1) {
        const dIso = shiftDateIso(endIso, -i);
        const short = i % 3 === 0;
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: dIso,
            steps: 8000,
            sleepMinutes: short ? 350 : 470,
            hrvMs: short ? 45 : 75,
            restingHrBpm: short ? 62 : 52,
          },
          'google_health'
        );
      }
      const discRes = await ctx.app.request(`/api/health-coach/scientist/discover?rangeEnd=${endIso}`, {
        method: 'POST',
        headers,
      });
      expect(discRes.status).toBe(200);
      const discBody = (await discRes.json()) as { discoveredCount: number; promotedToPlaybook: number };
      expect(discBody.discoveredCount).toBeGreaterThanOrEqual(1);
      expect(discBody.promotedToPlaybook).toBeGreaterThanOrEqual(1);
    } finally {
      ctx.dbCtx.close();
    }

    // Verify ensureCoachV2Reset wipes legacy v1 coach_runs/hypotheses while keeping workouts & health_daily_logs
    const sqlite = new Database(':memory:');
    try {
      runMigrations(sqlite);
      const ts = Math.floor(Date.now() / 1000);
      sqlite.exec("DELETE FROM app_settings WHERE key = 'coach.schema_version'");
      sqlite
        .prepare(
          `INSERT INTO coach_runs (period, range_start, range_end, strategy, models_json, status, created_at, updated_at)
           VALUES ('day', '2026-10-01', '2026-10-01', 'single-v1', '{}', 'done', ?, ?)`
        )
        .run(ts, ts);
      sqlite
        .prepare(
          `INSERT INTO coach_hypotheses (text, metrics_json, status, created_run_id, created_at, updated_at)
           VALUES ('Legacy sin regla', '[]', 'open', 1, ?, ?)`
        )
        .run(ts, ts);
      sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, created_at, updated_at)
           VALUES ('Torso', '2026-10-01', ?, 50, ?, ?)`
        )
        .run(ts, ts, ts);
      sqlite
        .prepare(
          `INSERT INTO health_daily_logs (date_iso, steps, updated_at) VALUES ('2026-10-01', 9000, ?)`
        )
        .run(ts);

      runMigrations(sqlite);

      expect(
        (sqlite.prepare('SELECT COUNT(*) AS c FROM coach_runs').get() as { c: number }).c
      ).toBe(0);
      expect(
        (sqlite.prepare('SELECT COUNT(*) AS c FROM coach_hypotheses').get() as { c: number }).c
      ).toBe(0);
      expect(
        (sqlite.prepare('SELECT COUNT(*) AS c FROM fitness_workouts').get() as { c: number }).c
      ).toBe(1);
      expect(
        (sqlite.prepare('SELECT COUNT(*) AS c FROM health_daily_logs').get() as { c: number }).c
      ).toBe(1);
    } finally {
      sqlite.close();
    }
  });

  it('guards tools against invalid/NaN LLM args and handles unaligned Float32 blobs safely', async () => {
    const { decodeFloat32Blob, encodeFloat32Blob } = await import(
      '../src/server/services/health-coach/playbook-store.js'
    );
    const { createInvestigatorToolbox } = await import(
      '../src/server/services/health-coach/tools.js'
    );

    // Unaligned slice (byteOffset % 4 === 1) must not throw RangeError
    const raw = encodeFloat32Blob([0.25, 0.5, 0.75]);
    const unaligned = Buffer.concat([Buffer.from([0xff]), raw]).subarray(1);
    expect(unaligned.byteOffset % 4).toBe(1);
    const decoded = decodeFloat32Blob(unaligned);
    expect(decoded).toHaveLength(3);
    expect(decoded[0]).toBeCloseTo(0.25, 5);

    // Tools tolerate malformed/NaN args cleanly without RangeError
    const ctx = createTestContext();
    try {
      const analytics = ctx.healthCoach.getAnalytics('day', '2026-12-06');
      const evidenceMap = new Map();
      const toolbox = createInvestigatorToolbox({
        rangeEnd: '2026-12-06',
        dayMap: new Map(),
        dailyLogs: [],
        bodyMetrics: [],
        workouts: [],
        goals: { sleepMinutes: 450, stepsWeekly: 56000 },
        analytics,
        memory: {} as never,
        sessionEvidence: evidenceMap,
      });

      const emptyEx = await toolbox.execute('inspect_exercise_deep', { exerciseName: '' });
      expect(emptyEx.summary).toContain('exerciseName');

      const badDate = await toolbox.execute('inspect_day_timeline', {
        dateIso: 'hoy',
        radiusDays: 'dos',
      });
      expect(badDate.summary).toContain('Ventana');

      const badPcorr = await toolbox.execute('query_partial_correlation', {
        metricA: 'hrvMs',
        metricB: 'sleepMinutes',
        controlMetric: 'steps',
        lagDays: 'ayer',
        windowDays: 'noventa',
      });
      expect(badPcorr.evidenceIds).toEqual([]);

      // 1. inspect_climbing_sessions sin sesiones
      const noClimb = await toolbox.execute('inspect_climbing_sessions', {});
      expect(noClimb.summary).toContain('No hay sesiones');
      expect(noClimb.evidenceIds).toHaveLength(1);

      // 2. query_conditioned_split con esquema inválido
      const badSplit = await toolbox.execute('query_conditioned_split', {
        conditionMetric: 'metric_inexistente',
        op: '??',
        ref: 'value',
        value: 1,
        outcomeMetric: 'sleepMinutes',
        lagDays: 0,
      });
      expect(badSplit.summary).toContain('Parámetros inválidos');
      expect(badSplit.evidenceIds).toEqual([]);

      // 3. test_hypothesis_rule con regla inválida
      const badHyp = await toolbox.execute('test_hypothesis_rule', { rule: { bad: true } });
      expect(badHyp.summary).toContain('Regla inválida');
      expect(badHyp.evidenceIds).toEqual([]);

      // 4. inspect_exercise_deep para ejercicio inexistente
      const missingEx = await toolbox.execute('inspect_exercise_deep', {
        exerciseName: 'EjercicioFantasma',
      });
      expect(missingEx.summary).toContain('Sin sesiones registradas');
      expect(missingEx.evidenceIds).toEqual([]);

      // 5. Herramienta desconocida
      const unknownTool = await toolbox.execute('nonexistent_tool', {});
      expect(unknownTool.summary).toBe('Herramienta desconocida: nonexistent_tool');
      expect(unknownTool.evidenceIds).toEqual([]);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('cubre inspect_climbing_sessions con rutas, inspect_exercise_deep no-weight y deduplicación en runInvestigatorV2', async () => {
    const endIso = '2026-12-06';
    const ctx = createTestContext();
    try {
      // Seed ejercicio bodyweight/assisted para probar inspect_exercise_deep no-'weight'
      const pullup = ctx.fitness.createExercise({
        name: 'Dominadas asistidas',
        muscleGroup: 'back',
        equipment: 'machine',
        loadMode: 'assisted',
      });

      for (let i = 54; i >= 0; i -= 1) {
        const dIso = shiftDateIso(endIso, -i);
        const prevPre = (i + 1) % 3 === 0;
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: dIso,
            steps: 8000,
            activeMinutes: 45,
            sleepMinutes: prevPre ? 365 : 465,
            restingHrBpm: 54,
            hrvMs: 60,
          },
          'google_health'
        );
        if (i % 3 === 0) {
          ctx.fitness.createWorkout({
            name: 'Tirón asistido',
            dateIso: dIso,
            durationMinutes: 50,
            preWorkout: true,
            sets: [{ exerciseId: pullup.id, equipment: 'machine', weightKg: 15, reps: 8, isCompleted: true }],
          });
        }
      }

      // Añadir sesiones de escalada indoor con flash y proyectos fallidos
      ctx.fitness.createWorkout({
        sessionKind: 'indoor_climbing',
        name: 'Natural Climb Flash',
        dateIso: shiftDateIso(endIso, -1),
        durationMinutes: 70,
        climbingRoutes: [
          { colors: ['yellow'], attempts: 1, isCompleted: true },
          { colors: ['purple'], manualGrade: '6B+', attempts: 3, isCompleted: false },
        ],
      });

      const dataset = ctx.healthCoach['loadBaseDataset']('day', endIso);
      const { dailyLogs, bodyMetrics, workouts, goals } = dataset;
      const analytics = ctx.healthCoach.getAnalytics('day', endIso, '30d');
      const { payload: digestPayload, fullInput } = ctx.healthCoach['buildLlmPayload']('day', endIso, {
        scope: 'overview',
        inputMode: 'digest',
        preloaded: { dataset, analytics, todayIso: endIso },
      });
      const dayMap = buildDayFeatureMap({
        dailyLogs,
        workouts,
        startIso: shiftDateIso(endIso, -89),
        endIso,
        timeZone: ctx.config.timeZone,
      });

      const sessionEvidence = new Map<string, CoachEvidenceItemDTO>();
      const memory = {
        syncIndex: async () => {},
        searchSimilar: async () => [],
        getLikedExamples: () => [],
      } as unknown as EpisodeMemoryService;

      const toolbox = createInvestigatorToolbox({
        rangeEnd: endIso,
        goals,
        analytics,
        dayMap,
        dailyLogs,
        bodyMetrics,
        workouts,
        memory,
        sessionEvidence,
      });

      const climbRes = await toolbox.execute('inspect_climbing_sessions', { limit: 5 });
      expect(climbRes.evidenceIds[0]).toMatch(/^tool:climb:/);
      const climbData = climbRes.data as {
        sessions: Array<{ totalRoutes: number; completedRoutes: number; flashCount: number }>;
      };
      expect(climbData.sessions).toHaveLength(1);
      expect(climbData.sessions[0]).toMatchObject({
        totalRoutes: 2,
        completedRoutes: 1,
        flashCount: 1,
      });

      const nonWeightRes = await toolbox.execute('inspect_exercise_deep', {
        exerciseName: 'Dominadas asistidas',
      });
      expect(nonWeightRes.evidenceIds[0]).toMatch(/^tool:ex:/);
      const exMatches = (nonWeightRes.data as { matches: Array<{ bestE1RmKg: number | null }> }).matches;
      expect(exMatches.length).toBeGreaterThanOrEqual(1);
      expect(exMatches[0]?.bestE1RmKg).toBeNull();

      // runInvestigatorV2: persiste/promueve hipotesis_ejecutables confirmada, ignora refutada y no resucita refutadas/archivadas
      const { runInvestigatorV2 } = await import(
        '../src/server/services/health-coach/investigator.js'
      );
      const confirmedRule = {
        condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
        outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
        minSamplesPerGroup: 5,
      } as const;
      const refutedRule = {
        condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
        outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'down' },
        minSamplesPerGroup: 5,
      } as const;

      const validOutput = {
        titular: 'El pre-entreno recorta el sueño posterior',
        resumen: 'Tras días con pre-entreno dormiste 365 min frente a 465 min sin él.',
        logros: [],
        alertas: [],
        comparativa: [],
        diagnostico_cruzado: [],
        sugerencias: [{ texto: 'Evita estimulantes tarde para recuperar 465 min de sueño.' }],
        hipotesis_nuevas: [],
        hipotesis_revisadas: [],
        hipotesis_ejecutables: [
          {
            titulo: 'Pre-entreno recorta sueño',
            dominio: 'sleep_autonomic',
            texto: 'Cuando tomas pre-entreno duermes menos la noche siguiente.',
            metricas: ['hasPreWorkout', 'sleepMinutes'],
            regla: confirmedRule,
          },
          {
            titulo: 'Pre-entreno hunde HRV',
            dominio: 'sleep_autonomic',
            texto: 'Regla refutada no debe crearse.',
            metricas: ['hasPreWorkout', 'hrvMs'],
            regla: refutedRule,
          },
        ],
      };

      const fakeLlm = {
        chatJson: async () => ({
          data: validOutput,
          model: 'test-model',
          raw: JSON.stringify(validOutput),
          ms: 10,
          promptTokens: 20,
          completionTokens: 20,
        }),
      } as unknown as LlmClient;

      // Sembrar 3 entradas active con rule_json = NULL para evitar que discoverHypothesisCandidates consuma el patrón bajo prueba
      const seedTs = Math.floor(Date.now() / 1000);
      for (const idx of [1, 2, 3]) {
        ctx.dbCtx.sqlite
          .prepare(
            `INSERT INTO coach_playbook (slug, domain, title, summary, rule_json, confidence, status, created_at, updated_at)
             VALUES (?, 'carga', ?, 'Seed activo', NULL, 'media', 'active', ?, ?)`
          )
          .run(`seed-active-${idx}`, `Seed ${idx}`, seedTs, seedTs);
      }

      const run1 = await runInvestigatorV2({
        sqlite: ctx.dbCtx.sqlite,
        llm: fakeLlm,
        model: 'test-model',
        maxToolRounds: 0,
        period: 'day',
        scope: 'overview',
        rangeEnd: endIso,
        goals,
        fullInput,
        analytics,
        digestPayload: digestPayload as Record<string, unknown>,
        dayMap,
        dailyLogs,
        bodyMetrics,
        workouts,
        memory,
      });

      expect(run1.createdHypothesisIds).toHaveLength(1);
      const hypId = run1.createdHypothesisIds[0]!;
      const hypRow = ctx.dbCtx.sqlite
        .prepare('SELECT status FROM coach_hypotheses WHERE id = ?')
        .get(hypId) as { status: string };
      expect(hypRow.status).toBe('confirmed');

      const pbRow = ctx.dbCtx.sqlite
        .prepare('SELECT id, status FROM coach_playbook WHERE hypothesis_id = ?')
        .get(hypId) as { id: number; status: string } | undefined;
      expect(pbRow?.status).toBe('observing');

      // Marcar hipótesis como refutada y regla playbook como archivada -> NO debe resucitar en siguiente run
      ctx.dbCtx.sqlite.prepare("UPDATE coach_hypotheses SET status = 'refuted' WHERE id = ?").run(hypId);
      ctx.dbCtx.sqlite.prepare("UPDATE coach_playbook SET status = 'archived' WHERE id = ?").run(pbRow!.id);

      const run2 = await runInvestigatorV2({
        sqlite: ctx.dbCtx.sqlite,
        llm: fakeLlm,
        model: 'test-model',
        maxToolRounds: 0,
        period: 'day',
        scope: 'overview',
        rangeEnd: endIso,
        goals,
        fullInput,
        analytics,
        digestPayload: digestPayload as Record<string, unknown>,
        dayMap,
        dailyLogs,
        bodyMetrics,
        workouts,
        memory,
      });
      expect(run2.createdHypothesisIds).toEqual([]);
    } finally {
      ctx.dbCtx.close();
    }
  });
});
