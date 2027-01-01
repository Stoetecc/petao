import type { CoachSignalDTO } from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import { mean } from '../health-features.js';
import {
  circularMeanClockMinutes,
  formatClockHHMM,
  parseClockHHMM,
  resolveConfidence,
  signedClockDiffMin,
  type DetectCoachSignalsParams,
} from './context.js';

export function appendRecoveryAndSleepSignals(
  params: DetectCoachSignalsParams,
  signals: CoachSignalDTO[],
  anchorIso: string | undefined,
  confounderNote: string
): { maxAcwr: number } {
  const { input, assimilation, sleepAutonomic, strengthVolume, conditioned } = params;
  const en = params.locale === 'en';
  const cov = input.dataQuality.coverageByMetric;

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
      parts.push(
        en
          ? `Resting HR ${assimilation.rhrBaseline30d.current ?? '—'} bpm (z +${rhrZ}, base ${assimilation.rhrBaseline30d.mean ?? '—'} bpm)`
          : `FC reposo ${assimilation.rhrBaseline30d.current ?? '—'} ppm (z +${rhrZ}, base ${assimilation.rhrBaseline30d.mean ?? '—'} ppm)`
      );
    }
    signals.push({
      id: 'autonomic_drop',
      kind: 'autonomic_drop',
      preset: 'assimilation',
      severity: isStrong ? 'alert' : 'warning',
      direction: 'down',
      title: en ? 'Autonomic fatigue detected' : 'Fatiga autonómica detectada',
      summary: `${parts.join(' · ')}${confounderNote}`,
      metricLabels: ['hrvMs', 'restingHrBpm'],
      value: hrvZ !== null && hrvZ <= -1.5 ? assimilation.hrvBaseline30d.current : assimilation.rhrBaseline30d.current,
      baseline: hrvZ !== null && hrvZ <= -1.5 ? assimilation.hrvBaseline30d.mean : assimilation.rhrBaseline30d.mean,
      unit: hrvZ !== null && hrvZ <= -1.5 ? 'ms' : en ? 'bpm' : 'ppm',
      confidence: resolveConfidence(['hrvMs', 'restingHrBpm'], cov),
      score: isStrong ? 95 : 85,
    });
  } else if ((hrvZ !== null && hrvZ >= 1.5) || (rhrZ !== null && rhrZ <= -1.5)) {
    const parts: string[] = [];
    if (hrvZ !== null && hrvZ >= 1.5) {
      parts.push(`HRV ${assimilation.hrvBaseline30d.current ?? '—'} ms (z +${hrvZ}, base ${assimilation.hrvBaseline30d.mean ?? '—'} ms)`);
    }
    if (rhrZ !== null && rhrZ <= -1.5) {
      parts.push(
        en
          ? `Resting HR ${assimilation.rhrBaseline30d.current ?? '—'} bpm (z ${rhrZ}, base ${assimilation.rhrBaseline30d.mean ?? '—'} bpm)`
          : `FC reposo ${assimilation.rhrBaseline30d.current ?? '—'} ppm (z ${rhrZ}, base ${assimilation.rhrBaseline30d.mean ?? '—'} ppm)`
      );
    }
    signals.push({
      id: 'autonomic_peak',
      kind: 'autonomic_peak',
      preset: 'assimilation',
      severity: 'positive',
      direction: 'up',
      title: en ? 'Autonomic recovery peak' : 'Pico de recuperación autonómica',
      summary: parts.join(' · '),
      metricLabels: ['hrvMs', 'restingHrBpm'],
      value: hrvZ !== null && hrvZ >= 1.5 ? assimilation.hrvBaseline30d.current : assimilation.rhrBaseline30d.current,
      baseline: hrvZ !== null && hrvZ >= 1.5 ? assimilation.hrvBaseline30d.mean : assimilation.rhrBaseline30d.mean,
      unit: hrvZ !== null && hrvZ >= 1.5 ? 'ms' : en ? 'bpm' : 'ppm',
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
    strainParts.push(
      en
        ? `RR ${rr.current ?? '—'} brpm (z +${rr.zScore30d}${baseTxt})`
        : `FR ${rr.current ?? '—'} rpm (z +${rr.zScore30d}${baseTxt})`
    );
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
    const primaryUnit = rrHit ? (en ? 'brpm' : 'rpm') : tempHit ? '°C' : '%';

    signals.push({
      id: 'nocturnal_strain',
      kind: 'nocturnal_strain',
      preset: 'sleep_autonomic',
      severity: isAlert ? 'alert' : 'warning',
      direction: 'down',
      title: en ? 'Possible illness or nocturnal strain' : 'Posible enfermedad o estrés nocturno',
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
      title: en
        ? isTrainingLead
          ? 'Training load spike (ACWR)'
          : 'Active load spike (ACWR)'
        : isTrainingLead
          ? 'Pico de carga de entreno (ACWR)'
          : 'Pico de carga activa (ACWR)',
      summary: en
        ? isTrainingLead
          ? `Training ACWR ${ratio} (7d ${assimilation.trainingAcwr.acute7dLoad} vs weekly base ${assimilation.trainingAcwr.chronic28dWeeklyLoad})`
          : `Activity ACWR ${ratio} (7d ${assimilation.activityAcwr.acute7dAvgMin} min/d vs 28d ${assimilation.activityAcwr.chronic28dAvgMin} min/d)`
        : isTrainingLead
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
        ? en
          ? ` Matches deload week (${strengthVolume.deloadWeeks[0]!.weekStartIso}, ${strengthVolume.deloadWeeks[0]!.effectiveSets} sets).`
          : ` Coincide con semana de descarga (${strengthVolume.deloadWeeks[0]!.weekStartIso}, ${strengthVolume.deloadWeeks[0]!.effectiveSets} series).`
        : '';
      signals.push({
        id: 'underload_deload',
        kind: 'underload_deload',
        preset: 'assimilation',
        severity: 'info',
        direction: 'down',
        title: en
          ? isTrainingLow
            ? 'Training load below baseline (ACWR)'
            : 'Active load below baseline (ACWR)'
          : isTrainingLow
            ? 'Carga de entreno por debajo de tu base (ACWR)'
            : 'Carga activa por debajo de tu base (ACWR)',
        summary: en
          ? isTrainingLow
            ? `Training ACWR at ${ratio} (< 0.8), deload phase or lower stimulus.${deloadNote}`
            : `Activity ACWR at ${ratio} (< 0.8), deload phase or lower stimulus.${deloadNote}`
          : isTrainingLow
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
        title: en ? 'Deload week detected' : 'Semana de descarga detectada',
        summary: en
          ? `Week of ${dw.weekStartIso} with a marked drop in sets (${dw.effectiveSets}).`
          : `Semana del ${dw.weekStartIso} con bajada marcada de series (${dw.effectiveSets}).`,
        metricLabels: ['effectiveSets'],
        value: dw.effectiveSets,
        baseline: null,
        unit: en ? 'sets' : 'series',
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
      title: en ? 'Accumulated sleep debt (7 days)' : 'Deuda acumulada de sueño (7 días)',
      summary: en
        ? `${debt7d} min accumulated below your ${sleepAutonomic.kpis.goalMinutes} min/night target.`
        : `${debt7d} min acumulados por debajo de tu objetivo de ${sleepAutonomic.kpis.goalMinutes} min/noche.`,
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
      reasons.push(
        en
          ? `bedtime spread ±${bedtimeStd} min`
          : `desviación al acostarse de ±${bedtimeStd} min`
      );
    }
    if (weekendDelta !== null && Math.abs(weekendDelta) >= 75) {
      reasons.push(
        en
          ? `weekend vs weekday shift ${weekendDelta > 0 ? `+${weekendDelta}` : weekendDelta} min`
          : `diferencia fin de semana vs entre semana de ${weekendDelta > 0 ? `+${weekendDelta}` : weekendDelta} min`
      );
    }
    let circScore = 68;
    if (input.period === 'day') {
      if (todayBedtimeDiffMin !== null && todayBedtimeDiffMin >= 60 && todayBedtimeClock) {
        circScore = 72;
        reasons.push(
          en
            ? `last night at ${todayBedtimeClock} (+${todayBedtimeDiffMin} min vs recent avg${prev6AvgBedtimeClock ? ` of ${prev6AvgBedtimeClock}` : ''})`
            : `anoche a las ${todayBedtimeClock} (+${todayBedtimeDiffMin} min sobre tu media reciente${prev6AvgBedtimeClock ? ` de ${prev6AvgBedtimeClock}` : ''})`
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
      title: en ? 'Irregular sleep schedule' : 'Irregularidad horaria de sueño',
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
      title: en
        ? 'Repeated pre-workout impact on sleep'
        : 'Impacto repetido del pre-entreno en el sueño',
      summary: top.interpretation,
      metricLabels: ['preWorkout', 'sleepMinutes', 'sleepTiming'],
      value: top.delta,
      baseline: 0,
      unit: top.unit,
      confidence: 'alta',
      score: 74,
    });
  }

  return { maxAcwr };
}
