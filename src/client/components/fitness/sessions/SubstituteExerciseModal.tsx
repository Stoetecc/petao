import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeftRight, Loader2, Search, Sparkles, X } from 'lucide-react';
import type {
  DailyDiscomfortMap,
  ExerciseEquipment,
  FitnessExerciseDTO,
  SharedDraftExerciseBlock,
} from '../../../../shared/types.js';
import { rankSubstituteExercises } from '../../../../shared/workout-substitution.js';
import { getDiscomfortZoneLabel } from '../../../i18n/domain-labels.js';
import { useI18n } from '../../../i18n/index.js';
import { formatSetPerformance } from '../../../lib/active-workout.js';
import { apiFetch } from '../../../lib/api.js';
import { getEquipmentLabel } from '../../../lib/fitness-constants.js';
import { useOnlineStatus } from '../../../lib/offline-workout-queue.js';
import { ModalDialog } from '../../ModalDialog.js';
import { useToast } from '../../Toast.js';
import { MuscleBadge } from '../MuscleBadge.js';

const EQUIPMENT_CHIPS: ReadonlyArray<ExerciseEquipment | 'all'> = [
  'all',
  'dumbbell',
  'cable',
  'machine',
  'barbell',
  'bodyweight',
];

interface SubstituteExerciseModalProps {
  open: boolean;
  sourceExercise: FitnessExerciseDTO | null;
  currentBlock: SharedDraftExerciseBlock | null;
  exercises: ReadonlyArray<FitnessExerciseDTO>;
  exerciseIdsInDraft: ReadonlySet<number>;
  activeDiscomforts: DailyDiscomfortMap | null;
  onClose: () => void;
  onSelectExercise: (
    exercise: FitnessExerciseDTO,
    preferredEquipment: ExerciseEquipment | null
  ) => void;
}

