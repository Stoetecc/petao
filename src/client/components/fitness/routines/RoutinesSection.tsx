import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Edit3,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  MUSCLE_GROUPS,
  MUSCLE_GROUP_VISUALS,
} from '../../../../shared/muscle-taxonomy.js';
import type {
  FitnessExerciseDTO,
  FitnessRoutineDTO,
  MuscleGroup,
} from '../../../../shared/types.js';
import { apiFetch } from '../../../lib/api.js';
import { makeUid } from '../../../lib/fitness-constants.js';
import { parseClampedIntInput } from '../../../lib/format.js';
import { ModalDialog } from '../../ModalDialog.js';
import { useToast } from '../../Toast.js';
import { MuscleBadge } from '../MuscleBadge.js';
import { ExerciseSearchButton } from '../ExerciseSearchButton.js';
import { useInvalidateFitness } from '../useFitnessOverview.js';
import { useI18n } from '../../../i18n/index.js';
import { getMuscleGroupLabel, getMuscleSubgroupLabel } from '../../../i18n/domain-labels.js';
import { RoutineEditorCard, type RoutineFormItem } from './RoutineEditorCard.js';

export interface RoutinesSectionProps {
  routines: ReadonlyArray<FitnessRoutineDTO>;
  exercises: ReadonlyArray<FitnessExerciseDTO>;
  exerciseMap: ReadonlyMap<number, FitnessExerciseDTO>;
  openNewTrigger?: boolean;
  onConsumeOpenNewTrigger?: () => void;
  onStartRoutine: (routine: FitnessRoutineDTO) => void;
}

