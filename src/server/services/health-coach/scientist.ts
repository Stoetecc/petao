import type Database from 'better-sqlite3';
import type {
  CoachHypothesisEvalDTO,
  CoachHypothesisRuleDTO,
  CoachPlaybookEntryDTO,
  CoachPlaybookStatus,
  CoachRuleMetric,
  CoachRulePredicateDTO,
} from '../../../shared/types.js';
import { nowUnix, shiftDateIso } from '../../utils/time.js';
import type { DayFeatureVector } from '../analytics/correlations.js';
import { mean, median, round1, round2, type CoachGoals } from '../analytics/health-features.js';
import { createExecutableHypothesis, upsertPlaybookEntry } from './playbook-store.js';
import {
  buildDynamicTagDiscoveryTemplates,
  DISCOVERY_CANDIDATE_TEMPLATES,
  type DiscoveryTemplate,
} from './scientist-templates.js';

export function computeCliffsDelta(valsA: number[], valsB: number[]): number | null {
  if (valsA.length === 0 || valsB.length === 0) return null;
  let greater = 0;
  let less = 0;
  for (const a of valsA) {
    for (const b of valsB) {
      if (a > b) greater += 1;
      else if (a < b) less += 1;
    }
  }
  return round2((greater - less) / (valsA.length * valsB.length));
}

export function classifyEffectSize(
  delta: number | null
): CoachHypothesisEvalDTO['effectSizeLabel'] {
  if (delta === null) return 'insuficiente';
  const abs = Math.abs(delta);
  if (abs < 0.147) return 'despreciable';
  if (abs < 0.33) return 'pequeño';
  if (abs < 0.474) return 'medio';
  return 'grande';
}

export function extractRuleMetricValue(
  day: DayFeatureVector | undefined,
  metric: CoachRuleMetric
): number | null {
  if (!day) return null;
  switch (metric) {
    case 'steps':
      return day.steps;
    case 'activeMinutes':
      return day.activeMinutes;
    case 'activeCaloriesKcal':
      return day.activeCaloriesKcal;
    case 'sleepMinutes':
      return day.sleepMinutes;
    case 'sleepDeepMinutes':
      return day.sleepDeepMinutes;
    case 'sleepDeepPct':
      return day.sleepDeepPct;
    case 'sleepDebt7dMinutes':
      return day.sleepDebt7dMinutes;
    case 'bedtimeShifted':
      return day.bedtimeShifted;
    case 'restingHrBpm':
      return day.restingHrBpm;
    case 'hrvMs':
      return day.hrvMs;
    case 'readinessScore':
      return day.readinessScore ?? null;
    case 'acwr':
      return day.acwr;
    case 'trainingLoad':
      return day.trainingLoad;
    case 'effectiveSets':
      return day.effectiveSets;
    case 'climbingMinutes':
      return day.climbingMinutes;
    case 'workoutStartHour':
      return day.workoutStartHour;
    case 'workoutAvgRir':
      return day.workoutAvgRir;
    case 'workoutPrCount':
      return day.workoutPrCount;
    case 'cardiacEfficiency':
      return day.cardiacEfficiency;
    case 'intraSetRepDropPct':
      return day.intraSetRepDropPct;
    case 'intraSetRirDrop':
      return day.intraSetRirDrop;
    case 'hasLoadWorkout':
      return day.hasLoadWorkout ? 1 : 0;
    case 'hasPreWorkout':
      return day.hasPreWorkout ? 1 : 0;
    case 'hasAfternoonPreWorkout':
      return day.hasAfternoonPreWorkout ? 1 : 0;
    case 'hasClimbing':
      return day.hasClimbing ? 1 : 0;
    case 'hasPullWorkout':
      return day.hasPullWorkout ? 1 : 0;
    case 'perceivedEnergy':
      return day.perceivedEnergy;
    case 'perceivedStress':
      return day.perceivedStress;
    case 'maxDiscomfortSeverity':
      return day.maxDiscomfortSeverity;
    case 'preSleepListeningMin':
      return day.preSleepListeningMin ?? null;
    case 'preSleepMusicBpm':
      return day.preSleepMusicBpm ?? null;
    case 'preSleepMusicEnergy':
      return day.preSleepMusicEnergy ?? null;
    case 'preSleepMusicArousal':
      return day.preSleepMusicArousal ?? null;
    case 'preSleepMusicLufs':
      return day.preSleepMusicLufs ?? null;
    case 'preSleepCalmShare':
      return day.preSleepCalmShare ?? null;
    case 'preSleepSilenceBeforeMin':
      return day.preSleepSilenceBeforeMin ?? null;
    case 'workoutMusicBpm':
      return day.workoutMusicBpm ?? null;
    case 'workoutMusicEnergy':
      return day.workoutMusicEnergy ?? null;
    default: {
      if (metric.startsWith('tag:')) {
        const slug = metric.slice(4);
        if (slug === 'pre_workout') {
          return day.hasPreWorkout ? 1 : 0;
        }
        if (!day.hasCheckin) return null;
        return day.tagSet.has(slug) ? 1 : 0;
      }
      return null;
    }
  }
}

