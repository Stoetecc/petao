import type Database from 'better-sqlite3';
import type {
  CoachHypothesisEvalDTO,
  CoachHypothesisRuleDTO,
  CoachPlaybookStatus,
} from '../../../../shared/types.js';
import { nowUnix } from '../../../utils/time.js';
import type { DayFeatureVector } from '../../analytics/correlations.js';
import type { CoachGoals } from '../../analytics/health-features.js';
import { benjaminiHochberg } from '../../analytics/stats-rigor.js';
import { createExecutableHypothesis, upsertPlaybookEntry } from '../playbook-store.js';
import {
  buildDynamicTagDiscoveryTemplates,
  DISCOVERY_CANDIDATE_TEMPLATES,
  type DiscoveryTemplate,
} from '../scientist-templates.js';
import { evaluateHypothesisRule, evaluateHypothesisRuleWithStats } from './rule-evaluator.js';

function buildRuleSlug(title: string, rule: CoachHypothesisRuleDTO): string {
  const base = `${rule.condition.metric}-${rule.outcome.metric}-lag${rule.outcome.lagDays}-${title}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base.slice(0, 64) || `rule-${Date.now()}`;
}

function resolveConfidence(ev: CoachHypothesisEvalDTO): 'alta' | 'media' | 'baja' {
  const total = ev.nA + ev.nB;
  const absD = Math.abs(ev.cliffsDelta ?? 0);
  if (total >= 24 && absD >= 0.4 && (ev.temporalConsistency ?? 0) >= 1) return 'alta';
  if (total >= 14 && absD >= 0.25) return 'media';
  return 'baja';
}

export interface ScientificCycleSummary {
  evaluatedHypotheses: number;
  confirmedCount: number;
  refutedCount: number;
  promotedToPlaybook: number;
  observingPlaybookCount: number;
  reactivatedPlaybookCount: number;
  driftedPlaybookCount: number;
}

export interface ScientificDiscoverySummary extends ScientificCycleSummary {
  discoveredCount: number;
}

export function getRuleCanonicalKey(rule: CoachHypothesisRuleDTO): string {
  return JSON.stringify({
    c: rule.condition,
    w: rule.conditionWindowDays ?? 1,
    f: rule.filter ?? null,
    o: rule.outcome,
  });
}

export function isRuleEvaluationDegenerate(
  rule: CoachHypothesisRuleDTO,
  evalResult: CoachHypothesisEvalDTO
): boolean {
  if (rule.condition.metric === rule.outcome.metric && rule.outcome.lagDays === 0) {
    return true;
  }
  if (evalResult.nA === 0 || evalResult.nB === 0) {
    return true;
  }
  if (evalResult.nA + evalResult.nB >= 20 && Math.min(evalResult.nA, evalResult.nB) < 2) {
    return true;
  }
  return false;
}

export function promoteHypothesisToPlaybook(
  sqlite: Database.Database,
  input: {
    id: number;
    title: string | null;
    domain: string | null;
    text: string;
    rule: CoachHypothesisRuleDTO;
    evalResult: CoachHypothesisEvalDTO | null;
    nowEpochSec?: number;
  }
): void {
  const title = input.title?.trim() || input.text.slice(0, 80);
  const slug = buildRuleSlug(title, input.rule);
  const summary = input.evalResult
    ? `${input.text} (${input.evalResult.summary})`
    : input.text;
  upsertPlaybookEntry(sqlite, {
    slug,
    domain: input.domain?.trim() || 'sinergias',
    title,
    summary,
    rule: input.rule,
    stats: input.evalResult,
    confidence: input.evalResult ? resolveConfidence(input.evalResult) : 'baja',
    status: 'observing',
    hypothesisId: input.id,
    driftNote: 'Confirmada en Laboratorio: en observación inicial (puedes activarla en 1 toque).',
    nowEpochSec: input.nowEpochSec,
  });
}

export function discoverHypothesisCandidates(params: {
  sqlite: Database.Database;
  dayMap: Map<string, DayFeatureVector>;
  goals: CoachGoals;
  rangeEnd: string;
  tagLabels?: Record<string, string>;
  maxNew?: number;
  nowEpochSec?: number;
}): { discoveredCount: number; createdIds: number[] } {
  const { sqlite, dayMap, goals, rangeEnd } = params;
  const maxNew = params.maxNew ?? 8;

  const existingKeys = new Set<string>();
  const hypRows = sqlite
    .prepare('SELECT rule_json FROM coach_hypotheses WHERE rule_json IS NOT NULL')
    .all() as Array<{ rule_json: string }>;
  for (const r of hypRows) {
    try {
      const parsed = JSON.parse(r.rule_json) as CoachHypothesisRuleDTO;
      existingKeys.add(getRuleCanonicalKey(parsed));
    } catch {
      // ignore malformed rule_json
    }
  }
  const pbRows = sqlite
    .prepare('SELECT rule_json FROM coach_playbook WHERE rule_json IS NOT NULL')
    .all() as Array<{ rule_json: string }>;
  for (const r of pbRows) {
    try {
      const parsed = JSON.parse(r.rule_json) as CoachHypothesisRuleDTO;
      existingKeys.add(getRuleCanonicalKey(parsed));
    } catch {
      // ignore malformed rule_json
    }
  }

  type CandidateEval = {
    tpl: DiscoveryTemplate;
    evalResult: CoachHypothesisEvalDTO;
    key: string;
  };
  const bestByFamily = new Map<string, CandidateEval>();

  const allCandidates = [
    ...DISCOVERY_CANDIDATE_TEMPLATES,
    ...buildDynamicTagDiscoveryTemplates(dayMap, params.tagLabels),
  ];

  type ValidCandidate = {
    tpl: DiscoveryTemplate;
    evalResult: CoachHypothesisEvalDTO;
    pValue: number;
    key: string;
  };
  const validCandidates: ValidCandidate[] = [];

  for (const tpl of allCandidates) {
    const { evalResult, pValue } = evaluateHypothesisRuleWithStats({
      rule: tpl.rule,
      dayMap,
      goals,
      rangeEnd,
      windowDays: 120,
    });

    if (isRuleEvaluationDegenerate(tpl.rule, evalResult)) continue;
    const minReq = tpl.rule.minSamplesPerGroup ?? 6;
    if (evalResult.nA < minReq || evalResult.nB < minReq) continue;
    if (pValue === null) continue;

    validCandidates.push({
      tpl,
      evalResult,
      pValue,
      key: getRuleCanonicalKey(tpl.rule),
    });
  }

  const fdr = benjaminiHochberg(
    validCandidates.map((c) => c.pValue),
    0.15
  );

  for (let idx = 0; idx < validCandidates.length; idx += 1) {
    if (!fdr.significant[idx]) continue;
    const { tpl, evalResult, key } = validCandidates[idx]!;
    if (evalResult.verdict === 'refuted') continue;

    const delta = evalResult.cliffsDelta;
    const matchesDir =
      delta !== null &&
      ((tpl.rule.outcome.expectedDirection === 'up' && delta > 0) ||
        (tpl.rule.outcome.expectedDirection === 'down' && delta < 0));
    if (!matchesDir || Math.abs(delta ?? 0) < 0.33) continue;

    const prev = bestByFamily.get(tpl.family);
    if (!prev) {
      bestByFamily.set(tpl.family, { tpl, evalResult, key });
      continue;
    }

    const curConf = evalResult.verdict === 'confirmed' ? 1 : 0;
    const prevConf = prev.evalResult.verdict === 'confirmed' ? 1 : 0;
    const curAbs = Math.abs(evalResult.cliffsDelta ?? 0);
    const prevAbs = Math.abs(prev.evalResult.cliffsDelta ?? 0);
    if (curConf > prevConf || (curConf === prevConf && curAbs > prevAbs)) {
      bestByFamily.set(tpl.family, { tpl, evalResult, key });
    }
  }

  const ranked = [...bestByFamily.values()]
    .filter((c) => !existingKeys.has(c.key))
    .sort((a, b) => {
      const ca = a.evalResult.verdict === 'confirmed' ? 1 : 0;
      const cb = b.evalResult.verdict === 'confirmed' ? 1 : 0;
      if (ca !== cb) return cb - ca;
      return Math.abs(b.evalResult.cliffsDelta ?? 0) - Math.abs(a.evalResult.cliffsDelta ?? 0);
    })
    .slice(0, maxNew);

  const createdIds: number[] = [];
  for (const c of ranked) {
    const id = createExecutableHypothesis(sqlite, {
      title: c.tpl.title,
      domain: c.tpl.domain,
      text: c.tpl.text,
      metrics: c.tpl.metrics,
      rule: c.tpl.rule,
      source: 'scientist',
      evalResult: c.evalResult,
      nowEpochSec: params.nowEpochSec,
    });
    createdIds.push(id);
  }

  return { discoveredCount: createdIds.length, createdIds };
}

export function runScientificCycle(params: {
  sqlite: Database.Database;
  dayMap: Map<string, DayFeatureVector>;
  goals: CoachGoals;
  rangeEnd: string;
  nowEpochSec?: number;
}): ScientificCycleSummary {
  const { sqlite, dayMap, goals, rangeEnd } = params;
  const ts = params.nowEpochSec ?? nowUnix();

  const openHypRows = sqlite
    .prepare(
      `SELECT id, text, title, domain, rule_json
       FROM coach_hypotheses
       WHERE status = 'open' AND rule_json IS NOT NULL`
    )
    .all() as Array<{
    id: number;
    text: string;
    title: string | null;
    domain: string | null;
    rule_json: string;
  }>;

  let evaluatedHypotheses = 0;
  let confirmedCount = 0;
  let refutedCount = 0;
  let promotedToPlaybook = 0;
  const newlyPromotedHypIds = new Set<number>();

  for (const row of openHypRows) {
    let rule: CoachHypothesisRuleDTO;
    try {
      rule = JSON.parse(row.rule_json) as CoachHypothesisRuleDTO;
    } catch {
      continue;
    }

    evaluatedHypotheses += 1;
    const evalResult = evaluateHypothesisRule({
      rule,
      dayMap,
      goals,
      rangeEnd,
      windowDays: 120,
    });

    const dbStatus =
      evalResult.verdict === 'confirmed'
        ? 'confirmed'
        : evalResult.verdict === 'refuted'
          ? 'refuted'
          : 'open';

    sqlite
      .prepare(
        `UPDATE coach_hypotheses
         SET eval_json = ?, evidence = ?, status = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(JSON.stringify(evalResult), evalResult.summary, dbStatus, ts, row.id);

    if (dbStatus === 'confirmed') {
      confirmedCount += 1;
      promoteHypothesisToPlaybook(sqlite, {
        id: row.id,
        title: row.title,
        domain: row.domain,
        text: row.text,
        rule,
        evalResult,
        nowEpochSec: ts,
      });
      newlyPromotedHypIds.add(row.id);
      promotedToPlaybook += 1;
    } else if (dbStatus === 'refuted') {
      refutedCount += 1;
    }
  }

  // Recalibrar reglas del Playbook (active, observing, drifted) con ventana 120d + drift 45d.
  // Nunca reactiva entradas 'archived' (decisión manual del usuario).
  const playbookRows = sqlite
    .prepare(
      `SELECT id, hypothesis_id, title, rule_json, stats_json, confidence, status, drift_note
       FROM coach_playbook
       WHERE status IN ('active', 'observing', 'drifted') AND rule_json IS NOT NULL`
    )
    .all() as Array<{
    id: number;
    hypothesis_id: number | null;
    title: string;
    rule_json: string;
    stats_json: string | null;
    confidence: string;
    status: CoachPlaybookStatus;
    drift_note: string | null;
  }>;

  let observingPlaybookCount = 0;
  let reactivatedPlaybookCount = 0;
  let driftedPlaybookCount = 0;

  for (const entry of playbookRows) {
    if (entry.hypothesis_id !== null && newlyPromotedHypIds.has(entry.hypothesis_id)) {
      continue;
    }
    let rule: CoachHypothesisRuleDTO;
    try {
      rule = JSON.parse(entry.rule_json) as CoachHypothesisRuleDTO;
    } catch {
      continue;
    }

    let histStats: CoachHypothesisEvalDTO | null = null;
    if (entry.stats_json) {
      try {
        histStats = JSON.parse(entry.stats_json) as CoachHypothesisEvalDTO;
      } catch {
        histStats = null;
      }
    }

    const fullEval = evaluateHypothesisRule({
      rule,
      dayMap,
      goals,
      rangeEnd,
      windowDays: 120,
    });

    const recentEval = evaluateHypothesisRule({
      rule: { ...rule, minSamplesPerGroup: 6 },
      dayMap,
      goals,
      rangeEnd,
      windowDays: 45,
    });

    const minFullSamples = rule.minSamplesPerGroup ?? 6;
    const nextConfidence =
      fullEval.nA >= minFullSamples && fullEval.nB >= minFullSamples
        ? resolveConfidence(fullEval)
        : (entry.confidence as 'alta' | 'media' | 'baja');
    const nextStatsJson = fullEval.verdict !== 'open' ? JSON.stringify(fullEval) : entry.stats_json;

    let nextStatus: CoachPlaybookStatus = entry.status;
    let driftNote: string | null = entry.drift_note;

    if (recentEval.nA >= 6 && recentEval.nB >= 6 && recentEval.cliffsDelta !== null) {
      const expectedUp = rule.outcome.expectedDirection === 'up';
      const signedRecent = expectedUp ? recentEval.cliffsDelta : -recentEval.cliffsDelta;
      const baselineAbs = Math.max(
        Math.abs(histStats?.cliffsDelta ?? 0),
        Math.abs(fullEval.cliffsDelta ?? 0)
      );

      const strongInversion = signedRecent <= -0.25;
      const inverted = signedRecent <= -0.2;
      const faded = Math.abs(recentEval.cliffsDelta) < 0.08 && baselineAbs >= 0.33;
      const attenuated =
        !inverted && !faded && signedRecent < 0.18 && fullEval.verdict !== 'confirmed';
      const strongRecent = signedRecent >= 0.25;
      const emergingRecent = signedRecent >= 0.18;

      if (entry.status === 'active') {
        if (strongInversion) {
          nextStatus = 'drifted';
          driftedPlaybookCount += 1;
          driftNote = `En los últimos 45 días el patrón se ha invertido (Cliff's d reciente ${recentEval.cliffsDelta}, n=${recentEval.nA}/${recentEval.nB}).`;
        } else if (inverted || faded || attenuated) {
          nextStatus = 'observing';
          observingPlaybookCount += 1;
          driftNote = faded
            ? `En observación: en los últimos 45 días el efecto se ha diluido respecto al histórico (Cliff's d reciente ${recentEval.cliffsDelta}, n=${recentEval.nA}/${recentEval.nB}).`
            : `En observación: en los últimos 45 días el impacto se ha moderado (Cliff's d reciente ${recentEval.cliffsDelta}, n=${recentEval.nA}/${recentEval.nB}).`;
        } else {
          nextStatus = 'active';
          driftNote = null;
        }
      } else if (entry.status === 'observing') {
        const awaitingManualActivation = Boolean(
          entry.drift_note?.startsWith('Confirmada en Laboratorio:')
        );
        if (inverted || faded || Math.abs(recentEval.cliffsDelta) < 0.08) {
          nextStatus = 'drifted';
          driftedPlaybookCount += 1;
          driftNote = inverted
            ? `En los últimos 45 días el patrón se ha invertido (Cliff's d reciente ${recentEval.cliffsDelta}, n=${recentEval.nA}/${recentEval.nB}).`
            : `En los últimos 45 días el efecto se ha diluido respecto al histórico (Cliff's d reciente ${recentEval.cliffsDelta}).`;
        } else if (awaitingManualActivation) {
          nextStatus = 'observing';
          driftNote = entry.drift_note;
        } else if (strongRecent) {
          nextStatus = 'active';
          reactivatedPlaybookCount += 1;
          driftNote = null;
        } else {
          nextStatus = 'observing';
          driftNote = `En observación: en los últimos 45 días el impacto sigue moderado (Cliff's d reciente ${recentEval.cliffsDelta}, n=${recentEval.nA}/${recentEval.nB}).`;
        }
      } else if (entry.status === 'drifted') {
        if (strongRecent && fullEval.verdict === 'confirmed') {
          nextStatus = 'active';
          reactivatedPlaybookCount += 1;
          driftNote = null;
        } else if (emergingRecent) {
          nextStatus = 'observing';
          observingPlaybookCount += 1;
          driftNote = `En observación: el patrón ha vuelto a mostrarse en los últimos 45 días (Cliff's d reciente ${recentEval.cliffsDelta}, n=${recentEval.nA}/${recentEval.nB}).`;
        } else {
          nextStatus = 'drifted';
        }
      }
    }

    sqlite
      .prepare(
        `UPDATE coach_playbook
         SET stats_json = ?, recent_eval_json = ?, confidence = ?, status = ?, drift_note = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(nextStatsJson, JSON.stringify(recentEval), nextConfidence, nextStatus, driftNote, ts, entry.id);
  }

  return {
    evaluatedHypotheses,
    confirmedCount,
    refutedCount,
    promotedToPlaybook,
    observingPlaybookCount,
    reactivatedPlaybookCount,
    driftedPlaybookCount,
  };
}
