import { eq } from 'drizzle-orm';
import { fitnessRoutineItems, fitnessRoutines } from '../../db/schema.js';
import { isValidMuscleGroup, isValidMuscleSubgroup } from '../../../shared/muscle-taxonomy.js';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessRoutineDTO,
  FitnessRoutineItemDTO,
  MuscleGroup,
  MuscleSubgroup,
  RoutinePatchKind,
} from '../../../shared/types.js';
import { nowUnix } from '../../utils/time.js';
import {
  buildExercisePrecomputedMaps,
  createExercisesFromLibrary,
  deriveBest1RmByExercise,
  type FitnessExercisePrecomputedMaps,
} from './exercises.js';
import {
  normalizeOptionalText,
  NotFoundError,
  parseLoadOptionsJson,
  type FitnessDbContext,
} from './shared.js';

export interface RoutineItemInput {
  exerciseId: number;
  targetSets?: number;
  targetRepsMin?: number;
  targetRepsMax?: number | null;
  notes?: string | null;
}

export interface CreateRoutineInput {
  name: string;
  description?: string | null;
  color?: string;
  items?: RoutineItemInput[];
}

export interface UpdateRoutineInput {
  name?: string;
  description?: string | null;
  color?: string;
  archived?: boolean;
  sortOrder?: number;
  items?: RoutineItemInput[];
}

function resolvePrecomputedMaps(
  ctx: FitnessDbContext,
  exerciseIds: number[],
  precomputed?: FitnessExercisePrecomputedMaps
): FitnessExercisePrecomputedMaps {
  const uniqueIds = Array.from(new Set(exerciseIds));
  if (uniqueIds.length === 0) {
    return buildExercisePrecomputedMaps(ctx.sqlite, []);
  }
  if (!precomputed) {
    return buildExercisePrecomputedMaps(ctx.sqlite, uniqueIds);
  }
  const missingIds = uniqueIds.filter((id) => !precomputed.coveredExerciseIds.has(id));
  if (missingIds.length === 0) {
    return precomputed;
  }
  const extra = buildExercisePrecomputedMaps(ctx.sqlite, missingIds);
  const covered = new Set(precomputed.coveredExerciseIds);
  for (const id of extra.coveredExerciseIds) covered.add(id);
  const best1RmByEquipMap = new Map(precomputed.best1RmByEquipMap);
  for (const [k, v] of extra.best1RmByEquipMap) best1RmByEquipMap.set(k, v);
  const prevByEquipMap = new Map(precomputed.prevByEquipMap);
  for (const [k, v] of extra.prevByEquipMap) prevByEquipMap.set(k, v);
  const prevGlobalMap = new Map(precomputed.prevGlobalMap);
  for (const [k, v] of extra.prevGlobalMap) prevGlobalMap.set(k, v);
  return {
    coveredExerciseIds: covered,
    best1RmByEquipMap,
    prevByEquipMap,
    prevGlobalMap,
  };
}

