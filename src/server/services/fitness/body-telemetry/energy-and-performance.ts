import type Database from 'better-sqlite3';
import { formatLocalizedClimbingRouteLabel } from '../../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import { normalizeClimbingColors } from '../../../../shared/climbing.js';
import { computeRobustWeeklyWeightRateKg } from '../../../../shared/body-metrics.js';
import type {
  BodyRelativeLiftDTO,
  BodyTelemetryDTO,
  ExerciseEquipment,
  MuscleGroup,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import { mean, round1, round2 } from '../../analytics/health-features.js';
import {
  classifyWorkoutActivity,
  computeEstimated1Rm,
  getEquipmentLoadMultiplier,
} from '../shared.js';

export function computeEnergyFlux28d(
  sqlite: Database.Database,
  todayIso: string,
  emaPts: ReadonlyArray<{ dateIso: string; emaWeightKg: number | null; emaExactKg?: number | null }>,
  bmrKcal: number | null
): BodyTelemetryDTO['energyFlux28d'] {
  // Energy flux (last 28 CLOSED days from health_daily_logs, excluding incomplete todayIso)
  const startClosed28 = shiftDateIso(todayIso, -28);
  const endClosed28 = shiftDateIso(todayIso, -1);
  const healthRows28 = sqlite
    .prepare(
      `SELECT steps, active_calories_kcal, total_calories_kcal
       FROM health_daily_logs
       WHERE date_iso >= ? AND date_iso <= ?`
    )
    .all(startClosed28, endClosed28) as Array<{
    steps: number | null;
    active_calories_kcal: number | null;
    total_calories_kcal: number | null;
  }>;

  const totalKcalVals = healthRows28
    .map((r) => r.total_calories_kcal)
    .filter((v): v is number => v != null && v > 0);
  const activeKcalVals = healthRows28
    .map((r) => r.active_calories_kcal)
    .filter((v): v is number => v != null && v >= 0);
  const stepsVals = healthRows28
    .map((r) => r.steps)
    .filter((v): v is number => v != null && v >= 0);

  // Calibrate wrist wearable EE uncertainty: ±15% baseline (steady-state/TDEE 24h)
  // widened to ±20% when >=50% of non-walking workouts in the 28d window are strength or climbing
  // (isometric grip + anaerobic work degrade PPG/accelerometer EE estimates).
  const workoutModalityRows = sqlite
    .prepare(
      `SELECT
         w.source,
         w.exercise_type,
         w.name,
         (SELECT COUNT(*) FROM fitness_workout_sets s WHERE s.workout_id = w.id) AS sets_count,
         (SELECT COUNT(*) FROM fitness_climbing_routes r WHERE r.workout_id = w.id) AS routes_count
       FROM fitness_workouts w
       WHERE w.date_iso >= ? AND w.date_iso <= ?`
    )
    .all(startClosed28, endClosed28) as Array<{
    source: string;
    exercise_type: string | null;
    name: string;
    sets_count: number;
    routes_count: number;
  }>;
  let totalWorkouts28 = 0;
  let strengthOrClimbing28 = 0;
  for (const wRow of workoutModalityRows) {
    const kind = classifyWorkoutActivity(wRow.source, wRow.exercise_type, wRow.name);
    if (kind === 'walking') continue;
    totalWorkouts28 += 1;
    if (
      wRow.sets_count > 0 ||
      wRow.routes_count > 0 ||
      kind === 'strength' ||
      kind === 'indoor_climbing'
    ) {
      strengthOrClimbing28 += 1;
    }
  }
  const watchUncertaintyPct =
    totalWorkouts28 > 0 && strengthOrClimbing28 / totalWorkouts28 >= 0.5 ? 20 : 15;

  const MIN_CLOSED_DAYS_FOR_WATCH_TDEE = 7;
  const totalKcalCoverageDays = totalKcalVals.length;
  const hasSufficientWatchTdee = totalKcalCoverageDays >= MIN_CLOSED_DAYS_FOR_WATCH_TDEE;

  // Exigir frescura de pesajes y pendiente robusta Theil-Sen para cruzar con el gasto del reloj (28d)
  const energyWeeklyRateKg = computeRobustWeeklyWeightRateKg(emaPts, {
    anchorDateIso: todayIso,
    windowDays: 28,
    minSpanDays: 14,
    minPoints: 3,
  });

  const avgWatchTotalKcal =
    hasSufficientWatchTdee && mean(totalKcalVals) !== null
      ? Math.round(mean(totalKcalVals)!)
      : null;
  const watchTotalKcalRange: [number, number] | null =
    avgWatchTotalKcal !== null
      ? [
          Math.max(0, Math.round(avgWatchTotalKcal * (1 - watchUncertaintyPct / 100))),
          Math.round(avgWatchTotalKcal * (1 + watchUncertaintyPct / 100)),
        ]
      : null;
  const avgWatchActiveKcal =
    mean(activeKcalVals) !== null ? Math.round(mean(activeKcalVals)!) : null;
  const avgSteps = mean(stepsVals) !== null ? Math.round(mean(stepsVals)!) : null;
  const implicitDailyBalanceKcal =
    energyWeeklyRateKg !== null ? Math.round((energyWeeklyRateKg * 7700) / 7) : null;
  const inferredIntakeKcal =
    avgWatchTotalKcal !== null && implicitDailyBalanceKcal !== null
      ? Math.round(avgWatchTotalKcal + implicitDailyBalanceKcal)
      : null;
  const inferredIntakeRange: [number, number] | null =
    watchTotalKcalRange !== null && implicitDailyBalanceKcal !== null
      ? [
          Math.max(0, Math.round(watchTotalKcalRange[0] + implicitDailyBalanceKcal)),
          Math.max(0, Math.round(watchTotalKcalRange[1] + implicitDailyBalanceKcal)),
        ]
      : null;
  const palRatio =
    avgWatchTotalKcal !== null && bmrKcal !== null && bmrKcal > 0
      ? round2(avgWatchTotalKcal / bmrKcal)
      : null;

  return {
    bmrKcal,
    avgWatchTotalKcal,
    watchTotalKcalRange,
    avgWatchActiveKcal,
    avgSteps,
    implicitDailyBalanceKcal,
    inferredIntakeKcal,
    inferredIntakeRange,
    watchUncertaintyPct,
    palRatio,
    coverageDays: healthRows28.length,
    totalKcalCoverageDays,
  };
}

export function computeRelativePerformance90d(
  sqlite: Database.Database,
  todayIso: string,
  refWeight: number | null,
  emaSeries: ReadonlyArray<{ dateIso: string; emaWeightKg: number }>,
  emaByDate: ReadonlyMap<string, { dateIso: string; emaWeightKg: number }>,
  locale: AppLocale = 'es'
): BodyTelemetryDTO['relativePerformance'] {
  // Relative performance (last 90d strength + climbing)
  const start90 = shiftDateIso(todayIso, -89);
  const lifts: BodyRelativeLiftDTO[] = [];

  if (refWeight !== null && refWeight > 0) {
    const setRows = sqlite
      .prepare(
        `SELECT w.id AS workout_id, w.date_iso, s.exercise_id, e.name AS exercise_name,
                e.muscle_group, e.load_mode, COALESCE(s.equipment, e.equipment) AS equipment,
                s.weight_kg, s.reps
         FROM fitness_workout_sets s
         JOIN fitness_workouts w ON w.id = s.workout_id
         JOIN fitness_exercises e ON e.id = s.exercise_id
         WHERE w.date_iso >= ? AND w.date_iso <= ?
           AND s.is_completed = 1 AND s.set_type != 'warmup'
           AND e.load_mode = 'weight' AND s.weight_kg > 0 AND s.reps > 0
         ORDER BY w.date_iso ASC, w.started_at ASC`
      )
      .all(start90, todayIso) as Array<{
      workout_id: number;
      date_iso: string;
      exercise_id: number;
      exercise_name: string;
      muscle_group: string;
      load_mode: string;
      equipment: string | null;
      weight_kg: number;
      reps: number;
    }>;

    const emaLookupWeight = (dateIso: string): number => {
      const exact = emaByDate.get(dateIso)?.emaWeightKg;
      if (exact != null) return exact;
      const prior = [...emaSeries].reverse().find((e) => e.dateIso <= dateIso);
      return prior?.emaWeightKg ?? refWeight;
    };

    const byExercise = new Map<
      string,
      {
        exerciseId: number;
        name: string;
        muscleGroup: MuscleGroup;
        equipment: ExerciseEquipment | null;
        setsCount: number;
        sessions: Array<{ dateIso: string; bestE1Rm: number; bw: number }>;
      }
    >();

    const perWorkoutBest = new Map<
      string,
      {
        workoutId: number;
        dateIso: string;
        exerciseId: number;
        name: string;
        muscleGroup: MuscleGroup;
        equipment: ExerciseEquipment | null;
        setsCount: number;
        bestE1Rm: number;
      }
    >();

    for (const row of setRows) {
      const e1Rm = computeEstimated1Rm(
        row.weight_kg * getEquipmentLoadMultiplier(row.equipment, row.exercise_name),
        row.reps
      );
      if (e1Rm <= 0) continue;
      const key = `${row.exercise_id}::${row.equipment ?? 'none'}`;
      const wKey = `${row.workout_id}::${key}`;
      const existing = perWorkoutBest.get(wKey);
      if (!existing) {
        perWorkoutBest.set(wKey, {
          workoutId: row.workout_id,
          dateIso: row.date_iso,
          exerciseId: row.exercise_id,
          name: row.exercise_name,
          muscleGroup: row.muscle_group as MuscleGroup,
          equipment: (row.equipment as ExerciseEquipment | null) ?? null,
          setsCount: 1,
          bestE1Rm: e1Rm,
        });
      } else {
        existing.setsCount += 1;
        if (e1Rm > existing.bestE1Rm) existing.bestE1Rm = e1Rm;
      }
    }

    for (const item of perWorkoutBest.values()) {
      const key = `${item.exerciseId}::${item.equipment ?? 'none'}`;
      const bw = emaLookupWeight(item.dateIso);
      const cur = byExercise.get(key);
      if (!cur) {
        byExercise.set(key, {
          exerciseId: item.exerciseId,
          name: item.name,
          muscleGroup: item.muscleGroup,
          equipment: item.equipment,
          setsCount: item.setsCount,
          sessions: [{ dateIso: item.dateIso, bestE1Rm: item.bestE1Rm, bw }],
        });
      } else {
        cur.setsCount += item.setsCount;
        cur.sessions.push({ dateIso: item.dateIso, bestE1Rm: item.bestE1Rm, bw });
      }
    }

    const topExercises = [...byExercise.values()]
      .filter((e) => e.sessions.length >= 2)
      .sort((a, b) => b.setsCount - a.setsCount || b.sessions.length - a.sessions.length)
      .slice(0, 6);

    for (const ex of topExercises) {
      ex.sessions.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
      const first = ex.sessions[0]!;
      const latest = ex.sessions.at(-1)!;
      const latestE1RmKg = round1(latest.bestE1Rm);
      const relativeRatioBw = round2(latest.bestE1Rm / refWeight);
      const firstRatio = first.bw > 0 ? first.bestE1Rm / first.bw : relativeRatioBw;
      const deltaRatio90d = round2(relativeRatioBw - firstRatio);
      const e1RmDelta = latest.bestE1Rm - first.bestE1Rm;
      const bwDelta = refWeight - first.bw;

      let driver: BodyRelativeLiftDTO['driver'] = 'stable';
      if (deltaRatio90d >= 0.03) {
        if (e1RmDelta > 1 && bwDelta < -0.4) driver = 'both';
        else if (bwDelta < -0.4 && e1RmDelta <= 1) driver = 'weight_down';
        else driver = 'strength_up';
      } else if (deltaRatio90d <= -0.03) {
        driver = 'regressing';
      }

      lifts.push({
        exerciseId: ex.exerciseId,
        name: ex.name,
        muscleGroup: ex.muscleGroup,
        equipment: ex.equipment,
        latestE1RmKg,
        relativeRatioBw,
        deltaRatio90d,
        driver,
      });
    }
  }

  // Climbing performance vs body weight (last 90d)
  const climbingRows = sqlite
    .prepare(
      `SELECT w.id AS workout_id, w.date_iso, r.colors_json, r.manual_grade, r.grade_score, r.is_completed
       FROM fitness_climbing_routes r
       JOIN fitness_workouts w ON w.id = r.workout_id
       WHERE w.date_iso >= ? AND w.date_iso <= ? AND r.is_completed = 1`
    )
    .all(start90, todayIso) as Array<{
    workout_id: number;
    date_iso: string;
    colors_json: string;
    manual_grade: string | null;
    grade_score: number;
    is_completed: number;
  }>;

  let climbing: BodyTelemetryDTO['relativePerformance']['climbing'] = null;
  if (climbingRows.length > 0) {
    const sessionsSet = new Set(climbingRows.map((r) => r.workout_id));
    const bestRow = [...climbingRows].sort((a, b) => b.grade_score - a.grade_score)[0]!;
    let bestColors: ReturnType<typeof normalizeClimbingColors> = [];
    try {
      bestColors = normalizeClimbingColors(JSON.parse(bestRow.colors_json));
    } catch {
      bestColors = [];
    }
    const bestGradeLabel = formatLocalizedClimbingRouteLabel(
      { colors: bestColors, manualGrade: bestRow.manual_grade },
      locale
    );

    const scores = climbingRows.map((r) => r.grade_score).filter((s) => s > 0).sort((a, b) => a - b);
    let consolidatedGradeLabel: string | null = null;
    if (scores.length > 0) {
      const medianScore = scores[Math.floor(scores.length * 0.6)]!;
      const closestRow = [...climbingRows].sort(
        (a, b) => Math.abs(a.grade_score - medianScore) - Math.abs(b.grade_score - medianScore)
      )[0]!;
      let cColors: ReturnType<typeof normalizeClimbingColors> = [];
      try {
        cColors = normalizeClimbingColors(JSON.parse(closestRow.colors_json));
      } catch {
        cColors = [];
      }
      consolidatedGradeLabel = formatLocalizedClimbingRouteLabel(
        { colors: cColors, manualGrade: closestRow.manual_grade },
        locale
      );
    }

    const weightAtBest =
      emaSeries.find((e) => e.dateIso === bestRow.date_iso)?.emaWeightKg ??
      [...emaSeries].reverse().find((e) => e.dateIso <= bestRow.date_iso)?.emaWeightKg ??
      null;
    const weightDeltaVsBestSendKg =
      refWeight !== null && weightAtBest !== null ? round1(refWeight - weightAtBest) : null;

    climbing = {
      sessions90d: sessionsSet.size,
      bestGradeLabel,
      consolidatedGradeLabel,
      weightAtBestSendKg: weightAtBest,
      weightDeltaVsBestSendKg,
    };
  }

  return { lifts, climbing };
}
