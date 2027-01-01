import {
  BEDTIME_SENSITIVE_TAG_SLUGS,
  DEFAULT_TAG_BY_SLUG,
} from '../../../../shared/checkins.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import type {
  CoachConditionedComparisonDTO,
  DailyMusicFeatures,
} from '../../../../shared/types.js';
import type { DailyCheckinRow } from '../../checkins.js';
import { benjaminiHochberg, mannWhitneyUNeffTest } from '../stats-rigor.js';
import { shiftDateIso } from '../../../utils/time.js';
import {
  computeCircularMeanMinutes,
  mean,
  median,
  round1,
  round2,
  type CoachGoals,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../health-features.js';
import { localizeConditionedComparisonDto } from '../correlations-i18n.js';
import { buildDayFeatureMap, type DayFeatureVector } from './day-features.js';

function buildComparison(params: {
  id: string;
  preset: CoachConditionedComparisonDTO['preset'];
  title: string;
  conditionALabel: string;
  conditionBLabel: string;
  metricLabel: string;
  unit: string;
  valsA: number[];
  valsB: number[];
  outcomeSeries?: number[];
  roundFn?: (n: number) => number;
  highlightThresholdAbs?: number;
  highlightThresholdPct?: number;
  interpretFn: (meanA: number, meanB: number, delta: number, deltaPct: number | null) => string;
}): CoachConditionedComparisonDTO | null {
  const { valsA, valsB } = params;
  if (valsA.length < 5 || valsB.length < 5 || valsA.length + valsB.length < 14) {
    return null;
  }
  const roundFn = params.roundFn ?? round1;
  const meanA = roundFn(mean(valsA)!);
  const meanB = roundFn(mean(valsB)!);
  const delta = roundFn(meanA - meanB);
  const deltaPct = Math.abs(meanB) > 1e-6 ? round1(((meanA - meanB) / Math.abs(meanB)) * 100) : null;

  const absHit =
    params.highlightThresholdAbs != null && Math.abs(delta) >= params.highlightThresholdAbs;
  const pctHit =
    params.highlightThresholdPct != null &&
    deltaPct != null &&
    Math.abs(deltaPct) >= params.highlightThresholdPct;

  const mw = mannWhitneyUNeffTest(valsA, valsB, params.outcomeSeries);
  const pValue = mw?.pValue ?? null;
  const sigPass = pValue !== null && pValue <= 0.1;

  return {
    id: params.id,
    preset: params.preset,
    title: params.title,
    conditionALabel: params.conditionALabel,
    conditionBLabel: params.conditionBLabel,
    nA: valsA.length,
    nB: valsB.length,
    metricLabel: params.metricLabel,
    unit: params.unit,
    meanA,
    meanB,
    delta,
    deltaPct,
    highlight: Boolean((absHit || pctHit) && sigPass),
    pValue,
    interpretation: params.interpretFn(meanA, meanB, delta, deltaPct),
  };
}

export function computeConditionedComparisons(params: {
  dailyLogs: HealthDailyRow[];
  workouts: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  musicByDate?: Map<string, DailyMusicFeatures>;
  tagLabels?: Record<string, string>;
  goals: CoachGoals;
  rangeEnd: string;
  windowDays?: number;
  timeZone?: string;
  precomputedDayMap?: Map<string, DayFeatureVector>;
  locale?: AppLocale;
}): CoachConditionedComparisonDTO[] {
  const locale: AppLocale = params.locale ?? 'es';
  const windowDays = params.windowDays ?? 90;
  const startIso = shiftDateIso(params.rangeEnd, -(windowDays - 1));
  const byDate =
    params.precomputedDayMap ??
    buildDayFeatureMap({
      dailyLogs: params.dailyLogs,
      workouts: params.workouts,
      dailyCheckins: params.dailyCheckins,
      musicByDate: params.musicByDate,
      startIso,
      endIso: params.rangeEnd,
      timeZone: params.timeZone,
      sleepGoalMinutes: params.goals.sleepMinutes,
    });

  const allDays = [...byDate.values()].sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  if (allDays.length < 14) return [];

  const hrvSeries = allDays.map((d) => d.hrvMs).filter((v): v is number => v !== null);
  const rhrSeries = allDays.map((d) => d.restingHrBpm).filter((v): v is number => v !== null);
  const sleepSeries = allDays.map((d) => d.sleepMinutes).filter((v): v is number => v !== null);
  const deepPctSeries = allDays.map((d) => d.sleepDeepPct).filter((v): v is number => v !== null);
  const bedtimeSeries = allDays
    .map((d) => d.bedtimeShifted)
    .filter((v): v is number => v !== null)
    .map((v) => v - 1440);
  const rirSeries = allDays.map((d) => d.workoutAvgRir).filter((v): v is number => v !== null);

  const out: CoachConditionedComparisonDTO[] = [];
  const dynamicIds = new Set<string>();

  // 1. High load day vs rest day -> HRV & RHR at +24h / +48h
  const loadValues = allDays
    .filter((d) => d.hasLoadWorkout && (d.trainingLoad ?? 0) > 0)
    .map((d) => d.trainingLoad!);
  const loadMedian = median(loadValues);
  if (loadMedian !== null) {
    const hrvLoad24: number[] = [];
    const hrvRest24: number[] = [];
    const rhrLoad24: number[] = [];
    const rhrRest24: number[] = [];
    const hrvLoad48: number[] = [];
    const hrvRest48: number[] = [];

    for (const d of allDays) {
      const isHighLoad = d.hasLoadWorkout && (d.trainingLoad ?? 0) >= loadMedian;
      const isRest = !d.hasLoadWorkout;
      if (!isHighLoad && !isRest) continue;

      const next1 = byDate.get(shiftDateIso(d.dateIso, 1));
      const next2 = byDate.get(shiftDateIso(d.dateIso, 2));
      if (next1?.hrvMs != null) (isHighLoad ? hrvLoad24 : hrvRest24).push(next1.hrvMs);
      if (next1?.restingHrBpm != null) (isHighLoad ? rhrLoad24 : rhrRest24).push(next1.restingHrBpm);
      if (next2?.hrvMs != null) (isHighLoad ? hrvLoad48 : hrvRest48).push(next2.hrvMs);
    }

    const c1 = buildComparison({
      id: 'post_load_hrv_24h',
      preset: 'assimilation',
      title: 'HRV a +24 h tras entreno exigente vs descanso',
      conditionALabel: 'Día de carga alta',
      conditionBLabel: 'Día sin entreno',
      metricLabel: 'HRV +24h',
      unit: 'ms',
      valsA: hrvLoad24,
      valsB: hrvRest24,
      outcomeSeries: hrvSeries,
      highlightThresholdPct: 4,
      interpretFn: (_a, _b, delta, pct) =>
        delta < 0
          ? `Tras sesiones exigentes tu HRV baja ${Math.abs(delta)} ms (${pct ?? 0}%) al día siguiente.`
          : `Tras sesiones exigentes tu HRV se mantiene o sube (+${delta} ms) al día siguiente.`,
    });
    if (c1) out.push(c1);

    const c2 = buildComparison({
      id: 'post_load_rhr_24h',
      preset: 'assimilation',
      title: 'FC reposo a +24 h tras entreno exigente vs descanso',
      conditionALabel: 'Día de carga alta',
      conditionBLabel: 'Día sin entreno',
      metricLabel: 'FC reposo +24h',
      unit: 'ppm',
      valsA: rhrLoad24,
      valsB: rhrRest24,
      outcomeSeries: rhrSeries,
      roundFn: round1,
      highlightThresholdAbs: 1.5,
      interpretFn: (_a, _b, delta) =>
        delta > 0
          ? `La FC en reposo sube +${delta} ppm a las 24 h de sesiones intensas.`
          : `La FC en reposo no muestra repunte (+${delta} ppm) tras carga alta.`,
    });
    if (c2) out.push(c2);

    const c3 = buildComparison({
      id: 'post_load_hrv_48h',
      preset: 'assimilation',
      title: 'HRV a +48 h tras entreno exigente vs descanso',
      conditionALabel: 'Día de carga alta',
      conditionBLabel: 'Día sin entreno',
      metricLabel: 'HRV +48h',
      unit: 'ms',
      valsA: hrvLoad48,
      valsB: hrvRest48,
      outcomeSeries: hrvSeries,
      highlightThresholdPct: 4,
      interpretFn: (_a, _b, delta) =>
        delta < 0
          ? `A las 48 h la HRV aún permanece ${Math.abs(delta)} ms por debajo de días tras descanso.`
          : `A las 48 h la HRV recupera por completo (${delta >= 0 ? `+${delta}` : delta} ms).`,
    });
    if (c3) out.push(c3);
  }

  // 2. preWorkout on day D vs sleep recorded on morning D+1
  const preSleepDur: number[] = [];
  const noPreSleepDur: number[] = [];
  const preDeepPct: number[] = [];
  const noPreDeepPct: number[] = [];
  const preBedtime: number[] = [];
  const noPreBedtime: number[] = [];
  let afternoonPreCount = 0;

  for (const d of allDays) {
    const nextNight = byDate.get(shiftDateIso(d.dateIso, 1));
    if (!nextNight) continue;
    if (d.hasPreWorkout && d.hasAfternoonPreWorkout) afternoonPreCount += 1;

    if (nextNight.sleepMinutes != null) {
      (d.hasPreWorkout ? preSleepDur : noPreSleepDur).push(nextNight.sleepMinutes);
    }
    if (nextNight.sleepDeepPct != null) {
      (d.hasPreWorkout ? preDeepPct : noPreDeepPct).push(nextNight.sleepDeepPct);
    }
    if (nextNight.bedtimeShifted != null) {
      (d.hasPreWorkout ? preBedtime : noPreBedtime).push(nextNight.bedtimeShifted);
    }
  }

  const preTag =
    afternoonPreCount > 0 ? `Días con pre-entreno (${afternoonPreCount} de tarde)` : 'Días con pre-entreno';

  const cPreDur = buildComparison({
    id: 'preworkout_sleep_duration',
    preset: 'sleep_autonomic',
    title: 'Duración de sueño esa noche según uso de pre-entreno',
    conditionALabel: preTag,
    conditionBLabel: 'Días sin pre-entreno',
    metricLabel: 'Sueño esa noche',
    unit: 'min',
    valsA: preSleepDur,
    valsB: noPreSleepDur,
    outcomeSeries: sleepSeries,
    roundFn: Math.round,
    highlightThresholdAbs: 20,
    interpretFn: (_a, _b, delta) =>
      delta < 0
        ? `Los días con pre-entreno duermes ${Math.abs(delta)} min menos esa noche.`
        : `No se observa recorte de sueño (${delta >= 0 ? `+${delta}` : delta} min) con pre-entreno.`,
  });
  if (cPreDur) out.push(cPreDur);

  const cPreDeep = buildComparison({
    id: 'preworkout_deep_pct',
    preset: 'sleep_autonomic',
    title: 'Sueño profundo esa noche según uso de pre-entreno',
    conditionALabel: preTag,
    conditionBLabel: 'Días sin pre-entreno',
    metricLabel: '% sueño profundo',
    unit: '%',
    valsA: preDeepPct,
    valsB: noPreDeepPct,
    outcomeSeries: deepPctSeries,
    highlightThresholdAbs: 2.5,
    interpretFn: (_a, _b, delta) =>
      delta < 0
        ? `El porcentaje de sueño profundo baja ${Math.abs(delta)} puntos tras usar pre-entreno.`
        : `El porcentaje de sueño profundo se mantiene (${delta >= 0 ? `+${delta}` : delta} pp).`,
  });
  if (cPreDeep) out.push(cPreDeep);

  const cPreBed = buildComparison({
    id: 'preworkout_bedtime',
    preset: 'sleep_autonomic',
    title: 'Desfase en hora de acostarse tras días con pre-entreno',
    conditionALabel: preTag,
    conditionBLabel: 'Días sin pre-entreno',
    metricLabel: 'Minutos respecto a 00:00',
    unit: 'min',
    valsA: preBedtime.map((v) => v - 1440),
    valsB: noPreBedtime.map((v) => v - 1440),
    outcomeSeries: bedtimeSeries,
    roundFn: Math.round,
    highlightThresholdAbs: 25,
    interpretFn: (_a, _b, delta) => {
      if (delta > 0) return `Tiendes a acostarte ${delta} min más tarde los días con pre-entreno.`;
      if (delta < 0) return `Te acuestas ${Math.abs(delta)} min antes los días con pre-entreno.`;
      return 'Hora de acostarse idéntica con o sin pre-entreno.';
    },
  });
  if (cPreBed) {
    out.push(cPreBed);
  }

  // 3. Sleep >= goal vs Sleep < goal - 30 -> morning HRV & workout RIR
  const shortCutoff = Math.max(120, params.goals.sleepMinutes - 30);
  const hrvShortSleep: number[] = [];
  const hrvGoalSleep: number[] = [];
  const rirShortSleep: number[] = [];
  const rirGoalSleep: number[] = [];

  for (const d of allDays) {
    if (d.sleepMinutes == null) continue;
    const isShort = d.sleepMinutes < shortCutoff;
    const isGoal = d.sleepMinutes >= params.goals.sleepMinutes;
    if (!isShort && !isGoal) continue;

    if (d.hrvMs != null) (isShort ? hrvShortSleep : hrvGoalSleep).push(d.hrvMs);
    if (d.workoutAvgRir != null) (isShort ? rirShortSleep : rirGoalSleep).push(d.workoutAvgRir);
  }

  const cSleepHrv = buildComparison({
    id: 'sleep_goal_next_hrv',
    preset: 'sleep_autonomic',
    title: 'HRV matutina tras noches cortas vs objetivo cumplido',
    conditionALabel: `Sueño < ${Math.round(shortCutoff / 60 * 10) / 10} h`,
    conditionBLabel: `Sueño ≥ ${Math.round(params.goals.sleepMinutes / 60 * 10) / 10} h`,
    metricLabel: 'HRV matutina',
    unit: 'ms',
    valsA: hrvShortSleep,
    valsB: hrvGoalSleep,
    outcomeSeries: hrvSeries,
    highlightThresholdPct: 4,
    interpretFn: (_a, _b, delta, pct) =>
      delta < 0
        ? `Dormir por debajo del objetivo coincide con una HRV ${Math.abs(delta)} ms menor (${pct ?? 0}%).`
        : `La HRV matutina apenas varía (${delta >= 0 ? `+${delta}` : delta} ms) según duración del sueño.`,
  });
  if (cSleepHrv) out.push(cSleepHrv);

  const cSleepRir = buildComparison({
    id: 'sleep_debt_workout_rir',
    preset: 'sleep_autonomic',
    title: 'RIR medio en entreno tras noches cortas vs descansadas',
    conditionALabel: `Sueño < ${Math.round(shortCutoff / 60 * 10) / 10} h`,
    conditionBLabel: `Sueño ≥ ${Math.round(params.goals.sleepMinutes / 60 * 10) / 10} h`,
    metricLabel: 'RIR medio',
    unit: 'RIR',
    valsA: rirShortSleep,
    valsB: rirGoalSleep,
    outcomeSeries: rirSeries,
    roundFn: round2,
    highlightThresholdAbs: 0.4,
    interpretFn: (_a, _b, delta) =>
      delta < 0
        ? `Con sueño corto entrenas más cerca del fallo (${delta} RIR).`
        : `Incluso con sueño corto mantienes ${delta > 0 ? `+${delta}` : delta} RIR frente a días descansados.`,
  });
  if (cSleepRir) out.push(cSleepRir);

  // 4. Bedtime regularity (> +45 min late vs <= +30 min around personal median) -> HRV
  const bedtimeVals = allDays
    .map((d) => d.bedtimeShifted)
    .filter((v): v is number => v !== null);
  const medBedtime = median(bedtimeVals);
  if (medBedtime !== null) {
    const hrvLate: number[] = [];
    const hrvRegular: number[] = [];
    for (const d of allDays) {
      if (d.bedtimeShifted == null || d.hrvMs == null) continue;
      if (d.bedtimeShifted > medBedtime + 45) hrvLate.push(d.hrvMs);
      else if (d.bedtimeShifted <= medBedtime + 30) hrvRegular.push(d.hrvMs);
    }
    const cReg = buildComparison({
      id: 'bedtime_regularity_hrv',
      preset: 'sleep_autonomic',
      title: 'HRV matutina al acostarse tarde (> +45 min) vs horario habitual',
      conditionALabel: 'Acostarse > +45 min tarde',
      conditionBLabel: 'Horario habitual',
      metricLabel: 'HRV matutina',
      unit: 'ms',
      valsA: hrvLate,
      valsB: hrvRegular,
      outcomeSeries: hrvSeries,
      highlightThresholdPct: 4,
      interpretFn: (_a, _b, delta, pct) =>
        delta < 0
          ? `Acostarte > 45 min más tarde de tu mediana reduce tu HRV en ${Math.abs(delta)} ms (${pct ?? 0}%).`
          : `Acostarte tarde no penaliza significativamente tu HRV (${delta >= 0 ? `+${delta}` : delta} ms).`,
    });
    if (cReg) out.push(cReg);
  }

  // 5. Dynamic daily tag comparisons (excluding 'pre_workout', which already has dedicated cards above)
  const checkinDays = allDays.filter((d) => d.hasCheckin);
  const tagSlugs = new Set<string>();
  for (const d of checkinDays) {
    for (const slug of d.tags) {
      if (slug !== 'pre_workout') tagSlugs.add(slug);
    }
  }

  for (const slug of [...tagSlugs].sort()) {
    const tagLabel = params.tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug;
    const isBedtimeSensitive = (BEDTIME_SENSITIVE_TAG_SLUGS as readonly string[]).includes(slug);
    const hrvWith: number[] = [];
    const hrvWithout: number[] = [];
    const rhrWith: number[] = [];
    const rhrWithout: number[] = [];
    const sleepWith: number[] = [];
    const sleepWithout: number[] = [];
    const deepWith: number[] = [];
    const deepWithout: number[] = [];
    const bedtimeWith: number[] = [];
    const bedtimeWithout: number[] = [];
    const rirWith: number[] = [];
    const rirWithout: number[] = [];

    for (const d of checkinDays) {
      const hasTag = d.tagSet.has(slug);
      const next = byDate.get(shiftDateIso(d.dateIso, 1));
      if (next?.hrvMs != null) (hasTag ? hrvWith : hrvWithout).push(next.hrvMs);
      if (next?.restingHrBpm != null) (hasTag ? rhrWith : rhrWithout).push(next.restingHrBpm);
      if (next?.sleepMinutes != null) (hasTag ? sleepWith : sleepWithout).push(next.sleepMinutes);
      if (next?.sleepDeepPct != null) (hasTag ? deepWith : deepWithout).push(next.sleepDeepPct);
      if (isBedtimeSensitive && next?.bedtimeShifted != null) {
        (hasTag ? bedtimeWith : bedtimeWithout).push(next.bedtimeShifted);
      }
      if (d.workoutAvgRir != null) (hasTag ? rirWith : rirWithout).push(d.workoutAvgRir);
    }

    const candidates: Array<CoachConditionedComparisonDTO | null> = [
      buildComparison({
        id: `tag_${slug}_hrv`,
        preset: 'assimilation',
        title: `HRV +24 h según etiqueta "${tagLabel}"`,
        conditionALabel: `Días con ${tagLabel}`,
        conditionBLabel: `Check-ins sin ${tagLabel}`,
        metricLabel: 'HRV +24h',
        unit: 'ms',
        valsA: hrvWith,
        valsB: hrvWithout,
        outcomeSeries: hrvSeries,
        highlightThresholdPct: 4,
        interpretFn: (_a, _b, delta, pct) =>
          delta < 0
            ? `Tras días con "${tagLabel}", tu HRV al día siguiente baja ${Math.abs(delta)} ms (${pct ?? 0}%).`
            : `Tras días con "${tagLabel}", tu HRV al día siguiente sube +${delta} ms (${pct ?? 0}%).`,
      }),
      buildComparison({
        id: `tag_${slug}_rhr`,
        preset: 'assimilation',
        title: `FC reposo +24 h según etiqueta "${tagLabel}"`,
        conditionALabel: `Días con ${tagLabel}`,
        conditionBLabel: `Check-ins sin ${tagLabel}`,
        metricLabel: 'FC reposo +24h',
        unit: 'ppm',
        valsA: rhrWith,
        valsB: rhrWithout,
        outcomeSeries: rhrSeries,
        roundFn: round1,
        highlightThresholdAbs: 1.5,
        interpretFn: (_a, _b, delta) =>
          delta > 0
            ? `Los días con "${tagLabel}" elevan tu FC en reposo +${delta} ppm al día siguiente.`
            : `Los días con "${tagLabel}" reducen tu FC en reposo ${delta} ppm al día siguiente.`,
      }),
      buildComparison({
        id: `tag_${slug}_sleep`,
        preset: 'sleep_autonomic',
        title: `Duración de sueño según etiqueta "${tagLabel}"`,
        conditionALabel: `Días con ${tagLabel}`,
        conditionBLabel: `Check-ins sin ${tagLabel}`,
        metricLabel: 'Sueño esa noche',
        unit: 'min',
        valsA: sleepWith,
        valsB: sleepWithout,
        outcomeSeries: sleepSeries,
        roundFn: Math.round,
        highlightThresholdAbs: 20,
        interpretFn: (_a, _b, delta) =>
          delta < 0
            ? `Con "${tagLabel}" duermes ${Math.abs(delta)} min menos esa noche.`
            : `Con "${tagLabel}" duermes +${delta} min más esa noche.`,
      }),
      buildComparison({
        id: `tag_${slug}_deep_pct`,
        preset: 'sleep_autonomic',
        title: `Sueño profundo según etiqueta "${tagLabel}"`,
        conditionALabel: `Días con ${tagLabel}`,
        conditionBLabel: `Check-ins sin ${tagLabel}`,
        metricLabel: '% sueño profundo',
        unit: '%',
        valsA: deepWith,
        valsB: deepWithout,
        outcomeSeries: deepPctSeries,
        highlightThresholdAbs: 2.5,
        interpretFn: (_a, _b, delta) =>
          delta < 0
            ? `Con "${tagLabel}" el % de sueño profundo cae ${Math.abs(delta)} puntos.`
            : `Con "${tagLabel}" el % de sueño profundo sube +${delta} puntos.`,
      }),
      buildComparison({
        id: `tag_${slug}_rir`,
        preset: 'strength_volume',
        title: `RIR medio en entreno según etiqueta "${tagLabel}"`,
        conditionALabel: `Días con ${tagLabel}`,
        conditionBLabel: `Check-ins sin ${tagLabel}`,
        metricLabel: 'RIR medio',
        unit: 'RIR',
        valsA: rirWith,
        valsB: rirWithout,
        outcomeSeries: rirSeries,
        roundFn: round2,
        highlightThresholdAbs: 0.4,
        interpretFn: (_a, _b, delta) =>
          delta < 0
            ? `Los días con "${tagLabel}" entrenas más cerca del fallo (${delta} RIR).`
            : `Los días con "${tagLabel}" entrenas con +${delta} RIR de margen.`,
      }),
    ];

    if (isBedtimeSensitive) {
      candidates.push(
        buildComparison({
          id: `tag_${slug}_bedtime`,
          preset: 'sleep_autonomic',
          title: `Desfase en hora de acostarse según etiqueta "${tagLabel}"`,
          conditionALabel: `Días con ${tagLabel}`,
          conditionBLabel: `Check-ins sin ${tagLabel}`,
          metricLabel: 'Minutos respecto a 00:00',
          unit: 'min',
          valsA: bedtimeWith.map((v) => v - 1440),
          valsB: bedtimeWithout.map((v) => v - 1440),
          outcomeSeries: bedtimeSeries,
          roundFn: Math.round,
          highlightThresholdAbs: 25,
          interpretFn: (_a, _b, delta) => {
            if (delta > 0) return `Con "${tagLabel}" tiendes a acostarte ${delta} min más tarde.`;
            if (delta < 0) return `Con "${tagLabel}" te acuestas ${Math.abs(delta)} min antes.`;
            return `Hora de acostarse idéntica con o sin "${tagLabel}".`;
          },
        })
      );
    }

    for (const c of candidates) {
      if (c) {
        dynamicIds.add(c.id);
        out.push(c);
      }
    }
  }

  // 6. High perceived stress (>=4) vs low/normal (<=2) -> HRV & sleep (+1d)
  const hrvHighStress: number[] = [];
  const hrvLowStress: number[] = [];
  const sleepHighStress: number[] = [];
  const sleepLowStress: number[] = [];
  for (const d of checkinDays) {
    if (d.perceivedStress == null) continue;
    const isHigh = d.perceivedStress >= 4;
    const isLow = d.perceivedStress <= 2;
    if (!isHigh && !isLow) continue;
    const next = byDate.get(shiftDateIso(d.dateIso, 1));
    if (next?.hrvMs != null) (isHigh ? hrvHighStress : hrvLowStress).push(next.hrvMs);
    if (next?.sleepMinutes != null) (isHigh ? sleepHighStress : sleepLowStress).push(next.sleepMinutes);
  }
  const cStressHrv = buildComparison({
    id: 'perceived_stress_hrv',
    preset: 'assimilation',
    title: 'HRV +24 h tras días de estrés alto (≥ 4/5) vs bajo (≤ 2/5)',
    conditionALabel: 'Estrés percibido ≥ 4',
    conditionBLabel: 'Estrés percibido ≤ 2',
    metricLabel: 'HRV +24h',
    unit: 'ms',
    valsA: hrvHighStress,
    valsB: hrvLowStress,
    outcomeSeries: hrvSeries,
    highlightThresholdPct: 4,
    interpretFn: (_a, _b, delta, pct) =>
      delta < 0
        ? `Tras días de estrés percibido alto tu HRV cae ${Math.abs(delta)} ms (${pct ?? 0}%).`
        : `Tu HRV apenas se resiente (+${delta} ms) tras días de estrés percibido alto.`,
  });
  if (cStressHrv) {
    dynamicIds.add(cStressHrv.id);
    out.push(cStressHrv);
  }

  const cStressSleep = buildComparison({
    id: 'perceived_stress_sleep',
    preset: 'sleep_autonomic',
    title: 'Duración de sueño tras días de estrés alto (≥ 4/5) vs bajo (≤ 2/5)',
    conditionALabel: 'Estrés percibido ≥ 4',
    conditionBLabel: 'Estrés percibido ≤ 2',
    metricLabel: 'Sueño esa noche',
    unit: 'min',
    valsA: sleepHighStress,
    valsB: sleepLowStress,
    outcomeSeries: sleepSeries,
    roundFn: Math.round,
    highlightThresholdAbs: 20,
    interpretFn: (_a, _b, delta) =>
      delta < 0
        ? `Con estrés percibido alto duermes ${Math.abs(delta)} min menos esa noche.`
        : `La duración del sueño se mantiene (${delta >= 0 ? `+${delta}` : delta} min) en días de estrés alto.`,
  });
  if (cStressSleep) {
    dynamicIds.add(cStressSleep.id);
    out.push(cStressSleep);
  }

  // Control FDR (Benjamini-Hochberg) sobre la familia completa de comparaciones válidas
  if (out.length >= 2) {
    const withP = out
      .map((item, idx) => ({ item, idx }))
      .filter((x) => x.item.pValue !== null);
    if (withP.length >= 2) {
      const fdr = benjaminiHochberg(
        withP.map((x) => x.item.pValue!),
        0.15
      );
      for (let i = 0; i < withP.length; i += 1) {
        withP[i]!.item.highlight = Boolean(withP[i]!.item.highlight && fdr.significant[i]);
      }
    }
  }

  return out
    .filter((item) => !dynamicIds.has(item.id) || item.highlight)
    .map((dto) => localizeConditionedComparisonDto(dto, locale, params.tagLabels));
}

