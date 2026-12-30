import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import {
  buildCoachInput,
  buildCoachLlmDigest,
  buildCoachPresetsAnalytics,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../src/server/services/analytics/index.js';
import { buildEditorialGuidance } from '../src/server/services/health-coach/editorial-cadence.js';
import { sanitizeInvestigatorNote } from '../src/server/services/health-coach/investigator.js';
import { coachOutputSchema } from '../src/server/services/health-coach/schemas.js';
import {
  detectProseDegenerationIssues,
  verifyCoachOutputV2,
} from '../src/server/services/health-coach/verifier.js';
import { shiftDateIso } from '../src/server/utils/time.js';
import type { CoachOutputDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-coach-antiloop-'));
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

function makeDaily(dateIso: string, overrides: Partial<HealthDailyRow> = {}): HealthDailyRow {
  return {
    dateIso,
    steps: 8200,
    distanceMeters: 6000,
    activeCaloriesKcal: 620,
    totalCaloriesKcal: 2950,
    activeMinutes: 65,
    sleepMinutes: 445,
    sleepDeepMinutes: 90,
    sleepRemMinutes: 95,
    sleepLightMinutes: 260,
    sleepAwakeMinutes: 12,
    sleepStartAt: `${dateIso}T01:40:00`,
    sleepEndAt: `${dateIso}T09:05:00`,
    sleepSessions: 1,
    restingHrBpm: 58,
    hrvMs: 84,
    ...overrides,
  };
}

function makeSquatWorkout(id: number, dateIso: string, weightKg: number): WorkoutLogRow {
  const [y, m, d] = dateIso.split('-').map(Number);
  const startedAt = Math.floor(Date.UTC(y!, m! - 1, d!, 17, 0, 0) / 1000);
  return {
    id,
    dateIso,
    startedAt,
    durationMinutes: 64,
    name: 'Pierna',
    routineName: 'Pierna',
    preWorkout: false,
    notes: null,
    source: 'manual',
    exerciseType: 'STRENGTH_TRAINING',
    activityKind: 'strength',
    linkedSource: null,
    caloriesKcal: 500,
    avgHrBpm: 122,
    activeZoneMinutes: 52,
    sets: [
      {
        exerciseId: 52,
        exerciseName: 'Sentadilla libre',
        muscleGroup: 'quads',
        secondaryMuscles: ['glutes'],
        equipment: 'barbell',
        loadMode: 'weight',
        loadUnit: null,
        loadLabel: null,
        setNumber: 1,
        setType: 'normal',
        weightKg,
        reps: 6,
        rir: 2,
        isCompleted: true,
        isPr: weightKg >= 95,
      },
    ],
  };
}

function makeClimbingWorkout(id: number, dateIso: string): WorkoutLogRow {
  const [y, m, d] = dateIso.split('-').map(Number);
  const startedAt = Math.floor(Date.UTC(y!, m! - 1, d!, 18, 0, 0) / 1000);
  return {
    id,
    dateIso,
    startedAt,
    durationMinutes: 140,
    name: 'Escalada indoor',
    routineName: null,
    preWorkout: true,
    notes: null,
    source: 'manual',
    exerciseType: 'INDOOR_CLIMBING',
    activityKind: 'indoor_climbing',
    linkedSource: null,
    caloriesKcal: 980,
    avgHrBpm: 121,
    activeZoneMinutes: 110,
    sets: [],
  };
}

function buildCleanReport(refId: string, overrides: Partial<CoachOutputDTO> = {}): CoachOutputDTO {
  return {
    titular: 'Descanso corto al despertar y foco en recuperación',
    resumen:
      'Hoy amaneces con 250 min de sueño neto y HRV en 70.6 ms tras una caída del 20.7% frente a los 89 ms de ayer.',
    logros: [],
    alertas: [
      {
        texto: 'Tu sueño total de 250 min quedó 170 min por debajo del objetivo de 420 min.',
        metricas: ['Sueño 250 min', 'HRV 70.6 ms'],
        evidenceRefs: [refId],
      },
    ],
    comparativa: [
      {
        texto: 'La HRV bajó de 89 ms ayer a 70.6 ms hoy (-20.7%).',
        metricas: ['HRV hoy 70.6 ms', 'HRV ayer 89 ms'],
        evidenceRefs: [refId],
      },
    ],
    diagnostico_cruzado: [],
    sugerencias: [
      {
        texto: 'Prioriza movilidad suave o descanso activo hoy y busca dormir al menos 7 horas esta noche.',
      },
    ],
    hipotesis_nuevas: [],
    hipotesis_revisadas: [],
    hipotesis_ejecutables: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Coach IA — antibucles, higiene diaria y edición coherente', () => {
  it('rechaza bucles masivos en schema y detecta n-gramas repetidos, colas clonadas y cortes /n/n en verifier', () => {
    const repeatedChunk =
      'de 05:31 a 12:22 de media habitual de acostarte y despertar variable hoy, busca estabilidad en el horario nocturno ';
    const massiveRunaway = buildCleanReport('day:2026-12-30', {
      sugerencias: [{ texto: `Prioriza dormir 7 horas ${repeatedChunk.repeat(40)}solo del/n/n` }],
    });
    expect(coachOutputSchema.safeParse(massiveRunaway).success).toBe(false);

    const mediumLoopAndClonedTail = buildCleanReport('day:2026-12-30', {
      sugerencias: [
        {
          texto:
            'Prioriza dormir 7 horas hoy busca estabilidad en el horario nocturno busca estabilidad en el horario nocturno busca estabilidad en el horario nocturno que hoy fue solo del/n/n',
        },
        {
          texto:
            'Reduce la intensidad de hoy para asimilar la carga reciente y proteger tu sueño profundo que hoy fue solo del/n/n',
        },
      ],
    });

    const issues = detectProseDegenerationIssues(mediumLoopAndClonedTail);
    expect(issues.some((i) => i.includes('Bucle de repetición'))).toBe(true);
    expect(issues.some((i) => i.includes('clonadas'))).toBe(true);
    expect(issues.some((i) => i.includes("('/n')"))).toBe(true);

    const ver = verifyCoachOutputV2({
      output: mediumLoopAndClonedTail,
      evidenceById: {
        'day:2026-12-30': {
          id: 'day:2026-12-30',
          kind: 'day',
          domain: 'día',
          title: '2026-12-30',
          summary: '250 min sueño · HRV 70.6 ms',
          metrics: { sleepMinutes: 250, hrvMs: 70.6 },
          confidence: 'alta',
        },
      },
      groundingData: {
        sleep: 250,
        goal: 420,
        delta: -170,
        hrvToday: 70.6,
        hrvPrev: 89,
        hrvDeltaPct: -20.7,
      },
    });
    expect(ver.passed).toBe(false);
  });

  it('sanitizeInvestigatorNote elimina bloques JSON espurios del investigador para no contaminar synthesis', () => {
    const rawWithJson =
      '### Hallazgos Clave\n* Caída de HRV tras sueño corto de 250 min.\n\n```json\n{\n  "titular": "Esquema inventado",\n  "sugerencias": [{"accion": "Dormir"}]\n}\n```';
    const cleaned = sanitizeInvestigatorNote(rawWithJson);
    expect(cleaned).toBe('### Hallazgos Clave\n* Caída de HRV tras sueño corto de 250 min.');
    expect(cleaned).not.toContain('```');
    expect(cleaned).not.toContain('"titular"');

    expect(sanitizeInvestigatorNote('```json\n{"titular":"Solo JSON"}\n```')).toBeNull();
  });

  it('repara salida con bucle/truncamiento /n/n, corta bucles SSE en tiempo real y conserva doneSnapshot previo si persiste', async () => {
    let phase = 'clean_seed';
    const seenReasoningEfforts: Array<string | undefined> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/embeddings')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        reasoning_effort?: string;
        messages?: Array<{ role: string; content: string }>;
        response_format?: { json_schema?: { name?: string } };
      };
      if (!body.response_format?.json_schema?.name) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    'Resumen breve de investigación.\n```json\n{"titular":"No debe pasar a synthesis"}\n```',
                },
              },
            ],
            usage: { prompt_tokens: 30, completion_tokens: 15 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      seenReasoningEfforts.push(body.reasoning_effort);
      const isLengthRetry = body.reasoning_effort === 'none';
      const isRepair = (body.messages ?? []).some(
        (m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('verificador determinista')
      );
      // Verify investigator JSON block was stripped before synthesis
      const leakedJsonInAssistant = (body.messages ?? []).some(
        (m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.includes('No debe pasar a synthesis')
      );
      expect(leakedJsonInAssistant).toBe(false);

      if (phase === 'sse_runaway_stream' && !isLengthRetry) {
        const loopUnit =
          'de 05:31 a 12:22 de media habitual de acostarte y despertar variable hoy busca estabilidad nocturna ';
        const frames = [
          `data: ${JSON.stringify({ choices: [{ delta: { content: '{"titular":"T","resumen":"R","sugerencias":[{"texto":"' } }] })}\n\n`,
          ...Array.from({ length: 12 }, () => `data: ${JSON.stringify({ choices: [{ delta: { content: loopUnit } }] })}\n\n`),
          'data: [DONE]\n\n',
        ].join('');
        return new Response(frames, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      const out =
        phase === 'clean_seed' || (phase === 'sse_runaway_stream' && isLengthRetry)
          ? buildCleanReport('day:2026-12-20')
          : phase === 'repairable_loop'
            ? isRepair
              ? buildCleanReport('day:2026-12-20')
              : buildCleanReport('day:2026-12-20', {
                  sugerencias: [
                    {
                      texto:
                        'Prioriza dormir 7 horas busca estabilidad en tu horario nocturno busca estabilidad en tu horario nocturno busca estabilidad en tu horario nocturno que hoy fue solo del/n/n',
                    },
                  ],
                })
            : buildCleanReport('day:2026-12-20', {
                sugerencias: [
                  {
                    texto:
                      'Bucle persistente sin arreglo busca estabilidad en tu horario nocturno busca estabilidad en tu horario nocturno busca estabilidad en tu horario nocturno que hoy fue solo del/n/n',
                  },
                ],
              });

      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(out) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 100, completion_tokens: 80 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createTestContext(mockFetch);
    try {
      for (let i = 7; i >= 0; i -= 1) {
        const iso = shiftDateIso('2026-12-20', -i);
        ctx.googleHealth.upsertDailyLog(
          makeDaily(iso, i === 0 ? { sleepMinutes: 250, hrvMs: 70.6 } : { sleepMinutes: 420, hrvMs: 89 }),
          'google_health'
        );
      }

      // 1. Repairable loop gets caught by verifier and repaired cleanly
      phase = 'repairable_loop';
      const repairedRun = await ctx.healthCoach.generate('day', '2026-12-20', { force: true });
      expect(repairedRun.status).toBe('done');
      expect(repairedRun.verification?.repaired).toBe(true);
      expect(repairedRun.verification?.passed).toBe(true);
      expect(repairedRun.output?.sugerencias[0]?.texto).not.toContain('/n/n');

      // 1b. SSE runaway loop gets cancelled mid-stream and recovered cleanly via reasoning_effort='none' retry
      phase = 'sse_runaway_stream';
      const recoveredStreamRun = await ctx.healthCoach.generate('day', '2026-12-20', { force: true });
      expect(recoveredStreamRun.status).toBe('done');
      expect(seenReasoningEfforts).toContain('none');

      // 2. Unrepairable degeneration throws and preserves the previous clean report instead of overwriting with garbage
      phase = 'unrepairable_loop';
      await expect(
        ctx.healthCoach.generate('day', '2026-12-20', { force: true })
      ).rejects.toThrow(/degenerado o truncado/);

      const preserved = ctx.healthCoach.getRun(repairedRun.id);
      expect(preserved?.status).toBe('done');
      expect(preserved?.output?.sugerencias[0]?.texto).toBe(
        'Prioriza movilidad suave o descanso activo hoy y busca dormir al menos 7 horas esta noche.'
      );
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('regenerar hoy desde la UI antes de las 21:00 mantiene edition=morning, evita worst_30d falsos y no bloquea el cierre nocturno', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T12:55:00+01:00'));

    const ntfyTitles: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://ntfy.example.com')) {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { title?: string };
        ntfyTitles.push(String(payload.title ?? ''));
        return new Response(JSON.stringify({ id: 'n1' }), {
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
        response_format?: { json_schema?: { name?: string } };
      };
      if (!body.response_format?.json_schema?.name) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: JSON.stringify(buildCleanReport('day:2026-12-30')) },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 80, completion_tokens: 60 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ctx = createTestContext(mockFetch);
    try {
      ctx.settings.update({
        coachEnabled: true,
        ntfyEnabled: true,
        ntfyBaseUrl: 'https://ntfy.example.com',
        ntfyTopic: 'petao-test',
        coachEveningEnabled: true,
        coachEveningTime: '21:00',
      });

      for (let i = 12; i >= 1; i -= 1) {
        ctx.googleHealth.upsertDailyLog(
          makeDaily(shiftDateIso('2026-12-30', -i), {
            steps: 7500,
            activeMinutes: 70,
            sleepMinutes: 420,
            hrvMs: 89,
          }),
          'google_health'
        );
      }
      // Partial morning data on 2026-12-30 at 12:55
      ctx.googleHealth.upsertDailyLog(
        makeDaily('2026-12-30', {
          steps: 1232,
          activeMinutes: 0,
          activeCaloriesKcal: 72,
          totalCaloriesKcal: 1099,
          sleepMinutes: 250,
          sleepStartAt: '2026-12-30T05:31:00',
          sleepEndAt: '2026-12-30T12:22:00',
          sleepSessions: 2,
          hrvMs: 70.6,
        }),
        'google_health'
      );

      const cookie = await loginCookie(ctx);
      const regenRes = await ctx.app.request('/api/health-coach/generate', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ period: 'day', rangeStart: '2026-12-30', force: true }),
      });
      expect(regenRes.status).toBe(200);
      const middayRun = (await regenRes.json()) as {
        id: number;
        edition: string;
        input: {
          activity?: {
            steps?: { flags?: string[] };
            activeMinutes?: { flags?: string[] };
            restDays?: number;
          };
          sleep?: Record<string, unknown>;
        };
      };

      // Must remain 'morning' during the day, without bogus worst_30d flags on partial counters
      expect(middayRun.edition).toBe('morning');
      expect(middayRun.input.activity?.steps?.flags ?? []).not.toContain('worst_30d');
      expect(middayRun.input.activity?.activeMinutes?.flags ?? []).not.toContain('worst_30d');
      expect(middayRun.input.activity?.restDays).toBeUndefined();
      expect(middayRun.input.sleep?.bedtime).toBe('05:31');
      expect(middayRun.input.sleep?.waketime).toBe('12:22');
      expect(middayRun.input.sleep?.sleepSessions).toBe(2);
      expect(middayRun.input.sleep?.avgBedtime).toBeUndefined();

      // And at 21:05, evening automatic close MUST still run and upgrade edition to 'final'
      vi.setSystemTime(new Date('2026-12-30T21:05:00+01:00'));
      const eveningRes = await ctx.healthCoach.checkEveningAndRun(
        new Date('2026-12-30T21:05:00+01:00')
      );
      expect(eveningRes).toEqual({ triggered: true, reason: 'evening', processed: 1 });
      expect(ntfyTitles.some((t) => t.includes('Informe IA nocturno (2026-12-30)'))).toBe(true);

      const closedRow = ctx.dbCtx.sqlite
        .prepare('SELECT edition, status FROM coach_runs WHERE id = ?')
        .get(middayRun.id) as { edition: string; status: string };
      expect(closedRow).toEqual({ edition: 'final', status: 'done' });
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('en informe diario no promociona progresiones de sentadilla de días previos ni inyecta señales crónicas en tregua en topSignals', () => {
    const dailyLogs: HealthDailyRow[] = [];
    for (let i = 15; i >= 0; i -= 1) {
      dailyLogs.push(makeDaily(shiftDateIso('2026-12-30', -i)));
    }
    const workouts: WorkoutLogRow[] = [
      makeSquatWorkout(1, '2026-12-18', 88),
      makeSquatWorkout(2, '2026-12-26', 93), // Progresión en sentadilla hace 4 días
      makeClimbingWorkout(3, '2026-12-20'),
      makeClimbingWorkout(4, '2026-12-24'),
      makeClimbingWorkout(5, '2026-12-29'),
    ];
    const goals = { sleepMinutes: 420, stepsWeekly: 56500, weightKg: null };

    // En el día de sentadilla (2026-12-26) SÍ aparece exercise_progression
    const squatDayAnalytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-26',
      window: '30d',
      dailyLogs: dailyLogs.filter((d) => d.dateIso <= '2026-12-26'),
      bodyMetrics: [],
      workouts: workouts.filter((w) => w.dateIso <= '2026-12-26'),
      goals,
      todayIso: '2026-12-26',
    });
    expect(squatDayAnalytics.signals.some((s) => s.kind === 'exercise_progression')).toBe(true);

    // En 2026-12-30 (sin entreno de fuerza hoy), NO aparece exercise_progression como logro del día,
    // mientras que en vista semanal SÍ se mantiene.
    const restDayAnalytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-30',
      window: '30d',
      dailyLogs,
      bodyMetrics: [],
      workouts,
      goals,
      todayIso: '2026-12-30',
    });
    expect(restDayAnalytics.signals.some((s) => s.kind === 'exercise_progression')).toBe(false);

    const weekAnalytics = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-12-21',
      window: '30d',
      dailyLogs: dailyLogs.filter((d) => d.dateIso <= '2026-12-27'),
      bodyMetrics: [],
      workouts: workouts.filter((w) => w.dateIso <= '2026-12-27'),
      goals,
      todayIso: '2026-12-30',
    });
    expect(weekAnalytics.signals.some((s) => s.kind === 'exercise_progression')).toBe(true);

    // Si ayer (2026-12-29) ya alertó de subgroup_imbalance, hoy entra en tregua y sale de overview_digest.topSignals
    const guidance = buildEditorialGuidance({
      period: 'day',
      edition: 'morning',
      rangeEnd: '2026-12-30',
      analytics: {
        ...restDayAnalytics,
        signals: [
          ...restDayAnalytics.signals,
          {
            id: 'subgroup_imbalance',
            kind: 'subgroup_imbalance',
            preset: 'strength_volume',
            severity: 'warning',
            direction: 'neutral',
            title: 'Antagonistas de escalada sin cubrir (3)',
            summary: 'Foco pendiente en Delt. post., Rotad. / Serrato, Ext. muñeca.',
            metricLabels: ['effectiveSets'],
            value: 3,
            baseline: 19,
            unit: 'subgrupos',
            confidence: 'alta',
            score: 71,
          },
        ],
      },
      recentReports: [
        {
          rangeStart: '2026-12-29',
          rangeEnd: '2026-12-29',
          edition: 'final',
          output: buildCleanReport('sig:subgroup_imbalance', {
            titular: 'Escalada sólida',
            alertas: [
              {
                texto: 'Déficit en antagonistas y subgrupos pendientes de escalada.',
                metricas: ['Subgrupos pendientes: 3'],
                evidenceRefs: ['sig:subgroup_imbalance'],
              },
            ],
          }),
        },
      ],
    });
    expect(guidance.mutedChronicTopics.map((m) => m.topic)).toContain('training_plateau_volume');

    const fullInput = buildCoachInput({
      period: 'day',
      rangeStart: '2026-12-30',
      edition: 'morning',
      dailyLogs,
      bodyMetrics: [],
      workouts,
      goals,
      todayIso: '2026-12-30',
    });
    const digest = buildCoachLlmDigest({
      scope: 'overview',
      input: fullInput,
      analytics: {
        ...restDayAnalytics,
        signals: [
          ...restDayAnalytics.signals,
          {
            id: 'subgroup_imbalance',
            kind: 'subgroup_imbalance',
            preset: 'strength_volume',
            severity: 'warning',
            direction: 'neutral',
            title: 'Antagonistas de escalada sin cubrir (3)',
            summary: 'Foco pendiente en Delt. post., Rotad. / Serrato, Ext. muñeca.',
            metricLabels: ['effectiveSets'],
            value: 3,
            baseline: 19,
            unit: 'subgrupos',
            confidence: 'alta',
            score: 71,
          },
        ],
      },
      editorialGuidance: guidance,
    });
    const topSignals = (digest.payload.topSignals as Array<{ id: string }>) ?? [];
    expect(topSignals.some((s) => s.id === 'subgroup_imbalance')).toBe(false);
  });
});
