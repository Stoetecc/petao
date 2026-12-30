import type { CoachPostPeriodWakeupDTO, CoachRunEdition } from '../../../../shared/types.js';
import type { DailyCheckinRow } from '../../checkins.js';
import { shiftDateIso } from '../../../utils/time.js';
import { daysBetweenInclusive, filterRange, getPeriodRange } from './stats.js';
import { buildCoachBiometrics } from './coach-input-biometrics.js';
import { buildCoachTrainingSection } from './coach-input-training.js';
import type {
  BodyMetricRow,
  CoachChildSummary,
  CoachGoals,
  CoachInput,
  CoachOpenHypothesisContext,
  CoachPeriod,
  CoachPreviousDaySummary,
  CoachProfileInput,
  HealthDailyRow,
  WorkoutLogRow,
} from './types.js';

export function buildCoachInput(params: {
  period: CoachPeriod;
  rangeStart: string;
  edition?: CoachRunEdition;
  dailyLogs: HealthDailyRow[];
  bodyMetrics: BodyMetricRow[];
  workouts?: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  goals: CoachGoals;
  profile?: CoachProfileInput;
  previousDaySummary?: CoachPreviousDaySummary;
  hierarchyContext?: CoachChildSummary[];
  openHypotheses?: CoachOpenHypothesisContext[];
  postPeriodWakeup?: CoachPostPeriodWakeupDTO;
  todayIso?: string;
}): CoachInput {
  const { period, rangeStart, goals } = params;
  const range = getPeriodRange(period, rangeStart);
  const isEntirePeriodFuture = Boolean(params.todayIso && range.rangeStart > params.todayIso);
  const maxDataDate =
    params.todayIso && params.todayIso < range.rangeEnd ? params.todayIso : range.rangeEnd;
  const effectiveRangeEnd =
    params.todayIso && range.rangeEnd > params.todayIso && !isEntirePeriodFuture
      ? params.todayIso
      : range.rangeEnd;

  const elapsedDays = isEntirePeriodFuture
    ? 0
    : daysBetweenInclusive(range.rangeStart, effectiveRangeEnd);

  const sortedLogs = [...params.dailyLogs]
    .filter((r) => r.dateIso <= maxDataDate)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  const periodRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, range.rangeStart, effectiveRangeEnd);
  const window7dRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, shiftDateIso(effectiveRangeEnd, -6), effectiveRangeEnd);
  const window28dRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, shiftDateIso(effectiveRangeEnd, -27), effectiveRangeEnd);
  const window30dRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, shiftDateIso(range.rangeStart, -30), shiftDateIso(range.rangeStart, -1));
  const window90dRows = isEntirePeriodFuture
    ? []
    : filterRange(sortedLogs, shiftDateIso(effectiveRangeEnd, -89), effectiveRangeEnd);

  const bio = buildCoachBiometrics({
    period,
    range,
    effectiveRangeEnd,
    maxDataDate,
    elapsedDays,
    isEntirePeriodFuture,
    isProvisionalOpenDay: period === 'day' && params.edition === 'morning',
    sortedLogs,
    periodRows,
    window7dRows,
    window28dRows,
    window30dRows,
    window90dRows,
    bodyMetrics: params.bodyMetrics,
    goals,
    profile: params.profile,
  });

  const train = buildCoachTrainingSection({
    period,
    range,
    effectiveRangeEnd,
    maxDataDate,
    elapsedDays,
    emaHistory: bio.emaHistory,
    isEntirePeriodFuture,
    dailyLogs: params.dailyLogs,
    sortedLogs,
    periodRows,
    workouts: params.workouts,
    dailyCheckins: params.dailyCheckins,
    goals,
    postPeriodWakeup: params.postPeriodWakeup,
    todayIso: params.todayIso,
  });

  return {
    period,
    rangeStart: range.rangeStart,
    rangeEnd: range.rangeEnd,
    daysCount: range.daysCount,
    goals,
    ...(bio.profileSummary ? { profile: bio.profileSummary } : {}),
    dataQuality: bio.dataQuality,
    readiness: bio.readiness,
    recovery: bio.recovery,
    sleep: bio.sleep,
    activity: bio.activity,
    body: bio.body,
    correlations: bio.correlations,
    ...(train.recentDays?.length ? { recentDays: train.recentDays } : {}),
    ...(params.previousDaySummary ? { previousDaySummary: params.previousDaySummary } : {}),
    ...(train.daysSummary ? { daysSummary: train.daysSummary } : {}),
    ...(train.weeksSummary?.length ? { weeksSummary: train.weeksSummary } : {}),
    ...(train.training ? { training: train.training } : {}),
    ...(params.hierarchyContext?.length ? { hierarchyContext: params.hierarchyContext } : {}),
    ...(params.openHypotheses?.length ? { openHypotheses: params.openHypotheses } : {}),
    ...(train.postPeriodWakeup ? { postPeriodWakeup: train.postPeriodWakeup } : {}),
  };
}
