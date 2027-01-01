import type Database from 'better-sqlite3';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  ExercisePreviousMarkDTO,
  WorkoutSetType,
} from '../../../../shared/types.js';
import {
  computeAssistedPerformanceScore,
  computeEstimated1Rm,
  round1,
} from '../shared.js';

export interface FitnessExercisePrecomputedMaps {
  coveredExerciseIds: ReadonlySet<number>;
  best1RmByEquipMap: Map<string, number>;
  prevByEquipMap: Map<string, ExercisePreviousMarkDTO>;
  prevGlobalMap: Map<number, ExercisePreviousMarkDTO>;
}

export function deriveBest1RmByExercise(best1RmByEquipMap: Map<string, number>): Map<number, number> {
  const map = new Map<number, number>();
  for (const [key, est] of best1RmByEquipMap) {
    const sepIdx = key.indexOf('::');
    const exerciseId = Number(sepIdx >= 0 ? key.slice(0, sepIdx) : key);
    if (!Number.isFinite(exerciseId)) continue;
    const prev = map.get(exerciseId) ?? 0;
    if (est > prev) {
      map.set(exerciseId, est);
    }
  }
  return map;
}

export function computeBest1RmByExercise(
  sqlite: Database.Database,
  exerciseIds?: number[]
): Map<number, number> {
  return deriveBest1RmByExercise(computeBest1RmByExerciseAndEquipment(sqlite, exerciseIds));
}

