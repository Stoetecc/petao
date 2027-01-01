import type Database from 'better-sqlite3';
import { isValidMuscleSubgroup } from '../../../../shared/muscle-taxonomy.js';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessWorkoutDTO,
  FitnessWorkoutSetDTO,
  HevyUnmappedExerciseDTO,
  HevyWorkoutSyncInfoDTO,
  HevyWorkoutSyncStatus,
  MuscleGroup,
  MuscleSubgroup,
  WorkoutActivityKind,
  WorkoutPerceivedDifficulty,
  WorkoutSetType,
} from '../../../../shared/types.js';
import { loadClimbingRoutesByWorkout } from '../climbing.js';
import {
  classifyWorkoutActivity,
  computeEffectiveSetVolumeKg,
  NotFoundError,
  round1,
  type FitnessDbContext,
} from '../shared.js';
import { buildHrZonesDto, type WorkoutRowRaw } from './types.js';

export function hydrateWorkouts(
  sqlite: Database.Database,
  workoutRows: WorkoutRowRaw[]
): FitnessWorkoutDTO[] {
  if (workoutRows.length === 0) return [];

  const ids = workoutRows.map((w) => w.id);
  const placeholders = ids.map(() => '?').join(',');
  const setRows = sqlite
    .prepare(
      `SELECT s.id, s.workout_id, s.exercise_id, e.name AS exercise_name,
              e.muscle_group, e.primary_subgroups_json, e.secondary_subgroups_json,
              COALESCE(s.equipment, e.equipment) AS eff_equipment,
              e.load_mode, e.load_unit, s.load_label,
              s.set_number, s.set_type, s.weight_kg, s.reps, s.rir, s.is_completed, s.is_pr,
              s.completed_at, s.block_note
       FROM fitness_workout_sets s
       JOIN fitness_exercises e ON e.id = s.exercise_id
       WHERE s.workout_id IN (${placeholders})
       ORDER BY s.workout_id ASC, s.id ASC`
    )
    .all(...ids) as Array<{
    id: number;
    workout_id: number;
    exercise_id: number;
    exercise_name: string;
    muscle_group: string;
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
    block_note: string | null;
  }>;

  const parseSubgroups = (raw: string | null): MuscleSubgroup[] => {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((x): x is MuscleSubgroup => typeof x === 'string' && isValidMuscleSubgroup(x))
        : [];
    } catch {
      return [];
    }
  };

  const setsByWorkout = new Map<number, FitnessWorkoutSetDTO[]>();
  for (const s of setRows) {
    const list = setsByWorkout.get(s.workout_id) ?? [];
    list.push({
      id: s.id,
      exerciseId: s.exercise_id,
      exerciseName: s.exercise_name,
      muscleGroup: s.muscle_group as MuscleGroup,
      primarySubgroups: parseSubgroups(s.primary_subgroups_json),
      secondarySubgroups: parseSubgroups(s.secondary_subgroups_json),
      equipment: s.eff_equipment as ExerciseEquipment | null,
      loadMode: (s.load_mode || 'weight') as ExerciseLoadMode,
      loadUnit: s.load_unit,
      setNumber: s.set_number,
      setType: s.set_type as WorkoutSetType,
      weightKg: round1(s.weight_kg),
      loadLabel: s.load_label,
      reps: s.reps,
      rir: s.rir,
      isCompleted: s.is_completed === 1,
      isPr: s.is_pr === 1,
      completedAt: s.completed_at ?? null,
      blockNote: s.block_note ?? null,
    });
    setsByWorkout.set(s.workout_id, list);
  }

  const routesByWorkout = loadClimbingRoutesByWorkout(sqlite, ids);

  const hevySyncByWorkout = new Map<number, HevyWorkoutSyncInfoDTO>();
  const hasHevySyncTable = sqlite
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hevy_workout_syncs' LIMIT 1")
    .get();
  if (hasHevySyncTable) {
    const syncRows = sqlite
      .prepare(
        `SELECT workout_id, hevy_workout_id, status, unmapped_json, last_error, synced_at
         FROM hevy_workout_syncs
         WHERE workout_id IN (${placeholders})`
      )
      .all(...ids) as Array<{
      workout_id: number;
      hevy_workout_id: string | null;
      status: string;
      unmapped_json: string;
      last_error: string | null;
      synced_at: number | null;
    }>;
    for (const sr of syncRows) {
      let unmappedExercises: HevyUnmappedExerciseDTO[] = [];
      try {
        const parsed: unknown = JSON.parse(sr.unmapped_json);
        if (Array.isArray(parsed)) {
          unmappedExercises = parsed.filter(
            (x): x is HevyUnmappedExerciseDTO =>
              Boolean(x) && typeof x === 'object' && typeof (x as HevyUnmappedExerciseDTO).exerciseId === 'number'
          );
        }
      } catch {
        unmappedExercises = [];
      }
      hevySyncByWorkout.set(sr.workout_id, {
        status: sr.status as HevyWorkoutSyncStatus,
        hevyWorkoutId: sr.hevy_workout_id,
        syncedAt: sr.synced_at,
        lastError: sr.last_error,
        unmappedExercises,
      });
    }
  }

  return workoutRows.map((w) => {
    const sets = setsByWorkout.get(w.id) ?? [];
    const climbingRoutes = routesByWorkout.get(w.id) ?? [];
    const completedSets = sets.filter((s) => s.isCompleted);
    const completedRoutes = climbingRoutes.filter((r) => r.isCompleted);
    const totalVolumeKg = round1(
      completedSets
        .filter((s) => s.setType !== 'warmup')
        .reduce(
          (acc, s) =>
            acc +
            computeEffectiveSetVolumeKg(s.loadMode, s.weightKg, s.reps, s.equipment, s.exerciseName),
          0
        )
    );
    const prCount =
      completedSets.filter((s) => s.isPr).length + completedRoutes.filter((r) => r.isPr).length;
    const exerciseNames = Array.from(new Set(sets.map((s) => s.exerciseName)));

    const activityKind: WorkoutActivityKind =
      climbingRoutes.length > 0
        ? 'indoor_climbing'
        : classifyWorkoutActivity(w.source, w.exercise_type, w.name);

    const bestRoutePool = completedRoutes.length > 0 ? completedRoutes : climbingRoutes;
    const bestRoute =
      bestRoutePool.length > 0
        ? bestRoutePool.reduce((best, cur) => (cur.gradeScore >= best.gradeScore ? cur : best))
        : null;

    return {
      id: w.id,
      routineId: w.routine_id,
      routineName: w.routine_name,
      name: w.name,
      dateIso: w.date_iso,
      startedAt: w.started_at,
      finishedAt: w.finished_at,
      durationMinutes: w.duration_minutes,
      notes: w.notes,
      perceivedDifficulty: (w.perceived_difficulty as WorkoutPerceivedDifficulty | null) ?? null,
      preWorkout: w.pre_workout === 1,
      isDeload: w.is_deload === 1,
      source: w.source,
      externalId: w.external_id,
      linkedSource: w.linked_source,
      linkedExternalId: w.linked_external_id,
      exerciseType: w.exercise_type,
      activityKind,
      caloriesKcal: w.calories_kcal,
      avgHrBpm: w.avg_hr_bpm,
      distanceMeters: w.distance_meters != null ? round1(w.distance_meters) : null,
      paceSecPerKm: w.pace_sec_per_km,
      elevationGainMeters:
        w.elevation_gain_meters != null ? round1(w.elevation_gain_meters) : null,
      steps: w.steps,
      activeZoneMinutes: w.active_zone_minutes,
      hasGps: w.has_gps === 1,
      gpsImported: w.gps_imported === 1,
      routePlaceLabel: w.route_place_label,
      deviceName: w.device_name,
      maxHrBpm: w.max_hr_bpm,
      cadenceAvgSpm: w.cadence_avg_spm,
      strideLengthMeters:
        w.distance_meters != null &&
        w.distance_meters >= 100 &&
        w.steps != null &&
        w.steps >= 100
          ? Math.round((w.distance_meters / w.steps) * 100) / 100
          : null,
      hrZones: buildHrZonesDto(w),
      sets,
      climbingRoutes,
      totalSets: completedSets.length,
      totalVolumeKg,
      totalRoutes: climbingRoutes.length,
      completedRoutes: completedRoutes.length,
      bestClimbingGrade: bestRoute ? bestRoute.shortBadge : null,
      prCount,
      exerciseNames,
      hevySync: hevySyncByWorkout.get(w.id) ?? null,
      createdAt: w.created_at,
      updatedAt: w.updated_at,
    };
  });
}

