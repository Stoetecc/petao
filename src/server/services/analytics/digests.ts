import type {
  CoachAnalyticsResponseDTO,
  CoachCardioPeriodSummaryDTO,
  CoachClimbingPeriodSummaryDTO,
  CoachConditionedComparisonDTO,
  CoachCorrelationDTO,
  CoachEditorialGuidanceDTO,
  CoachPresetId,
  CoachScope,
  CoachSignalDTO,
} from '../../../shared/types.js';
import {
  isSignalMutedByEditorialGuidance,
  rankSignalsWithEditorialCadence,
} from '../health-coach/editorial-cadence.js';
import type { CoachInput, CoachOpenHypothesisContext } from './health-features.js';

const PRESET_TITLES: Record<CoachPresetId, string> = {
  assimilation: 'Carga × Recuperación (Asimilación)',
  sleep_autonomic: 'Sueño × Sistema Autonómico y Rendimiento',
  strength_volume: 'Progresión de Fuerza, Escalada, Cardio y Volumen Muscular',
  body_energy: 'Composición Corporal y Balance Energético',
  synergies: 'Sinergias y Correlaciones Propias (60–90 días)',
};

const PRESET_METRIC_DOMAINS: Record<CoachPresetId, string[]> = {
  assimilation: ['activeMinutes', 'hrvMs', 'restingHrBpm', 'trainingAcwr', 'effectiveSets'],
  sleep_autonomic: ['sleepMinutes', 'sleepTiming', 'hrvMs', 'preWorkout'],
  strength_volume: ['effectiveSets', 'estimated1RmKg', 'prCount', 'activeMinutes', 'distanceKm', 'cardiacDriftPct'],
  body_energy: ['steps', 'activeCaloriesKcal', 'weightKg', 'weeklyRateKg'],
  synergies: [
    'activeMinutes',
    'hrvMs',
    'restingHrBpm',
    'sleepMinutes',
    'sleepTiming',
    'steps',
    'activeCaloriesKcal',
  ],
};

function compactRecord<T extends object>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

function slimCorrelation(c: CoachCorrelationDTO) {
  return {
    id: c.id,
    label: c.label,
    domainA: c.domainA,
    domainB: c.domainB,
    lagDays: c.lagDays,
    n: c.n,
    coverage: c.coverage,
    rho: c.rho,
  };
}

function slimClimbingSummary(cl: CoachClimbingPeriodSummaryDTO) {
  const pyramid: Record<string, number> = {};
  for (const lvl of cl.pyramid) {
    if (lvl.sends > 0) {
      pyramid[lvl.color] = lvl.sends;
    }
  }
  const monthlyRecent = cl.monthly
    .filter((m) => m.dataLayer !== 'vacio')
    .slice(-3)
    .map((m) =>
      compactRecord({
        monthIso: m.monthIso,
        sessions: m.sessions,
        routes: m.routes > 0 ? m.routes : undefined,
        sends: m.sends > 0 ? m.sends : undefined,
        maxSendLabel: m.maxSendLabel,
      })
    );
  const interference = cl.interference
    .filter((item) => item.verdict !== 'insuficiente')
    .map((item) =>
      compactRecord({
        id: item.id,
        verdict: item.verdict,
        delta: item.delta,
        unit: item.unit,
        withN: item.withN,
        withoutN: item.withoutN,
      })
    );

  return compactRecord({
    sessionsCount: cl.sessionsCount,
    totalMinutes: cl.totalMinutes,
    totalRoutes: cl.totalRoutes,
    completedRoutes: cl.completedRoutes,
    sendRatePct: cl.sendRatePct,
    flashCount: cl.flashCount,
    flashRatePct: cl.flashRatePct,
    prevFlashRatePct: cl.prevFlashRatePct,
    avgAttemptsPerSend: cl.avgAttemptsPerSend,
    bestGradeLabel: cl.bestGradeLabel,
    prevBestGradeLabel: cl.prevBestGradeLabel,
    prCount: cl.prCount,
    ...(Object.keys(pyramid).length > 0 ? { pyramid } : {}),
    ...(cl.totalRoutes > 0 ? { attempts: cl.attempts } : {}),
    ...(monthlyRecent.length > 0 ? { monthlyRecent } : {}),
    ...(interference.length > 0 ? { interference } : {}),
  });
}

