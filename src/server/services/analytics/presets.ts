import { computeWeightEmaSeries } from '../../../shared/body-metrics.js';
import { buildRollingExerciseTrends } from './exercise-trends.js';
import {
  DEFAULT_TAG_BY_SLUG,
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
  normalizeDiscomfortMap,
} from '../../../shared/checkins.js';
import { MUSCLE_GROUP_LABELS } from '../../../shared/muscle-taxonomy.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachAssimilationSeriesPointDTO,
  CoachBodyEnergySeriesPointDTO,
  CoachCheckinSummaryDTO,
  CoachPeriod,
  CoachSleepAutonomicSeriesPointDTO,
  CoachTrendWindow,
  DailyMusicFeatures,
  DiscomfortSeverity,
  DiscomfortZoneId,
  FitnessExerciseDTO,
  FitnessRoutineDTO,
  MuscleGroup,
  MuscleSubgroup,
  WorkoutActivityKind,
  RoutineAuditPreset,
} from '../../../shared/types.js';
import { classifyWorkoutActivity } from '../fitness.js';
import { computeSubgroupAndRoutineAudit } from '../fitness/routine-optimizer.js';
import { shiftDateIso } from '../../utils/time.js';
import { buildCardioPeriodSummary } from './cardio.js';
import { buildClimbingPeriodSummary } from './climbing.js';
import {
  buildDayFeatureMap,
  computeConditionedComparisons,
  computeMultiLagCorrelations,
  computeTrainingAcwr,
  computeWorkoutLoadScore,
  type DailyCheckinRow,
} from './correlations.js';
import {
  buildCoachInput,
  computeReadinessFromScores,
  computeRobustZScore,
  daysBetweenInclusive,
  extractClockHHMM,
  getPeriodRange,
  mean,
  ROBUST_Z_MIN_SCALE,
  round1,
  round2,
  stdDev,
  summarizeWorkout,
  type BodyMetricRow,
  type CoachGoals,
  type CoachProfileInput,
  type ComputedWorkoutSummary,
  type HealthDailyRow,
  type WorkoutLogRow,
} from './health-features.js';
import { detectCoachSignals } from './signals.js';
import {
  computeBodyPerimetersAndEnergy,
  computeInteractionMatrices2x2,
  computeMuscleVolumeCurves,
  computePartialCorrelations,
  computeSessionQualitySummary,
} from './synergies-v2.js';
import { buildEvidenceCatalog } from './evidence.js';

const MUSCLE_LABELS: Record<MuscleGroup, string> = MUSCLE_GROUP_LABELS;

const ACTIVITY_META: Array<{ kind: WorkoutActivityKind; label: string }> = [
  { kind: 'strength', label: 'Fuerza' },
  { kind: 'indoor_climbing', label: 'Escalada indoor' },
  { kind: 'walking', label: 'Caminata' },
  { kind: 'other', label: 'Otra actividad' },
];

function enumerateDates(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  let cur = startIso;
  while (cur <= endIso) {
    out.push(cur);
    cur = shiftDateIso(cur, 1);
  }
  return out;
}

