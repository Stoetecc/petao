import type Database from 'better-sqlite3';
import { normalizeClimbingColors, normalizeManualClimbingGrade } from '../../../../shared/climbing.js';
import {
  formatLocalizedClimbingRouteLabel,
  formatLocalizedClimbingRouteShortBadge,
} from '../../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import {
  inferExerciseClassification,
  isValidMuscleSubgroup,
  type MuscleSubgroup,
} from '../../../../shared/muscle-taxonomy.js';
import type {
  AnnualWrappedPayloadDTO,
  ClimbingColorId,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  WorkoutSetType,
} from '../../../../shared/types.js';
import type { WorkoutSetRow } from '../../analytics/health-features.js';
import {
  classifyWorkoutActivity,
  computeEffectiveSetVolumeKg,
  round1,
} from '../../fitness/shared.js';

export interface LoadedWrappedWorkoutRow {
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
}

export type LoadedWrappedSet = WorkoutSetRow & {
  id: number;
  completedAt: number | null;
  primarySubgroup: MuscleSubgroup | null;
  secondarySubgroups: MuscleSubgroup[];
};

export interface LoadedWrappedRoute {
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
}

export function loadWrappedWorkoutsWithDetails(
  sqlite: Database.Database,
  yearStart: string,
  yearEnd: string,
  locale: AppLocale = 'es'
): {
  workoutRows: LoadedWrappedWorkoutRow[];
  setsByWorkout: Map<number, LoadedWrappedSet[]>;
  routesByWorkout: Map<number, LoadedWrappedRoute[]>;
} {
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
    .all(yearStart, yearEnd) as LoadedWrappedWorkoutRow[];

  const workoutIds = workoutRows.map((w) => w.id);
  const setsByWorkout = new Map<number, LoadedWrappedSet[]>();
  const routesByWorkout = new Map<number, LoadedWrappedRoute[]>();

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
        displayLabel: formatLocalizedClimbingRouteLabel({ colors, manualGrade }, locale),
        shortBadge: formatLocalizedClimbingRouteShortBadge({ colors, manualGrade }, locale),
        attempts: r.attempts,
        isCompleted: r.is_completed === 1,
        isPr: r.is_pr === 1,
        completedAt: r.completed_at ?? null,
      });
      routesByWorkout.set(r.workout_id, list);
    }
  }

  return { workoutRows, setsByWorkout, routesByWorkout };
}

export function computeWrappedYearOverYear(
  sqlite: Database.Database,
  params: {
    year: number;
    totalWorkouts: number;
    totalHours: number;
    volumeTons: number;
    cutoffMmDd?: string | null;
  }
): AnnualWrappedPayloadDTO['overview']['yearOverYear'] {
  const { year, totalWorkouts, totalHours, volumeTons, cutoffMmDd = null } = params;
  const prevYear = year - 1;
  const prevStart = `${prevYear}-01-01`;
  const isYtd = Boolean(cutoffMmDd && /^\d{2}-\d{2}$/.test(cutoffMmDd) && cutoffMmDd < '12-31');
  const prevEnd = isYtd ? `${prevYear}-${cutoffMmDd}` : `${prevYear}-12-31`;

  const prevWorkoutRows = sqlite
    .prepare(
      `SELECT w.id, w.name, w.source, w.exercise_type, w.duration_minutes,
              EXISTS (SELECT 1 FROM fitness_climbing_routes r WHERE r.workout_id = w.id) AS has_routes
       FROM fitness_workouts w
       WHERE w.date_iso >= ? AND w.date_iso <= ?`
    )
    .all(prevStart, prevEnd) as Array<{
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

  if (prevValidWorkouts.length === 0) return null;

  const prevIds = prevValidWorkouts.map((pw) => pw.id);
  let prevVolumeKg = 0;
  for (let i = 0; i < prevIds.length; i += 400) {
    const slice = prevIds.slice(i, i + 400);
    const placeholders = slice.map(() => '?').join(',');
    const prevSets = sqlite
      .prepare(
        `SELECT s.weight_kg, s.reps, e.name AS exercise_name, e.load_mode, COALESCE(s.equipment, e.equipment) AS eff_equipment
         FROM fitness_workout_sets s
         JOIN fitness_exercises e ON e.id = s.exercise_id
         WHERE s.workout_id IN (${placeholders}) AND s.is_completed = 1 AND s.set_type != 'warmup'`
      )
      .all(...slice) as Array<{
      weight_kg: number;
      reps: number;
      exercise_name: string;
      load_mode: string;
      eff_equipment: string | null;
    }>;
    for (const ps of prevSets) {
      prevVolumeKg += computeEffectiveSetVolumeKg(
        (ps.load_mode || 'weight') as ExerciseLoadMode,
        round1(ps.weight_kg),
        ps.reps,
        ps.eff_equipment as ExerciseEquipment | null,
        ps.exercise_name
      );
    }
  }
  const prevWorkoutsCount = prevValidWorkouts.length;
  const prevTotalHours = round1(
    prevValidWorkouts.reduce((acc, pw) => acc + Math.max(0, pw.duration_minutes), 0) / 60
  );
  const prevVolumeTons = round1(prevVolumeKg / 1000);
  const workoutsDelta = totalWorkouts - prevWorkoutsCount;
  return {
    prevYear,
    workoutsDelta,
    // Evita porcentajes grotescos (+900%) cuando el año previo tuvo muy poca muestra
    workoutsDeltaPct:
      prevWorkoutsCount >= 8 ? Math.round((workoutsDelta / prevWorkoutsCount) * 100) : null,
    volumeTonsDelta:
      volumeTons > 0 || prevVolumeTons > 0 ? round1(volumeTons - prevVolumeTons) : null,
    totalHoursDelta: round1(totalHours - prevTotalHours),
    isYtdComparison: isYtd,
    cutoffMmDd: isYtd ? cutoffMmDd : null,
  };
}
