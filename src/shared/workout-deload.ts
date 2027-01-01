import { formatKg, formatReps, parseDecimal, parseReps } from './live-workout.js';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessExerciseDTO,
  SharedActiveWorkoutDraft,
  SharedDraftExerciseBlock,
  SharedDraftSetRow,
} from './types.js';

function roundToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value / step) * step;
}

/**
 * Número de series efectivas en una sesión de descarga (~60% del volumen normal,
 * con suelo de 2 series cuando el bloque tenía >= 3).
 */
export function computeDeloadSetCount(normalWorkingSets: number): number {
  const n = Math.max(0, Math.round(normalWorkingSets));
  if (n >= 3) return Math.max(2, Math.round(n * 0.6));
  return Math.max(1, n);
}

/**
 * Carga reducida (−12.5%) redondeada a incrementos prácticos según equipamiento.
 */
export function computeDeloadWeightKg(
  weightKg: number,
  equipment: ExerciseEquipment | null
): number {
  if (!Number.isFinite(weightKg) || weightKg <= 0) return 0;
  const raw = weightKg * 0.875;

  if (equipment === 'dumbbell') {
    const step = weightKg < 16 ? 1 : weightKg % 2.5 === 0 && weightKg % 2 !== 0 ? 2.5 : 2;
    return Math.max(1, roundToStep(raw, step));
  }
  if (equipment === 'barbell') {
    if (weightKg >= 22.5) {
      return Math.max(20, roundToStep(raw, 2.5));
    }
    return Math.max(2.5, roundToStep(raw, 2.5));
  }
  if (weightKg < 5) {
    return Math.max(0.5, roundToStep(raw, 0.5));
  }
  return Math.max(2.5, roundToStep(raw, 2.5));
}

function makeFallbackUid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Ajusta los parámetros de una serie pendiente a modo descarga (carga/ayuda/reps y RIR >= 3).
 */
export function applyDeloadToPendingSet(params: {
  row: SharedDraftSetRow;
  loadMode: ExerciseLoadMode;
  equipment: ExerciseEquipment | null;
  nowMs: number;
}): SharedDraftSetRow {
  const { row, loadMode, equipment, nowMs } = params;
  if (row.isCompleted || row.setType === 'warmup') return row;

  const parsedRir = parseDecimal(row.rirInput);
  const nextRir = parsedRir != null && parsedRir >= 3 ? row.rirInput : '3';
  const nextSetType = row.setType === 'failure' || row.setType === 'dropset' ? 'normal' : row.setType;

  let nextWeightInput = row.weightInput;
  let nextRepsInput = row.repsInput;

  if (loadMode === 'weight') {
    const w = parseDecimal(row.weightInput);
    if (w != null && w > 0) {
      nextWeightInput = formatKg(computeDeloadWeightKg(w, equipment));
    }
  } else if (loadMode === 'assisted') {
    const w = parseDecimal(row.weightInput);
    if (w != null && w >= 0) {
      nextWeightInput = formatKg(w + 5);
    }
  } else {
    const r = parseReps(row.repsInput);
    if (r > 0) {
      nextRepsInput = formatReps(Math.max(1, Math.round(r * 0.8)));
    }
  }

  return {
    ...row,
    setType: nextSetType,
    weightInput: nextWeightInput,
    repsInput: nextRepsInput,
    rirInput: nextRir,
    updatedAtMs: nowMs,
  };
}

/**
 * Activa el Modo Descarga sobre un borrador de fuerza sin mutar las series ya completadas
 * ni los calentamientos, guardando un snapshot reversible de las series previas por bloque.
 */
