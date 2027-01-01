import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '../../db/index.js';
import { coachRuns } from '../../db/schema.js';
import type { AppLocale } from '../../../shared/i18n.js';
import { safeJsonParse } from '../../../shared/math.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachOutputDTO,
  CoachPeriod,
  CoachRunDetailDTO,
  CoachRunEdition,
  CoachRunMetricsDTO,
  CoachRunStatus,
  CoachScope,
  CoachStepLogDTO,
  CoachTraceEventDTO,
  DailyMusicFeatures,
} from '../../../shared/types.js';
import {
  formatDateIsoInTz,
  getLocalHourMinuteInTz,
  getTodayIsoMadrid,
  nowUnix,
  shiftDateIso,
} from '../../utils/time.js';
import { buildExercisePrecomputedMaps, listExercises } from '../fitness/exercises.js';
import { listRoutines } from '../fitness/routines.js';
import { DEFAULT_COACH_EVENING_TIME, type SettingsService } from '../settings.js';
import {
  buildCoachInput,
  buildCoachLlmDigest,
  buildCoachPresetsAnalytics,
  buildDayFeatureMap,
  getPeriodRange,
  type CoachChildSummary,
  type CoachInput,
  type CoachOpenHypothesisContext,
  type CoachPreviousDaySummary,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../analytics/index.js';
import { LlmClient, LlmUnreachableError } from '../llm-client.js';
import {
  getDefaultCoachRangeStart,
  type LoadedCoachDataset,
} from './dataset-loader.js';
import {
  buildEditorialGuidance,
  loadRecentCompletedReports,
} from './editorial-cadence.js';
import { runInvestigatorV2 } from './investigator.js';
import type { CoachLiveStreamHub } from './live-stream.js';
import { EpisodeMemoryService } from './memory.js';
import { listPlaybookEntries } from './playbook-store.js';
import {
  HYPOTHESIS_TTL_DAYS,
  normalizeCoachEdition,
  rowToDetailDto,
  type CoachRunRow,
} from './runs-repository.js';
import { MAX_PENDING_ATTEMPTS } from './schedule-runner.js';
import { getCoachPhaseLabel, type CoachModelsConfig } from './strategies.js';
import { flattenCoachOutputText, numberCheck } from './validate.js';

export interface CoachRunExecutorDeps {
  db: DrizzleDb;
  sqlite: Database.Database;
  settings: SettingsService;
  timeZone: string;
  fetchImpl: typeof fetch;
  llm: LlmClient;
  shutdownSignal?: AbortSignal;
  liveHub: CoachLiveStreamHub;
  resolveLlmBaseUrl: (server?: 'primary' | 'alt', urlOverride?: string) => string;
  loadBaseDataset: (period: CoachPeriod, rawRangeStart?: string) => LoadedCoachDataset;
  loadCachedMusicFeatureMapSafe: (
    dailyLogs: HealthDailyRow[],
    workouts: WorkoutLogRow[]
  ) => Map<string, DailyMusicFeatures>;
  loadMusicFeatureMapSafe: (
    dailyLogs: HealthDailyRow[],
    workouts: WorkoutLogRow[]
  ) => Promise<Map<string, DailyMusicFeatures>>;
  getRun: (id: number, precomputedAnalytics?: CoachAnalyticsResponseDTO) => CoachRunDetailDTO | null;
  applyHypothesesFromOutput: (
    runId: number,
    output: CoachOutputDTO,
    ts: number,
    createdHypothesisIds?: number[]
  ) => void;
}

function loadActiveExercisesAndRoutines(deps: CoachRunExecutorDeps) {
  const fitnessCtx = { db: deps.db, sqlite: deps.sqlite, timeZone: deps.timeZone };
  const rows = deps.sqlite.prepare('SELECT id FROM fitness_exercises WHERE archived = 0').all() as Array<{ id: number }>;
  const precomputed = buildExercisePrecomputedMaps(deps.sqlite, rows.map((r) => r.id));
  return {
    exercises: listExercises(fitnessCtx, false, { precomputed }),
    routines: listRoutines(fitnessCtx, false, { precomputed }),
  };
}

export function resolveEffectiveCoachEdition(params: {
  period: CoachPeriod;
  rangeStart: string;
  requestedEdition?: CoachRunEdition;
  now?: Date;
  timeZone: string;
  coachEveningEnabled: boolean;
  coachEveningTime?: string;
}): CoachRunEdition {
  if (params.requestedEdition) {
    return params.requestedEdition;
  }
  if (params.period !== 'day') {
    return 'final';
  }
  const { iso: todayIso, hhmm } = getLocalHourMinuteInTz(params.now ?? new Date(), params.timeZone);
  const eveningCutoff = params.coachEveningTime || DEFAULT_COACH_EVENING_TIME;
  if (params.rangeStart === todayIso && params.coachEveningEnabled && hhmm < eveningCutoff) {
    return 'morning';
  }
  return 'final';
}

export function buildCoachLlmPayload(
  deps: CoachRunExecutorDeps,
    period: CoachPeriod,
    rawRangeStart?: string,
    opts: {
      scope?: CoachScope;
      inputMode?: 'digest' | 'full';
      edition?: CoachRunEdition;
      locale?: AppLocale;
      preloaded?: {
        dataset?: LoadedCoachDataset;
        analytics?: CoachAnalyticsResponseDTO;
        todayIso?: string;
      };
    } = {}
  ): {
    payload: unknown;
    fullInput: CoachInput;
    inputHash: string;
  } {
    const scope: CoachScope = opts.scope ?? 'overview';
    const inputMode: 'digest' | 'full' = scope !== 'overview' ? 'digest' : (opts.inputMode ?? 'digest');

    const {
      range,
      dailyLogs,
      bodyMetrics,
      workouts,
      climbingHistory,
      dailyCheckins,
      tagLabels,
      goals,
      profile,
    } = opts.preloaded?.dataset ?? deps.loadBaseDataset(period, rawRangeStart);

    // Yesterday's summary for daily continuity (headline, alerts, suggestions only)
    let previousDaySummary: CoachPreviousDaySummary | undefined;
    if (period === 'day') {
      const prevIso = shiftDateIso(range.rangeStart, -1);
      const prevRow = deps.sqlite
        .prepare(
          `SELECT range_start, output_json
           FROM coach_runs
           WHERE period = 'day' AND range_start = ? AND scope = 'overview' AND is_primary = 1 AND status = 'done'
           ORDER BY updated_at DESC
           LIMIT 1`
        )
        .get(prevIso) as { range_start: string; output_json: string | null } | undefined;
      const parsed = prevRow ? safeJsonParse<CoachOutputDTO | null>(prevRow.output_json, null) : null;
      if (parsed?.titular) {
        previousDaySummary = {
          rangeStart: prevRow!.range_start,
          titular: parsed.titular,
          alertas: parsed.alertas.map((a) => a.texto),
          sugerencias: parsed.sugerencias.map((s) => s.texto),
        };
      }
    }

    // Hierarchy context from lower-granularity primary summaries
    const hierarchyContext: CoachChildSummary[] = [];
    if (period === 'week' || period === 'month') {
      const childPeriod = period === 'week' ? 'day' : 'week';
      const childRows = deps.sqlite
        .prepare(
          `SELECT range_start, range_end, output_json
           FROM coach_runs
           WHERE period = ? AND scope = 'overview' AND is_primary = 1 AND status = 'done'
             AND range_end >= ? AND range_start <= ?
           ORDER BY range_start ASC`
        )
        .all(childPeriod, range.rangeStart, range.rangeEnd) as Array<{
        range_start: string;
        range_end: string;
        output_json: string | null;
      }>;
      for (const cr of childRows) {
        const parsed = safeJsonParse<CoachOutputDTO | null>(cr.output_json, null);
        if (parsed?.titular) {
          hierarchyContext.push({
            rangeStart: cr.range_start,
            rangeEnd: cr.range_end,
            titular: parsed.titular,
            alertas: parsed.alertas.map((a) => a.texto),
          });
        }
      }
    }

    // Open hypotheses (< 60 days old), excluding any created by a run for this same (period, rangeStart)
    // so a run's own newly generated hypotheses do not invalidate its own input_hash cache.
    const minCreatedAt = nowUnix() - HYPOTHESIS_TTL_DAYS * 86_400;
    const hypRows = deps.sqlite
      .prepare(
        `SELECT h.id, h.text, h.metrics_json, h.created_at
         FROM coach_hypotheses h
         WHERE h.status = 'open'
           AND h.rule_json IS NULL
           AND h.created_at >= ?
           AND NOT EXISTS (
             SELECT 1 FROM coach_runs cr
             WHERE cr.id = h.created_run_id
               AND cr.period = ?
               AND cr.range_start = ?
           )
         ORDER BY h.created_at DESC
         LIMIT 12`
      )
      .all(minCreatedAt, period, range.rangeStart) as Array<{
      id: number;
      text: string;
      metrics_json: string;
      created_at: number;
    }>;

    const openHypotheses: CoachOpenHypothesisContext[] = hypRows.map((h) => ({
      id: h.id,
      text: h.text,
      metrics: safeJsonParse<string[]>(h.metrics_json, []),
      createdAtIso: formatDateIsoInTz(new Date(h.created_at * 1000), deps.timeZone),
    }));

    const cfgForEdition = deps.settings.getInternal();
    const todayIso = opts.preloaded?.todayIso ?? getTodayIsoMadrid(new Date(), deps.timeZone);
    const effectiveEdition = resolveEffectiveCoachEdition({
      period,
      rangeStart: range.rangeStart,
      requestedEdition: opts.edition,
      timeZone: deps.timeZone,
      coachEveningEnabled: cfgForEdition.coachEveningEnabled,
      coachEveningTime: cfgForEdition.coachEveningTime,
    });
    const fullInput = buildCoachInput({
      period,
      rangeStart: range.rangeStart,
      edition: effectiveEdition,
      dailyLogs,
      bodyMetrics,
      workouts,
      dailyCheckins,
      goals,
      profile,
      previousDaySummary,
      hierarchyContext,
      openHypotheses,
      todayIso,
    });

    let payload: unknown = fullInput;
    if (inputMode === 'digest') {
      let analytics = opts.preloaded?.analytics;
      if (!analytics) {
        const cfg = cfgForEdition;
        const { exercises, routines } = loadActiveExercisesAndRoutines(deps);
        analytics = buildCoachPresetsAnalytics({
          period,
          rangeStart: range.rangeStart,
          window: '30d',
          dailyLogs,
          bodyMetrics,
          workouts,
          climbingHistory,
          dailyCheckins,
          musicByDate: deps.loadCachedMusicFeatureMapSafe(dailyLogs, workouts),
          tagLabels,
          exercises,
          routines,
          weeklyWorkoutGoal: cfg.fitnessWeeklyWorkoutGoal,
          routineAuditPreset: cfg.fitnessRoutineAuditPreset,
          ignoredSubgroups: cfg.fitnessAuditIgnoredSubgroups,
          goals,
          profile,
          timeZone: deps.timeZone,
          todayIso,
          locale: opts.locale ?? 'es',
        });
      }
      const recentReports = loadRecentCompletedReports(deps.sqlite, {
        period,
        scope,
        beforeRangeStart: range.rangeStart,
        limit: 6,
      });
      const editorialGuidance = buildEditorialGuidance({
        period,
        edition: effectiveEdition,
        rangeEnd: range.rangeEnd,
        analytics,
        recentReports,
      });
      payload = buildCoachLlmDigest({
        scope,
        input: fullInput,
        analytics,
        editorialGuidance,
      }).payload;
    }

    const locale: AppLocale = opts.locale ?? 'es';
    const inputHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify(
          locale === 'es' ? { scope, inputMode, payload } : { scope, inputMode, locale, payload }
        )
      )
      .digest('hex');
    return { payload, fullInput, inputHash };
  }