function resolveThreshold(
  pred: CoachRulePredicateDTO,
  medians: Map<CoachRuleMetric, number | null>,
  goals: CoachGoals
): number | null {
  if (pred.ref === 'value') return pred.value;
  if (pred.ref === 'goal' || pred.ref === 'goal_minus') {
    let baseGoal: number | null = null;
    if (pred.metric === 'sleepMinutes') baseGoal = goals.sleepMinutes;
    else if (pred.metric === 'steps') baseGoal = Math.round(goals.stepsWeekly / 7);
    if (baseGoal === null) return null;
    return pred.ref === 'goal_minus' ? baseGoal - pred.value : baseGoal;
  }
  const med = medians.get(pred.metric) ?? null;
  if (med === null) return null;
  if (pred.ref === 'median') return med;
  if (pred.ref === 'median_plus') return med + pred.value;
  return med - pred.value;
}

function compareWithOp(actual: number, op: CoachRulePredicateDTO['op'], target: number): boolean {
  switch (op) {
    case '>':
      return actual > target;
    case '>=':
      return actual >= target;
    case '<':
      return actual < target;
    case '<=':
      return actual <= target;
    case 'eq':
      return Math.abs(actual - target) <= 1e-6;
  }
}

function computeMedianMap(
  days: DayFeatureVector[],
  metrics: CoachRuleMetric[]
): Map<CoachRuleMetric, number | null> {
  const out = new Map<CoachRuleMetric, number | null>();
  for (const m of metrics) {
    if (out.has(m)) continue;
    const vals = days
      .map((d) => extractRuleMetricValue(d, m))
      .filter((v): v is number => v !== null && Number.isFinite(v));
    out.set(m, median(vals));
  }
  return out;
}

function evaluatePredicateOnDay(
  day: DayFeatureVector | undefined,
  pred: CoachRulePredicateDTO,
  threshold: number | null
): boolean | null {
  if (threshold === null) return null;
  const val = extractRuleMetricValue(day, pred.metric);
  if (val === null || !Number.isFinite(val)) return null;
  return compareWithOp(val, pred.op, threshold);
}

function evaluateConditionOnAnchor(params: {
  rule: CoachHypothesisRuleDTO;
  anchorIso: string;
  anchorDay: DayFeatureVector | undefined;
  dayMap: Map<string, DayFeatureVector>;
  condThreshold: number | null;
  filterThreshold: number | null;
}): boolean | null {
  const { rule, anchorIso, anchorDay, dayMap, condThreshold, filterThreshold } = params;
  if (rule.filter) {
    const fHit = evaluatePredicateOnDay(anchorDay, rule.filter, filterThreshold);
    if (fHit !== true) return false;
  }

  const condToday = evaluatePredicateOnDay(anchorDay, rule.condition, condThreshold);
  const condWin = rule.conditionWindowDays ?? 1;
  if (condWin === 2) {
    const prevDay = dayMap.get(shiftDateIso(anchorIso, -1));
    const condPrev = evaluatePredicateOnDay(prevDay, rule.condition, condThreshold);
    if (condToday === true || condPrev === true) return true;
    if (condToday === false && (condPrev === false || condPrev === null)) return false;
    return null;
  }
  return condToday;
}