export function applyDeloadToStrengthDraft(
  draft: SharedActiveWorkoutDraft,
  exerciseMap: ReadonlyMap<number, Pick<FitnessExerciseDTO, 'loadMode' | 'equipment'>>,
  nowMs = Date.now(),
  makeUidFn: () => string = () => makeFallbackUid('blk')
): SharedActiveWorkoutDraft {
  if ((draft.sessionKind ?? 'strength') === 'indoor_climbing') {
    return draft;
  }
  if (draft.isDeload) {
    return { ...draft, isDeload: true };
  }

  const nextSnapshot: Record<string, { targetHint: string | null; sets: SharedDraftSetRow[] }> = {
    ...(draft.preDeloadSetsByBlockUid ?? {}),
  };
  const removedUids: string[] = [];

  const nextBlocks: SharedDraftExerciseBlock[] = draft.blocks.map((block) => {
    const blockUid = block.uid && block.uid.trim().length > 0 ? block.uid : makeUidFn();
    const ex = exerciseMap.get(block.exerciseId);
    const loadMode: ExerciseLoadMode = ex?.loadMode ?? 'weight';
    const effEquip: ExerciseEquipment | null = block.equipment ?? ex?.equipment ?? null;

    const hasPending = block.sets.some((s) => !s.isCompleted);
    if (hasPending && !nextSnapshot[blockUid]) {
      nextSnapshot[blockUid] = {
        targetHint: block.targetHint ?? null,
        sets: block.sets.map((s) => ({ ...s })),
      };
    }

    const workingAll = block.sets.filter((s) => s.setType !== 'warmup');
    const completedWorkingCount = workingAll.filter((s) => s.isCompleted).length;
    const targetDeloadWorkingCount = computeDeloadSetCount(workingAll.length);
    const pendingToKeepCount = Math.max(0, targetDeloadWorkingCount - completedWorkingCount);

    let keptPending = 0;
    const nextSets: SharedDraftSetRow[] = [];
    for (const s of block.sets) {
      if (s.isCompleted || s.setType === 'warmup') {
        nextSets.push(s);
        continue;
      }
      if (keptPending < pendingToKeepCount) {
        keptPending += 1;
        nextSets.push(
          applyDeloadToPendingSet({
            row: s,
            loadMode,
            equipment: effEquip,
            nowMs,
          })
        );
      } else {
        removedUids.push(s.uid);
      }
    }

    const nextTargetHint =
      workingAll.length > 0
        ? block.targetHint
          ? `${block.targetHint.replace(/^\d+/, String(targetDeloadWorkingCount))} · RIR 3+`
          : `${targetDeloadWorkingCount} · RIR 3+`
        : block.targetHint;

    return {
      ...block,
      uid: blockUid,
      targetHint: nextTargetHint,
      sets: nextSets,
      updatedAtMs: nowMs,
    };
  });

  const mergedDeleted = [...(draft.deletedItemUids ?? []), ...removedUids];
  const uniqueDeleted = Array.from(new Set(mergedDeleted)).slice(-200);

  return {
    ...draft,
    isDeload: true,
    preDeloadSetsByBlockUid: Object.keys(nextSnapshot).length > 0 ? nextSnapshot : undefined,
    blocks: nextBlocks,
    deletedItemUids: uniqueDeleted.length > 0 ? uniqueDeleted : undefined,
    metaUpdatedAtMs: nowMs,
    structureUpdatedAtMs: nowMs,
  };
}

/**
 * Revierte el Modo Descarga restaurando las series pendientes originales desde el snapshot
 * (conservando cualquier serie que el usuario ya hubiera marcado como completada).
 */
export function revertDeloadFromStrengthDraft(
  draft: SharedActiveWorkoutDraft,
  nowMs = Date.now(),
  makeSetUid: () => string = () => makeFallbackUid('set')
): SharedActiveWorkoutDraft {
  if (!draft.isDeload) return draft;

  const snapshots = draft.preDeloadSetsByBlockUid ?? {};
  const deletedSet = new Set(draft.deletedItemUids ?? []);

  const nextBlocks = draft.blocks.map((block) => {
    const blockUid = block.uid;
    const snap = blockUid ? snapshots[blockUid] : undefined;
    if (!snap) return block;

    const currentCompleted = block.sets.filter((s) => s.isCompleted);
    const hasModifiedAfterDeload = block.sets.some((s) => s.isCompleted || s.dirtyByUser);
    if (!hasModifiedAfterDeload) {
      const restored = snap.sets.map((s) => ({
        ...s,
        uid: deletedSet.has(s.uid) ? makeSetUid() : s.uid,
        updatedAtMs: nowMs,
      }));
      return {
        ...block,
        targetHint: snap.targetHint,
        sets: restored,
        updatedAtMs: nowMs,
      };
    }

    const completedWorkingCount = currentCompleted.filter((s) => s.setType !== 'warmup').length;
    const snapWorking = snap.sets.filter((s) => s.setType !== 'warmup');
    const remainingPending = snapWorking.slice(completedWorkingCount).map((s) => ({
      ...s,
      uid: makeSetUid(),
      isCompleted: false,
      completedAt: null,
      updatedAtMs: nowMs,
    }));

    return {
      ...block,
      targetHint: snap.targetHint,
      sets: [...currentCompleted, ...remainingPending],
      updatedAtMs: nowMs,
    };
  });

  return {
    ...draft,
    isDeload: false,
    preDeloadSetsByBlockUid: undefined,
    blocks: nextBlocks,
    metaUpdatedAtMs: nowMs,
    structureUpdatedAtMs: nowMs,
  };
}
