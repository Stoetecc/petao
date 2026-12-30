export {
  buildInitialSetsForExercise,
  buildWarmupClimbingRoutes,
  CADENCE_BATCH_THRESHOLD_SEC,
  CADENCE_MAX_CYCLE_SEC,
  CADENCE_MIN_CYCLE_SEC,
  computeSessionCadenceSnapshot,
  computeTargetDefaultReps,
  findTopWorkingWeight,
  formatCycleDuration,
  formatKg,
  formatReps,
  hasHalfRep,
  mergeLiveWorkoutDrafts,
  parseDecimal,
  parseReps,
  resolveNumericWeightInput,
  shouldApplySuggestedTargetToPrevSet,
  stepRepsInput,
  stepWeightInput,
  toDraftClimbingPlan,
  toggleHalfRepInput,
  type CadenceItemLike,
  type PreviousSessionSetLike,
  type SessionCadenceSnapshot,
} from '../../shared/live-workout.js';

export type {
  SharedActiveWorkoutDraft as ActiveWorkoutDraft,
  SharedDraftClimbingPlan as DraftClimbingPlan,
  SharedDraftClimbingRoute as DraftClimbingRoute,
  SharedDraftExerciseBlock as DraftExerciseBlock,
  SharedDraftSetRow as DraftSetRow,
  SharedDraftSuggestedTarget as DraftSuggestedTarget,
  SharedDraftTacticalBriefing as DraftTacticalBriefing,
} from '../../shared/types.js';

import type { AppLocale } from '../../shared/i18n.js';
import { getLocale } from '../i18n/index.js';
import type {
  ClimbingColorId,
  ExerciseLoadMode,
  FitnessExerciseDTO,
  SharedDraftClimbingPlan,
  SharedDraftExerciseBlock,
  SharedDraftSetRow,
} from '../../shared/types.js';
import { formatKg, formatReps, parseDecimal, parseReps } from '../../shared/live-workout.js';

export interface CopyableWeight {
  weightKg: number;
  source: 'prev_set';
}

/**
 * Parses comma- or newline-separated load options into a trimmed, deduplicated list (max 12, max 32 chars each).
 */
export function parseLoadOptionsInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[,\n\r]+/)) {
    const trimmed = part.trim().slice(0, 32);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= 12) break;
  }
  return result;
}

/**
 * Formats a set's load + reps summary according to the exercise's load mode.
 */
export function formatSetPerformance(params: {
  loadMode: ExerciseLoadMode;
  loadUnit?: string | null;
  weightKg: number;
  loadLabel?: string | null;
  reps: number;
  locale?: AppLocale;
}): string {
  const { loadMode, loadUnit, weightKg, loadLabel, reps, locale = getLocale() } = params;
  const repsText = formatReps(reps);
  if (loadMode === 'bodyweight') {
    return `${repsText} reps`;
  }
  if (loadMode === 'assisted') {
    if (locale === 'en') {
      return weightKg > 0 ? `−${formatKg(weightKg)}kg assist × ${repsText}` : `Unassisted × ${repsText}`;
    }
    return weightKg > 0 ? `−${formatKg(weightKg)}kg ayuda × ${repsText}` : `Sin ayuda × ${repsText}`;
  }
  if (loadMode === 'options') {
    return loadLabel ? `${loadLabel} × ${repsText}` : `${repsText} reps`;
  }
  if (loadMode === 'custom_number') {
    if (weightKg > 0) {
      return `${formatKg(weightKg)}${loadUnit ? ` ${loadUnit}` : ''} × ${repsText}`;
    }
    return `${repsText} reps`;
  }
  return `${formatKg(weightKg)}kg × ${repsText}`;
}

/**
 * Returns the nearest copyable positive weight from an earlier set in the same block,
 * only when the target set is empty and has no previous session record (`prevSessionSet` is null/undefined).
 */
export function getCopyableWeightForSet(
  sets: ReadonlyArray<Pick<SharedDraftSetRow, 'weightInput'>>,
  setIndex: number,
  prevSessionSet?: { weightKg: number } | null
): CopyableWeight | null {
  if (prevSessionSet) {
    return null;
  }

  const target = sets[setIndex];
  if (!target || target.weightInput.trim() !== '') {
    return null;
  }

  for (let i = setIndex - 1; i >= 0; i--) {
    const w = parseDecimal(sets[i]!.weightInput);
    if (w !== null && w > 0) {
      return { weightKg: w, source: 'prev_set' };
    }
  }

  return null;
}

