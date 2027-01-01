import type Database from 'better-sqlite3';
import { eq, sql } from 'drizzle-orm';
import {
  fitnessClimbingRoutes,
  fitnessWorkouts,
  fitnessWorkoutSets,
} from '../../../db/schema.js';
import type {
  FitnessWorkoutDTO,
  WorkoutActivityKind,
} from '../../../../shared/types.js';
import { formatDateIsoInTz, nowUnix } from '../../../utils/time.js';
import {
  insertClimbingRoutes,
  recomputeClimbingPrs,
} from '../climbing.js';
import { getExerciseMetaMap, recomputePrsForExercises } from '../exercises.js';
import {
  classifyWorkoutActivity,
  normalizeOptionalText,
  NotFoundError,
  round1,
  roundHalf,
  type FitnessDbContext,
} from '../shared.js';
import {
  findMatchingExternalWorkout,
  findMatchingManualWorkout,
  getLinkableExternalKind,
  getManualWorkoutKind,
  reassignTelemetryIfMissing,
  selectMatchingManualWorkoutFromCandidates,
  type ManualLinkCandidateRow,
} from './matching.js';
import { getWorkoutById, hydrateWorkouts } from './queries.js';
import type {
  CreateWorkoutInput,
  UpdateWorkoutInput,
  UpsertExternalWorkoutInput,
} from './types.js';

