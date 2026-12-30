import { Link } from 'react-router-dom';
import { Play, SlidersHorizontal, TrendingUp, X } from 'lucide-react';
import type {
  CoachExerciseTargetDTO,
  FitnessRoutineDTO,
} from '../../../../shared/types.js';
import { getSuggestedActionMeta, SECTION_PATHS } from '../../../lib/fitness-constants.js';
import { ModalDialog } from '../../ModalDialog.js';
import { MuscleBadge } from '../MuscleBadge.js';
import { useI18n } from '../../../i18n/index.js';

export interface RoutinePreviewModalProps {
  routine: FitnessRoutineDTO | null;
  open: boolean;
  onClose: () => void;
  exerciseTargets?: CoachExerciseTargetDTO[];
  onStartRoutine?: (routine: FitnessRoutineDTO) => void;
}

export function RoutinePreviewModal({
  routine,
  open,
  onClose,
  exerciseTargets,
  onStartRoutine,
}: RoutinePreviewModalProps) {
  const { t, locale } = useI18n();
  if (!routine) return null;

  const sortedItems = [...routine.items].sort((a, b) => a.sortOrder - b.sortOrder);
  const totalSets = sortedItems.reduce((acc, item) => acc + item.targetSets, 0);
  const targetByExerciseId = new Map<number, CoachExerciseTargetDTO>();
  for (const t of exerciseTargets ?? []) {
    targetByExerciseId.set(t.exerciseId, t);
  }

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      ariaLabelledBy="routine-preview-title"
      mobilePlacement="bottom"
      closeOnBackdropClick
      dialogClassName="sm:max-w-lg"
      panelClassName="w-full max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-hidden"
    >
      {/* Cabecera */}
      <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-zinc-800/80 bg-zinc-900/70">
        <div className="min-w-0 space-y-1">
          <h2
            id="routine-preview-title"
            className="text-sm sm:text-base font-semibold text-zinc-100 flex items-center gap-2 min-w-0"
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: routine.color }}
              aria-hidden="true"
            />
            <span className="truncate">{routine.name}</span>
          </h2>
          <p className="text-[11px] text-zinc-400">
            {t('routinePreview.summary', {
              exercises: sortedItems.length,
              exerciseUnit:
                sortedItems.length === 1
                  ? t('routinePreview.exerciseOne')
                  : t('routinePreview.exerciseMany'),
              sets: totalSets,
              setUnit:
                totalSets === 1 ? t('routinePreview.setOne') : t('routinePreview.setMany'),
            })}
          </p>
          {routine.description && (
            <p className="text-xs text-zinc-300/90 leading-relaxed pt-0.5">{routine.description}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('routinePreview.closeAria')}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Lista de ejercicios */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-3 space-y-2">
        {sortedItems.length === 0 ? (
          <p className="text-xs text-zinc-400 py-6 text-center">
            {t('routinePreview.empty')}
          </p>
        ) : (
          <ol className="space-y-2">
            {sortedItems.map((item, idx) => {
              const repsLabel =
                item.targetRepsMax != null && item.targetRepsMax !== item.targetRepsMin
                  ? `${item.targetRepsMin}-${item.targetRepsMax}`
                  : `${item.targetRepsMin}`;
              const target = targetByExerciseId.get(item.exerciseId);
              const badge = target
                ? getSuggestedActionMeta(target.progressionAction, locale)
                : null;

              return (
                <li
                  key={item.id}
                  className="rounded-xl bg-zinc-900/75 border border-zinc-800/80 px-3 py-2.5 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-zinc-950 border border-zinc-800 text-[10px] font-semibold text-zinc-400 shrink-0 mt-0.5 tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs font-medium text-zinc-100 leading-snug">
                          {item.exerciseName}
                        </p>
                        <MuscleBadge muscleGroup={item.muscleGroup} size="xs" />
                      </div>
                    </div>

                    <span className="shrink-0 text-[11px] font-semibold text-zinc-200 bg-zinc-950 border border-zinc-800 px-2 py-0.5 rounded-lg tabular-nums whitespace-nowrap">
                      {item.targetSets} × {repsLabel}
                    </span>
                  </div>

                  {target && badge && (
                    <div className="flex flex-wrap items-center justify-between gap-1.5 pl-7 pt-0.5 text-[11px]">
                      <span className="text-zinc-500 tabular-nums">
                        {target.lastWeightKg != null && target.lastReps != null
                          ? t('routinePreview.lastMark', {
                              weight: target.lastWeightKg,
                              reps: target.lastReps,
                            })
                          : t('routinePreview.noPrevRef')}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full border tabular-nums ${badge.cls}`}
                      >
                        <TrendingUp className="w-3 h-3 shrink-0" />
                        {target.recommendedWeightKg != null
                          ? `${target.recommendedWeightKg}kg × ${target.recommendedReps ?? '-'}`
                          : `${target.recommendedReps ?? '-'} reps`}
                        {target.recommendedRir != null ? ` · RIR ${target.recommendedRir}` : ''} (
                        {badge.label})
                      </span>
                    </div>
                  )}

                  {item.notes && (
                    <p className="pl-7 text-[11px] text-zinc-400 leading-relaxed">{item.notes}</p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* Pie con acciones */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-t border-zinc-800/80 bg-zinc-900/60">
        <Link
          to={SECTION_PATHS.routines}
          onClick={onClose}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span>{t('routinePreview.editInPlanning')}</span>
        </Link>

        {onStartRoutine && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onStartRoutine(routine);
            }}
            className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5 fill-current shrink-0" />
            <span>{t('routinePreview.startBtn')}</span>
          </button>
        )}
      </div>
    </ModalDialog>
  );
}
