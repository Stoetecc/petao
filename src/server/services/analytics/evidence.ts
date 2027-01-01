import type { AppLocale } from '../../../shared/i18n.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachBodyPerimetersSummaryDTO,
  CoachCardioPeriodSummaryDTO,
  CoachCheckinSummaryDTO,
  CoachClimbingPeriodSummaryDTO,
  CoachConditionedComparisonDTO,
  CoachCorrelationDTO,
  CoachEvidenceCatalogDTO,
  CoachEvidenceItemDTO,
  CoachInteractionMatrix2x2DTO,
  CoachMuscleVolumeCurveDTO,
  CoachPartialCorrelationDTO,
  CoachPeriod,
  CoachPostPeriodWakeupDTO,
  CoachSessionQualityDTO,
  CoachSignalDTO,
} from '../../../shared/types.js';

function pushEvidence(
  items: CoachEvidenceItemDTO[],
  byId: Record<string, CoachEvidenceItemDTO>,
  item: CoachEvidenceItemDTO
): void {
  if (byId[item.id]) return;
  items.push(item);
  byId[item.id] = item;
}

export function buildEvidenceCatalog(params: {
  period: CoachPeriod;
  rangeEnd: string;
  todayIso?: string;
  signals: CoachSignalDTO[];
  correlations: CoachCorrelationDTO[];
  conditioned: CoachConditionedComparisonDTO[];
  partialCorrelations: CoachPartialCorrelationDTO[];
  interactionMatrices?: CoachInteractionMatrix2x2DTO[];
  muscleVolumeCurves: CoachMuscleVolumeCurveDTO[];
  exerciseTrends: CoachAnalyticsResponseDTO['presets']['strengthVolume']['exerciseTrends'];
  climbingSummary?: CoachClimbingPeriodSummaryDTO | null;
  cardioSummary?: CoachCardioPeriodSummaryDTO | null;
  bodyKpis: CoachAnalyticsResponseDTO['presets']['bodyEnergy']['kpis'];
  bodyPerimeters: CoachBodyPerimetersSummaryDTO;
  sessionQuality: CoachSessionQualityDTO;
  assimilationSeries: CoachAnalyticsResponseDTO['presets']['assimilation']['series'];
  postPeriodWakeup?: CoachPostPeriodWakeupDTO | null;
  checkinsSummary?: CoachCheckinSummaryDTO | null;
  locale?: AppLocale;
}): CoachEvidenceCatalogDTO {
  const en = params.locale === 'en';
  const items: CoachEvidenceItemDTO[] = [];
  const byId: Record<string, CoachEvidenceItemDTO> = {};

  for (const s of params.signals) {
    pushEvidence(items, byId, {
      id: `sig:${s.id}`,
      kind: 'signal',
      domain: s.preset,
      title: s.title,
      summary: s.summary,
      metrics: {
        value: s.value,
        baseline: s.baseline,
        score: s.score,
      },
      unit: s.unit,
      direction: s.direction,
      confidence: s.confidence,
    });
  }

  for (const c of params.correlations) {
    pushEvidence(items, byId, {
      id: `corr:${c.id}`,
      kind: 'correlation',
      domain: `${c.domainA} → ${c.domainB}`,
      title: c.label,
      summary: en
        ? `Spearman rho=${c.rho} (n=${c.n}, coverage=${Math.round(c.coverage * 100)}%).`
        : `Spearman rho=${c.rho} (n=${c.n}, cobertura=${Math.round(c.coverage * 100)}%).`,
      metrics: {
        rho: c.rho,
        lagDays: c.lagDays,
      },
      direction: c.direction === 'positive' ? 'up' : 'down',
      n: c.n,
      coverage: c.coverage,
      confidence: c.coverage >= 0.8 && c.n >= 25 ? 'alta' : 'media',
    });
  }

  for (const cond of params.conditioned) {
    if (!cond.highlight) continue;
    pushEvidence(items, byId, {
      id: `cond:${cond.id}`,
      kind: 'correlation',
      domain: cond.preset,
      title: cond.title,
      summary: cond.interpretation,
      metrics: {
        meanA: cond.meanA,
        meanB: cond.meanB,
        delta: cond.delta,
        deltaPct: cond.deltaPct,
        nA: cond.nA,
        nB: cond.nB,
      },
      unit: cond.unit,
      direction: cond.delta > 0 ? 'up' : cond.delta < 0 ? 'down' : 'neutral',
      n: cond.nA + cond.nB,
      confidence: Math.min(cond.nA, cond.nB) >= 8 ? 'alta' : 'media',
    });
  }

  for (const pc of params.partialCorrelations) {
    pushEvidence(items, byId, {
      id: `pcorr:${pc.id}`,
      kind: 'partial_correlation',
      domain: `${pc.domainA} → ${pc.domainB}`,
      title: pc.label,
      summary: pc.interpretation,
      metrics: {
        partialRho: pc.partialRho,
        rawRho: pc.rawRho,
        lagDays: pc.lagDays,
        controlMetric: pc.controlMetric,
      },
      direction: pc.direction === 'positive' ? 'up' : 'down',
      n: pc.n,
      coverage: pc.coverage,
      confidence: pc.coverage >= 0.8 && pc.n >= 25 ? 'alta' : 'media',
    });
  }

  // Las matrices 2×2 se podan del catálogo de evidencias para evitar sobreinterpretación LLM.

  for (const curve of params.muscleVolumeCurves) {
    pushEvidence(items, byId, {
      id: `mrv:${curve.muscleGroup}`,
      kind: 'muscle_volume',
      domain: en ? 'training' : 'entrenamiento',
      title: en ? `Weekly volume for ${curve.label}` : `Volumen semanal de ${curve.label}`,
      summary: curve.interpretation,
      metrics: {
        currentWeeklySets: curve.currentWeeklySets,
        directAvgWeeklySets: curve.directAvgWeeklySets,
        indirectAvgWeeklySets: curve.indirectAvgWeeklySets,
        totalAvgWeeklySets: curve.totalAvgWeeklySets,
        sweetSpotMinSets: curve.sweetSpotMinSets,
        sweetSpotMaxSets: curve.sweetSpotMaxSets,
        status: curve.status,
      },
      unit: en ? 'sets/wk' : 'series/sem',
      direction:
        curve.status === 'sobre_volumen'
          ? 'up'
          : curve.status === 'infra_estimulo'
            ? 'down'
            : 'neutral',
      n: curve.weeksEvaluated,
      confidence: curve.weeksEvaluated >= 6 ? 'alta' : curve.weeksEvaluated >= 3 ? 'media' : 'baja',
    });
  }

  for (const ex of params.exerciseTrends) {
    pushEvidence(items, byId, {
      id: `ex:${ex.key}`,
      kind: 'exercise',
      domain: en ? 'training' : 'entrenamiento',
      title: `${ex.name}${ex.equipment ? ` (${ex.equipment})` : ''}`,
      summary: en
        ? `${ex.trend}: ${ex.startValue ?? '—'} → ${ex.latestValue ?? '—'} ${ex.unitLabel} across ${ex.sessionsCount} sessions.`
        : `${ex.trend}: ${ex.startValue ?? '—'} → ${ex.latestValue ?? '—'} ${ex.unitLabel} en ${ex.sessionsCount} sesiones.`,
      metrics: {
        startValue: ex.startValue,
        latestValue: ex.latestValue,
        bestValue: ex.bestValue,
        deltaValue: ex.deltaValue,
        deltaPct: ex.deltaPct,
        prCount: ex.prCount,
      },
      unit: ex.unitLabel,
      direction:
        ex.trend === 'progresando' ? 'up' : ex.trend === 'retroceso' ? 'down' : 'neutral',
      n: ex.sessionsCount,
      confidence: ex.sessionsCount >= 4 ? 'alta' : 'media',
    });
  }

  if (params.climbingSummary) {
    const cl = params.climbingSummary;
    if (cl.sessionsCount > 0) {
      pushEvidence(items, byId, {
        id: 'climb:summary',
        kind: 'exercise',
        domain: en ? 'climbing' : 'escalada',
        title: en ? 'Indoor climbing in period' : 'Escalada indoor en el periodo',
        summary: [
          en ? `${cl.sessionsCount} sessions (${cl.totalMinutes} min)` : `${cl.sessionsCount} sesiones (${cl.totalMinutes} min)`,
          cl.totalRoutes > 0
            ? en
              ? `${cl.completedRoutes}/${cl.totalRoutes} routes sent${cl.sendRatePct != null ? ` (${cl.sendRatePct}%)` : ''}`
              : `${cl.completedRoutes}/${cl.totalRoutes} rutas encadenadas${cl.sendRatePct != null ? ` (${cl.sendRatePct}%)` : ''}`
            : null,
          cl.bestGradeLabel ? (en ? `max grade ${cl.bestGradeLabel}` : `grado máx. ${cl.bestGradeLabel}`) : null,
          cl.flashRatePct != null ? `flash ${cl.flashRatePct}%` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        metrics: {
          sessionsCount: cl.sessionsCount,
          totalMinutes: cl.totalMinutes,
          totalRoutes: cl.totalRoutes,
          completedRoutes: cl.completedRoutes,
          sendRatePct: cl.sendRatePct,
          avgAttemptsPerSend: cl.avgAttemptsPerSend,
          flashCount: cl.flashCount,
          flashRatePct: cl.flashRatePct,
          attemptsFlash: cl.attempts.flash,
          attemptsTwoToThree: cl.attempts.twoToThree,
          attemptsFourPlus: cl.attempts.fourPlus,
          attemptsProjects: cl.attempts.projects,
          bestGradeLabel: cl.bestGradeLabel,
          prCount: cl.prCount,
        },
        unit: 'rutas',
        direction: cl.prCount > 0 ? 'up' : 'neutral',
        n: cl.sessionsCount,
        confidence: 'alta',
      });
    }

    for (const item of cl.interference) {
      if (item.verdict !== 'interferencia' && item.verdict !== 'sinergia') continue;
      const totalN = item.withN + item.withoutN;
      pushEvidence(items, byId, {
        id: `climb:interference:${item.id}`,
        kind: 'correlation',
        domain: 'escalada',
        title: item.title,
        summary: item.interpretation,
        metrics: {
          verdict: item.verdict,
          withMean: item.withMean,
          withoutMean: item.withoutMean,
          delta: item.delta,
          withN: item.withN,
          withoutN: item.withoutN,
          within48hMean: item.within48hMean,
          within48hN: item.within48hN,
          from48to72hMean: item.from48to72hMean,
          from48to72hN: item.from48to72hN,
        },
        unit: item.unit,
        direction: item.verdict === 'sinergia' ? 'up' : 'down',
        n: totalN,
        confidence: totalN >= 10 ? 'alta' : 'media',
      });
    }
  }

  if (params.cardioSummary && params.cardioSummary.sessionsCount > 0) {
    const cs = params.cardioSummary;
    pushEvidence(items, byId, {
      id: 'cardio:summary',
      kind: 'session_quality',
      domain: 'cardio',
      title: en ? 'Cardio & GPS routes in period' : 'Cardio y rutas GPS del periodo',
      summary: en
        ? `${cs.sessionsCount} ${cs.sessionsCount === 1 ? 'session' : 'sessions'}${cs.totalDistanceKm > 0 ? ` · ${cs.totalDistanceKm} km` : ''}${cs.totalElevationGainMeters > 0 ? ` · +${cs.totalElevationGainMeters} m` : ''}${cs.avgHrBpm != null ? ` · Avg HR ${cs.avgHrBpm} bpm` : ''}${cs.avgCardiacDriftPct != null ? ` · drift ${cs.avgCardiacDriftPct}%` : ''}.`
        : `${cs.sessionsCount} ${cs.sessionsCount === 1 ? 'sesión' : 'sesiones'}${cs.totalDistanceKm > 0 ? ` · ${cs.totalDistanceKm} km` : ''}${cs.totalElevationGainMeters > 0 ? ` · +${cs.totalElevationGainMeters} m` : ''}${cs.avgHrBpm != null ? ` · FC media ${cs.avgHrBpm} bpm` : ''}${cs.avgCardiacDriftPct != null ? ` · deriva ${cs.avgCardiacDriftPct}%` : ''}.`,
      metrics: {
        sessionsCount: cs.sessionsCount,
        totalDistanceKm: cs.totalDistanceKm,
        totalElevationGainMeters: cs.totalElevationGainMeters,
        totalAerobicLoadScore: cs.totalAerobicLoadScore,
        avgHrBpm: cs.avgHrBpm,
        avgCardiacDriftPct: cs.avgCardiacDriftPct,
        aerobicEfficiencyMetersPerBeat: cs.aerobicEfficiencyMetersPerBeat,
        gpsSessionsCount: cs.gpsSessionsCount,
      },
      unit: 'km',
      direction:
        cs.prevDistanceKm != null && cs.prevDistanceKm > 0
          ? cs.totalDistanceKm > cs.prevDistanceKm
            ? 'up'
            : cs.totalDistanceKm < cs.prevDistanceKm
              ? 'down'
              : 'neutral'
          : 'neutral',
      n: cs.sessionsCount,
      confidence: cs.sessionsCount >= 3 ? 'alta' : 'media',
    });
  }

  if (params.bodyKpis.emaWeightKg !== null) {
    pushEvidence(items, byId, {
      id: 'body:weight_ema',
      kind: 'body',
      domain: en ? 'body_composition' : 'composicion',
      title: en ? 'Weight trend (EMA)' : 'Tendencia de peso (EMA)',
      summary: en
        ? `EMA weight ${params.bodyKpis.emaWeightKg} kg${params.bodyKpis.weeklyRateKg != null ? ` (${params.bodyKpis.weeklyRateKg > 0 ? `+${params.bodyKpis.weeklyRateKg}` : params.bodyKpis.weeklyRateKg} kg/wk)` : ''}.`
        : `Peso EMA ${params.bodyKpis.emaWeightKg} kg${params.bodyKpis.weeklyRateKg != null ? ` (${params.bodyKpis.weeklyRateKg > 0 ? `+${params.bodyKpis.weeklyRateKg}` : params.bodyKpis.weeklyRateKg} kg/sem)` : ''}.`,
      metrics: {
        latestWeightKg: params.bodyKpis.latestWeightKg,
        emaWeightKg: params.bodyKpis.emaWeightKg,
        weeklyRateKg: params.bodyKpis.weeklyRateKg,
        goalWeightKg: params.bodyKpis.goalWeightKg,
      },
      unit: 'kg',
      direction:
        params.bodyKpis.weeklyRateKg == null
          ? 'neutral'
          : params.bodyKpis.weeklyRateKg > 0
            ? 'up'
            : params.bodyKpis.weeklyRateKg < 0
              ? 'down'
              : 'neutral',
      confidence: 'alta',
      dateIso: params.bodyKpis.latestDateIso,
    });
  }

  const bp = params.bodyPerimeters;
  if (
    bp.waistCm !== null ||
    bp.chestCm !== null ||
    bp.hipCm !== null ||
    bp.armCm !== null ||
    bp.thighCm !== null ||
    bp.muscleMassKg !== null
  ) {
    pushEvidence(items, byId, {
      id: 'body:perimeters',
      kind: 'body',
      domain: en ? 'body_composition' : 'composicion',
      title: en ? 'Perimeters & muscle mass' : 'Perímetros y masa muscular',
      summary: [
        bp.waistCm != null ? `${en ? 'Waist' : 'Cintura'} ${bp.waistCm} cm` : null,
        bp.muscleMassKg != null ? `${en ? 'Muscle mass' : 'Masa muscular'} ${bp.muscleMassKg} kg` : null,
        bp.armCm != null ? `${en ? 'Arm' : 'Brazo'} ${bp.armCm} cm` : null,
        bp.thighCm != null ? `${en ? 'Thigh' : 'Muslo'} ${bp.thighCm} cm` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      metrics: {
        waistCm: bp.waistCm,
        waistDelta30dCm: bp.waistDelta30dCm,
        chestCm: bp.chestCm,
        hipCm: bp.hipCm,
        armCm: bp.armCm,
        thighCm: bp.thighCm,
        muscleMassKg: bp.muscleMassKg,
        muscleMassDelta30dKg: bp.muscleMassDelta30dKg,
      },
      unit: 'cm',
      direction: 'neutral',
      confidence: 'media',
      dateIso: bp.latestDateIso,
    });
  }

  if (bp.implicitEnergyBalanceKcal !== null) {
    const pct = bp.watchUncertaintyPct ?? 15;
    const intakePart =
      bp.implicitIntakeRange != null
        ? en
          ? ` · Implicit intake ${bp.implicitIntakeRange[0]}–${bp.implicitIntakeRange[1]} kcal/day (±${pct}% watch)`
          : ` · Ingesta implícita ${bp.implicitIntakeRange[0]}–${bp.implicitIntakeRange[1]} kcal/día (±${pct}% reloj)`
        : bp.implicitIntakeKcal != null
          ? en
            ? ` · Implicit intake ~${bp.implicitIntakeKcal} kcal/day (±${pct}% watch)`
            : ` · Ingesta implícita ~${bp.implicitIntakeKcal} kcal/día (±${pct}% reloj)`
          : '';
    pushEvidence(items, byId, {
      id: 'body:tdee',
      kind: 'body',
      domain: en ? 'body_composition' : 'composicion',
      title: en ? 'Implicit energy balance' : 'Balance energético implícito',
      summary: en
        ? `Estimated balance ${bp.implicitEnergyBalanceKcal > 0 ? `+${bp.implicitEnergyBalanceKcal}` : bp.implicitEnergyBalanceKcal} kcal/day${intakePart}.`
        : `Balance estimado ${bp.implicitEnergyBalanceKcal > 0 ? `+${bp.implicitEnergyBalanceKcal}` : bp.implicitEnergyBalanceKcal} kcal/día${intakePart}.`,
      metrics: {
        implicitEnergyBalanceKcal: bp.implicitEnergyBalanceKcal,
        implicitIntakeKcal: bp.implicitIntakeKcal,
        watchUncertaintyPct: pct,
      },
      unit: en ? 'kcal/day' : 'kcal/día',
      direction: bp.implicitEnergyBalanceKcal >= 0 ? 'up' : 'down',
      confidence: 'media',
    });
  }

  const sq = params.sessionQuality;
  if (
    sq.avgIntraSetRepDropPct !== null ||
    sq.avgIntraSetRirDrop !== null ||
    sq.avgCardiacEfficiency !== null
  ) {
    pushEvidence(items, byId, {
      id: 'quality:sessions',
      kind: 'session_quality',
      domain: en ? 'training' : 'entrenamiento',
      title: en ? 'Session quality & efficiency (60d)' : 'Calidad y eficiencia de sesión (60d)',
      summary: [
        sq.avgIntraSetRepDropPct != null
          ? en
            ? `Intra-session drop ${sq.avgIntraSetRepDropPct}% reps`
            : `Caída intra-sesión ${sq.avgIntraSetRepDropPct}% reps`
          : null,
        sq.avgCardiacEfficiency != null
          ? en
            ? `HR efficiency ${sq.avgCardiacEfficiency}`
            : `Eficiencia FC ${sq.avgCardiacEfficiency}`
          : null,
        sq.cardiacEfficiencyTrendPct != null
          ? en
            ? `Efficiency trend ${sq.cardiacEfficiencyTrendPct > 0 ? `+${sq.cardiacEfficiencyTrendPct}` : sq.cardiacEfficiencyTrendPct}%`
            : `Tendencia eficiencia ${sq.cardiacEfficiencyTrendPct > 0 ? `+${sq.cardiacEfficiencyTrendPct}` : sq.cardiacEfficiencyTrendPct}%`
          : null,
      ]
        .filter(Boolean)
        .join(' · '),
      metrics: {
        avgIntraSetRepDropPct: sq.avgIntraSetRepDropPct,
        avgIntraSetRirDrop: sq.avgIntraSetRirDrop,
        avgCardiacEfficiency: sq.avgCardiacEfficiency,
        cardiacEfficiencyTrendPct: sq.cardiacEfficiencyTrendPct,
        sessionsWithNotesCount: sq.sessionsWithNotesCount,
      },
      direction:
        sq.cardiacEfficiencyTrendPct == null
          ? 'neutral'
          : sq.cardiacEfficiencyTrendPct >= 0
            ? 'up'
            : 'down',
      confidence: 'media',
    });
  }

  const nonFutureSeries = params.todayIso
    ? params.assimilationSeries.filter((p) => p.dateIso <= params.todayIso!)
    : params.assimilationSeries;
  const dayPoints =
    params.period === 'week'
      ? nonFutureSeries.filter((p) => p.inPeriod)
      : nonFutureSeries.slice(-7);

  for (const p of dayPoints) {
    pushEvidence(items, byId, {
      id: `day:${p.dateIso}`,
      kind: 'day',
      domain: en ? 'daily' : 'diario',
      title: en ? `Log for ${p.dateIso}` : `Registro del ${p.dateIso}`,
      summary: [
        p.hrvMs != null ? `HRV ${p.hrvMs} ms` : null,
        p.rhrBpm != null ? `${en ? 'RHR' : 'FC rep'} ${p.rhrBpm} ${en ? 'bpm' : 'ppm'}` : null,
        p.readinessScore != null ? `Readiness ${p.readinessScore}` : null,
        p.workoutLabel ? `${en ? 'Workout' : 'Entreno'}: ${p.workoutLabel}` : null,
      ]
        .filter(Boolean)
        .join(' · ') || (en ? 'No standout logs' : 'Sin registros destacados'),
      metrics: {
        hrvMs: p.hrvMs,
        rhrBpm: p.rhrBpm,
        activeMinutes: p.activeMinutes,
        effectiveSets: p.effectiveSets,
        loadScore: p.loadScore,
        readinessScore: p.readinessScore,
      },
      direction: 'neutral',
      confidence: p.hrvMs != null || p.rhrBpm != null ? 'alta' : 'baja',
      dateIso: p.dateIso,
    });
  }

  if (params.postPeriodWakeup) {
    const w = params.postPeriodWakeup;
    const h = Math.floor(w.sleepMinutes / 60);
    const m = w.sleepMinutes % 60;
    const deltaSign = w.deltaGoalMin >= 0 ? `+${w.deltaGoalMin}` : `${w.deltaGoalMin}`;
    pushEvidence(items, byId, {
      id: `wakeup:${w.dateIso}`,
      kind: 'day',
      domain: en ? 'wake-up' : 'despertar',
      title: en ? `Post-period wake-up (${w.dateIso})` : `Despertar post-periodo (${w.dateIso})`,
      summary: [
        en
          ? `Sleep ${h}h ${m}min (${w.sleepMinutes} min, ${deltaSign} min vs goal)`
          : `Sueño ${h}h ${m}min (${w.sleepMinutes} min, ${deltaSign} min vs objetivo)`,
        w.waketimeClock ? `${en ? 'wake' : 'despertar'} ${w.waketimeClock}` : null,
        w.hrvMs != null ? `HRV ${w.hrvMs} ms` : null,
        w.restingHrBpm != null ? `${en ? 'RHR' : 'FC rep'} ${w.restingHrBpm} ${en ? 'bpm' : 'ppm'}` : null,
        w.readiness.score != null ? `Readiness ${w.readiness.score}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      metrics: {
        sleepMinutes: w.sleepMinutes,
        deltaGoalMin: w.deltaGoalMin,
        deepPct: w.deepPct,
        remPct: w.remPct,
        hrvMs: w.hrvMs,
        restingHrBpm: w.restingHrBpm,
        sleepDebt7dMin: w.sleepDebt7dMin,
        readinessScore: w.readiness.score,
      },
      direction: w.deltaGoalMin >= 0 ? 'up' : 'down',
      confidence: 'alta',
      dateIso: w.dateIso,
    });
  }

  if (params.checkinsSummary?.latest) {
    const latest = params.checkinsSummary.latest;
    const cs = params.checkinsSummary;
    pushEvidence(items, byId, {
      id: 'checkin:latest',
      kind: 'checkin',
      domain: en ? 'daily check-in' : 'check-in diario',
      title: `Micro check-in (${latest.dateIso})`,
      summary: [
        latest.energyScore != null ? `${en ? 'Energy' : 'Energía'} ${latest.energyScore}/5` : null,
        latest.stressScore != null ? `${en ? 'Stress' : 'Estrés'} ${latest.stressScore}/5` : null,
        latest.tags.length > 0 ? `${en ? 'Tags' : 'Etiquetas'}: ${latest.tags.join(', ')}` : null,
        cs.avgEnergy7d != null ? `${en ? '7d avg energy' : 'Media energía 7d'}: ${cs.avgEnergy7d}/5` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      metrics: {
        energyScore: latest.energyScore,
        stressScore: latest.stressScore,
        avgEnergy7d: cs.avgEnergy7d,
        avgStress7d: cs.avgStress7d,
        checkinsCount7d: cs.checkinsCount7d,
      },
      direction: 'neutral',
      n: cs.checkinsCount7d,
      confidence: 'alta',
      dateIso: latest.dateIso,
    });
  }

  if (params.checkinsSummary && params.checkinsSummary.activeDiscomforts.length > 0) {
    const ad = params.checkinsSummary.activeDiscomforts;
    const maxSev = Math.max(...ad.map((d) => d.severity));
    pushEvidence(items, byId, {
      id: 'checkin:discomforts',
      kind: 'checkin',
      domain: en ? 'discomforts' : 'molestias',
      title: en ? 'Recent joint/muscle discomfort' : 'Molestias articulares/musculares recientes',
      summary: ad
        .map((d) => `${d.label} (${d.severity}/3, ${d.daysInLast7d}d/7d)`)
        .join(' · '),
      metrics: {
        zonesCount: ad.length,
        maxSeverity: maxSev,
      },
      unit: '/3',
      direction: 'down',
      n: ad.length,
      confidence: 'alta',
      dateIso: ad[0]?.lastDateIso ?? null,
    });
  }

  return {
    version: 2,
    generatedAtIso: params.rangeEnd,
    items,
    byId,
  };
}
