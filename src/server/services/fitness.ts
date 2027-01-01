import type Database from 'better-sqlite3';
import type { DrizzleDb } from '../db/index.js';
import { normalizeDiscomfortMap } from '../../shared/checkins.js';
import type { AppLocale } from '../../shared/i18n.js';
import type {
  BodyMetricDTO,
  BodyTelemetryDTO,
  CardioOverviewWindow,
  CardioRoutesOverviewDTO,
  DiscomfortSeverity,
  DiscomfortZoneId,
  ExerciseHistoryPointDTO,
  ExercisePreviousMarkDTO,
  FitnessExerciseDTO,
  FitnessOverviewDTO,
  FitnessRoutineAuditDTO,
  FitnessRoutineDTO,
  FitnessSummaryDTO,
  FitnessWorkoutDTO,
  HealthOverviewDTO,
  HealthTelemetryDTO,
  MuscleSubgroup,
  RoutineAuditPreset,
} from '../../shared/types.js';
import { DEFAULT_TIME_ZONE, getTodayIsoMadrid, shiftDateIso } from '../utils/time.js';
import {
  computeBodyEmaSummary,
  deleteBodyMetric,
  listBodyMetrics,
  upsertBodyMetric,
  type UpsertBodyMetricInput,
} from './fitness/body-metrics.js';
import type { ClimbingRouteInput } from './fitness/climbing.js';
import {
  buildExercisePrecomputedMaps,
  createExercise,
  createExercisesFromLibrary,
  deleteExercise,
  getExerciseHistory,
  getPreviousMarksMap,
  listExercises,
  updateExercise,
  type CreateExerciseInput,
  type FitnessExercisePrecomputedMaps,
  type UpdateExerciseInput,
} from './fitness/exercises.js';
import {
  applyRoutinePatch,
  createRoutine,
  deleteRoutine,
  listRoutines,
  updateRoutine,
  type ApplyRoutinePatchInput,
  type CreateRoutineInput,
  type RoutineItemInput,
  type UpdateRoutineInput,
} from './fitness/routines.js';
import { computeSubgroupAndRoutineAudit } from './fitness/routine-optimizer.js';
import {
  classifyWorkoutActivity,
  computeAssistedPerformanceScore,
  computeEffectiveSetVolumeKg,
  computeEstimated1Rm,
  computeRirAdjustedEstimated1Rm,
  computeTotalSystemEstimated1Rm,
  RIR_ADJUST_CAP,
  getEquipmentLoadMultiplier,
  isUnilateralExerciseName,
  normalizeExerciseName,
  NotFoundError,
  type FitnessDbContext,
} from './fitness/shared.js';
import { getDashboardData, getOverview, getSummary } from './fitness/summary.js';
import {
  buildHealthTelemetry,
  type HealthTelemetryOptions,
} from './fitness/health-telemetry.js';
import {
  buildBodyTelemetry,
  type BodyTelemetrySettingsSnapshot,
} from './fitness/body-telemetry.js';
import { buildCardioRoutesOverview } from './fitness/cardio-overview.js';
import {
  importWorkoutTrack,
  type ImportTrackResult,
} from './fitness/track-import.js';
import {
  countWorkouts,
  createWorkout,
  deleteWorkout,
  getWorkoutById,
  listWorkouts,
  reconcileLinkedStrengthWorkouts,
  updateWorkout,
  upsertExternalWorkout,
  type CreateWorkoutInput,
  type UpdateWorkoutInput,
  type UpsertExternalWorkoutInput,
  type WorkoutSetInput,
} from './fitness/workouts.js';

export type {
  CreateExerciseInput,
  UpdateExerciseInput,
  RoutineItemInput,
  CreateRoutineInput,
  UpdateRoutineInput,
  ApplyRoutinePatchInput,
  WorkoutSetInput,
  ClimbingRouteInput,
  CreateWorkoutInput,
  UpdateWorkoutInput,
  UpsertExternalWorkoutInput,
  UpsertBodyMetricInput,
};

export {
  normalizeExerciseName,
  computeEstimated1Rm,
  computeTotalSystemEstimated1Rm,
  computeRirAdjustedEstimated1Rm,
  RIR_ADJUST_CAP,
  computeAssistedPerformanceScore,
  classifyWorkoutActivity,
  getEquipmentLoadMultiplier,
  isUnilateralExerciseName,
  computeEffectiveSetVolumeKg,
  NotFoundError,
};

/**
 * Fachada pública del dominio Fitness que delega en submódulos cohesivos bajo `services/fitness/`.
 */
export class FitnessService {
  private readonly ctx: FitnessDbContext;
  private healthOverviewProvider: ((year: number | null) => HealthOverviewDTO) | null = null;