/**
 * Builds a new empty DraftSetRow appended to an exercise block.
 */
export function buildNewSetForBlock(
  uid: string,
  defaultLoadLabel?: string | null
): SharedDraftSetRow {
  return {
    uid,
    setType: 'normal',
    weightInput: '',
    loadLabel: defaultLoadLabel ?? null,
    repsInput: '',
    rirInput: '',
    isCompleted: false,
  };
}

/**
 * Returns true when a block's suggestedTarget matches its currently selected equipment
 * (or when either side does not restrict equipment).
 */
export function shouldDisplayBlockSuggestedTarget(
  block: Pick<SharedDraftExerciseBlock, 'equipment' | 'suggestedTarget'>
): boolean {
  if (!block.suggestedTarget) return false;
  return (
    !block.equipment ||
    !block.suggestedTarget.lastEquipment ||
    block.suggestedTarget.lastEquipment === block.equipment
  );
}

/**
 * Returns the highest-priority suggested role of a Natural Climb color in the active climbing plan.
 */
export function getClimbingColorRole(
  plan: Pick<SharedDraftClimbingPlan, 'warmupColors' | 'workingColors' | 'projectColors'> | null | undefined,
  colorId: ClimbingColorId
): 'project' | 'working' | 'warmup' | null {
  if (!plan) return null;
  if (plan.projectColors.includes(colorId)) return 'project';
  if (plan.workingColors.includes(colorId)) return 'working';
  if (plan.warmupColors.includes(colorId)) return 'warmup';
  return null;
}

/**
 * Detects ascending-pyramid ramp-up sets that look like warmup/approach sets:
 * normal set with weight > 0, no tight RIR (empty or >= 4), and <= 68% of a later set's weight.
 */
export function isLikelyWarmupSet(
  sets: ReadonlyArray<Pick<SharedDraftSetRow, 'setType' | 'weightInput' | 'rirInput'>>,
  setIndex: number,
  loadMode: ExerciseLoadMode
): boolean {
  if (loadMode !== 'weight') return false;
  const current = sets[setIndex];
  if (!current || current.setType !== 'normal') return false;
  const weight = parseDecimal(current.weightInput);
  if (weight === null || weight <= 0) return false;
  const rir = parseDecimal(current.rirInput);
  if (rir !== null && rir < 4) return false;

  for (let j = setIndex + 1; j < sets.length; j += 1) {
    const laterWeight = parseDecimal(sets[j]!.weightInput);
    if (laterWeight !== null && laterWeight > 0 && weight <= laterWeight * 0.68) {
      return true;
    }
  }
  return false;
}

/** Calcula estadísticas en vivo de la sesión de fuerza aplicando ×2 en mancuernas. */
export function computeLiveStrengthStats(
  blocks: ReadonlyArray<Pick<SharedDraftExerciseBlock, 'exerciseId' | 'equipment' | 'sets'>>,
  exerciseMap: ReadonlyMap<number, Pick<FitnessExerciseDTO, 'loadMode' | 'equipment'>>
): { completedSetsCount: number; totalSetsCount: number; liveVolumeKg: number } {
  let completedSetsCount = 0;
  let totalSetsCount = 0;
  let liveVolumeKg = 0;
  for (const block of blocks) {
    const ex = exerciseMap.get(block.exerciseId);
    const isWeightExercise = (ex?.loadMode ?? 'weight') === 'weight';
    const effEquip = block.equipment ?? ex?.equipment ?? null;
    const mult = effEquip === 'dumbbell' ? 2 : 1;
    for (const s of block.sets) {
      totalSetsCount += 1;
      if (s.isCompleted) {
        completedSetsCount += 1;
        const weight = Math.max(0, parseDecimal(s.weightInput) ?? 0);
        const reps = parseReps(s.repsInput);
        if (isWeightExercise && reps > 0) {
          liveVolumeKg += weight * mult * reps;
        }
      }
    }
  }
  return { completedSetsCount, totalSetsCount, liveVolumeKg };
}
