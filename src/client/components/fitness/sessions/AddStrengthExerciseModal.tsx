import { useEffect, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { MUSCLE_GROUPS } from '../../../../shared/muscle-taxonomy.js';
import type { FitnessExerciseDTO, MuscleGroup } from '../../../../shared/types.js';
import { getMuscleGroupLabel } from '../../../i18n/domain-labels.js';
import { useI18n } from '../../../i18n/index.js';
import { ModalDialog } from '../../ModalDialog.js';
import { ExerciseSearchButton } from '../ExerciseSearchButton.js';
import { MuscleBadge } from '../MuscleBadge.js';

interface AddStrengthExerciseModalProps {
  open: boolean;
  exercises: ReadonlyArray<FitnessExerciseDTO>;
  onClose: () => void;
  onAddExercise: (exerciseId: number) => void;
}

export function AddStrengthExerciseModal({
  open,
  exercises,
  onClose,
  onAddExercise,
}: AddStrengthExerciseModalProps) {
  const { t, locale } = useI18n();
  const [addExerciseQuery, setAddExerciseQuery] = useState('');
  const [addExerciseGroup, setAddExerciseGroup] = useState<MuscleGroup | 'all'>('all');

  useEffect(() => {
    if (open) {
      setAddExerciseQuery('');
      setAddExerciseGroup('all');
    }
  }, [open]);

  const filteredAddExercises = useMemo(() => {
    const q = addExerciseQuery.trim().toLowerCase();
    return exercises.filter((ex) => {
      if (addExerciseGroup !== 'all' && ex.muscleGroup !== addExerciseGroup) return false;
      if (!q) return true;
      return ex.name.toLowerCase().includes(q);
    });
  }, [exercises, addExerciseGroup, addExerciseQuery]);

  return (
      <ModalDialog
        open={open}
        onClose={() => onClose()}
        ariaLabel={t('workout.strength.addModalAria')}
        dialogClassName="max-w-lg"
        panelClassName="w-full rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-hidden"
      >
        <div className="p-4 sm:p-5 space-y-3 max-h-[85dvh] flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-100">{t('workout.strength.addModalTitle')}</h3>
            <button
              type="button"
              onClick={() => onClose()}
              className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
              aria-label={t('workout.strength.closeSearchAria')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={addExerciseQuery}
              onChange={(e) => setAddExerciseQuery(e.target.value)}
              placeholder={t('workout.strength.searchPlaceholder')}
              className="w-full h-10 pl-9 pr-3 rounded-xl bg-zinc-950 border border-zinc-800 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-emerald-500/60"
            />
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden">
            <button
              type="button"
              onClick={() => setAddExerciseGroup('all')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0 cursor-pointer ${
                addExerciseGroup === 'all'
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/35'
                  : 'bg-zinc-950 text-zinc-400 border border-zinc-800'
              }`}
            >
              {t('workout.all')}
            </button>
            {MUSCLE_GROUPS.map((mg) => (
              <button
                key={mg}
                type="button"
                onClick={() => setAddExerciseGroup(mg)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0 cursor-pointer ${
                  addExerciseGroup === mg
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/35'
                    : 'bg-zinc-950 text-zinc-400 border border-zinc-800'
                }`}
              >
                {getMuscleGroupLabel(mg, locale)}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto space-y-1.5 min-h-[160px] max-h-[45vh]">
            {filteredAddExercises.length === 0 ? (
              <p className="text-xs text-zinc-500 text-center py-6">
                {t('workout.strength.noSearchResults')}
              </p>
            ) : (
              filteredAddExercises.map((ex) => (
                <div key={ex.id} className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onAddExercise(ex.id);
                      onClose();
                    }}
                    className="flex-1 min-w-0 text-left px-3 py-2.5 rounded-xl bg-zinc-950/80 hover:bg-zinc-800/80 border border-zinc-800/80 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="text-xs font-medium text-zinc-100 truncate">{ex.name}</span>
                    <MuscleBadge muscleGroup={ex.muscleGroup} />
                  </button>
                  <ExerciseSearchButton exerciseName={ex.name} />
                </div>
              ))
            )}
          </div>
        </div>
      </ModalDialog>
  );
}
