import type Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '../../db/index.js';
import { coachHypotheses, coachRuns } from '../../db/schema.js';
import { normalizeAppLocale, type AppLocale } from '../../../shared/i18n.js';
import { safeJsonParse } from '../../../shared/math.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachHypothesisDTO,
  CoachHypothesisEvalDTO,
  CoachHypothesisRuleDTO,
  CoachHypothesisStatus,
  CoachOutputDTO,
  CoachPeriod,
  CoachRunDetailDTO,
  CoachRunEdition,
  CoachRunKind,
  CoachRunMetricsDTO,
  CoachRunStatus,
  CoachRunSummaryDTO,
  CoachStepLogDTO,
  CoachTraceEventDTO,
  CoachTrendWindow,
  CoachVerificationDTO,
  CoachEvidenceCatalogDTO,
} from '../../../shared/types.js';
import { nowUnix } from '../../utils/time.js';
import type { CoachInput } from '../analytics/index.js';
import { promoteHypothesisToPlaybook } from './scientist.js';
import type { CoachModelsConfig } from './strategies.js';

export const HYPOTHESIS_TTL_DAYS = 60;

export function normalizeCoachEdition(raw: string | null | undefined): CoachRunEdition {
  if (raw === 'morning') return 'morning';
  if (raw === 'evening') return 'evening';
  return 'final';
}

export const COACH_RUN_SUMMARY_SELECT = `
  id, kind, edition, period, range_start, range_end, scope, strategy, model, models_json,
  status, output_json, verification_json, metrics_json, is_primary, rating, rating_note,
  external_text, error, attempts, created_at, updated_at,
  CASE WHEN json_valid(input_json) THEN json_extract(input_json, '$.readiness') ELSE NULL END AS readiness_json
`;

interface CoachRunSummaryRow {
  id: number;
  kind: string;
  edition: string;
  period: string;
  range_start: string;
  range_end: string;
  scope: string;
  strategy: string;
  model: string | null;
  models_json: string;
  status: string;
  output_json: string | null;
  verification_json: string | null;
  metrics_json: string | null;
  is_primary: number;
  rating: number | null;
  rating_note: string | null;
  external_text: string | null;
  error: string | null;
  attempts: number;
  created_at: number;
  updated_at: number;
  readiness_json: string | null;
}

export interface CoachRunRow {
  id: number;
  kind: string;
  edition: string;
  period: string;
  range_start: string;
  range_end: string;
  scope: string;
  strategy: string;
  model: string | null;
  models_json: string;
  status: string;
  input_hash: string | null;
  input_json: string | null;
  output_json: string | null;
  steps_json: string | null;
  trace_json: string | null;
  verification_json: string | null;
  metrics_json: string | null;
  is_primary: number;
  rating: number | null;
  rating_note: string | null;
  external_text: string | null;
  error: string | null;
  attempts: number;
  created_at: number;
  updated_at: number;
}

interface HypothesisRow {
  id: number;
  text: string;
  metrics_json: string;
  status: string;
  created_run_id: number;
  last_run_id: number | null;
  evidence: string | null;
  title: string | null;
  domain: string | null;
  rule_json: string | null;
  eval_json: string | null;
  source: string | null;
  created_at: number;
  updated_at: number;
}

export interface CoachRunsRepoDeps {
  db: DrizzleDb;
  sqlite: Database.Database;
  getAnalytics: (
    period: CoachPeriod,
    rawRangeStart?: string,
    window?: CoachTrendWindow,
    locale?: AppLocale
  ) => CoachAnalyticsResponseDTO;
}

