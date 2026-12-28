import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Edit3,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  MUSCLE_GROUPS,
  MUSCLE_GROUP_VISUALS,
  MUSCLE_SUBGROUP_BY_ID,
} from '../../../../shared/muscle-taxonomy.js';
import type {
  FitnessExerciseDTO,
  FitnessRoutineDTO,
  MuscleGroup,
} from '../../../../shared/types.js';
import { formatKg } from '../../../lib/active-workout.js';
import { apiFetch } from '../../../lib/api.js';
import { EQUIPMENT_LABELS, makeUid, MUSCLE_LABELS } from '../../../lib/fitness-constants.js';
import { parseClampedIntInput } from '../../../lib/format.js';
import { useToast } from '../../Toast.js';
import { MuscleBadge } from '../MuscleBadge.js';
import { ExerciseSearchButton } from '../ExerciseSearchButton.js';
import { useInvalidateFitness } from '../useFitnessOverview.js';
import { useI18n } from '../../../i18n/index.js';
import { getMuscleGroupLabel } from '../../../i18n/domain-labels.js';

interface RoutineFormItem {
  uid: string;
  exerciseId: number;
  targetSets: string;
  targetRepsMin: string;
  targetRepsMax: string;
  notes: string;
}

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
      if (MUSCLE_LABELS[ex.muscleGroup].toLowerCase().includes(q)) return true;
      return ex.primarySubgroups.some((sg) =>
        MUSCLE_SUBGROUP_BY_ID[sg]?.label.toLowerCase().includes(q)
      );
    });
  }, [exercises, pickerSearch, pickerGroup]);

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
                        className="px-2.5 py-1 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-orange-300 text-xs font-medium cursor-pointer"
                      >
                        {t('routines.trainBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditRoutineModal(rt)}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
                        title={t('routines.editTitle')}
                        aria-label={t('routines.editAria', { name: rt.name })}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleArchiveRoutineMut.mutate({ id: rt.id, archived: true })}
                        disabled={toggleArchiveRoutineMut.isPending}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-300 cursor-pointer disabled:opacity-50"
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
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 cursor-pointer"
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
                              ({rt.workoutCount} sesiones · {totalRoutineSets} ser.)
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

      {showRoutineModal && (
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
              onClick={() => setShowRoutineModal(false)}
              className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_80px] gap-3">
            <input
              type="text"
              value={rtName}
              onChange={(e) => setRtName(e.target.value)}
              placeholder={t('routines.namePlaceholder')}
              className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-100"
            />
            <input
              type="text"
              value={rtDesc}
              onChange={(e) => setRtDesc(e.target.value)}
              placeholder={t('routines.descPlaceholder')}
              className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-200"
            />
            <input
              type="color"
              value={rtColor}
              onChange={(e) => setRtColor(e.target.value)}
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
                      {idx + 1}. {ex?.name ?? `Ejercicio #${it.exerciseId}`}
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
                        setRtItems(
                          rtItems.map((r, i) =>
                            i === idx ? { ...r, targetSets: e.target.value } : r
                          )
                        )
                      }
                      onBlur={() =>
                        setRtItems((prev) =>
                          prev.map((r, i) =>
                            i === idx
                              ? {
                                  ...r,
                                  targetSets: String(parseClampedIntInput(r.targetSets, 1, 20, 3)),
                                }
                              : r
                          )
                        )
                      }
                      className="mt-0.5 rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-xs text-zinc-100"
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
                        setRtItems(
                          rtItems.map((r, i) =>
                            i === idx
                              ? { ...r, targetRepsMin: e.target.value }
                              : r
                          )
                        )
                      }
                      onBlur={() =>
                        setRtItems((prev) =>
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
                      className="mt-0.5 rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-xs text-zinc-100"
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
                        setRtItems(
                          rtItems.map((r, i) =>
                            i === idx ? { ...r, targetRepsMax: e.target.value } : r
                          )
                        )
                      }
                      placeholder="—"
                      className="mt-0.5 rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-xs text-zinc-100"
                    />
                  </label>
                  <div className="flex items-center gap-1 justify-end">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => {
                        const copy = [...rtItems];
                        const tmp = copy[idx - 1]!;
                        copy[idx - 1] = copy[idx]!;
                        copy[idx] = tmp;
                        setRtItems(copy);
                      }}
                      className="p-1 text-zinc-400 hover:text-zinc-100 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === rtItems.length - 1}
                      onClick={() => {
                        const copy = [...rtItems];
                        const tmp = copy[idx + 1]!;
                        copy[idx + 1] = copy[idx]!;
                        copy[idx] = tmp;
                        setRtItems(copy);
                      }}
                      className="p-1 text-zinc-400 hover:text-zinc-100 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRtItems(rtItems.filter((_, i) => i !== idx))}
                      className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Visual Colored Exercise Picker */}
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
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder={t('routines.pickerPlaceholder')}
                  className="w-full rounded-lg bg-zinc-900 border border-zinc-800 pl-8 pr-2.5 py-1.5 text-xs text-zinc-200"
                />
              </div>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-1 max-w-full min-w-0">
              <button
                type="button"
                onClick={() => setPickerGroup('all')}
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
                    onClick={() => setPickerGroup(mg)}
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
                          setRtItems((prev) => [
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
                                ? `· ${EQUIPMENT_LABELS[ex.equipment]}`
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
              onClick={() => setShowRoutineModal(false)}
              className="px-3 py-2 rounded-xl text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              {t('workout.cancel')}
            </button>
            <button
              type="button"
              disabled={!rtName.trim() || saveRoutineMut.isPending}
              onClick={() => saveRoutineMut.mutate()}
              className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {t('routines.saveBtn')}
            </button>
          </div>
        </section>
      )}
    </>
  );
}
