import { isValidMuscleGroup, isValidMuscleSubgroup } from '../../../../shared/muscle-taxonomy.js';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  MuscleSubgroup,
} from '../../../../shared/types.js';
import { normalizeOptionalText } from '../shared.js';

export interface CreateExerciseInput {
  name: string;
  muscleGroup?: MuscleGroup;
  secondaryMuscles?: MuscleGroup[];
  primarySubgroups?: MuscleSubgroup[];
  secondarySubgroups?: MuscleSubgroup[];
  equipment?: ExerciseEquipment | null;
  loadMode?: ExerciseLoadMode;
  loadUnit?: string | null;
  loadOptions?: string[];
  notes?: string | null;
}

export interface UpdateExerciseInput {
  name?: string;
  muscleGroup?: MuscleGroup;
  secondaryMuscles?: MuscleGroup[];
  primarySubgroups?: MuscleSubgroup[];
  secondarySubgroups?: MuscleSubgroup[];
  equipment?: ExerciseEquipment | null;
  loadMode?: ExerciseLoadMode;
  loadUnit?: string | null;
  loadOptions?: string[];
  notes?: string | null;
  archived?: boolean;
}

export function normalizeSecondaryMuscles(
  primary: MuscleGroup,
  list: readonly MuscleGroup[] | undefined
): MuscleGroup[] {
  if (!list || list.length === 0) return [];
  const seen = new Set<MuscleGroup>();
  const out: MuscleGroup[] = [];
  for (const m of list) {
    if (m === primary || !isValidMuscleGroup(m) || seen.has(m)) continue;
    seen.add(m);
    out.push(m);
  }
  return out;
}

export function normalizeSubgroupList(
  list: readonly MuscleSubgroup[] | undefined,
  exclude: ReadonlySet<MuscleSubgroup> = new Set()
): MuscleSubgroup[] {
  if (!list || list.length === 0) return [];
  const seen = new Set<MuscleSubgroup>();
  const out: MuscleSubgroup[] = [];
  for (const sg of list) {
    if (!isValidMuscleSubgroup(sg) || exclude.has(sg) || seen.has(sg)) continue;
    seen.add(sg);
    out.push(sg);
  }
  return out;
}

export function parseSubgroupsJson(
  raw: string | null | undefined,
  exclude: ReadonlySet<MuscleSubgroup> = new Set()
): MuscleSubgroup[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? normalizeSubgroupList(parsed as MuscleSubgroup[], exclude)
      : [];
  } catch {
    return [];
  }
}

export function parseSecondaryMusclesJson(
  primary: MuscleGroup,
  raw: string | null | undefined
): MuscleGroup[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? normalizeSecondaryMuscles(primary, parsed as MuscleGroup[]) : [];
  } catch {
    return [];
  }
}

export function normalizeLoadOptionsForExercise(raw: string[] | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 32);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= 12) break;
  }
  return result;
}

export function resolveExerciseLoadConfig(
  loadMode: ExerciseLoadMode,
  loadUnit: string | null | undefined,
  loadOptions: string[] | undefined
): {
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  loadOptionsJson: string | null;
} {
  if (loadMode === 'options') {
    const options = normalizeLoadOptionsForExercise(loadOptions);
    if (options.length === 0) {
      throw new Error('Añade al menos una opción para este ejercicio (ej. 2 piernas, 1 pierna)');
    }
    return {
      loadMode,
      loadUnit: normalizeOptionalText(loadUnit),
      loadOptionsJson: JSON.stringify(options),
    };
  }
  if (loadMode === 'custom_number') {
    return {
      loadMode,
      loadUnit: normalizeOptionalText(loadUnit),
      loadOptionsJson: null,
    };
  }
  return {
    loadMode,
    loadUnit: null,
    loadOptionsJson: null,
  };
}
