import type Database from 'better-sqlite3';
import type {
  FitnessHeatmapActivityBreakdownDTO,
  FitnessOverviewDTO,
  FitnessSummaryDTO,
  FitnessWorkoutDTO,
  HealthOverviewDTO,
  WorkoutActivityKind,
} from '../../../shared/types.js';
import { getIsoWeekKey, getTodayIsoMadrid, shiftDateIso } from '../../utils/time.js';
import { computeBodySummary, listBodyMetrics } from './body-metrics.js';
import { countClimbingPrsInYear } from './climbing.js';
import { buildExercisePrecomputedMaps, listExercises } from './exercises.js';
import { listRoutines } from './routines.js';
import {
  ACTIVITY_DISPLAY_ORDER,
  classifyWorkoutActivity,
  computeEffectiveSetVolumeKg,
  round1,
  type FitnessDbContext,
} from './shared.js';
import { listWorkouts } from './workouts.js';

function getMondayIso(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const day = dt.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return shiftDateIso(dateIso, diffToMonday);
}

function computeWeeklyStreak(sqlite: Database.Database, todayIso: string): number {
  const rows = sqlite
    .prepare('SELECT DISTINCT date_iso FROM fitness_workouts WHERE date_iso <= ? ORDER BY date_iso DESC')
    .all(todayIso) as Array<{ date_iso: string }>;
  if (rows.length === 0) return 0;

  const activeWeeks = new Set(rows.map((r) => getIsoWeekKey(r.date_iso)));
  let cursorMonday = getMondayIso(todayIso);
  let currentWeekKey = getIsoWeekKey(cursorMonday);

  if (!activeWeeks.has(currentWeekKey)) {
    cursorMonday = shiftDateIso(cursorMonday, -7);
    currentWeekKey = getIsoWeekKey(cursorMonday);
    if (!activeWeeks.has(currentWeekKey)) return 0;
  }

  let streak = 0;
  while (activeWeeks.has(getIsoWeekKey(cursorMonday))) {
    streak += 1;
    cursorMonday = shiftDateIso(cursorMonday, -7);
  }
  return streak;
}

function buildHeatmap(
  sqlite: Database.Database,
  todayIso: string,
  year: number | null
): {
  heatmap365: Array<{
    date: string;
    count: number;
    minutes: number;
    volumeKg: number;
    level: 0 | 1 | 2 | 3 | 4;
    activities: FitnessHeatmapActivityBreakdownDTO[];
  }>;
  availableYears: number[];
} {
  const currentYear = Number(todayIso.slice(0, 4));
  const yearsRows = sqlite
    .prepare(
      'SELECT DISTINCT CAST(substr(date_iso, 1, 4) AS INTEGER) AS y FROM fitness_workouts ORDER BY y DESC'
    )
    .all() as Array<{ y: number }>;
  const yearSet = new Set<number>([currentYear, ...yearsRows.map((r) => r.y).filter(Boolean)]);
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);

  const startIso = year ? `${year}-01-01` : shiftDateIso(todayIso, -364);
  const endIso = year ? `${year}-12-31` : todayIso;

  const workoutRows = sqlite
    .prepare(
      `SELECT w.date_iso, w.duration_minutes, w.source, w.exercise_type, w.name
       FROM fitness_workouts w
       WHERE w.date_iso >= ? AND w.date_iso <= ?`
    )
    .all(startIso, endIso) as Array<{
    date_iso: string;
    duration_minutes: number;
    source: string;
    exercise_type: string | null;
    name: string;
  }>;

  const volRows = sqlite
    .prepare(
      `SELECT w.date_iso,
              e.name AS exercise_name,
              e.load_mode,
              COALESCE(s.equipment, e.equipment) AS eff_equipment,
              s.weight_kg,
              s.reps
       FROM fitness_workout_sets s
       JOIN fitness_workouts w ON w.id = s.workout_id
       JOIN fitness_exercises e ON e.id = s.exercise_id
       WHERE s.is_completed = 1 AND s.set_type != 'warmup' AND w.date_iso >= ? AND w.date_iso <= ?`
    )
    .all(startIso, endIso) as Array<{
    date_iso: string;
    exercise_name: string;
    load_mode: string;
    eff_equipment: string | null;
    weight_kg: number;
    reps: number;
  }>;

  const dayMap = new Map<
    string,
    {
      workouts: number;
      minutes: number;
      volumeKg: number;
      byKind: Map<WorkoutActivityKind, { count: number; minutes: number }>;
    }
  >();

  for (const w of workoutRows) {
    let cur = dayMap.get(w.date_iso);
    if (!cur) {
      cur = { workouts: 0, minutes: 0, volumeKg: 0, byKind: new Map() };
      dayMap.set(w.date_iso, cur);
    }
    cur.workouts += 1;
    cur.minutes += w.duration_minutes;
    const kind = classifyWorkoutActivity(w.source, w.exercise_type, w.name);
    const kindAcc = cur.byKind.get(kind) ?? { count: 0, minutes: 0 };
    kindAcc.count += 1;
    kindAcc.minutes += w.duration_minutes;
    cur.byKind.set(kind, kindAcc);
  }

  for (const v of volRows) {
    const cur = dayMap.get(v.date_iso);
    if (!cur) continue;
    cur.volumeKg = round1(
      cur.volumeKg +
        computeEffectiveSetVolumeKg(
          v.load_mode,
          v.weight_kg,
          v.reps,
          v.eff_equipment,
          v.exercise_name
        )
    );
  }

  const cells: Array<{
    date: string;
    count: number;
    minutes: number;
    volumeKg: number;
    level: 0 | 1 | 2 | 3 | 4;
    activities: FitnessHeatmapActivityBreakdownDTO[];
  }> = [];

  let cursor = startIso;
  while (cursor <= endIso) {
    const d = dayMap.get(cursor);
    const count = d?.workouts ?? 0;
    const minutes = d?.minutes ?? 0;
    const volumeKg = d?.volumeKg ?? 0;
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (count > 0) {
      if (volumeKg >= 10000 || minutes >= 75) level = 4;
      else if (volumeKg >= 5000 || minutes >= 50) level = 3;
      else if (volumeKg >= 2000 || minutes >= 30) level = 2;
      else level = 1;
    }
    const activities: FitnessHeatmapActivityBreakdownDTO[] = [];
    if (d) {
      for (const kind of ACTIVITY_DISPLAY_ORDER) {
        const item = d.byKind.get(kind);
        if (item && item.count > 0) {
          activities.push({ kind, count: item.count, minutes: item.minutes });
        }
      }
    }
    cells.push({ date: cursor, count, minutes, volumeKg, level, activities });
    cursor = shiftDateIso(cursor, 1);
  }

  return { heatmap365: cells, availableYears };
}

