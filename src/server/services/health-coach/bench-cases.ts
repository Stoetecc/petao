import type Database from 'better-sqlite3';
import { safeJsonParse } from '../../../shared/math.js';
import type {
  CoachPeriod,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  WorkoutSetType,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import { buildDayFeatureMap, type DayFeatureVector } from '../analytics/correlations.js';
import {
  getPeriodRange,
  mean,
  round1,
  type HealthDailyRow,
  type WorkoutLogRow,
  type WorkoutSetRow,
} from '../analytics/health-features.js';
import { loadDailyCheckinRows } from '../checkins.js';
import { classifyWorkoutActivity } from '../fitness.js';

export type BenchCaseArchetype =
  | 'autonomic_drop'
  | 'high_load_acwr'
  | 'sleep_deficit'
  | 'climbing_or_discomfort'
  | 'peak_performance'
  | 'high_density';

export type BenchOutcomeKind =
  | 'sustained_strain'
  | 'recovered_or_progressed'
  | 'stable'
  | 'insufficient_followup';

export interface PostCaseOutcome48To72hDTO {
  readiness48To72hAvg: number | null;
  readinessDelta: number | null;
  hrv48To72hAvg: number | null;
  hrvDeltaMs: number | null;
  sleep48To72hAvgMin: number | null;
  workoutsIn72h: number;
  avgRirIn72h: number | null;
  prsIn72h: number;
  maxDiscomfortIn72h: number | null;
  outcomeKind: BenchOutcomeKind;
}

export interface HistoricalBenchCaseDTO {
  period: CoachPeriod;
  rangeStart: string;
  rangeEnd: string;
  archetype: BenchCaseArchetype;
  label: string;
  baseline: {
    readinessScore: number | null;
    hrvMs: number | null;
    sleepMinutes: number | null;
    trainingLoad: number | null;
    acwr: number | null;
    maxDiscomfortSeverity: number | null;
    workoutPrCount: number;
  };
  outcome48To72h: PostCaseOutcome48To72hDTO;
}

const ARCHETYPE_LABELS: Record<BenchCaseArchetype, string> = {
  autonomic_drop: 'Caída autonómica (HRV/Readiness)',
  high_load_acwr: 'Pico de carga / ACWR',
  sleep_deficit: 'Déficit agudo o deuda de sueño',
  climbing_or_discomfort: 'Escalada / molestia activa',
  peak_performance: 'Control positivo (alto rendimiento)',
  high_density: 'Caso representativo de alta densidad',
};

function loadDayMapForBench(params: {
  sqlite: Database.Database;
  timeZone: string;
  sleepGoalMinutes: number;
}): Map<string, DayFeatureVector> {
  const { sqlite, timeZone, sleepGoalMinutes } = params;

  const dailyRows = sqlite
    .prepare(
      `SELECT date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
              active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
              sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
              sleep_sessions, resting_hr_bpm, hrv_ms, spo2_avg_pct,
              respiratory_rate_brpm, skin_temp_deviation_c
       FROM health_daily_logs
       ORDER BY date_iso ASC`
    )
    .all() as Array<{
    date_iso: string;
    steps: number | null;
    distance_meters: number | null;
    active_calories_kcal: number | null;
    total_calories_kcal: number | null;
    active_minutes: number | null;
    sleep_minutes: number | null;
    sleep_deep_minutes: number | null;
    sleep_rem_minutes: number | null;
    sleep_light_minutes: number | null;
    sleep_awake_minutes: number | null;
    sleep_start_at: string | null;
    sleep_end_at: string | null;
    sleep_sessions: number | null;
    resting_hr_bpm: number | null;
    hrv_ms: number | null;
    spo2_avg_pct: number | null;
    respiratory_rate_brpm: number | null;
    skin_temp_deviation_c: number | null;
  }>;

  const dailyLogs: HealthDailyRow[] = dailyRows.map((r) => ({
    dateIso: r.date_iso,
    steps: r.steps,
    distanceMeters: r.distance_meters,
    activeCaloriesKcal: r.active_calories_kcal,
    totalCaloriesKcal: r.total_calories_kcal,
    activeMinutes: r.active_minutes,
    sleepMinutes: r.sleep_minutes,
    sleepDeepMinutes: r.sleep_deep_minutes,
    sleepRemMinutes: r.sleep_rem_minutes,
    sleepLightMinutes: r.sleep_light_minutes,
    sleepAwakeMinutes: r.sleep_awake_minutes,
    sleepStartAt: r.sleep_start_at,
    sleepEndAt: r.sleep_end_at,
    sleepSessions: r.sleep_sessions,
    restingHrBpm: r.resting_hr_bpm,
    hrvMs: r.hrv_ms,
    spo2AvgPct: r.spo2_avg_pct,
    respiratoryRateBrpm: r.respiratory_rate_brpm,
    skinTempDeviationC: r.skin_temp_deviation_c,
  }));

  const workoutRows = sqlite
    .prepare(
      `SELECT id, name, date_iso, started_at, duration_minutes, notes, pre_workout,
              source, exercise_type, distance_meters, avg_hr_bpm, calories_kcal
       FROM fitness_workouts
       ORDER BY date_iso ASC, started_at ASC`
    )
    .all() as Array<{
    id: number;
    name: string;
    date_iso: string;
    started_at: number;
    duration_minutes: number;
    notes: string | null;
    pre_workout: number;
    source: string;
    exercise_type: string | null;
    distance_meters: number | null;
    avg_hr_bpm: number | null;
    calories_kcal: number | null;
  }>;

  const setRows = sqlite
    .prepare(
      `SELECT s.workout_id, s.exercise_id, e.name AS exercise_name, e.muscle_group,
              e.secondary_muscles_json, e.load_mode, e.load_unit, s.equipment,
              s.set_type, s.weight_kg, s.reps, s.rir, s.is_completed, s.is_pr
       FROM fitness_workout_sets s
       JOIN fitness_exercises e ON e.id = s.exercise_id
       ORDER BY s.workout_id ASC, s.id ASC`
    )
    .all() as Array<{
    workout_id: number;
    exercise_id: number;
    exercise_name: string;
    muscle_group: MuscleGroup;
    secondary_muscles_json: string | null;
    load_mode: ExerciseLoadMode;
    load_unit: string | null;
    equipment: ExerciseEquipment | null;
    set_type: WorkoutSetType;
    weight_kg: number;
    reps: number;
    rir: number | null;
    is_completed: number;
    is_pr: number;
  }>;

  const setsByWorkout = new Map<number, WorkoutSetRow[]>();
  for (const s of setRows) {
    const arr = setsByWorkout.get(s.workout_id) ?? [];
    arr.push({
      exerciseId: s.exercise_id,
      exerciseName: s.exercise_name,
      muscleGroup: s.muscle_group,
      secondaryMuscles: safeJsonParse<MuscleGroup[]>(s.secondary_muscles_json, []),
      loadMode: s.load_mode,
      loadUnit: s.load_unit,
      loadLabel: null,
      equipment: s.equipment,
      setNumber: arr.length + 1,
      setType: s.set_type,
      weightKg: s.weight_kg,
      reps: s.reps,
      rir: s.rir,
      isCompleted: s.is_completed === 1,
      isPr: s.is_pr === 1,
    });
    setsByWorkout.set(s.workout_id, arr);
  }

  const routeRows = sqlite
    .prepare(
      `SELECT workout_id, grade_score, is_completed, attempts
       FROM fitness_climbing_routes
       ORDER BY workout_id ASC, route_number ASC, id ASC`
    )
    .all() as Array<{
    workout_id: number;
    grade_score: number;
    is_completed: number;
    attempts: number;
  }>;
  const routesByWorkout = new Map<
    number,
    Array<{
      routeNumber: number;
      colors: [];
      manualGrade: null;
      gradeScore: number;
      attempts: number;
      isCompleted: boolean;
      isPr: boolean;
      notes: null;
      label: string;
      displayLabel: string;
      shortBadge: string;
    }>
  >();
  for (const rt of routeRows) {
    const arr = routesByWorkout.get(rt.workout_id) ?? [];
    arr.push({
      routeNumber: arr.length + 1,
      colors: [],
      manualGrade: null,
      gradeScore: rt.grade_score,
      attempts: rt.attempts,
      isCompleted: rt.is_completed === 1,
      isPr: false,
      notes: null,
      label: '',
      displayLabel: '',
      shortBadge: '',
    });
    routesByWorkout.set(rt.workout_id, arr);
  }

  const workouts: WorkoutLogRow[] = workoutRows.map((w) => ({
    id: w.id,
    name: w.name,
    routineName: null,
    dateIso: w.date_iso,
    startedAt: w.started_at,
    durationMinutes: w.duration_minutes,
    notes: w.notes,
    preWorkout: w.pre_workout === 1,
    source: w.source,
    linkedSource: null,
    exerciseType: w.exercise_type,
    activityKind: classifyWorkoutActivity(w.source, w.exercise_type, w.name),
    distanceMeters: w.distance_meters,
    avgHrBpm: w.avg_hr_bpm,
    caloriesKcal: w.calories_kcal,
    activeZoneMinutes: null,
    sets: setsByWorkout.get(w.id) ?? [],
    climbingRoutes: routesByWorkout.get(w.id) ?? [],
  }));

  const allDates = [
    ...dailyLogs.map((d) => d.dateIso),
    ...workouts.map((w) => w.dateIso),
  ].sort();
  if (allDates.length === 0) return new Map();

  const startIso = allDates[0]!;
  const endIso = allDates[allDates.length - 1]!;
  const dailyCheckins = loadDailyCheckinRows(sqlite, startIso, endIso);

  return buildDayFeatureMap({
    dailyLogs,
    workouts,
    dailyCheckins,
    startIso,
    endIso,
    timeZone,
    sleepGoalMinutes,
  });
}

export function computePostCaseOutcome48To72h(params: {
  rangeEndIso: string;
  baselineDay: DayFeatureVector | undefined;
  dayMap: Map<string, DayFeatureVector>;
}): PostCaseOutcome48To72hDTO {
  const { rangeEndIso, baselineDay, dayMap } = params;
  const days1to3 = [1, 2, 3]
    .map((offset) => dayMap.get(shiftDateIso(rangeEndIso, offset)))
    .filter((d): d is DayFeatureVector => Boolean(d));
  const days2to3 = [2, 3]
    .map((offset) => dayMap.get(shiftDateIso(rangeEndIso, offset)))
    .filter((d): d is DayFeatureVector => Boolean(d));

  const readinessVals = days2to3
    .map((d) => d.readinessScore ?? null)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const hrvVals = days2to3
    .map((d) => d.hrvMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const sleepVals = days2to3
    .map((d) => d.sleepMinutes)
    .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
  const rirVals = days1to3
    .map((d) => d.workoutAvgRir)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const discomfortVals = days1to3
    .map((d) => d.maxDiscomfortSeverity)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const readiness48To72hAvg = readinessVals.length > 0 ? round1(mean(readinessVals)!) : null;
  const readinessDelta =
    readiness48To72hAvg !== null && baselineDay?.readinessScore != null
      ? round1(readiness48To72hAvg - baselineDay.readinessScore)
      : null;

  const hrv48To72hAvg = hrvVals.length > 0 ? round1(mean(hrvVals)!) : null;
  const hrvDeltaMs =
    hrv48To72hAvg !== null && baselineDay?.hrvMs != null
      ? round1(hrv48To72hAvg - baselineDay.hrvMs)
      : null;

  const sleep48To72hAvgMin = sleepVals.length > 0 ? Math.round(mean(sleepVals)!) : null;
  const workoutsIn72h = days1to3.filter((d) => d.hasLoadWorkout).length;
  const avgRirIn72h = rirVals.length > 0 ? round1(mean(rirVals)!) : null;
  const prsIn72h = days1to3.reduce((acc, d) => acc + d.workoutPrCount, 0);
  const maxDiscomfortIn72h = discomfortVals.length > 0 ? Math.max(...discomfortVals) : null;

  let outcomeKind: BenchOutcomeKind = 'stable';
  const hasFollowupData =
    readiness48To72hAvg !== null ||
    hrv48To72hAvg !== null ||
    sleep48To72hAvgMin !== null ||
    workoutsIn72h > 0 ||
    maxDiscomfortIn72h !== null;

  const hasStrongRebound =
    (readinessDelta !== null && readinessDelta >= 10) ||
    (hrvDeltaMs !== null && hrvDeltaMs >= 8);

  if (!hasFollowupData) {
    outcomeKind = 'insufficient_followup';
  } else if (
    (readiness48To72hAvg !== null && readiness48To72hAvg < 52 && !hasStrongRebound) ||
    (readinessDelta !== null && readinessDelta <= -8) ||
    (hrvDeltaMs !== null && hrvDeltaMs <= -6) ||
    (maxDiscomfortIn72h !== null && maxDiscomfortIn72h >= 3)
  ) {
    outcomeKind = 'sustained_strain';
  } else if (
    (readinessDelta !== null && readinessDelta >= 8) ||
    (hrvDeltaMs !== null && hrvDeltaMs >= 5) ||
    prsIn72h > 0 ||
    (readiness48To72hAvg !== null && readiness48To72hAvg >= 72)
  ) {
    outcomeKind = 'recovered_or_progressed';
  }

  return {
    readiness48To72hAvg,
    readinessDelta,
    hrv48To72hAvg,
    hrvDeltaMs,
    sleep48To72hAvgMin,
    workoutsIn72h,
    avgRirIn72h,
    prsIn72h,
    maxDiscomfortIn72h,
    outcomeKind,
  };
}

function dayDistance(aIso: string, bIso: string): number {
  const a = new Date(`${aIso}T00:00:00Z`).getTime();
  const b = new Date(`${bIso}T00:00:00Z`).getTime();
  return Math.abs(Math.round((a - b) / 86_400_000));
}

function dataDensityScore(d: DayFeatureVector): number {
  let score = 0;
  if (d.readinessScore != null) score += 2;
  if (d.hrvMs != null) score += 2;
  if (d.sleepMinutes != null && d.sleepMinutes > 0) score += 2;
  if (d.hasLoadWorkout) score += 2;
  if (d.workoutAvgRir != null) score += 1;
  if (d.hasCheckin) score += 1;
  if (d.acwr != null) score += 1;
  return score;
}

export function selectHistoricalBenchCases(params: {
  sqlite: Database.Database;
  timeZone: string;
  sleepGoalMinutes: number;
  period?: CoachPeriod;
  maxCases?: number;
  dayMapOverride?: Map<string, DayFeatureVector>;
}): HistoricalBenchCaseDTO[] {
  const period: CoachPeriod = params.period ?? 'day';
  const maxCases = Math.max(1, Math.min(10, params.maxCases ?? 4));
  const dayMap =
    params.dayMapOverride ??
    loadDayMapForBench({
      sqlite: params.sqlite,
      timeZone: params.timeZone,
      sleepGoalMinutes: params.sleepGoalMinutes,
    });

  const eligible = [...dayMap.values()]
    .filter((d) => {
      const followups = [1, 2, 3]
        .map((offset) => dayMap.get(shiftDateIso(d.dateIso, offset)))
        .filter((f): f is DayFeatureVector => Boolean(f));
      return followups.length >= 2 && dataDensityScore(d) >= 3;
    })
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  if (eligible.length === 0) return [];

  const chosen: Array<{ day: DayFeatureVector; archetype: BenchCaseArchetype; rangeStart: string; rangeEnd: string }> = [];

  const canPick = (d: DayFeatureVector): boolean => {
    const range = getPeriodRange(period, d.dateIso);
    for (const c of chosen) {
      if (period === 'day') {
        if (dayDistance(c.day.dateIso, d.dateIso) < 5) return false;
      } else if (c.rangeStart === range.rangeStart) {
        return false;
      }
    }
    return true;
  };

  const tryPick = (
    archetype: BenchCaseArchetype,
    candidates: DayFeatureVector[],
    scoreFn: (d: DayFeatureVector) => number
  ): void => {
    if (chosen.length >= maxCases) return;
    const ranked = candidates
      .filter(canPick)
      .sort((a, b) => scoreFn(b) - scoreFn(a));
    const best = ranked[0];
    if (!best) return;
    const range = getPeriodRange(period, best.dateIso);
    chosen.push({ day: best, archetype, rangeStart: range.rangeStart, rangeEnd: range.rangeEnd });
  };

  tryPick(
    'autonomic_drop',
    eligible.filter((d) => (d.readinessScore != null && d.readinessScore <= 62) || d.hrvMs != null),
    (d) => (d.readinessScore != null ? 100 - d.readinessScore : d.hrvMs != null ? 100 - d.hrvMs : -1)
  );
  tryPick(
    'high_load_acwr',
    eligible.filter((d) => (d.acwr != null && d.acwr >= 1.2) || (d.trainingLoad != null && d.trainingLoad >= 40)),
    (d) => (d.acwr ?? 0) * 50 + (d.trainingLoad ?? 0)
  );
  tryPick(
    'sleep_deficit',
    eligible.filter(
      (d) =>
        (d.sleepMinutes != null && d.sleepMinutes > 0 && d.sleepMinutes < params.sleepGoalMinutes - 60) ||
        (d.sleepDebt7dMinutes != null && d.sleepDebt7dMinutes >= 180)
    ),
    (d) =>
      (d.sleepDebt7dMinutes ?? 0) +
      (d.sleepMinutes != null ? Math.max(0, params.sleepGoalMinutes - d.sleepMinutes) * 2 : 0)
  );
  tryPick(
    'climbing_or_discomfort',
    eligible.filter((d) => d.hasClimbing || (d.maxDiscomfortSeverity != null && d.maxDiscomfortSeverity >= 2)),
    (d) => (d.maxDiscomfortSeverity ?? 0) * 10 + (d.hasClimbing ? 15 : 0) + d.climbingMinutes * 0.1
  );
  tryPick(
    'peak_performance',
    eligible.filter(
      (d) =>
        (d.readinessScore == null || d.readinessScore >= 72) &&
        (d.workoutPrCount > 0 || d.hasLoadWorkout)
    ),
    (d) => d.workoutPrCount * 30 + (d.readinessScore ?? 60) + (d.trainingLoad ?? 0) * 0.2
  );

  // Relleno con los días de mayor densidad si no se alcanzaron los maxCases solicitados
  if (chosen.length < maxCases) {
    const fillers = [...eligible].sort(
      (a, b) => dataDensityScore(b) - dataDensityScore(a) || b.dateIso.localeCompare(a.dateIso)
    );
    for (const f of fillers) {
      if (chosen.length >= maxCases) break;
      if (!canPick(f)) continue;
      const range = getPeriodRange(period, f.dateIso);
      chosen.push({
        day: f,
        archetype: 'high_density',
        rangeStart: range.rangeStart,
        rangeEnd: range.rangeEnd,
      });
    }
  }

  return chosen.map((c) => ({
    period,
    rangeStart: c.rangeStart,
    rangeEnd: c.rangeEnd,
    archetype: c.archetype,
    label: ARCHETYPE_LABELS[c.archetype],
    baseline: {
      readinessScore: c.day.readinessScore ?? null,
      hrvMs: c.day.hrvMs,
      sleepMinutes: c.day.sleepMinutes,
      trainingLoad: c.day.trainingLoad,
      acwr: c.day.acwr,
      maxDiscomfortSeverity: c.day.maxDiscomfortSeverity,
      workoutPrCount: c.day.workoutPrCount,
    },
    outcome48To72h: computePostCaseOutcome48To72h({
      rangeEndIso: c.rangeEnd,
      baselineDay: dayMap.get(c.rangeEnd) ?? c.day,
      dayMap,
    }),
  }));
}

export function loadOutcomeForPeriodEnd(params: {
  sqlite: Database.Database;
  timeZone: string;
  sleepGoalMinutes: number;
  rangeEndIso: string;
}): { baselineDay: DayFeatureVector | undefined; outcome48To72h: PostCaseOutcome48To72hDTO } {
  const dayMap = loadDayMapForBench({
    sqlite: params.sqlite,
    timeZone: params.timeZone,
    sleepGoalMinutes: params.sleepGoalMinutes,
  });
  const baselineDay = dayMap.get(params.rangeEndIso);
  return {
    baselineDay,
    outcome48To72h: computePostCaseOutcome48To72h({
      rangeEndIso: params.rangeEndIso,
      baselineDay,
      dayMap,
    }),
  };
}
