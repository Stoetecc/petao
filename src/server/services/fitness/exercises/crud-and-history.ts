import { eq } from 'drizzle-orm';
import { fitnessExercises } from '../../../db/schema.js';
import { EXERCISE_LIBRARY_BY_SLUG } from '../../../../shared/exercise-library.js';
import {
  EXERCISE_LIBRARY_EN,
  getLocalizedLibraryExercise,
} from '../../../../shared/exercise-library-en.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import {
  deriveSecondaryMuscleGroupsFromSubgroups,
  inferExerciseClassification,
} from '../../../../shared/muscle-taxonomy.js';
import type {
  ExerciseEquipment,
  ExerciseEquipmentStatsDTO,
  ExerciseHistoryPointDTO,
  ExerciseLoadMode,
  FitnessExerciseDTO,
  MuscleGroup,
  MuscleSubgroup,
} from '../../../../shared/types.js';
import { nowUnix } from '../../../utils/time.js';
import {
  computeEffectiveSetVolumeKg,
  computeEstimated1Rm,
  normalizeExerciseName,
  normalizeOptionalText,
  NotFoundError,
  parseLoadOptionsJson,
  round1,
  type FitnessDbContext,
} from '../shared.js';
import {
  normalizeSecondaryMuscles,
  normalizeSubgroupList,
  parseSecondaryMusclesJson,
  parseSubgroupsJson,
  resolveExerciseLoadConfig,
  type CreateExerciseInput,
  type UpdateExerciseInput,
} from './helpers.js';
import {
  buildExercisePrecomputedMaps,
  recomputePrsForExercises,
  type FitnessExercisePrecomputedMaps,
} from './marks-and-prs.js';