export function reconcileLinkedStrengthWorkouts(ctx: FitnessDbContext): void {
  const extRows = ctx.sqlite
    .prepare(
      `SELECT id, source, external_id, name, exercise_type, date_iso, started_at, finished_at,
              duration_minutes, calories_kcal, avg_hr_bpm, distance_meters,
              pace_sec_per_km, elevation_gain_meters, steps, active_zone_minutes,
              has_gps, gps_imported, route_place_label, device_name, max_hr_bpm, cadence_avg_spm,
              hr_zone_light_sec, hr_zone_moderate_sec,
              hr_zone_vigorous_sec, hr_zone_peak_sec
       FROM fitness_workouts
       WHERE source = 'google_health' AND external_id IS NOT NULL
       ORDER BY duration_minutes DESC, id ASC`
    )
    .all() as Array<{
    id: number;
    source: string;
    external_id: string;
    name: string;
    exercise_type: string | null;
    date_iso: string;
    started_at: number;
    finished_at: number | null;
    duration_minutes: number;
    calories_kcal: number | null;
    avg_hr_bpm: number | null;
    distance_meters: number | null;
    pace_sec_per_km: number | null;
    elevation_gain_meters: number | null;
    steps: number | null;
    active_zone_minutes: number | null;
    has_gps: number | null;
    gps_imported: number;
    route_place_label: string | null;
    device_name: string | null;
    max_hr_bpm: number | null;
    cadence_avg_spm: number | null;
    hr_zone_light_sec: number | null;
    hr_zone_moderate_sec: number | null;
    hr_zone_vigorous_sec: number | null;
    hr_zone_peak_sec: number | null;
  }>;

  const linkableExt = extRows.filter(
    (c) =>
      getLinkableExternalKind(c.exercise_type, c.name) !== null &&
      (c.duration_minutes >= 3 || c.calories_kcal != null)
  );
  if (linkableExt.length === 0) return;

  ctx.sqlite.transaction(() => {
    const linkedRows = ctx.sqlite
      .prepare(
        `SELECT linked_source, linked_external_id
         FROM fitness_workouts
         WHERE linked_source IS NOT NULL AND linked_external_id IS NOT NULL`
      )
      .all() as Array<{ linked_source: string; linked_external_id: string }>;
    const linkedKeys = new Set(linkedRows.map((r) => `${r.linked_source}::${r.linked_external_id}`));

    const manualCandidates = ctx.sqlite
      .prepare(
        `SELECT id, name, exercise_type, date_iso, started_at, finished_at, duration_minutes
         FROM fitness_workouts
         WHERE source = 'manual'
           AND linked_external_id IS NULL`
      )
      .all() as ManualLinkCandidateRow[];
    const matchedManualIds = new Set<number>();

    const now = nowUnix();
    for (const ext of linkableExt) {
      const kind = getLinkableExternalKind(ext.exercise_type, ext.name)!;
      const extKey = `${ext.source}::${ext.external_id}`;
      if (linkedKeys.has(extKey)) {
        if (!hasChildWorkoutData(ctx.sqlite, ext.id)) {
          ctx.db.delete(fitnessWorkouts).where(eq(fitnessWorkouts.id, ext.id)).run();
        }
        continue;
      }

      const availableManuals = manualCandidates.filter((m) => !matchedManualIds.has(m.id));
      const manual = selectMatchingManualWorkoutFromCandidates(
        availableManuals,
        kind,
        ext.date_iso,
        ext.started_at,
        ext.finished_at,
        ext.duration_minutes
      );
      if (!manual) continue;

      matchedManualIds.add(manual.id);
      linkedKeys.add(extKey);

      const defaultType = kind === 'indoor_climbing' ? 'INDOOR_CLIMBING' : 'STRENGTH_TRAINING';
      ctx.db
        .update(fitnessWorkouts)
        .set({
          linkedSource: ext.source,
          linkedExternalId: ext.external_id,
          exerciseType: ext.exercise_type ?? defaultType,
          startedAt:
            manual.matchedBySameDate && manual.duration_minutes < 5 && ext.duration_minutes >= 5
              ? ext.started_at
              : manual.started_at,
          finishedAt:
            manual.matchedBySameDate && manual.duration_minutes < 5 && ext.duration_minutes >= 5
              ? ext.finished_at
              : undefined,
          durationMinutes:
            manual.duration_minutes < 5 && ext.duration_minutes >= 5
              ? ext.duration_minutes
              : manual.duration_minutes,
          caloriesKcal: ext.calories_kcal,
          avgHrBpm: ext.avg_hr_bpm,
          distanceMeters: ext.distance_meters != null ? round1(ext.distance_meters) : null,
          paceSecPerKm: ext.pace_sec_per_km,
          elevationGainMeters:
            ext.elevation_gain_meters != null ? round1(ext.elevation_gain_meters) : null,
          steps: ext.steps,
          activeZoneMinutes: ext.active_zone_minutes,
          ...(ext.has_gps !== null ? { hasGps: ext.has_gps } : {}),
          ...(ext.gps_imported === 1 ? { gpsImported: 1 } : {}),
          ...(ext.route_place_label ? { routePlaceLabel: ext.route_place_label } : {}),
          ...(ext.device_name ? { deviceName: ext.device_name } : {}),
          ...(ext.max_hr_bpm !== null ? { maxHrBpm: ext.max_hr_bpm } : {}),
          ...(ext.cadence_avg_spm !== null ? { cadenceAvgSpm: ext.cadence_avg_spm } : {}),
          ...(ext.hr_zone_light_sec !== null ? { hrZoneLightSec: ext.hr_zone_light_sec } : {}),
          ...(ext.hr_zone_moderate_sec !== null ? { hrZoneModerateSec: ext.hr_zone_moderate_sec } : {}),
          ...(ext.hr_zone_vigorous_sec !== null ? { hrZoneVigorousSec: ext.hr_zone_vigorous_sec } : {}),
          ...(ext.hr_zone_peak_sec !== null ? { hrZonePeakSec: ext.hr_zone_peak_sec } : {}),
          updatedAt: now,
        })
        .where(eq(fitnessWorkouts.id, manual.id))
        .run();

      if (!hasChildWorkoutData(ctx.sqlite, ext.id)) {
        reassignTelemetryIfMissing(ctx.sqlite, ext.id, manual.id);
        ctx.db.delete(fitnessWorkouts).where(eq(fitnessWorkouts.id, ext.id)).run();
      }
    }
  })();
}

