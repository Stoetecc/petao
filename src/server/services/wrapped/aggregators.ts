import type Database from 'better-sqlite3';
import {
  CLIMBING_COLOR_IDS,
  CLIMBING_LEVEL_BY_ID,
  formatClimbingRouteLabel,
  formatClimbingRouteShortBadge,
  normalizeClimbingColors,
  normalizeManualClimbingGrade,
} from '../../../shared/climbing.js';
import {
  ESSENTIAL_SUBGROUP_IDS,
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUP_VISUALS,
  MUSCLE_SUBGROUP_BY_ID,
  STRENGTH_MUSCLE_GROUPS,
  inferExerciseClassification,
  isValidMuscleSubgroup,
  type MuscleSubgroup,
} from '../../../shared/muscle-taxonomy.js';
import type {
  AnnualWrappedPayloadDTO,
  ClimbingColorId,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  WorkoutActivityKind,
  WorkoutPerceivedDifficulty,
  WorkoutSetType,
} from '../../../shared/types.js';
import {
  getIsoWeekKey,
  getLocalDatePartsInTz,
  shiftDateIso,
} from '../../utils/time.js';
import type { HealthDailyRow, WorkoutLogRow, WorkoutSetRow } from '../analytics/health-features.js';
import {
  classifyWorkoutActivity,
  computeEffectiveSetVolumeKg,
  computeEstimated1Rm,
  round1,
} from '../fitness/shared.js';
import type { WrappedCardioWorkoutInput } from './cardio-routes.js';
import { aggregateAnnualHealthAndHabits } from './health-habits-aggregator.js';
import {
  EQUIPMENT_LABELS_ES,
  MONTH_SHORT_ES,
  WEEKDAY_NAMES_ES,
  avgOf,
  formatMonthLabel,
  formatTonnageEquivalence,
  formatVerticalEquivalence,
  getTimeSlotLabel,
} from './helpers.js';

const VALID_PERCEIVED_DIFFICULTIES = new Set<WorkoutPerceivedDifficulty>([
  'easy',
  'just_right',
  'hard',
  'max_effort',
]);

export interface MusicCandidateWorkout {
  id: number;
  name: string;
  startedAt: number;
  finishedAt: number | null;
  durationMinutes: number;
  hasPr: boolean;
  prLabel: string;
}

export interface ExactPrMoment {
  id: string;
  at: number;
  label: string;
}

export interface CoreWrappedAggregation {
  totalWorkouts: number;
  strengthSessions: number;
  climbingSessions: number;
  otherSessions: number;
  activeDays: number;
  totalMinutes: number;
  totalHours: number;
  bestWeeklyStreak: number;
  favoriteWeekday: string | null;
  favoriteTimeSlot: string | null;
  peakMonth: { monthLabel: string; workouts: number } | null;
  monthlyWorkouts: Array<{ month: number; label: string; workouts: number }>;
  yearOverYear: AnnualWrappedPayloadDTO['overview']['yearOverYear'];
  topRoutine: { name: string; count: number } | null;
  walkingSessions: number;
  walkingKm: number;
  perceivedDifficulty: NonNullable<AnnualWrappedPayloadDTO['overview']['perceivedDifficulty']> | null;
  totalVolumeKg: number;
  volumeTons: number;
  equivalenceLabel: string;
  totalSets: number;
  totalStrengthPrs: number;
  topExercise: { name: string; setsCount: number; volumeKg: number } | null;
  biggestE1RmGain: AnnualWrappedPayloadDTO['strength']['biggestE1RmGain'];
  avgRir: number | null;
  failureOrDropSets: number;
  preWorkoutSessions: number;
  preWorkoutPct: number | null;
  favoriteEquipment: { id: string; label: string; setsCount: number } | null;
  avgWorkoutHrBpm: number | null;
  totalWorkoutCaloriesKcal: number;
  totalEffectiveMuscleSets: number;
  topGroups: AnnualWrappedPayloadDTO['anatomy']['topGroups'];
  neglectedGroup: AnnualWrappedPayloadDTO['anatomy']['neglectedGroup'];
  topSubgroups: NonNullable<AnnualWrappedPayloadDTO['anatomy']['topSubgroups']>;
  neglectedEssentialSubgroup: AnnualWrappedPayloadDTO['anatomy']['neglectedEssentialSubgroup'];
  cardioWorkouts: WrappedCardioWorkoutInput[];
  totalRoutes: number;
  completedRoutes: number;
  sendRatePct: number | null;
  flashCount: number;
  flashRatePct: number | null;
  totalAttempts: number;
  climbPrCount: number;
  bestGradeLabel: string | null;
  verticalMetersEst: number;
  verticalEquivalence: string;
  colorBreakdown: AnnualWrappedPayloadDTO['climbing']['colorBreakdown'];
  nemesisRoute: AnnualWrappedPayloadDTO['climbing']['nemesisRoute'];
  healthLogsForAnalytics: HealthDailyRow[];
  health: AnnualWrappedPayloadDTO['health'];
  checkinDays: number;
  habitsAndBody: AnnualWrappedPayloadDTO['habitsAndBody'];
  musicCandidateWorkouts: MusicCandidateWorkout[];
  exactPrMoments: ExactPrMoment[];
}