function createEmptyDayVector(dateIso: string): DayFeatureVector {
  return {
    dateIso,
    steps: null,
    activeMinutes: null,
    activeCaloriesKcal: null,
    sleepMinutes: null,
    sleepDeepMinutes: null,
    sleepDeepPct: null,
    sleepDebt7dMinutes: null,
    bedtimeShifted: null,
    restingHrBpm: null,
    hrvMs: null,
    readinessScore: null,
    acwr: null,
    trainingLoad: null,
    effectiveSets: 0,
    climbingMinutes: 0,
    hasLoadWorkout: false,
    hasPreWorkout: false,
    hasAfternoonPreWorkout: false,
    workoutAvgRir: null,
    workoutPrCount: 0,
    workoutStartHour: null,
    hasClimbing: false,
    hasPullWorkout: false,
    weightedMuscleSets: {},
    cardiacEfficiency: null,
    intraSetRepDropPct: null,
    intraSetRirDrop: null,
    hasCheckin: false,
    perceivedEnergy: null,
    perceivedStress: null,
    tags: [],
    tagSet: new Set(),
    discomforts: {},
    maxDiscomfortSeverity: null,
    activeDiscomfortCount: 0,
  };
}

export function evaluateHypothesisRule(params: {
  rule: CoachHypothesisRuleDTO;
  dayMap: Map<string, DayFeatureVector>;
  goals: CoachGoals;
  rangeEnd: string;
  windowDays?: number;
}): CoachHypothesisEvalDTO {
  const windowDays = params.windowDays ?? 120;
  const startIso = shiftDateIso(params.rangeEnd, -(windowDays - 1));
  const days = [...params.dayMap.values()]
    .filter((d) => d.dateIso >= startIso && d.dateIso <= params.rangeEnd)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  const neededMetrics: CoachRuleMetric[] = [params.rule.condition.metric];
  if (params.rule.filter) neededMetrics.push(params.rule.filter.metric);
  const medians = computeMedianMap(days, neededMetrics);

  const condThreshold = resolveThreshold(params.rule.condition, medians, params.goals);
  const filterThreshold = params.rule.filter
    ? resolveThreshold(params.rule.filter, medians, params.goals)
    : null;

  const samplesA: Array<{ dateIso: string; value: number }> = [];
  const samplesB: Array<{ dateIso: string; value: number }> = [];

  for (const d of days) {
    if (params.rule.filter) {
      const fHit = evaluatePredicateOnDay(d, params.rule.filter, filterThreshold);
      if (fHit !== true) continue;
    }

    const condMatch = evaluateConditionOnAnchor({
      rule: params.rule,
      anchorIso: d.dateIso,
      anchorDay: d,
      dayMap: params.dayMap,
      condThreshold,
      filterThreshold,
    });
    if (condMatch === null) continue;

    const targetDay =
      params.rule.outcome.lagDays === 0
        ? d
        : params.dayMap.get(shiftDateIso(d.dateIso, params.rule.outcome.lagDays));
    const outcomeVal = extractRuleMetricValue(targetDay, params.rule.outcome.metric);
    if (outcomeVal === null || !Number.isFinite(outcomeVal)) continue;

    if (condMatch) {
      samplesA.push({ dateIso: d.dateIso, value: outcomeVal });
    } else {
      samplesB.push({ dateIso: d.dateIso, value: outcomeVal });
    }
  }

  const valsA = samplesA.map((s) => s.value);
  const valsB = samplesB.map((s) => s.value);
  const nA = valsA.length;
  const nB = valsB.length;
  const medA = median(valsA);
  const medB = median(valsB);
  const mnA = mean(valsA);
  const mnB = mean(valsB);
  const medianA = medA !== null ? round2(medA) : null;
  const medianB = medB !== null ? round2(medB) : null;
  const meanA = mnA !== null ? round2(mnA) : null;
  const meanB = mnB !== null ? round2(mnB) : null;

  const delta = medianA !== null && medianB !== null ? round2(medianA - medianB) : null;
  const deltaPct =
    delta !== null && medianB !== null && Math.abs(medianB) > 1e-6
      ? round1((delta / Math.abs(medianB)) * 100)
      : null;

  const minSamples = params.rule.minSamplesPerGroup ?? 6;
  if (nA < minSamples || nB < minSamples) {
    return {
      evaluatedAtIso: params.rangeEnd,
      windowDays,
      nA,
      nB,
      medianA,
      medianB,
      meanA,
      meanB,
      delta,
      deltaPct,
      cliffsDelta: null,
      effectSizeLabel: 'insuficiente',
      temporalConsistency: null,
      verdict: 'open',
      summary: `Muestra insuficiente (nA=${nA}, nB=${nB}, mínimo ${minSamples} por grupo).`,
    };
  }

  const cliffsDelta = computeCliffsDelta(valsA, valsB);
  const effectSizeLabel = classifyEffectSize(cliffsDelta);

  // Validación walk-forward temporal estricta (70% descubrimiento -> 30% out-of-sample con purging de frontera lagDays)
  const allDates = [...samplesA, ...samplesB].map((s) => s.dateIso).sort();
  const splitIdx = Math.max(1, Math.min(allDates.length - 1, Math.floor(allDates.length * 0.7)));
  const splitIso = allDates[splitIdx]!;
  const outcomeLag = Math.max(0, params.rule.outcome.lagDays);
  const aTrain = samplesA
    .filter((s) => s.dateIso < splitIso && (outcomeLag === 0 || shiftDateIso(s.dateIso, outcomeLag) < splitIso))
    .map((s) => s.value);
  const bTrain = samplesB
    .filter((s) => s.dateIso < splitIso && (outcomeLag === 0 || shiftDateIso(s.dateIso, outcomeLag) < splitIso))
    .map((s) => s.value);
  const aTest = samplesA.filter((s) => s.dateIso >= splitIso).map((s) => s.value);
  const bTest = samplesB.filter((s) => s.dateIso >= splitIso).map((s) => s.value);

  let temporalConsistency: number | null = null;
  let oosConfirmed = false;
  if (aTrain.length >= 3 && bTrain.length >= 3 && aTest.length >= 3 && bTest.length >= 3) {
    const dTrain = median(aTrain)! - median(bTrain)!;
    const dTest = median(aTest)! - median(bTest)!;
    const expectedSign = params.rule.outcome.expectedDirection === 'up' ? 1 : -1;
    const sTrain = Math.abs(dTrain) < 1e-6 ? 0 : Math.sign(dTrain);
    const sTest = Math.abs(dTest) < 1e-6 ? 0 : Math.sign(dTest);
    const cliffsTest = computeCliffsDelta(aTest, bTest);
    const oosMinEffectOk =
      cliffsTest !== null &&
      (expectedSign > 0 ? cliffsTest >= 0.1 : cliffsTest <= -0.1);
    if (sTrain === expectedSign && sTest === expectedSign && oosMinEffectOk) {
      temporalConsistency = 1;
      oosConfirmed = true;
    } else if (sTrain === -expectedSign && sTest === -expectedSign) {
      temporalConsistency = 0;
    } else if ((sTrain === expectedSign && (sTest === 0 || !oosMinEffectOk)) || (sTest === expectedSign && sTrain === 0)) {
      temporalConsistency = 0.5;
    } else {
      temporalConsistency = 0;
    }
  }

  let verdict: CoachHypothesisEvalDTO['verdict'] = 'inconclusive';
  const expectedUp = params.rule.outcome.expectedDirection === 'up';
  if (cliffsDelta !== null) {
    const matchesExpected = expectedUp ? cliffsDelta >= 0.25 : cliffsDelta <= -0.25;
    const stronglyOpposite = expectedUp ? cliffsDelta <= -0.25 : cliffsDelta >= 0.25;
    if (matchesExpected && oosConfirmed) {
      verdict = 'confirmed';
    } else if (
      stronglyOpposite ||
      (nA >= minSamples + 4 && nB >= minSamples + 4 && Math.abs(cliffsDelta) < 0.12)
    ) {
      verdict = 'refuted';
    }
  }

  const deltaLabel = delta !== null ? (delta > 0 ? `+${delta}` : `${delta}`) : '—';
  const summary = `Mediana ${medianA ?? '—'} vs ${medianB ?? '—'} (delta ${deltaLabel}${deltaPct !== null ? ` / ${deltaPct}%` : ''}; n=${nA}/${nB}; Cliff's d=${cliffsDelta ?? '—'}, ${effectSizeLabel}).`;

  return {
    evaluatedAtIso: params.rangeEnd,
    windowDays,
    nA,
    nB,
    medianA,
    medianB,
    meanA,
    meanB,
    delta,
    deltaPct,
    cliffsDelta,
    effectSizeLabel,
    temporalConsistency,
    verdict,
    summary,
  };
}

