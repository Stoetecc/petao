import type {
  FitnessRoutineDTO,
  RoutineSortBy,
  RoutineSortDirection,
} from '../../shared/types.js';

export type { RoutineSortBy, RoutineSortDirection };

export interface RoutineSortPreference {
  sortBy: RoutineSortBy;
  direction: RoutineSortDirection;
}

export const DEFAULT_ROUTINE_SORT: RoutineSortPreference = {
  sortBy: 'createdAt',
  direction: 'asc',
};

const VALID_SORT_BY: ReadonlySet<string> = new Set<RoutineSortBy>([
  'alphabetical',
  'createdAt',
  'lastPerformed',
]);

const VALID_DIRECTIONS: ReadonlySet<string> = new Set<RoutineSortDirection>(['asc', 'desc']);

/**
 * Parses a raw JSON preference string from localStorage, falling back to DEFAULT_ROUTINE_SORT
 * if missing, malformed, or containing unsupported values.
 */
export function parseRoutineSortPreference(raw: string | null): RoutineSortPreference {
  if (!raw) return DEFAULT_ROUTINE_SORT;
  try {
    const parsed = JSON.parse(raw) as Partial<RoutineSortPreference> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.sortBy !== 'string' ||
      typeof parsed.direction !== 'string' ||
      !VALID_SORT_BY.has(parsed.sortBy) ||
      !VALID_DIRECTIONS.has(parsed.direction)
    ) {
      return DEFAULT_ROUTINE_SORT;
    }
    return {
      sortBy: parsed.sortBy as RoutineSortBy,
      direction: parsed.direction as RoutineSortDirection,
    };
  } catch {
    return DEFAULT_ROUTINE_SORT;
  }
}

type SortableRoutine = Pick<
  FitnessRoutineDTO,
  'id' | 'name' | 'createdAt' | 'lastPerformedDateIso'
>;

function compareNames(a: SortableRoutine, b: SortableRoutine): number {
  return a.name.localeCompare(b.name, 'es', { sensitivity: 'base', numeric: true });
}

/**
 * Returns a new array of routines ordered according to the provided preference.
 * Unperformed routines (lastPerformedDateIso === null) always appear at the end when sorting
 * by lastPerformed, regardless of direction.
 */
export function sortRoutines<T extends SortableRoutine>(
  routines: readonly T[],
  pref: RoutineSortPreference,
): T[] {
  const factor = pref.direction === 'desc' ? -1 : 1;

  return [...routines].sort((a, b) => {
    if (pref.sortBy === 'alphabetical') {
      const cmp = compareNames(a, b);
      if (cmp !== 0) return cmp * factor;
      return a.id - b.id;
    }

    if (pref.sortBy === 'createdAt') {
      const cmp = a.createdAt - b.createdAt;
      if (cmp !== 0) return cmp * factor;
      return a.id - b.id;
    }

    // lastPerformed: null dates always sink to the bottom regardless of asc/desc
    if (a.lastPerformedDateIso == null && b.lastPerformedDateIso == null) {
      return a.createdAt - b.createdAt || a.id - b.id;
    }
    if (a.lastPerformedDateIso == null) return 1;
    if (b.lastPerformedDateIso == null) return -1;

    const dateCmp = a.lastPerformedDateIso.localeCompare(b.lastPerformedDateIso);
    if (dateCmp !== 0) return dateCmp * factor;
    return compareNames(a, b) || a.id - b.id;
  });
}