  constructor(
    db: DrizzleDb,
    sqlite: Database.Database,
    timeZone = DEFAULT_TIME_ZONE
  ) {
    this.ctx = { db, sqlite, timeZone };
    this.reconcileLinkedStrengthWorkouts();
  }

  setHealthOverviewProvider(provider: (year: number | null) => HealthOverviewDTO): void {
    this.healthOverviewProvider = provider;
  }

  // Exercises
  listExercises(
    includeArchived = false,
    opts?: { exerciseIds?: number[]; precomputed?: FitnessExercisePrecomputedMaps }
  ): FitnessExerciseDTO[] {
    return listExercises(this.ctx, includeArchived, opts);
  }

  createExercise(input: CreateExerciseInput): FitnessExerciseDTO {
    return createExercise(this.ctx, input);
  }

  updateExercise(id: number, input: UpdateExerciseInput): FitnessExerciseDTO {
    return updateExercise(this.ctx, id, input);
  }

  deleteExercise(id: number): boolean {
    return deleteExercise(this.ctx, id);
  }

  createExercisesFromLibrary(
    slugs: readonly string[],
    locale: AppLocale = 'es'
  ): { inserted: number; unarchived: number; createdIds: number[]; exercises: FitnessExerciseDTO[] } {
    return createExercisesFromLibrary(this.ctx, slugs, locale);
  }

  getExerciseHistory(exerciseId: number, equipment?: string): ExerciseHistoryPointDTO[] {
    return getExerciseHistory(this.ctx, exerciseId, equipment);
  }

  getPreviousMarksMap(exerciseIds: number[]): Map<number, ExercisePreviousMarkDTO> {
    return getPreviousMarksMap(this.ctx.sqlite, exerciseIds);
  }

  // Routines
  listRoutines(
    includeArchived = false,
    opts?: { routineId?: number; precomputed?: FitnessExercisePrecomputedMaps }
  ): FitnessRoutineDTO[] {
    return listRoutines(this.ctx, includeArchived, opts);
  }

  createRoutine(input: CreateRoutineInput): FitnessRoutineDTO {
    return createRoutine(this.ctx, input);
  }

  updateRoutine(id: number, input: UpdateRoutineInput): FitnessRoutineDTO {
    return updateRoutine(this.ctx, id, input);
  }

  deleteRoutine(id: number): boolean {
    return deleteRoutine(this.ctx, id);
  }

  applyRoutinePatch(
    routineId: number,
    input: ApplyRoutinePatchInput
  ): { routine: FitnessRoutineDTO; createdExerciseId: number | null } {
    return applyRoutinePatch(this.ctx, routineId, input);
  }

  getRoutineAudit(
    weeklyWorkoutGoal = 4,
    preset: RoutineAuditPreset = 'essential',
    ignoredSubgroups: ReadonlyArray<MuscleSubgroup> = [],
    locale: AppLocale = 'es'
  ): FitnessRoutineAuditDTO {
    const todayIso = getTodayIsoMadrid(new Date(), this.ctx.timeZone);
    const lookbackStart = shiftDateIso(todayIso, -90);
    const checkinStart = shiftDateIso(todayIso, -6);

    const activeExerciseRows = this.ctx.sqlite
      .prepare('SELECT id FROM fitness_exercises WHERE archived = 0')
      .all() as Array<{ id: number }>;
    const precomputed = buildExercisePrecomputedMaps(
      this.ctx.sqlite,
      activeExerciseRows.map((r) => r.id)
    );
    const exercises = this.listExercises(false, { precomputed });
    const routines = this.listRoutines(false, { precomputed });
    const workouts = this.listWorkouts({ limit: 200, from: lookbackStart, to: todayIso });

    const checkinRows = this.ctx.sqlite
      .prepare(
        `SELECT discomforts_json
         FROM daily_checkins
         WHERE date_iso >= ? AND date_iso <= ?
         ORDER BY date_iso ASC`
      )
      .all(checkinStart, todayIso) as Array<{ discomforts_json: string | null }>;

    const activeDiscomforts = new Map<DiscomfortZoneId, DiscomfortSeverity>();
    for (const row of checkinRows) {
      if (!row.discomforts_json) continue;
      try {
        const parsed = normalizeDiscomfortMap(JSON.parse(row.discomforts_json));
        for (const [zone, sev] of Object.entries(parsed) as Array<
          [DiscomfortZoneId, DiscomfortSeverity]
        >) {
          const prev = activeDiscomforts.get(zone);
          if (!prev || sev > prev) {
            activeDiscomforts.set(zone, sev);
          }
        }
      } catch {
        // Ignorar JSON malformado en fila puntual
      }
    }

    return computeSubgroupAndRoutineAudit({
      anchorDateIso: todayIso,
      exercises,
      routines,
      workouts: workouts.map((w) => ({
        id: w.id,
        dateIso: w.dateIso,
        routineId: w.routineId,
        routineName: w.routineName,
        durationMinutes: w.durationMinutes,
        activityKind: w.activityKind,
        climbingRoutesCount: w.totalRoutes,
        sets: w.sets.map((s) => ({
          exerciseId: s.exerciseId,
          exerciseName: s.exerciseName,
          muscleGroup: s.muscleGroup,
          primarySubgroups: s.primarySubgroups,
          secondarySubgroups: s.secondarySubgroups,
          isCompleted: s.isCompleted,
          setType: s.setType,
          weightKg: s.weightKg,
          reps: s.reps,
          rir: s.rir,
        })),
      })),
      activeDiscomforts,
      weeklyWorkoutGoal,
      preset,
      ignoredSubgroups,
      locale,
    });
  }