/**
 * Filtra las reglas del Playbook que realmente aplican hoy:
 * - Disparo A: la condición (y filtro de sesión, si existe) se cumple hoy o para la sesión planificada.
 * - Disparo B: arrastre pasivo 24–72 h (`lagDays >= 1`) cuya condición se cumplió hace `lagDays` días.
 * Las reglas textuales manuales (`rule === null`) se mantienen elegibles por compatibilidad.
 */
export function filterApplicablePlaybookRulesForSession(params: {
  entries: CoachPlaybookEntryDTO[];
  todayIso: string;
  dayMap: Map<string, DayFeatureVector>;
  goals: CoachGoals;
  sessionKind: 'strength' | 'indoor_climbing';
  isPullRoutine: boolean;
  currentHour: number;
  limit?: number;
}): CoachPlaybookEntryDTO[] {
  const { entries, todayIso, dayMap, goals, sessionKind, isPullRoutine, currentHour } = params;
  const limit = params.limit ?? 4;
  if (entries.length === 0) return [];

  const startIso = shiftDateIso(todayIso, -119);
  const windowDays = [...dayMap.values()].filter(
    (d) => d.dateIso >= startIso && d.dateIso <= todayIso
  );

  const baseToday = dayMap.get(todayIso) ?? createEmptyDayVector(todayIso);
  const plannedToday: DayFeatureVector = {
    ...baseToday,
    hasLoadWorkout: true,
    hasClimbing: Boolean(baseToday.hasClimbing || sessionKind === 'indoor_climbing'),
    hasPullWorkout: Boolean(baseToday.hasPullWorkout || isPullRoutine),
    workoutStartHour: baseToday.workoutStartHour ?? currentHour,
  };

  const applicable = entries.filter((entry) => {
    const rule = entry.rule;
    if (!rule) return true;

    const neededMetrics: CoachRuleMetric[] = [rule.condition.metric];
    if (rule.filter) neededMetrics.push(rule.filter.metric);
    const medians = computeMedianMap(windowDays, neededMetrics);
    const condThreshold = resolveThreshold(rule.condition, medians, goals);
    const filterThreshold = rule.filter ? resolveThreshold(rule.filter, medians, goals) : null;

    const triggerToday = evaluateConditionOnAnchor({
      rule,
      anchorIso: todayIso,
      anchorDay: plannedToday,
      dayMap,
      condThreshold,
      filterThreshold,
    });
    if (triggerToday === true) return true;

    if (rule.outcome.lagDays >= 1) {
      const anchorIso = shiftDateIso(todayIso, -rule.outcome.lagDays);
      const anchorDay = dayMap.get(anchorIso);
      if (anchorDay) {
        const triggerLag = evaluateConditionOnAnchor({
          rule,
          anchorIso,
          anchorDay,
          dayMap,
          condThreshold,
          filterThreshold,
        });
        if (triggerLag === true) return true;
      }
    }

    return false;
  });

  return applicable
    .sort((a, b) => {
      const aHasRule = a.rule ? 1 : 0;
      const bHasRule = b.rule ? 1 : 0;
      if (aHasRule !== bHasRule) return bHasRule - aHasRule;
      const aAbs = Math.abs(a.recentEval?.cliffsDelta ?? a.stats?.cliffsDelta ?? 0);
      const bAbs = Math.abs(b.recentEval?.cliffsDelta ?? b.stats?.cliffsDelta ?? 0);
      return bAbs - aAbs;
    })
    .slice(0, limit);
}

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
    status: 'active',
    hypothesisId: input.id,
    driftNote: null,
  });
}

