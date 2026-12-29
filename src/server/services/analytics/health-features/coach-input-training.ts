import { mean, round1, round2 } from '../../../../shared/math.js';
import type {
  ClimbingColorId,
  CoachPostPeriodWakeupDTO,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  MuscleSubgroup,
  WorkoutActivityKind,
  WorkoutPerceivedDifficulty,
} from '../../../../shared/types.js';
import { classifyWorkoutActivity, computeEffectiveSetVolumeKg, computeEstimated1Rm } from '../../fitness.js';
import type { DailyCheckinRow } from '../../checkins.js';
import { shiftDateIso } from '../../../utils/time.js';
import {
  buildMonthExerciseTrends,
  classifyDayExerciseTrend,
} from '../exercise-trends.js';
import {
  computeRobustZScore,
  daysBetweenInclusive,
  extractClockHHMM,
  extractNumbers,
  filterRange,
  getMondayOfWeekIso,
  isMainSleepDay,
  ROBUST_Z_MIN_SCALE,
} from './stats.js';
import {
  buildPostPeriodWakeup,
  buildWorkoutSumComparisonMetric,
  computeReadinessFromScores,
  summarizeWorkout,
  type AggregatedExerciseInWorkout,
  type ComputedWorkoutSummary,
} from './workout-summary.js';
import type {
  CoachGoals,
  CoachInput,
  CoachLinkedTelemetrySummary,
  CoachPeriod,
  CoachRecentDayPoint,
  CoachTrainingDaySession,
  CoachTrainingDeloadWeek,
  CoachTrainingExerciseDayItem,
  CoachTrainingExerciseTrend,
  CoachTrainingInput,
  CoachTrainingLastWorkout,
  CoachTrainingMuscleGroupMonthItem,
  CoachTrainingMuscleGroupWeekItem,
  CoachTrainingSessionBrief,
  CoachTrainingTopProgression,
  CoachWeekSummaryPoint,
  HealthDailyRow,
  WorkoutLogRow,
} from './types.js';

export interface CoachTrainingSectionResult {
  training: CoachTrainingInput | undefined;
  recentDays: CoachRecentDayPoint[] | undefined;
  daysSummary: CoachInput['daysSummary'] | undefined;
  weeksSummary: CoachWeekSummaryPoint[] | undefined;
  postPeriodWakeup: CoachPostPeriodWakeupDTO | undefined;
}