  // Workouts & PR engine
  listWorkouts(
    options: { limit?: number; offset?: number; year?: number | null; from?: string; to?: string } = {}
  ): FitnessWorkoutDTO[] {
    return listWorkouts(this.ctx, options);
  }

  countWorkouts(options: { year?: number | null; from?: string; to?: string } = {}): number {
    return countWorkouts(this.ctx, options);
  }

  getWorkoutById(id: number): FitnessWorkoutDTO {
    return getWorkoutById(this.ctx, id);
  }

  reconcileLinkedStrengthWorkouts(): void {
    reconcileLinkedStrengthWorkouts(this.ctx);
  }

  upsertExternalWorkout(input: UpsertExternalWorkoutInput): FitnessWorkoutDTO {
    return upsertExternalWorkout(this.ctx, input);
  }

  createWorkout(input: CreateWorkoutInput): FitnessWorkoutDTO {
    return createWorkout(this.ctx, input);
  }

  updateWorkout(id: number, input: UpdateWorkoutInput): FitnessWorkoutDTO {
    return updateWorkout(this.ctx, id, input);
  }

  deleteWorkout(id: number): boolean {
    return deleteWorkout(this.ctx, id);
  }

  // Body Metrics
  listBodyMetrics(limit = 180): BodyMetricDTO[] {
    return listBodyMetrics(this.ctx, limit);
  }

  upsertBodyMetric(input: UpsertBodyMetricInput): BodyMetricDTO {
    return upsertBodyMetric(this.ctx, input);
  }

  deleteBodyMetric(id: number): boolean {
    return deleteBodyMetric(this.ctx, id);
  }

  getBodyEmaSummary(todayIso?: string): {
    emaWeightKg: number | null;
    emaWeightDelta30dKg: number | null;
  } {
    const resolvedToday = todayIso ?? getTodayIsoMadrid(new Date(), this.ctx.timeZone);
    return computeBodyEmaSummary(this.ctx.sqlite, resolvedToday);
  }

  // Overview, Heatmap & Dashboard
  getSummary(todayIso?: string): FitnessSummaryDTO {
    return getSummary(this.ctx, todayIso);
  }

  getOverview(year: number | null = null): FitnessOverviewDTO {
    return getOverview(this.ctx, year, this.healthOverviewProvider);
  }

  getDashboardData(): {
    recentWorkouts: FitnessWorkoutDTO[];
    fitnessSummary: {
      workoutsThisWeek: number;
      workoutsThisYear: number;
      volumeKgThisWeek: number;
      latestWeightKg: number | null;
      weightDelta30dKg: number | null;
    };
  } {
    return getDashboardData(this.ctx);
  }

  getHealthTelemetry(options: HealthTelemetryOptions): HealthTelemetryDTO {
    return buildHealthTelemetry(this.ctx, options);
  }

  getBodyTelemetry(
    settingsSnapshot: BodyTelemetrySettingsSnapshot,
    options?: { todayIso?: string; locale?: AppLocale }
  ): BodyTelemetryDTO {
    return buildBodyTelemetry(this.ctx, settingsSnapshot, options);
  }

  getCardioOverview(
    window: CardioOverviewWindow = '90d',
    locale: AppLocale = 'es'
  ): CardioRoutesOverviewDTO {
    return buildCardioRoutesOverview(this.ctx, window, locale);
  }

  importTrack(input: { filename?: string; content: string }, birthDateIso?: string | null): ImportTrackResult {
    return importWorkoutTrack(this.ctx, input, birthDateIso);
  }
}