export function discoverHypothesisCandidates(params: {
  sqlite: Database.Database;
  dayMap: Map<string, DayFeatureVector>;
  goals: CoachGoals;
  rangeEnd: string;
  tagLabels?: Record<string, string>;
  maxNew?: number;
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

  for (const tpl of allCandidates) {
    const evalResult = evaluateHypothesisRule({
      rule: tpl.rule,
      dayMap,
      goals,
      rangeEnd,
      windowDays: 120,
    });

    if (isRuleEvaluationDegenerate(tpl.rule, evalResult)) continue;
    if (evalResult.verdict === 'refuted') continue;

    const delta = evalResult.cliffsDelta;
    const minGroup = Math.min(evalResult.nA, evalResult.nB);
    const matchesDir =
      delta !== null &&
      ((tpl.rule.outcome.expectedDirection === 'up' && delta > 0) ||
        (tpl.rule.outcome.expectedDirection === 'down' && delta < 0));
    const emergingSignal =
      minGroup >= 4 && delta !== null && Math.abs(delta) >= 0.22 && matchesDir;

    if (evalResult.verdict !== 'confirmed' && !emergingSignal) continue;

    const key = getRuleCanonicalKey(tpl.rule);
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
}): ScientificCycleSummary {
  const { sqlite, dayMap, goals, rangeEnd } = params;
  const ts = nowUnix();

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
      });
      promotedToPlaybook += 1;
    } else if (dbStatus === 'refuted') {
      refutedCount += 1;
    }
  }

  // Recalibrar reglas del Playbook (active, observing, drifted) con ventana 120d + drift 45d.
  // Nunca reactiva entradas 'archived' (decisión manual del usuario).
  const playbookRows = sqlite
    .prepare(
      `SELECT id, title, rule_json, stats_json, confidence, status, drift_note
       FROM coach_playbook
       WHERE status IN ('active', 'observing', 'drifted') AND rule_json IS NOT NULL`
    )
    .all() as Array<{
    id: number;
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
      rule: { ...rule, minSamplesPerGroup: 4 },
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

    if (recentEval.nA >= 4 && recentEval.nB >= 4 && recentEval.cliffsDelta !== null) {
      const expectedUp = rule.outcome.expectedDirection === 'up';
      const signedRecent = expectedUp ? recentEval.cliffsDelta : -recentEval.cliffsDelta;
      const baselineAbs = Math.max(
        Math.abs(histStats?.cliffsDelta ?? 0),
        Math.abs(fullEval.cliffsDelta ?? 0)
      );

      const inverted = signedRecent <= -0.2;
      const faded = Math.abs(recentEval.cliffsDelta) < 0.08 && baselineAbs >= 0.33;
      const attenuated =
        !inverted && !faded && signedRecent < 0.18 && fullEval.verdict !== 'confirmed';
      const strongRecent = signedRecent >= 0.25;
      const emergingRecent = signedRecent >= 0.18;

      if (entry.status === 'active') {
        if (inverted || faded) {
          nextStatus = 'drifted';
          driftedPlaybookCount += 1;
          driftNote = inverted
            ? `En los últimos 45 días el patrón se ha invertido (Cliff's d reciente ${recentEval.cliffsDelta}, n=${recentEval.nA}/${recentEval.nB}).`
            : `En los últimos 45 días el efecto se ha diluido respecto al histórico (Cliff's d reciente ${recentEval.cliffsDelta}).`;
        } else if (attenuated) {
          nextStatus = 'observing';
          observingPlaybookCount += 1;
          driftNote = `En observación: en los últimos 45 días el impacto se ha moderado (Cliff's d reciente ${recentEval.cliffsDelta}, n=${recentEval.nA}/${recentEval.nB}).`;
        } else {
          nextStatus = 'active';
          driftNote = null;
        }
      } else if (entry.status === 'observing') {
        if (strongRecent) {
          nextStatus = 'active';
          reactivatedPlaybookCount += 1;
          driftNote = null;
        } else if (inverted || faded || Math.abs(recentEval.cliffsDelta) < 0.08) {
          nextStatus = 'drifted';
          driftedPlaybookCount += 1;
          driftNote = inverted
            ? `En los últimos 45 días el patrón se ha invertido (Cliff's d reciente ${recentEval.cliffsDelta}, n=${recentEval.nA}/${recentEval.nB}).`
            : `En los últimos 45 días el efecto se ha diluido respecto al histórico (Cliff's d reciente ${recentEval.cliffsDelta}).`;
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
