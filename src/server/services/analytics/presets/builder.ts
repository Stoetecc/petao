import type { AppLocale } from '../../../../shared/i18n.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachPeriod,
  CoachTrendWindow,
  DailyMusicFeatures,
  FitnessExerciseDTO,
  FitnessRoutineDTO,
  MuscleSubgroup,
  RoutineAuditPreset,
} from '../../../../shared/types.js';
import { classifyWorkoutActivity } from '../../fitness.js';
import { shiftDateIso } from '../../../utils/time.js';
import {
  buildDayFeatureMap,
  computeConditionedComparisons,
  computeMultiLagCorrelations,
  computeTrainingAcwr,
  computeWorkoutLoadScore,
  type DailyCheckinRow,
} from '../correlations.js';
import { buildEvidenceCatalog } from '../evidence.js';
import {
  buildCoachInput,
  getPeriodRange,
  mean,
  round1,
  stdDev,
  summarizeWorkout,
  type BodyMetricRow,
  type CoachGoals,
  type CoachProfileInput,
  type ComputedWorkoutSummary,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../health-features.js';
import { detectCoachSignals } from '../signals.js';
import {
  computeBodyPerimetersAndEnergy,
  computeInteractionMatrices2x2,
  computeMuscleVolumeCurves,
  computePartialCorrelations,
  computeSessionQualitySummary,
} from '../synergies-v2.js';
import {
  buildCheckinsSummary,
  buildPresetDailySeries,
  enumerateDates,
} from './series-and-checkins.js';
import { buildStrengthVolumePreset } from './strength-volume-preset.js';

export function buildCoachPresetsAnalytics(params: {
  period: CoachPeriod;
  rangeStart: string;
  window?: CoachTrendWindow;
  dailyLogs: HealthDailyRow[];
  bodyMetrics: BodyMetricRow[];
  workouts: WorkoutLogRow[];
  climbingHistory?: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  musicByDate?: Map<string, DailyMusicFeatures>;
  tagLabels?: Record<string, string>;
  exercises?: FitnessExerciseDTO[];
  routines?: FitnessRoutineDTO[];
  weeklyWorkoutGoal?: number;
  routineAuditPreset?: RoutineAuditPreset;
  ignoredSubgroups?: ReadonlyArray<MuscleSubgroup>;
  goals: CoachGoals;
  profile?: CoachProfileInput;
  timeZone?: string;
  todayIso?: string;
  locale?: AppLocale;
}): CoachAnalyticsResponseDTO {
  const startedMs = Date.now();
  const locale: AppLocale = params.locale ?? 'es';
  const en = locale === 'en';
  const window: CoachTrendWindow = params.window ?? '30d';
  const windowDays = window === '90d' ? 90 : 30;
  const range = getPeriodRange(params.period, params.rangeStart);
  const isEntirePeriodFuture = Boolean(params.todayIso && range.rangeStart > params.todayIso);
  const maxDataDate =
    params.todayIso && params.todayIso < range.rangeEnd ? params.todayIso : range.rangeEnd;
  const effectiveRangeEnd =
    params.todayIso && range.rangeEnd > params.todayIso && !isEntirePeriodFuture
      ? params.todayIso
      : range.rangeEnd;

  // Base CoachInput (manual workouts feed legacy training section cleanly)
  const baseInput = buildCoachInput({
    period: params.period,
    rangeStart: range.rangeStart,
    dailyLogs: params.dailyLogs,
    bodyMetrics: params.bodyMetrics,
    workouts: params.workouts,
    dailyCheckins: params.dailyCheckins,
    goals: params.goals,
    profile: params.profile,
    todayIso: params.todayIso,
  });

  const sortedLogs = [...params.dailyLogs]
    .filter((r) => r.dateIso <= maxDataDate)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  const dailyByDate = new Map(sortedLogs.map((r) => [r.dateIso, r]));

  const sortedCheckins = [...(params.dailyCheckins ?? [])]
    .filter((c) => c.dateIso <= maxDataDate)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  const checkinByDate = new Map(sortedCheckins.map((c) => [c.dateIso, c]));

  const allWorkouts = [...params.workouts]
    .filter((w) => w.dateIso <= maxDataDate)
    .map((w) => ({
      ...w,
      activityKind:
        w.activityKind ??
        classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name),
    }))
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso) || a.startedAt - b.startedAt || a.id - b.id);

  const summarizedAll = allWorkouts.map(summarizeWorkout);
  const loadWorkouts = summarizedAll.filter(
    (w) =>
      w.activityKind === 'strength' ||
      w.activityKind === 'indoor_climbing' ||
      (w.activityKind === 'other' && w.effectiveSets > 0)
  );
  const workoutsByDate = new Map<string, ComputedWorkoutSummary[]>();
  for (const w of summarizedAll) {
    const arr = workoutsByDate.get(w.raw.dateIso);
    if (arr) arr.push(w);
    else workoutsByDate.set(w.raw.dateIso, [w]);
  }

  // Series date range: at least 30d/90d ending at rangeEnd (and covering full month if period==='month' & >30d)
  const defaultSeriesStart = shiftDateIso(range.rangeEnd, -(windowDays - 1));
  const seriesStartIso =
    params.period === 'month' && range.rangeStart < defaultSeriesStart
      ? range.rangeStart
      : defaultSeriesStart;
  const seriesDates = enumerateDates(seriesStartIso, range.rangeEnd);

  // 30d HRV & RHR baselines (mean + stdDev for ±1σ band)
  // En vista diaria excluimos effectiveRangeEnd para no auto-contaminar la base previa (igual que zScore).
  const baseline30Start =
    params.period === 'day'
      ? shiftDateIso(effectiveRangeEnd, -30)
      : shiftDateIso(effectiveRangeEnd, -29);
  const logs30d = isEntirePeriodFuture
    ? []
    : sortedLogs.filter((r) =>
        params.period === 'day'
          ? r.dateIso >= baseline30Start && r.dateIso < effectiveRangeEnd
          : r.dateIso >= baseline30Start && r.dateIso <= effectiveRangeEnd
      );
  const hrv30Vals = logs30d.map((r) => r.hrvMs).filter((v): v is number => v !== null);
  const rhr30Vals = logs30d.map((r) => r.restingHrBpm).filter((v): v is number => v !== null);

  const hrvMean30 = mean(hrv30Vals);
  const hrvStd30 = stdDev(hrv30Vals);
  const rhrMean30 = mean(rhr30Vals);
  const rhrStd30 = stdDev(rhr30Vals);

  // Training ACWR (7d loadScore vs 28d weekly loadScore, with cold-start protection)
  const trainingAcwrEntries = isEntirePeriodFuture
    ? []
    : loadWorkouts
        .filter((w) => w.raw.dateIso <= effectiveRangeEnd)
        .map((w) => ({
          dateIso: w.raw.dateIso,
          loadScore: computeWorkoutLoadScore(w.raw, w.activityKind),
        }))
        .filter((e) => e.loadScore > 0);
  const earliestLoadDateIso =
    trainingAcwrEntries.length > 0 ? trainingAcwrEntries[0]!.dateIso : null;
  const {
    acute7dLoad,
    chronic28dWeeklyLoad,
    ratio: trainingAcwrRatio,
  } = isEntirePeriodFuture
    ? { acute7dLoad: null, chronic28dWeeklyLoad: null, ratio: null }
    : computeTrainingAcwr({
        entries: trainingAcwrEntries,
        endDateIso: effectiveRangeEnd,
        earliestLoadDateIso,
      });

  const sortedBody = [...params.bodyMetrics]
    .filter((b) => b.dateIso <= maxDataDate)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  const { assimilationSeries, sleepAutonomicSeries, bodyEnergySeries } = buildPresetDailySeries({
    seriesStartIso,
    seriesDates,
    rangeStart: range.rangeStart,
    rangeEnd: range.rangeEnd,
    todayIso: params.todayIso,
    sortedLogs,
    dailyByDate,
    checkinByDate,
    workoutsByDate,
    sortedBody,
    goals: params.goals,
    bmrKcal: baseInput.profile?.bmrKcal ?? null,
  });

  // Reutilizar un único DayFeatureMap (90d) entre correlaciones, comparaciones, parciales y matrices 2x2
  const dayMap90d = buildDayFeatureMap({
    dailyLogs: sortedLogs,
    workouts: allWorkouts,
    dailyCheckins: sortedCheckins,
    musicByDate: params.musicByDate,
    startIso: shiftDateIso(maxDataDate, -89),
    endIso: maxDataDate,
    timeZone: params.timeZone,
    sleepGoalMinutes: params.goals.sleepMinutes,
  });

  // Conditioned comparisons & multi-lag correlations (90d window)
  const correlations = computeMultiLagCorrelations({
    dailyLogs: sortedLogs,
    workouts: allWorkouts,
    dailyCheckins: sortedCheckins,
    musicByDate: params.musicByDate,
    rangeEnd: maxDataDate,
    windowDays: 90,
    timeZone: params.timeZone,
    sleepGoalMinutes: params.goals.sleepMinutes,
    precomputedDayMap: dayMap90d,
    locale,
  });
  const conditioned = computeConditionedComparisons({
    dailyLogs: sortedLogs,
    workouts: allWorkouts,
    dailyCheckins: sortedCheckins,
    musicByDate: params.musicByDate,
    tagLabels: params.tagLabels,
    goals: params.goals,
    rangeEnd: maxDataDate,
    windowDays: 90,
    timeZone: params.timeZone,
    precomputedDayMap: dayMap90d,
    locale,
  });

  // Assimilation status
  const leadAcwr = trainingAcwrRatio ?? baseInput.activity.acwr.ratio;
  const hrvZ = baseInput.recovery.hrvMs.zScore30d;
  const rhrZ = baseInput.recovery.restingHrBpm.zScore30d;
  let assimilationStatus: CoachAnalyticsResponseDTO['presets']['assimilation']['status'] =
    'sin_datos';
  let assimilationSummary = en
    ? 'Not enough recent data to evaluate load assimilation.'
    : 'Sin suficientes datos recientes para evaluar la asimilación de carga.';

  if (baseInput.readiness.score !== null || leadAcwr !== null) {
    if ((leadAcwr !== null && leadAcwr > 1.3) && ((hrvZ !== null && hrvZ <= -1) || (rhrZ !== null && rhrZ >= 1) || (baseInput.readiness.score ?? 100) < 50)) {
      assimilationStatus = 'fatiga_acumulada';
      assimilationSummary = en
        ? 'High acute load paired with autonomic drop; prioritize recovery.'
        : 'Carga aguda elevada acompañada de caída autonómica; conviene priorizar recuperación.';
    } else if (leadAcwr !== null && leadAcwr > 1.3) {
      assimilationStatus = 'carga_alta_asimilada';
      assimilationSummary = en
        ? 'Load spike above your 4-week baseline, currently tolerated autonomically.'
        : 'Pico de carga respecto a tu base de 4 semanas, por ahora tolerado a nivel autonómico.';
    } else if (leadAcwr !== null && leadAcwr < 0.8) {
      assimilationStatus = 'descarga';
      assimilationSummary = en
        ? 'Acute volume below your chronic baseline (deload phase or lower activity).'
        : 'Volumen agudo por debajo de tu línea base crónica (fase de descarga o menor actividad).';
    } else {
      assimilationStatus = 'asimilando';
      assimilationSummary = en
        ? 'Stable balance between training/activity stimulus and autonomic response.'
        : 'Equilibrio estable entre estímulo de entrenamiento/actividad y respuesta autonómica.';
    }
  }

  const assimilationBlock: CoachAnalyticsResponseDTO['presets']['assimilation'] = {
    status: assimilationStatus,
    statusSummary: assimilationSummary,
    activityAcwr: baseInput.activity.acwr,
    trainingAcwr: {
      acute7dLoad,
      chronic28dWeeklyLoad,
      ratio: trainingAcwrRatio,
    },
    hrvBaseline30d: {
      mean: hrvMean30 !== null ? round1(hrvMean30) : null,
      std: hrvStd30 !== null ? round1(hrvStd30) : null,
      bandLow: hrvMean30 !== null && hrvStd30 !== null ? round1(Math.max(0, hrvMean30 - hrvStd30)) : null,
      bandHigh: hrvMean30 !== null && hrvStd30 !== null ? round1(hrvMean30 + hrvStd30) : null,
      current: baseInput.recovery.hrvMs.current,
      avg7d: baseInput.recovery.hrvMs.avg7d,
      zScore: baseInput.recovery.hrvMs.zScore30d,
    },
    rhrBaseline30d: {
      mean: rhrMean30 !== null ? round1(rhrMean30) : null,
      std: rhrStd30 !== null ? round1(rhrStd30) : null,
      bandLow: rhrMean30 !== null && rhrStd30 !== null ? round1(Math.max(20, rhrMean30 - rhrStd30)) : null,
      bandHigh: rhrMean30 !== null && rhrStd30 !== null ? round1(rhrMean30 + rhrStd30) : null,
      current: baseInput.recovery.restingHrBpm.current,
      avg7d: baseInput.recovery.restingHrBpm.avg7d,
      zScore: baseInput.recovery.restingHrBpm.zScore30d,
    },
    series: assimilationSeries,
    conditioned: conditioned.filter((c) => c.preset === 'assimilation'),
  };

  // Preset 2: Sleep & Autonomic
  const periodAllWorkouts = summarizedAll.filter(
    (w) => w.raw.dateIso >= range.rangeStart && w.raw.dateIso <= range.rangeEnd
  );
  const preWorkoutDaysSet = new Set<string>();
  const periodDatesToCheck = new Set<string>([
    ...periodAllWorkouts.map((w) => w.raw.dateIso),
    ...sortedCheckins
      .filter((c) => c.dateIso >= range.rangeStart && c.dateIso <= range.rangeEnd)
      .map((c) => c.dateIso),
  ]);
  for (const dateIso of periodDatesToCheck) {
    const c = checkinByDate.get(dateIso);
    if (c) {
      if (c.tags.includes('pre_workout')) preWorkoutDaysSet.add(dateIso);
    } else if ((workoutsByDate.get(dateIso) ?? []).some((w) => w.raw.preWorkout)) {
      preWorkoutDaysSet.add(dateIso);
    }
  }
  const preWorkoutDays = preWorkoutDaysSet.size;

  const sleepAutonomicBlock: CoachAnalyticsResponseDTO['presets']['sleepAutonomic'] = {
    kpis: {
      avgDurationMin: baseInput.sleep.durationMin.current,
      deltaPrevMin: baseInput.sleep.durationMin.delta,
      goalMinutes: params.goals.sleepMinutes,
      debt7dMin: baseInput.sleep.debt7dMin,
      deepPct: baseInput.sleep.deepPct,
      remPct: baseInput.sleep.remPct,
      awakePct: baseInput.sleep.awakePct,
      avgBedtime: baseInput.sleep.avgBedtime,
      avgWaketime: baseInput.sleep.avgWaketime,
      bedtimeStdMin: baseInput.sleep.bedtimeStdMin,
      weekendDeltaMin: baseInput.sleep.weekendDeltaMin,
      preWorkoutDays,
      respiratoryRateBrpm: baseInput.recovery.respiratoryRateBrpm.current,
      respiratoryRateZ: baseInput.recovery.respiratoryRateBrpm.zScore30d,
      skinTempDeviationC: baseInput.recovery.skinTempDeviationC.current,
      spo2AvgPct: baseInput.recovery.spo2AvgPct.current,
    },
    series: sleepAutonomicSeries,
    conditioned: conditioned.filter((c) => c.preset === 'sleep_autonomic'),
  };

  // Preset 3: Strength, Climbing & Muscle Volume
  const strengthVolumeBlock = buildStrengthVolumePreset({
    period: params.period,
    range,
    windowDays,
    isEntirePeriodFuture,
    maxDataDate,
    effectiveRangeEnd,
    baseInput,
    allWorkouts,
    summarizedAll,
    loadWorkouts,
    periodAllWorkouts,
    sortedCheckins,
    climbingHistory: params.climbingHistory,
    exercises: params.exercises,
    routines: params.routines,
    weeklyWorkoutGoal: params.weeklyWorkoutGoal,
    routineAuditPreset: params.routineAuditPreset,
    ignoredSubgroups: params.ignoredSubgroups,
    timeZone: params.timeZone,
    locale,
  });

  // Preset 4: Body & Energy
  const goalDeltaKg =
    baseInput.body.emaWeightKg !== null && baseInput.body.goalWeightKg !== null
      ? round1(baseInput.body.emaWeightKg - baseInput.body.goalWeightKg)
      : null;

  const bodyEnergyBlock: CoachAnalyticsResponseDTO['presets']['bodyEnergy'] = {
    kpis: {
      latestWeightKg: baseInput.body.latestWeightKg,
      latestDateIso: baseInput.body.latestDateIso,
      emaWeightKg: baseInput.body.emaWeightKg,
      weeklyRateKg: baseInput.body.weeklyRateKg,
      goalWeightKg: baseInput.body.goalWeightKg,
      goalDeltaKg,
      latestBodyFatPct: baseInput.body.latestBodyFatPct,
      bodyFatDeltaPct: baseInput.body.bodyFatDeltaPct,
      bmi: baseInput.body.bmi ?? null,
      leanMassKg: baseInput.body.leanMassKg ?? null,
      ffmi: baseInput.body.ffmi ?? null,
      bmrKcal: baseInput.profile?.bmrKcal ?? null,
      avgActiveCaloriesKcal: baseInput.activity.activeCaloriesKcal.current,
      avgTotalCaloriesKcal: baseInput.activity.totalCaloriesKcal.current,
      stepsWeeklyGoal: baseInput.activity.stepsWeeklyProgress.goalWeeklySteps,
      weekToDateSteps: baseInput.activity.stepsWeeklyProgress.weekToDateSteps,
      stepsPctComplete: baseInput.activity.stepsWeeklyProgress.pctComplete,
      stepsStreakWeeks: baseInput.activity.stepsWeeklyGoalStreakWeeks,
    },
    series: bodyEnergySeries,
  };

  const checkinsSummary = buildCheckinsSummary({
    checkins: sortedCheckins,
    rangeStart: range.rangeStart,
    rangeEnd: effectiveRangeEnd,
    tagLabels: params.tagLabels,
  });

  const signals = detectCoachSignals({
    input: baseInput,
    assimilation: assimilationBlock,
    sleepAutonomic: sleepAutonomicBlock,
    strengthVolume: strengthVolumeBlock,
    bodyEnergy: bodyEnergyBlock,
    conditioned,
    dailyCheckins: sortedCheckins,
    workouts: allWorkouts,
    timeZone: params.timeZone,
    rangeEnd: effectiveRangeEnd,
    tagLabels: params.tagLabels,
    weeklyWorkoutGoal: params.weeklyWorkoutGoal,
    locale,
  });

  const partialCorrelations = computePartialCorrelations({
    dailyLogs: sortedLogs,
    workouts: allWorkouts,
    dailyCheckins: sortedCheckins,
    musicByDate: params.musicByDate,
    rangeEnd: maxDataDate,
    windowDays: 90,
    timeZone: params.timeZone,
    sleepGoalMinutes: params.goals.sleepMinutes,
    precomputedDayMap: dayMap90d,
    locale,
  });
  const interactionMatrices = computeInteractionMatrices2x2({
    dailyLogs: sortedLogs,
    workouts: allWorkouts,
    dailyCheckins: sortedCheckins,
    musicByDate: params.musicByDate,
    goals: params.goals,
    rangeEnd: maxDataDate,
    windowDays: 90,
    timeZone: params.timeZone,
    precomputedDayMap: dayMap90d,
  });
  const muscleVolumeCurves = computeMuscleVolumeCurves({
    workouts: allWorkouts,
    rangeEnd: maxDataDate,
    weeksWindow: 20,
    maxDataDateIso: maxDataDate,
    locale,
  });
  const bodyPerimeters = computeBodyPerimetersAndEnergy({
    bodyMetrics: sortedBody,
    workouts: allWorkouts,
    dailyLogs: sortedLogs,
    todayIso: params.todayIso,
    rangeEnd: maxDataDate,
    emaWeightKg: bodyEnergyBlock.kpis.emaWeightKg,
    weeklyRateKg: bodyEnergyBlock.kpis.weeklyRateKg,
    avgTotalCaloriesKcal: bodyEnergyBlock.kpis.avgTotalCaloriesKcal,
  });
  const sessionQuality = computeSessionQualitySummary({
    workouts: allWorkouts,
    rangeStart: range.rangeStart,
    rangeEnd: maxDataDate,
  });
  const evidenceCatalog = buildEvidenceCatalog({
    period: params.period,
    rangeEnd: range.rangeEnd,
    todayIso: params.todayIso,
    signals,
    correlations,
    conditioned,
    partialCorrelations,
    interactionMatrices,
    muscleVolumeCurves,
    exerciseTrends: strengthVolumeBlock.exerciseTrends,
    climbingSummary: strengthVolumeBlock.climbing,
    cardioSummary: strengthVolumeBlock.cardio,
    bodyKpis: bodyEnergyBlock.kpis,
    bodyPerimeters,
    sessionQuality,
    assimilationSeries,
    postPeriodWakeup: baseInput.postPeriodWakeup ?? null,
    checkinsSummary,
    locale,
  });

  return {
    period: params.period,
    rangeStart: range.rangeStart,
    rangeEnd: range.rangeEnd,
    daysCount: range.daysCount,
    window,
    computedMs: Math.max(1, Date.now() - startedMs),
    readiness: baseInput.readiness,
    postPeriodWakeup: baseInput.postPeriodWakeup ?? null,
    dataQuality: baseInput.dataQuality,
    signals,
    checkinsSummary,
    presets: {
      assimilation: assimilationBlock,
      sleepAutonomic: sleepAutonomicBlock,
      strengthVolume: strengthVolumeBlock,
      bodyEnergy: bodyEnergyBlock,
      synergies: {
        windowDays: 90,
        correlations,
        conditioned,
      },
    },
    v2: {
      partialCorrelations,
      interactionMatrices,
      muscleVolumeCurves,
      bodyPerimeters,
      sessionQuality,
      evidenceCatalog,
    },
  };
}
