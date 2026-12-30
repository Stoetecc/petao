import type {
  CoachHypothesisEvalDTO,
  CoachHypothesisRuleDTO,
  CoachPlaybookEntryDTO,
  CoachRuleMetric,
  CoachRulePredicateDTO,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import type { DayFeatureVector } from '../../analytics/correlations.js';
import { mean, median, round1, round2, type CoachGoals } from '../../analytics/health-features.js';
import { mannWhitneyUNeffTest } from '../../analytics/stats-rigor.js';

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
      return (day as { trainingAcwr?: number | null }).trainingAcwr ?? day.acwr;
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

export function evaluateHypothesisRuleWithStats(params: {
  rule: CoachHypothesisRuleDTO;
  dayMap: Map<string, DayFeatureVector>;
  goals: CoachGoals;
  rangeEnd: string;
  windowDays?: number;
}): { evalResult: CoachHypothesisEvalDTO; pValue: number | null } {
  const windowDays = params.windowDays ?? 120;
  const startIso = shiftDateIso(params.rangeEnd, -(windowDays - 1));
  const days = [...params.dayMap.values()]
    .filter((d) => d.dateIso >= startIso && d.dateIso <= params.rangeEnd)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  const neededMetrics: CoachRuleMetric[] = [params.rule.condition.metric];
  if (params.rule.filter) neededMetrics.push(params.rule.filter.metric);

  // Walk-forward temporal unificado con embargo/purging en la frontera splitIso (70/30)
  // para evitar fuga de distribución en las medianas y solapamiento de lagDays/conditionWindowDays.
  const embargoDays =
    Math.max(0, params.rule.outcome.lagDays) + ((params.rule.conditionWindowDays ?? 1) - 1);
  const splitIdx =
    days.length >= 2 ? Math.max(1, Math.min(days.length - 1, Math.floor(days.length * 0.7))) : days.length;
  const splitIso =
    days.length > 0 ? days[Math.min(splitIdx, days.length - 1)]!.dateIso : params.rangeEnd;
  const purgedCutoffIso = embargoDays > 0 ? shiftDateIso(splitIso, -embargoDays) : splitIso;
  const trainDaysStrict = days.filter((d) => d.dateIso < purgedCutoffIso);
  const trainDays =
    trainDaysStrict.length >= 5 ? trainDaysStrict : days.filter((d) => d.dateIso < splitIso);
  const medians = computeMedianMap(trainDays.length > 0 ? trainDays : days, neededMetrics);

  const orderedOutcomeSeries = days
    .map((d) => extractRuleMetricValue(d, params.rule.outcome.metric))
    .filter((v): v is number => v !== null && Number.isFinite(v));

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

  const mw = nA >= 3 && nB >= 3 ? mannWhitneyUNeffTest(valsA, valsB, orderedOutcomeSeries) : null;
  const minSamples = params.rule.minSamplesPerGroup ?? 6;
  if (nA < minSamples || nB < minSamples) {
    return {
      evalResult: {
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
      },
      pValue: mw?.pValue ?? null,
    };
  }

  const cliffsDelta = computeCliffsDelta(valsA, valsB);
  const effectSizeLabel = classifyEffectSize(cliffsDelta);

  // Validación walk-forward temporal estricta alineada al mismo splitIso con embargo/purging
  const aTrain = samplesA
    .filter(
      (s) =>
        s.dateIso < splitIso &&
        (embargoDays === 0 || shiftDateIso(s.dateIso, embargoDays) < splitIso)
    )
    .map((s) => s.value);
  const bTrain = samplesB
    .filter(
      (s) =>
        s.dateIso < splitIso &&
        (embargoDays === 0 || shiftDateIso(s.dateIso, embargoDays) < splitIso)
    )
    .map((s) => s.value);
  const aTest = samplesA.filter((s) => s.dateIso >= splitIso).map((s) => s.value);
  const bTest = samplesB.filter((s) => s.dateIso >= splitIso).map((s) => s.value);

  let temporalConsistency: number | null = null;
  let oosConfirmed = false;
  if (aTrain.length >= 5 && bTrain.length >= 5 && aTest.length >= 5 && bTest.length >= 5) {
    const dTrain = median(aTrain)! - median(bTrain)!;
    const dTest = median(aTest)! - median(bTest)!;
    const expectedSign = params.rule.outcome.expectedDirection === 'up' ? 1 : -1;
    const sTrain = Math.abs(dTrain) < 1e-6 ? 0 : Math.sign(dTrain);
    const sTest = Math.abs(dTest) < 1e-6 ? 0 : Math.sign(dTest);
    const cliffsTest = computeCliffsDelta(aTest, bTest);
    const oosMinEffectOk =
      cliffsTest !== null &&
      (expectedSign > 0 ? cliffsTest >= 0.2 : cliffsTest <= -0.2);
    const mwSignificant = mw !== null && mw.pValue <= 0.05;
    if (sTrain === expectedSign && sTest === expectedSign && oosMinEffectOk && mwSignificant) {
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
    const matchesExpected = expectedUp ? cliffsDelta >= 0.33 : cliffsDelta <= -0.33;
    const stronglyOpposite = expectedUp ? cliffsDelta <= -0.25 : cliffsDelta >= 0.25;
    if (matchesExpected && oosConfirmed && mw !== null && mw.pValue <= 0.05) {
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
    evalResult: {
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
    },
    pValue: mw?.pValue ?? null,
  };
}

export function evaluateHypothesisRule(params: {
  rule: CoachHypothesisRuleDTO;
  dayMap: Map<string, DayFeatureVector>;
  goals: CoachGoals;
  rangeEnd: string;
  windowDays?: number;
}): CoachHypothesisEvalDTO {
  return evaluateHypothesisRuleWithStats(params).evalResult;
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
    if (!rule) {
      const domain = entry.domain.trim().toLowerCase();
      if ((domain === 'escalada' || domain === 'climbing') && sessionKind !== 'indoor_climbing') {
        return false;
      }
      if (
        domain === 'cardio' ||
        domain === 'rutas' ||
        domain === 'sueno' ||
        domain === 'sleep_autonomic'
      ) {
        const text = `${entry.title} ${entry.summary}`.toLowerCase();
        if (!/entrenamiento|fuerza|escalada|rir|series/i.test(text)) {
          return false;
        }
      }
      return true;
    }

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

  const sorted = applicable.sort((a, b) => {
    const aHasRule = a.rule ? 1 : 0;
    const bHasRule = b.rule ? 1 : 0;
    if (aHasRule !== bHasRule) return bHasRule - aHasRule;
    const aAbs = Math.abs(a.recentEval?.cliffsDelta ?? a.stats?.cliffsDelta ?? 0);
    const bAbs = Math.abs(b.recentEval?.cliffsDelta ?? b.stats?.cliffsDelta ?? 0);
    return bAbs - aAbs;
  });

  const hasQuantitative = sorted.some((e) => Boolean(e.rule));
  if (!hasQuantitative) return sorted.slice(0, limit);

  let manualCount = 0;
  const capped: CoachPlaybookEntryDTO[] = [];
  for (const entry of sorted) {
    if (!entry.rule) {
      if (manualCount >= 1) continue;
      manualCount += 1;
    }
    capped.push(entry);
    if (capped.length >= limit) break;
  }
  return capped;
}