export function buildCoachTrainingSection(params: {
  period: CoachPeriod;
  range: {
    rangeStart: string;
    rangeEnd: string;
    prevRangeStart: string;
    prevRangeEnd: string;
    daysCount: number;
  };
  effectiveRangeEnd: string;
  maxDataDate: string;
  elapsedDays: number;
  emaHistory: Array<{ dateIso: string; ema: number }>;
  isEntirePeriodFuture: boolean;
  dailyLogs: HealthDailyRow[];
  sortedLogs: HealthDailyRow[];
  periodRows: HealthDailyRow[];
  workouts?: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  goals: CoachGoals;
  postPeriodWakeup?: CoachPostPeriodWakeupDTO;
  todayIso?: string;
}): CoachTrainingSectionResult {
  const {
    period,
    range,
    effectiveRangeEnd,
    maxDataDate,
    elapsedDays,
    emaHistory,
    isEntirePeriodFuture,
    sortedLogs,
    periodRows,
    goals,
  } = params;

  // Workouts (manual app sessions + linked Google Health telemetry for legacy CoachInput)
  const sortedWorkouts = [...(params.workouts ?? [])]
    .filter((w) => (!w.source || w.source === 'manual') && w.dateIso <= maxDataDate)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso) || a.startedAt - b.startedAt || a.id - b.id)
    .map(summarizeWorkout);

  const workoutsByDate = new Map<string, ComputedWorkoutSummary[]>();
  for (const w of sortedWorkouts) {
    const arr = workoutsByDate.get(w.raw.dateIso);
    if (arr) arr.push(w);
    else workoutsByDate.set(w.raw.dateIso, [w]);
  }

  const getDayWorkoutBadge = (dateIso: string) => {
    const list = workoutsByDate.get(dateIso);
    if (!list || list.length === 0) return undefined;
    return {
      workoutName: list.map((w) => w.raw.name).join(' + '),
      workoutSets: list.reduce((acc, w) => acc + w.effectiveSets, 0),
      preWorkout: list.some((w) => w.raw.preWorkout),
    };
  };

  let weeksSummary: CoachWeekSummaryPoint[] | undefined;
  if (period === 'month') {
    weeksSummary = [];
    if (!isEntirePeriodFuture) {
      let cursorMon = getMondayOfWeekIso(range.rangeStart);
      while (cursorMon <= effectiveRangeEnd) {
        const cursorSun = shiftDateIso(cursorMon, 6);
        const wStart = cursorMon < range.rangeStart ? range.rangeStart : cursorMon;
        const wEnd = cursorSun > effectiveRangeEnd ? effectiveRangeEnd : cursorSun;
      const wLogs = filterRange(periodRows, wStart, wEnd);
      const wSleep = extractNumbers(wLogs, (r) =>
        r.sleepMinutes != null && r.sleepMinutes > 0 ? r.sleepMinutes : null
      );
      const wSteps = extractNumbers(wLogs, (r) => r.steps);
      const wActive = extractNumbers(wLogs, (r) => r.activeMinutes);
      const wRhr = extractNumbers(wLogs, (r) => r.restingHrBpm);
      const wHrv = extractNumbers(wLogs, (r) => r.hrvMs);
      const wEmaPoints = emaHistory.filter((e) => e.dateIso >= wStart && e.dateIso <= wEnd);
      const wLastEma = wEmaPoints.length > 0 ? wEmaPoints[wEmaPoints.length - 1]!.ema : null;

      const wWorkouts = sortedWorkouts.filter(
        (w) => w.raw.dateIso >= wStart && w.raw.dateIso <= wEnd
      );

      weeksSummary.push({
        weekStartIso: wStart,
        weekEndIso: wEnd,
        daysCount: daysBetweenInclusive(wStart, wEnd),
        avgSleepMin: wSleep.length > 0 ? Math.round(mean(wSleep)!) : null,
        avgSteps: wSteps.length > 0 ? Math.round(mean(wSteps)!) : null,
        totalSteps: wSteps.reduce((acc, v) => acc + v, 0),
        avgActiveMin: wActive.length > 0 ? Math.round(mean(wActive)!) : null,
        avgRhr: wRhr.length > 0 ? Math.round(mean(wRhr)!) : null,
        avgHrv: wHrv.length > 0 ? round1(mean(wHrv)!) : null,
        weightEmaKg: wLastEma !== null ? round1(wLastEma) : null,
        workoutsCount: wWorkouts.length,
        effectiveSets: wWorkouts.reduce((acc, w) => acc + w.effectiveSets, 0),
        volumeKg: round1(wWorkouts.reduce((acc, w) => acc + w.volumeKg, 0)),
        prCount: wWorkouts.reduce((acc, w) => acc + w.prCount, 0),
      });

      cursorMon = shiftDateIso(cursorMon, 7);
      }
    }
  }

  let training: CoachTrainingInput | undefined;
  if (sortedWorkouts.length > 0) {
    const firstWorkoutDateIso = sortedWorkouts[0]!.raw.dateIso;
    const periodWorkouts = sortedWorkouts.filter(
      (w) => w.raw.dateIso >= range.rangeStart && w.raw.dateIso <= range.rangeEnd
    );
    const prevPeriodWorkouts = sortedWorkouts.filter(
      (w) => w.raw.dateIso >= range.prevRangeStart && w.raw.dateIso <= range.prevRangeEnd
    );

    const workoutsCountComp = buildWorkoutSumComparisonMetric({
      period,
      rangeStart: range.rangeStart,
      workouts: sortedWorkouts,
      firstWorkoutDateIso,
      getter: () => 1,
      roundFn: Math.round,
    });
    const effectiveSetsComp = buildWorkoutSumComparisonMetric({
      period,
      rangeStart: range.rangeStart,
      workouts: sortedWorkouts,
      firstWorkoutDateIso,
      getter: (w) => w.effectiveSets,
      roundFn: Math.round,
    });
    const volumeKgComp = buildWorkoutSumComparisonMetric({
      period,
      rangeStart: range.rangeStart,
      workouts: sortedWorkouts,
      firstWorkoutDateIso,
      getter: (w) => w.volumeKg,
      roundFn: round1,
    });
    const durationMinComp = buildWorkoutSumComparisonMetric({
      period,
      rangeStart: range.rangeStart,
      workouts: sortedWorkouts,
      firstWorkoutDateIso,
      getter: (w) => w.raw.durationMinutes,
      roundFn: Math.round,
    });
    const prCountComp = buildWorkoutSumComparisonMetric({
      period,
      rangeStart: range.rangeStart,
      workouts: sortedWorkouts,
      firstWorkoutDateIso,
      getter: (w) => w.prCount,
      roundFn: Math.round,
    });

    const periodRirs = periodWorkouts.flatMap((w) => w.rirValues);
    const linkedPeriodWorkouts = periodWorkouts.filter((w) => w.hasLinkedTelemetry);
    const linkedHrs = linkedPeriodWorkouts
      .map((w) => w.raw.avgHrBpm)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const linkedCals = linkedPeriodWorkouts
      .map((w) => w.raw.caloriesKcal)
      .filter((v): v is number => v != null && Number.isFinite(v));
    const linkedZoneMins = linkedPeriodWorkouts
      .map((w) => w.raw.activeZoneMinutes)
      .filter((v): v is number => v != null && Number.isFinite(v));

    const linkedTelemetry: CoachLinkedTelemetrySummary | undefined =
      linkedPeriodWorkouts.length > 0
        ? {
            linkedSessionsCount: linkedPeriodWorkouts.length,
            avgHrBpm: linkedHrs.length > 0 ? Math.round(mean(linkedHrs)!) : null,
            avgCaloriesKcal: linkedCals.length > 0 ? Math.round(mean(linkedCals)!) : null,
            avgActiveZoneMinutes:
              linkedZoneMins.length > 0 ? Math.round(mean(linkedZoneMins)!) : null,
          }
        : undefined;

    const latestW = sortedWorkouts[sortedWorkouts.length - 1]!;
    const daysSinceLastWorkout = Math.max(
      0,
      daysBetweenInclusive(latestW.raw.dateIso, maxDataDate) - 1
    );
    const lastWorkout: CoachTrainingLastWorkout = {
      dateIso: latestW.raw.dateIso,
      name: latestW.raw.name,
      muscleGroups: latestW.muscleGroups,
      effectiveSets: latestW.effectiveSets,
      volumeKg: latestW.volumeKg,
      preWorkout: latestW.raw.preWorkout,
    };

    const findLastExerciseBefore = (
      key: string,
      beforeDateIso: string,
      beforeStartedAt?: number
    ): { dateIso: string; ex: AggregatedExerciseInWorkout } | null => {
      for (let i = sortedWorkouts.length - 1; i >= 0; i -= 1) {
        const cand = sortedWorkouts[i]!;
        if (cand.raw.dateIso > beforeDateIso) continue;
        if (
          cand.raw.dateIso === beforeDateIso &&
          (beforeStartedAt === undefined || cand.raw.startedAt >= beforeStartedAt)
        ) {
          continue;
        }
        const match = cand.exercises.find((e) => e.key === key);
        if (match) return { dateIso: cand.raw.dateIso, ex: match };
      }
      return null;
    };

    let sessions: CoachTrainingDaySession[] | undefined;
    let sessionsBrief: CoachTrainingSessionBrief[] | undefined;
    let setsByMuscleGroup:
      | CoachTrainingMuscleGroupWeekItem[]
      | CoachTrainingMuscleGroupMonthItem[]
      | undefined;
    let topProgressions: CoachTrainingTopProgression[] | undefined;
    let weeklyConsistency: CoachTrainingInput['weeklyConsistency'] | undefined;
    let deloadOrDropWeeks: CoachTrainingDeloadWeek[] | undefined;
    let exerciseTrends: CoachTrainingExerciseTrend[] | undefined;

    if (period === 'day') {
      sessions = periodWorkouts.map((w) => ({
        name: w.raw.name,
        routineName: w.raw.routineName,
        durationMin: w.raw.durationMinutes,
        preWorkout: w.raw.preWorkout,
        effectiveSets: w.effectiveSets,
        volumeKg: w.volumeKg,
        prCount: w.prCount,
        ...(w.hasLinkedTelemetry
          ? {
              avgHrBpm: w.raw.avgHrBpm,
              caloriesKcal: w.raw.caloriesKcal,
              activeZoneMinutes: w.raw.activeZoneMinutes,
            }
          : {}),
        exercises: w.exercises.map((ex) => {
          const prev = findLastExerciseBefore(ex.key, w.raw.dateIso, w.raw.startedAt);
          const prevEx = prev?.ex ?? null;
          const delta1RmKg =
            ex.estimated1RmKg != null && prevEx?.estimated1RmKg != null
              ? round1(ex.estimated1RmKg - prevEx.estimated1RmKg)
              : null;
          const delta1RmPct =
            delta1RmKg != null && prevEx?.estimated1RmKg != null && prevEx.estimated1RmKg > 0
              ? round1((delta1RmKg / prevEx.estimated1RmKg) * 100)
              : null;
          const deltaVolumeKg =
            ex.volumeKg != null && prevEx?.volumeKg != null
              ? round1(ex.volumeKg - prevEx.volumeKg)
              : null;
          const deltaReps = prevEx ? round1(ex.bestReps - prevEx.bestReps) : null;
          const trendStatus = classifyDayExerciseTrend({
            allSortedWorkouts: sortedWorkouts,
            exerciseKey: ex.key,
            workoutDateIso: w.raw.dateIso,
            workoutStartedAt: w.raw.startedAt,
            dailyCheckins: params.dailyCheckins,
          });

          return {
            name: ex.name,
            muscleGroup: ex.muscleGroup,
            equipment: ex.equipment,
            loadMode: ex.loadMode,
            loadUnit: ex.loadUnit,
            effectiveSets: ex.effectiveSets,
            totalReps: ex.totalReps,
            bestWeightKg: ex.bestWeightKg,
            bestReps: ex.bestReps,
            bestLoadLabel: ex.bestLoadLabel,
            estimated1RmKg: ex.estimated1RmKg,
            volumeKg: ex.volumeKg,
            avgRir: ex.avgRir,
            prCount: ex.prCount,
            prevDateIso: prev?.dateIso ?? null,
            prevBestWeightKg: prevEx?.bestWeightKg ?? null,
            prevBestReps: prevEx?.bestReps ?? null,
            prevEstimated1RmKg: prevEx?.estimated1RmKg ?? null,
            delta1RmKg,
            delta1RmPct,
            deltaVolumeKg,
            deltaReps,
            trendStatus,
          };
        }),
      }));
    } else if (period === 'week') {
      sessionsBrief = periodWorkouts.map((w) => ({
        dateIso: w.raw.dateIso,
        name: w.raw.name,
        durationMin: w.raw.durationMinutes,
        effectiveSets: w.effectiveSets,
        volumeKg: w.volumeKg,
        prCount: w.prCount,
        preWorkout: w.raw.preWorkout,
        muscleGroups: w.muscleGroups,
        ...(w.hasLinkedTelemetry
          ? {
              avgHrBpm: w.raw.avgHrBpm,
              caloriesKcal: w.raw.caloriesKcal,
              activeZoneMinutes: w.raw.activeZoneMinutes,
            }
          : {}),
      }));

      const curGroups = new Map<string, number>();
      for (const w of periodWorkouts) {
        for (const ex of w.exercises) {
          curGroups.set(ex.muscleGroup, (curGroups.get(ex.muscleGroup) ?? 0) + ex.effectiveSets);
        }
      }
      const prevGroups = new Map<string, number>();
      for (const w of prevPeriodWorkouts) {
        for (const ex of w.exercises) {
          prevGroups.set(ex.muscleGroup, (prevGroups.get(ex.muscleGroup) ?? 0) + ex.effectiveSets);
        }
      }
      const allGroupKeys = new Set([...curGroups.keys(), ...prevGroups.keys()]);
      setsByMuscleGroup = [...allGroupKeys]
        .map((mg) => {
          const sets = curGroups.get(mg) ?? 0;
          const previousSets = prevGroups.get(mg) ?? 0;
          return {
            muscleGroup: mg,
            sets,
            previousSets,
            deltaSets: sets - previousSets,
          };
        })
        .sort((a, b) => b.sets - a.sets || Math.abs(b.deltaSets) - Math.abs(a.deltaSets));

      const weekExBest = new Map<
        string,
        {
          ex: AggregatedExerciseInWorkout;
          prCount: number;
          best1RmKg: number | null;
          bestReps: number;
        }
      >();
      for (const w of periodWorkouts) {
        for (const ex of w.exercises) {
          const cur = weekExBest.get(ex.key);
          if (!cur) {
            weekExBest.set(ex.key, {
              ex,
              prCount: ex.prCount,
              best1RmKg: ex.estimated1RmKg,
              bestReps: ex.bestReps,
            });
          } else {
            cur.prCount += ex.prCount;
            if (
              ex.estimated1RmKg != null &&
              (cur.best1RmKg == null || ex.estimated1RmKg > cur.best1RmKg)
            ) {
              cur.best1RmKg = ex.estimated1RmKg;
            }
            if (ex.bestReps > cur.bestReps) {
              cur.bestReps = ex.bestReps;
            }
          }
        }
      }

      const progressions: Array<CoachTrainingTopProgression & { rank: number }> = [];
      for (const [key, item] of weekExBest.entries()) {
        const prev = findLastExerciseBefore(key, range.rangeStart);
        if (!prev && item.prCount === 0) continue;
        const prev1RmKg = prev?.ex.estimated1RmKg ?? null;
        const delta1RmKg =
          item.best1RmKg != null && prev1RmKg != null ? round1(item.best1RmKg - prev1RmKg) : null;
        const delta1RmPct =
          delta1RmKg != null && prev1RmKg != null && prev1RmKg > 0
            ? round1((delta1RmKg / prev1RmKg) * 100)
            : null;
        const prevBestReps = prev?.ex.bestReps ?? null;
        const deltaReps = prevBestReps != null ? round1(item.bestReps - prevBestReps) : null;
        const rank =
          item.prCount * 1000 +
          Math.abs(delta1RmPct ?? 0) * 10 +
          Math.abs(deltaReps ?? 0);
        progressions.push({
          name: item.ex.name,
          muscleGroup: item.ex.muscleGroup,
          equipment: item.ex.equipment,
          prCount: item.prCount,
          current1RmKg: item.best1RmKg,
          prev1RmKg,
          delta1RmKg,
          delta1RmPct,
          bestReps: item.bestReps,
          prevBestReps,
          deltaReps,
          rank,
        });
      }
      topProgressions = progressions
        .sort((a, b) => b.rank - a.rank)
        .slice(0, 6)
        .map(({ rank: _rank, ...rest }) => rest);
    } else if (period === 'month') {
      const weeksCountFactor = elapsedDays > 0 ? elapsedDays / 7 : 1;
      const curGroups = new Map<string, number>();
      for (const w of periodWorkouts) {
        for (const ex of w.exercises) {
          curGroups.set(ex.muscleGroup, (curGroups.get(ex.muscleGroup) ?? 0) + ex.effectiveSets);
        }
      }
      setsByMuscleGroup = [...curGroups.entries()]
        .map(([muscleGroup, sets]) => ({
          muscleGroup,
          sets,
          avgWeeklySets: elapsedDays > 0 ? round1(sets / weeksCountFactor) : 0,
        }))
        .sort((a, b) => b.sets - a.sets);

      const monthWeeks = weeksSummary ?? [];
      const activeWeeksCount = monthWeeks.filter((w) => w.workoutsCount > 0).length;
      const uniqueDates = Array.from(new Set(periodWorkouts.map((w) => w.raw.dateIso))).sort();
      let longestGapDays = 0;
      if (elapsedDays === 0) {
        longestGapDays = 0;
      } else if (uniqueDates.length === 0) {
        longestGapDays = elapsedDays;
      } else {
        longestGapDays = Math.max(0, daysBetweenInclusive(range.rangeStart, uniqueDates[0]!) - 1);
        for (let i = 1; i < uniqueDates.length; i += 1) {
          const gap = Math.max(0, daysBetweenInclusive(uniqueDates[i - 1]!, uniqueDates[i]!) - 2);
          if (gap > longestGapDays) longestGapDays = gap;
        }
        const tailGap = Math.max(
          0,
          daysBetweenInclusive(uniqueDates[uniqueDates.length - 1]!, effectiveRangeEnd) - 1
        );
        if (tailGap > longestGapDays) longestGapDays = tailGap;
      }

      weeklyConsistency = {
        activeWeeksCount,
        totalWeeksCount: monthWeeks.length,
        avgWorkoutsPerWeek: elapsedDays > 0 ? round1(periodWorkouts.length / weeksCountFactor) : 0,
        longestGapDays,
      };

      const substantialWeeks = monthWeeks.filter((w) => w.daysCount >= 4);
      const avgSubstantialSets = mean(substantialWeeks.map((w) => w.effectiveSets));
      deloadOrDropWeeks = substantialWeeks
        .filter(
          (w) =>
            w.workoutsCount === 0 ||
            (avgSubstantialSets !== null &&
              avgSubstantialSets > 0 &&
              w.effectiveSets <= avgSubstantialSets * 0.7)
        )
        .map((w) => ({
          weekStartIso: w.weekStartIso,
          workoutsCount: w.workoutsCount,
          effectiveSets: w.effectiveSets,
          volumeKg: w.volumeKg,
        }));

      exerciseTrends = buildMonthExerciseTrends({
        allSortedWorkouts: sortedWorkouts,
        periodWorkouts,
        rangeStart: range.rangeStart,
        dailyCheckins: params.dailyCheckins,
      });
    }

    training = {
      periodWorkoutsCount: periodWorkouts.length,
      workoutsCount: workoutsCountComp,
      effectiveSets: effectiveSetsComp,
      volumeKg: volumeKgComp,
      durationMin: durationMinComp,
      prCount: prCountComp,
      preWorkoutSessionsCount: periodWorkouts.filter((w) => w.raw.preWorkout).length,
      avgRir: periodRirs.length > 0 ? round1(mean(periodRirs)!) : null,
      failureSetsCount: periodWorkouts.reduce((acc, w) => acc + w.failureSetsCount, 0),
      ...(linkedTelemetry ? { linkedTelemetry } : {}),
      daysSinceLastWorkout,
      lastWorkout,
      ...(sessions ? { sessions } : {}),
      ...(sessionsBrief ? { sessionsBrief } : {}),
      ...(setsByMuscleGroup ? { setsByMuscleGroup } : {}),
      ...(topProgressions ? { topProgressions } : {}),
      ...(weeklyConsistency ? { weeklyConsistency } : {}),
      ...(deloadOrDropWeeks ? { deloadOrDropWeeks } : {}),
      ...(exerciseTrends ? { exerciseTrends } : {}),
    };
  }

  const recentDays: CoachRecentDayPoint[] | undefined =
    period === 'day'
      ? filterRange(sortedLogs, shiftDateIso(range.rangeStart, -3), range.rangeStart).map((r) => ({
          dateIso: r.dateIso,
          steps: r.steps,
          activeMin: r.activeMinutes,
          sleepMin: r.sleepMinutes,
          bedtime: extractClockHHMM(r.sleepStartAt),
          rhr: r.restingHrBpm,
          hrv: r.hrvMs != null ? round1(r.hrvMs) : null,
          ...(getDayWorkoutBadge(r.dateIso) ?? {}),
        }))
      : undefined;

  const daysSummary =
    period === 'week'
      ? periodRows.map((r) => ({
          dateIso: r.dateIso,
          steps: r.steps,
          activeMin: r.activeMinutes,
          sleepMin: r.sleepMinutes,
          rhr: r.restingHrBpm,
          hrv: r.hrvMs != null ? round1(r.hrvMs) : null,
          ...(getDayWorkoutBadge(r.dateIso) ?? {}),
        }))
      : undefined;

  const nextDayIso = shiftDateIso(range.rangeEnd, 1);
  const postPeriodWakeup =
    period === 'day' || (params.todayIso && nextDayIso > params.todayIso)
      ? undefined
      : buildPostPeriodWakeup({
          dailyLogs: params.todayIso
            ? params.dailyLogs.filter((r) => r.dateIso <= params.todayIso!)
            : params.dailyLogs,
          nextDayIso,
          goals,
        });


  return {
    training,
    recentDays,
    daysSummary,
    weeksSummary,
    postPeriodWakeup,
  };
}
