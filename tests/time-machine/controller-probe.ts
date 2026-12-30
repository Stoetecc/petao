import { computeAgeYears } from '../../src/shared/body-metrics.js';
import {
  buildCoachPresetsAnalytics,
  buildDayFeatureMap,
} from '../../src/server/services/analytics/index.js';
import { buildBodyTelemetry } from '../../src/server/services/fitness/body-telemetry.js';
import { buildHealthTelemetry } from '../../src/server/services/fitness/health-telemetry.js';
import { computeSubgroupAndRoutineAudit } from '../../src/server/services/fitness/routine-optimizer.js';
import { buildPreWorkoutBriefing } from '../../src/server/services/health-coach/pre-workout.js';
import {
  discoverHypothesisCandidates,
  runScientificCycle,
} from '../../src/server/services/health-coach/scientist.js';
import { shiftDateIso } from '../../src/server/utils/time.js';
import { loadControllerDatasetUpTo, type TimeMachineDbContext } from './db-harness.js';
import type { ControllerDaySnapshot, PlantConfig } from './types.js';

export function probeControllerAtDay(params: {
  ctx: TimeMachineDbContext;
  plantConfig: PlantConfig;
  todayIso: string;
  nowEpochSec: number;
  analyticsWindow?: '30d' | '90d';
  includeAudit?: boolean;
  includeClimbingBriefing?: boolean;
  lightMode?: boolean;
}): ControllerDaySnapshot {
  const { ctx, plantConfig, todayIso, nowEpochSec } = params;
  const ds = loadControllerDatasetUpTo(ctx, todayIso);
  const ageYears = computeAgeYears(plantConfig.birthDateIso, todayIso);
  const goals = {
    stepsWeekly: 70000,
    sleepMinutes: plantConfig.sleepGoalMinutes,
    weightKg: plantConfig.goalWeightKg,
  };
  const profile = {
    birthDateIso: plantConfig.birthDateIso,
    sex: plantConfig.sex,
    heightCm: plantConfig.heightCm,
  };

  if (params.lightMode) {
    const preWorkout = buildPreWorkoutBriefing({
      sqlite: ctx.sqlite,
      dataset: {
        todayIso,
        dailyLogs: ds.dailyLogs,
        bodyMetrics: ds.bodyMetrics,
        workouts: ds.workouts,
        dailyCheckins: ds.dailyCheckins,
        goals,
        profile,
      },
      sessionKind: 'strength',
      timeZone: plantConfig.timeZone,
      nowEpochSec,
    });
    return {
      dateIso: todayIso,
      analytics: null as never,
      preWorkout,
      preWorkoutClimbing: null,
      bodyTelemetry: null as never,
      healthTelemetry: null as never,
      banner: null as never,
      routineAudit: null,
    };
  }

  const analytics = buildCoachPresetsAnalytics({
    period: 'day',
    rangeStart: todayIso,
    window: params.analyticsWindow ?? '30d',
    dailyLogs: ds.dailyLogs,
    bodyMetrics: ds.bodyMetrics,
    workouts: ds.workouts,
    dailyCheckins: ds.dailyCheckins,
    exercises: ds.exercises,
    routines: ds.routines,
    weeklyWorkoutGoal: plantConfig.weeklyWorkoutGoal ?? 4,
    goals,
    profile,
    timeZone: plantConfig.timeZone,
    todayIso,
  });

  const preWorkout = buildPreWorkoutBriefing({
    sqlite: ctx.sqlite,
    dataset: {
      todayIso,
      dailyLogs: ds.dailyLogs,
      bodyMetrics: ds.bodyMetrics,
      workouts: ds.workouts,
      dailyCheckins: ds.dailyCheckins,
      goals,
      profile,
    },
    sessionKind: 'strength',
    timeZone: plantConfig.timeZone,
    nowEpochSec,
  });

  const preWorkoutClimbing = params.includeClimbingBriefing
    ? buildPreWorkoutBriefing({
        sqlite: ctx.sqlite,
        dataset: {
          todayIso,
          dailyLogs: ds.dailyLogs,
          bodyMetrics: ds.bodyMetrics,
          workouts: ds.workouts,
          dailyCheckins: ds.dailyCheckins,
          goals,
          profile,
        },
        sessionKind: 'indoor_climbing',
        timeZone: plantConfig.timeZone,
        nowEpochSec,
      })
    : null;

  const bodyTelemetry = buildBodyTelemetry(
    { db: ctx.db, sqlite: ctx.sqlite, timeZone: plantConfig.timeZone },
    {
      birthDate: plantConfig.birthDateIso,
      sex: plantConfig.sex,
      heightCm: plantConfig.heightCm,
      goalWeightKg: plantConfig.goalWeightKg,
    },
    { todayIso }
  );

  const healthTelemetry = buildHealthTelemetry(
    { db: ctx.db, sqlite: ctx.sqlite, timeZone: plantConfig.timeZone },
    {
      windowDays: 30,
      sleepGoalMinutes: plantConfig.sleepGoalMinutes,
      stepsWeeklyGoal: 70000,
      birthDateIso: plantConfig.birthDateIso,
      todayIso,
    }
  );

  const banner = ctx.banner.getBanner(todayIso);

  const routineAudit = params.includeAudit
    ? computeSubgroupAndRoutineAudit({
        anchorDateIso: todayIso,
        exercises: ds.exercises,
        routines: ds.routines,
        workouts: ds.workouts.map((w) => ({
          id: w.id,
          dateIso: w.dateIso,
          durationMinutes: w.durationMinutes,
          activityKind: w.activityKind ?? 'other',
          climbingRoutesCount: w.climbingRoutes?.length ?? 0,
          sets: w.sets.map((s) => ({
            exerciseId: s.exerciseId,
            exerciseName: s.exerciseName,
            muscleGroup: s.muscleGroup,
            secondaryMuscles: s.secondaryMuscles,
            setType: s.setType,
            isCompleted: s.isCompleted,
          })),
        })),
        weeklyWorkoutGoal: plantConfig.weeklyWorkoutGoal ?? 4,
        preset: 'balanced',
      })
    : null;

  return {
    dateIso: todayIso,
    analytics,
    preWorkout,
    preWorkoutClimbing,
    bodyTelemetry,
    healthTelemetry,
    banner,
    routineAudit,
  };
}

