import type { RoutineSequenceSkipPolicy } from './schemas.js';

export interface SequenceWorkoutEntry {
  routineId: number | null;
  dateIso: string;
  startedAt?: number;
}

export interface SequenceResolution {
  /** Rutina que toca en el ciclo. */
  routineId: number;
  /** Posición 1-based dentro de la secuencia activa. */
  position: number;
  /** Longitud de la secuencia activa (solo rutinas no archivadas). */
  length: number;
  /** Última rutina perteneciente al ciclo completada hasta hoy inclusive (null si no hay). */
  lastCycleRoutineId: number | null;
  /** true cuando se ha adelantado una rutina posterior y se propone recuperar una pendiente anterior. */
  recoveredSkipped: boolean;
  /** Secuencia efectiva filtrada a rutinas activas y únicas. */
  activeSequence: number[];
}

/**
 * Resuelve la siguiente rutina de una secuencia fija dada la lista cronológica (ASC)
 * de entrenamientos manuales completados.
 */
export function resolveNextRoutineInSequence(params: {
  sequence: ReadonlyArray<number>;
  activeRoutineIds: ReadonlySet<number> | ReadonlyArray<number>;
  workoutsAsc: ReadonlyArray<SequenceWorkoutEntry>;
  skipPolicy: RoutineSequenceSkipPolicy;
}): SequenceResolution | null {
  const activeSet =
    params.activeRoutineIds instanceof Set
      ? params.activeRoutineIds
      : new Set(params.activeRoutineIds);

  const seen = new Set<number>();
  const activeSequence: number[] = [];
  for (const id of params.sequence) {
    if (!Number.isInteger(id) || id <= 0) continue;
    if (!activeSet.has(id) || seen.has(id)) continue;
    seen.add(id);
    activeSequence.push(id);
  }

  if (activeSequence.length === 0) return null;

  const seqSet = new Set(activeSequence);
  const cycleWorkouts = params.workoutsAsc.filter(
    (w): w is SequenceWorkoutEntry & { routineId: number } =>
      w.routineId != null && seqSet.has(w.routineId)
  );

  if (cycleWorkouts.length === 0) {
    return {
      routineId: activeSequence[0]!,
      position: 1,
      length: activeSequence.length,
      lastCycleRoutineId: null,
      recoveredSkipped: false,
      activeSequence,
    };
  }

  const lastCycleRoutineId = cycleWorkouts[cycleWorkouts.length - 1]!.routineId;
  const lastIdx = activeSequence.indexOf(lastCycleRoutineId);

  if (params.skipPolicy === 'advance') {
    const nextIdx = (lastIdx + 1) % activeSequence.length;
    return {
      routineId: activeSequence[nextIdx]!,
      position: nextIdx + 1,
      length: activeSequence.length,
      lastCycleRoutineId,
      recoveredSkipped: false,
      activeSequence,
    };
  }

  // Política 'recover_skipped': sigue el microciclo anclado al primer día realizado (en arranque en frío)
  // y mantiene el ancla de inicio una vez completado el primer ciclo para recuperar días saltados
  const n = activeSequence.length;
  const completed = new Set<number>();
  let prevRoutineId: number | null = null;
  let cycleStartIdx: number | null = null;
  let lastCompletedCycleStartIdx = 0;
  let hasCompletedCycle = false;

  for (const w of cycleWorkouts) {
    // Ignorar repeticiones consecutivas de la misma rutina antes de evaluar el estado del ciclo
    if (n > 1 && w.routineId === prevRoutineId) {
      continue;
    }
    const idx = activeSequence.indexOf(w.routineId);
    if (completed.has(w.routineId)) {
      if (w.routineId !== prevRoutineId) {
        // Reinicio de ciclo al volver a una rutina ya hecha tras otra diferente
        completed.clear();
        completed.add(w.routineId);
        cycleStartIdx = hasCompletedCycle ? lastCompletedCycleStartIdx : idx >= 0 ? idx : 0;
      }
    } else {
      if (cycleStartIdx === null) {
        cycleStartIdx = hasCompletedCycle ? lastCompletedCycleStartIdx : idx >= 0 ? idx : 0;
      }
      completed.add(w.routineId);
      if (completed.size === n) {
        // Ciclo completado: empezar el siguiente limpio desde el mismo punto de arranque
        hasCompletedCycle = true;
        lastCompletedCycleStartIdx = cycleStartIdx;
        completed.clear();
        cycleStartIdx = null;
      }
    }
    prevRoutineId = w.routineId;
  }

  let nextIdx = lastCompletedCycleStartIdx;
  let recoveredSkipped = false;

  if (completed.size > 0) {
    const startIdx = cycleStartIdx ?? 0;
    for (let offset = 0; offset < n; offset++) {
      const idx = (startIdx + offset) % n;
      if (!completed.has(activeSequence[idx]!)) {
        nextIdx = idx;
        break;
      }
    }
    const nextOffset = (nextIdx - startIdx + n) % n;
    const lastOffset = lastIdx >= 0 ? (lastIdx - startIdx + n) % n : -1;
    recoveredSkipped = lastOffset >= 0 && nextOffset < lastOffset;
  }

  return {
    routineId: activeSequence[nextIdx]!,
    position: nextIdx + 1,
    length: n,
    lastCycleRoutineId,
    recoveredSkipped,
    activeSequence,
  };
}