function buildWorkoutWhereClause(options: {
  year?: number | null;
  from?: string;
  to?: string;
}): { whereSql: string; params: unknown[] } {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (options.year) {
    conditions.push('w.date_iso >= ? AND w.date_iso <= ?');
    params.push(`${options.year}-01-01`, `${options.year}-12-31`);
  }
  if (options.from) {
    conditions.push('w.date_iso >= ?');
    params.push(options.from);
  }
  if (options.to) {
    conditions.push('w.date_iso <= ?');
    params.push(options.to);
  }
  return {
    whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
  };
}

export function countWorkouts(
  ctx: FitnessDbContext,
  options: { year?: number | null; from?: string; to?: string } = {}
): number {
  const { whereSql, params } = buildWorkoutWhereClause(options);
  const row = ctx.sqlite
    .prepare(`SELECT COUNT(*) AS total FROM fitness_workouts w ${whereSql}`)
    .get(...params) as { total: number } | undefined;
  return row?.total ?? 0;
}

export function listWorkouts(
  ctx: FitnessDbContext,
  options: { limit?: number; offset?: number; year?: number | null; from?: string; to?: string } = {}
): FitnessWorkoutDTO[] {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);
  const { whereSql, params } = buildWorkoutWhereClause(options);

  const workoutRows = ctx.sqlite
    .prepare(
      `SELECT w.id, w.routine_id, r.name AS routine_name, w.name, w.date_iso,
              w.started_at, w.finished_at, w.duration_minutes, w.notes, w.perceived_difficulty, w.pre_workout, w.is_deload, w.source,
              w.external_id, w.linked_source, w.linked_external_id, w.exercise_type,
              w.calories_kcal, w.avg_hr_bpm, w.distance_meters, w.pace_sec_per_km,
              w.elevation_gain_meters, w.steps, w.active_zone_minutes,
              w.has_gps, w.gps_imported, w.route_place_label, w.device_name,
              w.max_hr_bpm, w.cadence_avg_spm,
              w.hr_zone_light_sec, w.hr_zone_moderate_sec, w.hr_zone_vigorous_sec, w.hr_zone_peak_sec,
              w.created_at, w.updated_at
       FROM fitness_workouts w
       LEFT JOIN fitness_routines r ON r.id = w.routine_id
       ${whereSql}
       ORDER BY w.date_iso DESC, w.started_at DESC, w.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as WorkoutRowRaw[];

  return hydrateWorkouts(ctx.sqlite, workoutRows);
}

export function getWorkoutById(ctx: FitnessDbContext, id: number): FitnessWorkoutDTO {
  const row = ctx.sqlite
    .prepare(
      `SELECT w.id, w.routine_id, r.name AS routine_name, w.name, w.date_iso,
              w.started_at, w.finished_at, w.duration_minutes, w.notes, w.perceived_difficulty, w.pre_workout, w.is_deload, w.source,
              w.external_id, w.linked_source, w.linked_external_id, w.exercise_type,
              w.calories_kcal, w.avg_hr_bpm, w.distance_meters, w.pace_sec_per_km,
              w.elevation_gain_meters, w.steps, w.active_zone_minutes,
              w.has_gps, w.gps_imported, w.route_place_label, w.device_name,
              w.max_hr_bpm, w.cadence_avg_spm,
              w.hr_zone_light_sec, w.hr_zone_moderate_sec, w.hr_zone_vigorous_sec, w.hr_zone_peak_sec,
              w.created_at, w.updated_at
       FROM fitness_workouts w
       LEFT JOIN fitness_routines r ON r.id = w.routine_id
       WHERE w.id = ?
       LIMIT 1`
    )
    .get(id) as WorkoutRowRaw | undefined;

  if (!row) throw new NotFoundError('Entrenamiento no encontrado');
  return hydrateWorkouts(ctx.sqlite, [row])[0]!;
}