export function computeBest1RmByExerciseAndEquipment(
  sqlite: Database.Database,
  exerciseIds?: number[]
): Map<string, number> {
  const uniqueIds = exerciseIds !== undefined ? Array.from(new Set(exerciseIds)) : null;
  if (uniqueIds && uniqueIds.length === 0) return new Map();

  const idClause = uniqueIds
    ? `AND s.exercise_id IN (${uniqueIds.map(() => '?').join(',')})`
    : '';
  const rows = sqlite
    .prepare(
      `SELECT s.exercise_id, COALESCE(s.equipment, e.equipment) AS eff_equipment, s.weight_kg, s.reps
       FROM fitness_workout_sets s
       JOIN fitness_exercises e ON e.id = s.exercise_id
       WHERE s.is_completed = 1 AND s.set_type != 'warmup' AND e.load_mode = 'weight'
         AND s.weight_kg > 0 AND s.reps > 0
         ${idClause}`
    )
    .all(...(uniqueIds ?? [])) as Array<{
    exercise_id: number;
    eff_equipment: string | null;
    weight_kg: number;
    reps: number;
  }>;

  const map = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.exercise_id}::${r.eff_equipment ?? ''}`;
    const est = computeEstimated1Rm(r.weight_kg, r.reps);
    const prev = map.get(key) ?? 0;
    if (est > prev) {
      map.set(key, est);
    }
  }
  return map;
}

export function getPreviousMarksByEquipmentMap(
  sqlite: Database.Database,
  exerciseIds: number[]
): Map<string, ExercisePreviousMarkDTO> {
  const result = new Map<string, ExercisePreviousMarkDTO>();
  const uniqueIds = Array.from(new Set(exerciseIds));
  if (uniqueIds.length === 0) return result;

  const placeholders = uniqueIds.map(() => '?').join(',');
  const rows = sqlite
    .prepare(
      `WITH ranked AS (
         SELECT s.exercise_id,
                COALESCE(s.equipment, e.equipment) AS eff_equipment,
                w.id AS workout_id,
                w.name AS workout_name,
                w.date_iso,
                s.set_number,
                s.set_type,
                s.weight_kg,
                s.load_label,
                s.reps,
                s.rir,
                s.block_note,
                s.id AS set_id,
                DENSE_RANK() OVER (
                  PARTITION BY s.exercise_id, COALESCE(s.equipment, e.equipment)
                  ORDER BY COALESCE(w.is_deload, 0) ASC, w.date_iso DESC, w.started_at DESC, w.id DESC
                ) AS rk
         FROM fitness_workout_sets s
         JOIN fitness_workouts w ON w.id = s.workout_id
         JOIN fitness_exercises e ON e.id = s.exercise_id
         WHERE s.exercise_id IN (${placeholders}) AND s.is_completed = 1
       )
       SELECT exercise_id, eff_equipment, workout_id, workout_name, date_iso,
              set_number, set_type, weight_kg, load_label, reps, rir, block_note
       FROM ranked
       WHERE rk = 1
       ORDER BY exercise_id ASC, eff_equipment ASC, set_number ASC, set_id ASC`
    )
    .all(...uniqueIds) as Array<{
    exercise_id: number;
    eff_equipment: string | null;
    workout_id: number;
    workout_name: string;
    date_iso: string;
    set_number: number;
    set_type: string;
    weight_kg: number;
    load_label: string | null;
    reps: number;
    rir: number | null;
    block_note: string | null;
  }>;

  for (const r of rows) {
    const key = `${r.exercise_id}::${r.eff_equipment ?? ''}`;
    let mark = result.get(key);
    if (!mark) {
      mark = {
        workoutId: r.workout_id,
        workoutName: r.workout_name,
        dateIso: r.date_iso,
        lastBlockNote: null,
        sets: [],
      };
      result.set(key, mark);
    }
    if (!mark.lastBlockNote && r.block_note && r.block_note.trim()) {
      mark.lastBlockNote = r.block_note.trim();
    }
    mark.sets.push({
      setNumber: r.set_number,
      setType: r.set_type as WorkoutSetType,
      weightKg: round1(r.weight_kg),
      loadLabel: r.load_label,
      reps: r.reps,
      rir: r.rir,
    });
  }

  return result;
}

export function getPreviousMarksMap(
  sqlite: Database.Database,
  exerciseIds: number[]
): Map<number, ExercisePreviousMarkDTO> {
  const result = new Map<number, ExercisePreviousMarkDTO>();
  const uniqueIds = Array.from(new Set(exerciseIds));
  if (uniqueIds.length === 0) return result;

  const placeholders = uniqueIds.map(() => '?').join(',');
  const rows = sqlite
    .prepare(
      `WITH ranked AS (
         SELECT s.exercise_id,
                w.id AS workout_id,
                w.name AS workout_name,
                w.date_iso,
                s.set_number,
                s.set_type,
                s.weight_kg,
                s.load_label,
                s.reps,
                s.rir,
                s.block_note,
                s.id AS set_id,
                DENSE_RANK() OVER (
                  PARTITION BY s.exercise_id
                  ORDER BY COALESCE(w.is_deload, 0) ASC, w.date_iso DESC, w.started_at DESC, w.id DESC
                ) AS rk
         FROM fitness_workout_sets s
         JOIN fitness_workouts w ON w.id = s.workout_id
         WHERE s.exercise_id IN (${placeholders}) AND s.is_completed = 1
       )
       SELECT exercise_id, workout_id, workout_name, date_iso,
              set_number, set_type, weight_kg, load_label, reps, rir, block_note
       FROM ranked
       WHERE rk = 1
       ORDER BY exercise_id ASC, set_number ASC, set_id ASC`
    )
    .all(...uniqueIds) as Array<{
    exercise_id: number;
    workout_id: number;
    workout_name: string;
    date_iso: string;
    set_number: number;
    set_type: string;
    weight_kg: number;
    load_label: string | null;
    reps: number;
    rir: number | null;
    block_note: string | null;
  }>;

  for (const r of rows) {
    let mark = result.get(r.exercise_id);
    if (!mark) {
      mark = {
        workoutId: r.workout_id,
        workoutName: r.workout_name,
        dateIso: r.date_iso,
        lastBlockNote: null,
        sets: [],
      };
      result.set(r.exercise_id, mark);
    }
    if (!mark.lastBlockNote && r.block_note && r.block_note.trim()) {
      mark.lastBlockNote = r.block_note.trim();
    }
    mark.sets.push({
      setNumber: r.set_number,
      setType: r.set_type as WorkoutSetType,
      weightKg: round1(r.weight_kg),
      loadLabel: r.load_label,
      reps: r.reps,
      rir: r.rir,
    });
  }

  return result;
}

export function buildExercisePrecomputedMaps(
  sqlite: Database.Database,
  exerciseIds: number[]
): FitnessExercisePrecomputedMaps {
  const uniqueIds = Array.from(new Set(exerciseIds));
  if (uniqueIds.length === 0) {
    return {
      coveredExerciseIds: new Set<number>(),
      best1RmByEquipMap: new Map(),
      prevByEquipMap: new Map(),
      prevGlobalMap: new Map(),
    };
  }
  return {
    coveredExerciseIds: new Set(uniqueIds),
    best1RmByEquipMap: computeBest1RmByExerciseAndEquipment(sqlite, uniqueIds),
    prevByEquipMap: getPreviousMarksByEquipmentMap(sqlite, uniqueIds),
    prevGlobalMap: getPreviousMarksMap(sqlite, uniqueIds),
  };
}

export function getExerciseMetaMap(
  sqlite: Database.Database,
  exerciseIds: number[]
): Map<number, { equipment: ExerciseEquipment | null; loadMode: ExerciseLoadMode }> {
  const unique = Array.from(new Set(exerciseIds));
  const map = new Map<
    number,
    { equipment: ExerciseEquipment | null; loadMode: ExerciseLoadMode }
  >();
  if (unique.length === 0) return map;
  const placeholders = unique.map(() => '?').join(',');
  const rows = sqlite
    .prepare(`SELECT id, equipment, load_mode FROM fitness_exercises WHERE id IN (${placeholders})`)
    .all(...unique) as Array<{ id: number; equipment: string | null; load_mode: string }>;
  for (const r of rows) {
    map.set(r.id, {
      equipment: r.equipment as ExerciseEquipment | null,
      loadMode: (r.load_mode || 'weight') as ExerciseLoadMode,
    });
  }
  return map;
}

/**
 * Recalcula cronológicamente las banderas is_pr de cada serie para los ejercicios indicados,
 * separando las marcas por equipamiento efectivo (`COALESCE(s.equipment, e.equipment)`).
 */
export function recomputePrsForExercises(
  sqlite: Database.Database,
  exerciseIds: number[]
): void {
  if (exerciseIds.length === 0) return;

  const selectSets = sqlite.prepare(
    `SELECT s.id, s.workout_id, COALESCE(s.equipment, e.equipment) AS eff_equipment,
            e.load_mode, s.load_label, s.set_type, s.weight_kg, s.reps, s.is_completed, s.is_pr
     FROM fitness_workout_sets s
     JOIN fitness_workouts w ON w.id = s.workout_id
     JOIN fitness_exercises e ON e.id = s.exercise_id
     WHERE s.exercise_id = ?
     ORDER BY w.date_iso ASC, w.started_at ASC, w.id ASC, s.set_number ASC, s.id ASC`
  );
  const updatePr = sqlite.prepare('UPDATE fitness_workout_sets SET is_pr = ? WHERE id = ?');

  for (const exId of new Set(exerciseIds)) {
    const rows = selectSets.all(exId) as Array<{
      id: number;
      workout_id: number;
      eff_equipment: string | null;
      load_mode: string;
      load_label: string | null;
      set_type: string;
      weight_kg: number;
      reps: number;
      is_completed: number;
      is_pr: number;
    }>;

    const trackByEquip = new Map<
      string,
      { bestScore: number; baselineWorkoutId: number | null }
    >();

    for (const r of rows) {
      let nextIsPr = 0;
      if (r.is_completed === 1 && r.set_type !== 'warmup' && r.reps > 0) {
        const loadMode = (r.load_mode || 'weight') as ExerciseLoadMode;
        const equipKey =
          loadMode === 'options'
            ? `${r.eff_equipment ?? '__none__'}::${r.load_label ?? '__none__'}`
            : (r.eff_equipment ?? '__none__');
        let track = trackByEquip.get(equipKey);
        if (!track) {
          track = { bestScore: 0, baselineWorkoutId: null };
          trackByEquip.set(equipKey, track);
        }

        const score =
          loadMode === 'bodyweight' || loadMode === 'options'
            ? r.reps * 0.01
            : loadMode === 'assisted'
              ? computeAssistedPerformanceScore(r.weight_kg, r.reps)
              : r.weight_kg > 0
                ? computeEstimated1Rm(r.weight_kg, r.reps)
                : r.reps * 0.01;

        if (track.baselineWorkoutId === null) {
          track.baselineWorkoutId = r.workout_id;
          if (score > track.bestScore) track.bestScore = score;
        } else if (r.workout_id === track.baselineWorkoutId) {
          if (score > track.bestScore) track.bestScore = score;
        } else if (score > track.bestScore + 1e-6) {
          track.bestScore = score;
          nextIsPr = 1;
        }
      }

      if (nextIsPr !== r.is_pr) {
        updatePr.run(nextIsPr, r.id);
      }
    }
  }
}