export function RoutinesSection({
  routines,
  exercises,
  exerciseMap,
  openNewTrigger,
  onConsumeOpenNewTrigger,
  onStartRoutine,
}: RoutinesSectionProps) {
  const toast = useToast();
  const { t, locale } = useI18n();
  const invalidateAllFitness = useInvalidateFitness();

  const [editingRoutine, setEditingRoutine] = useState<FitnessRoutineDTO | null>(null);
  const [showRoutineModal, setShowRoutineModal] = useState(false);
  const [showArchivedFolder, setShowArchivedFolder] = useState(false);
  const [rtName, setRtName] = useState('');
  const [rtDesc, setRtDesc] = useState('');
  const [rtColor, setRtColor] = useState('#ec4899');
  const [rtItems, setRtItems] = useState<RoutineFormItem[]>([]);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerGroup, setPickerGroup] = useState<MuscleGroup | 'all'>('all');

  const { data: archivedRoutines = [] } = useQuery({
    queryKey: ['fitness-routines-archived'],
    queryFn: async () => {
      const res = await apiFetch<{ items: FitnessRoutineDTO[] }>('/api/fitness/routines?archived=1');
      return res.items.filter((rt) => rt.archived);
    },
  });

  const availablePickerGroups = useMemo(() => {
    const present = new Set(exercises.map((ex) => ex.muscleGroup));
    return MUSCLE_GROUPS.filter((mg) => present.has(mg));
  }, [exercises]);

  const filteredPickerExercises = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return exercises.filter((ex) => {
      if (pickerGroup !== 'all' && ex.muscleGroup !== pickerGroup) return false;
      if (!q) return true;
      if (ex.name.toLowerCase().includes(q)) return true;
      if (getMuscleGroupLabel(ex.muscleGroup, locale).toLowerCase().includes(q)) return true;
      return ex.primarySubgroups.some((sg) =>
        getMuscleSubgroupLabel(sg, locale).toLowerCase().includes(q)
      );
    });
  }, [exercises, pickerSearch, pickerGroup, locale]);

  const modalTotalSets = useMemo(
    () =>
      rtItems.reduce(
        (acc, it) => acc + parseClampedIntInput(it.targetSets, 1, 20, 3),
        0
      ),
    [rtItems]
  );

  const openNewRoutineModal = () => {
    setEditingRoutine(null);
    setRtName('');
    setRtDesc('');
    setRtColor('#ec4899');
    setRtItems([]);
    setPickerSearch('');
    setPickerGroup('all');
    setShowRoutineModal(true);
  };

  useEffect(() => {
    if (!openNewTrigger) return;
    openNewRoutineModal();
    onConsumeOpenNewTrigger?.();
  }, [openNewTrigger, onConsumeOpenNewTrigger]);

  const openEditRoutineModal = (rt: FitnessRoutineDTO) => {
    setEditingRoutine(rt);
    setRtName(rt.name);
    setRtDesc(rt.description ?? '');
    setRtColor(rt.color);
    setPickerSearch('');
    setPickerGroup('all');
    setRtItems(
      rt.items.map((it) => ({
        uid: makeUid(),
        exerciseId: it.exerciseId,
        targetSets: String(it.targetSets),
        targetRepsMin: String(it.targetRepsMin),
        targetRepsMax: it.targetRepsMax != null ? String(it.targetRepsMax) : '',
        notes: it.notes ?? '',
      }))
    );
    setShowRoutineModal(true);
  };

  const saveRoutineMut = useMutation({
    mutationFn: async () => {
      const payload = {
        name: rtName.trim(),
        description: rtDesc.trim() || null,
        color: rtColor,
        items: rtItems.map((it) => ({
          exerciseId: it.exerciseId,
          targetSets: parseClampedIntInput(it.targetSets, 1, 20, 3),
          targetRepsMin: parseClampedIntInput(it.targetRepsMin, 1, 200, 8),
          targetRepsMax: it.targetRepsMax.trim()
            ? parseClampedIntInput(it.targetRepsMax, 1, 200, 12)
            : null,
          notes: it.notes.trim() || null,
        })),
      };
      if (editingRoutine) {
        return apiFetch<FitnessRoutineDTO>(`/api/fitness/routines/${editingRoutine.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch<FitnessRoutineDTO>('/api/fitness/routines', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      toast.success(editingRoutine ? t('routines.toastUpdated') : t('routines.toastCreated'));
      setShowRoutineModal(false);
      setEditingRoutine(null);
      invalidateAllFitness();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : t('routines.toastSaveError')),
  });

  const toggleArchiveRoutineMut = useMutation({
    mutationFn: ({ id, archived }: { id: number; archived: boolean }) =>
      apiFetch<FitnessRoutineDTO>(`/api/fitness/routines/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ archived }),
      }),
    onSuccess: (updated) => {
      toast.success(
        updated.archived
          ? t('routines.toastArchived', { name: updated.name })
          : t('routines.toastRestored', { name: updated.name })
      );
      invalidateAllFitness();
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : t('routines.toastArchiveError')),
  });

  const deleteRoutineMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/fitness/routines/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success(t('routines.toastDeleted'));
      invalidateAllFitness();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : t('routines.toastDeleteError')),
  });

  return (
    <>
      <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">{t('routines.title')}</h2>
            <p className="text-xs text-zinc-500">
              {t('routines.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={openNewRoutineModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-orange-300 text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('routines.newBtn')}</span>
          </button>
        </div>

        {routines.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4">
            {archivedRoutines.length > 0
              ? t('routines.emptyWithArchived')
              : t('routines.empty')}
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {routines.map((rt) => {
              const setsByGroup = new Map<MuscleGroup, number>();
              let totalRoutineSets = 0;
              for (const it of rt.items) {
                totalRoutineSets += it.targetSets;
                setsByGroup.set(
                  it.muscleGroup,
                  (setsByGroup.get(it.muscleGroup) ?? 0) + it.targetSets
                );
              }
              const groupSummary = [...setsByGroup.entries()].sort((a, b) => b[1] - a[1]);

              return (
                <div
                  key={rt.id}
                  className="min-w-0 rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: rt.color }}
                        />
                        <h3 className="text-sm font-semibold text-zinc-100">{rt.name}</h3>
                        <span className="text-[11px] text-zinc-500 tabular-nums">
                          {t('routines.metaCounts', { workouts: rt.workoutCount, sets: totalRoutineSets })}
                        </span>
                      </div>
                      {rt.description && (
                        <p className="text-xs text-zinc-400 mt-0.5">{rt.description}</p>
                      )}
                      {groupSummary.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 mt-2">
                          {groupSummary.map(([mg, sets]) => (
                            <MuscleBadge key={mg} muscleGroup={mg} suffix={`· ${sets}s`} />
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onStartRoutine(rt)}
                        className="min-h-9 px-3 py-1.5 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-orange-300 text-xs font-medium cursor-pointer"
                      >
                        {t('routines.trainBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditRoutineModal(rt)}
                        className="min-h-9 min-w-9 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
                        title={t('routines.editTitle')}
                        aria-label={t('routines.editAria', { name: rt.name })}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleArchiveRoutineMut.mutate({ id: rt.id, archived: true })}
                        disabled={toggleArchiveRoutineMut.isPending}
                        className="min-h-9 min-w-9 flex items-center justify-center rounded-lg text-zinc-400 hover:text-amber-300 cursor-pointer disabled:opacity-50"
                        title={t('routines.archiveTitle')}
                        aria-label={t('routines.archiveAria', { name: rt.name })}
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(t('routines.confirmDelete', { name: rt.name }))) {
                            deleteRoutineMut.mutate(rt.id);
                          }
                        }}
                        className="min-h-9 min-w-9 flex items-center justify-center rounded-lg text-zinc-500 hover:text-rose-400 cursor-pointer"
                        title={t('routines.deleteTitle')}
                        aria-label={t('routines.deleteAria', { name: rt.name })}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    {rt.items.map((it, idx) => {
                      const visual =
                        MUSCLE_GROUP_VISUALS[it.muscleGroup] ?? MUSCLE_GROUP_VISUALS.other;
                      return (
                        <div
                          key={it.id}
                          className={`flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-lg bg-zinc-900/60 border-l-2 ${visual.borderLeftCls}`}
                        >
                          <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                            <span className="text-zinc-500 tabular-nums shrink-0">{idx + 1}.</span>
                            <span className="text-zinc-200 truncate font-medium">
                              {it.exerciseName}
                            </span>
                            <ExerciseSearchButton exerciseName={it.exerciseName} />
                            <MuscleBadge
                              muscleGroup={it.muscleGroup}
                              subgroups={it.primarySubgroups}
                              showSubgroups={it.primarySubgroups.length > 0}
                            />
                          </div>
                          <span className="text-[11px] text-zinc-400 tabular-nums shrink-0">
                            {it.targetSets} ×{' '}
                            {it.targetRepsMax
                              ? `${it.targetRepsMin}-${it.targetRepsMax}`
                              : it.targetRepsMin}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {archivedRoutines.length > 0 && (
          <div className="pt-2 border-t border-zinc-800/70 space-y-3">
            <button
              type="button"
              onClick={() => setShowArchivedFolder((prev) => !prev)}
              aria-expanded={showArchivedFolder}
              className="w-full flex items-center justify-between gap-2 rounded-xl bg-zinc-950/60 hover:bg-zinc-950/90 border border-zinc-800/70 px-3.5 py-2.5 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Archive className="w-4 h-4 text-zinc-400 shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-zinc-200">{t('routines.archivedTitle')}</span>
                    <span className="px-1.5 py-0.5 rounded-md bg-zinc-800 text-zinc-300 text-[10px] font-semibold tabular-nums">
                      {archivedRoutines.length}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 truncate">
                    {t('routines.archivedSubtitle')}
                  </p>
                </div>
              </div>
              {showArchivedFolder ? (
                <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
              )}
            </button>

            {showArchivedFolder && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {archivedRoutines.map((rt) => {
                  const setsByGroup = new Map<MuscleGroup, number>();
                  let totalRoutineSets = 0;
                  for (const it of rt.items) {
                    totalRoutineSets += it.targetSets;
                    setsByGroup.set(
                      it.muscleGroup,
                      (setsByGroup.get(it.muscleGroup) ?? 0) + it.targetSets
                    );
                  }
                  const groupSummary = [...setsByGroup.entries()].sort((a, b) => b[1] - a[1]);

                  return (
                    <div
                      key={rt.id}
                      className="rounded-xl bg-zinc-950/50 border border-zinc-800/60 p-4 space-y-3 opacity-85 hover:opacity-100 transition-opacity"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full opacity-75 shrink-0"
                              style={{ backgroundColor: rt.color }}
                            />
                            <h3 className="text-sm font-semibold text-zinc-300">{rt.name}</h3>
                            <span className="text-[11px] text-zinc-500 tabular-nums">
                              {t('routines.archivedSummary', {
                                workouts: rt.workoutCount,
                                sets: totalRoutineSets,
                              })}
                            </span>
                          </div>
                          {rt.description && (
                            <p className="text-xs text-zinc-500 mt-0.5">{rt.description}</p>
                          )}
                          {groupSummary.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1 mt-2">
                              {groupSummary.map(([mg, sets]) => (
                                <MuscleBadge key={mg} muscleGroup={mg} suffix={`· ${sets}s`} />
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              toggleArchiveRoutineMut.mutate({ id: rt.id, archived: false })
                            }
                            disabled={toggleArchiveRoutineMut.isPending}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-orange-500/10 hover:bg-orange-500/20 border border-orange-500/25 text-orange-300 text-xs font-medium cursor-pointer disabled:opacity-50"
                            title={t('routines.restoreTitle')}
                          >
                            <ArchiveRestore className="w-3.5 h-3.5" />
                            <span>{t('routines.restoreBtn')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                window.confirm(
                                  t('routines.confirmDeleteArchived', { name: rt.name })
                                )
                              ) {
                                deleteRoutineMut.mutate(rt.id);
                              }
                            }}
                            className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 cursor-pointer"
                            title={t('routines.deleteArchivedTitle')}
                            aria-label={t('routines.deleteArchivedAria', { name: rt.name })}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        {rt.items.map((it, idx) => {
                          const visual =
                            MUSCLE_GROUP_VISUALS[it.muscleGroup] ?? MUSCLE_GROUP_VISUALS.other;
                          return (
                            <div
                              key={it.id}
                              className={`flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-lg bg-zinc-900/40 border-l-2 ${visual.borderLeftCls}`}
                            >
                              <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                                <span className="text-zinc-500 tabular-nums shrink-0">
                                  {idx + 1}.
                                </span>
                                <span className="text-zinc-300 truncate font-medium">
                                  {it.exerciseName}
                                </span>
                                <MuscleBadge
                                  muscleGroup={it.muscleGroup}
                                  subgroups={it.primarySubgroups}
                                  showSubgroups={it.primarySubgroups.length > 0}
                                />
                              </div>
                              <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
                                {it.targetSets} ×{' '}
                                {it.targetRepsMax
                                  ? `${it.targetRepsMin}-${it.targetRepsMax}`
                                  : it.targetRepsMin}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      <ModalDialog
        open={showRoutineModal}
        onClose={() => setShowRoutineModal(false)}
        ariaLabel={
          editingRoutine
            ? t('routines.modalEditTitle', { name: editingRoutine.name })
            : t('routines.modalNewTitle')
        }
        mobilePlacement="bottom"
        panelClassName="max-w-3xl mx-auto max-h-[90dvh] overflow-y-auto rounded-2xl bg-zinc-950 border border-orange-500/40 shadow-2xl"
      >
        <RoutineEditorCard
          editingRoutine={editingRoutine}
          rtName={rtName}
          onRtNameChange={setRtName}
          rtDesc={rtDesc}
          onRtDescChange={setRtDesc}
          rtColor={rtColor}
          onRtColorChange={setRtColor}
          rtItems={rtItems}
          onRtItemsChange={setRtItems}
          modalTotalSets={modalTotalSets}
          exercises={exercises}
          exerciseMap={exerciseMap}
          pickerSearch={pickerSearch}
          onPickerSearchChange={setPickerSearch}
          pickerGroup={pickerGroup}
          onPickerGroupChange={setPickerGroup}
          availablePickerGroups={availablePickerGroups}
          filteredPickerExercises={filteredPickerExercises}
          isSaving={saveRoutineMut.isPending}
          onClose={() => setShowRoutineModal(false)}
          onSave={() => saveRoutineMut.mutate()}
        />
      </ModalDialog>
    </>
  );
}