export function runWeeklyScientistProbe(params: {
  ctx: TimeMachineDbContext;
  plantConfig: PlantConfig;
  todayIso: string;
  nowEpochSec: number;
}): { discoveredCount: number; confirmedCount: number; refutedCount: number } {
  const { ctx, plantConfig, todayIso, nowEpochSec } = params;
  const ds = loadControllerDatasetUpTo(ctx, todayIso);
  const goals = {
    stepsWeekly: 70000,
    sleepMinutes: plantConfig.sleepGoalMinutes,
    weightKg: plantConfig.goalWeightKg,
  };
  const dayMap = buildDayFeatureMap({
    dailyLogs: ds.dailyLogs,
    workouts: ds.workouts,
    dailyCheckins: ds.dailyCheckins,
    startIso: shiftDateIso(todayIso, -120),
    endIso: todayIso,
    timeZone: plantConfig.timeZone,
    sleepGoalMinutes: plantConfig.sleepGoalMinutes,
  });

  const disc = discoverHypothesisCandidates({
    sqlite: ctx.sqlite,
    dayMap,
    goals,
    rangeEnd: todayIso,
    maxNew: 8,
    nowEpochSec,
  });

  const cycle = runScientificCycle({
    sqlite: ctx.sqlite,
    dayMap,
    goals,
    rangeEnd: todayIso,
    nowEpochSec,
  });

  return {
    discoveredCount: disc.discoveredCount,
    confirmedCount: cycle.confirmedCount,
    refutedCount: cycle.refutedCount,
  };
}
