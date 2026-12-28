import { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, Loader2, Search, Sparkles, X } from 'lucide-react';
import { EXERCISE_LIBRARY } from '../../../../shared/exercise-library.js';
import {
  MUSCLE_GROUP_VISUALS,
  STRENGTH_MUSCLE_GROUPS,
} from '../../../../shared/muscle-taxonomy.js';
import type { FitnessExerciseDTO, MuscleGroup } from '../../../../shared/types.js';
import { apiFetch } from '../../../lib/api.js';
import { EQUIPMENT_LABELS, MUSCLE_LABELS } from '../../../lib/fitness-constants.js';
import { useToast } from '../../Toast.js';
import { ModalDialog } from '../../ModalDialog.js';
import { MuscleBadge } from '../MuscleBadge.js';
import { useInvalidateFitness } from '../useFitnessOverview.js';
import { useI18n } from '../../../i18n/index.js';
import { getMuscleGroupLabel } from '../../../i18n/domain-labels.js';

export interface ExerciseLibraryPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  exercises: ReadonlyArray<FitnessExerciseDTO>;
}

/** Normalización sin tildes equivalente a `normalizeExerciseName` del servidor. */
function normalizeName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Modal selector de biblioteca curada para añadir varios ejercicios en bloque al catálogo.
 */
