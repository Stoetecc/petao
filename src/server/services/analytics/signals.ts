import {
  CONFOUNDER_TAG_SLUGS,
  DEFAULT_TAG_BY_SLUG,
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
} from '../../../shared/checkins.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachConditionedComparisonDTO,
  CoachSignalDTO,
  DiscomfortZoneId,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import { hasAfternoonPreWorkoutForDay, type DailyCheckinRow } from './correlations.js';
import { findDiscomfortConvergence } from './exercise-trends.js';
import { mean, round1, type CoachInput, type WorkoutLogRow } from './health-features.js';

function parseClockHHMM(clock: string | null | undefined): number | null {
  if (!clock) return null;
  const m = clock.match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return h * 60 + min;
}

function circularMeanClockMinutes(clocks: Array<string | null | undefined>): number | null {
  const mins: number[] = [];
  for (const c of clocks) {
    const parsed = parseClockHHMM(c);
    if (parsed !== null) mins.push(parsed);
  }
  if (mins.length === 0) return null;
  let sinSum = 0;
  let cosSum = 0;
  for (const m of mins) {
    const theta = (2 * Math.PI * m) / 1440;
    sinSum += Math.sin(theta);
    cosSum += Math.cos(theta);
  }
  if (Math.hypot(sinSum, cosSum) < 1e-9) return mean(mins)!;
  const angle = Math.atan2(sinSum, cosSum);
  return (((angle * 1440) / (2 * Math.PI)) % 1440 + 1440) % 1440;
}

function signedClockDiffMin(targetMin: number, refMin: number): number {
  return (((targetMin - refMin + 720) % 1440) + 1440) % 1440 - 720;
}

