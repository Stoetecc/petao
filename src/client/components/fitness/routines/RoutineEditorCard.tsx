import { ArrowDown, ArrowUp, Plus, Search, Trash2, X } from 'lucide-react';
import { MUSCLE_GROUP_VISUALS } from '../../../../shared/muscle-taxonomy.js';
import type {
  FitnessExerciseDTO,
  FitnessRoutineDTO,
  MuscleGroup,
} from '../../../../shared/types.js';
import { formatKg } from '../../../lib/active-workout.js';
import { getEquipmentLabel, makeUid } from '../../../lib/fitness-constants.js';
import { parseClampedIntInput } from '../../../lib/format.js';
import { MuscleBadge } from '../MuscleBadge.js';
import { ExerciseSearchButton } from '../ExerciseSearchButton.js';
import { useI18n } from '../../../i18n/index.js';
import { getMuscleGroupLabel } from '../../../i18n/domain-labels.js';

export interface RoutineFormItem {
  uid: string;
  exerciseId: number;
  targetSets: string;
  targetRepsMin: string;
  targetRepsMax: string;
  notes: string;
}

export interface RoutineEditorCardProps {
  editingRoutine: FitnessRoutineDTO | null;
  rtName: string;
  onRtNameChange: (v: string) => void;
  rtDesc: string;
  onRtDescChange: (v: string) => void;
  rtColor: string;
  onRtColorChange: (v: string) => void;
  rtItems: RoutineFormItem[];
  onRtItemsChange: (next: RoutineFormItem[] | ((prev: RoutineFormItem[]) => RoutineFormItem[])) => void;
  modalTotalSets: number;
  exercises: ReadonlyArray<FitnessExerciseDTO>;
  exerciseMap: ReadonlyMap<number, FitnessExerciseDTO>;
  pickerSearch: string;
  onPickerSearchChange: (v: string) => void;
  pickerGroup: MuscleGroup | 'all';
  onPickerGroupChange: (v: MuscleGroup | 'all') => void;
  availablePickerGroups: ReadonlyArray<MuscleGroup>;
  filteredPickerExercises: ReadonlyArray<FitnessExerciseDTO>;
  isSaving: boolean;
  onClose: () => void;
  onSave: () => void;
}

