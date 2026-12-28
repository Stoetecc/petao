import { Suspense, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Edit3, Layers, LineChart as LineChartIcon, Plus, Search, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import {
  deriveSecondaryMuscleGroupsFromSubgroups,
  inferExerciseClassification,
  MUSCLE_GROUP_VISUALS,
  MUSCLE_SUBGROUP_BY_ID,
  STRENGTH_MUSCLE_GROUPS,
  SUBGROUPS_BY_MUSCLE_GROUP,
} from '../../../../shared/muscle-taxonomy.js';
import type {
  ExerciseEquipment,
  ExerciseHistoryPointDTO,
  ExerciseLoadMode,
  FitnessExerciseDTO,
  MuscleGroup,
  MuscleSubgroup,
} from '../../../../shared/types.js';
import {
  formatKg,
  formatSetPerformance,
  parseLoadOptionsInput,
} from '../../../lib/active-workout.js';
import { apiFetch } from '../../../lib/api.js';
import {
  EQUIPMENT_LABELS,
  LOAD_MODE_LABELS,
  MUSCLE_LABELS,
} from '../../../lib/fitness-constants.js';
import { lazyWithRetry } from '../../../lib/lazy-retry.js';
import { TermTooltip } from '../../TermTooltip.js';
import { Tooltip } from '../../Tooltip.js';
import { useToast } from '../../Toast.js';
import { MuscleBadge } from '../MuscleBadge.js';
import { ExerciseSearchButton } from '../ExerciseSearchButton.js';
import { useInvalidateFitness } from '../useFitnessOverview.js';
import { ExerciseLibraryPickerModal } from './ExerciseLibraryPickerModal.js';
import { useI18n } from '../../../i18n/index.js';
import { getMuscleGroupLabel, getMuscleSubgroupShortLabel } from '../../../i18n/domain-labels.js';

const ExerciseHistoryChart = lazyWithRetry(() =>
  import('./ExerciseHistoryChart.js').then((m) => ({ default: m.ExerciseHistoryChart }))
);

export interface ExerciseCatalogSectionProps {
  exercises: ReadonlyArray<FitnessExerciseDTO>;
  openNewTrigger?: boolean;
  onConsumeOpenNewTrigger?: () => void;
}

export function ExerciseCatalogSection({
  exercises,
  openNewTrigger,
  onConsumeOpenNewTrigger,
}: ExerciseCatalogSectionProps) {
  const toast = useToast();
  const { t, locale } = useI18n();
  const invalidateAllFitness = useInvalidateFitness();

  const [exerciseSearch, setExerciseSearch] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<MuscleGroup | 'all'>('all');
  const [editingExercise, setEditingExercise] = useState<FitnessExerciseDTO | null>(null);
  const [showExerciseForm, setShowExerciseForm] = useState(false);
  const [exName, setExName] = useState('');
  const [exMuscle, setExMuscle] = useState<MuscleGroup>('chest');
  const [exSecondaryMuscles, setExSecondaryMuscles] = useState<MuscleGroup[]>([]);
  const [exPrimarySubgroups, setExPrimarySubgroups] = useState<MuscleSubgroup[]>([]);
  const [exSecondarySubgroups, setExSecondarySubgroups] = useState<MuscleSubgroup[]>([]);
  const [subgroupsTouched, setSubgroupsTouched] = useState(false);
  const [reviewSubgroupsMode, setReviewSubgroupsMode] = useState(false);
  const [exEquipment, setExEquipment] = useState<ExerciseEquipment | ''>('');
  const [exLoadMode, setExLoadMode] = useState<ExerciseLoadMode>('weight');
  const [exLoadUnit, setExLoadUnit] = useState('');
  const [exLoadOptionsInput, setExLoadOptionsInput] = useState('');
  const [exNotes, setExNotes] = useState('');
  const [showLibrary, setShowLibrary] = useState(false);
  const [historyExercise, setHistoryExercise] = useState<FitnessExerciseDTO | null>(null);
  const [historyEquipment, setHistoryEquipment] = useState<ExerciseEquipment | 'all'>('all');

  const applyInferredSubgroups = (
    name: string,
    muscle: MuscleGroup,
    equipment: ExerciseEquipment | ''
  ) => {
    const inferred = inferExerciseClassification({
      name,
      muscleGroup: muscle,
      equipment: equipment || null,
    });
    setExPrimarySubgroups(inferred.primarySubgroups);
    setExSecondarySubgroups(inferred.secondarySubgroups);
    setExSecondaryMuscles(
      deriveSecondaryMuscleGroupsFromSubgroups(
        muscle,
        inferred.primarySubgroups,
        inferred.secondarySubgroups
      )
    );
  };

  const openNewExerciseForm = () => {
    setEditingExercise(null);
    setExName('');
    setExMuscle('chest');
    setExSecondaryMuscles([]);
    setExPrimarySubgroups(['chest_mid']);
    setExSecondarySubgroups(['chest_upper', 'shoulders_front', 'triceps_lateral_medial']);
    setSubgroupsTouched(false);
    setExEquipment('');
    setExLoadMode('weight');
    setExLoadUnit('');
    setExLoadOptionsInput('');
    setExNotes('');
    setShowExerciseForm(true);
  };

  useEffect(() => {
    if (!openNewTrigger) return;
    openNewExerciseForm();
    onConsumeOpenNewTrigger?.();
  }, [openNewTrigger, onConsumeOpenNewTrigger]);

  const openExerciseHistory = (ex: FitnessExerciseDTO) => {
    setHistoryExercise(ex);
    if (ex.equipment) {
      setHistoryEquipment(ex.equipment);
    } else if (ex.byEquipment.length > 0) {
      setHistoryEquipment(ex.byEquipment[0]!.equipment);
    } else {
      setHistoryEquipment('all');
    }
  };

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ['fitness-exercise-history', historyExercise?.id, historyEquipment],
    queryFn: () => {
      const eqQs =
        historyEquipment !== 'all' ? `?equipment=${encodeURIComponent(historyEquipment)}` : '';
      return apiFetch<{ items: ExerciseHistoryPointDTO[] }>(
        `/api/fitness/exercises/${historyExercise!.id}/history${eqQs}`
      );
    },
    enabled: Boolean(historyExercise),
  });

  const saveExerciseMut = useMutation({
    mutationFn: async () => {
      const loadOptions = exLoadMode === 'options' ? parseLoadOptionsInput(exLoadOptionsInput) : [];
      if (exLoadMode === 'options' && loadOptions.length === 0) {
        throw new Error(t('catalog.toastNeedOption'));
      }
      const mergedSecondaryMuscles = deriveSecondaryMuscleGroupsFromSubgroups(
        exMuscle,
        exPrimarySubgroups,
        exSecondarySubgroups,
        exSecondaryMuscles
      );
      const payload = {
        name: exName.trim(),
        muscleGroup: exMuscle,
        secondaryMuscles: mergedSecondaryMuscles,
        primarySubgroups: exPrimarySubgroups,
        secondarySubgroups: exSecondarySubgroups.filter((sg) => !exPrimarySubgroups.includes(sg)),
        equipment: exEquipment ? exEquipment : null,
        loadMode: exLoadMode,
        loadUnit:
          exLoadMode === 'options' || exLoadMode === 'custom_number'
            ? exLoadUnit.trim() || null
            : null,
        loadOptions,
        notes: exNotes.trim() || null,
      };
      if (editingExercise) {
        return apiFetch<FitnessExerciseDTO>(`/api/fitness/exercises/${editingExercise.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch<FitnessExerciseDTO>('/api/fitness/exercises', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      toast.success(editingExercise ? t('catalog.toastUpdated') : t('catalog.toastCreated'));
      setShowExerciseForm(false);
      setEditingExercise(null);
      setExName('');
      setExSecondaryMuscles([]);
      setExPrimarySubgroups([]);
      setExSecondarySubgroups([]);
      setSubgroupsTouched(false);
      setExEquipment('');
      setExLoadMode('weight');
      setExLoadUnit('');
      setExLoadOptionsInput('');
      setExNotes('');
      invalidateAllFitness(historyExercise?.id);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : t('catalog.toastSaveError')),
  });

  const deleteExerciseMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/fitness/exercises/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success(t('catalog.toastDeleted'));
      invalidateAllFitness(historyExercise?.id);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : t('catalog.toastDeleteError')),
  });

  const filteredExercises = useMemo(() => {
    const q = exerciseSearch.trim().toLowerCase();
    return exercises.filter((ex) => {
      if (muscleFilter !== 'all' && ex.muscleGroup !== muscleFilter) return false;
      if (q && !ex.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [exercises, exerciseSearch, muscleFilter]);

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            {t('catalog.title', { n: exercises.length })}
          </h2>
          <p className="text-xs text-zinc-500">
            {t('catalog.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setReviewSubgroupsMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs cursor-pointer transition-colors ${
              reviewSubgroupsMode
                ? 'bg-orange-500/20 border-orange-500/40 text-orange-200 font-medium'
                : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700 text-zinc-300'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-orange-300" />
            <span>{reviewSubgroupsMode ? t('catalog.closeReview') : t('catalog.reviewSubgroups')}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowLibrary(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-300 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>{t('catalog.libraryBtn')}</span>
          </button>
          <button
            type="button"
            onClick={openNewExerciseForm}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-orange-300 text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('catalog.newBtn')}</span>
          </button>
        </div>
      </div>

      {showExerciseForm && (
        <div className="rounded-xl bg-zinc-950 border border-orange-500/30 p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <input
              type="text"
              value={exName}
              onChange={(e) => {
                const nextName = e.target.value;
                setExName(nextName);
                if (!editingExercise && !subgroupsTouched) {
                  applyInferredSubgroups(nextName, exMuscle, exEquipment);
                }
              }}
              placeholder={t('catalog.namePlaceholder')}
              className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs text-zinc-100"
            />
            <select
              value={exMuscle}
              onChange={(e) => {
                const nextPrimary = e.target.value as MuscleGroup;
                setExMuscle(nextPrimary);
                setExSecondaryMuscles((prev) => prev.filter((m) => m !== nextPrimary));
                if (!subgroupsTouched || !editingExercise) {
                  applyInferredSubgroups(exName, nextPrimary, exEquipment);
                }
              }}
              className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs text-zinc-200"
            >
              {(Object.keys(MUSCLE_LABELS) as MuscleGroup[]).map((mg) => (
                <option key={mg} value={mg}>
                  {MUSCLE_LABELS[mg]}
                </option>
              ))}
            </select>
            <select
              value={exEquipment}
              onChange={(e) =>
                setExEquipment((e.target.value || '') as ExerciseEquipment | '')
              }
              className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs text-zinc-200"
            >
              <option value="">{t('catalog.noEquipOption')}</option>
              {(Object.keys(EQUIPMENT_LABELS) as ExerciseEquipment[]).map((eqKey) => (
                <option key={eqKey} value={eqKey}>
                  {EQUIPMENT_LABELS[eqKey]}
                </option>
              ))}
            </select>
            <select
              value={exLoadMode}
              onChange={(e) => setExLoadMode(e.target.value as ExerciseLoadMode)}
              aria-label={t('catalog.loadModeAria')}
              className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs text-zinc-200"
            >
              {(Object.keys(LOAD_MODE_LABELS) as ExerciseLoadMode[]).map((mode) => (
                <option key={mode} value={mode}>
                  {LOAD_MODE_LABELS[mode]}
                </option>
              ))}
            </select>
          </div>

          {exLoadMode === 'options' && (
            <div className="rounded-xl bg-zinc-900/70 border border-zinc-800/80 p-3 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px] gap-2">
                <label className="flex flex-col text-[11px] text-zinc-400">
                  {t('catalog.optionsLabel')}
                  <input
                    type="text"
                    value={exLoadOptionsInput}
                    onChange={(e) => setExLoadOptionsInput(e.target.value)}
                    placeholder={t('catalog.optionsPlaceholder')}
                    className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-100"
                  />
                </label>
                <label className="flex flex-col text-[11px] text-zinc-400">
                  {t('catalog.unitOptLabel')}
                  <input
                    type="text"
                    value={exLoadUnit}
                    onChange={(e) => setExLoadUnit(e.target.value)}
                    placeholder={t('catalog.unitOptPlaceholder')}
                    className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-100"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-zinc-500">{t('catalog.quickPresets')}</span>
                <button
                  type="button"
                  onClick={() => {
                    setExLoadOptionsInput('2 piernas, 1 pierna');
                    if (!exLoadUnit.trim()) setExLoadUnit('Apoyo');
                  }}
                  className="px-2 py-1 rounded-lg bg-zinc-950 border border-zinc-800 hover:border-orange-500/40 text-zinc-300 cursor-pointer"
                >
                  2 piernas, 1 pierna
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExLoadOptionsInput('Banda suave, Media, Fuerte');
                    if (!exLoadUnit.trim()) setExLoadUnit('Banda');
                  }}
                  className="px-2 py-1 rounded-lg bg-zinc-950 border border-zinc-800 hover:border-orange-500/40 text-zinc-300 cursor-pointer"
                >
                  Banda suave, Media, Fuerte
                </button>
              </div>
            </div>
          )}

          {exLoadMode === 'custom_number' && (
            <div className="rounded-xl bg-zinc-900/70 border border-zinc-800/80 p-3">
              <label className="flex flex-col text-[11px] text-zinc-400 max-w-xs">
                {t('catalog.customUnitLabel')}
                <input
                  type="text"
                  value={exLoadUnit}
                  onChange={(e) => setExLoadUnit(e.target.value)}
                  placeholder={t('catalog.customUnitPlaceholder')}
                  className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs text-zinc-100"
                />
              </label>
            </div>
          )}

          {/* Primary & Secondary Subgroups */}
          <div className="space-y-2.5 rounded-xl bg-zinc-900/50 border border-zinc-800/80 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-zinc-300">
                {t('catalog.subgroupsTitle')}
              </span>
              <Tooltip
                title={t('catalog.autoDetectTooltipTitle')}
                content={t('catalog.autoDetectTooltipBody')}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSubgroupsTouched(false);
                    applyInferredSubgroups(exName, exMuscle, exEquipment);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-950 border border-zinc-800 hover:border-orange-500/40 text-[11px] text-zinc-300 cursor-pointer"
                >
                  <Wand2 className="w-3 h-3 text-orange-300" />
                  <span>{t('catalog.autoDetectBtn')}</span>
                </button>
              </Tooltip>
            </div>

            {SUBGROUPS_BY_MUSCLE_GROUP[exMuscle].length > 0 && (
              <div className="space-y-1">
                <span className="block text-[10px] text-zinc-500">
                  {t('catalog.primaryOf', { group: getMuscleGroupLabel(exMuscle, locale) })}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {SUBGROUPS_BY_MUSCLE_GROUP[exMuscle].map((sg) => {
                    const selected = exPrimarySubgroups.includes(sg.id);
                    const visual = MUSCLE_GROUP_VISUALS[exMuscle];
                    return (
                      <button
                        key={sg.id}
                        type="button"
                        title={sg.functionHint}
                        onClick={() => {
                          setSubgroupsTouched(true);
                          setExPrimarySubgroups((prev) =>
                            prev.includes(sg.id)
                              ? prev.filter((x) => x !== sg.id)
                              : [...prev, sg.id]
                          );
                          setExSecondarySubgroups((prev) => prev.filter((x) => x !== sg.id));
                        }}
                        className={`px-2 py-1 rounded-lg text-[11px] border transition-colors cursor-pointer ${
                          selected
                            ? `${visual.activeChipCls} font-medium`
                            : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                        }`}
                      >
                        {sg.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <span className="block text-[10px] text-zinc-500">
                {t('catalog.secondarySubgroupsHint')}
              </span>
              <div className="flex flex-wrap gap-1">
                {STRENGTH_MUSCLE_GROUPS.flatMap((mg) =>
                  SUBGROUPS_BY_MUSCLE_GROUP[mg]
                    .filter((sg) => !exPrimarySubgroups.includes(sg.id))
                    .map((sg) => {
                      const selected = exSecondarySubgroups.includes(sg.id);
                      const visual = MUSCLE_GROUP_VISUALS[mg];
                      return (
                        <button
                          key={sg.id}
                          type="button"
                          title={`${MUSCLE_LABELS[mg]} · ${sg.label}`}
                          onClick={() => {
                            setSubgroupsTouched(true);
                            const nextSec = selected
                              ? exSecondarySubgroups.filter((x) => x !== sg.id)
                              : [...exSecondarySubgroups, sg.id];
                            setExSecondarySubgroups(nextSec);
                            setExSecondaryMuscles(
                              deriveSecondaryMuscleGroupsFromSubgroups(
                                exMuscle,
                                exPrimarySubgroups,
                                nextSec
                              )
                            );
                          }}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] border transition-colors cursor-pointer ${
                            selected
                              ? `${visual.activeChipCls} font-medium`
                              : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${visual.dotCls}`} />
                          <span>{sg.shortLabel}</span>
                        </button>
                      );
                    })
                )}
              </div>
            </div>

            <div className="space-y-1 pt-1 border-t border-zinc-800/60">
              <span className="block text-[10px] text-zinc-500">
                {t('catalog.secondaryMacrosHint')}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {STRENGTH_MUSCLE_GROUPS.filter((mg) => mg !== exMuscle).map((mg) => {
                  const selected = exSecondaryMuscles.includes(mg);
                  const visual = MUSCLE_GROUP_VISUALS[mg];
                  return (
                    <button
                      key={mg}
                      type="button"
                      onClick={() =>
                        setExSecondaryMuscles((prev) =>
                          prev.includes(mg) ? prev.filter((m) => m !== mg) : [...prev, mg]
                        )
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] border transition-colors cursor-pointer ${
                        selected
                          ? `${visual.activeChipCls} font-medium`
                          : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${visual.dotCls}`} />
                      <span>{MUSCLE_LABELS[mg]}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={exNotes}
              onChange={(e) => setExNotes(e.target.value)}
              placeholder={t('catalog.notesPlaceholder')}
              className="flex-1 min-w-[200px] rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-1.5 text-xs text-zinc-200"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowExerciseForm(false);
                  setEditingExercise(null);
                }}
                className="px-3 py-1.5 rounded-lg text-xs text-zinc-400 cursor-pointer"
              >
                {t('workout.cancel')}
              </button>
              <button
                type="button"
                disabled={!exName.trim() || saveExerciseMut.isPending}
                onClick={() => saveExerciseMut.mutate()}
                className="px-3.5 py-1.5 rounded-lg bg-orange-500 text-zinc-950 font-semibold text-xs disabled:opacity-40 cursor-pointer"
              >
                {editingExercise ? t('catalog.updateBtn') : t('catalog.createBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={exerciseSearch}
            onChange={(e) => setExerciseSearch(e.target.value)}
            placeholder={t('catalog.searchPlaceholder')}
            className="w-full rounded-xl bg-zinc-950 border border-zinc-800 pl-8 pr-3 py-1.5 text-xs text-zinc-200"
          />
        </div>
        <div className="flex items-center gap-1 overflow-x-auto pb-1 max-w-full min-w-0">
          <button
            type="button"
            onClick={() => setMuscleFilter('all')}
            className={`px-2.5 py-1 rounded-lg text-xs border shrink-0 cursor-pointer ${
              muscleFilter === 'all'
                ? 'bg-zinc-800 text-zinc-100 border-zinc-600 font-medium'
                : 'border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {t('workout.all')}
          </button>
          {(Object.keys(MUSCLE_LABELS) as MuscleGroup[]).map((mg) => {
            const visual = MUSCLE_GROUP_VISUALS[mg];
            const isActive = muscleFilter === mg;
            return (
              <button
                key={mg}
                type="button"
                onClick={() => setMuscleFilter(mg)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border shrink-0 cursor-pointer transition-colors ${
                  isActive
                    ? `${visual.activeChipCls} font-semibold`
                    : 'border-zinc-800/80 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${visual.dotCls}`} />
                <span>{MUSCLE_LABELS[mg]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Exercise History Progression Drawer */}
      {historyExercise && (
        <div className="rounded-xl bg-zinc-950 border border-amber-500/30 p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                {t('catalog.historyTitle', { name: historyExercise.name })}
              </h3>
              <p className="text-xs text-zinc-500">
                {historyExercise.loadMode === 'weight' ? (
                  <>
                    <TermTooltip termId="e1rm">1RM estimado (Epley)</TermTooltip>
                    {t('catalog.historyWeightRest')}
                  </>
                ) : historyExercise.loadMode === 'assisted' ? (
                  t('catalog.historyAssisted')
                ) : historyExercise.loadMode === 'custom_number' ? (
                  t('catalog.historyCustom', { unit: historyExercise.loadUnit || t('catalog.historyValueFallback') })
                ) : (
                  t('catalog.historyBodyweight')
                )}
                {historyEquipment !== 'all'
                  ? ` · ${EQUIPMENT_LABELS[historyEquipment]}`
                  : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(historyExercise.equipment === null ||
                historyExercise.byEquipment.length > 1) &&
                historyExercise.byEquipment.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 mr-1">
                    {historyExercise.byEquipment.map((b) => (
                      <button
                        key={b.equipment}
                        type="button"
                        onClick={() => setHistoryEquipment(b.equipment)}
                        className={`px-2 py-0.5 rounded-lg text-[11px] cursor-pointer ${
                          historyEquipment === b.equipment
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-zinc-200'
                        }`}
                      >
                        {EQUIPMENT_LABELS[b.equipment]}
                        {b.best1RmKg != null ? ` · ${formatKg(b.best1RmKg)}kg` : ''}
                      </button>
                    ))}
                  </div>
                )}
              <button
                type="button"
                onClick={() => setHistoryExercise(null)}
                className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {historyLoading ? (
            <div className="h-48 flex items-center justify-center text-xs text-zinc-500">
              {t('catalog.historyLoading')}
            </div>
          ) : !historyData || historyData.items.length === 0 ? (
            <p className="text-xs text-zinc-500 py-6 text-center">
              {t('catalog.historyEmpty')}
            </p>
          ) : (
            <Suspense
              fallback={
                <div className="h-56 flex items-center justify-center text-xs text-zinc-500">
                  {t('catalog.chartLoading')}
                </div>
              }
            >
              <ExerciseHistoryChart
                items={historyData.items}
                loadMode={historyExercise.loadMode}
                loadUnit={historyExercise.loadUnit}
              />
            </Suspense>
          )}
        </div>
      )}

      {/* Batch Subgroup Review Mode */}
      {reviewSubgroupsMode && (
        <div className="rounded-xl bg-zinc-950 border border-orange-500/30 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-zinc-100">
                {t('catalog.reviewTitle', { n: filteredExercises.length })}
              </h3>
              <p className="text-[11px] text-zinc-500">
                {t('catalog.reviewSubtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReviewSubgroupsMode(false)}
              className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              {t('workout.close')}
            </button>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y divide-zinc-800/70">
            {filteredExercises.map((ex) => (
              <div
                key={`rev-${ex.id}`}
                className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex flex-wrap items-center gap-2">
                  <span className="font-medium text-zinc-100">{ex.name}</span>
                  <MuscleBadge
                    muscleGroup={ex.muscleGroup}
                    subgroups={ex.primarySubgroups}
                    showSubgroups
                  />
                  {ex.secondarySubgroups.length > 0 && (
                    <span className="text-[10px] text-zinc-500">
                      0,5×:{' '}
                      {ex.secondarySubgroups
                        .map((sg) => getMuscleSubgroupShortLabel(sg, locale))
                        .join(', ')}
                    </span>
                  )}
                  {ex.primarySubgroups.length === 0 && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-amber-300">
                      {t('catalog.noPrimaryWarning')}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <ExerciseSearchButton exerciseName={ex.name} />
                  <button
                    type="button"
                    onClick={() => {
                      setEditingExercise(ex);
                      setExName(ex.name);
                      setExMuscle(ex.muscleGroup);
                      setExSecondaryMuscles(ex.secondaryMuscles ?? []);
                      setExPrimarySubgroups(ex.primarySubgroups ?? []);
                      setExSecondarySubgroups(ex.secondarySubgroups ?? []);
                      setSubgroupsTouched(true);
                      setExEquipment(ex.equipment ?? '');
                      setExLoadMode(ex.loadMode);
                      setExLoadUnit(ex.loadUnit ?? '');
                      setExLoadOptionsInput(ex.loadOptions.join(', '));
                      setExNotes(ex.notes ?? '');
                      setShowExerciseForm(true);
                    }}
                    className="px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-orange-500/40 text-[11px] text-zinc-300 shrink-0 cursor-pointer"
                  >
                    {t('catalog.editBtn')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Exercises Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
        {filteredExercises.map((ex) => {
          const visual = MUSCLE_GROUP_VISUALS[ex.muscleGroup] ?? MUSCLE_GROUP_VISUALS.other;
          return (
            <div
              key={ex.id}
              className={`min-w-0 rounded-xl bg-zinc-950/80 border border-zinc-800/80 border-l-2 ${visual.borderLeftCls} p-3 flex flex-col justify-between gap-2`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-medium text-zinc-100">{ex.name}</p>
                  <div className="flex items-center gap-1 shrink-0">
                    <ExerciseSearchButton exerciseName={ex.name} />
                    <button
                      type="button"
                      onClick={() => openExerciseHistory(ex)}
                      title={t('catalog.curveTitle')}
                      className="p-1 rounded-lg text-zinc-400 hover:text-amber-300 cursor-pointer"
                    >
                      <LineChartIcon className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingExercise(ex);
                        setExName(ex.name);
                        setExMuscle(ex.muscleGroup);
                        setExSecondaryMuscles(ex.secondaryMuscles ?? []);
                        setExPrimarySubgroups(ex.primarySubgroups ?? []);
                        setExSecondarySubgroups(ex.secondarySubgroups ?? []);
                        setSubgroupsTouched(true);
                        setExEquipment(ex.equipment ?? '');
                        setExLoadMode(ex.loadMode);
                        setExLoadUnit(ex.loadUnit ?? '');
                        setExLoadOptionsInput(ex.loadOptions.join(', '));
                        setExNotes(ex.notes ?? '');
                        setShowExerciseForm(true);
                      }}
                      className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(t('catalog.confirmDelete', { name: ex.name }))) {
                          deleteExerciseMut.mutate(ex.id);
                        }
                      }}
                      className="p-1 rounded-lg text-zinc-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <MuscleBadge
                    muscleGroup={ex.muscleGroup}
                    subgroups={ex.primarySubgroups}
                    showSubgroups={ex.primarySubgroups.length > 0}
                  />
                  <span className="text-[11px] text-zinc-500">
                    {ex.equipment
                      ? EQUIPMENT_LABELS[ex.equipment]
                      : ex.byEquipment.length > 0
                        ? t('catalog.typeAtWorkoutList', {
                            list: ex.byEquipment.map((b) => EQUIPMENT_LABELS[b.equipment]).join(', '),
                          })
                        : t('catalog.typeAtWorkout')}{' '}
                    · {ex.workoutCount} ses.
                  </span>
                </div>
                {ex.secondarySubgroups.length > 0 && (
                  <p className="text-[10px] text-zinc-500 mt-1 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3 text-zinc-600 shrink-0" />
                    <span>
                      0,5×:{' '}
                      {ex.secondarySubgroups
                        .map((sg) => getMuscleSubgroupShortLabel(sg, locale))
                        .join(', ')}
                    </span>
                  </p>
                )}
                {ex.loadMode !== 'weight' && (
                  <div className="mt-1">
                    <span className="inline-block text-[10px] px-2 py-0.5 rounded-full bg-orange-500/10 text-orange-300 border border-orange-500/20">
                      {ex.loadMode === 'options'
                        ? ex.loadOptions.join(' / ')
                        : ex.loadMode === 'assisted'
                          ? t('catalog.assistedBadge')
                          : ex.loadMode === 'bodyweight'
                            ? t('catalog.bodyweightBadge')
                            : t('catalog.unitBadge', { unit: ex.loadUnit || t('catalog.numericFallback') })}
                    </span>
                  </div>
                )}
                {ex.notes && <p className="text-[11px] text-zinc-400 mt-1">{ex.notes}</p>}
              </div>

              <div className="pt-2 border-t border-zinc-800/70 flex items-center justify-between text-[11px] tabular-nums">
                <span className="text-zinc-400">
                  {ex.previousSession
                    ? t('catalog.lastPrefix', {
                        list: ex.previousSession.sets
                          .slice(0, 3)
                          .map((s) =>
                            formatSetPerformance({
                              loadMode: ex.loadMode,
                              loadUnit: ex.loadUnit,
                              weightKg: s.weightKg,
                              loadLabel: s.loadLabel,
                              reps: s.reps,
                            })
                          )
                          .join(', '),
                      })
                    : t('catalog.noMarks')}
                </span>
                {ex.best1RmKg != null ? (
                  <span className="text-amber-300 font-medium">
                    <TermTooltip termId="e1rm">1RM</TermTooltip> {formatKg(ex.best1RmKg)}kg
                  </span>
                ) : (
                  ex.loadMode === 'assisted' &&
                  ex.bestWeightKg != null && (
                    <span className="text-sky-300 font-medium">
                      {ex.bestWeightKg === 0 ? t('catalog.noAssist') : t('catalog.minAssist', { kg: formatKg(ex.bestWeightKg) })}
                    </span>
                  )
                )}
              </div>
            </div>
          );
        })}
      </div>

      <ExerciseLibraryPickerModal
        isOpen={showLibrary}
        onClose={() => setShowLibrary(false)}
        exercises={exercises}
      />
    </section>
  );
}