export function listExercises(
  ctx: FitnessDbContext,
  includeArchived = false,
  opts?: { exerciseIds?: number[]; precomputed?: FitnessExercisePrecomputedMaps }
): FitnessExerciseDTO[] {
  const filterIds = opts?.exerciseIds !== undefined ? Array.from(new Set(opts.exerciseIds)) : null;
  if (filterIds && filterIds.length === 0) return [];

  const clauses: string[] = [];
  const queryParams: unknown[] = [];
  if (!includeArchived) {
    clauses.push('archived = 0');
  }
  if (filterIds) {
    clauses.push(`id IN (${filterIds.map(() => '?').join(',')})`);
    queryParams.push(...filterIds);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

  const rows = ctx.sqlite
    .prepare(
      `SELECT id, name, muscle_group, secondary_muscles_json,
              primary_subgroups_json, secondary_subgroups_json,
              equipment, load_mode, load_unit, load_options_json,
              notes, archived, created_at, updated_at
       FROM fitness_exercises
       ${whereSql}
       ORDER BY archived ASC, name COLLATE NOCASE ASC`
    )
    .all(...queryParams) as Array<{
    id: number;
    name: string;
    muscle_group: string;
    secondary_muscles_json: string | null;
    primary_subgroups_json: string | null;
    secondary_subgroups_json: string | null;
    equipment: string | null;
    load_mode: string;
    load_unit: string | null;
    load_options_json: string | null;
    notes: string | null;
    archived: number;
    created_at: number;
    updated_at: number;
  }>;

  if (rows.length === 0) return [];

  const exerciseIds = rows.map((r) => r.id);
  const placeholders = exerciseIds.map(() => '?').join(',');

  const totalCountsRows = ctx.sqlite
    .prepare(
      `SELECT s.exercise_id, COUNT(DISTINCT s.workout_id) AS workout_count
       FROM fitness_workout_sets s
       WHERE s.exercise_id IN (${placeholders}) AND s.is_completed = 1
       GROUP BY s.exercise_id`
    )
    .all(...exerciseIds) as Array<{ exercise_id: number; workout_count: number }>;
  const totalCountMap = new Map(totalCountsRows.map((r) => [r.exercise_id, r.workout_count]));

  const statsRows = ctx.sqlite
    .prepare(
      `SELECT s.exercise_id,
              COALESCE(s.equipment, e.equipment) AS eff_equipment,
              e.load_mode,
              COUNT(DISTINCT s.workout_id) AS workout_count,
              MAX(CASE WHEN s.set_type != 'warmup' THEN s.weight_kg ELSE NULL END) AS best_weight_kg,
              MIN(CASE WHEN s.set_type != 'warmup' THEN s.weight_kg ELSE NULL END) AS min_weight_kg,
              MAX(w.date_iso) AS last_date_iso,
              MAX(w.started_at) AS last_started_at
       FROM fitness_workout_sets s
       JOIN fitness_exercises e ON e.id = s.exercise_id
       JOIN fitness_workouts w ON w.id = s.workout_id
       WHERE s.exercise_id IN (${placeholders}) AND s.is_completed = 1
       GROUP BY s.exercise_id, eff_equipment
       ORDER BY last_date_iso DESC, last_started_at DESC`
    )
    .all(...exerciseIds) as Array<{
    exercise_id: number;
    eff_equipment: string | null;
    load_mode: string;
    workout_count: number;
    best_weight_kg: number | null;
    min_weight_kg: number | null;
    last_date_iso: string;
    last_started_at: number;
  }>;

  const missingForPrecomputed = opts?.precomputed
    ? exerciseIds.filter((id) => !opts.precomputed!.coveredExerciseIds.has(id))
    : [];
  const maps =
    opts?.precomputed && missingForPrecomputed.length === 0
      ? opts.precomputed
      : buildExercisePrecomputedMaps(ctx.sqlite, exerciseIds);

  const { best1RmByEquipMap, prevByEquipMap, prevGlobalMap } = maps;

  const byEquipListMap = new Map<number, ExerciseEquipmentStatsDTO[]>();
  const unequippedRowMap = new Map<
    number,
    { workoutCount: number; bestWeightKg: number | null; best1RmKg: number | null }
  >();

  for (const st of statsRows) {
    const equipKey = `${st.exercise_id}::${st.eff_equipment ?? ''}`;
    const best1RmKg = best1RmByEquipMap.get(equipKey) ?? null;
    const rawBestWeight = st.load_mode === 'assisted' ? st.min_weight_kg : st.best_weight_kg;
    const bestWeightKg = rawBestWeight != null ? round1(rawBestWeight) : null;

    if (st.eff_equipment) {
      const list = byEquipListMap.get(st.exercise_id) ?? [];
      list.push({
        equipment: st.eff_equipment as ExerciseEquipment,
        workoutCount: st.workout_count,
        bestWeightKg,
        best1RmKg,
        previousSession: prevByEquipMap.get(equipKey) ?? null,
      });
      byEquipListMap.set(st.exercise_id, list);
    } else {
      unequippedRowMap.set(st.exercise_id, {
        workoutCount: st.workout_count,
        bestWeightKg,
        best1RmKg,
      });
    }
  }

  return rows.map((r) => {
    const equip = r.equipment as ExerciseEquipment | null;
    const loadMode = (r.load_mode || 'weight') as ExerciseLoadMode;
    const loadOptions = parseLoadOptionsJson(r.load_options_json);
    const rawByEquipment = byEquipListMap.get(r.id) ?? [];
    const hideWeight = loadMode === 'bodyweight' || loadMode === 'options';
    const byEquipment = rawByEquipment.map((b) => ({
      ...b,
      bestWeightKg: hideWeight ? null : b.bestWeightKg,
      best1RmKg: loadMode === 'weight' ? b.best1RmKg : null,
    }));
    const preferred =
      (equip ? byEquipment.find((b) => b.equipment === equip) : null) ??
      byEquipment[0] ??
      null;
    const fallbackUnequipped = unequippedRowMap.get(r.id) ?? null;

    const primarySubgroups = parseSubgroupsJson(r.primary_subgroups_json);
    const secondarySubgroups = parseSubgroupsJson(
      r.secondary_subgroups_json,
      new Set<MuscleSubgroup>(primarySubgroups)
    );

    return {
      id: r.id,
      name: r.name,
      muscleGroup: r.muscle_group as MuscleGroup,
      secondaryMuscles: parseSecondaryMusclesJson(
        r.muscle_group as MuscleGroup,
        r.secondary_muscles_json
      ),
      primarySubgroups,
      secondarySubgroups,
      equipment: equip,
      loadMode,
      loadUnit: r.load_unit,
      loadOptions,
      notes: r.notes,
      archived: r.archived === 1,
      workoutCount: totalCountMap.get(r.id) ?? 0,
      bestWeightKg: hideWeight
        ? null
        : (preferred?.bestWeightKg ?? fallbackUnequipped?.bestWeightKg ?? null),
      best1RmKg:
        loadMode === 'weight'
          ? (preferred?.best1RmKg ?? fallbackUnequipped?.best1RmKg ?? null)
          : null,
      previousSession: preferred?.previousSession ?? prevGlobalMap.get(r.id) ?? null,
      byEquipment,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

export function getExerciseOrThrow(ctx: FitnessDbContext, id: number): FitnessExerciseDTO {
  const [found] = listExercises(ctx, true, { exerciseIds: [id] });
  if (!found) throw new NotFoundError('Ejercicio no encontrado');
  return found;
}

export function createExercise(
  ctx: FitnessDbContext,
  input: CreateExerciseInput
): FitnessExerciseDTO {
  const name = input.name.trim();
  const normName = normalizeExerciseName(name);
  if (!normName) {
    throw new Error('El nombre del ejercicio no es válido');
  }

  const loadConfig = resolveExerciseLoadConfig(
    input.loadMode ?? 'weight',
    input.loadUnit,
    input.loadOptions
  );

  const now = nowUnix();
  const existing = ctx.sqlite
    .prepare('SELECT id, archived, equipment, load_mode FROM fitness_exercises WHERE norm_name = ? LIMIT 1')
    .get(normName) as
    | { id: number; archived: number; equipment: string | null; load_mode: string }
    | undefined;

  const primaryMuscle = input.muscleGroup ?? 'other';
  const inferred = inferExerciseClassification({
    name,
    muscleGroup: primaryMuscle,
    secondaryMuscles: input.secondaryMuscles,
    equipment: input.equipment ?? null,
  });
  const primarySubgroups =
    input.primarySubgroups && input.primarySubgroups.length > 0
      ? normalizeSubgroupList(input.primarySubgroups)
      : inferred.primarySubgroups;
  const primarySubSet = new Set<MuscleSubgroup>(primarySubgroups);
  const secondarySubgroups =
    input.secondarySubgroups !== undefined
      ? normalizeSubgroupList(input.secondarySubgroups, primarySubSet)
      : normalizeSubgroupList(inferred.secondarySubgroups, primarySubSet);
  const hasExplicitSecondaryMuscles = Boolean(input.secondaryMuscles && input.secondaryMuscles.length > 0);
  const hasExplicitSubgroups =
    input.primarySubgroups !== undefined || input.secondarySubgroups !== undefined;
  const secondaryMuscles = hasExplicitSecondaryMuscles
    ? input.secondarySubgroups !== undefined
      ? normalizeSecondaryMuscles(
          primaryMuscle,
          deriveSecondaryMuscleGroupsFromSubgroups(
            primaryMuscle,
            primarySubgroups,
            secondarySubgroups,
            input.secondaryMuscles
          )
        )
      : normalizeSecondaryMuscles(primaryMuscle, input.secondaryMuscles)
    : hasExplicitSubgroups
      ? normalizeSecondaryMuscles(
          primaryMuscle,
          deriveSecondaryMuscleGroupsFromSubgroups(primaryMuscle, primarySubgroups, secondarySubgroups)
        )
      : [];
  const secondaryMusclesJson = JSON.stringify(secondaryMuscles);
  const primarySubgroupsJson = JSON.stringify(primarySubgroups);
  const secondarySubgroupsJson = JSON.stringify(secondarySubgroups);

  if (existing) {
    if (existing.archived === 1) {
      const nextEquip = input.equipment ?? null;
      ctx.db
        .update(fitnessExercises)
        .set({
          name,
          muscleGroup: primaryMuscle,
          secondaryMusclesJson,
          primarySubgroupsJson,
          secondarySubgroupsJson,
          equipment: nextEquip,
          loadMode: loadConfig.loadMode,
          loadUnit: loadConfig.loadUnit,
          loadOptionsJson: loadConfig.loadOptionsJson,
          notes: normalizeOptionalText(input.notes),
          archived: 0,
          updatedAt: now,
        })
        .where(eq(fitnessExercises.id, existing.id))
        .run();
      if (nextEquip !== existing.equipment || loadConfig.loadMode !== existing.load_mode) {
        recomputePrsForExercises(ctx.sqlite, [existing.id]);
      }
      return getExerciseOrThrow(ctx, existing.id);
    }
    throw new Error(`Ya existe un ejercicio llamado "${name}"`);
  }

  const res = ctx.db
    .insert(fitnessExercises)
    .values({
      name,
      normName,
      muscleGroup: primaryMuscle,
      secondaryMusclesJson,
      primarySubgroupsJson,
      secondarySubgroupsJson,
      equipment: input.equipment ?? null,
      loadMode: loadConfig.loadMode,
      loadUnit: loadConfig.loadUnit,
      loadOptionsJson: loadConfig.loadOptionsJson,
      notes: normalizeOptionalText(input.notes),
      archived: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return getExerciseOrThrow(ctx, Number(res.lastInsertRowid));
}

export function updateExercise(
  ctx: FitnessDbContext,
  id: number,
  input: UpdateExerciseInput
): FitnessExerciseDTO {
  const current = ctx.sqlite
    .prepare(
      `SELECT id, name, norm_name, muscle_group, secondary_muscles_json,
              primary_subgroups_json, secondary_subgroups_json,
              equipment, load_mode, load_unit, load_options_json
       FROM fitness_exercises
       WHERE id = ?
       LIMIT 1`
    )
    .get(id) as
    | {
        id: number;
        name: string;
        norm_name: string;
        muscle_group: string;
        secondary_muscles_json: string | null;
        primary_subgroups_json: string | null;
        secondary_subgroups_json: string | null;
        equipment: string | null;
        load_mode: string;
        load_unit: string | null;
        load_options_json: string | null;
      }
    | undefined;
  if (!current) {
    throw new NotFoundError('Ejercicio no encontrado');
  }

  const patch: Partial<typeof fitnessExercises.$inferInsert> = {
    updatedAt: nowUnix(),
  };

  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    const normName = normalizeExerciseName(trimmed);
    if (!normName) throw new Error('Nombre de ejercicio inválido');
    const dup = ctx.sqlite
      .prepare('SELECT id FROM fitness_exercises WHERE norm_name = ? AND id != ? LIMIT 1')
      .get(normName, id) as { id: number } | undefined;
    if (dup) {
      throw new Error(`Ya existe otro ejercicio llamado "${trimmed}"`);
    }
    patch.name = trimmed;
    patch.normName = normName;
  }
  const effectivePrimary = (input.muscleGroup ?? current.muscle_group) as MuscleGroup;
  if (input.muscleGroup !== undefined) patch.muscleGroup = input.muscleGroup;

  const currentPrimarySubs = parseSubgroupsJson(current.primary_subgroups_json);
  const nextPrimarySubs =
    input.primarySubgroups !== undefined
      ? normalizeSubgroupList(input.primarySubgroups)
      : input.muscleGroup !== undefined && input.muscleGroup !== current.muscle_group
        ? inferExerciseClassification({
            name: patch.name ?? current.name,
            muscleGroup: effectivePrimary,
            equipment: (input.equipment !== undefined
              ? input.equipment
              : current.equipment) as ExerciseEquipment | null,
          }).primarySubgroups
        : currentPrimarySubs;
  const nextPrimarySubSet = new Set<MuscleSubgroup>(nextPrimarySubs);
  const nextSecondarySubs =
    input.secondarySubgroups !== undefined
      ? normalizeSubgroupList(input.secondarySubgroups, nextPrimarySubSet)
      : parseSubgroupsJson(current.secondary_subgroups_json, nextPrimarySubSet);

  if (
    input.primarySubgroups !== undefined ||
    (input.muscleGroup !== undefined && input.muscleGroup !== current.muscle_group)
  ) {
    patch.primarySubgroupsJson = JSON.stringify(nextPrimarySubs);
  }
  if (input.secondarySubgroups !== undefined || input.primarySubgroups !== undefined) {
    patch.secondarySubgroupsJson = JSON.stringify(nextSecondarySubs);
  }

  if (input.secondaryMuscles !== undefined) {
    patch.secondaryMusclesJson = JSON.stringify(
      normalizeSecondaryMuscles(
        effectivePrimary,
        deriveSecondaryMuscleGroupsFromSubgroups(
          effectivePrimary,
          nextPrimarySubs,
          nextSecondarySubs,
          input.secondaryMuscles
        )
      )
    );
  } else if (
    input.muscleGroup !== undefined ||
    input.primarySubgroups !== undefined ||
    input.secondarySubgroups !== undefined
  ) {
    const existingSec = parseSecondaryMusclesJson(effectivePrimary, current.secondary_muscles_json);
    patch.secondaryMusclesJson = JSON.stringify(
      deriveSecondaryMuscleGroupsFromSubgroups(
        effectivePrimary,
        nextPrimarySubs,
        nextSecondarySubs,
        existingSec
      )
    );
  }
  if (input.equipment !== undefined) patch.equipment = input.equipment;
  if (input.notes !== undefined) patch.notes = normalizeOptionalText(input.notes);
  if (input.archived !== undefined) patch.archived = input.archived ? 1 : 0;

  const effectiveLoadMode = (input.loadMode ?? current.load_mode) as ExerciseLoadMode;
  if (
    input.loadMode !== undefined ||
    input.loadUnit !== undefined ||
    input.loadOptions !== undefined
  ) {
    const loadConfig = resolveExerciseLoadConfig(
      effectiveLoadMode,
      input.loadUnit !== undefined ? input.loadUnit : current.load_unit,
      input.loadOptions !== undefined
        ? input.loadOptions
        : parseLoadOptionsJson(current.load_options_json)
    );
    patch.loadMode = loadConfig.loadMode;
    patch.loadUnit = loadConfig.loadUnit;
    patch.loadOptionsJson = loadConfig.loadOptionsJson;
  }

  ctx.db.update(fitnessExercises).set(patch).where(eq(fitnessExercises.id, id)).run();
  if (
    (input.equipment !== undefined && input.equipment !== current.equipment) ||
    effectiveLoadMode !== current.load_mode
  ) {
    recomputePrsForExercises(ctx.sqlite, [id]);
  }
  return getExerciseOrThrow(ctx, id);
}

export function deleteExercise(ctx: FitnessDbContext, id: number): boolean {
  const usage = ctx.sqlite
    .prepare('SELECT COUNT(*) AS c FROM fitness_workout_sets WHERE exercise_id = ?')
    .get(id) as { c: number };
  const routineUsage = ctx.sqlite
    .prepare('SELECT COUNT(*) AS c FROM fitness_routine_items WHERE exercise_id = ?')
    .get(id) as { c: number };
  if (usage.c > 0 || routineUsage.c > 0) {
    // Si tiene historial o pertenece a rutinas, archivar para no destruir entrenamientos ni rutinas
    const res = ctx.db
      .update(fitnessExercises)
      .set({ archived: 1, updatedAt: nowUnix() })
      .where(eq(fitnessExercises.id, id))
      .run();
    return res.changes > 0;
  }
  const res = ctx.db.delete(fitnessExercises).where(eq(fitnessExercises.id, id)).run();
  return res.changes > 0;
}

/**
 * Crea o reactiva de forma idempotente ejercicios seleccionados desde la biblioteca curada (`EXERCISE_LIBRARY`).
 */
export function createExercisesFromLibrary(
  ctx: FitnessDbContext,
  slugs: readonly string[],
  locale: AppLocale = 'es'
): { inserted: number; unarchived: number; createdIds: number[]; exercises: FitnessExerciseDTO[] } {
  const uniqueSlugs = Array.from(new Set(slugs.map((s) => s.trim()).filter(Boolean)));
  const items = uniqueSlugs.map((slug) => {
    const item = EXERCISE_LIBRARY_BY_SLUG[slug];
    if (!item) {
      throw new Error(`Ejercicio de biblioteca desconocido: "${slug}"`);
    }
    return item;
  });

  const now = nowUnix();
  let inserted = 0;
  let unarchived = 0;
  const createdIds: number[] = [];

  const findStmt = ctx.sqlite.prepare(
    'SELECT id, archived FROM fitness_exercises WHERE norm_name = ? LIMIT 1'
  );
  const insertStmt = ctx.sqlite.prepare(
    `INSERT INTO fitness_exercises
     (name, norm_name, muscle_group, secondary_muscles_json, primary_subgroups_json, secondary_subgroups_json, equipment, load_mode, notes, archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
  );
  const reactivateStmt = ctx.sqlite.prepare(
    `UPDATE fitness_exercises
     SET archived = 0, muscle_group = ?, secondary_muscles_json = ?,
         primary_subgroups_json = ?, secondary_subgroups_json = ?, updated_at = ?
     WHERE id = ?`
  );

  ctx.sqlite.transaction(() => {
    for (const item of items) {
      const esNorm = normalizeExerciseName(item.name);
      const enMeta = EXERCISE_LIBRARY_EN[item.slug];
      const enNorm = enMeta ? normalizeExerciseName(enMeta.name) : null;
      const existing =
        (findStmt.get(esNorm) as { id: number; archived: number } | undefined) ??
        (enNorm ? (findStmt.get(enNorm) as { id: number; archived: number } | undefined) : undefined);
      if (existing) {
        if (existing.archived === 1) {
          reactivateStmt.run(
            item.muscleGroup,
            JSON.stringify(item.secondaryMuscles),
            JSON.stringify(item.primarySubgroups),
            JSON.stringify(item.secondarySubgroups),
            now,
            existing.id
          );
          unarchived += 1;
        }
        createdIds.push(existing.id);
        continue;
      }
      const localized = getLocalizedLibraryExercise(item, locale);
      const insertNorm = normalizeExerciseName(localized.name);
      const res = insertStmt.run(
        localized.name,
        insertNorm,
        item.muscleGroup,
        JSON.stringify(item.secondaryMuscles),
        JSON.stringify(item.primarySubgroups),
        JSON.stringify(item.secondarySubgroups),
        item.equipment,
        item.loadMode,
        localized.cues,
        now,
        now
      );
      inserted += 1;
      createdIds.push(Number(res.lastInsertRowid));
    }
  })();

  return {
    inserted,
    unarchived,
    createdIds,
    exercises: listExercises(ctx, false),
  };
}

export function getExerciseHistory(
  ctx: FitnessDbContext,
  exerciseId: number,
  equipment?: string
): ExerciseHistoryPointDTO[] {
  const rows = (
    equipment !== undefined
      ? ctx.sqlite
          .prepare(
            `SELECT w.id AS workout_id,
                    w.date_iso,
                    w.name AS workout_name,
                    e.name AS exercise_name,
                    COALESCE(s.equipment, e.equipment) AS eff_equipment,
                    e.load_mode,
                    s.weight_kg,
                    s.reps,
                    s.set_type
             FROM fitness_workout_sets s
             JOIN fitness_workouts w ON w.id = s.workout_id
             JOIN fitness_exercises e ON e.id = s.exercise_id
             WHERE s.exercise_id = ? AND s.is_completed = 1 AND COALESCE(s.equipment, e.equipment) = ?
             ORDER BY w.date_iso ASC, w.started_at ASC, w.id ASC, s.set_number ASC, s.id ASC`
          )
          .all(exerciseId, equipment)
      : ctx.sqlite
          .prepare(
            `SELECT w.id AS workout_id,
                    w.date_iso,
                    w.name AS workout_name,
                    e.name AS exercise_name,
                    COALESCE(s.equipment, e.equipment) AS eff_equipment,
                    e.load_mode,
                    s.weight_kg,
                    s.reps,
                    s.set_type
             FROM fitness_workout_sets s
             JOIN fitness_workouts w ON w.id = s.workout_id
             JOIN fitness_exercises e ON e.id = s.exercise_id
             WHERE s.exercise_id = ? AND s.is_completed = 1
             ORDER BY w.date_iso ASC, w.started_at ASC, w.id ASC, s.set_number ASC, s.id ASC`
          )
          .all(exerciseId)
  ) as Array<{
    workout_id: number;
    date_iso: string;
    workout_name: string;
    exercise_name: string;
    eff_equipment: string | null;
    load_mode: string;
    weight_kg: number;
    reps: number;
    set_type: string;
  }>;

  const byWorkoutEquip = new Map<string, ExerciseHistoryPointDTO>();
  const assistedInitialized = new Set<string>();
  for (const r of rows) {
    const loadMode = (r.load_mode || 'weight') as ExerciseLoadMode;
    const key = `${r.workout_id}::${r.eff_equipment ?? ''}`;
    let entry = byWorkoutEquip.get(key);
    if (!entry) {
      entry = {
        workoutId: r.workout_id,
        dateIso: r.date_iso,
        workoutName: r.workout_name,
        equipment: r.eff_equipment as ExerciseEquipment | null,
        maxWeightKg: 0,
        estimated1RmKg: 0,
        totalVolumeKg: 0,
        bestSetReps: 0,
        setsCount: 0,
      };
      byWorkoutEquip.set(key, entry);
    }

    entry.setsCount += 1;

    if (r.set_type !== 'warmup') {
      if (loadMode === 'weight') {
        entry.totalVolumeKg = round1(
          entry.totalVolumeKg +
            computeEffectiveSetVolumeKg(
              loadMode,
              r.weight_kg,
              r.reps,
              r.eff_equipment,
              r.exercise_name
            )
        );
      }
      if (loadMode === 'assisted') {
        const assistVal = Math.max(0, round1(r.weight_kg));
        if (!assistedInitialized.has(key) || assistVal < entry.maxWeightKg) {
          assistedInitialized.add(key);
          entry.maxWeightKg = assistVal;
        }
      } else if (
        (loadMode === 'weight' || loadMode === 'custom_number') &&
        r.weight_kg > entry.maxWeightKg
      ) {
        entry.maxWeightKg = round1(r.weight_kg);
      }
      if (r.reps > entry.bestSetReps) {
        entry.bestSetReps = r.reps;
      }
      if (loadMode === 'weight') {
        const est = computeEstimated1Rm(r.weight_kg, r.reps);
        if (est > entry.estimated1RmKg) {
          entry.estimated1RmKg = est;
        }
      }
    }
  }

  return Array.from(byWorkoutEquip.values());
}
