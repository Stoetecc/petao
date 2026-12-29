import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessExerciseDTO,
  WorkoutSetType,
} from '../../../../shared/types.js';
import {
  buildInitialSetsForExercise,
  type DraftExerciseBlock,
  findTopWorkingWeight,
  formatReps,
  resolveNumericWeightInput,
  shouldApplySuggestedTargetToPrevSet,
} from '../../../lib/active-workout.js';
import { SET_TYPE_META } from '../../../lib/fitness-constants.js';

/** Actualiza el equipamiento de un bloque y precarga series previas o sugerencias compatibles sin perder series completadas. */
export function applyBlockEquipmentSelection(params: {
  blocks: ReadonlyArray<DraftExerciseBlock>;
  blockIndex: number;
  nextVal: string;
  exercise: FitnessExerciseDTO | undefined;
  loadMode: ExerciseLoadMode;
  defaultLoadLabel: string | null;
  makeUid: () => string;
}): DraftExerciseBlock[] {
  const { blocks, blockIndex, nextVal, exercise: ex, loadMode, defaultLoadLabel, makeUid: uidFn } = params;
  const nextEquip = nextVal ? (nextVal as ExerciseEquipment) : null;
  const equipStats = nextEquip
    ? ex?.byEquipment.find((b) => b.equipment === nextEquip) ?? null
    : null;
  const equipPrevSets = equipStats?.previousSession?.sets ?? [];

  return blocks.map((b, bi) => {
    if (bi !== blockIndex) return b;
    const matchingSuggestedTarget =
      nextEquip &&
      b.suggestedTarget &&
      (!b.suggestedTarget.lastEquipment || b.suggestedTarget.lastEquipment === nextEquip)
        ? b.suggestedTarget
        : null;

    if (equipPrevSets.length > 0 || matchingSuggestedTarget) {
      if (!b.sets.some((row) => row.isCompleted)) {
        return {
          ...b,
          equipment: nextEquip,
          sets: buildInitialSetsForExercise({
            prevSets: equipPrevSets,
            fallbackCount: b.sets.length || 3,
            fallbackReps: b.defaultReps ?? 8,
            loadMode,
            defaultLoadLabel,
            suggestedTarget: matchingSuggestedTarget,
            makeUid: uidFn,
          }),
        };
      }
      const topWorkingWeight = matchingSuggestedTarget
        ? findTopWorkingWeight(equipPrevSets, loadMode)
        : null;
      return {
        ...b,
        equipment: nextEquip,
        sets: b.sets.map((row, ri) => {
          if (row.isCompleted || row.weightInput.trim() !== '') return row;
          const prev = equipPrevSets[ri];
          const setType = prev?.setType ?? row.setType;
          const applySuggested =
            Boolean(matchingSuggestedTarget) &&
            (prev
              ? shouldApplySuggestedTargetToPrevSet(prev, topWorkingWeight, loadMode)
              : setType === 'normal' || setType === 'failure');

          if (applySuggested && matchingSuggestedTarget) {
            const suggestedWeightInput = resolveNumericWeightInput(
              matchingSuggestedTarget.recommendedWeightKg,
              loadMode
            );
            const weightInput =
              suggestedWeightInput || resolveNumericWeightInput(prev?.weightKg, loadMode);
            const repsInput =
              matchingSuggestedTarget.recommendedReps != null &&
              matchingSuggestedTarget.recommendedReps > 0
                ? formatReps(matchingSuggestedTarget.recommendedReps)
                : prev && prev.reps > 0
                  ? formatReps(prev.reps)
                  : row.repsInput;
            const rirInput =
              matchingSuggestedTarget.recommendedRir != null
                ? String(matchingSuggestedTarget.recommendedRir)
                : prev?.rir != null
                  ? String(prev.rir)
                  : row.rirInput;
            return {
              ...row,
              setType,
              weightInput,
              loadLabel:
                loadMode === 'options'
                  ? (prev?.loadLabel ?? row.loadLabel ?? defaultLoadLabel)
                  : null,
              repsInput,
              rirInput,
            };
          }

          if (!prev) return row;
          return {
            ...row,
            setType: prev.setType,
            weightInput: resolveNumericWeightInput(prev.weightKg, loadMode),
            loadLabel:
              loadMode === 'options'
                ? (prev.loadLabel ?? row.loadLabel ?? defaultLoadLabel)
                : null,
            repsInput: prev.reps > 0 ? formatReps(prev.reps) : '',
            rirInput: prev.rir != null ? String(prev.rir) : row.rirInput,
          };
        }),
      };
    }
    return {
      ...b,
      equipment: nextEquip,
    };
  });
}

export function getLocalizedSetTypeLabel(setType: WorkoutSetType, locale: 'es' | 'en'): string {
  if (locale === 'en') {
    switch (setType) {
      case 'warmup':
        return 'Warm-up';
      case 'dropset':
        return 'Drop set';
      case 'failure':
        return 'Failure';
      default:
        return 'Normal';
    }
  }
  return SET_TYPE_META[setType].label;
}