function hasChildWorkoutData(sqlite: Database.Database, workoutId: number): boolean {
  const hasSets = sqlite
    .prepare('SELECT 1 FROM fitness_workout_sets WHERE workout_id = ? LIMIT 1')
    .get(workoutId);
  if (hasSets) return true;
  const hasRoutes = sqlite
    .prepare('SELECT 1 FROM fitness_climbing_routes WHERE workout_id = ? LIMIT 1')
    .get(workoutId);
  return Boolean(hasRoutes);
}

export function upsertExternalWorkout(
  ctx: FitnessDbContext,
  input: UpsertExternalWorkoutInput
): FitnessWorkoutDTO {
  const now = nowUnix();
  const durationMinutes = Math.max(0, Math.round(input.durationMinutes));
  const distanceMeters = input.distanceMeters != null ? round1(input.distanceMeters) : null;
  const elevationGainMeters =
    input.elevationGainMeters != null ? round1(input.elevationGainMeters) : null;

  // 1. Si ya está vinculado a una sesión manual, actualizar sus métricas sobre esa sesión
  const linked = ctx.sqlite
    .prepare(
      'SELECT id, duration_minutes, exercise_type, name FROM fitness_workouts WHERE linked_source = ? AND linked_external_id = ? LIMIT 1'
    )
    .get(input.source, input.externalId) as
    | { id: number; duration_minutes: number; exercise_type: string | null; name: string }
    | undefined;

  if (linked) {
    const linkedKind = getManualWorkoutKind(linked.exercise_type, linked.name);
    const defaultType =
      linkedKind === 'indoor_climbing' ? 'INDOOR_CLIMBING' : 'STRENGTH_TRAINING';
    ctx.db
      .update(fitnessWorkouts)
      .set({
        exerciseType: input.exerciseType ?? linked.exercise_type ?? defaultType,
        durationMinutes:
          linked.duration_minutes < 5 && durationMinutes >= 5
            ? durationMinutes
            : linked.duration_minutes,
        caloriesKcal: input.caloriesKcal ?? null,
        avgHrBpm: input.avgHrBpm ?? null,
        distanceMeters,
        paceSecPerKm: input.paceSecPerKm ?? null,
        elevationGainMeters,
        steps: input.steps ?? null,
        activeZoneMinutes: input.activeZoneMinutes ?? null,
        ...(input.hasGps !== undefined && input.hasGps !== null
          ? {
              hasGps: input.hasGps
                ? 1
                : sql`CASE WHEN ${fitnessWorkouts.gpsImported} = 1 THEN 1 ELSE 0 END`,
            }
          : {}),
        ...(input.deviceName ? { deviceName: input.deviceName.trim().slice(0, 100) } : {}),
        ...(input.hrZoneLightSec !== undefined && input.hrZoneLightSec !== null
          ? { hrZoneLightSec: Math.max(0, Math.round(input.hrZoneLightSec)) }
          : {}),
        ...(input.hrZoneModerateSec !== undefined && input.hrZoneModerateSec !== null
          ? { hrZoneModerateSec: Math.max(0, Math.round(input.hrZoneModerateSec)) }
          : {}),
        ...(input.hrZoneVigorousSec !== undefined && input.hrZoneVigorousSec !== null
          ? { hrZoneVigorousSec: Math.max(0, Math.round(input.hrZoneVigorousSec)) }
          : {}),
        ...(input.hrZonePeakSec !== undefined && input.hrZonePeakSec !== null
          ? { hrZonePeakSec: Math.max(0, Math.round(input.hrZonePeakSec)) }
          : {}),
        updatedAt: now,
      })
      .where(eq(fitnessWorkouts.id, linked.id))
      .run();
    return getWorkoutById(ctx, linked.id);
  }

  const existing = ctx.sqlite
    .prepare('SELECT id FROM fitness_workouts WHERE source = ? AND external_id = ? LIMIT 1')
    .get(input.source, input.externalId) as { id: number } | undefined;

  // 2. Si es entreno de fuerza o escalada y coincide con una sesión manual sin vincular, unificar en ella
  const linkKind = getLinkableExternalKind(input.exerciseType, input.name);
  if (linkKind !== null && (durationMinutes >= 3 || input.caloriesKcal != null)) {
    const manual = findMatchingManualWorkout(
      ctx.sqlite,
      linkKind,
      input.dateIso,
      input.startedAt,
      input.finishedAt ?? null,
      durationMinutes
    );
    if (manual) {
      const defaultType =
        linkKind === 'indoor_climbing' ? 'INDOOR_CLIMBING' : 'STRENGTH_TRAINING';
      ctx.sqlite.transaction(() => {
        ctx.db
          .update(fitnessWorkouts)
          .set({
            linkedSource: input.source,
            linkedExternalId: input.externalId,
            exerciseType: input.exerciseType ?? defaultType,
            startedAt:
              manual.matchedBySameDate && manual.duration_minutes < 5 && durationMinutes >= 5
                ? input.startedAt
                : manual.started_at,
            finishedAt:
              manual.matchedBySameDate && manual.duration_minutes < 5 && durationMinutes >= 5
                ? (input.finishedAt ?? null)
                : undefined,
            durationMinutes:
              manual.duration_minutes < 5 && durationMinutes >= 5
                ? durationMinutes
                : manual.duration_minutes,
            caloriesKcal: input.caloriesKcal ?? null,
            avgHrBpm: input.avgHrBpm ?? null,
            distanceMeters,
            paceSecPerKm: input.paceSecPerKm ?? null,
            elevationGainMeters,
            steps: input.steps ?? null,
            activeZoneMinutes: input.activeZoneMinutes ?? null,
            ...(input.hasGps !== undefined && input.hasGps !== null
              ? {
                  hasGps: input.hasGps
                    ? 1
                    : sql`CASE WHEN ${fitnessWorkouts.gpsImported} = 1 THEN 1 ELSE 0 END`,
                }
              : {}),
            ...(input.deviceName ? { deviceName: input.deviceName.trim().slice(0, 100) } : {}),
            ...(input.hrZoneLightSec !== undefined && input.hrZoneLightSec !== null
              ? { hrZoneLightSec: Math.max(0, Math.round(input.hrZoneLightSec)) }
              : {}),
            ...(input.hrZoneModerateSec !== undefined && input.hrZoneModerateSec !== null
              ? { hrZoneModerateSec: Math.max(0, Math.round(input.hrZoneModerateSec)) }
              : {}),
            ...(input.hrZoneVigorousSec !== undefined && input.hrZoneVigorousSec !== null
              ? { hrZoneVigorousSec: Math.max(0, Math.round(input.hrZoneVigorousSec)) }
              : {}),
            ...(input.hrZonePeakSec !== undefined && input.hrZonePeakSec !== null
              ? { hrZonePeakSec: Math.max(0, Math.round(input.hrZonePeakSec)) }
              : {}),
            updatedAt: now,
          })
          .where(eq(fitnessWorkouts.id, manual.id))
          .run();

        if (existing && !hasChildWorkoutData(ctx.sqlite, existing.id)) {
          reassignTelemetryIfMissing(ctx.sqlite, existing.id, manual.id);
          ctx.db.delete(fitnessWorkouts).where(eq(fitnessWorkouts.id, existing.id)).run();
        }
      })();
      return getWorkoutById(ctx, manual.id);
    }
  }

  const values = {
    name: input.name.trim(),
    exerciseType: input.exerciseType ?? null,
    dateIso: input.dateIso,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt ?? null,
    durationMinutes,
    notes: normalizeOptionalText(input.notes),
    caloriesKcal: input.caloriesKcal ?? null,
    avgHrBpm: input.avgHrBpm ?? null,
    distanceMeters,
    paceSecPerKm: input.paceSecPerKm ?? null,
    elevationGainMeters,
    steps: input.steps ?? null,
    activeZoneMinutes: input.activeZoneMinutes ?? null,
    ...(input.hasGps !== undefined && input.hasGps !== null
      ? { hasGps: input.hasGps ? 1 : 0 }
      : {}),
    ...(input.deviceName ? { deviceName: input.deviceName.trim().slice(0, 100) } : {}),
    ...(input.hrZoneLightSec !== undefined && input.hrZoneLightSec !== null
      ? { hrZoneLightSec: Math.max(0, Math.round(input.hrZoneLightSec)) }
      : {}),
    ...(input.hrZoneModerateSec !== undefined && input.hrZoneModerateSec !== null
      ? { hrZoneModerateSec: Math.max(0, Math.round(input.hrZoneModerateSec)) }
      : {}),
    ...(input.hrZoneVigorousSec !== undefined && input.hrZoneVigorousSec !== null
      ? { hrZoneVigorousSec: Math.max(0, Math.round(input.hrZoneVigorousSec)) }
      : {}),
    ...(input.hrZonePeakSec !== undefined && input.hrZonePeakSec !== null
      ? { hrZonePeakSec: Math.max(0, Math.round(input.hrZonePeakSec)) }
      : {}),
    updatedAt: now,
  };

  if (existing) {
    ctx.db
      .update(fitnessWorkouts)
      .set(values)
      .where(eq(fitnessWorkouts.id, existing.id))
      .run();
    return getWorkoutById(ctx, existing.id);
  }

  const res = ctx.db
    .insert(fitnessWorkouts)
    .values({
      routineId: null,
      source: input.source,
      externalId: input.externalId,
      createdAt: now,
      ...values,
    })
    .run();

  return getWorkoutById(ctx, Number(res.lastInsertRowid));
}

