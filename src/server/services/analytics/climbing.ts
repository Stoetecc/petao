import type { AppLocale } from '../../../shared/i18n.js';
import {
  NATURAL_CLIMB_LEVELS,
  climbingColorForScore,
  hardestClimbingColor,
} from '../../../shared/climbing.js';
import type {
  ClimbingInterferenceVerdict,
  CoachClimbingAttemptsDistributionDTO,
  CoachClimbingInterferenceDTO,
  CoachClimbingMonthPointDTO,
  CoachClimbingPeriodSummaryDTO,
  CoachClimbingPyramidLevelDTO,
  WorkoutActivityKind,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import { classifyWorkoutActivity } from '../fitness.js';
import {
  mean,
  median,
  round1,
  type ClimbingRouteLogRow,
  type ComputedWorkoutSummary,
  type WorkoutLogRow,
} from './health-features.js';
import { computeSetCapacityScore } from './health-features/workout-summary.js';
import { computeCliffsDelta } from './stats-rigor.js';

const MONTHLY_HISTORY_MONTHS = 12;
const INTERFERENCE_WINDOW_DAYS = 120;
const INTERFERENCE_MIN_N = 5;
const INTERFERENCE_MIN_CLIFFS_ABS = 0.28;
const INTERFERENCE_WINDOW_HOURS = 72;
const INTERFERENCE_SHORT_HOURS = 48;

function toEpochSec(ts: number): number {
  return ts > 1e11 ? ts / 1000 : ts;
}

function resolveKind(w: WorkoutLogRow): WorkoutActivityKind {
  if ((w.climbingRoutes?.length ?? 0) > 0) return 'indoor_climbing';
  return w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
}

function isClimbingWorkout(w: WorkoutLogRow): boolean {
  return resolveKind(w) === 'indoor_climbing';
}

function isStrengthWorkout(w: WorkoutLogRow): boolean {
  return resolveKind(w) === 'strength';
}

function isPullStrengthWorkout(w: WorkoutLogRow): boolean {
  if (resolveKind(w) !== 'strength') return false;
  return w.sets.some(
    (s) =>
      s.isCompleted &&
      s.setType !== 'warmup' &&
      (s.muscleGroup === 'back' || s.muscleGroup === 'biceps' || s.muscleGroup === 'forearms')
  );
}

function enumerateRecentMonths(rangeEnd: string, months: number): string[] {
  const [yStr, mStr] = rangeEnd.slice(0, 7).split('-');
  const endYear = Number(yStr);
  const endMonth = Number(mStr); // 1..12
  if (!Number.isFinite(endYear) || !Number.isFinite(endMonth) || months <= 0) return [];

  const totalMonthsEnd = endYear * 12 + (endMonth - 1);
  const out: string[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const idx = totalMonthsEnd - i;
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    out.push(`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`);
  }
  return out;
}

/** Construye la pirámide Natural Climb contando cada ruta una sola vez en su color más difícil. */
export function buildClimbingPyramid(
  routes: ReadonlyArray<ClimbingRouteLogRow>
): CoachClimbingPyramidLevelDTO[] {
  const buckets = new Map<
    string,
    { sends: number; flashSends: number; attemptedOnly: number }
  >();

  for (const r of routes) {
    const colorId = hardestClimbingColor(r.colors) ?? climbingColorForScore(r.gradeScore);
    if (!colorId) continue;
    const cur = buckets.get(colorId) ?? { sends: 0, flashSends: 0, attemptedOnly: 0 };
    if (r.isCompleted) {
      cur.sends += 1;
      if (r.attempts <= 1) {
        cur.flashSends += 1;
      }
    } else {
      cur.attemptedOnly += 1;
    }
    buckets.set(colorId, cur);
  }

  return [...NATURAL_CLIMB_LEVELS]
    .reverse()
    .map((lvl) => {
      const b = buckets.get(lvl.id);
      if (!b) return null;
      return {
        color: lvl.id,
        colorEs: lvl.colorEs,
        levelEs: lvl.levelEs,
        gradeRange: lvl.gradeRange,
        hex: lvl.hex,
        sends: b.sends,
        flashSends: b.flashSends,
        attemptedOnly: b.attemptedOnly,
      };
    })
    .filter((item): item is CoachClimbingPyramidLevelDTO => item !== null);
}

/** Distribución de rutas por intentos (Flash, 2-3, 4+ y proyectos sin encadenar). */
export function buildAttemptsDistribution(
  routes: ReadonlyArray<ClimbingRouteLogRow>
): CoachClimbingAttemptsDistributionDTO {
  let flash = 0;
  let twoToThree = 0;
  let fourPlus = 0;
  let projects = 0;

  for (const r of routes) {
    if (!r.isCompleted) {
      projects += 1;
    } else if (r.attempts <= 1) {
      flash += 1;
    } else if (r.attempts <= 3) {
      twoToThree += 1;
    } else {
      fourPlus += 1;
    }
  }

  return { flash, twoToThree, fourPlus, projects };
}

/** Evolución mensual (12 meses rodantes) combinando sesiones GH y detalle por rutas. */
export function buildClimbingMonthlyEvolution(params: {
  history: ReadonlyArray<WorkoutLogRow>;
  rangeEnd: string;
  months?: number;
}): CoachClimbingMonthPointDTO[] {
  const monthsCount = params.months ?? MONTHLY_HISTORY_MONTHS;
  const monthKeys = enumerateRecentMonths(params.rangeEnd, monthsCount);
  if (monthKeys.length === 0) return [];

  const firstMonthStart = `${monthKeys[0]!}-01`;
  const byMonth = new Map<string, WorkoutLogRow[]>();

  for (const w of params.history) {
    if (w.dateIso > params.rangeEnd || w.dateIso < firstMonthStart) continue;
    if (!isClimbingWorkout(w)) continue;
    const key = w.dateIso.slice(0, 7);
    const list = byMonth.get(key);
    if (list) list.push(w);
    else byMonth.set(key, [w]);
  }

  return monthKeys.map((monthIso) => {
    const items = byMonth.get(monthIso) ?? [];
    const sessions = items.length;
    const minutes = items.reduce((acc, w) => acc + Math.max(0, w.durationMinutes), 0);
    const allRoutes = items.flatMap((w) => w.climbingRoutes ?? []);
    const completedRoutes = allRoutes.filter((r) => r.isCompleted);
    const flashCount = completedRoutes.filter((r) => r.attempts <= 1).length;
    const flashRatePct =
      completedRoutes.length > 0 ? round1((flashCount / completedRoutes.length) * 100) : null;

    const sendScores = completedRoutes
      .map((r) => r.gradeScore)
      .filter((s) => Number.isFinite(s) && s > 0);
    const bestSendRoute =
      completedRoutes.length > 0
        ? completedRoutes.reduce((best, cur) => (cur.gradeScore >= best.gradeScore ? cur : best))
        : null;

    const dataLayer: CoachClimbingMonthPointDTO['dataLayer'] =
      allRoutes.length > 0 ? 'rutas' : sessions > 0 ? 'telemetria' : 'vacio';

    return {
      monthIso,
      dataLayer,
      sessions,
      minutes,
      routes: allRoutes.length,
      sends: completedRoutes.length,
      flashRatePct,
      maxSendScore: bestSendRoute ? round1(bestSendRoute.gradeScore) : null,
      maxSendLabel: bestSendRoute ? bestSendRoute.shortBadge : null,
      medianSendScore: sendScores.length > 0 ? round1(median(sendScores)!) : null,
    };
  });
}

interface PairedObservation {
  value: number;
  deltaHours: number | null;
  extraDurationMin?: number;
}

function findPriorExposureHours(
  target: WorkoutLogRow,
  priorCandidates: ReadonlyArray<WorkoutLogRow>
): number | null {
  const targetStart = toEpochSec(target.startedAt);
  let minHours: number | null = null;

  for (const a of priorCandidates) {
    if (a.id === target.id) continue;
    const aEnd = toEpochSec(a.startedAt) + Math.max(0, a.durationMinutes) * 60;
    const deltaHours = (targetStart - aEnd) / 3600;
    if (deltaHours > 0 && deltaHours <= INTERFERENCE_WINDOW_HOURS) {
      if (minHours === null || deltaHours < minHours) {
        minHours = deltaHours;
      }
    }
  }

  return minHours;
}

function buildInterferenceEntry(params: {
  id: string;
  title: string;
  layer: 'detallada' | 'proxy';
  direction: 'climb_to_strength' | 'strength_to_climb';
  metricLabel: string;
  unit: string;
  higherIsBetter: boolean | null;
  withLabel: string;
  withoutLabel: string;
  observations: ReadonlyArray<PairedObservation>;
  neutralBand: number;
  insufficientSubjectWith: string;
  insufficientSubjectWithout: string;
  buildInterpretation: (stats: {
    verdict: ClimbingInterferenceVerdict;
    withMean: number;
    withoutMean: number;
    withN: number;
    withoutN: number;
    delta: number;
    within48hMean: number | null;
    within48hN: number;
    from48to72hMean: number | null;
    from48to72hN: number;
    withExtraDurMean: number | null;
    withoutExtraDurMean: number | null;
  }) => string;
  locale?: AppLocale;
}): CoachClimbingInterferenceDTO {
  const en = params.locale === 'en';
  const withObs = params.observations.filter((o) => o.deltaHours !== null);
  const withoutObs = params.observations.filter((o) => o.deltaHours === null);
  const obs48 = withObs.filter((o) => o.deltaHours! <= INTERFERENCE_SHORT_HOURS);
  const obs48to72 = withObs.filter((o) => o.deltaHours! > INTERFERENCE_SHORT_HOURS);

  const withValues = withObs.map((o) => o.value);
  const withoutValues = withoutObs.map((o) => o.value);
  const withMedRaw = median(withValues);
  const withoutMedRaw = median(withoutValues);
  const within48hMedRaw = median(obs48.map((o) => o.value));
  const from48to72hMedRaw = median(obs48to72.map((o) => o.value));

  const withMean = withMedRaw !== null ? round1(withMedRaw) : null;
  const withoutMean = withoutMedRaw !== null ? round1(withoutMedRaw) : null;
  const within48hMean = within48hMedRaw !== null ? round1(within48hMedRaw) : null;
  const from48to72hMean = from48to72hMedRaw !== null ? round1(from48to72hMedRaw) : null;

  const minN = INTERFERENCE_MIN_N;
  const withN = withObs.length;
  const withoutN = withoutObs.length;

  if (withN < minN || withoutN < minN || withMean === null || withoutMean === null) {
    const missWith = Math.max(0, minN - withN);
    const missWithout = Math.max(0, minN - withoutN);
    const parts: string[] = [];
    if (missWith > 0) {
      parts.push(`${missWith} ${params.insufficientSubjectWith}`);
    }
    if (missWithout > 0) {
      parts.push(`${missWithout} ${params.insufficientSubjectWithout}`);
    }
    const interpretation = en
      ? `Insufficient data (${withN} with vs. ${withoutN} without, min. ${minN}+${minN}). Need ${parts.join(' and ')}.`
      : `Datos insuficientes (${withN} con vs. ${withoutN} sin, mín. ${minN}+${minN}). Faltan ${parts.join(' y ')}.`;

    return {
      id: params.id,
      title: params.title,
      layer: params.layer,
      direction: params.direction,
      metricLabel: params.metricLabel,
      unit: params.unit,
      higherIsBetter: params.higherIsBetter,
      withLabel: params.withLabel,
      withoutLabel: params.withoutLabel,
      withMean,
      withN,
      withoutMean,
      withoutN,
      within48hMean,
      within48hN: obs48.length,
      from48to72hMean,
      from48to72hN: obs48to72.length,
      delta: null,
      minN,
      verdict: 'insuficiente',
      interpretation,
    };
  }

  const delta = round1(withMean - withoutMean);
  const cliffs = computeCliffsDelta(withValues, withoutValues);
  let verdict: ClimbingInterferenceVerdict;

  if (params.layer === 'proxy' || params.higherIsBetter === null) {
    verdict = 'descriptivo';
  } else if (
    Math.abs(delta) <= params.neutralBand ||
    cliffs === null ||
    Math.abs(cliffs) < INTERFERENCE_MIN_CLIFFS_ABS
  ) {
    verdict = 'neutro';
  } else if (params.higherIsBetter) {
    verdict = delta < 0 && cliffs < 0 ? 'interferencia' : delta > 0 && cliffs > 0 ? 'sinergia' : 'neutro';
  } else {
    verdict = delta > 0 && cliffs > 0 ? 'interferencia' : delta < 0 && cliffs < 0 ? 'sinergia' : 'neutro';
  }

  const withExtraDur = withObs
    .map((o) => o.extraDurationMin)
    .filter((d): d is number => d != null && Number.isFinite(d) && d > 0);
  const withoutExtraDur = withoutObs
    .map((o) => o.extraDurationMin)
    .filter((d): d is number => d != null && Number.isFinite(d) && d > 0);
  const withExtraDurMean = withExtraDur.length > 0 ? Math.round(mean(withExtraDur)!) : null;
  const withoutExtraDurMean =
    withoutExtraDur.length > 0 ? Math.round(mean(withoutExtraDur)!) : null;

  return {
    id: params.id,
    title: params.title,
    layer: params.layer,
    direction: params.direction,
    metricLabel: params.metricLabel,
    unit: params.unit,
    higherIsBetter: params.higherIsBetter,
    withLabel: params.withLabel,
    withoutLabel: params.withoutLabel,
    withMean,
    withN,
    withoutMean,
    withoutN,
    within48hMean,
    within48hN: obs48.length,
    from48to72hMean,
    from48to72hN: obs48to72.length,
    delta,
    minN,
    verdict,
    interpretation: params.buildInterpretation({
      verdict,
      withMean,
      withoutMean,
      withN,
      withoutN,
      delta,
      within48hMean,
      within48hN: obs48.length,
      from48to72hMean,
      from48to72hN: obs48to72.length,
      withExtraDurMean,
      withoutExtraDurMean,
    }),
  };
}

/**
 * Análisis bidireccional (48–72 h) de interferencia y sinergia entre escalada indoor y fuerza.
 * Separa métricas detalladas (manuales) de proxies descriptivos (Google Health).
 */
export function computeClimbingStrengthInterference(params: {
  workouts: ReadonlyArray<WorkoutLogRow>;
  rangeEnd: string;
  windowDays?: number;
  locale?: AppLocale;
}): CoachClimbingInterferenceDTO[] {
  const locale: AppLocale = params.locale ?? 'es';
  const en = locale === 'en';
  const windowDays = params.windowDays ?? INTERFERENCE_WINDOW_DAYS;
  const startIso = shiftDateIso(params.rangeEnd, -(windowDays - 1));

  const windowWorkouts = params.workouts
    .filter((w) => w.dateIso >= startIso && w.dateIso <= params.rangeEnd)
    .sort((a, b) => toEpochSec(a.startedAt) - toEpochSec(b.startedAt) || a.id - b.id);

  const climbingWorkouts = windowWorkouts.filter(isClimbingWorkout);
  const strengthWorkouts = windowWorkouts.filter(isStrengthWorkout);
  const pullStrengthWorkouts = windowWorkouts.filter(isPullStrengthWorkout);

  // 1. Detallada: Escalada -> capacidad relativa de tirón (back/biceps/forearms: weight, bodyweight y assisted)
  const pullExMedians = new Map<number, number>();
  const pullExSamples = new Map<number, number[]>();
  const sessionPullExBest = new Map<number, Map<number, number>>();

  for (const w of pullStrengthWorkouts) {
    const exBest = new Map<number, number>();
    for (const s of w.sets) {
      if (
        !s.isCompleted ||
        s.setType === 'warmup' ||
        (s.loadMode !== 'weight' && s.loadMode !== 'bodyweight' && s.loadMode !== 'assisted') ||
        (s.muscleGroup !== 'back' && s.muscleGroup !== 'biceps' && s.muscleGroup !== 'forearms')
      ) {
        continue;
      }
      const cap = computeSetCapacityScore({
        loadMode: s.loadMode,
        weightKg: s.weightKg,
        reps: s.reps,
        rir: s.rir,
        setType: s.setType,
      });
      if (cap <= 0) continue;
      const cur = exBest.get(s.exerciseId) ?? 0;
      if (cap > cur) exBest.set(s.exerciseId, cap);
    }
    if (exBest.size > 0) {
      sessionPullExBest.set(w.id, exBest);
      for (const [exId, best] of exBest.entries()) {
        const list = pullExSamples.get(exId) ?? [];
        list.push(best);
        pullExSamples.set(exId, list);
      }
    }
  }

  for (const [exId, vals] of pullExSamples.entries()) {
    const med = median(vals);
    if (med !== null && med > 0) pullExMedians.set(exId, med);
  }

  const climbToPullObs: PairedObservation[] = [];
  for (const w of pullStrengthWorkouts) {
    const exBest = sessionPullExBest.get(w.id);
    if (!exBest) continue;
    const relDeltas: number[] = [];
    for (const [exId, best] of exBest.entries()) {
      const med = pullExMedians.get(exId);
      if (!med || med <= 0) continue;
      relDeltas.push(((best - med) / med) * 100);
    }
    if (relDeltas.length === 0) continue;
    const sessionDelta = mean(relDeltas)!;
    climbToPullObs.push({
      value: sessionDelta,
      deltaHours: findPriorExposureHours(w, climbingWorkouts),
    });
  }

  // 2. Detallada: Tirón -> Grado máx. encadenado en escalada (vs mediana personal)
  const climbWithSends = climbingWorkouts
    .map((w) => {
      const sends = (w.climbingRoutes ?? []).filter((r) => r.isCompleted && r.gradeScore > 0);
      if (sends.length === 0) return null;
      const maxScore = Math.max(...sends.map((r) => r.gradeScore));
      return { workout: w, maxScore };
    })
    .filter((item): item is { workout: WorkoutLogRow; maxScore: number } => item !== null);

  const climbMaxMedian = median(climbWithSends.map((c) => c.maxScore));
  const pullToClimbGradeObs: PairedObservation[] =
    climbMaxMedian !== null
      ? climbWithSends.map((c) => ({
          value: c.maxScore - climbMaxMedian,
          deltaHours: findPriorExposureHours(c.workout, pullStrengthWorkouts),
        }))
      : [];

  // 3. Detallada: Tirón -> % de encadenes en escalada
  const pullToClimbSendRateObs: PairedObservation[] = [];
  for (const w of climbingWorkouts) {
    const routes = w.climbingRoutes ?? [];
    if (routes.length === 0) continue;
    const sends = routes.filter((r) => r.isCompleted).length;
    pullToClimbSendRateObs.push({
      value: (sends / routes.length) * 100,
      deltaHours: findPriorExposureHours(w, pullStrengthWorkouts),
    });
  }

  // 4. Proxy: Fuerza (cualquiera, incl. GH) -> Escalada (FC media)
  const strengthToClimbProxyObs: PairedObservation[] = [];
  for (const w of climbingWorkouts) {
    if (w.avgHrBpm == null || w.avgHrBpm <= 0) continue;
    strengthToClimbProxyObs.push({
      value: w.avgHrBpm,
      deltaHours: findPriorExposureHours(w, strengthWorkouts),
      extraDurationMin: w.durationMinutes,
    });
  }

  // 5. Proxy: Escalada -> Fuerza (cualquiera, incl. GH) (FC media)
  const climbToStrengthProxyObs: PairedObservation[] = [];
  for (const w of strengthWorkouts) {
    if (w.avgHrBpm == null || w.avgHrBpm <= 0) continue;
    climbToStrengthProxyObs.push({
      value: w.avgHrBpm,
      deltaHours: findPriorExposureHours(w, climbingWorkouts),
      extraDurationMin: w.durationMinutes,
    });
  }

  return [
    buildInterferenceEntry({
      id: 'climb_to_pull_e1rm',
      title: en ? 'Climbing → Pulling performance (e1RM)' : 'Escalada → Rendimiento en tirón (e1RM)',
      layer: 'detallada',
      direction: 'climb_to_strength',
      metricLabel: en ? 'Relative pulling e1RM' : 'e1RM relativo tirón',
      unit: '%',
      higherIsBetter: true,
      withLabel: en ? 'Climbing ≤72 h prior' : 'Escalada ≤72 h antes',
      withoutLabel: en ? 'No prior climbing' : 'Sin escalada previa',
      observations: climbToPullObs,
      neutralBand: 3,
      locale,
      insufficientSubjectWith: en ? 'pull sessions after climbing (≤72 h)' : 'sesiones de tirón tras escalar (≤72 h)',
      insufficientSubjectWithout: en ? 'rested pull sessions' : 'sesiones de tirón descansadas',
      buildInterpretation: ({ verdict, withMean, withoutMean, delta }) => {
        const sign = delta > 0 ? `+${delta}` : `${delta}`;
        if (verdict === 'interferencia') {
          return en
            ? `Climbing in the prior 72 h lowers pulling e1RM (${withMean}% vs ${withoutMean}%, Δ ${sign}%).`
            : `Escalar en las 72 h previas reduce el e1RM de tirón (${withMean}% vs ${withoutMean}%, Δ ${sign}%).`;
        }
        if (verdict === 'sinergia') {
          return en
            ? `Pull sessions after climbing outperform your baseline (${withMean}% vs ${withoutMean}%, Δ ${sign}%).`
            : `Las sesiones de tirón tras escalar rinden por encima de tu base (${withMean}% vs ${withoutMean}%, Δ ${sign}%).`;
        }
        return en
          ? `No clear impact on pulling strength after climbing (${withMean}% vs ${withoutMean}%, Δ ${sign}%).`
          : `Sin impacto claro en fuerza de tirón tras escalar (${withMean}% vs ${withoutMean}%, Δ ${sign}%).`;
      },
    }),
    buildInterferenceEntry({
      id: 'pull_to_climb_max_grade',
      title: en ? 'Prior pulling → Max climbing grade' : 'Tirón previo → Grado máx. en escalada',
      layer: 'detallada',
      direction: 'strength_to_climb',
      metricLabel: en ? 'Max grade vs median' : 'Grado máx. vs mediana',
      unit: 'pts',
      higherIsBetter: true,
      withLabel: en ? 'Pulling ≤72 h prior' : 'Tirón ≤72 h antes',
      withoutLabel: en ? 'No prior pulling' : 'Sin tirón previo',
      observations: pullToClimbGradeObs,
      neutralBand: 3,
      locale,
      insufficientSubjectWith: en ? 'climbing sessions after pulling (≤72 h)' : 'sesiones de escalada tras tirón (≤72 h)',
      insufficientSubjectWithout: en ? 'climbing sessions without prior pulling' : 'sesiones de escalada sin tirón previo',
      buildInterpretation: ({ verdict, withMean, withoutMean, delta }) => {
        const sign = delta > 0 ? `+${delta}` : `${delta}`;
        if (verdict === 'interferencia') {
          return en
            ? `Pulling in the prior 72 h lowers your max climbing grade (${withMean} vs ${withoutMean} pts, Δ ${sign} pts).`
            : `El tirón en las 72 h previas baja el techo de grado en escalada (${withMean} vs ${withoutMean} pts, Δ ${sign} pts).`;
        }
        if (verdict === 'sinergia') {
          return en
            ? `Climbing after pulling is linked to a higher max grade (${withMean} vs ${withoutMean} pts, Δ ${sign} pts).`
            : `Escalar tras sesión de tirón se asocia a mejor grado máximo (${withMean} vs ${withoutMean} pts, Δ ${sign} pts).`;
        }
        return en
          ? `Prior pulling does not alter your max sent grade (${withMean} vs ${withoutMean} pts, Δ ${sign} pts).`
          : `El tirón previo no altera el grado máximo encadenado (${withMean} vs ${withoutMean} pts, Δ ${sign} pts).`;
      },
    }),
    buildInterferenceEntry({
      id: 'pull_to_climb_send_rate',
      title: en ? 'Prior pulling → Send rate' : 'Tirón previo → Tasa de encadene',
      layer: 'detallada',
      direction: 'strength_to_climb',
      metricLabel: en ? 'Send rate' : 'Tasa de encadene',
      unit: '%',
      higherIsBetter: true,
      withLabel: en ? 'Pulling ≤72 h prior' : 'Tirón ≤72 h antes',
      withoutLabel: en ? 'No prior pulling' : 'Sin tirón previo',
      observations: pullToClimbSendRateObs,
      neutralBand: 10,
      locale,
      insufficientSubjectWith: en ? 'climbing sessions with routes after pulling' : 'sesiones de escalada con rutas tras tirón',
      insufficientSubjectWithout: en ? 'climbing sessions with routes without prior pulling' : 'sesiones de escalada con rutas sin tirón previo',
      buildInterpretation: ({ verdict, withMean, withoutMean, delta }) => {
        const sign = delta > 0 ? `+${delta}` : `${delta}`;
        if (verdict === 'interferencia') {
          return en
            ? `Lower send rate after pulling in the prior 72 h (${withMean}% vs ${withoutMean}%, Δ ${sign} pp).`
            : `Menor tasa de encadene tras tirón en las 72 h previas (${withMean}% vs ${withoutMean}%, Δ ${sign} pp).`;
        }
        if (verdict === 'sinergia') {
          return en
            ? `Higher send rate after recent pulling (${withMean}% vs ${withoutMean}%, Δ ${sign} pp).`
            : `Mayor tasa de encadene tras tirón reciente (${withMean}% vs ${withoutMean}%, Δ ${sign} pp).`;
        }
        return en
          ? `Stable send rate with or without prior pulling (${withMean}% vs ${withoutMean}%, Δ ${sign} pp).`
          : `Tasa de encadene estable con o sin tirón previo (${withMean}% vs ${withoutMean}%, Δ ${sign} pp).`;
      },
    }),
    buildInterferenceEntry({
      id: 'strength_to_climb_proxy',
      title: en ? 'Prior strength → Climbing (HR/duration proxy)' : 'Fuerza previa → Escalada (proxy FC/duración)',
      layer: 'proxy',
      direction: 'strength_to_climb',
      metricLabel: en ? 'Avg climbing HR' : 'FC media en escalada',
      unit: en ? 'bpm' : 'ppm',
      higherIsBetter: null,
      withLabel: en ? 'Strength ≤72 h prior' : 'Fuerza ≤72 h antes',
      withoutLabel: en ? 'No prior strength' : 'Sin fuerza previa',
      observations: strengthToClimbProxyObs,
      neutralBand: 0,
      locale,
      insufficientSubjectWith: en ? 'climbs with HR after strength (≤72 h)' : 'escaladas con FC tras fuerza (≤72 h)',
      insufficientSubjectWithout: en ? 'climbs with HR without prior strength' : 'escaladas con FC sin fuerza previa',
      buildInterpretation: ({
        withMean,
        withoutMean,
        delta,
        withExtraDurMean,
        withoutExtraDurMean,
      }) => {
        const sign = delta > 0 ? `+${delta}` : `${delta}`;
        const durPart =
          withExtraDurMean !== null && withoutExtraDurMean !== null
            ? en
              ? ` · avg duration ${withExtraDurMean} vs ${withoutExtraDurMean} min`
              : ` · duración media ${withExtraDurMean} vs ${withoutExtraDurMean} min`
            : '';
        return en
          ? `Avg climbing HR of ${withMean} bpm after strength (≤72 h) vs ${withoutMean} bpm without prior strength (${sign} bpm${durPart}).`
          : `FC media en escalada de ${withMean} ppm tras fuerza (≤72 h) frente a ${withoutMean} ppm sin fuerza previa (${sign} ppm${durPart}).`;
      },
    }),
    buildInterferenceEntry({
      id: 'climb_to_strength_proxy',
      title: en ? 'Prior climbing → Strength (HR/duration proxy)' : 'Escalada previa → Fuerza (proxy FC/duración)',
      layer: 'proxy',
      direction: 'climb_to_strength',
      metricLabel: en ? 'Avg strength HR' : 'FC media en fuerza',
      unit: en ? 'bpm' : 'ppm',
      higherIsBetter: null,
      withLabel: en ? 'Climbing ≤72 h prior' : 'Escalada ≤72 h antes',
      withoutLabel: en ? 'No prior climbing' : 'Sin escalada previa',
      observations: climbToStrengthProxyObs,
      neutralBand: 0,
      locale,
      insufficientSubjectWith: en ? 'strength sessions with HR after climbing (≤72 h)' : 'sesiones de fuerza con FC tras escalar (≤72 h)',
      insufficientSubjectWithout: en ? 'strength sessions with HR without prior climbing' : 'sesiones de fuerza con FC sin escalada previa',
      buildInterpretation: ({
        withMean,
        withoutMean,
        delta,
        withExtraDurMean,
        withoutExtraDurMean,
      }) => {
        const sign = delta > 0 ? `+${delta}` : `${delta}`;
        const durPart =
          withExtraDurMean !== null && withoutExtraDurMean !== null
            ? en
              ? ` · avg duration ${withExtraDurMean} vs ${withoutExtraDurMean} min`
              : ` · duración media ${withExtraDurMean} vs ${withoutExtraDurMean} min`
            : '';
        return en
          ? `Avg strength HR of ${withMean} bpm after climbing (≤72 h) vs ${withoutMean} bpm without prior climbing (${sign} bpm${durPart}).`
          : `FC media en fuerza de ${withMean} ppm tras escalar (≤72 h) frente a ${withoutMean} ppm sin escalada previa (${sign} ppm${durPart}).`;
      },
    }),
  ];
}

/** Construye el resumen de escalada para el periodo + pirámide, intentos, evolución 12m y cruce 120d. */
export function buildClimbingPeriodSummary(params: {
  periodClimbing: ComputedWorkoutSummary[];
  prevClimbing: ComputedWorkoutSummary[];
  history: ReadonlyArray<WorkoutLogRow>;
  workouts: ReadonlyArray<WorkoutLogRow>;
  rangeEnd: string;
  locale?: AppLocale;
}): CoachClimbingPeriodSummaryDTO | null {
  const { periodClimbing, prevClimbing, history, workouts, rangeEnd } = params;
  const locale: AppLocale = params.locale ?? 'es';

  const hasAnyClimbing =
    periodClimbing.length > 0 ||
    history.some((w) => w.dateIso <= rangeEnd && isClimbingWorkout(w)) ||
    workouts.some((w) => w.dateIso <= rangeEnd && isClimbingWorkout(w));

  if (!hasAnyClimbing) return null;

  const allRoutes = periodClimbing.flatMap((w) => w.raw.climbingRoutes ?? []);
  const completedRoutes = allRoutes.filter((r) => r.isCompleted);
  const flashCount = completedRoutes.filter((r) => r.attempts <= 1).length;
  const flashRatePct =
    completedRoutes.length > 0 ? round1((flashCount / completedRoutes.length) * 100) : null;
  const sendRatePct =
    allRoutes.length > 0 ? round1((completedRoutes.length / allRoutes.length) * 100) : null;
  const avgAttemptsPerSend =
    completedRoutes.length > 0
      ? round1(completedRoutes.reduce((acc, r) => acc + r.attempts, 0) / completedRoutes.length)
      : null;

  const bestPool = completedRoutes.length > 0 ? completedRoutes : allRoutes;
  const bestRoute =
    bestPool.length > 0
      ? bestPool.reduce((best, cur) => (cur.gradeScore >= best.gradeScore ? cur : best))
      : null;

  const prevRoutes = prevClimbing.flatMap((w) => w.raw.climbingRoutes ?? []);
  const prevCompleted = prevRoutes.filter((r) => r.isCompleted);
  const prevFlashCount = prevCompleted.filter((r) => r.attempts <= 1).length;
  const prevFlashRatePct =
    prevCompleted.length > 0 ? round1((prevFlashCount / prevCompleted.length) * 100) : null;

  const prevPool = prevCompleted.length > 0 ? prevCompleted : prevRoutes;
  const prevBestRoute =
    prevPool.length > 0
      ? prevPool.reduce((best, cur) => (cur.gradeScore >= best.gradeScore ? cur : best))
      : null;

  const byColor = NATURAL_CLIMB_LEVELS.map((lvl) => {
    const matching = allRoutes.filter((r) => r.colors.includes(lvl.id));
    return {
      color: lvl.id,
      colorEs: lvl.colorEs,
      levelEs: lvl.levelEs,
      gradeRange: lvl.gradeRange,
      hex: lvl.hex,
      totalRoutes: matching.length,
      completedRoutes: matching.filter((r) => r.isCompleted).length,
    };
  }).filter((c) => c.totalRoutes > 0);

  const pyramid = buildClimbingPyramid(allRoutes);
  const attempts = buildAttemptsDistribution(allRoutes);
  const monthly = buildClimbingMonthlyEvolution({
    history,
    rangeEnd,
    months: MONTHLY_HISTORY_MONTHS,
  });
  const interference = computeClimbingStrengthInterference({
    workouts,
    rangeEnd,
    windowDays: INTERFERENCE_WINDOW_DAYS,
    locale,
  });

  return {
    sessionsCount: periodClimbing.length,
    totalMinutes: periodClimbing.reduce((acc, w) => acc + w.raw.durationMinutes, 0),
    totalRoutes: allRoutes.length,
    completedRoutes: completedRoutes.length,
    totalAttempts: allRoutes.reduce((acc, r) => acc + r.attempts, 0),
    flashCount,
    flashRatePct,
    prevFlashRatePct,
    sendRatePct,
    avgAttemptsPerSend,
    bestGradeLabel: bestRoute ? bestRoute.shortBadge : null,
    prevBestGradeLabel: prevBestRoute ? prevBestRoute.shortBadge : null,
    prCount: completedRoutes.filter((r) => r.isPr).length,
    byColor,
    pyramid,
    attempts,
    monthly,
    interference,
    windows: {
      monthlyMonths: MONTHLY_HISTORY_MONTHS,
      interferenceDays: INTERFERENCE_WINDOW_DAYS,
    },
  };
}
