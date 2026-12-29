import type {
  FitnessClimbingRouteDTO,
  FitnessWorkoutDTO,
  HevyUnmappedExerciseDTO,
} from '../../../shared/types.js';
import { formatClimbingRouteLabel } from '../../../shared/climbing.js';
import {
  formatClimbingHevyExerciseTitle,
  HevyApiError,
  mapPetaoMusclesToHevy,
  normalizeFitnessText,
  rirToHevyRpe,
  type HevyMappingRow,
} from './matching.js';
import type Database from 'better-sqlite3';
import { loadMappingLookup, resolveSetMapping } from './catalog.js';
import { formatHevyObsessionDescription, type RecentObsessionTrack } from '../workout-top-track.js';

export function collectMissingMappings(sqlite: Database.Database, workout: FitnessWorkoutDTO): HevyUnmappedExerciseDTO[] {
    const { byPair } = loadMappingLookup(sqlite);
    const missing = new Map<string, HevyUnmappedExerciseDTO>();
    for (const s of workout.sets) {
      if (!s.isCompleted) continue;
      if (resolveSetMapping(byPair, s.exerciseId, s.equipment)) continue;
      const eqKey = s.equipment ?? '';
      const key = `${s.exerciseId}::${eqKey}`;
      if (!missing.has(key)) {
        missing.set(key, {
          exerciseId: s.exerciseId,
          exerciseName: s.exerciseName,
          equipmentKey: eqKey,
        });
      }
    }
    return Array.from(missing.values());
  }

export function isClimbingWorkout(workout: FitnessWorkoutDTO): boolean {
    return workout.activityKind === 'indoor_climbing' || workout.climbingRoutes.length > 0;
  }

export function isEligibleHevyWorkout(workout: FitnessWorkoutDTO): boolean {
    if (isClimbingWorkout(workout)) {
      return workout.climbingRoutes.some((r) => r.isCompleted);
    }
    return workout.sets.some((s) => s.isCompleted);
  }


export function wrapHevyWorkoutPayload(
    workout: FitnessWorkoutDTO,
    exercises: ReadonlyArray<Record<string, unknown>>,
    description: string | null
  ): Record<string, unknown> {
    const startSec = workout.startedAt;
    const rawEndSec =
      workout.finishedAt != null && workout.finishedAt > startSec
        ? workout.finishedAt
        : startSec + Math.max(1, workout.durationMinutes || 45) * 60;
    const endSec = Math.max(startSec + 60, rawEndSec);

    // Solo se envía la obsesión reciente (Traza); siempre como borrador privado sin notas.
    return {
      workout: {
        title: workout.name,
        description,
        start_time: new Date(startSec * 1000).toISOString(),
        end_time: new Date(endSec * 1000).toISOString(),
        is_private: true,
        exercises,
      },
    };
  }

export function buildWorkoutPayload(sqlite: Database.Database, 
    workout: FitnessWorkoutDTO,
    description: string | null = null
  ): Record<string, unknown> {
    const { byPair } = loadMappingLookup(sqlite);
    const completedSets = workout.sets.filter((s) => s.isCompleted);

    const groupedExercises: Array<{
      exercise_template_id: string;
      superset_id: null;
      sets: Array<{
        type: string;
        weight_kg: number | null;
        reps: number | null;
        distance_meters: null;
        duration_seconds: number | null;
        custom_metric: null;
        rpe: number | null;
      }>;
    }> = [];

    for (const s of completedSets) {
      const resolved = resolveSetMapping(byPair, s.exerciseId, s.equipment);
      if (!resolved) {
        throw new HevyApiError(`Ejercicio sin mapear: ${s.exerciseName}`, 400);
      }

      let currentGroup = groupedExercises[groupedExercises.length - 1];
      if (!currentGroup || currentGroup.exercise_template_id !== resolved.hevyTemplateId) {
        currentGroup = {
          exercise_template_id: resolved.hevyTemplateId,
          superset_id: null,
          sets: [],
        };
        groupedExercises.push(currentGroup);
      }

      const tType = resolved.templateType;
      let reps: number | null = Math.max(0, Math.round(s.reps));
      let durationSeconds: number | null = null;
      let weightKg: number | null =
        s.loadMode === 'options' || (s.loadMode === 'bodyweight' && s.weightKg <= 0)
          ? null
          : s.weightKg;

      if (tType === 'duration' || tType === 'weight_duration') {
        durationSeconds = Math.max(1, Math.round(s.reps));
        reps = null;
        weightKg = tType === 'weight_duration' && s.weightKg > 0 ? s.weightKg : null;
      } else if (tType === 'reps_only') {
        weightKg = null;
      }

      currentGroup.sets.push({
        type: s.setType,
        weight_kg: weightKg,
        reps,
        distance_meters: null,
        duration_seconds: durationSeconds,
        custom_metric: null,
        rpe: rirToHevyRpe(s.rir),
      });
    }

    return wrapHevyWorkoutPayload(workout, groupedExercises, description);
  }

export function buildClimbingWorkoutPayload(
    workout: FitnessWorkoutDTO,
    templateIdByTitle: ReadonlyMap<string, string>,
    description: string | null = null
  ): Record<string, unknown> {
    const completedRoutes = workout.climbingRoutes.filter((r) => r.isCompleted);
    const groupedByTitle = new Map<
      string,
      {
        exercise_template_id: string;
        superset_id: null;
        sets: Array<{
          type: 'normal';
          weight_kg: null;
          reps: 1;
          distance_meters: null;
          duration_seconds: null;
          custom_metric: null;
          rpe: null;
        }>;
      }
    >();

    for (const r of completedRoutes) {
      const title = formatClimbingHevyExerciseTitle(r);
      const templateId = templateIdByTitle.get(title);
      if (!templateId) {
        throw new HevyApiError(`No se encontró plantilla de Hevy para "${title}"`, 502);
      }

      let group = groupedByTitle.get(title);
      if (!group) {
        group = {
          exercise_template_id: templateId,
          superset_id: null,
          sets: [],
        };
        groupedByTitle.set(title, group);
      }
      group.sets.push({
        type: 'normal',
        weight_kg: null,
        reps: 1,
        distance_meters: null,
        duration_seconds: null,
        custom_metric: null,
        rpe: null,
      });
    }

    return wrapHevyWorkoutPayload(workout, Array.from(groupedByTitle.values()), description);
  }

  /**
   * Sube una sesión individual (fuerza o escalada) como borrador privado a Hevy (`POST /v1/workouts`).
   * Nunca sobrescribe publicaciones previas salvo que `forceNewPost` sea `true` (subida de una copia nueva).
   */