function formatClockHHMM(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function resolveConfidence(
  metrics: string[],
  coverageByMetric: Record<string, number>
): 'alta' | 'media' | 'baja' {
  const vals = metrics
    .map((m) => coverageByMetric[m])
    .filter((v): v is number => v !== undefined);
  if (vals.length === 0) return 'media';
  const minCov = Math.min(...vals);
  if (minCov < 0.6) return 'baja';
  if (minCov >= 0.85) return 'alta';
  return 'media';
}

function buildConfounderNote(
  checkinByDate: Map<string, DailyCheckinRow>,
  anchorIso: string | undefined,
  tagLabels?: Record<string, string>,
  workouts?: readonly WorkoutLogRow[],
  timeZone?: string
): string {
  if (!anchorIso || (checkinByDate.size === 0 && (!workouts || workouts.length === 0))) return '';
  const hits: string[] = [];
  const seen = new Set<string>();
  const dates: Array<{ iso: string; suffix: string }> = [
    { iso: anchorIso, suffix: 'hoy' },
    { iso: shiftDateIso(anchorIso, -1), suffix: 'ayer' },
  ];
  const workoutsByDate = new Map<string, WorkoutLogRow[]>();
  if (workouts && workouts.length > 0) {
    const targetDates = new Set(dates.map((d) => d.iso));
    for (const w of workouts) {
      if (!targetDates.has(w.dateIso)) continue;
      const arr = workoutsByDate.get(w.dateIso);
      if (arr) arr.push(w);
      else workoutsByDate.set(w.dateIso, [w]);
    }
  }
  for (const { iso, suffix } of dates) {
    const c = checkinByDate.get(iso);
    if (c) {
      for (const slug of c.tags) {
        if (!(CONFOUNDER_TAG_SLUGS as readonly string[]).includes(slug)) continue;
        if (seen.has(`${slug}:${suffix}`)) continue;
        seen.add(`${slug}:${suffix}`);
        const label = tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug;
        hits.push(`${label} (${suffix})`);
      }
    }
    const dayWorkouts = workoutsByDate.get(iso) ?? [];
    if (
      dayWorkouts.length > 0 &&
      hasAfternoonPreWorkoutForDay({ checkin: c ?? null, workouts: dayWorkouts, timeZone }) &&
      !seen.has(`afternoon_pre_workout:${suffix}`)
    ) {
      seen.add(`afternoon_pre_workout:${suffix}`);
      hits.push(`Pre-entreno tarde (${suffix})`);
    }
  }
  return hits.length > 0 ? ` · Contexto registrado: ${hits.join(', ')}` : '';
}

export function detectCoachSignals(params: {
  input: CoachInput;
  assimilation: CoachAnalyticsResponseDTO['presets']['assimilation'];
  sleepAutonomic: CoachAnalyticsResponseDTO['presets']['sleepAutonomic'];
  strengthVolume: CoachAnalyticsResponseDTO['presets']['strengthVolume'];
  bodyEnergy: CoachAnalyticsResponseDTO['presets']['bodyEnergy'];
  conditioned: CoachConditionedComparisonDTO[];
  dailyCheckins?: DailyCheckinRow[];
  workouts?: WorkoutLogRow[];
  timeZone?: string;
  rangeEnd?: string;
  tagLabels?: Record<string, string>;
  weeklyWorkoutGoal?: number;
}): CoachSignalDTO[] {
  const { input, assimilation, sleepAutonomic, strengthVolume, bodyEnergy, conditioned } = params;
  const cov = input.dataQuality.coverageByMetric;
  const signals: CoachSignalDTO[] = [];
  const checkinByDate = new Map((params.dailyCheckins ?? []).map((c) => [c.dateIso, c]));
  const anchorIso = params.rangeEnd ?? input.rangeEnd;
  const confounderNote = buildConfounderNote(
    checkinByDate,
    anchorIso,
    params.tagLabels,
    params.workouts,
    params.timeZone
  );

  // 1. Autonomic drop / peak (|z| >= 1.5 in HRV or RHR)
  const hrvZ = assimilation.hrvBaseline30d.zScore;
  const rhrZ = assimilation.rhrBaseline30d.zScore;
  if ((hrvZ !== null && hrvZ <= -1.5) || (rhrZ !== null && rhrZ >= 1.5)) {
    const isStrong = (hrvZ !== null && hrvZ <= -2) || (rhrZ !== null && rhrZ >= 2);
    const parts: string[] = [];
    if (hrvZ !== null && hrvZ <= -1.5) {
      parts.push(`HRV ${assimilation.hrvBaseline30d.current ?? '—'} ms (z ${hrvZ}, base ${assimilation.hrvBaseline30d.mean ?? '—'} ms)`);
    }
    if (rhrZ !== null && rhrZ >= 1.5) {
      parts.push(`FC reposo ${assimilation.rhrBaseline30d.current ?? '—'} ppm (z +${rhrZ}, base ${assimilation.rhrBaseline30d.mean ?? '—'} ppm)`);
    }
    signals.push({
      id: 'autonomic_drop',
      kind: 'autonomic_drop',
      preset: 'assimilation',
      severity: isStrong ? 'alert' : 'warning',
      direction: 'down',
      title: 'Fatiga autonómica detectada',
      summary: `${parts.join(' · ')}${confounderNote}`,
      metricLabels: ['hrvMs', 'restingHrBpm'],
      value: hrvZ !== null && hrvZ <= -1.5 ? assimilation.hrvBaseline30d.current : assimilation.rhrBaseline30d.current,
      baseline: hrvZ !== null && hrvZ <= -1.5 ? assimilation.hrvBaseline30d.mean : assimilation.rhrBaseline30d.mean,
      unit: hrvZ !== null && hrvZ <= -1.5 ? 'ms' : 'ppm',
      confidence: resolveConfidence(['hrvMs', 'restingHrBpm'], cov),
      score: isStrong ? 95 : 85,
    });
  } else if ((hrvZ !== null && hrvZ >= 1.5) || (rhrZ !== null && rhrZ <= -1.5)) {
    const parts: string[] = [];
    if (hrvZ !== null && hrvZ >= 1.5) {
      parts.push(`HRV ${assimilation.hrvBaseline30d.current ?? '—'} ms (z +${hrvZ}, base ${assimilation.hrvBaseline30d.mean ?? '—'} ms)`);
    }
    if (rhrZ !== null && rhrZ <= -1.5) {
      parts.push(`FC reposo ${assimilation.rhrBaseline30d.current ?? '—'} ppm (z ${rhrZ}, base ${assimilation.rhrBaseline30d.mean ?? '—'} ppm)`);
    }
    signals.push({
      id: 'autonomic_peak',
      kind: 'autonomic_peak',
      preset: 'assimilation',
      severity: 'positive',
      direction: 'up',
      title: 'Pico de recuperación autonómica',
      summary: parts.join(' · '),
      metricLabels: ['hrvMs', 'restingHrBpm'],
      value: hrvZ !== null && hrvZ >= 1.5 ? assimilation.hrvBaseline30d.current : assimilation.rhrBaseline30d.current,
      baseline: hrvZ !== null && hrvZ >= 1.5 ? assimilation.hrvBaseline30d.mean : assimilation.rhrBaseline30d.mean,
      unit: hrvZ !== null && hrvZ >= 1.5 ? 'ms' : 'ppm',
      confidence: resolveConfidence(['hrvMs', 'restingHrBpm'], cov),
      score: 72,
    });
  }

  // 1b. Nocturnal strain / possible illness (FR z>=2, skin temp >=0.5 o <=-0.8°C, SpO2 <94 & (z==null || z<=-2))
  const rr = input.recovery.respiratoryRateBrpm;
  const skinTemp = input.recovery.skinTempDeviationC;
  const spo2 = input.recovery.spo2AvgPct;
  const rrHit = rr.zScore30d !== null && rr.zScore30d >= 2;
  const tempHit =
    skinTemp.current !== null && (skinTemp.current >= 0.5 || skinTemp.current <= -0.8);
  const spo2Hit =
    spo2.current !== null &&
    spo2.current < 94 &&
    (spo2.zScore30d === null || spo2.zScore30d <= -2);

  const strainParts: string[] = [];
  const triggeredMetrics: string[] = [];
  if (rrHit) {
    triggeredMetrics.push('respiratoryRateBrpm');
    const baseTxt = rr.baseline30d != null ? `, base ${rr.baseline30d}` : '';
    strainParts.push(`FR ${rr.current ?? '—'} rpm (z +${rr.zScore30d}${baseTxt})`);
  }
  if (tempHit) {
    triggeredMetrics.push('skinTempDeviationC');
    const sign = skinTemp.current! > 0 ? '+' : '';
    strainParts.push(`Temp ${sign}${skinTemp.current} °C`);
  }
  if (spo2Hit) {
    triggeredMetrics.push('spo2AvgPct');
    strainParts.push(`SpO₂ ${spo2.current} %`);
  }

  if (triggeredMetrics.length >= 1) {
    const hasAutonomicFatigue =
      (hrvZ !== null && hrvZ <= -1.5) || (rhrZ !== null && rhrZ >= 1.5);
    const isAlert = triggeredMetrics.length >= 2 || hasAutonomicFatigue;
    const primaryVal = rrHit
      ? rr.current
      : tempHit
        ? skinTemp.current
        : spo2.current;
    const primaryBase = rrHit
      ? rr.baseline30d
      : tempHit
        ? skinTemp.baseline30d
        : spo2.baseline30d;
    const primaryUnit = rrHit ? 'rpm' : tempHit ? '°C' : '%';

    signals.push({
      id: 'nocturnal_strain',
      kind: 'nocturnal_strain',
      preset: 'sleep_autonomic',
      severity: isAlert ? 'alert' : 'warning',
      direction: 'down',
      title: 'Posible enfermedad o estrés nocturno',
      summary: `${strainParts.join(' · ')}${confounderNote}`,
      metricLabels: ['respiratoryRateBrpm', 'skinTempDeviationC', 'spo2AvgPct'],
      value: primaryVal,
      baseline: primaryBase,
      unit: primaryUnit,
      confidence: resolveConfidence(triggeredMetrics, cov),
      score: isAlert ? 90 : 80,
    });
  }

  // 2. ACWR spike (> 1.3) or underload/deload (< 0.8 or deload week)
  const trainAcwr = assimilation.trainingAcwr.ratio;
  const actAcwr = assimilation.activityAcwr.ratio;
  const maxAcwr = Math.max(trainAcwr ?? -Infinity, actAcwr ?? -Infinity);
  const minAcwrCandidates = [trainAcwr, actAcwr].filter((v): v is number => v !== null);
  const minAcwr = minAcwrCandidates.length > 0 ? Math.min(...minAcwrCandidates) : null;

  if (Number.isFinite(maxAcwr) && maxAcwr > 1.3) {
    const isTrainingLead = trainAcwr !== null && trainAcwr >= (actAcwr ?? -Infinity);
    const ratio = isTrainingLead ? trainAcwr! : actAcwr!;
    signals.push({
      id: 'acwr_spike',
      kind: 'acwr_spike',
      preset: 'assimilation',
      severity: ratio >= 1.5 ? 'alert' : 'warning',
      direction: 'up',
      title: isTrainingLead ? 'Pico de carga de entreno (ACWR)' : 'Pico de carga activa (ACWR)',
      summary: isTrainingLead
        ? `ACWR entreno ${ratio} (7d ${assimilation.trainingAcwr.acute7dLoad} vs base semanal ${assimilation.trainingAcwr.chronic28dWeeklyLoad})`
        : `ACWR actividad ${ratio} (7d ${assimilation.activityAcwr.acute7dAvgMin} min/d vs 28d ${assimilation.activityAcwr.chronic28dAvgMin} min/d)`,
      metricLabels: isTrainingLead ? ['trainingAcwr'] : ['activeMinutes'],
      value: ratio,
      baseline: 1.0,
      unit: 'x',
      confidence: isTrainingLead ? 'alta' : resolveConfidence(['activeMinutes'], cov),
      score: ratio >= 1.5 ? 90 : 80,
    });
  } else if (
    (minAcwr !== null && minAcwr < 0.8) ||
    strengthVolume.deloadWeeks.length > 0
  ) {
    const hasLowAcwr = minAcwr !== null && minAcwr < 0.8;
    const hasDeload = strengthVolume.deloadWeeks.length > 0;
    if (hasLowAcwr) {
      const isTrainingLow =
        trainAcwr !== null && trainAcwr < 0.8 && (actAcwr === null || trainAcwr <= actAcwr);
      const ratio = isTrainingLow ? trainAcwr! : actAcwr!;
      const deloadNote = hasDeload
        ? ` Coincide con semana de descarga (${strengthVolume.deloadWeeks[0]!.weekStartIso}, ${strengthVolume.deloadWeeks[0]!.effectiveSets} series).`
        : '';
      signals.push({
        id: 'underload_deload',
        kind: 'underload_deload',
        preset: 'assimilation',
        severity: 'info',
        direction: 'down',
        title: isTrainingLow
          ? 'Carga de entreno por debajo de tu base (ACWR)'
          : 'Carga activa por debajo de tu base (ACWR)',
        summary: isTrainingLow
          ? `ACWR entreno en ${ratio} (< 0.8), periodo de descarga o menor estímulo.${deloadNote}`
          : `ACWR actividad en ${ratio} (< 0.8), periodo de descarga o menor estímulo.${deloadNote}`,
        metricLabels: isTrainingLow ? ['trainingAcwr'] : ['activeMinutes'],
        value: ratio,
        baseline: 1.0,
        unit: 'x',
        confidence: isTrainingLow ? 'alta' : resolveConfidence(['activeMinutes'], cov),
        score: 56,
      });
    } else {
      const dw = strengthVolume.deloadWeeks[0]!;
      signals.push({
        id: 'underload_deload',
        kind: 'underload_deload',
        preset: 'assimilation',
        severity: 'info',
        direction: 'down',
        title: 'Semana de descarga detectada',
        summary: `Semana del ${dw.weekStartIso} con bajada marcada de series (${dw.effectiveSets}).`,
        metricLabels: ['effectiveSets'],
        value: dw.effectiveSets,
        baseline: null,
        unit: 'series',
        confidence: 'alta',
        score: 56,
      });
    }
  }

  // 3. Sleep debt 7d + 4. Circadian irregularity + relative daily recovery step
  const debt7d = sleepAutonomic.kpis.debt7dMin;
  const bedtimeStd = sleepAutonomic.kpis.bedtimeStdMin;
  const weekendDelta = sleepAutonomic.kpis.weekendDeltaMin;

  let sleepImprovedToday = false;
  let todayBedtimeClock: string | null = null;
  let todayBedtimeDiffMin: number | null = null;
  let prev6AvgBedtimeClock: string | null = null;

  if (input.period === 'day' && anchorIso) {
    const todaySleepPt = sleepAutonomic.series.find((p) => p.dateIso === anchorIso);
    const prev6Start = shiftDateIso(anchorIso, -6);
    const prev6Pts = sleepAutonomic.series.filter(
      (p) => p.dateIso >= prev6Start && p.dateIso < anchorIso
    );
    const prev6MainSleeps = prev6Pts
      .map((p) => p.sleepMinutes)
      .filter((v): v is number => v !== null && v >= 180);
    const prev6AvgSleepMin =
      prev6MainSleeps.length >= 3 ? Math.round(mean(prev6MainSleeps)!) : null;

    const prev6BedClocks = prev6Pts
      .filter((p) => p.sleepMinutes == null || p.sleepMinutes >= 180)
      .map((p) => p.bedtimeClock);
    const prev6ValidBedCount = prev6BedClocks.filter((c) => parseClockHHMM(c) !== null).length;
    const prev6MeanBedMin =
      prev6ValidBedCount >= 3 ? circularMeanClockMinutes(prev6BedClocks) : null;
    prev6AvgBedtimeClock = prev6MeanBedMin !== null ? formatClockHHMM(prev6MeanBedMin) : null;

    const todaySleepMin = todaySleepPt?.sleepMinutes ?? null;
    todayBedtimeClock = todaySleepPt?.bedtimeClock ?? null;
    const todayBedMin = parseClockHHMM(todayBedtimeClock);
    if (todayBedMin !== null && prev6MeanBedMin !== null) {
      todayBedtimeDiffMin = Math.round(signedClockDiffMin(todayBedMin, prev6MeanBedMin));
    }

    const hasSleepChronicIssue =
      (debt7d !== null && debt7d >= 180) ||
      (bedtimeStd !== null && bedtimeStd >= 55) ||
      (weekendDelta !== null && Math.abs(weekendDelta) >= 75);

    const durationImproved =
      todaySleepMin !== null &&
      todaySleepMin >= 360 &&
      ((prev6AvgSleepMin !== null && todaySleepMin >= prev6AvgSleepMin + 35) ||
        todaySleepMin >= sleepAutonomic.kpis.goalMinutes - 15);

    const isLateRecentBedtime =
      prev6MeanBedMin !== null && prev6MeanBedMin >= 45 && prev6MeanBedMin < 12 * 60;
    const bedtimeImproved =
      todayBedtimeDiffMin !== null &&
      todayBedtimeDiffMin <= -40 &&
      isLateRecentBedtime &&
      (todaySleepMin === null || todaySleepMin >= 360);

    if (hasSleepChronicIssue && (durationImproved || bedtimeImproved)) {
      sleepImprovedToday = true;
      const stepParts: string[] = [];
      if (durationImproved && todaySleepMin !== null) {
        if (prev6AvgSleepMin !== null && todaySleepMin >= prev6AvgSleepMin + 35) {
          const gainMin = todaySleepMin - prev6AvgSleepMin;
          stepParts.push(
            `anoche dormiste ${todaySleepMin} min (+${gainMin} min frente a tu media previa de ${prev6AvgSleepMin} min)`
          );
        } else {
          stepParts.push(
            `anoche alcanzaste ${todaySleepMin} min (objetivo ${sleepAutonomic.kpis.goalMinutes} min)`
          );
        }
      }
      if (bedtimeImproved && todayBedtimeClock && prev6AvgBedtimeClock && todayBedtimeDiffMin !== null) {
        stepParts.push(
          `te acostaste a las ${todayBedtimeClock} (${Math.abs(todayBedtimeDiffMin)} min antes que tu media reciente de ${prev6AvgBedtimeClock})`
        );
      }
      signals.push({
        id: 'sleep_recovery_step',
        kind: 'sleep_recovery_step',
        preset: 'sleep_autonomic',
        severity: 'positive',
        direction: 'up',
        title: 'Brote verde en el sueño de anoche',
        summary: `Mejora puntual respecto a tu racha reciente: ${stepParts.join(' · ')}.`,
        metricLabels: ['sleepMinutes', 'sleepTiming'],
        value:
          durationImproved && todaySleepMin !== null
            ? todaySleepMin
            : todayBedtimeDiffMin !== null
              ? Math.abs(todayBedtimeDiffMin)
              : null,
        baseline: durationImproved ? (prev6AvgSleepMin ?? sleepAutonomic.kpis.goalMinutes) : 0,
        unit: 'min',
        confidence: resolveConfidence(['sleepMinutes', 'sleepTiming'], cov),
        score: 74,
      });
    }
  }

  if (debt7d !== null && debt7d >= 180) {
    const baseScore = debt7d >= 300 ? 88 : 76;
    signals.push({
      id: 'sleep_debt_high',
      kind: 'sleep_debt_high',
      preset: 'sleep_autonomic',
      severity: debt7d >= 300 ? 'alert' : 'warning',
      direction: 'down',
      title: 'Deuda acumulada de sueño (7 días)',
      summary: `${debt7d} min acumulados por debajo de tu objetivo de ${sleepAutonomic.kpis.goalMinutes} min/noche.`,
      metricLabels: ['sleepMinutes'],
      value: debt7d,
      baseline: 0,
      unit: 'min',
      confidence: resolveConfidence(['sleepMinutes'], cov),
      score: sleepImprovedToday ? Math.max(58, baseScore - 14) : baseScore,
    });
  }

  if (
    (bedtimeStd !== null && bedtimeStd >= 55) ||
    (weekendDelta !== null && Math.abs(weekendDelta) >= 75)
  ) {
    const reasons: string[] = [];
    if (bedtimeStd !== null && bedtimeStd >= 55) {
      reasons.push(`desviación al acostarse de ±${bedtimeStd} min`);
    }
    if (weekendDelta !== null && Math.abs(weekendDelta) >= 75) {
      reasons.push(`diferencia fin de semana vs entre semana de ${weekendDelta > 0 ? `+${weekendDelta}` : weekendDelta} min`);
    }
    let circScore = 68;
    if (input.period === 'day') {
      if (todayBedtimeDiffMin !== null && todayBedtimeDiffMin >= 60 && todayBedtimeClock) {
        circScore = 72;
        reasons.push(
          `anoche a las ${todayBedtimeClock} (+${todayBedtimeDiffMin} min sobre tu media reciente${prev6AvgBedtimeClock ? ` de ${prev6AvgBedtimeClock}` : ''})`
        );
      } else if (sleepImprovedToday) {
        circScore = 52;
      } else if (todayBedtimeDiffMin !== null && Math.abs(todayBedtimeDiffMin) <= 35) {
        circScore = 54;
      }
    }
    signals.push({
      id: 'circadian_irregularity',
      kind: 'circadian_irregularity',
      preset: 'sleep_autonomic',
      severity: 'warning',
      direction: 'neutral',
      title: 'Irregularidad horaria de sueño',
      summary: reasons.join(' · '),
      metricLabels: ['sleepTiming', 'sleepMinutes'],
      value: bedtimeStd ?? (weekendDelta !== null ? Math.abs(weekendDelta) : null),
      baseline: 30,
      unit: 'min',
      confidence: resolveConfidence(['sleepTiming', 'sleepMinutes'], cov),
      score: circScore,
    });
  }

  // 5. preWorkout sleep impact
  const preSleepAlerts = conditioned.filter(
    (c) =>
      c.highlight &&
      ((c.id === 'preworkout_sleep_duration' && c.delta < 0) ||
        (c.id === 'preworkout_deep_pct' && c.delta < 0) ||
        (c.id === 'preworkout_bedtime' && c.delta > 0))
  );
  if (preSleepAlerts.length > 0) {
    const top = preSleepAlerts[0]!;
    signals.push({
      id: 'preworkout_sleep_impact',
      kind: 'preworkout_sleep_impact',
      preset: 'sleep_autonomic',
      severity: 'warning',
      direction: top.id === 'preworkout_bedtime' ? 'up' : 'down',
      title: 'Impacto repetido del pre-entreno en el sueño',
      summary: top.interpretation,
      metricLabels: ['preWorkout', 'sleepMinutes', 'sleepTiming'],
      value: top.delta,
      baseline: 0,
      unit: top.unit,
      confidence: 'alta',
      score: 74,
    });
  }

  // 6. Exercise regressions (confirmed in 2 sessions or with discomfort), plateaus (3+ sessions), and progressions
  const anchorDateIso = params.rangeEnd ?? input.rangeEnd;
  const minRecentDateIso =
    input.period === 'day'
      ? shiftDateIso(anchorDateIso, -1)
      : shiftDateIso(anchorDateIso, -14);

  const dropMagnitude = (e: (typeof strengthVolume.exerciseTrends)[number]): number => {
    if (e.referenceValue != null && e.referenceValue > 0 && e.latestValue != null) {
      return Math.abs(((e.latestValue - e.referenceValue) / e.referenceValue) * 100);
    }
    return Math.abs(e.deltaPct ?? e.deltaValue ?? 0);
  };

  const regressions = strengthVolume.exerciseTrends
    .filter((e) => {
      if (e.trend !== 'retroceso') return false;
      const latestDateIso = e.history[e.history.length - 1]?.dateIso ?? null;
      return latestDateIso !== null && latestDateIso >= minRecentDateIso;
    })
    .sort((a, b) => {
      const aMol = a.regressionReason === 'molestia' ? 1 : 0;
      const bMol = b.regressionReason === 'molestia' ? 1 : 0;
      if (aMol !== bMol) return bMol - aMol;
      return dropMagnitude(b) - dropMagnitude(a);
    });

  if (regressions.length > 0) {
    const top = regressions[0]!;
    const latestDateIso = top.history[top.history.length - 1]?.dateIso ?? anchorDateIso;
    const dropPctVsRef =
      top.referenceValue != null && top.referenceValue > 0 && top.latestValue != null
        ? round1(((top.latestValue - top.referenceValue) / top.referenceValue) * 100)
        : top.deltaPct;
    const isDiscomfort = top.regressionReason === 'molestia';
    const discomfortMatch = isDiscomfort
      ? findDiscomfortConvergence(top.muscleGroup, latestDateIso, params.dailyCheckins)
      : null;

    const summary = isDiscomfort
      ? `Bajón de ${
          dropPctVsRef != null
            ? `${Math.abs(dropPctVsRef)}%`
            : `${top.referenceValue ?? top.startValue ?? '—'} → ${top.latestValue ?? '—'} ${top.unitLabel}`
        } coincidiendo con molestia en ${discomfortMatch?.label ?? 'la zona implicada'}.`
      : `Dos sesiones seguidas por debajo de tu referencia: ${
          top.referenceValue ?? top.startValue ?? '—'
        } → ${top.latestValue ?? '—'} ${top.unitLabel}${
          dropPctVsRef != null ? ` (${dropPctVsRef}%)` : ''
        }.`;

    signals.push({
      id: 'exercise_regression',
      kind: 'exercise_regression',
      preset: 'strength_volume',
      severity: 'warning',
      direction: 'down',
      title: `Retroceso en ${top.name}`,
      summary,
      metricLabels: ['estimated1RmKg'],
      value: dropPctVsRef ?? top.deltaValue,
      baseline: 0,
      unit: dropPctVsRef != null ? '%' : top.unitLabel,
      confidence: top.sessionsCount >= 4 ? 'alta' : 'media',
      score: isDiscomfort ? 76 : 72,
    });
  }

  const plateaus = strengthVolume.exerciseTrends.filter(
    (e) => e.trend === 'estancado' && e.sessionsCount >= 3
  );
  if (plateaus.length > 0) {
    const names = plateaus.slice(0, 3).map((e) => `${e.name} (${e.sessionsCount} ses.)`);
    signals.push({
      id: 'exercise_plateau',
      kind: 'exercise_plateau',
      preset: 'strength_volume',
      severity: 'warning',
      direction: 'neutral',
      title:
        plateaus.length === 1
          ? `Estancamiento en ${plateaus[0]!.name}`
          : `${plateaus.length} ejercicios estancados`,
      summary: `Sin subida de carga ni PR en ≥3 sesiones: ${names.join(', ')}.`,
      metricLabels: ['estimated1RmKg'],
      value: plateaus.length,
      baseline: 0,
      unit: 'ejercicios',
      confidence: 'alta',
      score: 73,
    });
  }

  const progressions = strengthVolume.exerciseTrends.filter(
    (e) => e.trend === 'progresando'
  );
  if (progressions.length > 0 || strengthVolume.kpis.prCount > 0) {
    const top = progressions[0];
    signals.push({
      id: 'exercise_progression',
      kind: 'exercise_progression',
      preset: 'strength_volume',
      severity: 'positive',
      direction: 'up',
      title:
        strengthVolume.kpis.prCount > 0
          ? `${strengthVolume.kpis.prCount} PR(s) y progresión de fuerza`
          : `Progresión sólida en ${top!.name}`,
      summary: top
        ? `${top.name}: ${top.startValue ?? '—'} → ${top.latestValue ?? '—'} ${top.unitLabel}${top.deltaPct != null ? ` (${top.deltaPct > 0 ? `+${top.deltaPct}` : top.deltaPct}%)` : ''}${progressions.length > 1 ? ` · +${progressions.length - 1} ejercicio(s) más` : ''}.`
        : `${strengthVolume.kpis.prCount} nuevo(s) récord(s) personal(es) en el periodo.`,
      metricLabels: ['prCount', 'estimated1RmKg'],
      value: top?.deltaPct ?? strengthVolume.kpis.prCount,
      baseline: 0,
      unit: top?.deltaPct != null ? '%' : 'PRs',
      confidence: 'alta',
      score: strengthVolume.kpis.prCount > 0 ? 79 : 66,
    });
  }

  // 7. Muscle volume shift (drop or jump vs 4w average, scaled to elapsed days in incomplete periods)
  const expectedPeriodDays =
    input.period === 'week' ? 7 : input.period === 'month' ? 28 : 1;
  const elapsedDays = Math.max(1, input.daysCount);
  const elapsedFraction =
    input.period === 'day'
      ? 1
      : Math.min(1, elapsedDays / expectedPeriodDays);
  const canDetectDrop =
    input.period === 'day' ||
    (input.period === 'week' && elapsedDays >= 4) ||
    (input.period === 'month' && elapsedDays >= 10);

  const volumeShifts = strengthVolume.muscleGroups
    .filter((m) => m.avg4wSets >= 3)
    .map((m) => {
      const expectedSets = round1(m.avg4wSets * elapsedFraction);
      if (expectedSets < 2) return null;
      const diff = round1(m.currentSets - expectedSets);
      const diffPct = Math.round((diff / expectedSets) * 100);
      return { ...m, expectedSets, diff, diffPct };
    })
    .filter(
      (m): m is NonNullable<typeof m> =>
        m !== null &&
        Math.abs(m.diff) >= 3 &&
        Math.abs(m.diffPct) >= 40 &&
        (m.diffPct > 0 || canDetectDrop)
    )
    .sort((a, b) => Math.abs(b.diffPct) - Math.abs(a.diffPct));

  if (volumeShifts.length > 0 && strengthVolume.kpis.workoutsCount > 0) {
    const top = volumeShifts[0]!;
    signals.push({
      id: 'muscle_volume_shift',
      kind: 'muscle_volume_shift',
      preset: 'strength_volume',
      severity: top.diffPct < 0 ? 'info' : 'warning',
      direction: top.diffPct > 0 ? 'up' : 'down',
      title: `Cambio brusco de volumen en ${top.label}`,
      summary: `${top.currentSets} series efectivas frente a ${top.avg4wSets} de media 4 sem (${top.diffPct > 0 ? `+${top.diffPct}` : top.diffPct}%).`,
      metricLabels: ['effectiveSets'],
      value: top.currentSets,
      baseline: top.avg4wSets,
      unit: 'series',
      confidence: 'alta',
      score: 64,
    });
  }

  // 7b. Subgroup coverage imbalance & climbing antagonist gaps (28d)
  const audit = strengthVolume.subgroupAudit;
  if (audit && audit.strengthSessions28d + audit.climbingSessions28d >= 3) {
    const auditedSubgroups = audit.subgroups.filter((s) => s.auditedInPreset !== false);
    const priorityAntagonists = auditedSubgroups.filter(
      (s) => s.isPriorityAntagonist && s.status !== 'covered' && s.status !== 'synergy_covered'
    );
    const highPriorityGaps = auditedSubgroups.filter(
      (s) => (s.status === 'structural_gap' || s.status === 'indirect_only') && s.priorityScore >= 65
    );
    if (
      (audit.climbingSessions28d >= 2 && priorityAntagonists.length > 0) ||
      highPriorityGaps.length >= 4
    ) {
      const highlightList = (priorityAntagonists.length > 0 ? priorityAntagonists : highPriorityGaps)
        .slice(0, 4)
        .map((s) => s.shortLabel);
      signals.push({
        id: 'subgroup_imbalance',
        kind: 'subgroup_imbalance',
        preset: 'strength_volume',
        severity: priorityAntagonists.length > 0 && audit.climbingSessions28d >= 3 ? 'warning' : 'info',
        direction: 'neutral',
        title:
          priorityAntagonists.length > 0 && audit.climbingSessions28d >= 2
            ? `Antagonistas de escalada sin cubrir (${priorityAntagonists.length})`
            : `${audit.untrainedSubgroupsCount} subgrupos sin estímulo en 28d`,
        summary: `Foco pendiente en ${highlightList.join(', ')}${audit.patches.length > 0 ? ` · ${audit.patches.length} ajuste(s) sugerido(s) en tus rutinas` : ''}.`,
        metricLabels: ['effectiveSets'],
        value: audit.untrainedSubgroupsCount,
        baseline: audit.totalSubgroups,
        unit: 'subgrupos',
        confidence: 'alta',
        score: priorityAntagonists.length > 0 && audit.climbingSessions28d >= 2 ? 71 : 61,
      });
    }
  }

  // 7c. Cardio volume shift & high cardiac drift
  const cardio = strengthVolume.cardio;
  if (cardio) {
    if (
      cardio.sessionsCount >= 2 &&
      cardio.prevDistanceKm !== null &&
      cardio.prevDistanceKm >= 3
    ) {
      const diffKm = round1(cardio.totalDistanceKm - cardio.prevDistanceKm);
      const diffPct = Math.round((diffKm / cardio.prevDistanceKm) * 100);
      if (Math.abs(diffKm) >= 4 && Math.abs(diffPct) >= 45) {
        signals.push({
          id: 'cardio_volume_shift',
          kind: 'cardio_volume_shift',
          preset: 'strength_volume',
          severity: diffPct >= 60 ? 'warning' : 'info',
          direction: diffPct > 0 ? 'up' : 'down',
          title:
            diffPct > 0
              ? `Subida de volumen aeróbico (${cardio.totalDistanceKm} km)`
              : `Bajada de volumen aeróbico (${cardio.totalDistanceKm} km)`,
          summary: `${cardio.totalDistanceKm} km frente a ${cardio.prevDistanceKm} km en el periodo previo (${diffPct > 0 ? `+${diffPct}` : diffPct}%).`,
          metricLabels: ['distanceKm'],
          value: cardio.totalDistanceKm,
          baseline: cardio.prevDistanceKm,
          unit: 'km',
          confidence: 'alta',
          score: 63,
        });
      }
    }

    const highDriftCount = cardio.recentSessions.filter(
      (s) => s.cardiacDriftPct !== null && s.cardiacDriftPct > 10
    ).length;
    if (
      (cardio.avgCardiacDriftPct !== null && cardio.avgCardiacDriftPct > 8) ||
      highDriftCount >= 2
    ) {
      const driftVal = cardio.avgCardiacDriftPct ?? 0;
      signals.push({
        id: 'cardio_high_drift',
        kind: 'cardio_high_drift',
        preset: 'strength_volume',
        severity: driftVal > 10 || highDriftCount >= 2 ? 'warning' : 'info',
        direction: 'up',
        title: 'Deriva cardíaca elevada en cardio',
        summary: `Media de deriva ${driftVal > 0 ? `+${driftVal}` : driftVal}% en las rutas del periodo${highDriftCount > 0 ? ` (${highDriftCount} sesión(es) >10%)` : ''}. Vigila hidratación, calor o fatiga acumulada.`,
        metricLabels: ['cardiacDriftPct'],
        value: cardio.avgCardiacDriftPct,
        baseline: 5,
        unit: '%',
        confidence: 'media',
        score: 67,
      });
    }
  }

  // 8. Body trend divergence
  const { emaWeightKg, weeklyRateKg, goalWeightKg } = bodyEnergy.kpis;
  if (emaWeightKg !== null && weeklyRateKg !== null) {
    if (goalWeightKg !== null) {
      const dist = emaWeightKg - goalWeightKg;
      const movingAway =
        (dist > 0.4 && weeklyRateKg > 0.15) || (dist < -0.4 && weeklyRateKg < -0.15);
      if (movingAway) {
        signals.push({
          id: 'body_trend_divergence',
          kind: 'body_trend_divergence',
          preset: 'body_energy',
          severity: 'warning',
          direction: weeklyRateKg > 0 ? 'up' : 'down',
          title: 'Ritmo de peso alejándose del objetivo',
          summary: `EMA actual ${emaWeightKg} kg (objetivo ${goalWeightKg} kg) con ritmo de ${weeklyRateKg > 0 ? `+${weeklyRateKg}` : weeklyRateKg} kg/sem.`,
          metricLabels: ['weightKg', 'weeklyRateKg'],
          value: weeklyRateKg,
          baseline: 0,
          unit: 'kg/sem',
          confidence: 'alta',
          score: 71,
        });
      }
    } else if (Math.abs(weeklyRateKg) > emaWeightKg * 0.012) {
      signals.push({
        id: 'body_trend_divergence',
        kind: 'body_trend_divergence',
        preset: 'body_energy',
        severity: 'warning',
        direction: weeklyRateKg > 0 ? 'up' : 'down',
        title: 'Variación semanal rápida de peso EMA',
        summary: `Peso EMA ${emaWeightKg} kg con ritmo de ${weeklyRateKg > 0 ? `+${weeklyRateKg}` : weeklyRateKg} kg/sem (>1,2% semanal).`,
        metricLabels: ['weightKg', 'weeklyRateKg'],
        value: weeklyRateKg,
        baseline: 0,
        unit: 'kg/sem',
        confidence: 'alta',
        score: 65,
      });
    }
  }

  // 9. Check-in signals: illness_reported, persistent_discomfort, subjective_objective_mismatch
  if (checkinByDate.size > 0 && anchorIso) {
    const yesterdayIso = shiftDateIso(anchorIso, -1);
    const todayCheckin = checkinByDate.get(anchorIso);
    const yesterdayCheckin = checkinByDate.get(yesterdayIso);
    const hasIllnessToday = Boolean(todayCheckin?.tags.includes('enfermo'));
    const hasIllnessYesterday = Boolean(yesterdayCheckin?.tags.includes('enfermo'));
    if (hasIllnessToday || hasIllnessYesterday) {
      const hasObjectiveStrain = signals.some(
        (s) => s.kind === 'nocturnal_strain' || s.kind === 'autonomic_drop'
      );
      signals.push({
        id: 'illness_reported',
        kind: 'illness_reported',
        preset: 'sleep_autonomic',
        severity: hasObjectiveStrain ? 'alert' : 'warning',
        direction: 'down',
        title: 'Etiqueta de enfermedad registrada',
        summary: hasIllnessToday
          ? `Has marcado "Enfermo" hoy (${anchorIso})${hasObjectiveStrain ? ' coincidiendo con alteración nocturna/autonómica' : ''}. Prioriza descanso.`
          : `Marcaste "Enfermo" ayer (${yesterdayIso}). Modera la carga hasta recuperar sensaciones.`,
        metricLabels: ['tag:enfermo'],
        value: 1,
        baseline: 0,
        unit: null,
        confidence: 'alta',
        score: hasObjectiveStrain ? 92 : 78,
      });
    }

    const start7Iso = shiftDateIso(anchorIso, -6);
    const recent7 = [...checkinByDate.values()].filter(
      (c) => c.dateIso >= start7Iso && c.dateIso <= anchorIso
    );
    const zoneStats = new Map<
      DiscomfortZoneId,
      { daysModOrHigh: number; maxRecent2d: number; max7d: number }
    >();
    for (const c of recent7) {
      const isRecent2d = c.dateIso >= yesterdayIso;
      for (const zoneId of DISCOMFORT_ZONE_IDS) {
        const sev = c.discomforts[zoneId];
        if (!sev) continue;
        const cur = zoneStats.get(zoneId) ?? { daysModOrHigh: 0, maxRecent2d: 0, max7d: 0 };
        if (sev >= 2) cur.daysModOrHigh += 1;
        if (isRecent2d && sev > cur.maxRecent2d) cur.maxRecent2d = sev;
        if (sev > cur.max7d) cur.max7d = sev;
        zoneStats.set(zoneId, cur);
      }
    }
    const flaggedZones = [...zoneStats.entries()]
      .filter(([, st]) => st.maxRecent2d === 3 || st.daysModOrHigh >= 3)
      .sort((a, b) => b[1].maxRecent2d - a[1].maxRecent2d || b[1].daysModOrHigh - a[1].daysModOrHigh);

    if (flaggedZones.length > 0) {
      const hasSevere = flaggedZones.some(([, st]) => st.maxRecent2d === 3);
      const zoneNames = flaggedZones.map(
        ([z, st]) => `${DISCOMFORT_ZONE_BY_ID[z].label} (${st.max7d}/3, ${st.daysModOrHigh}d ≥2)`
      );
      signals.push({
        id: 'persistent_discomfort',
        kind: 'persistent_discomfort',
        preset: 'assimilation',
        severity: hasSevere ? 'alert' : 'warning',
        direction: 'down',
        title: hasSevere ? 'Molestia articular/muscular alta' : 'Molestia persistente en últimos 7 días',
        summary: `Zonas afectadas: ${zoneNames.join(', ')}. Adapta volumen e intensidad en los grupos implicados.`,
        metricLabels: ['maxDiscomfortSeverity'],
        value: hasSevere ? 3 : 2,
        baseline: 0,
        unit: '/3',
        confidence: 'alta',
        score: hasSevere ? 88 : 75,
      });
    }

    const hasAutonomicMetrics = hrvZ !== null || rhrZ !== null;
    const autonomicOk =
      hasAutonomicMetrics &&
      (hrvZ === null || hrvZ > -1.0) &&
      (rhrZ === null || rhrZ < 1.2);
    if (autonomicOk) {
      const start3Iso = shiftDateIso(anchorIso, -2);
      const recent3 = recent7.filter((c) => c.dateIso >= start3Iso);
      const strainedDays = recent3.filter(
        (c) =>
          (c.energyScore !== null && c.energyScore <= 2) ||
          (c.stressScore !== null && c.stressScore >= 4)
      );
      if (strainedDays.length >= 2) {
        signals.push({
          id: 'subjective_objective_mismatch',
          kind: 'subjective_objective_mismatch',
          preset: 'assimilation',
          severity: 'warning',
          direction: 'down',
          title: 'Fatiga subjetiva sin reflejo en biomarcadores',
          summary: `${strainedDays.length} de los últimos 3 días con energía ≤ 2/5 o estrés ≥ 4/5 pese a HRV y FC reposo estables. Vigila fatiga central.`,
          metricLabels: ['perceivedEnergy', 'perceivedStress'],
          value: strainedDays.length,
          baseline: 0,
          unit: 'días',
          confidence: 'alta',
          score: 70,
        });
      }
    }
  }

  // 10. Objective positive & resilience signals (data-backed, no empty praise)
  const hasAutonomicOrIllnessSignal = signals.some(
    (s) =>
      s.kind === 'autonomic_peak' ||
      s.kind === 'autonomic_drop' ||
      s.kind === 'nocturnal_strain' ||
      s.kind === 'illness_reported'
  );
  const hasRealStressor =
    (debt7d !== null && debt7d >= 180) ||
    (Number.isFinite(maxAcwr) && maxAcwr >= 1.25);
  if (
    !hasAutonomicOrIllnessSignal &&
    hasRealStressor &&
    (hrvZ !== null || rhrZ !== null) &&
    (hrvZ === null || hrvZ >= -0.3) &&
    (rhrZ === null || rhrZ <= 0.3) &&
    ((hrvZ !== null && hrvZ >= 0) || (rhrZ !== null && rhrZ <= 0))
  ) {
    const parts: string[] = [];
    if (hrvZ !== null && assimilation.hrvBaseline30d.current !== null) {
      parts.push(
        `HRV ${assimilation.hrvBaseline30d.current} ms (base 30d ${assimilation.hrvBaseline30d.mean ?? '—'} ms, z ${hrvZ >= 0 ? `+${hrvZ}` : hrvZ})`
      );
    }
    if (rhrZ !== null && assimilation.rhrBaseline30d.current !== null) {
      parts.push(
        `FC reposo ${assimilation.rhrBaseline30d.current} ppm (base 30d ${assimilation.rhrBaseline30d.mean ?? '—'} ppm, z ${rhrZ >= 0 ? `+${rhrZ}` : rhrZ})`
      );
    }
    const stressorContext =
      debt7d !== null && debt7d >= 180
        ? `pese a arrastrar ${debt7d} min de deuda de sueño en 7 días`
        : `pese a mantener una carga relativa ACWR de ${round1(maxAcwr)}`;
    signals.push({
      id: 'autonomic_resilience',
      kind: 'autonomic_resilience',
      preset: 'assimilation',
      severity: 'positive',
      direction: 'up',
      title: 'Resiliencia autonómica frente al contexto',
      summary: `Tus marcadores aguantan firmes ${stressorContext}: ${parts.join(' · ')}.`,
      metricLabels: ['hrvMs', 'restingHrBpm'],
      value:
        hrvZ !== null
          ? assimilation.hrvBaseline30d.current
          : assimilation.rhrBaseline30d.current,
      baseline:
        hrvZ !== null
          ? assimilation.hrvBaseline30d.mean
          : assimilation.rhrBaseline30d.mean,
      unit: hrvZ !== null ? 'ms' : 'ppm',
      confidence: resolveConfidence(['hrvMs', 'restingHrBpm'], cov),
      score: 70,
    });
  }

  // 10b. Training consistency / resilience
  const hasSleepDeficitContext =
    (debt7d !== null && debt7d >= 180) ||
    (input.sleep.durationMin.current !== null &&
      input.sleep.durationMin.current < sleepAutonomic.kpis.goalMinutes - 45);
  if (input.period === 'day') {
    const climb = strengthVolume.climbing;
    const cardioSum = strengthVolume.cardio;
    const solidStrength = strengthVolume.kpis.effectiveSets >= 8;
    const solidClimb = Boolean(climb && (climb.completedRoutes >= 3 || climb.totalMinutes >= 45));
    const solidCardio = Boolean(
      cardioSum && (cardioSum.totalMinutes >= 30 || cardioSum.totalDistanceKm >= 3)
    );
    if (strengthVolume.kpis.workoutsCount > 0 && (solidStrength || solidClimb || solidCardio)) {
      const workParts: string[] = [];
      if (solidStrength) {
        workParts.push(
          `${strengthVolume.kpis.effectiveSets} series efectivas${strengthVolume.kpis.avgRir !== null ? ` (RIR medio ${strengthVolume.kpis.avgRir})` : ''}`
        );
      }
      if (solidClimb && climb) {
        workParts.push(
          climb.completedRoutes > 0
            ? `${climb.completedRoutes} rutas encadenadas en escalada (${climb.totalMinutes} min)`
            : `${climb.totalMinutes} min de escalada indoor`
        );
      }
      if (solidCardio && cardioSum) {
        workParts.push(
          cardioSum.totalDistanceKm > 0
            ? `${cardioSum.totalDistanceKm} km de cardio (${cardioSum.totalMinutes} min)`
            : `${cardioSum.totalMinutes} min de cardio`
        );
      }
      signals.push({
        id: 'training_consistency',
        kind: 'training_consistency',
        preset: 'strength_volume',
        severity: 'positive',
        direction: 'up',
        title: hasSleepDeficitContext
          ? 'Cumplimiento de entreno pese al déficit de sueño'
          : 'Sesión sólida completada',
        summary: hasSleepDeficitContext
          ? `Sacaste adelante el entrenamiento pese al menor descanso: ${workParts.join(' · ')}.`
          : `Trabajo completado en el día: ${workParts.join(' · ')}.`,
        metricLabels: ['effectiveSets'],
        value: solidStrength
          ? strengthVolume.kpis.effectiveSets
          : solidClimb && climb
            ? climb.completedRoutes || climb.totalMinutes
            : (cardioSum?.totalMinutes ?? strengthVolume.kpis.workoutsCount),
        baseline: null,
        unit: solidStrength ? 'series' : solidClimb && climb?.completedRoutes ? 'rutas' : 'min',
        confidence: 'alta',
        score: hasSleepDeficitContext ? 73 : 67,
      });
    }
  } else if (params.weeklyWorkoutGoal && params.weeklyWorkoutGoal > 0) {
    const targetSessions =
      input.period === 'week'
        ? params.weeklyWorkoutGoal
        : Math.max(1, Math.round(params.weeklyWorkoutGoal * (input.daysCount / 7)));
    if (strengthVolume.kpis.workoutsCount >= targetSessions) {
      signals.push({
        id: 'training_consistency',
        kind: 'training_consistency',
        preset: 'strength_volume',
        severity: 'positive',
        direction: 'up',
        title: `Objetivo de sesiones cumplido (${strengthVolume.kpis.workoutsCount}/${targetSessions})`,
        summary: `Completaste ${strengthVolume.kpis.workoutsCount} sesiones (meta ${targetSessions}) con ${strengthVolume.kpis.effectiveSets} series efectivas.`,
        metricLabels: ['effectiveSets'],
        value: strengthVolume.kpis.workoutsCount,
        baseline: targetSessions,
        unit: 'sesiones',
        confidence: 'alta',
        score: 69,
      });
    }
  }

  // 10c. Daily / weekly NEAT steps goal hit
  const stepsDailyGoal =
    input.goals.stepsWeekly > 0 ? Math.round(input.goals.stepsWeekly / 7) : 0;
  const curSteps = input.activity.steps.current;
  if (stepsDailyGoal > 0) {
    if (input.period === 'day' && curSteps !== null && curSteps >= stepsDailyGoal) {
      const streakTxt =
        input.activity.stepsWeeklyGoalStreakWeeks >= 2
          ? ` · Racha de ${input.activity.stepsWeeklyGoalStreakWeeks} semanas cumpliendo meta semanal`
          : '';
      signals.push({
        id: 'neat_goal_hit',
        kind: 'neat_goal_hit',
        preset: 'body_energy',
        severity: 'positive',
        direction: 'up',
        title: 'Objetivo diario de pasos cumplido',
        summary: `${Math.round(curSteps)} pasos alcanzados frente a tu referencia diaria de ${stepsDailyGoal} pasos/día${streakTxt}.`,
        metricLabels: ['steps'],
        value: Math.round(curSteps),
        baseline: stepsDailyGoal,
        unit: 'pasos',
        confidence: resolveConfidence(['steps'], cov),
        score: 64,
      });
    } else if (
      input.period === 'week' &&
      bodyEnergy.kpis.stepsPctComplete !== null &&
      bodyEnergy.kpis.stepsPctComplete >= 100
    ) {
      const streakTxt =
        input.activity.stepsWeeklyGoalStreakWeeks >= 2
          ? ` (${input.activity.stepsWeeklyGoalStreakWeeks} semanas seguidas)`
          : '';
      signals.push({
        id: 'neat_goal_hit',
        kind: 'neat_goal_hit',
        preset: 'body_energy',
        severity: 'positive',
        direction: 'up',
        title: 'Objetivo semanal de pasos cumplido',
        summary: `${bodyEnergy.kpis.weekToDateSteps} pasos semanales (${bodyEnergy.kpis.stepsPctComplete ?? 100}% de la meta de ${bodyEnergy.kpis.stepsWeeklyGoal})${streakTxt}.`,
        metricLabels: ['steps'],
        value: bodyEnergy.kpis.weekToDateSteps,
        baseline: bodyEnergy.kpis.stepsWeeklyGoal,
        unit: 'pasos',
        confidence: resolveConfidence(['steps'], cov),
        score: 65,
      });
    }
  }

  return signals.sort((a, b) => b.score - a.score);
}