function slimCardioSummary(c: CoachCardioPeriodSummaryDTO) {
  return compactRecord({
    sessionsCount: c.sessionsCount,
    prevSessionsCount: c.prevSessionsCount,
    gpsSessionsCount: c.gpsSessionsCount > 0 ? c.gpsSessionsCount : undefined,
    totalMinutes: c.totalMinutes,
    totalDistanceKm: c.totalDistanceKm > 0 ? c.totalDistanceKm : undefined,
    prevDistanceKm: c.prevDistanceKm,
    totalElevationGainMeters:
      c.totalElevationGainMeters > 0 ? c.totalElevationGainMeters : undefined,
    totalAerobicLoadScore: c.totalAerobicLoadScore,
    avgPaceSecPerKm: c.avgPaceSecPerKm,
    avgHrBpm: c.avgHrBpm,
    maxHrBpm: c.maxHrBpm,
    avgCadenceSpm: c.avgCadenceSpm,
    avgCardiacDriftPct: c.avgCardiacDriftPct,
    aerobicEfficiencyMetersPerBeat: c.aerobicEfficiencyMetersPerBeat,
    lowIntensityPct: c.lowIntensityPct,
    highIntensityPct: c.highIntensityPct,
    topPlaces: c.topPlaces.slice(0, 4),
  });
}

function slimCheckinsSummary(cs: CoachAnalyticsResponseDTO['checkinsSummary']) {
  if (!cs) return undefined;
  return compactRecord({
    avgEnergy7d: cs.avgEnergy7d,
    avgStress7d: cs.avgStress7d,
    checkinsCount7d: cs.checkinsCount7d,
    checkinsCountInPeriod: cs.checkinsCountInPeriod,
    latest: cs.latest
      ? compactRecord({
          dateIso: cs.latest.dateIso,
          energyScore: cs.latest.energyScore,
          stressScore: cs.latest.stressScore,
          tags: cs.latest.tags,
          discomforts:
            Object.keys(cs.latest.discomforts).length > 0 ? cs.latest.discomforts : undefined,
          notes: cs.latest.notes,
        })
      : undefined,
    topTags: cs.topTags,
    activeDiscomforts: cs.activeDiscomforts,
  });
}

function slimConditioned(c: CoachConditionedComparisonDTO) {
  return {
    id: c.id,
    title: c.title,
    conditionALabel: c.conditionALabel,
    conditionBLabel: c.conditionBLabel,
    nA: c.nA,
    nB: c.nB,
    meanA: c.meanA,
    meanB: c.meanB,
    delta: c.delta,
    ...(c.deltaPct !== null ? { deltaPct: c.deltaPct } : {}),
    unit: c.unit,
    highlight: c.highlight,
    interpretation: c.interpretation,
  };
}

function slimSignal(s: CoachSignalDTO) {
  return {
    id: s.id,
    preset: s.preset,
    severity: s.severity,
    title: s.title,
    summary: s.summary,
    confidence: s.confidence,
    ...(s.value !== null ? { value: s.value } : {}),
    ...(s.baseline !== null ? { baseline: s.baseline } : {}),
    ...(s.unit !== null ? { unit: s.unit } : {}),
  };
}

function filterHypothesesForPreset(
  preset: CoachPresetId,
  hypotheses: CoachOpenHypothesisContext[] | undefined
): CoachOpenHypothesisContext[] {
  if (!hypotheses || hypotheses.length === 0) return [];
  const allowed = PRESET_METRIC_DOMAINS[preset];
  return hypotheses.filter((h) => {
    if (h.metrics.length === 0) return true;
    const joined = h.metrics.join(' ').toLowerCase();
    return allowed.some((m) => joined.includes(m.toLowerCase()));
  });
}

export interface BuiltLlmDigest {
  scope: CoachScope;
  payload: Record<string, unknown>;
}