export function createWorkout(
  ctx: FitnessDbContext,
  input: CreateWorkoutInput
): FitnessWorkoutDTO {
  const clientRequestId = input.clientRequestId?.trim() || null;
  if (clientRequestId) {
    const existingByReq = ctx.sqlite
      .prepare('SELECT id FROM fitness_workouts WHERE client_request_id = ? LIMIT 1')
      .get(clientRequestId) as { id: number } | undefined;
    if (existingByReq) {
      return getWorkoutById(ctx, existingByReq.id);
    }
  }

  const now = nowUnix();
  const startedAt = input.startedAt ?? now;
  const dateIso = input.dateIso ?? formatDateIsoInTz(new Date(startedAt * 1000), ctx.timeZone);
  const finishedAt =
    input.finishedAt !== undefined
      ? input.finishedAt
      : input.startedAt !== undefined
        ? null
        : now;
  const computedDuration =
    input.durationMinutes !== undefined
      ? input.durationMinutes
      : finishedAt != null && finishedAt > startedAt
        ? Math.min(1440, Math.max(1, Math.round((finishedAt - startedAt) / 60)))
        : 0;

  const setsInput = input.sets ?? [];
  const routesInput = input.climbingRoutes ?? [];
  const isClimbing =
    input.sessionKind === 'indoor_climbing' ||
    (routesInput.length > 0 && setsInput.length === 0);
  const linkKind: 'strength' | 'indoor_climbing' = isClimbing ? 'indoor_climbing' : 'strength';

  let workoutId = 0;
  const affectedExerciseIds = new Set<number>();
  const exerciseMetaMap = getExerciseMetaMap(
    ctx.sqlite,
    setsInput.map((s) => s.exerciseId)
  );

  ctx.sqlite.transaction(() => {
    if (clientRequestId) {
      const existingInTx = ctx.sqlite
        .prepare('SELECT id FROM fitness_workouts WHERE client_request_id = ? LIMIT 1')
        .get(clientRequestId) as { id: number } | undefined;
      if (existingInTx) {
        workoutId = existingInTx.id;
        return;
      }
    }

    const matchedExt = findMatchingExternalWorkout(
      ctx.sqlite,
      linkKind,
      dateIso,
      startedAt,
      finishedAt,
      computedDuration
    );
    const adoptExtTiming = Boolean(
      matchedExt &&
        matchedExt.matchedBySameDate &&
        input.durationMinutes === undefined &&
        computedDuration < 5 &&
        matchedExt.duration_minutes >= 5
    );
    const effectiveDuration =
      matchedExt &&
      input.durationMinutes === undefined &&
      computedDuration < 5 &&
      matchedExt.duration_minutes >= 5
        ? matchedExt.duration_minutes
        : computedDuration;

    const res = ctx.db
      .insert(fitnessWorkouts)
      .values({
        routineId: isClimbing ? null : (input.routineId ?? null),
        name: input.name.trim(),
        dateIso,
        startedAt: adoptExtTiming && matchedExt ? matchedExt.started_at : startedAt,
        finishedAt: adoptExtTiming && matchedExt ? matchedExt.finished_at : finishedAt,
        durationMinutes: effectiveDuration,
        notes: normalizeOptionalText(input.notes),
        perceivedDifficulty: input.perceivedDifficulty ?? null,
        preWorkout: input.preWorkout ? 1 : 0,
        isDeload: input.isDeload ? 1 : 0,
        source: 'manual',
        externalId: null,
        clientRequestId,
        linkedSource: matchedExt ? matchedExt.source : null,
        linkedExternalId: matchedExt ? matchedExt.external_id : null,
        exerciseType: matchedExt
          ? matchedExt.exercise_type ?? (isClimbing ? 'INDOOR_CLIMBING' : 'STRENGTH_TRAINING')
          : isClimbing
            ? 'INDOOR_CLIMBING'
            : null,
        caloriesKcal: matchedExt?.calories_kcal ?? null,
        avgHrBpm: matchedExt?.avg_hr_bpm ?? null,
        distanceMeters: matchedExt?.distance_meters ?? null,
        paceSecPerKm: matchedExt?.pace_sec_per_km ?? null,
        elevationGainMeters: matchedExt?.elevation_gain_meters ?? null,
        steps: matchedExt?.steps ?? null,
        activeZoneMinutes: matchedExt?.active_zone_minutes ?? null,
        hasGps: matchedExt?.has_gps ?? null,
        gpsImported: matchedExt?.gps_imported ?? 0,
        routePlaceLabel: matchedExt?.route_place_label ?? null,
        deviceName: matchedExt?.device_name ?? null,
        maxHrBpm: matchedExt?.max_hr_bpm ?? null,
        cadenceAvgSpm: matchedExt?.cadence_avg_spm ?? null,
        hrZoneLightSec: matchedExt?.hr_zone_light_sec ?? null,
        hrZoneModerateSec: matchedExt?.hr_zone_moderate_sec ?? null,
        hrZoneVigorousSec: matchedExt?.hr_zone_vigorous_sec ?? null,
        hrZonePeakSec: matchedExt?.hr_zone_peak_sec ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    workoutId = Number(res.lastInsertRowid);

    if (matchedExt && !hasChildWorkoutData(ctx.sqlite, matchedExt.id)) {
      reassignTelemetryIfMissing(ctx.sqlite, matchedExt.id, workoutId);
      ctx.db.delete(fitnessWorkouts).where(eq(fitnessWorkouts.id, matchedExt.id)).run();
    }

    if (isClimbing) {
      insertClimbingRoutes(ctx, workoutId, routesInput, now);
      recomputeClimbingPrs(ctx.sqlite);
    } else {
      const perExerciseSetCounter = new Map<number, number>();
      for (const s of setsInput) {
        affectedExerciseIds.add(s.exerciseId);
        const nextNum = (perExerciseSetCounter.get(s.exerciseId) ?? 0) + 1;
        perExerciseSetCounter.set(s.exerciseId, nextNum);
        const meta = exerciseMetaMap.get(s.exerciseId);
        const loadMode = meta?.loadMode ?? 'weight';
        const setEquipment = s.equipment !== undefined ? s.equipment : (meta?.equipment ?? null);
        const storedWeight =
          loadMode === 'bodyweight' || loadMode === 'options' ? 0 : round1(s.weightKg ?? 0);
        const storedLoadLabel =
          loadMode === 'options' ? normalizeOptionalText(s.loadLabel) : null;

        ctx.db
          .insert(fitnessWorkoutSets)
          .values({
            workoutId,
            exerciseId: s.exerciseId,
            equipment: setEquipment,
            setNumber: s.setNumber ?? nextNum,
            setType: s.setType ?? 'normal',
            weightKg: storedWeight,
            loadLabel: storedLoadLabel,
            reps: Math.max(0, roundHalf(s.reps ?? 0)),
            rir: s.rir ?? null,
            isCompleted: s.isCompleted === false ? 0 : 1,
            isPr: 0,
            completedAt: s.isCompleted === false ? null : (s.completedAt ?? null),
            blockNote: normalizeOptionalText(s.blockNote),
            createdAt: now,
          })
          .run();
      }

      recomputePrsForExercises(ctx.sqlite, Array.from(affectedExerciseIds));
    }
  })();

  return getWorkoutById(ctx, workoutId);
}

export function updateWorkout(
  ctx: FitnessDbContext,
  id: number,
  input: UpdateWorkoutInput
): FitnessWorkoutDTO {
  const existing = ctx.sqlite
    .prepare(
      'SELECT id, source, external_id, linked_source, linked_external_id, exercise_type, name FROM fitness_workouts WHERE id = ? LIMIT 1'
    )
    .get(id) as
    | {
        id: number;
        source: string;
        external_id: string | null;
        linked_source: string | null;
        linked_external_id: string | null;
        exercise_type: string | null;
        name: string;
      }
    | undefined;
  if (!existing) throw new NotFoundError('Entrenamiento no encontrado');

  const now = nowUnix();
  ctx.sqlite.transaction(() => {
    const affectedExerciseIds = new Set<number>();
    const prevEx = ctx.sqlite
      .prepare('SELECT DISTINCT exercise_id FROM fitness_workout_sets WHERE workout_id = ?')
      .all(id) as Array<{ exercise_id: number }>;
    for (const p of prevEx) affectedExerciseIds.add(p.exercise_id);

    const prevRoutes = ctx.sqlite
      .prepare('SELECT COUNT(*) AS c FROM fitness_climbing_routes WHERE workout_id = ?')
      .get(id) as { c: number };

    const patch: Partial<typeof fitnessWorkouts.$inferInsert> = {
      updatedAt: now,
    };
    if (input.routineId !== undefined) patch.routineId = input.routineId;
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.dateIso !== undefined) patch.dateIso = input.dateIso;
    if (input.startedAt !== undefined) patch.startedAt = input.startedAt;
    if (input.finishedAt !== undefined) patch.finishedAt = input.finishedAt;
    if (input.durationMinutes !== undefined) patch.durationMinutes = input.durationMinutes;
    if (input.notes !== undefined) patch.notes = normalizeOptionalText(input.notes);
    if (input.perceivedDifficulty !== undefined) {
      patch.perceivedDifficulty = input.perceivedDifficulty ?? null;
    }
    if (input.preWorkout !== undefined) patch.preWorkout = input.preWorkout ? 1 : 0;
    if (input.isDeload !== undefined) patch.isDeload = input.isDeload ? 1 : 0;

    if (input.climbingRoutes !== undefined || input.sets !== undefined) {
      if (existing.source === 'google_health' && existing.external_id) {
        patch.source = 'manual';
        patch.externalId = null;
        patch.linkedSource = 'google_health';
        patch.linkedExternalId = existing.external_id;
      }
      if (input.climbingRoutes !== undefined) {
        patch.exerciseType = 'INDOOR_CLIMBING';
      } else if (input.sets !== undefined && !existing.exercise_type) {
        patch.exerciseType = 'STRENGTH_TRAINING';
      }
    } else if (input.sessionKind === 'indoor_climbing') {
      patch.exerciseType = existing.exercise_type ?? 'INDOOR_CLIMBING';
    }

    ctx.db.update(fitnessWorkouts).set(patch).where(eq(fitnessWorkouts.id, id)).run();

    if (input.sets !== undefined) {
      const exerciseMetaMap = getExerciseMetaMap(
        ctx.sqlite,
        input.sets.map((s) => s.exerciseId)
      );
      ctx.db.delete(fitnessWorkoutSets).where(eq(fitnessWorkoutSets.workoutId, id)).run();
      const perExerciseSetCounter = new Map<number, number>();
      for (const s of input.sets) {
        affectedExerciseIds.add(s.exerciseId);
        const nextNum = (perExerciseSetCounter.get(s.exerciseId) ?? 0) + 1;
        perExerciseSetCounter.set(s.exerciseId, nextNum);
        const meta = exerciseMetaMap.get(s.exerciseId);
        const loadMode = meta?.loadMode ?? 'weight';
        const setEquipment = s.equipment !== undefined ? s.equipment : (meta?.equipment ?? null);
        const storedWeight =
          loadMode === 'bodyweight' || loadMode === 'options' ? 0 : round1(s.weightKg ?? 0);
        const storedLoadLabel =
          loadMode === 'options' ? normalizeOptionalText(s.loadLabel) : null;

        ctx.db
          .insert(fitnessWorkoutSets)
          .values({
            workoutId: id,
            exerciseId: s.exerciseId,
            equipment: setEquipment,
            setNumber: s.setNumber ?? nextNum,
            setType: s.setType ?? 'normal',
            weightKg: storedWeight,
            loadLabel: storedLoadLabel,
            reps: Math.max(0, roundHalf(s.reps ?? 0)),
            rir: s.rir ?? null,
            isCompleted: s.isCompleted === false ? 0 : 1,
            isPr: 0,
            completedAt: s.isCompleted === false ? null : (s.completedAt ?? null),
            blockNote: normalizeOptionalText(s.blockNote),
            createdAt: now,
          })
          .run();
      }
    }

    if (input.climbingRoutes !== undefined) {
      ctx.db.delete(fitnessClimbingRoutes).where(eq(fitnessClimbingRoutes.workoutId, id)).run();
      insertClimbingRoutes(ctx, id, input.climbingRoutes, now);
    }

    if (input.sets !== undefined || input.dateIso !== undefined) {
      recomputePrsForExercises(ctx.sqlite, Array.from(affectedExerciseIds));
    }
    if (
      input.climbingRoutes !== undefined ||
      (input.dateIso !== undefined && prevRoutes.c > 0)
    ) {
      recomputeClimbingPrs(ctx.sqlite);
    }
  })();

  return getWorkoutById(ctx, id);
}

export function deleteWorkout(ctx: FitnessDbContext, id: number): boolean {
  let deleted = false;
  ctx.sqlite.transaction(() => {
    const prevEx = ctx.sqlite
      .prepare('SELECT DISTINCT exercise_id FROM fitness_workout_sets WHERE workout_id = ?')
      .all(id) as Array<{ exercise_id: number }>;
    const prevRoutes = ctx.sqlite
      .prepare('SELECT COUNT(*) AS c FROM fitness_climbing_routes WHERE workout_id = ?')
      .get(id) as { c: number };
    const res = ctx.db.delete(fitnessWorkouts).where(eq(fitnessWorkouts.id, id)).run();
    deleted = res.changes > 0;
    if (deleted) {
      ctx.sqlite.prepare('DELETE FROM coach_embeddings WHERE doc_key = ?').run(`workout:${id}`);
      recomputePrsForExercises(
        ctx.sqlite,
        prevEx.map((p) => p.exercise_id)
      );
      if (prevRoutes.c > 0) {
        recomputeClimbingPrs(ctx.sqlite);
      }
    }
  })();
  return deleted;
}

