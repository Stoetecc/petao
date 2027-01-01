import {
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
} from '../../../../shared/checkins.js';
import { getLocalizedDiscomfortZoneLabel } from '../../../../shared/domain-i18n.js';
import type {
  CoachSignalDTO,
  DiscomfortZoneId,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import type { DailyCheckinRow } from '../correlations.js';
import { findDiscomfortConvergence } from '../exercise-trends.js';
import { round1 } from '../health-features.js';
import type { DetectCoachSignalsParams } from './context.js';

export function appendTrainingAndWellbeingSignals(
  params: DetectCoachSignalsParams,
  signals: CoachSignalDTO[],
  checkinByDate: Map<string, DailyCheckinRow>,
  anchorIso: string | undefined,
  _maxAcwr: number
): void {
  const { input, assimilation, strengthVolume, bodyEnergy } = params;
  const en = params.locale === 'en';
  const hrvZ = assimilation.hrvBaseline30d.zScore;
  const rhrZ = assimilation.rhrBaseline30d.zScore;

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

    const summary = en
      ? isDiscomfort
        ? `Drop of ${
            dropPctVsRef != null
              ? `${Math.abs(dropPctVsRef)}%`
              : `${top.referenceValue ?? top.startValue ?? '—'} → ${top.latestValue ?? '—'} ${top.unitLabel}`
          } alongside discomfort in ${discomfortMatch?.label ?? 'the involved area'}.`
        : `Two consecutive sessions below baseline: ${
            top.referenceValue ?? top.startValue ?? '—'
          } → ${top.latestValue ?? '—'} ${top.unitLabel}${
            dropPctVsRef != null ? ` (${dropPctVsRef}%)` : ''
          }.`
      : isDiscomfort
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
      title: en ? `Regression on ${top.name}` : `Retroceso en ${top.name}`,
      summary,
      metricLabels: ['estimated1RmKg'],
      value: dropPctVsRef ?? top.deltaValue,
      baseline: 0,
      unit: dropPctVsRef != null ? '%' : top.unitLabel,
      confidence: top.sessionsCount >= 4 ? 'alta' : 'media',
      score: isDiscomfort ? 76 : 72,
    });
  }

  const plateaus = strengthVolume.exerciseTrends.filter((e) => {
    if (e.trend !== 'estancado' || e.sessionsCount < 3) return false;
    if (input.period === 'day') {
      const latestDateIso = e.history[e.history.length - 1]?.dateIso ?? null;
      return latestDateIso === anchorDateIso;
    }
    return true;
  });
  if (plateaus.length > 0) {
    const names = plateaus.slice(0, 3).map((e) => `${e.name} (${e.sessionsCount} ses.)`);
    signals.push({
      id: 'exercise_plateau',
      kind: 'exercise_plateau',
      preset: 'strength_volume',
      severity: 'warning',
      direction: 'neutral',
      title: en
        ? plateaus.length === 1
          ? `Plateau on ${plateaus[0]!.name}`
          : `${plateaus.length} plateaued exercises`
        : plateaus.length === 1
          ? `Estancamiento en ${plateaus[0]!.name}`
          : `${plateaus.length} ejercicios estancados`,
      summary: en
        ? `No load increase or PR in >=3 sessions: ${names.join(', ')}.`
        : `Sin subida de carga ni PR en ≥3 sesiones: ${names.join(', ')}.`,
      metricLabels: ['estimated1RmKg'],
      value: plateaus.length,
      baseline: 0,
      unit: en ? 'exercises' : 'ejercicios',
      confidence: 'alta',
      score: 73,
    });
  }

  const progressions = strengthVolume.exerciseTrends.filter((e) => {
    if (e.trend !== 'progresando') return false;
    if (input.period === 'day') {
      const latestDateIso = e.history[e.history.length - 1]?.dateIso ?? null;
      return latestDateIso === anchorDateIso;
    }
    return true;
  });
  if (progressions.length > 0 || strengthVolume.kpis.prCount > 0) {
    const top = progressions[0];
    signals.push({
      id: 'exercise_progression',
      kind: 'exercise_progression',
      preset: 'strength_volume',
      severity: 'positive',
      direction: 'up',
      title: en
        ? strengthVolume.kpis.prCount > 0
          ? `${strengthVolume.kpis.prCount} PR(s) & strength progression`
          : `Solid progression on ${top!.name}`
        : strengthVolume.kpis.prCount > 0
          ? `${strengthVolume.kpis.prCount} PR(s) y progresión de fuerza`
          : `Progresión sólida en ${top!.name}`,
      summary: en
        ? top
          ? `${top.name}: ${top.startValue ?? '—'} → ${top.latestValue ?? '—'} ${top.unitLabel}${top.deltaPct != null ? ` (${top.deltaPct > 0 ? `+${top.deltaPct}` : top.deltaPct}%)` : ''}${progressions.length > 1 ? ` · +${progressions.length - 1} more exercise(s)` : ''}.`
          : `${strengthVolume.kpis.prCount} new personal record(s) in this period.`
        : top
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
  const isIncompleteWeek = input.period === 'week' && elapsedDays < 6;

  const volumeShifts = isIncompleteWeek
    ? []
    : strengthVolume.muscleGroups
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
            Math.abs(m.diff) >= 4 &&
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
      title: en
        ? `Sharp volume shift in ${top.label}`
        : `Cambio brusco de volumen en ${top.label}`,
      summary: en
        ? `${top.currentSets} effective sets vs ${top.avg4wSets} 4-wk avg (${top.diffPct > 0 ? `+${top.diffPct}` : top.diffPct}%).`
        : `${top.currentSets} series efectivas frente a ${top.avg4wSets} de media 4 sem (${top.diffPct > 0 ? `+${top.diffPct}` : top.diffPct}%).`,
      metricLabels: ['effectiveSets'],
      value: top.currentSets,
      baseline: top.avg4wSets,
      unit: en ? 'sets' : 'series',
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
        title: en
          ? priorityAntagonists.length > 0 && audit.climbingSessions28d >= 2
            ? `Uncovered climbing antagonists (${priorityAntagonists.length})`
            : `${audit.untrainedSubgroupsCount} subgroups unstimulated in 28d`
          : priorityAntagonists.length > 0 && audit.climbingSessions28d >= 2
            ? `Antagonistas de escalada sin cubrir (${priorityAntagonists.length})`
            : `${audit.untrainedSubgroupsCount} subgrupos sin estímulo en 28d`,
        summary: en
          ? `Pending focus on ${highlightList.join(', ')}${audit.patches.length > 0 ? ` · ${audit.patches.length} suggested tweak(s) for your routines` : ''}.`
          : `Foco pendiente en ${highlightList.join(', ')}${audit.patches.length > 0 ? ` · ${audit.patches.length} ajuste(s) sugerido(s) en tus rutinas` : ''}.`,
        metricLabels: ['effectiveSets'],
        value: audit.untrainedSubgroupsCount,
        baseline: audit.totalSubgroups,
        unit: en ? 'subgroups' : 'subgrupos',
        confidence: 'alta',
        score: priorityAntagonists.length > 0 && audit.climbingSessions28d >= 2 ? 71 : 61,
      });
    }
  }

  // 7c. Cardio volume shift & high cardiac drift
  const cardio = strengthVolume.cardio;
  if (cardio) {
    if (
      !isIncompleteWeek &&
      cardio.sessionsCount >= 2 &&
      cardio.prevDistanceKm !== null &&
      cardio.prevDistanceKm >= 3
    ) {
      const diffKm = round1(cardio.totalDistanceKm - cardio.prevDistanceKm);
      const diffMin =
        cardio.prevTotalMinutes !== null
          ? Math.round(cardio.totalMinutes - cardio.prevTotalMinutes)
          : null;
      const diffPct = Math.round((diffKm / cardio.prevDistanceKm) * 100);
      const meetsAbsoluteDelta =
        Math.abs(diffKm) >= 8 || (diffMin !== null && Math.abs(diffMin) >= 45);
      if (meetsAbsoluteDelta && Math.abs(diffPct) >= 45) {
        signals.push({
          id: 'cardio_volume_shift',
          kind: 'cardio_volume_shift',
          preset: 'strength_volume',
          severity: diffPct >= 60 ? 'warning' : 'info',
          direction: diffPct > 0 ? 'up' : 'down',
          title: en
            ? diffPct > 0
              ? `Aerobic volume up (${cardio.totalDistanceKm} km)`
              : `Aerobic volume down (${cardio.totalDistanceKm} km)`
            : diffPct > 0
              ? `Subida de volumen aeróbico (${cardio.totalDistanceKm} km)`
              : `Bajada de volumen aeróbico (${cardio.totalDistanceKm} km)`,
          summary: en
            ? `${cardio.totalDistanceKm} km vs ${cardio.prevDistanceKm} km in previous period (${diffPct > 0 ? `+${diffPct}` : diffPct}%).`
            : `${cardio.totalDistanceKm} km frente a ${cardio.prevDistanceKm} km en el periodo previo (${diffPct > 0 ? `+${diffPct}` : diffPct}%).`,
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
        title: en ? 'High cardiac drift in cardio' : 'Deriva cardíaca elevada en cardio',
        summary: en
          ? `Avg drift ${driftVal > 0 ? `+${driftVal}` : driftVal}% across period routes${highDriftCount > 0 ? ` (${highDriftCount} session(s) >10%)` : ''}. Watch hydration, heat or cumulative fatigue.`
          : `Media de deriva ${driftVal > 0 ? `+${driftVal}` : driftVal}% en las rutas del periodo${highDriftCount > 0 ? ` (${highDriftCount} sesión(es) >10%)` : ''}. Vigila hidratación, calor o fatiga acumulada.`,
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
          title: en
            ? 'Weight trend drifting away from goal'
            : 'Ritmo de peso alejándose del objetivo',
          summary: en
            ? `Current EMA ${emaWeightKg} kg (goal ${goalWeightKg} kg) at ${weeklyRateKg > 0 ? `+${weeklyRateKg}` : weeklyRateKg} kg/wk.`
            : `EMA actual ${emaWeightKg} kg (objetivo ${goalWeightKg} kg) con ritmo de ${weeklyRateKg > 0 ? `+${weeklyRateKg}` : weeklyRateKg} kg/sem.`,
          metricLabels: ['weightKg', 'weeklyRateKg'],
          value: weeklyRateKg,
          baseline: 0,
          unit: en ? 'kg/wk' : 'kg/sem',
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
        title: en
          ? 'Rapid weekly EMA weight change'
          : 'Variación semanal rápida de peso EMA',
        summary: en
          ? `EMA weight ${emaWeightKg} kg moving at ${weeklyRateKg > 0 ? `+${weeklyRateKg}` : weeklyRateKg} kg/wk (>1.2% per week).`
          : `Peso EMA ${emaWeightKg} kg con ritmo de ${weeklyRateKg > 0 ? `+${weeklyRateKg}` : weeklyRateKg} kg/sem (>1,2% semanal).`,
        metricLabels: ['weightKg', 'weeklyRateKg'],
        value: weeklyRateKg,
        baseline: 0,
        unit: en ? 'kg/wk' : 'kg/sem',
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
        title: en ? 'Illness tag logged' : 'Etiqueta de enfermedad registrada',
        summary: en
          ? hasIllnessToday
            ? `You logged "Sick" today (${anchorIso})${hasObjectiveStrain ? ' alongside nocturnal/autonomic strain' : ''}. Prioritize rest.`
            : `You logged "Sick" yesterday (${yesterdayIso}). Keep load moderate until you feel recovered.`
          : hasIllnessToday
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
        ([z, st]) =>
          `${en ? getLocalizedDiscomfortZoneLabel(z, 'en').label : DISCOMFORT_ZONE_BY_ID[z].label} (${st.max7d}/3, ${st.daysModOrHigh}d ≥2)`
      );
      signals.push({
        id: 'persistent_discomfort',
        kind: 'persistent_discomfort',
        preset: 'assimilation',
        severity: hasSevere ? 'alert' : 'warning',
        direction: 'down',
        title: en
          ? hasSevere
            ? 'High joint/muscle discomfort'
            : 'Persistent discomfort in last 7 days'
          : hasSevere
            ? 'Molestia articular/muscular alta'
            : 'Molestia persistente en últimos 7 días',
        summary: en
          ? `Affected zones: ${zoneNames.join(', ')}. Adjust volume and intensity on involved muscles.`
          : `Zonas afectadas: ${zoneNames.join(', ')}. Adapta volumen e intensidad en los grupos implicados.`,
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
          title: en
            ? 'Subjective fatigue without biomarker shift'
            : 'Fatiga subjetiva sin reflejo en biomarcadores',
          summary: en
            ? `${strainedDays.length} of the last 3 days with energy <= 2/5 or stress >= 4/5 despite stable HRV and resting HR. Watch central fatigue.`
            : `${strainedDays.length} de los últimos 3 días con energía ≤ 2/5 o estrés ≥ 4/5 pese a HRV y FC reposo estables. Vigila fatiga central.`,
          metricLabels: ['perceivedEnergy', 'perceivedStress'],
          value: strainedDays.length,
          baseline: 0,
          unit: en ? 'days' : 'días',
          confidence: 'alta',
          score: 70,
        });
      }
    }
  }
}
