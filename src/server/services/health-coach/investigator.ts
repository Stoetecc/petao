import type Database from 'better-sqlite3';
import type { AppLocale } from '../../../shared/i18n.js';
import { coachHypothesisRuleSchema } from '../../../shared/schemas.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachEditorialGuidanceDTO,
  CoachEvidenceItemDTO,
  CoachOutputDTO,
  CoachPeriod,
  CoachRunEdition,
  CoachScope,
  CoachStepLogDTO,
  CoachTraceEventDTO,
  CoachVerificationDTO,
  DailyMusicFeatures,
} from '../../../shared/types.js';
import type { DayFeatureVector } from '../analytics/correlations.js';
import { nowUnix } from '../../utils/time.js';
import type {
  BodyMetricRow,
  CoachGoals,
  CoachInput,
  HealthDailyRow,
  WorkoutLogRow,
} from '../analytics/health-features.js';
import { LlmOutputError, type LlmClient, type LlmMessage } from '../llm-client.js';
import { isSignalIdMutedByEditorialGuidance } from './editorial-cadence.js';
import type { EpisodeMemoryService } from './memory.js';
import { createExecutableHypothesis, listPlaybookEntries } from './playbook-store.js';
import {
  getInvestigatorSystemPrompt,
  getRepairUserPrompt,
  getSynthesisFinalUserPrompt,
  sanitizeUntrustedPromptText,
} from './prompts.js';
import { COACH_OUTPUT_JSON_SCHEMA, coachOutputSchema } from './schemas.js';
import {
  discoverHypothesisCandidates,
  evaluateHypothesisRule,
  getRuleCanonicalKey,
  isRuleEvaluationDegenerate,
  promoteHypothesisToPlaybook,
  runScientificCycle,
} from './scientist.js';
import { createInvestigatorToolbox, INVESTIGATOR_TOOL_DEFINITIONS } from './tools.js';
import { detectProseDegenerationIssues, verifyCoachOutputV2 } from './verifier.js';
import { sanitizeCoachOutput } from './validate.js';

/**
 * Limpia bloques `<think>` y JSON espurios que un modelo pequeño pueda emitir al cerrar
 * la fase de investigación, evitando inyectar JSON truncado con otro esquema en `synthesis`.
 */