export function RoutineEditorCard({
  editingRoutine,
  rtName,
  onRtNameChange,
  rtDesc,
  onRtDescChange,
  rtColor,
  onRtColorChange,
  rtItems,
  onRtItemsChange,
  modalTotalSets,
  exercises,
  exerciseMap,
  pickerSearch,
  onPickerSearchChange,
  pickerGroup,
  onPickerGroupChange,
  availablePickerGroups,
  filteredPickerExercises,
  isSaving,
  onClose,
  onSave,
}: RoutineEditorCardProps) {
  const { t, locale } = useI18n();

  return (
    <section className="rounded-2xl bg-zinc-900 border border-orange-500/40 p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">
            {editingRoutine ? t('routines.modalEditTitle', { name: editingRoutine.name }) : t('routines.modalNewTitle')}
          </h3>
          <p className="text-[11px] text-zinc-500 tabular-nums">
            {t('routines.modalCounts', { ex: rtItems.length, sets: modalTotalSets })}
          </p>
        </div>
        <button
          type="button"
          aria-label={t('routines.closeEditorAria')}
          onClick={onClose}
          className="min-h-9 min-w-9 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_80px] gap-3">
        <input
          type="text"
          value={rtName}
          onChange={(e) => onRtNameChange(e.target.value)}
          placeholder={t('routines.namePlaceholder')}
          className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-base sm:text-xs text-zinc-100"
        />
        <input
          type="text"
          value={rtDesc}
          onChange={(e) => onRtDescChange(e.target.value)}
          placeholder={t('routines.descPlaceholder')}
          className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-base sm:text-xs text-zinc-200"
        />
        <input
          type="color"
          value={rtColor}
          onChange={(e) => onRtColorChange(e.target.value)}
          className="h-9 w-full rounded-xl bg-zinc-950 border border-zinc-800 p-1 cursor-pointer"
        />
      </div>

      <div className="space-y-2">
        {rtItems.map((it, idx) => {
          const ex = exerciseMap.get(it.exerciseId);
          const mg = ex?.muscleGroup ?? 'other';
          const visual = MUSCLE_GROUP_VISUALS[mg] ?? MUSCLE_GROUP_VISUALS.other;
          return (
            <div
              key={it.uid}
              className={`grid grid-cols-1 sm:grid-cols-[1fr_70px_70px_70px_auto] gap-2 items-center rounded-xl bg-zinc-950 border border-zinc-800 border-l-2 ${visual.borderLeftCls} p-2.5 text-xs`}
            >
              <div className="min-w-0 space-y-1">
                <span className="font-medium text-zinc-200 truncate block">
                  {idx + 1}. {ex?.name ?? t('routines.exerciseFallback', { id: it.exerciseId })}
                </span>
                {ex && (
                  <MuscleBadge
                    muscleGroup={ex.muscleGroup}
                    subgroups={ex.primarySubgroups}
                    showSubgroups={ex.primarySubgroups.length > 0}
                  />
                )}
              </div>
              <label className="flex flex-col text-[10px] text-zinc-500">
                {t('routines.setsLabel')}
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={it.targetSets}
                  onChange={(e) =>
                    onRtItemsChange(
                      rtItems.map((r, i) => (i === idx ? { ...r, targetSets: e.target.value } : r))
                    )
                  }
                  onBlur={() =>
                    onRtItemsChange((prev) =>
                      prev.map((r, i) =>
                        i === idx
                          ? { ...r, targetSets: String(parseClampedIntInput(r.targetSets, 1, 20, 3)) }
                          : r
                      )
                    )
                  }
                  className="mt-0.5 rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-base sm:text-xs text-zinc-100"
                />
              </label>
              <label className="flex flex-col text-[10px] text-zinc-500">
                {t('routines.repsMinLabel')}
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={it.targetRepsMin}
                  onChange={(e) =>
                    onRtItemsChange(
                      rtItems.map((r, i) =>
                        i === idx ? { ...r, targetRepsMin: e.target.value } : r
                      )
                    )
                  }
                  onBlur={() =>
                    onRtItemsChange((prev) =>
                      prev.map((r, i) =>
                        i === idx
                          ? {
                              ...r,
                              targetRepsMin: String(
                                parseClampedIntInput(r.targetRepsMin, 1, 200, 8)
                              ),
                            }
                          : r
                      )
                    )
                  }
                  className="mt-0.5 rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-base sm:text-xs text-zinc-100"
                />
              </label>
              <label className="flex flex-col text-[10px] text-zinc-500">
                {t('routines.repsMaxLabel')}
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={it.targetRepsMax}
                  onChange={(e) =>
                    onRtItemsChange(
                      rtItems.map((r, i) =>
                        i === idx ? { ...r, targetRepsMax: e.target.value } : r
                      )
                    )
                  }
                  placeholder="—"
                  className="mt-0.5 rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-base sm:text-xs text-zinc-100"
                />
              </label>
              <div className="flex items-center gap-1 justify-end">
                <button
                  type="button"
                  aria-label={t('routines.moveItemUpAria')}
                  disabled={idx === 0}
                  onClick={() => {
                    const copy = [...rtItems];
                    const tmp = copy[idx - 1]!;
                    copy[idx - 1] = copy[idx]!;
                    copy[idx] = tmp;
                    onRtItemsChange(copy);
                  }}
                  className="min-h-8 min-w-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={t('routines.moveItemDownAria')}
                  disabled={idx === rtItems.length - 1}
                  onClick={() => {
                    const copy = [...rtItems];
                    const tmp = copy[idx + 1]!;
                    copy[idx + 1] = copy[idx]!;
                    copy[idx] = tmp;
                    onRtItemsChange(copy);
                  }}
                  className="min-h-8 min-w-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={t('routines.removeItemAria')}
                  onClick={() => onRtItemsChange(rtItems.filter((_, i) => i !== idx))}
                  className="min-h-8 min-w-8 flex items-center justify-center rounded-lg text-zinc-500 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="rounded-xl bg-zinc-950 border border-zinc-800/90 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-300">
            {t('routines.pickerTitle')}
          </span>
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={pickerSearch}
              onChange={(e) => onPickerSearchChange(e.target.value)}
              placeholder={t('routines.pickerPlaceholder')}
              aria-label={t('routines.pickerPlaceholder')}
              className="w-full rounded-lg bg-zinc-900 border border-zinc-800 pl-8 pr-2.5 py-1.5 text-base sm:text-xs text-zinc-200"
            />
          </div>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-1 max-w-full min-w-0">
          <button
            type="button"
            onClick={() => onPickerGroupChange('all')}
            className={`px-2.5 py-1 rounded-lg text-[11px] border shrink-0 cursor-pointer ${
              pickerGroup === 'all'
                ? 'bg-zinc-800 text-zinc-100 border-zinc-600 font-medium'
                : 'bg-zinc-900/70 text-zinc-400 border-zinc-800 hover:text-zinc-200'
            }`}
          >
            {t('routines.pickerAll', { n: exercises.length })}
          </button>
          {availablePickerGroups.map((mg) => {
            const visual = MUSCLE_GROUP_VISUALS[mg];
            const active = pickerGroup === mg;
            return (
              <button
                key={mg}
                type="button"
                onClick={() => onPickerGroupChange(mg)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border shrink-0 cursor-pointer transition-colors ${
                  active
                    ? `${visual.activeChipCls} font-semibold`
                    : 'bg-zinc-900/70 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${visual.dotCls}`} />
                <span>{getMuscleGroupLabel(mg, locale)}</span>
              </button>
            );
          })}
        </div>

        <div className="max-h-56 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
          {filteredPickerExercises.length === 0 ? (
            <p className="text-xs text-zinc-500 py-3 col-span-full text-center">
              {t('routines.pickerEmpty')}
            </p>
          ) : (
            filteredPickerExercises.map((ex) => {
              const visual = MUSCLE_GROUP_VISUALS[ex.muscleGroup] ?? MUSCLE_GROUP_VISUALS.other;
              const alreadyInRoutine = rtItems.some((r) => r.exerciseId === ex.id);
              return (
                <div
                  key={ex.id}
                  className={`rounded-lg bg-zinc-900/80 hover:bg-zinc-800/80 border border-zinc-800/90 border-l-2 ${visual.borderLeftCls} px-2.5 py-2 flex items-center justify-between gap-1.5 transition-colors`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onRtItemsChange((prev) => [
                        ...prev,
                        {
                          uid: makeUid(),
                          exerciseId: ex.id,
                          targetSets: '3',
                          targetRepsMin: '8',
                          targetRepsMax: '12',
                          notes: '',
                        },
                      ])
                    }
                    className="min-w-0 flex-1 text-left flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-zinc-100 truncate">
                          {ex.name}
                        </span>
                        {alreadyInRoutine && (
                          <span className="text-[9px] px-1.5 py-0.2 rounded bg-orange-500/15 text-orange-300 border border-orange-500/30 shrink-0">
                            {t('routines.inRoutineBadge')}
                          </span>
                        )}
                      </div>
                      <MuscleBadge
                        muscleGroup={ex.muscleGroup}
                        subgroups={ex.primarySubgroups}
                        showSubgroups={ex.primarySubgroups.length > 0}
                        suffix={
                          ex.equipment
                            ? `· ${getEquipmentLabel(ex.equipment, locale)}`
                            : ex.best1RmKg != null
                              ? `· 1RM ${formatKg(ex.best1RmKg)}kg`
                              : null
                        }
                      />
                    </div>
                    <Plus className="w-3.5 h-3.5 text-orange-300 shrink-0" />
                  </button>
                  <ExerciseSearchButton exerciseName={ex.name} />
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-2 rounded-xl text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
        >
          {t('workout.cancel')}
        </button>
        <button
          type="button"
          disabled={!rtName.trim() || isSaving}
          onClick={onSave}
          className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-zinc-950 font-semibold text-xs cursor-pointer"
        >
          {t('routines.saveBtn')}
        </button>
      </div>
    </section>
  );
}