function buildCheckinsSummary(params: {
  checkins: DailyCheckinRow[];
  rangeStart: string;
  rangeEnd: string;
  tagLabels?: Record<string, string>;
}): CoachCheckinSummaryDTO | null {
  if (params.checkins.length === 0) return null;
  const anchorIso = params.rangeEnd;
  const start7Iso = shiftDateIso(anchorIso, -6);
  const start3Iso = shiftDateIso(anchorIso, -2);

  const hasContent = (c: DailyCheckinRow) =>
    c.energyScore != null ||
    c.stressScore != null ||
    c.tags.length > 0 ||
    Object.keys(c.discomforts).length > 0 ||
    c.notes != null;

  const recent7 = params.checkins.filter(
    (c) => c.dateIso >= start7Iso && c.dateIso <= anchorIso && hasContent(c)
  );
  const inPeriod = params.checkins.filter(
    (c) => c.dateIso >= params.rangeStart && c.dateIso <= anchorIso && hasContent(c)
  );
  const latestRow =
    inPeriod.length > 0
      ? inPeriod[inPeriod.length - 1]!
      : recent7.length > 0
        ? recent7[recent7.length - 1]!
        : null;

  const energies = recent7
    .map((c) => c.energyScore)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const stresses = recent7
    .map((c) => c.stressScore)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const tagCounts = new Map<string, number>();
  for (const c of inPeriod) {
    for (const slug of c.tags) {
      tagCounts.set(slug, (tagCounts.get(slug) ?? 0) + 1);
    }
  }
  const topTags = [...tagCounts.entries()]
    .map(([slug, count]) => ({
      slug,
      label: params.tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug,
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 8);

  const activeMap = new Map<
    DiscomfortZoneId,
    { severity: DiscomfortSeverity; lastDateIso: string; daysInLast7d: number }
  >();
  for (const c of recent7) {
    const isRecent3d = c.dateIso >= start3Iso;
    for (const zoneId of DISCOMFORT_ZONE_IDS) {
      const sev = c.discomforts[zoneId];
      if (!sev) continue;
      const cur = activeMap.get(zoneId);
      if (isRecent3d) {
        if (!cur) {
          activeMap.set(zoneId, { severity: sev, lastDateIso: c.dateIso, daysInLast7d: 1 });
        } else {
          cur.daysInLast7d += 1;
          if (c.dateIso >= cur.lastDateIso) {
            cur.lastDateIso = c.dateIso;
            cur.severity = sev;
          }
        }
      } else if (cur) {
        cur.daysInLast7d += 1;
      }
    }
  }

  // Ensure daysInLast7d counts earlier days in 7d window even if zone first seen on later day
  for (const [zoneId, info] of activeMap.entries()) {
    let cnt = 0;
    for (const c of recent7) {
      if (c.discomforts[zoneId]) cnt += 1;
    }
    info.daysInLast7d = cnt;
  }

  const activeDiscomforts = [...activeMap.entries()]
    .map(([zone, info]) => ({
      zone,
      label: DISCOMFORT_ZONE_BY_ID[zone].label,
      severity: info.severity,
      lastDateIso: info.lastDateIso,
      daysInLast7d: info.daysInLast7d,
    }))
    .sort((a, b) => b.severity - a.severity || b.lastDateIso.localeCompare(a.lastDateIso));

  if (!latestRow && recent7.length === 0 && inPeriod.length === 0) {
    return null;
  }

  return {
    latest: latestRow
      ? {
          dateIso: latestRow.dateIso,
          energyScore: latestRow.energyScore,
          stressScore: latestRow.stressScore,
          tags: latestRow.tags,
          discomforts: latestRow.discomforts,
          notes: latestRow.notes,
          hasAnyData: true,
          updatedAt: null,
        }
      : null,
    avgEnergy7d: energies.length > 0 ? round1(mean(energies)!) : null,
    avgStress7d: stresses.length > 0 ? round1(mean(stresses)!) : null,
    checkinsCount7d: recent7.length,
    checkinsCountInPeriod: inPeriod.length,
    topTags,
    activeDiscomforts,
  };
}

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
}): CoachAnalyticsResponseDTO {
  const startedMs = Date.now();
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
  const baseline30Start = shiftDateIso(effectiveRangeEnd, -29);
  const logs30d = isEntirePeriodFuture
    ? []
    : sortedLogs.filter((r) => r.dateIso >= baseline30Start && r.dateIso <= effectiveRangeEnd);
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

  // Body EMA history across all dates
  const sortedBody = [...params.bodyMetrics]
    .filter((b) => b.dateIso <= maxDataDate)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  const emaSeries = computeWeightEmaSeries(
    sortedBody
      .filter((b) => b.weightKg != null && Number.isFinite(b.weightKg) && b.weightKg > 0)
      .map((b) => ({ dateIso: b.dateIso, weightKg: b.weightKg! })),
    0.2
  );
  const emaByDate = new Map<string, number>(emaSeries.map((e) => [e.dateIso, e.emaWeightKg]));
  const rawWeightByDate = new Map<string, number>();
  const fatByDate = new Map<string, number>();
  for (const b of sortedBody) {
    if (b.weightKg != null && Number.isFinite(b.weightKg)) {
      rawWeightByDate.set(b.dateIso, round1(b.weightKg));
    }
    if (b.bodyFatPct != null && Number.isFinite(b.bodyFatPct)) {
      fatByDate.set(b.dateIso, round1(b.bodyFatPct));
    }
  }

  // Carry last known EMA forward before seriesStartIso
  let lastKnownEma: number | null = null;
  for (const [dIso, val] of emaByDate.entries()) {
    if (dIso < seriesStartIso) lastKnownEma = val;
  }

  // Build daily series for Presets 1, 2, 4
  const assimilationSeries: CoachAssimilationSeriesPointDTO[] = [];
  const sleepAutonomicSeries: CoachSleepAutonomicSeriesPointDTO[] = [];
  const bodyEnergySeries: CoachBodyEnergySeriesPointDTO[] = [];
  const goalHours = round2(params.goals.sleepMinutes / 60);

  for (const dateIso of seriesDates) {
    const inPeriod = dateIso >= range.rangeStart && dateIso <= range.rangeEnd;
    if (params.todayIso && dateIso > params.todayIso) {
      assimilationSeries.push({
        dateIso,
        inPeriod,
        activeMinutes: null,
        effectiveSets: 0,
        climbingMinutes: 0,
        loadScore: 0,
        workoutLabel: null,
        hrvMs: null,
        hrvAvg7d: null,
        rhrBpm: null,
        readinessScore: null,
      });
      sleepAutonomicSeries.push({
        dateIso,
        inPeriod,
        sleepHours: null,
        sleepMinutes: null,
        goalHours,
        deepPct: null,
        remPct: null,
        awakePct: null,
        debt7dMin: null,
        bedtimeClock: null,
        hrvMs: null,
        preWorkout: false,
        workoutPrs: 0,
        workoutAvgRir: null,
        workoutLabel: null,
      });
      bodyEnergySeries.push({
        dateIso,
        inPeriod,
        rawWeightKg: null,
        emaWeightKg: null,
        goalWeightKg: params.goals.weightKg ?? null,
        bodyFatPct: null,
        steps: null,
        activeCaloriesKcal: null,
        totalCaloriesKcal: null,
        bmrKcal: null,
      });
      continue;
    }

    const d = dailyByDate.get(dateIso);
    const dayCheckin = checkinByDate.get(dateIso);
    const dayWs = workoutsByDate.get(dateIso) ?? [];

    let effSets = 0;
    let climbMins = 0;
    let loadScore = 0;
    const loadLabels: string[] = [];
    let legacyPreWorkout = false;
    let workoutPrs = 0;
    const rirs: number[] = [];

    for (const w of dayWs) {
      effSets += w.effectiveSets;
      workoutPrs += w.prCount;
      rirs.push(...w.rirValues);
      if (w.raw.preWorkout) legacyPreWorkout = true;
      if (w.activityKind === 'indoor_climbing') climbMins += w.raw.durationMinutes;
      const wLoad = computeWorkoutLoadScore(w.raw, w.activityKind);
      loadScore += wLoad;
      if (w.activityKind !== 'walking') {
        loadLabels.push(w.raw.name);
      }
    }
    const preWorkout = dayCheckin
      ? dayCheckin.tags.includes('pre_workout')
      : legacyPreWorkout;

    // Rolling 7d HRV + 7d sleep debt + daily readiness point
    const w7Start = shiftDateIso(dateIso, -6);
    const w30Start = shiftDateIso(dateIso, -30);
    const logs7 = sortedLogs.filter((r) => r.dateIso >= w7Start && r.dateIso <= dateIso);
    // Baseline estrictamente previa (excluye dateIso para no sesgar mediana/MAD hacia hoy)
    const logs30 = sortedLogs.filter((r) => r.dateIso >= w30Start && r.dateIso < dateIso);
    const hrv7 = logs7.map((r) => r.hrvMs).filter((v): v is number => v !== null);
    const sleep7 = logs7
      .map((r) => (r.sleepMinutes != null && r.sleepMinutes > 0 ? r.sleepMinutes : null))
      .filter((v): v is number => v !== null);
    const debt7d =
      sleep7.length >= 3
        ? Math.round(
            Math.max(
              0,
              sleep7.reduce((acc, m) => acc + (params.goals.sleepMinutes - m), 0)
            )
          )
        : null;

    const hrvCurrentDay = d?.hrvMs != null ? round1(d.hrvMs) : null;
    const rhrCurrentDay = d?.restingHrBpm != null ? Math.round(d.restingHrBpm) : null;
    const respCurrentDay = d?.respiratoryRateBrpm != null ? round1(d.respiratoryRateBrpm) : null;
    const skinTempDay = d?.skinTempDeviationC != null ? round2(d.skinTempDeviationC) : null;

    const hrvZDay =
      hrvCurrentDay !== null
        ? computeRobustZScore(
            hrvCurrentDay,
            logs30.map((r) => r.hrvMs).filter((v): v is number => v !== null)
          )
        : null;
    const rhrZDay =
      rhrCurrentDay !== null
        ? computeRobustZScore(
            rhrCurrentDay,
            logs30.map((r) => r.restingHrBpm).filter((v): v is number => v !== null),
            ROBUST_Z_MIN_SCALE.rhrBpm
          )
        : null;
    const respZDay =
      respCurrentDay !== null
        ? computeRobustZScore(
            respCurrentDay,
            logs30
              .map((r) => r.respiratoryRateBrpm ?? null)
              .filter((v): v is number => v !== null),
            ROBUST_Z_MIN_SCALE.respiratoryRateBrpm
          )
        : null;
    const hasDayBiometrics =
      d != null &&
      (d.hrvMs != null ||
        d.restingHrBpm != null ||
        (d.sleepMinutes != null && d.sleepMinutes > 0) ||
        d.spo2AvgPct != null ||
        d.respiratoryRateBrpm != null ||
        d.skinTempDeviationC != null);
    const dayReadiness = hasDayBiometrics
      ? computeReadinessFromScores({
          hrvZ: hrvZDay,
          rhrZ: rhrZDay,
          sleepDebt7dMin: debt7d,
          respiratoryZ: respZDay,
          skinTempDeltaC: skinTempDay,
          spo2AvgPct: d?.spo2AvgPct ?? null,
        }).score
      : null;

    assimilationSeries.push({
      dateIso,
      inPeriod,
      activeMinutes: d?.activeMinutes ?? null,
      effectiveSets: effSets,
      climbingMinutes: climbMins,
      loadScore: round1(loadScore),
      workoutLabel: loadLabels.length > 0 ? loadLabels.join(' + ') : null,
      hrvMs: d?.hrvMs != null ? round1(d.hrvMs) : null,
      hrvAvg7d: hrv7.length > 0 ? round1(mean(hrv7)!) : null,
      rhrBpm: d?.restingHrBpm ?? null,
      readinessScore: dayReadiness,
    });

    const sleepMin = d?.sleepMinutes ?? null;
    sleepAutonomicSeries.push({
      dateIso,
      inPeriod,
      sleepHours: sleepMin !== null ? round2(sleepMin / 60) : null,
      sleepMinutes: sleepMin,
      goalHours,
      deepPct:
        sleepMin && sleepMin > 0 && d?.sleepDeepMinutes != null
          ? round1((d.sleepDeepMinutes / sleepMin) * 100)
          : null,
      remPct:
        sleepMin && sleepMin > 0 && d?.sleepRemMinutes != null
          ? round1((d.sleepRemMinutes / sleepMin) * 100)
          : null,
      awakePct:
        sleepMin && sleepMin > 0 && d?.sleepAwakeMinutes != null
          ? round1((d.sleepAwakeMinutes / (sleepMin + d.sleepAwakeMinutes)) * 100)
          : null,
      debt7dMin: debt7d,
      bedtimeClock: extractClockHHMM(d?.sleepStartAt ?? null),
      hrvMs: d?.hrvMs != null ? round1(d.hrvMs) : null,
      preWorkout,
      workoutPrs,
      workoutAvgRir: rirs.length > 0 ? round1(mean(rirs)!) : null,
      workoutLabel: loadLabels.length > 0 ? loadLabels.join(' + ') : null,
    });

    const emaToday = emaByDate.get(dateIso);
    if (emaToday !== undefined) lastKnownEma = emaToday;

    bodyEnergySeries.push({
      dateIso,
      inPeriod,
      rawWeightKg: rawWeightByDate.get(dateIso) ?? null,
      emaWeightKg: lastKnownEma,
      goalWeightKg: params.goals.weightKg ?? null,
      bodyFatPct: fatByDate.get(dateIso) ?? null,
      steps: d?.steps ?? null,
      activeCaloriesKcal: d?.activeCaloriesKcal ?? null,
      totalCaloriesKcal: d?.totalCaloriesKcal ?? null,
      bmrKcal: baseInput.profile?.bmrKcal ?? null,
    });
  }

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
  });

  // Assimilation status
  const leadAcwr = trainingAcwrRatio ?? baseInput.activity.acwr.ratio;
  const hrvZ = baseInput.recovery.hrvMs.zScore30d;
  const rhrZ = baseInput.recovery.restingHrBpm.zScore30d;
  let assimilationStatus: CoachAnalyticsResponseDTO['presets']['assimilation']['status'] =
    'sin_datos';
  let assimilationSummary = 'Sin suficientes datos recientes para evaluar la asimilación de carga.';

  if (baseInput.readiness.score !== null || leadAcwr !== null) {
    if ((leadAcwr !== null && leadAcwr > 1.3) && ((hrvZ !== null && hrvZ <= -1) || (rhrZ !== null && rhrZ >= 1) || (baseInput.readiness.score ?? 100) < 50)) {
      assimilationStatus = 'fatiga_acumulada';
      assimilationSummary = 'Carga aguda elevada acompañada de caída autonómica; conviene priorizar recuperación.';
    } else if (leadAcwr !== null && leadAcwr > 1.3) {
      assimilationStatus = 'carga_alta_asimilada';
      assimilationSummary = 'Pico de carga respecto a tu base de 4 semanas, por ahora tolerado a nivel autonómico.';
    } else if (leadAcwr !== null && leadAcwr < 0.8) {
      assimilationStatus = 'descarga';
      assimilationSummary = 'Volumen agudo por debajo de tu línea base crónica (fase de descarga o menor actividad).';
    } else {
      assimilationStatus = 'asimilando';
      assimilationSummary = 'Equilibrio estable entre estímulo de entrenamiento/actividad y respuesta autonómica.';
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
  const periodLoadWorkouts = loadWorkouts.filter(
    (w) => w.raw.dateIso >= range.rangeStart && w.raw.dateIso <= range.rangeEnd
  );
  const prevLoadWorkouts = loadWorkouts.filter(
    (w) => w.raw.dateIso >= range.prevRangeStart && w.raw.dateIso <= range.prevRangeEnd
  );
  const hasPrevLoadBaseline =
    loadWorkouts.length > 0 && loadWorkouts[0]!.raw.dateIso <= range.prevRangeEnd;

  const activities = ACTIVITY_META.map((meta) => {
    const items = periodAllWorkouts.filter((w) => w.activityKind === meta.kind);
    const hrs = items.map((w) => w.raw.avgHrBpm).filter((v): v is number => v != null);
    const kcals = items.map((w) => w.raw.caloriesKcal).filter((v): v is number => v != null);
    const distMeters = items.reduce((acc, w) => acc + (w.raw.distanceMeters ?? 0), 0);
    const elevMeters = items.reduce((acc, w) => acc + (w.raw.elevationGainMeters ?? 0), 0);
    const gpsSessionsCount = items.filter((w) => Boolean(w.raw.hasGps)).length;
    return {
      kind: meta.kind,
      label: meta.label,
      sessionsCount: items.length,
      totalMinutes: items.reduce((acc, w) => acc + w.raw.durationMinutes, 0),
      avgHrBpm: hrs.length > 0 ? Math.round(mean(hrs)!) : null,
      totalCaloriesKcal: kcals.length > 0 ? Math.round(kcals.reduce((a, b) => a + b, 0)) : null,
      ...(distMeters >= 100 ? { totalDistanceKm: round1(distMeters / 1000) } : {}),
      ...(elevMeters >= 1 ? { totalElevationGainMeters: Math.round(elevMeters) } : {}),
      ...(gpsSessionsCount > 0 ? { gpsSessionsCount } : {}),
    };
  }).filter((a) => a.sessionsCount > 0);

  // Muscle groups volume (apples-to-apples window)
  const mgCurEnd = isEntirePeriodFuture ? maxDataDate : effectiveRangeEnd;
  const mgCurStart =
    params.period === 'day' ? shiftDateIso(mgCurEnd, -6) : range.rangeStart;
  const mgSpanDays = mgCurStart <= mgCurEnd ? daysBetweenInclusive(mgCurStart, mgCurEnd) : 1;
  const mgPrevEnd = shiftDateIso(mgCurStart, -1);
  const mgPrevStart = shiftDateIso(mgPrevEnd, -(mgSpanDays - 1));

  const countMuscleSets = (
    startIso: string,
    endIso: string
  ): Map<MuscleGroup, { total: number; direct: number; indirect: number }> => {
    const map = new Map<MuscleGroup, { total: number; direct: number; indirect: number }>();
    const add = (mg: MuscleGroup, directDelta: number, indirectDelta: number) => {
      const cur = map.get(mg) ?? { total: 0, direct: 0, indirect: 0 };
      cur.direct = round1(cur.direct + directDelta);
      cur.indirect = round1(cur.indirect + indirectDelta);
      cur.total = round1(cur.direct + cur.indirect);
      map.set(mg, cur);
    };
    for (const w of loadWorkouts) {
      if (w.raw.dateIso < startIso || w.raw.dateIso > endIso) continue;
      for (const s of w.raw.sets) {
        if (!s.isCompleted || s.setType === 'warmup') continue;
        add(s.muscleGroup, 1, 0);
        for (const sec of s.secondaryMuscles ?? []) {
          if (sec !== s.muscleGroup) {
            add(sec, 0, 0.5);
          }
        }
      }
    }
    return map;
  };

  const curMgMap = countMuscleSets(mgCurStart, mgCurEnd);
  const prevMgMap = countMuscleSets(mgPrevStart, mgPrevEnd);
  const base4Blocks: Array<Map<MuscleGroup, { total: number; direct: number; indirect: number }>> = [];
  if (params.period === 'month') {
    const m4End = shiftDateIso(mgCurStart, -1);
    const m4Start = shiftDateIso(m4End, -27);
    base4Blocks.push(countMuscleSets(m4Start, m4End));
  } else {
    for (let i = 0; i < 4; i += 1) {
      const bEnd = shiftDateIso(mgCurStart, -(i * 7 + 1));
      const bStart = shiftDateIso(bEnd, -6);
      base4Blocks.push(countMuscleSets(bStart, bEnd));
    }
  }

  const allMgs = new Set<MuscleGroup>([
    ...curMgMap.keys(),
    ...prevMgMap.keys(),
    ...base4Blocks.flatMap((m) => [...m.keys()]),
  ]);

  const muscleGroups = [...allMgs]
    .map((mg) => {
      const cur = curMgMap.get(mg);
      const currentSets = cur?.total ?? 0;
      const directSets = cur?.direct ?? 0;
      const indirectSets = cur?.indirect ?? 0;
      const previousSets = prevMgMap.get(mg)?.total ?? 0;
      const avg4wSets = round1(
        base4Blocks.reduce((acc, m) => acc + (m.get(mg)?.total ?? 0), 0) / base4Blocks.length
      );
      return {
        muscleGroup: mg,
        label: MUSCLE_LABELS[mg] ?? mg,
        currentSets,
        directSets,
        indirectSets,
        previousSets,
        avg4wSets,
        deltaSets: round1(currentSets - previousSets),
      };
    })
    .filter((m) => m.currentSets > 0 || m.previousSets > 0 || m.avg4wSets > 0)
    .sort((a, b) => b.currentSets - a.currentSets || b.avg4wSets - a.avg4wSets);

  const periodRirs = periodLoadWorkouts.flatMap((w) => w.rirValues);
  const periodHrs = periodAllWorkouts
    .map((w) => w.raw.avgHrBpm)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const periodKcals = periodAllWorkouts
    .map((w) => w.raw.caloriesKcal)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const lastLoadWorkout = loadWorkouts.length > 0 ? loadWorkouts[loadWorkouts.length - 1]! : null;
  const daysSinceLastWorkout =
    !isEntirePeriodFuture && lastLoadWorkout
      ? Math.max(0, daysBetweenInclusive(lastLoadWorkout.raw.dateIso, effectiveRangeEnd) - 1)
      : null;

  const periodClimbingWorkouts = periodAllWorkouts.filter(
    (w) => w.activityKind === 'indoor_climbing'
  );
  const prevClimbingWorkouts = loadWorkouts.filter(
    (w) =>
      w.activityKind === 'indoor_climbing' &&
      w.raw.dateIso >= range.prevRangeStart &&
      w.raw.dateIso <= range.prevRangeEnd
  );
  const climbingSummary = buildClimbingPeriodSummary({
    periodClimbing: periodClimbingWorkouts,
    prevClimbing: prevClimbingWorkouts,
    history: params.climbingHistory ?? allWorkouts,
    workouts: allWorkouts,
    rangeEnd: effectiveRangeEnd,
  });

  // Apples-to-apples comparison when the current period is still in progress
  const cardioSpanDays =
    effectiveRangeEnd < range.rangeEnd
      ? Math.max(1, daysBetweenInclusive(range.rangeStart, effectiveRangeEnd))
      : null;
  const cardioPrevEnd =
    cardioSpanDays !== null
      ? shiftDateIso(range.prevRangeStart, cardioSpanDays - 1)
      : range.prevRangeEnd;
  const prevAllWorkouts = summarizedAll.filter(
    (w) => w.raw.dateIso >= range.prevRangeStart && w.raw.dateIso <= cardioPrevEnd
  );
  const cardioSummary = buildCardioPeriodSummary({
    periodWorkouts: periodAllWorkouts,
    prevWorkouts: prevAllWorkouts,
    allWorkouts: summarizedAll,
    rangeEnd: effectiveRangeEnd,
    windowDays,
    timeZone: params.timeZone,
  });

  const checkinAnchor7dStart = shiftDateIso(effectiveRangeEnd, -6);
  const activeDiscomfortMap = new Map<DiscomfortZoneId, DiscomfortSeverity>();
  for (const c of sortedCheckins) {
    if (c.dateIso < checkinAnchor7dStart || c.dateIso > effectiveRangeEnd) continue;
    const norm = normalizeDiscomfortMap(c.discomforts);
    for (const [z, sev] of Object.entries(norm) as Array<[DiscomfortZoneId, DiscomfortSeverity]>) {
      const prev = activeDiscomfortMap.get(z);
      if (!prev || sev > prev) activeDiscomfortMap.set(z, sev);
    }
  }

  const auditWorkouts = allWorkouts.map((w) => ({
    id: w.id,
    dateIso: w.dateIso,
    routineId: w.routineId ?? null,
    routineName: w.routineName,
    durationMinutes: w.durationMinutes,
    activityKind: w.activityKind,
    climbingRoutesCount: w.climbingRoutes?.length ?? 0,
    sets: w.sets.map((s) => ({
      exerciseId: s.exerciseId,
      exerciseName: s.exerciseName,
      muscleGroup: s.muscleGroup,
      secondaryMuscles: s.secondaryMuscles,
      primarySubgroups: s.primarySubgroups,
      secondarySubgroups: s.secondarySubgroups,
      isCompleted: s.isCompleted,
      setType: s.setType,
      weightKg: s.weightKg,
      reps: s.reps,
      rir: s.rir,
    })),
  }));

  const subgroupAudit = computeSubgroupAndRoutineAudit({
    anchorDateIso: effectiveRangeEnd,
    exercises: params.exercises ?? [],
    routines: params.routines ?? [],
    workouts: auditWorkouts,
    activeDiscomforts: activeDiscomfortMap,
    weeklyWorkoutGoal: params.weeklyWorkoutGoal ?? 4,
    preset: params.routineAuditPreset ?? 'balanced',
    ignoredSubgroups: params.ignoredSubgroups ?? [],
  });

  const strengthVolumeBlock: CoachAnalyticsResponseDTO['presets']['strengthVolume'] = {
    kpis: {
      workoutsCount: periodLoadWorkouts.length,
      prevWorkoutsCount: hasPrevLoadBaseline ? prevLoadWorkouts.length : null,
      effectiveSets: periodLoadWorkouts.reduce((a, w) => a + w.effectiveSets, 0),
      prevEffectiveSets: hasPrevLoadBaseline
        ? prevLoadWorkouts.reduce((a, w) => a + w.effectiveSets, 0)
        : null,
      volumeKg: round1(periodLoadWorkouts.reduce((a, w) => a + w.volumeKg, 0)),
      prevVolumeKg: hasPrevLoadBaseline
        ? round1(prevLoadWorkouts.reduce((a, w) => a + w.volumeKg, 0))
        : null,
      prCount: periodLoadWorkouts.reduce((a, w) => a + w.prCount, 0),
      avgRir: periodRirs.length > 0 ? round1(mean(periodRirs)!) : null,
      daysSinceLastWorkout,
      avgHrBpm: periodHrs.length > 0 ? Math.round(mean(periodHrs)!) : null,
      avgCaloriesKcal: periodKcals.length > 0 ? Math.round(mean(periodKcals)!) : null,
    },
    activities,
    muscleGroups,
    exerciseTrends: buildRollingExerciseTrends(loadWorkouts, maxDataDate, sortedCheckins),
    deloadWeeks: baseInput.training?.deloadOrDropWeeks ?? [],
    climbing: climbingSummary,
    cardio: cardioSummary,
    subgroupAudit,
  };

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
    weeksWindow: 16,
  });
  const bodyPerimeters = computeBodyPerimetersAndEnergy({
    bodyMetrics: sortedBody,
    workouts: allWorkouts,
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
    climbingSummary,
    cardioSummary,
    bodyKpis: bodyEnergyBlock.kpis,
    bodyPerimeters,
    sessionQuality,
    assimilationSeries,
    postPeriodWakeup: baseInput.postPeriodWakeup ?? null,
    checkinsSummary,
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