export function SubstituteExerciseModal({
  open,
  sourceExercise,
  currentBlock,
  exercises,
  exerciseIdsInDraft,
  activeDiscomforts,
  onClose,
  onSelectExercise,
}: SubstituteExerciseModalProps) {
  const { t, locale } = useI18n();
  const isOnline = useOnlineStatus();
  const toast = useToast();
  const qc = useQueryClient();
  const [query, setQuery] = useState('');
  const [equipmentFilter, setEquipmentFilter] = useState<ExerciseEquipment | 'all'>('all');

  useEffect(() => {
    if (open) {
      setQuery('');
      setEquipmentFilter('all');
    }
  }, [open, sourceExercise?.id]);

  const completedCount = useMemo(
    () => (currentBlock ? currentBlock.sets.filter((s) => s.isCompleted).length : 0),
    [currentBlock]
  );

  const ranked = useMemo(() => {
    if (!sourceExercise) {
      return { catalogCandidates: [], libraryCandidates: [] };
    }
    return rankSubstituteExercises({
      sourceExercise,
      catalog: exercises,
      exerciseIdsInDraft,
      activeDiscomforts,
      equipmentFilter,
      query,
    });
  }, [sourceExercise, exercises, exerciseIdsInDraft, activeDiscomforts, equipmentFilter, query]);

  const addFromLibraryMut = useMutation({
    mutationFn: (slug: string) =>
      apiFetch<FitnessExerciseDTO[] | { created: FitnessExerciseDTO[] }>(
        '/api/fitness/exercises/from-library',
        {
          method: 'POST',
          body: JSON.stringify({ slugs: [slug] }),
        }
      ),
    onSuccess: (res) => {
      const list = Array.isArray(res) ? res : (res?.created ?? []);
      const created = list[0];
      void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
      if (created) {
        onSelectExercise(created, created.equipment);
        onClose();
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('workout.substitute.libraryError'));
    },
  });

  if (!sourceExercise || !currentBlock) return null;

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      ariaLabel={t('workout.substitute.title', { name: sourceExercise.name })}
      mobilePlacement="bottom"
      closeOnBackdropClick
      dialogClassName="sm:max-w-lg"
      panelClassName="w-full rounded-t-2xl sm:rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-hidden"
    >
      <div className="p-4 sm:p-5 space-y-3 max-h-[88dvh] flex flex-col">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider text-emerald-400 font-semibold flex items-center gap-1.5">
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>{t('workout.substitute.eyebrow')}</span>
            </p>
            <h3 className="text-sm font-semibold text-zinc-100 truncate mt-0.5">
              {sourceExercise.name}
            </h3>
            {completedCount > 0 && (
              <p className="text-[11px] text-amber-300/90 mt-1">
                {t('workout.substitute.partialNotice', { count: completedCount })}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('workout.substitute.closeAria')}
            className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('workout.substitute.searchPlaceholder')}
            className="w-full h-10 pl-9 pr-3 rounded-xl bg-zinc-900 border border-zinc-800 text-base sm:text-xs text-zinc-100 focus:outline-none focus:border-emerald-500/60"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden">
          {EQUIPMENT_CHIPS.map((eq) => (
            <button
              key={eq}
              type="button"
              onClick={() => setEquipmentFilter(eq)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium shrink-0 cursor-pointer ${
                equipmentFilter === eq
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                  : 'bg-zinc-900 text-zinc-400 border border-zinc-800'
              }`}
            >
              {eq === 'all' ? t('workout.all') : getEquipmentLabel(eq, locale)}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto space-y-3 min-h-[160px] max-h-[50vh] pr-0.5">
          {ranked.catalogCandidates.length === 0 ? (
            <p className="text-xs text-zinc-500 text-center py-4">
              {t('workout.substitute.emptyCatalog')}
            </p>
          ) : (
            <div className="space-y-1.5">
              {ranked.catalogCandidates.map((cand) => {
                const ex = cand.exercise;
                const equipStats = cand.preferredEquipment
                  ? ex.byEquipment.find((b) => b.equipment === cand.preferredEquipment) ?? null
                  : null;
                const prevMark = equipStats?.previousSession ?? ex.previousSession;
                const firstPrevSet = prevMark?.sets[0] ?? null;

                return (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => {
                      onSelectExercise(ex, cand.preferredEquipment);
                      onClose();
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-xl bg-zinc-900/80 hover:bg-zinc-800/90 border border-zinc-800/80 space-y-1.5 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-100 leading-snug">
                        {ex.name}
                      </span>
                      {firstPrevSet && (
                        <span className="text-[10px] text-emerald-300/90 tabular-nums shrink-0">
                          {formatSetPerformance({
                            loadMode: ex.loadMode,
                            loadUnit: ex.loadUnit,
                            weightKg: firstPrevSet.weightKg,
                            loadLabel: firstPrevSet.loadLabel,
                            reps: firstPrevSet.reps,
                            locale,
                          })}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <MuscleBadge
                        muscleGroup={ex.muscleGroup}
                        subgroups={ex.primarySubgroups}
                        showSubgroups={ex.primarySubgroups.length > 0}
                        suffix={
                          cand.preferredEquipment
                            ? `· ${getEquipmentLabel(cand.preferredEquipment, locale)}`
                            : null
                        }
                      />
                      {cand.matchedDiscomforts.map((d) => (
                        <span
                          key={d.zone}
                          className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-500/35"
                        >
                          <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                          <span>{getDiscomfortZoneLabel(d.zone, locale)}</span>
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {isOnline && ranked.libraryCandidates.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-zinc-800/80">
              <p className="text-[11px] font-medium text-zinc-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                <span>{t('workout.substitute.libraryTitle')}</span>
              </p>
              {ranked.libraryCandidates.map((cand) => (
                <button
                  key={cand.item.slug}
                  type="button"
                  disabled={addFromLibraryMut.isPending}
                  onClick={() => addFromLibraryMut.mutate(cand.item.slug)}
                  className="w-full text-left px-3 py-2 rounded-xl bg-sky-950/25 hover:bg-sky-950/45 border border-sky-500/25 flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <span className="block text-xs font-medium text-sky-100 truncate">
                      {cand.item.name}
                    </span>
                    <span className="block text-[10px] text-sky-300/80">
                      {getEquipmentLabel(cand.item.equipment, locale)}
                    </span>
                  </div>
                  {addFromLibraryMut.isPending ? (
                    <Loader2 className="w-3.5 h-3.5 text-sky-300 animate-spin shrink-0" />
                  ) : (
                    <span className="text-[10px] font-semibold text-sky-300 shrink-0">
                      {t('workout.substitute.addAndSwap')}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