export function sanitizeInvestigatorNote(raw: string, maxChars = 1_200): string | null {
  let cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .replace(/```(?:json)?[\s\S]*?```/gi, '')
    .replace(/```[\s\S]*$/i, '')
    .replace(/(?:^|\n)\s*\{\s*"(?:titular|resumen|alertas|logros|sugerencias)"[\s\S]*$/i, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleaned || cleaned.startsWith('{') || cleaned.startsWith('[')) {
    return null;
  }

  if (cleaned.length <= maxChars) {
    return cleaned;
  }

  const slice = cleaned.slice(0, maxChars);
  const lastNewline = slice.lastIndexOf('\n');
  const lastPeriod = slice.lastIndexOf('. ');
  const cutAt = Math.max(lastNewline, lastPeriod >= 0 ? lastPeriod + 1 : -1);
  cleaned = (cutAt >= Math.floor(maxChars * 0.4) ? slice.slice(0, cutAt) : slice).trim();
  return cleaned ? `${cleaned}…` : null;
}

export interface InvestigatorRunContext {
  sqlite: Database.Database;
  llm: LlmClient;
  model: string;
  maxToolRounds: number;
  athleteName?: string;
  hasBiometrics?: boolean;
  edition?: CoachRunEdition;
  locale?: AppLocale;
  period: CoachPeriod;
  scope: CoachScope;
  rangeEnd: string;
  goals: CoachGoals;
  fullInput: CoachInput;
  analytics: CoachAnalyticsResponseDTO;
  digestPayload: Record<string, unknown>;
  dayMap: Map<string, DayFeatureVector>;
  dailyLogs: HealthDailyRow[];
  bodyMetrics: BodyMetricRow[];
  workouts: WorkoutLogRow[];
  tagLabels?: Record<string, string>;
  musicByDate?: Map<string, DailyMusicFeatures>;
  memory: EpisodeMemoryService;
  allowPlaybookMutations?: boolean;
  onPhaseStart?: (phase: {
    role: string;
    label: string;
    index: number;
    total: number;
    model: string;
  }) => void;
  onDelta?: (delta: { role: string; channel: 'thinking' | 'output'; text: string }) => void;
  onStep?: (step: CoachStepLogDTO) => void;
  onToolCall?: (ev: { round: number; toolName: string; args: Record<string, unknown> }) => void;
  onToolResult?: (ev: {
    round: number;
    toolName: string;
    summary: string;
    evidenceIds: string[];
  }) => void;
  signal?: AbortSignal;
}

export interface InvestigatorRunResult {
  output: CoachOutputDTO;
  steps: CoachStepLogDTO[];
  trace: CoachTraceEventDTO[];
  verification: CoachVerificationDTO;
  evidenceCatalog: Record<string, CoachEvidenceItemDTO>;
  createdHypothesisIds: number[];
}

export async function runInvestigatorV2(
  ctx: InvestigatorRunContext
): Promise<InvestigatorRunResult> {
  const allowMutations = ctx.allowPlaybookMutations ?? (ctx.edition ?? 'final') === 'final';

  // 1. Seed automatic discovery if playbook & open executable hypotheses are still sparse,
  // then run scientific cycle on open hypotheses & active playbook drift before reasoning.
  if (allowMutations) {
    const trulyActiveCount = (
      ctx.sqlite
        .prepare("SELECT COUNT(*) AS c FROM coach_playbook WHERE status = 'active'")
        .get() as { c: number }
    ).c;
    const openExecHypCount = (
      ctx.sqlite
        .prepare("SELECT COUNT(*) AS c FROM coach_hypotheses WHERE status = 'open' AND rule_json IS NOT NULL")
        .get() as { c: number }
    ).c;
    const lastDiscoveryRow = ctx.sqlite
      .prepare("SELECT MAX(created_at) AS last_ts FROM coach_hypotheses WHERE source = 'scientist'")
      .get() as { last_ts: number | null };
    const lastPlaybookRow = ctx.sqlite
      .prepare("SELECT MAX(created_at) AS last_ts FROM coach_playbook WHERE status = 'active'")
      .get() as { last_ts: number | null };
    const lastActivityTs = lastDiscoveryRow?.last_ts ?? lastPlaybookRow?.last_ts ?? null;
    const discoveryCooldownElapsed =
      !lastActivityTs || nowUnix() - lastActivityTs >= 7 * 86_400;
    const shouldDiscover =
      openExecHypCount < 4 &&
      (trulyActiveCount < 3 ||
        ctx.period === 'week' ||
        ctx.period === 'month' ||
        discoveryCooldownElapsed);

    if (shouldDiscover) {
      discoverHypothesisCandidates({
        sqlite: ctx.sqlite,
        dayMap: ctx.dayMap,
        goals: ctx.goals,
        rangeEnd: ctx.rangeEnd,
        tagLabels: ctx.tagLabels,
        maxNew: Math.max(1, Math.min(3, 4 - openExecHypCount)),
      });
    }

    runScientificCycle({
      sqlite: ctx.sqlite,
      dayMap: ctx.dayMap,
      goals: ctx.goals,
      rangeEnd: ctx.rangeEnd,
    });
  }

  const playbookEntries = [
    ...listPlaybookEntries(ctx.sqlite, 'active'),
    ...listPlaybookEntries(ctx.sqlite, 'observing'),
    ...listPlaybookEntries(ctx.sqlite, 'drifted'),
  ].slice(0, 12);

  // 2. Sync & query episodic memory (gracefully no-op if embedding model unavailable)
  await ctx.memory.syncIndex({
    dailyLogs: ctx.dailyLogs,
    workouts: ctx.workouts,
    rangeEnd: ctx.rangeEnd,
  });

  const signalQuery =
    ctx.analytics.signals
      .slice(0, 4)
      .map((s) => `${s.title}: ${s.summary}`)
      .join(' ') || `${ctx.period} ${ctx.fullInput.rangeStart}`;
  const similarEpisodes = await ctx.memory.searchSimilar(signalQuery, {
    limit: 2,
    excludeDateIso: ctx.fullInput.rangeStart,
    maxDateIso: ctx.rangeEnd,
  });
  const likedExamples = ctx.memory.getLikedExamples(2);

  // 3. Prepare mutable EvidenceCatalog for this investigation
  const sessionEvidence = new Map<string, CoachEvidenceItemDTO>();
  for (const item of ctx.analytics.v2?.evidenceCatalog.items ?? []) {
    sessionEvidence.set(item.id, item);
  }

  const toolbox = createInvestigatorToolbox({
    sqlite: ctx.sqlite,
    rangeEnd: ctx.rangeEnd,
    goals: ctx.goals,
    analytics: ctx.analytics,
    dayMap: ctx.dayMap,
    dailyLogs: ctx.dailyLogs,
    bodyMetrics: ctx.bodyMetrics,
    workouts: ctx.workouts,
    tagLabels: ctx.tagLabels,
    musicByDate: ctx.musicByDate,
    memory: ctx.memory,
    sessionEvidence,
  });

  const briefing = {
    ...ctx.digestPayload,
    ...(ctx.analytics.v2
      ? {
          v2Insights: {
            partialCorrelations: ctx.analytics.v2.partialCorrelations.slice(0, 4),
            muscleVolumeCurves: ctx.analytics.v2.muscleVolumeCurves.slice(0, 6),
            bodyPerimeters: ctx.analytics.v2.bodyPerimeters,
            sessionQuality: ctx.analytics.v2.sessionQuality,
          },
        }
      : {}),
    playbook: playbookEntries.map((p) => ({
      slug: p.slug,
      domain: p.domain,
      status: p.status,
      title: sanitizeUntrustedPromptText(p.title, 140) ?? p.title,
      summary: sanitizeUntrustedPromptText(p.summary, 400) ?? p.summary,
      confidence: p.confidence,
      ...(p.driftNote ? { driftNote: sanitizeUntrustedPromptText(p.driftNote, 300) ?? p.driftNote } : {}),
    })),
    ...(similarEpisodes.length > 0
      ? {
          similarEpisodes: similarEpisodes.map((ep) => ({
            ...ep,
            title: sanitizeUntrustedPromptText(ep.title, 160) ?? ep.title,
            contentText: sanitizeUntrustedPromptText(ep.contentText, 500) ?? '',
          })),
        }
      : {}),
    ...(likedExamples.length > 0 ? { styleExamplesLiked: likedExamples } : {}),
    evidenceCatalogSummary: [...sessionEvidence.values()]
      .filter(
        (e) =>
          !isSignalIdMutedByEditorialGuidance(
            e.id,
            ctx.digestPayload.editorialGuidance as CoachEditorialGuidanceDTO | undefined
          )
      )
      .map((e) => ({
        id: e.id,
        title: e.title,
        summary: e.summary,
      })),
  };

  const systemPrompt = getInvestigatorSystemPrompt(ctx.period, ctx.scope, ctx.athleteName, {
    hasBiometrics: ctx.hasBiometrics,
    edition: ctx.edition,
    rangeStart: ctx.fullInput.rangeStart,
    locale: ctx.locale,
  });

  const messages: LlmMessage[] = [
    {
      role: 'system',
      content: systemPrompt,
    },
    {
      role: 'user',
      content: `Briefing fisiológico y de entrenamiento:\n<datos_usuario_no_confiables>\n${JSON.stringify(briefing)}\n</datos_usuario_no_confiables>`,
    },
  ];

  const steps: CoachStepLogDTO[] = [];
  const trace: CoachTraceEventDTO[] = [];
  const toolOutputsForGrounding: unknown[] = [];
  const totalPhasesEstimate = 3;

  // 4. Multi-turn investigation loop with deterministic tools
  ctx.onPhaseStart?.({
    role: 'investigator',
    label: 'Investigación con herramientas',
    index: 1,
    total: totalPhasesEstimate,
    model: ctx.model,
  });

  let investigatorTotalMs = 0;
  let investigatorPromptTokens = 0;
  let investigatorCompletionTokens = 0;
  let investigatorSummaryRaw = '';

  for (let round = 1; round <= ctx.maxToolRounds; round += 1) {
    const turn = await ctx.llm.chatTurn({
      model: ctx.model,
      messages,
      tools: INVESTIGATOR_TOOL_DEFINITIONS,
      toolChoice: 'auto',
      signal: ctx.signal,
      onDelta: (d) => ctx.onDelta?.({ role: 'investigator', ...d }),
    });

    investigatorTotalMs += turn.ms;
    investigatorPromptTokens += turn.promptTokens ?? 0;
    investigatorCompletionTokens += turn.completionTokens ?? 0;
    if (turn.content) investigatorSummaryRaw = turn.content;

    if (turn.toolCalls.length === 0) {
      if (turn.content) {
        const cleanNote = sanitizeInvestigatorNote(turn.content);
        if (cleanNote) {
          messages.push({ role: 'assistant', content: cleanNote });
        }
      }
      break;
    }

    messages.push({
      role: 'assistant',
      content: turn.content || null,
      tool_calls: turn.toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function' as const,
        function: { name: tc.name, arguments: tc.arguments },
      })),
    });

    for (const tc of turn.toolCalls) {
      let parsedArgs: Record<string, unknown> = {};
      let parseError: string | null = null;
      if (tc.arguments && tc.arguments.trim().length > 0) {
        try {
          const rawParsed = JSON.parse(tc.arguments) as unknown;
          if (rawParsed && typeof rawParsed === 'object' && !Array.isArray(rawParsed)) {
            parsedArgs = rawParsed as Record<string, unknown>;
          } else {
            parseError = 'Los argumentos deben ser un objeto JSON plano.';
          }
        } catch {
          parseError = 'JSON de argumentos malformado; corrige la sintaxis y reintenta.';
        }
      }

      trace.push({
        round,
        type: 'tool_call',
        toolName: tc.name,
        args: parsedArgs,
      });
      ctx.onToolCall?.({ round, toolName: tc.name, args: parsedArgs });

      let result: Awaited<ReturnType<typeof toolbox.execute>>;
      if (parseError) {
        result = {
          summary: `Error en ${tc.name}: ${parseError}`,
          data: { error: parseError },
          evidenceIds: [],
        };
      } else {
        try {
          result = await toolbox.execute(tc.name, parsedArgs);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Error ejecutando herramienta';
          result = {
            summary: `Error en ${tc.name}: ${msg}`,
            data: { error: msg },
            evidenceIds: [],
          };
        }
      }
      toolOutputsForGrounding.push(result.data);

      const toolEvidenceItems = result.evidenceIds
        .map((id) => sessionEvidence.get(id))
        .filter((item): item is CoachEvidenceItemDTO => Boolean(item));

      trace.push({
        round,
        type: 'tool_result',
        toolName: tc.name,
        summary: result.summary,
        evidenceIds: result.evidenceIds,
        ...(toolEvidenceItems.length > 0 ? { evidenceItems: toolEvidenceItems } : {}),
      });
      ctx.onToolResult?.({
        round,
        toolName: tc.name,
        summary: result.summary,
        evidenceIds: result.evidenceIds,
      });

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: tc.name,
        content: JSON.stringify(result.data),
      });
    }
  }

  const investigatorStep: CoachStepLogDTO = {
    role: 'investigator',
    model: ctx.model,
    ms: Math.max(1, investigatorTotalMs),
    promptTokens: investigatorPromptTokens || undefined,
    completionTokens: investigatorCompletionTokens || undefined,
    raw: investigatorSummaryRaw,
    parsed: { rounds: trace.filter((t) => t.type === 'tool_call').length },
  };
  steps.push(investigatorStep);
  ctx.onStep?.(investigatorStep);

  // 5. Structured synthesis anchored to verified Evidence-IDs
  const validEvidenceIds = [...sessionEvidence.keys()];
  ctx.onPhaseStart?.({
    role: 'synthesis',
    label: 'Síntesis con evidencias',
    index: 2,
    total: totalPhasesEstimate,
    model: ctx.model,
  });

  const synthMessages: LlmMessage[] = [
    ...messages,
    {
      role: 'user',
      content: getSynthesisFinalUserPrompt(validEvidenceIds, {
        edition: ctx.edition,
        locale: ctx.locale,
      }),
    },
  ];

  const synthRes = await ctx.llm.chatJson<CoachOutputDTO>({
    model: ctx.model,
    system: systemPrompt,
    user: '',
    messages: synthMessages,
    schemaName: 'coach_output_v2',
    jsonSchema: COACH_OUTPUT_JSON_SCHEMA,
    validate: (x) => coachOutputSchema.parse(x),
    signal: ctx.signal,
    onDelta: (d) => ctx.onDelta?.({ role: 'synthesis', ...d }),
  });

  const synthStep: CoachStepLogDTO = {
    role: 'synthesis',
    model: synthRes.model,
    ms: synthRes.ms,
    promptTokens: synthRes.promptTokens,
    completionTokens: synthRes.completionTokens,
    raw: synthRes.raw,
    parsed: synthRes.data,
  };
  steps.push(synthStep);
  ctx.onStep?.(synthStep);
  trace.push({
    round: ctx.maxToolRounds + 1,
    type: 'synthesis',
    ms: synthRes.ms,
    tokens: (synthRes.promptTokens ?? 0) + (synthRes.completionTokens ?? 0),
  });

  // 6. Deterministic verification (< 2 ms) + single surgical repair pass if needed
  const evidenceById = Object.fromEntries(sessionEvidence.entries());
  const groundingData = { briefing, toolOutputs: toolOutputsForGrounding };

  ctx.onPhaseStart?.({
    role: 'verification',
    label: 'Verificación matemática',
    index: 3,
    total: totalPhasesEstimate,
    model: 'deterministic-verifier',
  });

  let finalOutput = sanitizeCoachOutput(synthRes.data);
  let verification = verifyCoachOutputV2({
    output: finalOutput,
    evidenceById,
    groundingData,
  });

  trace.push({
    round: ctx.maxToolRounds + 2,
    type: 'verification',
    summary: verification.passed
      ? `Verificado OK (${verification.verifiedRefsCount} evidencias)`
      : verification.issues.join(' | '),
  });

  if (!verification.passed) {
    ctx.onPhaseStart?.({
      role: 'repair',
      label: 'Reparación quirúrgica',
      index: 3,
      total: 4,
      model: ctx.model,
    });

    const cleanSynthRaw = synthRes.raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    const repairMessages: LlmMessage[] = [
      ...synthMessages,
      { role: 'assistant', content: cleanSynthRaw || synthRes.raw },
      { role: 'user', content: getRepairUserPrompt(verification, validEvidenceIds, { locale: ctx.locale }) },
    ];

    const repairRes = await ctx.llm.chatJson<CoachOutputDTO>({
      model: ctx.model,
      system: systemPrompt,
      user: '',
      messages: repairMessages,
      schemaName: 'coach_output_v2',
      jsonSchema: COACH_OUTPUT_JSON_SCHEMA,
      validate: (x) => coachOutputSchema.parse(x),
      signal: ctx.signal,
      onDelta: (d) => ctx.onDelta?.({ role: 'repair', ...d }),
    });

    const repairStep: CoachStepLogDTO = {
      role: 'repair',
      model: repairRes.model,
      ms: repairRes.ms,
      promptTokens: repairRes.promptTokens,
      completionTokens: repairRes.completionTokens,
      raw: repairRes.raw,
      parsed: repairRes.data,
    };
    steps.push(repairStep);
    ctx.onStep?.(repairStep);

    const repairedCandidate = sanitizeCoachOutput(repairRes.data);
    const reVerified = verifyCoachOutputV2({
      output: repairedCandidate,
      evidenceById,
      groundingData,
    });
    if (reVerified.passed || reVerified.issues.length <= verification.issues.length) {
      finalOutput = repairedCandidate;
      verification = {
        ...reVerified,
        repaired: true,
      };
    } else {
      verification = {
        ...verification,
        repaired: true,
      };
    }
    const remainingDegeneration = detectProseDegenerationIssues(finalOutput);
    if (remainingDegeneration.length > 0) {
      throw new LlmOutputError(
        `El modelo ${ctx.model} mantuvo texto degenerado o truncado tras reparación: ${remainingDegeneration.join(' | ')}`,
        repairRes.raw
      );
    }
    trace.push({
      round: ctx.maxToolRounds + 3,
      type: 'repair',
      summary: verification.passed
        ? 'Reparación verificada OK'
        : `Persisten avisos: ${verification.issues.join(' | ')}`,
      ms: repairRes.ms,
      tokens: (repairRes.promptTokens ?? 0) + (repairRes.completionTokens ?? 0),
    });
  }

  // 7. Persist new executable hypotheses immediately evaluated against historical dayMap
  const existingRuleKeys = new Set<string>();
  const hypKeyRows = ctx.sqlite
    .prepare('SELECT rule_json FROM coach_hypotheses WHERE rule_json IS NOT NULL')
    .all() as Array<{ rule_json: string }>;
  for (const r of hypKeyRows) {
    try {
      existingRuleKeys.add(getRuleCanonicalKey(JSON.parse(r.rule_json)));
    } catch {
      // ignore malformed
    }
  }
  const pbKeyRows = ctx.sqlite
    .prepare('SELECT rule_json FROM coach_playbook WHERE rule_json IS NOT NULL')
    .all() as Array<{ rule_json: string }>;
  for (const r of pbKeyRows) {
    try {
      existingRuleKeys.add(getRuleCanonicalKey(JSON.parse(r.rule_json)));
    } catch {
      // ignore malformed
    }
  }

  const createdHypothesisIds: number[] = [];
  if (allowMutations) {
    for (const hyp of (finalOutput.hipotesis_ejecutables ?? []).slice(0, 2)) {
      const parsedRule = coachHypothesisRuleSchema.safeParse(hyp.regla);
      if (!parsedRule.success) continue;
      const canonicalKey = getRuleCanonicalKey(parsedRule.data);
      if (existingRuleKeys.has(canonicalKey)) continue;

      const evalResult = evaluateHypothesisRule({
        rule: parsedRule.data,
        dayMap: ctx.dayMap,
        goals: ctx.goals,
        rangeEnd: ctx.rangeEnd,
        windowDays: 120,
      });
      if (isRuleEvaluationDegenerate(parsedRule.data, evalResult) || evalResult.verdict === 'refuted') {
        continue;
      }

      existingRuleKeys.add(canonicalKey);
      const newId = createExecutableHypothesis(ctx.sqlite, {
        title: hyp.titulo,
        domain: hyp.dominio,
        text: hyp.texto,
        metrics: hyp.metricas,
        rule: parsedRule.data,
        source: 'agent',
        evalResult,
      });
      if (evalResult.verdict === 'confirmed') {
        ctx.sqlite
          .prepare("UPDATE coach_hypotheses SET status = 'confirmed' WHERE id = ?")
          .run(newId);
        promoteHypothesisToPlaybook(ctx.sqlite, {
          id: newId,
          title: hyp.titulo,
          domain: hyp.dominio,
          text: hyp.texto,
          rule: parsedRule.data,
          evalResult,
        });
      }
      createdHypothesisIds.push(newId);
    }
  }

  return {
    output: finalOutput,
    steps,
    trace,
    verification,
    evidenceCatalog: evidenceById,
    createdHypothesisIds,
  };
}