export function getSummary(
  ctx: FitnessDbContext,
  todayIso = getTodayIsoMadrid(new Date(), ctx.timeZone)
): FitnessSummaryDTO {
  const currentYearPrefix = `${todayIso.slice(0, 4)}-%`;
  const currentMonthPrefix = `${todayIso.slice(0, 7)}-%`;
  const weekStartIso = getMondayIso(todayIso);

  const totals = ctx.sqlite
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN date_iso LIKE ? THEN 1 ELSE 0 END) AS this_year,
              SUM(CASE WHEN date_iso LIKE ? THEN 1 ELSE 0 END) AS this_month,
              SUM(CASE WHEN date_iso >= ? AND date_iso <= ? THEN 1 ELSE 0 END) AS this_week,
              SUM(CASE WHEN date_iso LIKE ? THEN duration_minutes ELSE 0 END) AS minutes_year
       FROM fitness_workouts
       WHERE date_iso <= ?`
    )
    .get(currentYearPrefix, currentMonthPrefix, weekStartIso, todayIso, currentYearPrefix, todayIso) as {
    total: number;
    this_year: number | null;
    this_month: number | null;
    this_week: number | null;
    minutes_year: number | null;
  };

  const currentYear = todayIso.slice(0, 4);
  const currentYearStart = `${currentYear}-01-01`;
  const currentYearEnd = `${currentYear}-12-31`;

  const summarySetRows = ctx.sqlite
    .prepare(
      `SELECT w.date_iso,
              e.name AS exercise_name,
              e.load_mode,
              COALESCE(s.equipment, e.equipment) AS eff_equipment,
              s.weight_kg,
              s.reps,
              s.is_pr
       FROM fitness_workout_sets s
       JOIN fitness_workouts w ON w.id = s.workout_id
       JOIN fitness_exercises e ON e.id = s.exercise_id
       WHERE s.is_completed = 1 AND s.set_type != 'warmup' AND w.date_iso >= ? AND w.date_iso <= ?`
    )
    .all(
      weekStartIso < currentYearStart ? weekStartIso : currentYearStart,
      todayIso
    ) as Array<{
    date_iso: string;
    exercise_name: string;
    load_mode: string;
    eff_equipment: string | null;
    weight_kg: number;
    reps: number;
    is_pr: number;
  }>;

  let volYear = 0;
  let volMonth = 0;
  let volWeek = 0;
  let prsYear = 0;
  const yearPrefix = currentYearPrefix.slice(0, -1);
  const monthPrefix = currentMonthPrefix.slice(0, -1);
  for (const s of summarySetRows) {
    const vol = computeEffectiveSetVolumeKg(
      s.load_mode,
      s.weight_kg,
      s.reps,
      s.eff_equipment,
      s.exercise_name
    );
    if (s.date_iso.startsWith(yearPrefix)) {
      volYear += vol;
      if (s.is_pr === 1) prsYear += 1;
    }
    if (s.date_iso.startsWith(monthPrefix)) {
      volMonth += vol;
    }
    if (s.date_iso >= weekStartIso && s.date_iso <= todayIso) {
      volWeek += vol;
    }
  }
  const climbPrsYear = countClimbingPrsInYear(ctx.sqlite, currentYearStart, currentYearEnd);
  const currentStreakWeeks = computeWeeklyStreak(ctx.sqlite, todayIso);
  const { latestWeightKg, weightDelta30dKg, latestBodyFatPct, latestWaistCm } =
    computeBodySummary(ctx.sqlite, todayIso);

  return {
    workoutsTotal: totals.total ?? 0,
    workoutsThisYear: totals.this_year ?? 0,
    workoutsThisMonth: totals.this_month ?? 0,
    workoutsThisWeek: totals.this_week ?? 0,
    minutesThisYear: totals.minutes_year ?? 0,
    volumeKgThisYear: round1(volYear),
    volumeKgThisMonth: round1(volMonth),
    volumeKgThisWeek: round1(volWeek),
    prsThisYear: prsYear + climbPrsYear,
    currentStreakWeeks,
    latestWeightKg,
    weightDelta30dKg,
    latestBodyFatPct,
    latestWaistCm,
  };
}

export function getOverview(
  ctx: FitnessDbContext,
  year: number | null = null,
  healthOverviewProvider: ((year: number | null) => HealthOverviewDTO) | null = null
): FitnessOverviewDTO {
  const todayIso = getTodayIsoMadrid(new Date(), ctx.timeZone);
  const summary = getSummary(ctx, todayIso);
  const precomputeIdRows = ctx.sqlite
    .prepare(
      `SELECT id FROM fitness_exercises WHERE archived = 0
       UNION
       SELECT ri.exercise_id AS id
       FROM fitness_routine_items ri
       JOIN fitness_routines r ON r.id = ri.routine_id
       WHERE r.archived = 0`
    )
    .all() as Array<{ id: number }>;
  const precomputed = buildExercisePrecomputedMaps(
    ctx.sqlite,
    precomputeIdRows.map((r) => r.id)
  );
  const exercises = listExercises(ctx, false, { precomputed });
  const routines = listRoutines(ctx, false, { precomputed });
  const recentWorkouts = listWorkouts(ctx, { limit: 30 });
  const bodyMetricsList = listBodyMetrics(ctx, 180);
  const { heatmap365, availableYears } = buildHeatmap(ctx.sqlite, todayIso, year);

  return {
    summary,
    exercises,
    routines,
    recentWorkouts,
    bodyMetrics: bodyMetricsList,
    heatmap365,
    availableYears,
    heatmapYear: year,
    health: healthOverviewProvider
      ? healthOverviewProvider(year)
      : {
          today: {
            stepsToday: null,
            activeMinutesToday: null,
            activeCaloriesToday: null,
            sleepMinutesLastNight: null,
            sleepDateIso: null,
            restingHrBpm: null,
            hrvMs: null,
            avgSteps7d: null,
            avgSleepMinutes7d: null,
            googleHealthConnected: false,
          },
          logs: [],
          availableYears: [Number(todayIso.slice(0, 4))],
          heatmapYear: year,
          stepsHeatmap365: [],
        },
  };
}

export function getDashboardData(ctx: FitnessDbContext): {
  recentWorkouts: FitnessWorkoutDTO[];
  fitnessSummary: {
    workoutsThisWeek: number;
    workoutsThisYear: number;
    volumeKgThisWeek: number;
    latestWeightKg: number | null;
    weightDelta30dKg: number | null;
  };
} {
  const summary = getSummary(ctx);
  const recentWorkouts = listWorkouts(ctx, { limit: 3 });
  return {
    recentWorkouts,
    fitnessSummary: {
      workoutsThisWeek: summary.workoutsThisWeek,
      workoutsThisYear: summary.workoutsThisYear,
      volumeKgThisWeek: summary.volumeKgThisWeek,
      latestWeightKg: summary.latestWeightKg,
      weightDelta30dKg: summary.weightDelta30dKg,
    },
  };
}