export function listRoutines(
  ctx: FitnessDbContext,
  includeArchived = false,
  opts?: { routineId?: number; precomputed?: FitnessExercisePrecomputedMaps }
): FitnessRoutineDTO[] {
  const whereClauses: string[] = [];
  const params: unknown[] = [];
  if (!includeArchived) {
    whereClauses.push('r.archived = 0');
  }
  if (opts?.routineId !== undefined) {
    whereClauses.push('r.id = ?');
    params.push(opts.routineId);
  }
  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const routineRows = ctx.sqlite
    .prepare(
      `SELECT r.id, r.name, r.description, r.color, r.sort_order, r.archived, r.created_at, r.updated_at,
              COUNT(w.id) AS workout_count,
              MAX(w.date_iso) AS last_date_iso
       FROM fitness_routines r
       LEFT JOIN fitness_workouts w ON w.routine_id = r.id
       ${whereSql}
       GROUP BY r.id
       ORDER BY r.archived ASC, r.sort_order ASC, r.id ASC`
    )
    .all(...params) as Array<{
    id: number;
    name: string;
    description: string | null;
    color: string;
    sort_order: number;
    archived: number;
    created_at: number;
    updated_at: number;
    workout_count: number;
    last_date_iso: string | null;
  }>;

  if (routineRows.length === 0) return [];

  const routineIds = routineRows.map((r) => r.id);
  const routinePlaceholders = routineIds.map(() => '?').join(',');
  const itemRows = ctx.sqlite
    .prepare(
      `SELECT ri.id, ri.routine_id, ri.exercise_id, ri.sort_order,
              ri.target_sets, ri.target_reps_min, ri.target_reps_max, ri.notes,
              e.name AS exercise_name, e.muscle_group, e.secondary_muscles_json,
              e.primary_subgroups_json, e.secondary_subgroups_json,
              e.equipment, e.load_mode, e.load_unit, e.load_options_json
       FROM fitness_routine_items ri
       JOIN fitness_exercises e ON e.id = ri.exercise_id
       WHERE ri.routine_id IN (${routinePlaceholders})
       ORDER BY ri.routine_id ASC, ri.sort_order ASC, ri.id ASC`
    )
    .all(...routineIds) as Array<{
    id: number;
    routine_id: number;
    exercise_id: number;
    sort_order: number;
    target_sets: number;
    target_reps_min: number;
    target_reps_max: number | null;
    notes: string | null;
    exercise_name: string;
    muscle_group: string;
    secondary_muscles_json: string | null;
    primary_subgroups_json: string | null;
    secondary_subgroups_json: string | null;
    equipment: string | null;
    load_mode: string;
    load_unit: string | null;
    load_options_json: string | null;
  }>;

  const parseStringArray = (raw: string | null): string[] => {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };

  const exerciseIds = itemRows.map((i) => i.exercise_id);
  const maps = resolvePrecomputedMaps(ctx, exerciseIds, opts?.precomputed);
  const prevMap = maps.prevGlobalMap;
  const prevByEquipMap = maps.prevByEquipMap;
  const best1RmByEquipMap = maps.best1RmByEquipMap;
  const best1RmMap = deriveBest1RmByExercise(best1RmByEquipMap);

  const itemsByRoutine = new Map<number, FitnessRoutineItemDTO[]>();
  for (const it of itemRows) {
    const equip = it.equipment as ExerciseEquipment | null;
    const loadMode = (it.load_mode || 'weight') as ExerciseLoadMode;
    const equipKey = equip ? `${it.exercise_id}::${equip}` : null;
    const primaryGroup = it.muscle_group as MuscleGroup;
    const secondaryMuscles = parseStringArray(it.secondary_muscles_json).filter(
      (m): m is MuscleGroup => isValidMuscleGroup(m) && m !== primaryGroup
    );
    const primarySubgroups = parseStringArray(it.primary_subgroups_json).filter(
      isValidMuscleSubgroup
    ) as MuscleSubgroup[];
    const primarySet = new Set<MuscleSubgroup>(primarySubgroups);
    const secondarySubgroups = parseStringArray(it.secondary_subgroups_json).filter(
      (sg): sg is MuscleSubgroup => isValidMuscleSubgroup(sg) && !primarySet.has(sg)
    );
    const list = itemsByRoutine.get(it.routine_id) ?? [];
    list.push({
      id: it.id,
      exerciseId: it.exercise_id,
      exerciseName: it.exercise_name,
      muscleGroup: primaryGroup,
      secondaryMuscles,
      primarySubgroups,
      secondarySubgroups,
      equipment: equip,
      loadMode,
      loadUnit: it.load_unit,
      loadOptions: parseLoadOptionsJson(it.load_options_json),
      sortOrder: it.sort_order,
      targetSets: it.target_sets,
      targetRepsMin: it.target_reps_min,
      targetRepsMax: it.target_reps_max,
      notes: it.notes,
      best1RmKg:
        loadMode === 'weight'
          ? ((equipKey ? best1RmByEquipMap.get(equipKey) : best1RmMap.get(it.exercise_id)) ?? null)
          : null,
      previousSession:
        (equipKey ? prevByEquipMap.get(equipKey) : prevMap.get(it.exercise_id)) ?? null,
    });
    itemsByRoutine.set(it.routine_id, list);
  }

  return routineRows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    color: r.color,
    sortOrder: r.sort_order,
    archived: r.archived === 1,
    items: itemsByRoutine.get(r.id) ?? [],
    lastPerformedDateIso: r.last_date_iso,
    workoutCount: r.workout_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

function getRoutineOrThrow(ctx: FitnessDbContext, id: number): FitnessRoutineDTO {
  const [found] = listRoutines(ctx, true, { routineId: id });
  if (!found) throw new NotFoundError('Rutina no encontrada');
  return found;
}

export function createRoutine(ctx: FitnessDbContext, input: CreateRoutineInput): FitnessRoutineDTO {
  const now = nowUnix();
  const maxSort = ctx.sqlite
    .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM fitness_routines')
    .get() as { m: number };

  let routineId = 0;
  ctx.sqlite.transaction(() => {
    const res = ctx.db
      .insert(fitnessRoutines)
      .values({
        name: input.name.trim(),
        description: normalizeOptionalText(input.description),
        color: input.color ?? '#ec4899',
        sortOrder: maxSort.m + 1,
        archived: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    routineId = Number(res.lastInsertRowid);

    const items = input.items ?? [];
    items.forEach((it, idx) => {
      ctx.db
        .insert(fitnessRoutineItems)
        .values({
          routineId,
          exerciseId: it.exerciseId,
          sortOrder: idx,
          targetSets: it.targetSets ?? 3,
          targetRepsMin: it.targetRepsMin ?? 8,
          targetRepsMax: it.targetRepsMax ?? null,
          notes: normalizeOptionalText(it.notes),
        })
        .run();
    });
  })();

  return getRoutineOrThrow(ctx, routineId);
}

export function updateRoutine(
  ctx: FitnessDbContext,
  id: number,
  input: UpdateRoutineInput
): FitnessRoutineDTO {
  const existing = ctx.sqlite
    .prepare('SELECT id FROM fitness_routines WHERE id = ? LIMIT 1')
    .get(id) as { id: number } | undefined;
  if (!existing) throw new NotFoundError('Rutina no encontrada');

  ctx.sqlite.transaction(() => {
    const patch: Partial<typeof fitnessRoutines.$inferInsert> = {
      updatedAt: nowUnix(),
    };
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.description !== undefined) patch.description = normalizeOptionalText(input.description);
    if (input.color !== undefined) patch.color = input.color;
    if (input.archived !== undefined) patch.archived = input.archived ? 1 : 0;
    if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;

    ctx.db.update(fitnessRoutines).set(patch).where(eq(fitnessRoutines.id, id)).run();

    if (input.items !== undefined) {
      ctx.db.delete(fitnessRoutineItems).where(eq(fitnessRoutineItems.routineId, id)).run();
      input.items.forEach((it, idx) => {
        ctx.db
          .insert(fitnessRoutineItems)
          .values({
            routineId: id,
            exerciseId: it.exerciseId,
            sortOrder: idx,
            targetSets: it.targetSets ?? 3,
            targetRepsMin: it.targetRepsMin ?? 8,
            targetRepsMax: it.targetRepsMax ?? null,
            notes: normalizeOptionalText(it.notes),
          })
          .run();
      });
    }
  })();

  return getRoutineOrThrow(ctx, id);
}

export function deleteRoutine(ctx: FitnessDbContext, id: number): boolean {
  return ctx.sqlite.transaction(() => {
    const res = ctx.db.delete(fitnessRoutines).where(eq(fitnessRoutines.id, id)).run();
    if (res.changes > 0) {
      try {
        const row = ctx.sqlite
          .prepare("SELECT value FROM app_settings WHERE key = 'fitness.routine_sequence' LIMIT 1")
          .get() as { value: string } | undefined;
        if (row?.value) {
          const parsed = JSON.parse(row.value) as unknown;
          if (Array.isArray(parsed)) {
            const filtered = parsed.filter((x) => x !== id);
            if (filtered.length !== parsed.length) {
              ctx.sqlite
                .prepare(
                  "UPDATE app_settings SET value = ?, updated_at = ? WHERE key = 'fitness.routine_sequence'"
                )
                .run(JSON.stringify(filtered), nowUnix());
            }
          }
        }
      } catch {
        // ignore optional sequence cleanup errors
      }
    }
    return res.changes > 0;
  })();
}

export interface ApplyRoutinePatchInput {
  kind: RoutinePatchKind;
  exerciseId?: number | null;
  librarySlug?: string | null;
  replaceRoutineItemId?: number | null;
  targetSets?: number;
  targetRepsMin?: number;
  targetRepsMax?: number | null;
  notes?: string | null;
}

/**
 * Aplica de forma atómica un parche procedural o de IA (`add`, `swap`, `adjust_sets`)
 * sobre una rutina existente, creando previamente el ejercicio desde biblioteca si hace falta.
 */
export function applyRoutinePatch(
  ctx: FitnessDbContext,
  routineId: number,
  input: ApplyRoutinePatchInput
): { routine: FitnessRoutineDTO; createdExerciseId: number | null } {
  const routineRow = ctx.sqlite
    .prepare('SELECT id, archived FROM fitness_routines WHERE id = ? LIMIT 1')
    .get(routineId) as { id: number; archived: number } | undefined;
  if (!routineRow) {
    throw new NotFoundError('Rutina no encontrada');
  }
  if (routineRow.archived === 1) {
    throw new Error('No se pueden aplicar parches sobre una rutina archivada');
  }

  let createdExerciseId: number | null = null;

  ctx.sqlite.transaction(() => {
    let resolvedExerciseId = input.exerciseId ?? null;
    if (input.kind !== 'adjust_sets') {
      if (resolvedExerciseId == null) {
        if (!input.librarySlug) {
          throw new Error('Indica un ejercicio o plantilla de biblioteca');
        }
        const res = createExercisesFromLibrary(ctx, [input.librarySlug]);
        resolvedExerciseId = res.createdIds[0] ?? null;
        if (res.inserted > 0 || res.unarchived > 0) {
          createdExerciseId = resolvedExerciseId;
        }
      } else {
        const existsEx = ctx.sqlite
          .prepare('SELECT id FROM fitness_exercises WHERE id = ? LIMIT 1')
          .get(resolvedExerciseId) as { id: number } | undefined;
        if (!existsEx) {
          throw new NotFoundError('Ejercicio seleccionado no encontrado');
        }
      }
      if (resolvedExerciseId == null) {
        throw new Error('No se pudo resolver el ejercicio para aplicar el cambio');
      }
    }

    if (input.kind === 'add') {
      const maxSortRow = ctx.sqlite
        .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM fitness_routine_items WHERE routine_id = ?')
        .get(routineId) as { m: number };
      ctx.db
        .insert(fitnessRoutineItems)
        .values({
          routineId,
          exerciseId: resolvedExerciseId!,
          sortOrder: maxSortRow.m + 1,
          targetSets: input.targetSets ?? 3,
          targetRepsMin: input.targetRepsMin ?? 10,
          targetRepsMax: input.targetRepsMax ?? 15,
          notes: normalizeOptionalText(input.notes),
        })
        .run();
    } else if (input.kind === 'swap') {
      if (input.replaceRoutineItemId == null) {
        throw new Error('Falta el ítem a sustituir');
      }
      const targetItem = ctx.sqlite
        .prepare(
          'SELECT id, target_sets, target_reps_min, target_reps_max FROM fitness_routine_items WHERE id = ? AND routine_id = ? LIMIT 1'
        )
        .get(input.replaceRoutineItemId, routineId) as
        | {
            id: number;
            target_sets: number;
            target_reps_min: number;
            target_reps_max: number | null;
          }
        | undefined;
      if (!targetItem) {
        throw new NotFoundError('El ejercicio a sustituir ya no está en esta rutina');
      }
      ctx.db
        .update(fitnessRoutineItems)
        .set({
          exerciseId: resolvedExerciseId!,
          targetSets: input.targetSets ?? targetItem.target_sets,
          targetRepsMin: input.targetRepsMin ?? targetItem.target_reps_min,
          targetRepsMax:
            input.targetRepsMax !== undefined ? input.targetRepsMax : targetItem.target_reps_max,
          ...(input.notes !== undefined ? { notes: normalizeOptionalText(input.notes) } : {}),
        })
        .where(eq(fitnessRoutineItems.id, targetItem.id))
        .run();
    } else if (input.kind === 'adjust_sets') {
      if (input.replaceRoutineItemId == null) {
        throw new Error('Falta el ítem a ajustar');
      }
      const targetItem = ctx.sqlite
        .prepare(
          'SELECT id, target_sets, target_reps_min, target_reps_max FROM fitness_routine_items WHERE id = ? AND routine_id = ? LIMIT 1'
        )
        .get(input.replaceRoutineItemId, routineId) as
        | {
            id: number;
            target_sets: number;
            target_reps_min: number;
            target_reps_max: number | null;
          }
        | undefined;
      if (!targetItem) {
        throw new NotFoundError('El ejercicio a ajustar ya no está en esta rutina');
      }
      ctx.db
        .update(fitnessRoutineItems)
        .set({
          targetSets: input.targetSets ?? targetItem.target_sets,
          ...(input.targetRepsMin !== undefined ? { targetRepsMin: input.targetRepsMin } : {}),
          ...(input.targetRepsMax !== undefined ? { targetRepsMax: input.targetRepsMax } : {}),
        })
        .where(eq(fitnessRoutineItems.id, targetItem.id))
        .run();
    }

    ctx.db
      .update(fitnessRoutines)
      .set({ updatedAt: nowUnix() })
      .where(eq(fitnessRoutines.id, routineId))
      .run();
  })();

  return {
    routine: getRoutineOrThrow(ctx, routineId),
    createdExerciseId,
  };
}