export function ExerciseLibraryPickerModal({
  isOpen,
  onClose,
  exercises,
}: ExerciseLibraryPickerModalProps) {
  const toast = useToast();
  const { t, locale } = useI18n();
  const invalidateAllFitness = useInvalidateFitness();

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [filterGroup, setFilterGroup] = useState<MuscleGroup | 'all'>('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setSelected(new Set());
    setFilterGroup('all');
    setSearch('');
  }, [isOpen]);

  const existingNormNames = useMemo(
    () => new Set(exercises.map((e) => normalizeName(e.name))),
    [exercises]
  );

  const { availableCount, alreadyInCatalogCount } = useMemo(() => {
    let inCatalog = 0;
    for (const item of EXERCISE_LIBRARY) {
      if (existingNormNames.has(normalizeName(item.name))) {
        inCatalog += 1;
      }
    }
    return {
      availableCount: EXERCISE_LIBRARY.length - inCatalog,
      alreadyInCatalogCount: inCatalog,
    };
  }, [existingNormNames]);

  const filteredItems = useMemo(() => {
    const q = normalizeName(search);
    return EXERCISE_LIBRARY.filter((item) => {
      if (filterGroup !== 'all' && item.muscleGroup !== filterGroup) return false;
      if (q && !normalizeName(item.name).includes(q)) return false;
      return true;
    });
  }, [filterGroup, search]);

  const selectableVisibleSlugs = useMemo(
    () =>
      filteredItems
        .filter((item) => !existingNormNames.has(normalizeName(item.name)))
        .map((item) => item.slug),
    [filteredItems, existingNormNames]
  );

  const importLibraryMut = useMutation({
    mutationFn: (slugs: string[]) =>
      apiFetch<{ inserted: number; unarchived: number }>('/api/fitness/exercises/from-library', {
        method: 'POST',
        body: JSON.stringify({ slugs }),
      }),
    onSuccess: (res) => {
      const total = res.inserted + res.unarchived;
      if (total > 0) {
        toast.success(
          total === 1
            ? t('studio.toastImportOne')
            : t('studio.toastImportMany', { n: total })
        );
      } else {
        toast.info(t('studio.toastImportExists'));
      }
      invalidateAllFitness();
      setSelected(new Set());
      onClose();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('studio.toastImportError'));
    },
  });

  if (!isOpen) return null;

  const toggleSlug = (slug: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) {
        next.delete(slug);
      } else {
        next.add(slug);
      }
      return next;
    });
  };

  const handleSelectVisible = () => {
    if (selectableVisibleSlugs.length === 0) return;
    setSelected((prev) => {
      const next = new Set(prev);
      for (const slug of selectableVisibleSlugs) {
        next.add(slug);
      }
      return next;
    });
  };

  const handleClear = () => {
    setSelected(new Set());
  };

  const selectedCount = selected.size;

  return (
    <ModalDialog
      open={isOpen}
      onClose={onClose}
      ariaLabel={t('library.aria')}
      mobilePlacement="center"
      closeOnBackdropClick={false}
      dialogClassName="max-w-3xl"
      panelClassName="w-full max-h-[90dvh] flex flex-col rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-hidden"
    >
        {/* Cabecera */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-zinc-800/80 bg-zinc-900/70">
          <div>
            <h3 className="text-sm sm:text-base font-semibold text-zinc-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-orange-400" />
              <span>{t('library.title')}</span>
            </h3>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              {t('library.counts', { avail: availableCount, inCat: alreadyInCatalogCount })}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('workout.close')}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filtros y búsqueda */}
        <div className="px-4 sm:px-5 py-3 border-b border-zinc-800/70 bg-zinc-900/40 space-y-2.5">
          <div className="flex items-center gap-1 overflow-x-auto pb-1 max-w-full min-w-0">
            <button
              type="button"
              onClick={() => setFilterGroup('all')}
              className={`px-2.5 py-1 rounded-lg text-[11px] border shrink-0 cursor-pointer ${
                filterGroup === 'all'
                  ? 'bg-zinc-800 text-zinc-100 border-zinc-600 font-medium'
                  : 'border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t('routines.pickerAll', { n: EXERCISE_LIBRARY.length })}
            </button>
            {STRENGTH_MUSCLE_GROUPS.map((mg) => {
              const visual = MUSCLE_GROUP_VISUALS[mg];
              const active = filterGroup === mg;
              return (
                <button
                  key={mg}
                  type="button"
                  onClick={() => setFilterGroup(mg)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border shrink-0 cursor-pointer ${
                    active
                      ? `${visual.activeChipCls} font-semibold`
                      : 'border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${visual.dotCls}`} />
                  <span>{getMuscleGroupLabel(mg, locale)}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('library.searchPlaceholder')}
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-orange-500/50"
              />
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                disabled={selectableVisibleSlugs.length === 0}
                onClick={handleSelectVisible}
                className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-300 disabled:opacity-40 cursor-pointer"
              >
                {t('library.selectVisible')}
              </button>
              <button
                type="button"
                disabled={selectedCount === 0}
                onClick={handleClear}
                className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-400 hover:text-zinc-200 disabled:opacity-40 cursor-pointer"
              >
                {t('library.clear')}
              </button>
            </div>
          </div>
        </div>

        {/* Lista de ejercicios */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-3 space-y-1.5">
          {filteredItems.length === 0 ? (
            <p className="text-xs text-zinc-500 py-8 text-center">
              {t('library.empty')}
            </p>
          ) : (
            filteredItems.map((item) => {
              const inCatalog = existingNormNames.has(normalizeName(item.name));
              const isSelected = selected.has(item.slug);
              return (
                <button
                  key={item.slug}
                  type="button"
                  disabled={inCatalog}
                  onClick={() => toggleSlug(item.slug)}
                  aria-pressed={!inCatalog && isSelected}
                  className={`w-full text-left rounded-xl border px-3 py-2.5 flex items-center gap-3 transition-colors ${
                    inCatalog
                      ? 'bg-zinc-900/40 border-zinc-800/60 opacity-65 cursor-default'
                      : isSelected
                        ? 'bg-orange-500/10 border-orange-500/40 cursor-pointer'
                        : 'bg-zinc-900/70 border-zinc-800/80 hover:border-zinc-700 cursor-pointer'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                      inCatalog
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                        : isSelected
                          ? 'bg-orange-500 border-orange-400 text-zinc-950'
                          : 'bg-zinc-950 border-zinc-700 text-transparent'
                    }`}
                  >
                    <Check className="w-3 h-3" />
                  </span>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-100 truncate">
                        {item.name}
                      </span>
                      <span className="text-[11px] text-zinc-500 shrink-0 tabular-nums">
                        {item.defaultSets}×{item.defaultRepsMin}–{item.defaultRepsMax}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <MuscleBadge
                        muscleGroup={item.muscleGroup}
                        subgroups={item.primarySubgroups}
                        showSubgroups
                        suffix={`· ${EQUIPMENT_LABELS[item.equipment]}`}
                      />
                      {inCatalog && (
                        <span className="text-[10px] font-medium text-emerald-300 shrink-0">
                          {t('library.inCatalog')}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Pie fijo */}
        <div className="px-4 sm:px-5 py-3 border-t border-zinc-800/80 bg-zinc-900/70 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-300 cursor-pointer"
          >
            {t('workout.cancel')}
          </button>
          <button
            type="button"
            disabled={selectedCount === 0 || importLibraryMut.isPending}
            onClick={() => importLibraryMut.mutate(Array.from(selected))}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/40 text-orange-200 text-xs font-semibold disabled:opacity-40 cursor-pointer"
          >
            {importLibraryMut.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {selectedCount === 1
                ? t('library.addOne')
                : t('library.addMany', { n: selectedCount })}
            </span>
          </button>
        </div>
      </ModalDialog>
  );
}