export async function executeCoachGenerate(
  deps: CoachRunExecutorDeps,
    period: CoachPeriod,
    rawRangeStart?: string,
    opts: {
      scope?: CoachScope;
      inputMode?: 'digest' | 'full';
      strategy?: string;
      models?: Partial<CoachModelsConfig>;
      server?: 'primary' | 'alt';
      llmBaseUrl?: string;
      force?: boolean;
      isPrimary?: boolean;
      edition?: CoachRunEdition;
      locale?: AppLocale;
    } = {}
  ): Promise<CoachRunDetailDTO> {
    const cfg = deps.settings.getInternal();
    const locale: AppLocale = opts.locale ?? cfg.locale;
    const scope: CoachScope = opts.scope ?? 'overview';
    const inputMode: 'digest' | 'full' = scope !== 'overview' ? 'digest' : (opts.inputMode ?? 'digest');
    const strategyName = 'investigator-v2';
    const activeModel = opts.models?.synth ?? cfg.coachModelSynth;

    const models: CoachModelsConfig = {
      specialist: activeModel,
      synth: activeModel,
      critic: activeModel,
    };

    const isPrimary =
      opts.isPrimary ??
      (!opts.strategy &&
        !opts.models?.specialist &&
        !opts.models?.synth &&
        !opts.models?.critic);

    const rangeStartNorm = rawRangeStart
      ? getPeriodRange(period, rawRangeStart).rangeStart
      : getDefaultCoachRangeStart(period, deps.timeZone);
    const range = getPeriodRange(period, rangeStartNorm);
    const edition = resolveEffectiveCoachEdition({
      period,
      rangeStart: range.rangeStart,
      requestedEdition: opts.edition,
      timeZone: deps.timeZone,
      coachEveningEnabled: cfg.coachEveningEnabled,
      coachEveningTime: cfg.coachEveningTime,
    });

    const dataset = deps.loadBaseDataset(period, range.rangeStart);
    const {
      dailyLogs,
      bodyMetrics,
      workouts,
      climbingHistory,
      dailyCheckins,
      tagLabels,
      goals,
      profile,
    } = dataset;
    const realTodayIso = getTodayIsoMadrid(new Date(), deps.timeZone);
    const todayIso = !isPrimary && range.rangeEnd < realTodayIso ? range.rangeEnd : realTodayIso;
    const { exercises, routines } = loadActiveExercisesAndRoutines(deps);
    const musicByDate = await deps.loadMusicFeatureMapSafe(dailyLogs, workouts);
    const analytics = buildCoachPresetsAnalytics({
      period,
      rangeStart: range.rangeStart,
      window: '30d',
      dailyLogs,
      bodyMetrics,
      workouts,
      climbingHistory,
      dailyCheckins,
      musicByDate,
      tagLabels,
      exercises,
      routines,
      weeklyWorkoutGoal: cfg.fitnessWeeklyWorkoutGoal,
      routineAuditPreset: cfg.fitnessRoutineAuditPreset,
      ignoredSubgroups: cfg.fitnessAuditIgnoredSubgroups,
      goals,
      profile,
      timeZone: deps.timeZone,
      todayIso,
      locale,
    });
    const { payload, fullInput, inputHash } = buildCoachLlmPayload(deps, period, range.rangeStart, {
      scope,
      inputMode,
      edition,
      locale,
      preloaded: { dataset, analytics, todayIso },
    });

    // Check cache for primary runs
    const existingPrimary = isPrimary
      ? (deps.sqlite
          .prepare(
            `SELECT * FROM coach_runs
             WHERE period = ? AND range_start = ? AND scope = ? AND strategy = ? AND is_primary = 1
             LIMIT 1`
          )
          .get(period, range.rangeStart, scope, strategyName) as CoachRunRow | undefined)
      : undefined;

    const modelsJson = JSON.stringify(models);
    if (
      existingPrimary &&
      existingPrimary.status === 'done' &&
      (existingPrimary.edition || 'final') === edition &&
      existingPrimary.input_hash === inputHash &&
      existingPrimary.model === activeModel &&
      existingPrimary.models_json === modelsJson &&
      !opts.force
    ) {
      return rowToDetailDto(
        {
          db: deps.db,
          sqlite: deps.sqlite,
          getAnalytics: () => analytics,
        },
        existingPrimary,
        analytics
      );
    }

    const now = nowUnix();
    const inputJson = JSON.stringify(payload);
    const doneSnapshot =
      existingPrimary && existingPrimary.status === 'done'
        ? {
            edition: normalizeCoachEdition(existingPrimary.edition),
            rangeEnd: existingPrimary.range_end,
            model: existingPrimary.model,
            modelsJson: existingPrimary.models_json,
            inputHash: existingPrimary.input_hash,
            inputJson: existingPrimary.input_json,
            stepsJson: existingPrimary.steps_json,
            rating: existingPrimary.rating,
            ratingNote: existingPrimary.rating_note,
            externalText: existingPrimary.external_text,
            attempts: existingPrimary.attempts,
            updatedAt: existingPrimary.updated_at,
          }
        : null;

    let runId: number;
    const isSamePendingRetry =
      existingPrimary &&
      (existingPrimary.status === 'pending' || existingPrimary.status === 'running') &&
      (existingPrimary.edition || 'final') === edition &&
      existingPrimary.input_hash === inputHash &&
      existingPrimary.model === activeModel;
    const prevAttempts = isSamePendingRetry ? existingPrimary.attempts : 0;

    if (existingPrimary) {
      const isReplacingEdition = (existingPrimary.edition || 'final') !== edition;
      deps.db
        .update(coachRuns)
        .set({
          kind: 'report',
          edition,
          rangeEnd: range.rangeEnd,
          model: activeModel,
          modelsJson,
          status: 'running',
          inputHash,
          inputJson,
          error: null,
          attempts: prevAttempts,
          ...(isReplacingEdition ? { rating: null, ratingNote: null, externalText: null } : {}),
          updatedAt: now,
        })
        .where(eq(coachRuns.id, existingPrimary.id))
        .run();
      runId = existingPrimary.id;
    } else {
      const inserted = deps.db
        .insert(coachRuns)
        .values({
          kind: 'report',
          edition,
          period,
          rangeStart: range.rangeStart,
          rangeEnd: range.rangeEnd,
          scope,
          strategy: strategyName,
          model: activeModel,
          modelsJson,
          status: 'running',
          inputHash,
          inputJson,
          isPrimary: isPrimary ? 1 : 0,
          attempts: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      runId = Number(inserted.lastInsertRowid);
    }

    const runLlm =
      opts.server || opts.llmBaseUrl
        ? new LlmClient(() => deps.resolveLlmBaseUrl(opts.server, opts.llmBaseUrl), deps.fetchImpl)
        : deps.llm;

    const completedSteps: CoachStepLogDTO[] = [];
    let finalStatus: CoachRunStatus = 'done';
    let finalError: string | null = null;
    let preservedDoneError: unknown = null;

    deps.liveHub.flushDelta();
    deps.liveHub.setState({
      active: true,
      runId,
      period,
      rangeStart: range.rangeStart,
      scope,
      strategy: strategyName,
      phase: null,
      completedPhases: [],
      tailText: '',
      tailChannel: null,
    });
    deps.liveHub.emit({
      type: 'run_start',
      runId,
      period,
      rangeStart: range.rangeStart,
      scope,
      strategy: strategyName,
    });

    try {
      const dayMap = buildDayFeatureMap({
        dailyLogs,
        workouts,
        dailyCheckins,
        musicByDate,
        startIso: shiftDateIso(range.rangeEnd, -179),
        endIso: range.rangeEnd,
        timeZone: deps.timeZone,
        sleepGoalMinutes: goals.sleepMinutes,
      });
      const memory = new EpisodeMemoryService(
        deps.sqlite,
        runLlm,
        () => cfg.coachModelEmbedding
      );

      const res = await runInvestigatorV2({
        sqlite: deps.sqlite,
        llm: runLlm,
        model: activeModel,
        maxToolRounds: cfg.coachMaxToolRounds,
        athleteName: cfg.username,
        hasBiometrics: dailyLogs.length > 0,
        edition,
        locale,
        allowPlaybookMutations:
          isPrimary && (edition === 'final' || (edition === 'morning' && !cfg.coachEveningEnabled)),
        period,
        scope,
        rangeEnd: range.rangeEnd,
        goals,
        fullInput,
        analytics,
        digestPayload: payload as Record<string, unknown>,
        dayMap,
        dailyLogs,
        bodyMetrics,
        workouts,
        tagLabels,
        musicByDate,
        memory,
        signal: deps.shutdownSignal,
        onPhaseStart: (phase) => {
          deps.liveHub.flushDelta();
          const phaseState = {
            ...phase,
            channel: null,
            startedAt: Date.now(),
          };
          deps.liveHub.getStateRef().phase = phaseState;
          deps.liveHub.getStateRef().tailText = '';
          deps.liveHub.getStateRef().tailChannel = null;
          deps.liveHub.emit({
            type: 'phase_start',
            runId,
            phase: { ...phaseState },
          });
        },
        onDelta: (delta) => {
          deps.liveHub.queueDelta(runId, delta.role, delta.channel, delta.text);
        },
        onToolCall: (ev) => {
          deps.liveHub.flushDelta();
          deps.liveHub.emit({
            type: 'tool_call',
            runId,
            round: ev.round,
            toolName: ev.toolName,
            args: ev.args,
          });
        },
        onToolResult: (ev) => {
          deps.liveHub.emit({
            type: 'tool_result',
            runId,
            round: ev.round,
            toolName: ev.toolName,
            summary: ev.summary,
            evidenceIds: ev.evidenceIds,
          });
        },
        onStep: (step) => {
          deps.liveHub.flushDelta();
          completedSteps.push(step);
          const label = getCoachPhaseLabel(step.role, locale);
          const tokens =
            step.promptTokens != null || step.completionTokens != null
              ? (step.promptTokens ?? 0) + (step.completionTokens ?? 0)
              : undefined;
          deps.liveHub.getStateRef().completedPhases.push({
            role: step.role,
            label,
            ms: step.ms,
            tokens,
          });
          deps.liveHub.emit({
            type: 'phase_done',
            runId,
            role: step.role,
            label,
            ms: step.ms,
            tokens,
          });
        },
      });

      const check = numberCheck(flattenCoachOutputText(res.output), payload);
      const totalMs = res.steps.reduce((acc, s) => acc + s.ms, 0);
      const totalTokens = res.steps.reduce(
        (acc, s) => acc + (s.promptTokens ?? 0) + (s.completionTokens ?? 0),
        0
      );
      const metrics: CoachRunMetricsDTO = {
        numberCheck: {
          ...check,
          unmatched: res.verification.unmatchedNumbers,
        },
        criticIssues: res.verification.issues.length,
        totalMs,
        totalTokens,
        locale,
      };

      const doneAt = nowUnix();
      if (deps.sqlite.open) {
        deps.db
          .update(coachRuns)
          .set({
            status: 'done',
            outputJson: JSON.stringify(res.output),
            stepsJson: JSON.stringify(res.steps),
            traceJson: JSON.stringify(res.trace),
            verificationJson: JSON.stringify(res.verification),
            metricsJson: JSON.stringify(metrics),
            error: null,
            attempts: prevAttempts + 1,
            updatedAt: doneAt,
          })
          .where(eq(coachRuns.id, runId))
          .run();

        if (res.createdHypothesisIds.length > 0) {
          const ph = res.createdHypothesisIds.map(() => '?').join(',');
          deps.sqlite
            .prepare(`UPDATE coach_hypotheses SET created_run_id = ?, last_run_id = ? WHERE id IN (${ph})`)
            .run(runId, runId, ...res.createdHypothesisIds);
        }

        if (
          isPrimary &&
          scope === 'overview' &&
          (edition === 'final' || (edition === 'morning' && !cfg.coachEveningEnabled))
        ) {
          deps.applyHypothesesFromOutput(runId, res.output, doneAt, res.createdHypothesisIds);
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Error generando resumen';
      if (doneSnapshot) {
        finalStatus = 'done';
        finalError = errMsg;
        preservedDoneError = err;
        if (deps.sqlite.open) {
          deps.db
            .update(coachRuns)
            .set({
              status: 'done',
              edition: doneSnapshot.edition,
              rangeEnd: doneSnapshot.rangeEnd,
              model: doneSnapshot.model,
              modelsJson: doneSnapshot.modelsJson,
              inputHash: doneSnapshot.inputHash,
              inputJson: doneSnapshot.inputJson,
              stepsJson: doneSnapshot.stepsJson,
              rating: doneSnapshot.rating,
              ratingNote: doneSnapshot.ratingNote,
              externalText: doneSnapshot.externalText,
              error: null,
              attempts: doneSnapshot.attempts + 1,
              updatedAt: doneSnapshot.updatedAt,
            })
            .where(eq(coachRuns.id, runId))
            .run();
        }
      } else {
        const nextAttempts = prevAttempts + 1;
        const isUnreachable = err instanceof LlmUnreachableError;
        const nextStatus: CoachRunStatus =
          isUnreachable && nextAttempts < MAX_PENDING_ATTEMPTS ? 'pending' : 'error';

        finalStatus = nextStatus;
        finalError = errMsg;

        if (deps.sqlite.open) {
          deps.db
            .update(coachRuns)
            .set({
              status: nextStatus,
              ...(completedSteps.length > 0 ? { stepsJson: JSON.stringify(completedSteps) } : {}),
              error: errMsg,
              attempts: nextAttempts,
              updatedAt: nowUnix(),
            })
            .where(eq(coachRuns.id, runId))
            .run();
        }
      }
    } finally {
      deps.liveHub.flushDelta();
      deps.liveHub.emit({
        type: 'run_done',
        runId,
        period,
        rangeStart: range.rangeStart,
        scope,
        status: finalStatus,
        error: finalError,
      });
      deps.liveHub.resetToIdle();
    }

    if (preservedDoneError) {
      throw preservedDoneError;
    }

    return deps.getRun(runId, analytics)!;
  }