export function aggregateCoreWrappedData(
  sqlite: Database.Database,
  params: {
    year: number;
    timeZone: string;
    weeklyGoal: number;
    healthModuleEnabled: boolean;
  }
): CoreWrappedAggregation {
  const { year, timeZone, weeklyGoal, healthModuleEnabled } = params;
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  // 1. Cargar entrenamientos del año completo
  const workoutRows = sqlite
    .prepare(
      `SELECT w.id, w.routine_id, r.name AS routine_name, w.name, w.date_iso,
              w.started_at, w.finished_at, w.duration_minutes, w.notes, w.pre_workout,
              w.perceived_difficulty, w.source, w.linked_source, w.exercise_type,
              w.calories_kcal, w.avg_hr_bpm, w.active_zone_minutes, w.distance_meters,
              w.elevation_gain_meters
       FROM fitness_workouts w
       LEFT JOIN fitness_routines r ON r.id = w.routine_id
       WHERE w.date_iso >= ? AND w.date_iso <= ?
       ORDER BY w.date_iso ASC, w.started_at ASC, w.id ASC`
    )
    .all(yearStart, yearEnd) as Array<{
    id: number;
    routine_id: number | null;
    routine_name: string | null;
    name: string;
    date_iso: string;
    started_at: number;
    finished_at: number | null;
    duration_minutes: number;
    notes: string | null;
    pre_workout: number;
    perceived_difficulty: string | null;
    source: string;
    linked_source: string | null;
    exercise_type: string | null;
    calories_kcal: number | null;
    avg_hr_bpm: number | null;
    active_zone_minutes: number | null;
    distance_meters: number | null;
    elevation_gain_meters: number | null;
  }>;

  const workoutIds = workoutRows.map((w) => w.id);
  const setsByWorkout = new Map<
    number,
    Array<
      WorkoutSetRow & {
        id: number;
        completedAt: number | null;
        primarySubgroup: MuscleSubgroup | null;
        secondarySubgroups: MuscleSubgroup[];
      }
    >
  >();
  const routesByWorkout = new Map<
    number,
    Array<{
      id: number;
      routeNumber: number;
      colors: ClimbingColorId[];
      manualGrade: string | null;
      gradeScore: number;
      displayLabel: string;
      shortBadge: string;
      attempts: number;
      isCompleted: boolean;
      isPr: boolean;
      completedAt: number | null;
    }>
  >();

  for (let i = 0; i < workoutIds.length; i += 400) {
    const slice = workoutIds.slice(i, i + 400);
    const placeholders = slice.map(() => '?').join(',');
    const setRows = sqlite
      .prepare(
        `SELECT s.id, s.workout_id, s.exercise_id, e.name AS exercise_name,
                e.muscle_group, e.secondary_muscles_json,
                e.primary_subgroups_json, e.secondary_subgroups_json,
                COALESCE(s.equipment, e.equipment) AS eff_equipment,
                e.load_mode, e.load_unit, s.load_label,
                s.set_number, s.set_type, s.weight_kg, s.reps, s.rir,
                s.is_completed, s.is_pr, s.completed_at
         FROM fitness_workout_sets s
         JOIN fitness_exercises e ON e.id = s.exercise_id
         WHERE s.workout_id IN (${placeholders})
         ORDER BY s.workout_id ASC, s.id ASC`
      )
      .all(...slice) as Array<{
      id: number;
      workout_id: number;
      exercise_id: number;
      exercise_name: string;
      muscle_group: string;
      secondary_muscles_json: string | null;
      primary_subgroups_json: string | null;
      secondary_subgroups_json: string | null;
      eff_equipment: string | null;
      load_mode: string;
      load_unit: string | null;
      load_label: string | null;
      set_number: number;
      set_type: string;
      weight_kg: number;
      reps: number;
      rir: number | null;
      is_completed: number;
      is_pr: number;
      completed_at: number | null;
    }>;

    for (const s of setRows) {
      let secondaryMuscles: MuscleGroup[] = [];
      if (s.secondary_muscles_json) {
        try {
          const parsed = JSON.parse(s.secondary_muscles_json);
          if (Array.isArray(parsed)) {
            secondaryMuscles = parsed.filter((x): x is MuscleGroup => typeof x === 'string');
          }
        } catch {
          secondaryMuscles = [];
        }
      }

      let primarySubgroup: MuscleSubgroup | null = null;
      if (s.primary_subgroups_json) {
        try {
          const parsed = JSON.parse(s.primary_subgroups_json);
          if (Array.isArray(parsed)) {
            const first = parsed.find(
              (x): x is MuscleSubgroup => typeof x === 'string' && isValidMuscleSubgroup(x)
            );
            primarySubgroup = first ?? null;
          }
        } catch {
          primarySubgroup = null;
        }
      }
      let secondarySubgroups: MuscleSubgroup[] = [];
      if (s.secondary_subgroups_json) {
        try {
          const parsed = JSON.parse(s.secondary_subgroups_json);
          if (Array.isArray(parsed)) {
            secondarySubgroups = parsed.filter(
              (x): x is MuscleSubgroup => typeof x === 'string' && isValidMuscleSubgroup(x)
            );
          }
        } catch {
          secondarySubgroups = [];
        }
      }
      if (!primarySubgroup) {
        const inferred = inferExerciseClassification({
          name: s.exercise_name,
          muscleGroup: s.muscle_group as MuscleGroup,
          equipment: s.eff_equipment as ExerciseEquipment | null,
        });
        primarySubgroup = inferred.primarySubgroups[0] ?? null;
        if (secondarySubgroups.length === 0) {
          secondarySubgroups = inferred.secondarySubgroups;
        }
      }

      const list = setsByWorkout.get(s.workout_id) ?? [];
      list.push({
        id: s.id,
        exerciseId: s.exercise_id,
        exerciseName: s.exercise_name,
        muscleGroup: s.muscle_group as MuscleGroup,
        secondaryMuscles,
        primarySubgroup,
        secondarySubgroups,
        equipment: s.eff_equipment as ExerciseEquipment | null,
        loadMode: (s.load_mode || 'weight') as ExerciseLoadMode,
        loadUnit: s.load_unit,
        loadLabel: s.load_label,
        setNumber: s.set_number,
        setType: s.set_type as WorkoutSetType,
        weightKg: round1(s.weight_kg),
        reps: s.reps,
        rir: s.rir,
        isCompleted: s.is_completed === 1,
        isPr: s.is_pr === 1,
        completedAt: s.completed_at ?? null,
      });
      setsByWorkout.set(s.workout_id, list);
    }

    const routeRows = sqlite
      .prepare(
        `SELECT id, workout_id, route_number, colors_json, manual_grade, grade_score,
                attempts, is_completed, is_pr, completed_at
         FROM fitness_climbing_routes
         WHERE workout_id IN (${placeholders})
         ORDER BY workout_id ASC, route_number ASC, id ASC`
      )
      .all(...slice) as Array<{
      id: number;
      workout_id: number;
      route_number: number;
      colors_json: string;
      manual_grade: string | null;
      grade_score: number;
      attempts: number;
      is_completed: number;
      is_pr: number;
      completed_at: number | null;
    }>;

    for (const r of routeRows) {
      let colors: ClimbingColorId[] = [];
      try {
        const parsed = JSON.parse(r.colors_json);
        if (Array.isArray(parsed)) colors = normalizeClimbingColors(parsed);
      } catch {
        colors = [];
      }
      const manualGrade = normalizeManualClimbingGrade(r.manual_grade);
      const list = routesByWorkout.get(r.workout_id) ?? [];
      list.push({
        id: r.id,
        routeNumber: r.route_number,
        colors,
        manualGrade,
        gradeScore: r.grade_score,
        displayLabel: formatClimbingRouteLabel({ colors, manualGrade }),
        shortBadge: formatClimbingRouteShortBadge({ colors, manualGrade }),
        attempts: r.attempts,
        isCompleted: r.is_completed === 1,
        isPr: r.is_pr === 1,
        completedAt: r.completed_at ?? null,
      });
      routesByWorkout.set(r.workout_id, list);
    }
  }

  // 2. Overview, Fuerza, Anatomía (grupos + 31 subgrupos) y Escalada
  const activeDaySet = new Set<string>();
  const weekdayCounts = new Array<number>(7).fill(0);
  const timeSlotCounts = new Map<string, number>();
  const monthCounts = new Map<string, number>();
  const weekWorkoutCounts = new Map<string, number>();

  let strengthSessions = 0;
  let climbingSessions = 0;
  let otherSessions = 0;
  let walkingSessions = 0;
  let walkingDistanceM = 0;
  let totalMinutes = 0;
  let preWorkoutSessions = 0;
  const routineCounts = new Map<string, number>();
  const workoutHrVals: number[] = [];
  let totalWorkoutCaloriesKcal = 0;
  const perceivedCounts: Partial<Record<WorkoutPerceivedDifficulty, number>> = {};
  let perceivedTotal = 0;

  let totalVolumeKg = 0;
  let totalSets = 0;
  let totalStrengthPrs = 0;
  const rirVals: number[] = [];
  let failureOrDropSets = 0;
  const equipmentCounts = new Map<string, number>();

  const exerciseAgg = new Map<string, { name: string; setsCount: number; volumeKg: number }>();
  const exerciseTimeline = new Map<
    string,
    { name: string; firstE1Rm: number; bestE1Rm: number; sessions: number }
  >();
  const muscleEffectiveSets = new Map<MuscleGroup, number>();
  const subgroupEffectiveSets = new Map<MuscleSubgroup, number>();

  let totalRoutes = 0;
  let completedRoutes = 0;
  let flashCount = 0;
  let totalAttempts = 0;
  let climbPrCount = 0;
  let bestClimbScore = 0;
  let bestGradeLabel: string | null = null;
  const colorStats = new Map<ClimbingColorId, { count: number; completedCount: number }>();
  let nemesisRoute: { label: string; attempts: number; dateIso: string; isCompleted: boolean } | null = null;
  let nemesisProjectRoute: { label: string; attempts: number; dateIso: string; isCompleted: boolean } | null = null;

  const musicCandidateWorkouts: MusicCandidateWorkout[] = [];
  const exactPrMoments: ExactPrMoment[] = [];
  const hydratedWorkoutsForAnalytics: WorkoutLogRow[] = [];
  const cardioWorkouts: WrappedCardioWorkoutInput[] = [];

  for (const w of workoutRows) {
    const sets = setsByWorkout.get(w.id) ?? [];
    const routes = routesByWorkout.get(w.id) ?? [];
    const kind: WorkoutActivityKind =
      routes.length > 0
        ? 'indoor_climbing'
        : classifyWorkoutActivity(w.source, w.exercise_type, w.name);

    hydratedWorkoutsForAnalytics.push({
      id: w.id,
      dateIso: w.date_iso,
      startedAt: w.started_at,
      durationMinutes: w.duration_minutes,
      name: w.name,
      routineId: w.routine_id,
      routineName: w.routine_name,
      preWorkout: w.pre_workout === 1,
      notes: w.notes,
      source: w.source,
      exerciseType: w.exercise_type,
      activityKind: kind,
      linkedSource: w.linked_source,
      caloriesKcal: w.calories_kcal,
      avgHrBpm: w.avg_hr_bpm,
      activeZoneMinutes: w.active_zone_minutes,
      sets,
      climbingRoutes: routes,
    });

    cardioWorkouts.push({
      id: w.id,
      name: w.name,
      date_iso: w.date_iso,
      duration_minutes: w.duration_minutes,
      source: w.source,
      exercise_type: w.exercise_type,
      avg_hr_bpm: w.avg_hr_bpm,
      distance_meters: w.distance_meters,
      elevation_gain_meters: w.elevation_gain_meters,
      activityKind: kind,
      setsCount: sets.length,
      routesCount: routes.length,
    });

    if (kind === 'walking') {
      walkingSessions += 1;
      if (w.distance_meters != null && w.distance_meters > 0) {
        walkingDistanceM += w.distance_meters;
      }
      continue;
    }

    activeDaySet.add(w.date_iso);
    totalMinutes += Math.max(0, w.duration_minutes);
    if (w.pre_workout === 1) preWorkoutSessions += 1;
    if (
      w.perceived_difficulty &&
      VALID_PERCEIVED_DIFFICULTIES.has(w.perceived_difficulty as WorkoutPerceivedDifficulty)
    ) {
      const pd = w.perceived_difficulty as WorkoutPerceivedDifficulty;
      perceivedCounts[pd] = (perceivedCounts[pd] ?? 0) + 1;
      perceivedTotal += 1;
    }
    if (w.routine_name && w.routine_name.trim()) {
      const rName = w.routine_name.trim();
      routineCounts.set(rName, (routineCounts.get(rName) ?? 0) + 1);
    }
    if (w.avg_hr_bpm != null && w.avg_hr_bpm > 0) {
      workoutHrVals.push(w.avg_hr_bpm);
    }
    if (w.calories_kcal != null && w.calories_kcal > 0) {
      totalWorkoutCaloriesKcal += w.calories_kcal;
    }
    const parts = getLocalDatePartsInTz(w.started_at, timeZone);
    weekdayCounts[parts.weekday] = (weekdayCounts[parts.weekday] ?? 0) + 1;
    const slot = getTimeSlotLabel(parts.hour);
    timeSlotCounts.set(slot, (timeSlotCounts.get(slot) ?? 0) + 1);
    const monthKey = w.date_iso.slice(0, 7);
    monthCounts.set(monthKey, (monthCounts.get(monthKey) ?? 0) + 1);
    const wkKey = getIsoWeekKey(w.date_iso);
    weekWorkoutCounts.set(wkKey, (weekWorkoutCounts.get(wkKey) ?? 0) + 1);

    if (kind === 'indoor_climbing') climbingSessions += 1;
    else if (kind === 'strength' || sets.length > 0) strengthSessions += 1;
    else otherSessions += 1;

    const completedSets = sets.filter((s) => s.isCompleted);
    const effectiveSets = completedSets.filter((s) => s.setType !== 'warmup');
    totalSets += effectiveSets.length;
    const sessionStrengthPrs = effectiveSets.filter((s) => s.isPr).length;
    totalStrengthPrs += sessionStrengthPrs;

    const sessionBestByEx = new Map<string, { name: string; e1rm: number }>();
    for (const s of effectiveSets) {
      const vol = computeEffectiveSetVolumeKg(s.loadMode, s.weightKg, s.reps, s.equipment);
      totalVolumeKg += vol;
      const exKey = `${s.exerciseId}`;
      const curEx = exerciseAgg.get(exKey) ?? { name: s.exerciseName, setsCount: 0, volumeKg: 0 };
      curEx.setsCount += 1;
      curEx.volumeKg += vol;
      exerciseAgg.set(exKey, curEx);

      if (s.rir != null && Number.isFinite(s.rir) && s.rir >= 0) {
        rirVals.push(s.rir);
      }
      if (s.setType === 'failure' || s.setType === 'dropset') {
        failureOrDropSets += 1;
      }
      if (s.equipment) {
        equipmentCounts.set(s.equipment, (equipmentCounts.get(s.equipment) ?? 0) + 1);
      }
      muscleEffectiveSets.set(s.muscleGroup, (muscleEffectiveSets.get(s.muscleGroup) ?? 0) + 1);
      for (const sec of s.secondaryMuscles ?? []) {
        if (sec !== s.muscleGroup) {
          muscleEffectiveSets.set(sec, (muscleEffectiveSets.get(sec) ?? 0) + 0.5);
        }
      }
      if (s.primarySubgroup) {
        subgroupEffectiveSets.set(
          s.primarySubgroup,
          (subgroupEffectiveSets.get(s.primarySubgroup) ?? 0) + 1
        );
      }
      for (const secSub of s.secondarySubgroups) {
        if (secSub !== s.primarySubgroup) {
          subgroupEffectiveSets.set(secSub, (subgroupEffectiveSets.get(secSub) ?? 0) + 0.5);
        }
      }
      if (s.loadMode === 'weight' && s.weightKg > 0 && s.reps > 0) {
        const mult = s.equipment === 'dumbbell' ? 2 : 1;
        const e1rm = computeEstimated1Rm(s.weightKg * mult, s.reps);
        const tlExKey = `${s.exerciseId}::${s.equipment ?? 'none'}`;
        const prevExBest = sessionBestByEx.get(tlExKey);
        if (!prevExBest || e1rm > prevExBest.e1rm) {
          sessionBestByEx.set(tlExKey, { name: s.exerciseName, e1rm });
        }
      }

      if (s.isPr && s.completedAt != null) {
        exactPrMoments.push({
          id: `prset:${s.id}`,
          at: s.completedAt,
          label: `${s.exerciseName} (${s.weightKg} kg × ${s.reps})`,
        });
      }
    }

    for (const [exKey, info] of sessionBestByEx) {
      const tl = exerciseTimeline.get(exKey);
      if (!tl) {
        exerciseTimeline.set(exKey, {
          name: info.name,
          firstE1Rm: info.e1rm,
          bestE1Rm: info.e1rm,
          sessions: 1,
        });
      } else {
        tl.sessions += 1;
        if (info.e1rm > tl.bestE1Rm) tl.bestE1Rm = info.e1rm;
      }
    }

    let sessionClimbPrs = 0;
    for (const r of routes) {
      totalRoutes += 1;
      totalAttempts += r.attempts;
      if (r.isCompleted) {
        completedRoutes += 1;
        if (r.attempts <= 1) flashCount += 1;
        if (r.isPr) {
          climbPrCount += 1;
          sessionClimbPrs += 1;
          if (r.completedAt != null) {
            exactPrMoments.push({
              id: `prroute:${r.id}`,
              at: r.completedAt,
              label: `${r.displayLabel} (Escalada)`,
            });
          }
        }
        if (r.gradeScore > 0 && r.gradeScore >= bestClimbScore) {
          bestClimbScore = r.gradeScore;
          bestGradeLabel = r.displayLabel;
        }
        if (r.attempts >= 2 && (!nemesisRoute || r.attempts > nemesisRoute.attempts)) {
          nemesisRoute = {
            label: r.displayLabel,
            attempts: r.attempts,
            dateIso: w.date_iso,
            isCompleted: true,
          };
        }
      } else if (
        r.attempts >= 2 &&
        (!nemesisProjectRoute || r.attempts > nemesisProjectRoute.attempts)
      ) {
        nemesisProjectRoute = {
          label: r.displayLabel,
          attempts: r.attempts,
          dateIso: w.date_iso,
          isCompleted: false,
        };
      }
      for (const c of r.colors) {
        const cur = colorStats.get(c) ?? { count: 0, completedCount: 0 };
        cur.count += 1;
        if (r.isCompleted) cur.completedCount += 1;
        colorStats.set(c, cur);
      }
    }

    if (w.duration_minutes > 0 || w.finished_at != null) {
      musicCandidateWorkouts.push({
        id: w.id,
        name: w.name,
        startedAt: w.started_at,
        finishedAt: w.finished_at,
        durationMinutes: w.duration_minutes,
        hasPr: sessionStrengthPrs + sessionClimbPrs > 0,
        prLabel: w.name,
      });
    }
  }

  const totalWorkouts = strengthSessions + climbingSessions + otherSessions;
  const allYearWeeks: string[] = [];
  const seenYearWeeks = new Set<string>();
  let cursorIso = yearStart;
  while (cursorIso <= yearEnd) {
    const wkKey = getIsoWeekKey(cursorIso);
    if (!seenYearWeeks.has(wkKey)) {
      seenYearWeeks.add(wkKey);
      allYearWeeks.push(wkKey);
    }
    cursorIso = shiftDateIso(cursorIso, 1);
  }

  let bestWeeklyStreak = 0;
  let curStreak = 0;
  for (const wk of allYearWeeks) {
    if ((weekWorkoutCounts.get(wk) ?? 0) >= weeklyGoal) {
      curStreak += 1;
      if (curStreak > bestWeeklyStreak) bestWeeklyStreak = curStreak;
    } else {
      curStreak = 0;
    }
  }

  const monthlyWorkouts = MONTH_SHORT_ES.map((label, idx) => {
    const month = idx + 1;
    const ym = `${year}-${String(month).padStart(2, '0')}`;
    return { month, label, workouts: monthCounts.get(ym) ?? 0 };
  });

  const totalHours = round1(totalMinutes / 60);
  const volumeTons = round1(totalVolumeKg / 1000);

  // Comparativa interanual (YoY)
  const prevYear = year - 1;
  const prevWorkoutRows = sqlite
    .prepare(
      `SELECT w.id, w.name, w.source, w.exercise_type, w.duration_minutes,
              EXISTS (SELECT 1 FROM fitness_climbing_routes r WHERE r.workout_id = w.id) AS has_routes
       FROM fitness_workouts w
       WHERE w.date_iso >= ? AND w.date_iso <= ?`
    )
    .all(`${prevYear}-01-01`, `${prevYear}-12-31`) as Array<{
    id: number;
    name: string;
    source: string;
    exercise_type: string | null;
    duration_minutes: number;
    has_routes: number;
  }>;

  const prevValidWorkouts = prevWorkoutRows.filter((pw) => {
    const pKind =
      pw.has_routes > 0
        ? 'indoor_climbing'
        : classifyWorkoutActivity(pw.source, pw.exercise_type, pw.name);
    return pKind !== 'walking';
  });

  let yearOverYear: AnnualWrappedPayloadDTO['overview']['yearOverYear'] = null;
  if (prevValidWorkouts.length > 0) {
    const prevIds = prevValidWorkouts.map((pw) => pw.id);
    let prevVolumeKg = 0;
    for (let i = 0; i < prevIds.length; i += 400) {
      const slice = prevIds.slice(i, i + 400);
      const placeholders = slice.map(() => '?').join(',');
      const prevSets = sqlite
        .prepare(
          `SELECT s.weight_kg, s.reps, e.load_mode, COALESCE(s.equipment, e.equipment) AS eff_equipment
           FROM fitness_workout_sets s
           JOIN fitness_exercises e ON e.id = s.exercise_id
           WHERE s.workout_id IN (${placeholders}) AND s.is_completed = 1 AND s.set_type != 'warmup'`
        )
        .all(...slice) as Array<{
        weight_kg: number;
        reps: number;
        load_mode: string;
        eff_equipment: string | null;
      }>;
      for (const ps of prevSets) {
        prevVolumeKg += computeEffectiveSetVolumeKg(
          (ps.load_mode || 'weight') as ExerciseLoadMode,
          round1(ps.weight_kg),
          ps.reps,
          ps.eff_equipment as ExerciseEquipment | null
        );
      }
    }
    const prevWorkoutsCount = prevValidWorkouts.length;
    const prevTotalHours = round1(
      prevValidWorkouts.reduce((acc, pw) => acc + Math.max(0, pw.duration_minutes), 0) / 60
    );
    const prevVolumeTons = round1(prevVolumeKg / 1000);
    yearOverYear = {
      prevYear,
      workoutsDelta: totalWorkouts - prevWorkoutsCount,
      workoutsDeltaPct: Math.round(((totalWorkouts - prevWorkoutsCount) / prevWorkoutsCount) * 100),
      volumeTonsDelta:
        volumeTons > 0 || prevVolumeTons > 0 ? round1(volumeTons - prevVolumeTons) : null,
      totalHoursDelta: round1(totalHours - prevTotalHours),
    };
  }

  let favoriteWeekday: string | null = null;
  let maxWdCount = 0;
  weekdayCounts.forEach((cnt, idx) => {
    if (cnt > maxWdCount) {
      maxWdCount = cnt;
      favoriteWeekday = WEEKDAY_NAMES_ES[idx] ?? null;
    }
  });

  const favoriteTimeSlot =
    [...timeSlotCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ??
    null;
  const peakMonthEntry =
    [...monthCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? null;

  const topExerciseEntry =
    [...exerciseAgg.values()].sort(
      (a, b) => b.setsCount - a.setsCount || b.volumeKg - a.volumeKg || a.name.localeCompare(b.name)
    )[0] ?? null;

  let biggestE1RmGain: AnnualWrappedPayloadDTO['strength']['biggestE1RmGain'] = null;
  for (const tl of exerciseTimeline.values()) {
    if (tl.sessions < 2 || tl.firstE1Rm <= 0) continue;
    const deltaKg = round1(tl.bestE1Rm - tl.firstE1Rm);
    const deltaPct = round1((deltaKg / tl.firstE1Rm) * 100);
    if (
      deltaKg > 0 &&
      (!biggestE1RmGain ||
        deltaPct > biggestE1RmGain.deltaPct ||
        (deltaPct === biggestE1RmGain.deltaPct && deltaKg > biggestE1RmGain.deltaKg))
    ) {
      biggestE1RmGain = {
        name: tl.name,
        startE1RmKg: round1(tl.firstE1Rm),
        endE1RmKg: round1(tl.bestE1Rm),
        deltaKg,
        deltaPct,
      };
    }
  }

  const totalEffectiveMuscleSets = round1(
    [...muscleEffectiveSets.values()].reduce((acc, v) => acc + v, 0)
  );
  const rankedMuscles = STRENGTH_MUSCLE_GROUPS.map((mg) => {
    const eff = round1(muscleEffectiveSets.get(mg) ?? 0);
    return {
      group: mg,
      label: MUSCLE_GROUP_LABELS[mg],
      hex: MUSCLE_GROUP_VISUALS[mg].hex,
      effectiveSets: eff,
      pct: totalEffectiveMuscleSets > 0 ? round1((eff / totalEffectiveMuscleSets) * 100) : 0,
    };
  });
  const topGroups = rankedMuscles
    .filter((m) => m.effectiveSets > 0)
    .sort((a, b) => b.effectiveSets - a.effectiveSets)
    .slice(0, 4);
  const neglectedGroup =
    totalEffectiveMuscleSets > 0
      ? rankedMuscles.slice().sort((a, b) => a.effectiveSets - b.effectiveSets)[0] ?? null
      : null;

  const topSubgroups = [...subgroupEffectiveSets.entries()]
    .map(([subgroup, sets]) => {
      const def = MUSCLE_SUBGROUP_BY_ID[subgroup];
      return {
        subgroup,
        label: def.label,
        group: def.parentGroup,
        effectiveSets: round1(sets),
      };
    })
    .filter((x) => x.effectiveSets > 0)
    .sort((a, b) => b.effectiveSets - a.effectiveSets)
    .slice(0, 5);

  const neglectedEssentialSubgroup =
    totalEffectiveMuscleSets > 0
      ? [...ESSENTIAL_SUBGROUP_IDS]
          .map((subgroup) => {
            const def = MUSCLE_SUBGROUP_BY_ID[subgroup];
            return {
              subgroup,
              label: def.label,
              group: def.parentGroup,
              effectiveSets: round1(subgroupEffectiveSets.get(subgroup) ?? 0),
            };
          })
          .sort((a, b) => a.effectiveSets - b.effectiveSets)[0] ?? null
      : null;

  const perceivedDominantEntry =
    perceivedTotal > 0
      ? (Object.entries(perceivedCounts) as Array<[WorkoutPerceivedDifficulty, number]>).sort(
          (a, b) => b[1] - a[1]
        )[0] ?? null
      : null;
  const perceivedDifficulty =
    perceivedTotal > 0
      ? {
          totalLogged: perceivedTotal,
          dominant: perceivedDominantEntry
            ? {
                id: perceivedDominantEntry[0],
                count: perceivedDominantEntry[1],
                pct: Math.round((perceivedDominantEntry[1] / perceivedTotal) * 100),
              }
            : null,
          counts: perceivedCounts,
        }
      : null;

  const verticalMetersEst = completedRoutes * 4;
  const colorBreakdown = CLIMBING_COLOR_IDS.map((colorId) => {
    const st = colorStats.get(colorId);
    const def = CLIMBING_LEVEL_BY_ID[colorId];
    return {
      colorId,
      label: def.colorEs,
      hex: def.hex,
      count: st?.count ?? 0,
      completedCount: st?.completedCount ?? 0,
    };
  }).filter((c) => c.count > 0);

  // 3. Salud, Check-ins y Composición Corporal
  const { healthLogsForAnalytics, health, checkinDays, habitsAndBody } =
    aggregateAnnualHealthAndHabits(sqlite, {
      yearStart,
      yearEnd,
      timeZone,
      healthModuleEnabled,
      activeDaySet,
      hydratedWorkoutsForAnalytics,
    });

  const topRoutineEntry = [...routineCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;
  const topEquipEntry = [...equipmentCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;

  return {
    totalWorkouts,
    strengthSessions,
    climbingSessions,
    otherSessions,
    activeDays: activeDaySet.size,
    totalMinutes,
    totalHours,
    bestWeeklyStreak,
    favoriteWeekday,
    favoriteTimeSlot,
    peakMonth: peakMonthEntry
      ? { monthLabel: formatMonthLabel(peakMonthEntry[0]), workouts: peakMonthEntry[1] }
      : null,
    monthlyWorkouts,
    yearOverYear,
    topRoutine: topRoutineEntry ? { name: topRoutineEntry[0], count: topRoutineEntry[1] } : null,
    walkingSessions,
    walkingKm: round1(walkingDistanceM / 1000),
    perceivedDifficulty,
    totalVolumeKg,
    volumeTons,
    equivalenceLabel: formatTonnageEquivalence(volumeTons),
    totalSets,
    totalStrengthPrs,
    topExercise: topExerciseEntry
      ? {
          name: topExerciseEntry.name,
          setsCount: topExerciseEntry.setsCount,
          volumeKg: Math.round(topExerciseEntry.volumeKg),
        }
      : null,
    biggestE1RmGain,
    avgRir: avgOf(rirVals),
    failureOrDropSets,
    preWorkoutSessions,
    preWorkoutPct: totalWorkouts > 0 ? Math.round((preWorkoutSessions / totalWorkouts) * 100) : null,
    favoriteEquipment: topEquipEntry
      ? {
          id: topEquipEntry[0],
          label: EQUIPMENT_LABELS_ES[topEquipEntry[0]] ?? topEquipEntry[0],
          setsCount: topEquipEntry[1],
        }
      : null,
    avgWorkoutHrBpm:
      workoutHrVals.length > 0
        ? Math.round(workoutHrVals.reduce((a, b) => a + b, 0) / workoutHrVals.length)
        : null,
    totalWorkoutCaloriesKcal: Math.round(totalWorkoutCaloriesKcal),
    totalEffectiveMuscleSets,
    topGroups,
    neglectedGroup: neglectedGroup
      ? {
          group: neglectedGroup.group,
          label: neglectedGroup.label,
          effectiveSets: neglectedGroup.effectiveSets,
        }
      : null,
    topSubgroups,
    neglectedEssentialSubgroup,
    cardioWorkouts,
    totalRoutes,
    completedRoutes,
    sendRatePct: totalRoutes > 0 ? Math.round((completedRoutes / totalRoutes) * 100) : null,
    flashCount,
    flashRatePct: completedRoutes > 0 ? Math.round((flashCount / completedRoutes) * 100) : null,
    totalAttempts,
    climbPrCount,
    bestGradeLabel,
    verticalMetersEst,
    verticalEquivalence: formatVerticalEquivalence(verticalMetersEst),
    colorBreakdown,
    nemesisRoute: nemesisRoute ?? nemesisProjectRoute,
    healthLogsForAnalytics,
    health,
    checkinDays,
    habitsAndBody,
    musicCandidateWorkouts,
    exactPrMoments,
  };
}