export function rowToSummaryDto(r: CoachRunSummaryRow | CoachRunRow): CoachRunSummaryDTO {
    const readiness =
      'readiness_json' in r
        ? safeJsonParse<CoachInput['readiness'] | null>(r.readiness_json, null)
        : (safeJsonParse<CoachInput | null>(r.input_json, null)?.readiness ?? null);
    const metrics = safeJsonParse<CoachRunMetricsDTO | null>(r.metrics_json, null);
    return {
      id: r.id,
      kind: (r.kind as CoachRunSummaryDTO['kind']) || 'report',
      edition: normalizeCoachEdition(r.edition),
      period: r.period as CoachPeriod,
      rangeStart: r.range_start,
      rangeEnd: r.range_end,
      scope: r.scope || 'overview',
      strategy: r.strategy,
      model: r.model ?? undefined,
      models: safeJsonParse<CoachModelsConfig>(r.models_json, {
        specialist: '',
        synth: '',
        critic: '',
      }),
      status: r.status as CoachRunStatus,
      output: safeJsonParse<CoachOutputDTO | null>(r.output_json, null),
      verification: safeJsonParse<CoachVerificationDTO | null>(r.verification_json, null),
      readiness,
      metrics,
      locale: normalizeAppLocale(metrics?.locale) ?? 'es',
      isPrimary: r.is_primary === 1,
      rating: r.rating,
      ratingNote: r.rating_note,
      externalText: r.external_text,
      error: r.error,
      attempts: r.attempts,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
}

export function rowToDetailDto(
  deps: CoachRunsRepoDeps,
  r: CoachRunRow,
  precomputedAnalytics?: CoachAnalyticsResponseDTO,
  locale?: AppLocale
): CoachRunDetailDTO {
    const trace = safeJsonParse<CoachTraceEventDTO[]>(r.trace_json, []);
    let evidenceCatalog: CoachEvidenceCatalogDTO | null = null;
    if (r.status === 'done') {
      try {
        const analytics =
          precomputedAnalytics &&
          precomputedAnalytics.period === r.period &&
          precomputedAnalytics.rangeStart === r.range_start
            ? precomputedAnalytics
            : deps.getAnalytics(r.period as CoachPeriod, r.range_start, '30d', locale);
        const baseCatalog = analytics.v2?.evidenceCatalog ?? null;
        if (baseCatalog) {
          const items = [...baseCatalog.items];
          const byId = { ...baseCatalog.byId };
          for (const ev of trace) {
            for (const item of ev.evidenceItems ?? []) {
              if (!byId[item.id]) {
                items.push(item);
                byId[item.id] = item;
              }
            }
          }
          evidenceCatalog = { ...baseCatalog, items, byId };
        }
      } catch {
        evidenceCatalog = null;
      }
    }
    return {
      ...rowToSummaryDto(r),
      inputHash: r.input_hash,
      input: safeJsonParse<unknown | null>(r.input_json, null),
      steps: safeJsonParse<CoachStepLogDTO[]>(r.steps_json, []),
      trace,
      evidenceCatalog,
    };
}

export function mapHypothesisRow(h: HypothesisRow): CoachHypothesisDTO {
    return {
      id: h.id,
      text: h.text,
      metrics: safeJsonParse<string[]>(h.metrics_json, []),
      status: h.status as CoachHypothesisStatus,
      createdRunId: h.created_run_id,
      lastRunId: h.last_run_id,
      evidence: h.evidence,
      title: h.title,
      domain: h.domain,
      rule: safeJsonParse<CoachHypothesisRuleDTO | null>(h.rule_json, null),
      evalResult: safeJsonParse<CoachHypothesisEvalDTO | null>(h.eval_json, null),
      source: h.source ?? 'agent',
      createdAt: h.created_at,
      updatedAt: h.updated_at,
    };
}

export function listCoachRuns(
  sqlite: Database.Database,
  opts: {
    period?: CoachPeriod;
    rangeStart?: string;
    scope?: string;
    kind?: CoachRunKind | 'all';
    primaryOnly?: boolean;
    limit?: number;
  } = {}
): CoachRunSummaryDTO[] {
    const clauses: string[] = [];
    const args: unknown[] = [];

    const kind = opts.kind ?? 'report';
    if (kind !== 'all') {
      clauses.push('kind = ?');
      args.push(kind);
    }
    if (opts.period) {
      clauses.push('period = ?');
      args.push(opts.period);
    }
    if (opts.rangeStart) {
      clauses.push('range_start = ?');
      args.push(opts.rangeStart);
    }
    if (opts.scope) {
      clauses.push('scope = ?');
      args.push(opts.scope);
    }
    if (opts.primaryOnly !== undefined) {
      clauses.push('is_primary = ?');
      args.push(opts.primaryOnly ? 1 : 0);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(opts.limit ?? 30, 1), 200);
    args.push(limit);

    const rows = sqlite
      .prepare(
        `SELECT ${COACH_RUN_SUMMARY_SELECT} FROM coach_runs ${where} ORDER BY range_start DESC, id DESC LIMIT ?`
      )
      .all(...args) as CoachRunSummaryRow[];

    return rows.map((r) => rowToSummaryDto(r));
}

export function getCoachRun(
  deps: CoachRunsRepoDeps,
  id: number,
  precomputedAnalytics?: CoachAnalyticsResponseDTO,
  locale?: AppLocale
): CoachRunDetailDTO | null {
  const row = deps.sqlite
    .prepare('SELECT * FROM coach_runs WHERE id = ? LIMIT 1')
    .get(id) as CoachRunRow | undefined;
  return row ? rowToDetailDto(deps, row, precomputedAnalytics, locale) : null;
}

export function rateCoachRun(
  deps: Pick<CoachRunsRepoDeps, 'db' | 'sqlite'>,
  id: number,
  rating: -1 | 0 | 1,
  note?: string
): CoachRunSummaryDTO | null {
    const existing = deps.sqlite
      .prepare('SELECT id FROM coach_runs WHERE id = ? LIMIT 1')
      .get(id) as { id: number } | undefined;
    if (!existing) return null;

    deps.db
      .update(coachRuns)
      .set({
        rating: rating === 0 ? null : rating,
        ratingNote: note !== undefined ? note || null : undefined,
        updatedAt: nowUnix(),
      })
      .where(eq(coachRuns.id, id))
      .run();

    const updated = deps.sqlite
      .prepare(`SELECT ${COACH_RUN_SUMMARY_SELECT} FROM coach_runs WHERE id = ? LIMIT 1`)
      .get(id) as CoachRunSummaryRow;
    return rowToSummaryDto(updated);
}

export function setCoachRunExternalText(
  deps: CoachRunsRepoDeps,
  id: number,
  text: string
): CoachRunDetailDTO | null {
    const existing = deps.sqlite
      .prepare('SELECT id FROM coach_runs WHERE id = ? LIMIT 1')
      .get(id) as { id: number } | undefined;
    if (!existing) return null;

    deps.db
      .update(coachRuns)
      .set({
        externalText: text.trim() || null,
        updatedAt: nowUnix(),
      })
      .where(eq(coachRuns.id, id))
      .run();

    return getCoachRun(deps, id);
}

export function listCoachHypotheses(
  sqlite: Database.Database,
  status?: CoachHypothesisStatus
): CoachHypothesisDTO[] {
    const rows = status
      ? (sqlite
          .prepare('SELECT * FROM coach_hypotheses WHERE status = ? ORDER BY updated_at DESC')
          .all(status) as HypothesisRow[])
      : (sqlite
          .prepare('SELECT * FROM coach_hypotheses ORDER BY updated_at DESC LIMIT 100')
          .all() as HypothesisRow[]);

    return rows.map((h) => mapHypothesisRow(h));
}

export function updateCoachHypothesis(
  deps: Pick<CoachRunsRepoDeps, 'db' | 'sqlite'>,
  id: number,
  status: CoachHypothesisStatus,
  evidence?: string
): CoachHypothesisDTO | null {
    const existing = deps.sqlite
      .prepare('SELECT id, title, domain, text, rule_json, eval_json FROM coach_hypotheses WHERE id = ? LIMIT 1')
      .get(id) as
      | {
          id: number;
          title: string | null;
          domain: string | null;
          text: string;
          rule_json: string | null;
          eval_json: string | null;
        }
      | undefined;
    if (!existing) return null;

    deps.db
      .update(coachHypotheses)
      .set({
        status,
        ...(evidence !== undefined ? { evidence: evidence || null } : {}),
        updatedAt: nowUnix(),
      })
      .where(eq(coachHypotheses.id, id))
      .run();

    if (status === 'confirmed' && existing.rule_json) {
      const rule = safeJsonParse<CoachHypothesisRuleDTO | null>(existing.rule_json, null);
      if (rule) {
        const evalResult = safeJsonParse<CoachHypothesisEvalDTO | null>(existing.eval_json, null);
        promoteHypothesisToPlaybook(deps.sqlite, {
          id: existing.id,
          title: existing.title,
          domain: existing.domain,
          text: existing.text,
          rule,
          evalResult,
        });
      }
    }

    const row = deps.sqlite
      .prepare('SELECT * FROM coach_hypotheses WHERE id = ? LIMIT 1')
      .get(id) as HypothesisRow;
    return mapHypothesisRow(row);
}

export function applyHypothesesFromOutput(
  deps: Pick<CoachRunsRepoDeps, 'db' | 'sqlite'>,
  runId: number,
  output: CoachOutputDTO,
  ts: number,
  createdHypothesisIds: number[] = []
): void {
    if (createdHypothesisIds.length > 0) {
      const ph = createdHypothesisIds.map(() => '?').join(',');
      deps.sqlite
        .prepare(`UPDATE coach_hypotheses SET created_run_id = ?, last_run_id = ? WHERE id IN (${ph})`)
        .run(runId, runId, ...createdHypothesisIds);
    }

    // Expire stale open narrative hypotheses (> 60 days); keep executable rules managed by Scientist
    const expireBefore = ts - HYPOTHESIS_TTL_DAYS * 86_400;
    deps.sqlite
      .prepare(
        `UPDATE coach_hypotheses SET status = 'expired', updated_at = ?
         WHERE status = 'open' AND rule_json IS NULL AND created_at < ?`
      )
      .run(ts, expireBefore);

    // Update reviewed hypotheses (narrative LLM output must never override executable rules)
    for (const rev of output.hipotesis_revisadas ?? []) {
      const existing = deps.sqlite
        .prepare('SELECT id, status, rule_json FROM coach_hypotheses WHERE id = ? LIMIT 1')
        .get(rev.id) as { id: number; status: string; rule_json: string | null } | undefined;
      if (!existing || existing.status !== 'open' || existing.rule_json !== null) continue;

      const mappedStatus: CoachHypothesisStatus =
        rev.estado === 'confirmada'
          ? 'confirmed'
          : rev.estado === 'refutada'
            ? 'refuted'
            : 'open';

      deps.db
        .update(coachHypotheses)
        .set({
          status: mappedStatus,
          lastRunId: runId,
          evidence: rev.texto,
          updatedAt: ts,
        })
        .where(eq(coachHypotheses.id, rev.id))
        .run();
    }

    // Insert up to 2 fallback text-only hypotheses only if no executable hypotheses were already persisted
    if (createdHypothesisIds.length > 0) return;

    const openTexts = new Set(
      (
        deps.sqlite
          .prepare("SELECT LOWER(text) AS t FROM coach_hypotheses WHERE status = 'open'")
          .all() as Array<{ t: string }>
      ).map((r) => r.t.trim())
    );

    for (const h of (output.hipotesis_nuevas ?? []).slice(0, 2)) {
      const norm = h.texto.trim();
      if (!norm || openTexts.has(norm.toLowerCase())) continue;
      openTexts.add(norm.toLowerCase());
      deps.db
        .insert(coachHypotheses)
        .values({
          text: norm,
          metricsJson: JSON.stringify(h.metricas ?? []),
          status: 'open',
          createdRunId: runId,
          lastRunId: runId,
          createdAt: ts,
          updatedAt: ts,
        })
        .run();
    }
}