export function buildCoachLlmDigest(params: {
  scope: CoachScope;
  input: CoachInput;
  analytics: CoachAnalyticsResponseDTO;
  editorialGuidance?: CoachEditorialGuidanceDTO;
}): BuiltLlmDigest {
  const { scope, input, analytics, editorialGuidance } = params;
  const rankedSignals = rankSignalsWithEditorialCadence(analytics.signals, editorialGuidance);
  const compactEditorialGuidance = editorialGuidance
    ? compactRecord({
        recommendedFocus: editorialGuidance.recommendedFocus,
        focusDirective: editorialGuidance.focusDirective,
        mutedChronicTopics: editorialGuidance.mutedChronicTopics,
        scheduledReminderTopics: editorialGuidance.scheduledReminderTopics,
        acuteBreakoutTopics: editorialGuidance.acuteBreakoutTopics,
        recentHeadlines: editorialGuidance.recentHeadlines,
      })
    : undefined;

  if (scope !== 'overview') {
    const allowedMetrics = PRESET_METRIC_DOMAINS[scope];
    const presetLowCov = input.dataQuality.lowCoverageMetrics.filter((m) =>
      allowedMetrics.includes(m)
    );
    const presetSignals = rankedSignals
      .filter((s) => s.preset === scope)
      .map(slimSignal);
    const openHypotheses = filterHypothesesForPreset(scope, input.openHypotheses);

    const base: Record<string, unknown> = {
      mode: 'preset_digest',
      scope,
      presetTitle: PRESET_TITLES[scope],
      period: input.period,
      rangeStart: input.rangeStart,
      rangeEnd: input.rangeEnd,
      daysCount: input.daysCount,
      ...(presetLowCov.length > 0 ? { lowCoverageMetrics: presetLowCov } : {}),
      signals: presetSignals,
      ...(compactEditorialGuidance ? { editorialGuidance: compactEditorialGuidance } : {}),
      ...(input.postPeriodWakeup
        ? { postPeriodWakeup: compactRecord(input.postPeriodWakeup) }
        : {}),
      ...(openHypotheses.length > 0 ? { openHypotheses } : {}),
    };

    if (scope === 'assimilation') {
      const a = analytics.presets.assimilation;
      const periodPoints = a.series
        .filter((p) => (input.period === 'day' ? true : p.inPeriod))
        .slice(input.period === 'day' ? -7 : 0)
        .map((p) =>
          compactRecord({
            dateIso: p.dateIso,
            activeMinutes: p.activeMinutes,
            effectiveSets: p.effectiveSets || undefined,
            climbingMinutes: p.climbingMinutes || undefined,
            loadScore: p.loadScore || undefined,
            workoutLabel: p.workoutLabel,
            hrvMs: p.hrvMs,
            rhrBpm: p.rhrBpm,
            readinessScore: p.readinessScore,
          })
        );
      return {
        scope,
        payload: {
          ...base,
          readiness: analytics.readiness,
          status: a.status,
          statusSummary: a.statusSummary,
          activityAcwr: a.activityAcwr,
          trainingAcwr: a.trainingAcwr,
          hrvBaseline30d: a.hrvBaseline30d,
          rhrBaseline30d: a.rhrBaseline30d,
          conditioned: a.conditioned.filter((c) => c.highlight).map(slimConditioned),
          recentDays: periodPoints,
          ...(analytics.checkinsSummary
            ? { checkinsSummary: slimCheckinsSummary(analytics.checkinsSummary) }
            : {}),
        },
      };
    }

    if (scope === 'sleep_autonomic') {
      const sa = analytics.presets.sleepAutonomic;
      const periodNights = sa.series
        .filter((p) => (input.period === 'day' ? true : p.inPeriod))
        .slice(input.period === 'day' ? -7 : 0)
        .map((p) =>
          compactRecord({
            dateIso: p.dateIso,
            sleepMinutes: p.sleepMinutes,
            deepPct: p.deepPct,
            remPct: p.remPct,
            debt7dMin: p.debt7dMin,
            bedtimeClock: p.bedtimeClock,
            hrvMs: p.hrvMs,
            preWorkout: p.preWorkout || undefined,
            workoutPrs: p.workoutPrs || undefined,
            workoutAvgRir: p.workoutAvgRir,
          })
        );
      return {
        scope,
        payload: {
          ...base,
          readiness: analytics.readiness,
          kpis: compactRecord(sa.kpis),
          sleepDelta: compactRecord({
            current: input.sleep.durationMin.current,
            previous: input.sleep.durationMin.previous,
            delta: input.sleep.durationMin.delta,
            avg4p: input.sleep.durationMin.avg4p,
          }),
          conditioned: sa.conditioned.filter((c) => c.highlight).map(slimConditioned),
          recentNights: periodNights,
          ...(analytics.checkinsSummary
            ? { checkinsSummary: slimCheckinsSummary(analytics.checkinsSummary) }
            : {}),
        },
      };
    }

    if (scope === 'strength_volume') {
      const sv = analytics.presets.strengthVolume;
      return {
        scope,
        payload: {
          ...base,
          readiness: analytics.readiness,
          kpis: compactRecord(sv.kpis),
          activities: sv.activities,
          muscleGroups: sv.muscleGroups.slice(0, 10),
          exerciseTrends: sv.exerciseTrends.map(({ history: _h, key: _k, ...rest }) =>
            compactRecord(rest)
          ),
          ...(sv.climbing ? { climbing: slimClimbingSummary(sv.climbing) } : {}),
          ...(sv.cardio && sv.cardio.sessionsCount > 0 ? { cardio: slimCardioSummary(sv.cardio) } : {}),
          ...(input.period === 'day' && input.training?.sessions
            ? { sessions: input.training.sessions }
            : {}),
          ...(input.period === 'week' && input.training?.sessionsBrief
            ? { sessionsBrief: input.training.sessionsBrief }
            : {}),
          ...(sv.deloadWeeks.length > 0 ? { deloadWeeks: sv.deloadWeeks } : {}),
        },
      };
    }

    if (scope === 'body_energy') {
      const be = analytics.presets.bodyEnergy;
      const measurements = be.series
        .filter((p) => p.rawWeightKg != null || p.bodyFatPct != null)
        .slice(-8)
        .map((p) =>
          compactRecord({
            dateIso: p.dateIso,
            rawWeightKg: p.rawWeightKg,
            emaWeightKg: p.emaWeightKg,
            bodyFatPct: p.bodyFatPct,
          })
        );
      return {
        scope,
        payload: {
          ...base,
          kpis: compactRecord(be.kpis),
          stepsWeeklyProgress: input.activity.stepsWeeklyProgress,
          recentMeasurements: measurements,
          ...(analytics.v2?.bodyPerimeters ? { bodyPerimeters: analytics.v2.bodyPerimeters } : {}),
        },
      };
    }

    // synergies
    const syn = analytics.presets.synergies;
    return {
      scope,
      payload: {
        ...base,
        windowDays: syn.windowDays,
        correlations: syn.correlations.map(slimCorrelation),
        conditioned: syn.conditioned.filter((c) => c.highlight).map(slimConditioned),
        ...(analytics.v2?.partialCorrelations?.length
          ? { partialCorrelations: analytics.v2.partialCorrelations.slice(0, 6) }
          : {}),
        ...(analytics.checkinsSummary
          ? { checkinsSummary: slimCheckinsSummary(analytics.checkinsSummary) }
          : {}),
      },
    };
  }

  // Overview digest: exception-driven transversal summary
  const sv = analytics.presets.strengthVolume;
  const sa = analytics.presets.sleepAutonomic;
  const assim = analytics.presets.assimilation;
  const be = analytics.presets.bodyEnergy;

  const topSignals = rankedSignals
    .filter((s) => !isSignalMutedByEditorialGuidance(s, editorialGuidance))
    .slice(0, 8)
    .map(slimSignal);
  const signalMetrics = new Set(rankedSignals.flatMap((s) => s.metricLabels));

  const activeCorrelations = analytics.presets.synergies.correlations
    .filter(
      (c) =>
        Math.abs(c.rho) >= 0.35 ||
        signalMetrics.has(c.metricA) ||
        signalMetrics.has(c.metricB)
    )
    .slice(0, 5)
    .map(slimCorrelation);

  const highlightedConditioned = analytics.presets.synergies.conditioned
    .filter((c) => c.highlight)
    .slice(0, 4)
    .map(slimConditioned);

  const hasTrainingInPeriod =
    sv.kpis.workoutsCount > 0 || sv.activities.length > 0 || (input.training?.periodWorkoutsCount ?? 0) > 0;
  const includeExerciseHighlights = input.period !== 'day' || sv.kpis.effectiveSets > 0;
  const exerciseHighlights = includeExerciseHighlights
    ? sv.exerciseTrends
        .filter((e) => (e.trend !== 'estable' && e.trend !== 'bajon_puntual') || e.prCount > 0)
        .slice(0, 6)
        .map(({ history: _h, key: _k, ...rest }) => compactRecord(rest))
    : [];

  const hasBodySignal = analytics.signals.some((s) => s.preset === 'body_energy');
  const includeBodyDerived = input.body.measurementsCount > 0 || hasBodySignal;

  const compactTraining =
    hasTrainingInPeriod || input.training?.lastWorkout
      ? compactRecord({
          workoutsCount: sv.kpis.workoutsCount,
          prevWorkoutsCount: sv.kpis.prevWorkoutsCount,
          effectiveSets: sv.kpis.effectiveSets,
          prevEffectiveSets: sv.kpis.prevEffectiveSets,
          volumeKg: sv.kpis.volumeKg,
          prCount: sv.kpis.prCount,
          avgRir: sv.kpis.avgRir,
          daysSinceLastWorkout: sv.kpis.daysSinceLastWorkout,
          activities: sv.activities,
          ...(sv.climbing ? { climbing: slimClimbingSummary(sv.climbing) } : {}),
          ...(sv.cardio && sv.cardio.sessionsCount > 0 ? { cardio: slimCardioSummary(sv.cardio) } : {}),
          muscleGroups: sv.muscleGroups.filter(
            (m) => m.currentSets > 0 || Math.abs(m.deltaSets) >= 2
          ),
          exerciseHighlights,
          ...(input.period === 'day' && input.training?.sessions
            ? { sessions: input.training.sessions }
            : {}),
          ...(sv.deloadWeeks.length > 0 ? { deloadWeeks: sv.deloadWeeks } : {}),
          ...(sv.kpis.workoutsCount === 0 && input.training?.lastWorkout
            ? { lastWorkout: input.training.lastWorkout }
            : {}),
        })
      : undefined;

  return {
    scope: 'overview',
    payload: {
      mode: 'overview_digest',
      period: input.period,
      rangeStart: input.rangeStart,
      rangeEnd: input.rangeEnd,
      daysCount: input.daysCount,
      goals: compactRecord(input.goals),
      dataQuality: {
        daysWithAnyData: input.dataQuality.daysWithAnyData,
        hasBiometrics: input.dataQuality.daysWithAnyData > 0,
        ...(input.dataQuality.daysWithAnyData > 0 && input.dataQuality.lowCoverageMetrics.length > 0
          ? { lowCoverageMetrics: input.dataQuality.lowCoverageMetrics }
          : {}),
      },
      topSignals,
      ...(compactEditorialGuidance ? { editorialGuidance: compactEditorialGuidance } : {}),
      readiness: analytics.readiness,
      ...(input.dataQuality.daysWithAnyData > 0
        ? {
            recovery: (() => {
              const compactRecMetric = (
                m: CoachInput['recovery']['hrvMs'],
                includeDeltaPct = false
              ) =>
                compactRecord({
                  current: m.current,
                  previous: m.previous,
                  delta: m.delta,
                  ...(includeDeltaPct ? { deltaPct: m.deltaPct } : {}),
                  avg7d: m.avg7d,
                  baseline30d: m.baseline30d,
                  zScore30d: m.zScore30d,
                  flags: m.flags,
                });
              const spo2 = compactRecMetric(input.recovery.spo2AvgPct);
              const resp = compactRecMetric(input.recovery.respiratoryRateBrpm);
              const skinTemp = compactRecMetric(input.recovery.skinTempDeviationC);
              return {
                hrvMs: compactRecMetric(input.recovery.hrvMs, true),
                restingHrBpm: compactRecMetric(input.recovery.restingHrBpm),
                ...(Object.keys(spo2).length > 0 ? { spo2AvgPct: spo2 } : {}),
                ...(Object.keys(resp).length > 0 ? { respiratoryRateBrpm: resp } : {}),
                ...(Object.keys(skinTemp).length > 0 ? { skinTempDeviationC: skinTemp } : {}),
              };
            })(),
          }
        : {}),
      sleep:
        input.period === 'day'
          ? compactRecord({
              durationMin: compactRecord(input.sleep.durationMin),
              deepPct: sa.kpis.deepPct,
              remPct: sa.kpis.remPct,
              awakePct: sa.kpis.awakePct,
              debt7dMin: sa.kpis.debt7dMin,
              deltaGoalMin: input.sleep.avgDeltaGoalMin,
              bedtime: sa.kpis.avgBedtime,
              waketime: sa.kpis.avgWaketime,
              avgBedtime7d: input.sleep.regularity7d.avgBedtime,
              avgWaketime7d: input.sleep.regularity7d.avgWaketime,
              bedtimeStd7dMin: input.sleep.regularity7d.bedtimeStdMin,
              sleepSessions:
                (input.sleep.periodSleepSessions ?? 0) > 1
                  ? input.sleep.periodSleepSessions
                  : undefined,
            })
          : compactRecord({
              durationMin: compactRecord(input.sleep.durationMin),
              deepPct: sa.kpis.deepPct,
              remPct: sa.kpis.remPct,
              awakePct: sa.kpis.awakePct,
              debt7dMin: sa.kpis.debt7dMin,
              avgDeltaGoalMin: input.sleep.avgDeltaGoalMin,
              avgBedtime: sa.kpis.avgBedtime,
              avgWaketime: sa.kpis.avgWaketime,
              bedtimeStdMin: sa.kpis.bedtimeStdMin,
              weekendDeltaMin: sa.kpis.weekendDeltaMin,
              napDays: input.sleep.napDays || undefined,
            }),
      activity: compactRecord({
        steps: compactRecord(input.activity.steps),
        activeMinutes: compactRecord(input.activity.activeMinutes),
        activeCaloriesKcal: compactRecord(input.activity.activeCaloriesKcal),
        totalCaloriesKcal: compactRecord(input.activity.totalCaloriesKcal),
        acwr: assim.activityAcwr,
        trainingAcwr: assim.trainingAcwr.ratio !== null ? assim.trainingAcwr : undefined,
        assimilationStatus: assim.status,
        stepsWeeklyProgress: input.activity.stepsWeeklyProgress,
        stepsWeeklyGoalStreakWeeks: input.activity.stepsWeeklyGoalStreakWeeks || undefined,
        restDays: input.activity.restDays || undefined,
      }),
      body: compactRecord({
        latestWeightKg: be.kpis.latestWeightKg,
        emaWeightKg: be.kpis.emaWeightKg,
        weeklyRateKg: be.kpis.weeklyRateKg,
        goalWeightKg: be.kpis.goalWeightKg,
        latestBodyFatPct: be.kpis.latestBodyFatPct,
        bodyFatDeltaPct: be.kpis.bodyFatDeltaPct,
        measurementsCount: input.body.measurementsCount,
        ...(includeBodyDerived
          ? {
              bmi: be.kpis.bmi,
              leanMassKg: be.kpis.leanMassKg,
              ffmi: be.kpis.ffmi,
            }
          : {}),
      }),
      ...(input.profile?.bmrKcal != null && input.activity.totalCaloriesKcal.current != null
        ? {
            profileRef: {
              bmrKcal: input.profile.bmrKcal,
              estimatedMaxHrBpm: input.profile.estimatedMaxHrBpm,
            },
          }
        : {}),
      ...(compactTraining ? { training: compactTraining } : {}),
      ...(analytics.checkinsSummary
        ? { checkinsSummary: slimCheckinsSummary(analytics.checkinsSummary) }
        : {}),
      ...(activeCorrelations.length > 0 ? { activeCorrelations } : {}),
      ...(highlightedConditioned.length > 0 ? { highlightedConditioned } : {}),
      ...(input.recentDays?.length
        ? { recentDays: input.recentDays.map((d) => compactRecord(d)) }
        : {}),
      ...(input.daysSummary?.length
        ? { daysSummary: input.daysSummary.map((d) => compactRecord(d)) }
        : {}),
      ...(input.weeksSummary?.length
        ? { weeksSummary: input.weeksSummary.map((w) => compactRecord(w)) }
        : {}),
      ...(input.previousDaySummary ? { previousDaySummary: input.previousDaySummary } : {}),
      ...(input.postPeriodWakeup
        ? { postPeriodWakeup: compactRecord(input.postPeriodWakeup) }
        : {}),
      ...(input.hierarchyContext?.length ? { hierarchyContext: input.hierarchyContext } : {}),
      ...(input.openHypotheses?.length ? { openHypotheses: input.openHypotheses } : {}),
    },
  };
}
