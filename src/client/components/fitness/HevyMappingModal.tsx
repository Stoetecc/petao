import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  CheckCircle2,
  Dumbbell,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  HevyMappingTargetDTO,
  HevyTemplateDTO,
  MuscleGroup,
  MuscleSubgroup,
} from '../../../shared/types.js';
import {
  HEVY_CUSTOM_EXERCISE_TYPES,
  HEVY_EQUIPMENT_CATEGORIES,
  HEVY_MUSCLE_GROUPS,
} from '../../../shared/hevy-constants.js';
import { apiFetch } from '../../lib/api.js';
import { EQUIPMENT_LABELS, MUSCLE_LABELS } from '../../lib/fitness-constants.js';
import { useToast } from '../Toast.js';
import { ModalDialog } from '../ModalDialog.js';
import { useI18n } from '../../i18n/index.js';

interface HevyMappingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

type FilterMode = 'all' | 'pending' | 'mapped';

const HEVY_EXERCISE_TYPE_LABELS: Record<(typeof HEVY_CUSTOM_EXERCISE_TYPES)[number], string> = {
  weight_reps: 'Peso y repeticiones',
  reps_only: 'Solo repeticiones',
  bodyweight_reps: 'Peso corporal + reps',
  bodyweight_assisted_reps: 'Asistido (contrapeso)',
  duration: 'Duración',
  weight_duration: 'Peso y duración',
  distance_duration: 'Distancia y duración',
  short_distance_weight: 'Distancia corta y peso',
};

const HEVY_EQUIPMENT_LABELS: Record<(typeof HEVY_EQUIPMENT_CATEGORIES)[number], string> = {
  none: 'Sin equipo',
  barbell: 'Barra',
  dumbbell: 'Mancuerna',
  kettlebell: 'Kettlebell',
  machine: 'Máquina / Polea',
  plate: 'Disco',
  resistance_band: 'Banda elástica',
  suspension: 'Suspensión',
  other: 'Otro',
};

const HEVY_MUSCLE_LABELS: Record<(typeof HEVY_MUSCLE_GROUPS)[number], string> = {
  chest: 'Pecho',
  lats: 'Dorsal',
  upper_back: 'Espalda alta',
  traps: 'Trapecios',
  lower_back: 'Lumbar',
  shoulders: 'Hombros',
  biceps: 'Bíceps',
  triceps: 'Tríceps',
  forearms: 'Antebrazos',
  quadriceps: 'Cuádriceps',
  hamstrings: 'Isquios',
  glutes: 'Glúteos',
  abductors: 'Abductores',
  adductors: 'Aductores',
  calves: 'Gemelos',
  abdominals: 'Abdominales',
  cardio: 'Cardio',
  neck: 'Cuello',
  full_body: 'Cuerpo completo',
  other: 'Otro',
};

function inferHevyMuscleGroup(
  muscleGroup: MuscleGroup,
  subgroups: ReadonlyArray<MuscleSubgroup>
): (typeof HEVY_MUSCLE_GROUPS)[number] {
  for (const sg of subgroups) {
    if (sg === 'back_lats') return 'lats';
    if (sg === 'back_upper') return 'upper_back';
    if (sg === 'back_traps') return 'traps';
    if (sg === 'back_erectors') return 'lower_back';
    if (sg === 'hip_adductors') return 'adductors';
    if (sg === 'glutes_med') return 'abductors';
  }
  switch (muscleGroup) {
    case 'chest':
      return 'chest';
    case 'back':
      return 'upper_back';
    case 'shoulders':
      return 'shoulders';
    case 'biceps':
      return 'biceps';
    case 'triceps':
      return 'triceps';
    case 'forearms':
      return 'forearms';
    case 'quads':
      return 'quadriceps';
    case 'hamstrings':
      return 'hamstrings';
    case 'glutes':
      return 'glutes';
    case 'calves':
      return 'calves';
    case 'core':
      return 'abdominals';
    case 'cardio':
      return 'cardio';
    case 'full_body':
      return 'full_body';
    default:
      return 'other';
  }
}

function inferDefaultCustomParams(target: HevyMappingTargetDTO): {
  title: string;
  exerciseType: (typeof HEVY_CUSTOM_EXERCISE_TYPES)[number];
  equipmentCategory: (typeof HEVY_EQUIPMENT_CATEGORIES)[number];
  muscleGroup: (typeof HEVY_MUSCLE_GROUPS)[number];
} {
  let exerciseType: (typeof HEVY_CUSTOM_EXERCISE_TYPES)[number] = 'weight_reps';
  if (target.loadMode === 'assisted') exerciseType = 'bodyweight_assisted_reps';
  else if (target.loadMode === 'bodyweight') exerciseType = 'bodyweight_reps';
  else if (target.loadMode === 'options') exerciseType = 'reps_only';

  let equipmentCategory: (typeof HEVY_EQUIPMENT_CATEGORIES)[number] = 'other';
  switch (target.effectiveEquipment) {
    case 'barbell':
      equipmentCategory = 'barbell';
      break;
    case 'dumbbell':
      equipmentCategory = 'dumbbell';
      break;
    case 'kettlebell':
      equipmentCategory = 'kettlebell';
      break;
    case 'machine':
    case 'cable':
      equipmentCategory = 'machine';
      break;
    case 'band':
      equipmentCategory = 'resistance_band';
      break;
    case 'bodyweight':
      equipmentCategory = 'none';
      break;
    default:
      equipmentCategory = 'other';
      break;
  }

  return {
    title: target.exerciseName,
    exerciseType,
    equipmentCategory,
    muscleGroup: inferHevyMuscleGroup(target.muscleGroup, target.primarySubgroups),
  };
}

function TemplateThumbnail({ url, title }: { url: string | null; title: string }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return (
      <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0">
        <Dumbbell className="w-8 h-8 text-zinc-500" />
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={title}
      loading="lazy"
      onError={() => setFailed(true)}
      className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl object-contain bg-white border border-zinc-800 shrink-0"
    />
  );
}

export function HevyMappingModal({ isOpen, onClose, onChanged }: HevyMappingModalProps) {
  const toast = useToast();
  const { t: tr } = useI18n();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<FilterMode>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [activePickerKey, setActivePickerKey] = useState<string | null>(null);
  const [templateQuery, setTemplateQuery] = useState('');
  const [customDraftKey, setCustomDraftKey] = useState<string | null>(null);
  const [customTitle, setCustomTitle] = useState('');
  const [customType, setCustomType] =
    useState<(typeof HEVY_CUSTOM_EXERCISE_TYPES)[number]>('weight_reps');
  const [customEquip, setCustomEquip] =
    useState<(typeof HEVY_EQUIPMENT_CATEGORIES)[number]>('other');
  const [customMuscle, setCustomMuscle] = useState<(typeof HEVY_MUSCLE_GROUPS)[number]>('other');

  useEffect(() => {
    if (!isOpen) {
      setActivePickerKey(null);
      setCustomDraftKey(null);
      setTemplateQuery('');
    }
  }, [isOpen]);

  const mappingsQ = useQuery({
    queryKey: ['hevy-mappings'],
    queryFn: () => apiFetch<{ items: HevyMappingTargetDTO[] }>('/api/settings/hevy/mappings'),
    enabled: isOpen,
  });

  const templatesQ = useQuery({
    queryKey: ['hevy-templates', templateQuery],
    queryFn: () =>
      apiFetch<{ items: HevyTemplateDTO[] }>(
        `/api/settings/hevy/templates?q=${encodeURIComponent(templateQuery)}`
      ),
    enabled: isOpen && activePickerKey !== null,
  });

  const saveMappingsMut = useMutation({
    mutationFn: (items: Array<{ exerciseId: number; equipmentKey: string; hevyTemplateId: string }>) =>
      apiFetch<{ ok: boolean; items: HevyMappingTargetDTO[]; retriedWorkouts: number }>(
        '/api/settings/hevy/mappings',
        {
          method: 'PUT',
          body: JSON.stringify({ items }),
        }
      ),
    onSuccess: (res) => {
      qc.setQueryData(['hevy-mappings'], { items: res.items });
      void qc.invalidateQueries({ queryKey: ['hevy-status'] });
      void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
      setActivePickerKey(null);
      onChanged?.();
      if (res.retriedWorkouts > 0) {
        toast.success(tr('hevy.map.toastSavedRetried', { n: res.retriedWorkouts }));
      } else {
        toast.success(tr('hevy.map.toastSaved'));
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : tr('hevy.map.toastSaveError'));
    },
  });

  const deleteMappingMut = useMutation({
    mutationFn: (payload: { exerciseId: number; equipmentKey: string }) =>
      apiFetch<{ ok: boolean; items: HevyMappingTargetDTO[] }>('/api/settings/hevy/mappings', {
        method: 'DELETE',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      qc.setQueryData(['hevy-mappings'], { items: res.items });
      void qc.invalidateQueries({ queryKey: ['hevy-status'] });
      onChanged?.();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : tr('hevy.map.toastDeleteError'));
    },
  });

  const createCustomMut = useMutation({
    mutationFn: (payload: {
      exerciseId: number;
      equipmentKey: string;
      title: string;
      exerciseType: (typeof HEVY_CUSTOM_EXERCISE_TYPES)[number];
      equipmentCategory: (typeof HEVY_EQUIPMENT_CATEGORIES)[number];
      muscleGroup: (typeof HEVY_MUSCLE_GROUPS)[number];
    }) =>
      apiFetch<{
        ok: boolean;
        template: HevyTemplateDTO;
        targets: HevyMappingTargetDTO[];
        retriedWorkouts: number;
      }>('/api/settings/hevy/custom-exercise', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      qc.setQueryData(['hevy-mappings'], { items: res.targets });
      void qc.invalidateQueries({ queryKey: ['hevy-status'] });
      void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
      setCustomDraftKey(null);
      onChanged?.();
      const extra =
        res.retriedWorkouts > 0
          ? tr('hevy.map.toastCustomExtra', { n: res.retriedWorkouts })
          : '';
      toast.success(tr('hevy.map.toastCustomCreated', { title: res.template.title, extra }));
    },
    onError: (err) => {
      toast.error(
        err instanceof Error ? err.message : tr('hevy.map.toastCustomError')
      );
    },
  });

  const targets = mappingsQ.data?.items ?? [];

  const highConfidencePending = useMemo(
    () =>
      targets.filter((t) => t.mappedTemplate === null && t.highConfidence && t.suggestions[0]),
    [targets]
  );

  const filteredTargets = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return targets.filter((t) => {
      if (filter === 'pending' && t.mappedTemplate !== null) return false;
      if (filter === 'mapped' && t.mappedTemplate === null) return false;
      if (!q) return true;
      return (
        t.exerciseName.toLowerCase().includes(q) ||
        (t.mappedTemplate?.title.toLowerCase().includes(q) ?? false)
      );
    });
  }, [targets, filter, searchTerm]);

  const mappedCount = useMemo(
    () => targets.filter((t) => t.mappedTemplate !== null).length,
    [targets]
  );

  if (!isOpen) return null;

  const openCustomForm = (target: HevyMappingTargetDTO, rowKey: string) => {
    const defaults = inferDefaultCustomParams(target);
    setActivePickerKey(null);
    setCustomDraftKey(rowKey);
    setCustomTitle(defaults.title);
    setCustomType(defaults.exerciseType);
    setCustomEquip(defaults.equipmentCategory);
    setCustomMuscle(defaults.muscleGroup);
  };

  return (
    <ModalDialog
      open={isOpen}
      onClose={onClose}
      ariaLabel={tr('hevy.map.aria')}
      mobilePlacement="center"
      closeOnBackdropClick={false}
      dialogClassName="max-w-4xl"
      panelClassName="w-full max-h-[90dvh] flex flex-col rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-hidden"
    >
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-zinc-800/80 bg-zinc-900/70">
          <div>
            <h3 className="text-sm sm:text-base font-semibold text-zinc-100">
              {tr('hevy.map.title')}
            </h3>
            <p className="text-[11px] text-zinc-400">
              {tr('hevy.map.subtitle', { mapped: mappedCount, total: targets.length })}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('workout.close')}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 sm:px-5 py-3 border-b border-zinc-800/70 bg-zinc-900/40 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 text-[11px]">
              {(
                [
                  ['all', tr('hevy.map.filterAll', { n: targets.length })],
                  ['pending', tr('hevy.map.filterPending', { n: targets.length - mappedCount })],
                  ['mapped', tr('hevy.map.filterMapped', { n: mappedCount })],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilter(mode)}
                  className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer ${
                    filter === mode
                      ? 'bg-sky-500/20 text-sky-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={tr('hevy.map.filterPlaceholder')}
                className="pl-8 pr-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-sky-500/50"
              />
            </div>
          </div>

          {highConfidencePending.length > 0 && (
            <button
              type="button"
              disabled={saveMappingsMut.isPending}
              onClick={() =>
                saveMappingsMut.mutate(
                  highConfidencePending.map((t) => ({
                    exerciseId: t.exerciseId,
                    equipmentKey: t.equipmentKey,
                    hevyTemplateId: t.suggestions[0]!.template.id,
                  }))
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{tr('hevy.map.confirmClear', { n: highConfidencePending.length })}</span>
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {mappingsQ.isLoading ? (
            <p className="text-xs text-zinc-400 py-8 text-center">{tr('hevy.map.loading')}</p>
          ) : filteredTargets.length === 0 ? (
            <p className="text-xs text-zinc-500 py-8 text-center">
              {tr('hevy.map.empty')}
            </p>
          ) : (
            filteredTargets.map((t) => {
              const rowKey = `${t.exerciseId}::${t.equipmentKey}`;
              const isPickerOpen = activePickerKey === rowKey;
              const isCustomOpen = customDraftKey === rowKey;
              const topSuggestion = t.suggestions[0] ?? null;

              return (
                <div
                  key={rowKey}
                  className="rounded-xl bg-zinc-900/70 border border-zinc-800/80 p-3.5 space-y-2.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-zinc-100">
                          {t.exerciseName}
                        </span>
                        {t.effectiveEquipment && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 border border-zinc-700">
                            {EQUIPMENT_LABELS[t.effectiveEquipment]}
                          </span>
                        )}
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-950 text-zinc-400 border border-zinc-800">
                          {MUSCLE_LABELS[t.muscleGroup]}
                        </span>
                        {t.loadMode !== 'weight' && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            {t.loadMode === 'assisted'
                              ? 'Asistido'
                              : t.loadMode === 'bodyweight'
                                ? 'Peso corporal'
                                : t.loadMode === 'options'
                                  ? 'Opciones'
                                  : 'Numérico'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-500">
                        {t.usedInWorkoutsCount > 0
                          ? t.usedInWorkoutsCount === 1
                            ? tr('hevy.map.usedCountOne')
                            : tr('hevy.map.usedCountMany', { n: t.usedInWorkoutsCount })
                          : tr('hevy.map.unused')}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setCustomDraftKey(null);
                          if (isPickerOpen) {
                            setActivePickerKey(null);
                          } else {
                            setActivePickerKey(rowKey);
                            setTemplateQuery(t.exerciseName);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-[11px] text-zinc-200 cursor-pointer"
                      >
                        {isPickerOpen ? tr('hevy.map.closeSearch') : tr('hevy.map.searchHevy')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          isCustomOpen ? setCustomDraftKey(null) : openCustomForm(t, rowKey)
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-[11px] text-sky-200 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>{tr('hevy.map.createCustom')}</span>
                      </button>
                    </div>
                  </div>

                  {t.mappedTemplate ? (
                    <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TemplateThumbnail
                          url={t.mappedTemplate.thumbnailUrl}
                          title={t.mappedTemplate.title}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <p className="text-xs font-semibold text-emerald-100 truncate">
                              {t.mappedTemplate.title}
                            </p>
                            {t.mappedTemplate.isCustom && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200 border border-sky-500/30">
                                Custom
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-emerald-300/80">
                            {t.mappedTemplate.primaryMuscleGroup} · {t.mappedTemplate.equipment} ·{' '}
                            {t.mappedTemplate.type}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={deleteMappingMut.isPending}
                        onClick={() =>
                          deleteMappingMut.mutate({
                            exerciseId: t.exerciseId,
                            equipmentKey: t.equipmentKey,
                          })
                        }
                        title={tr('hevy.map.removeTitle')}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : topSuggestion ? (
                    <div className="rounded-lg bg-zinc-950/80 border border-zinc-800 px-3 py-2 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <TemplateThumbnail
                            url={topSuggestion.template.thumbnailUrl}
                            title={topSuggestion.template.title}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-zinc-200 truncate">
                              {tr('hevy.map.suggestion', { title: topSuggestion.template.title })}
                            </p>
                            <p className="text-[11px] text-zinc-400">
                              {Math.round(topSuggestion.score * 100)}% · {topSuggestion.reason} ·{' '}
                              {topSuggestion.template.primaryMuscleGroup} ({topSuggestion.template.equipment})
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={saveMappingsMut.isPending}
                          onClick={() =>
                            saveMappingsMut.mutate([
                              {
                                exerciseId: t.exerciseId,
                                equipmentKey: t.equipmentKey,
                                hevyTemplateId: topSuggestion.template.id,
                              },
                            ])
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs cursor-pointer shrink-0"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{tr('hevy.map.confirm')}</span>
                        </button>
                      </div>
                      {t.suggestions.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-zinc-800/70">
                          <span className="text-[10px] text-zinc-500">{tr('hevy.map.otherOptions')}</span>
                          {t.suggestions.slice(1, 4).map((alt) => (
                            <button
                              key={alt.template.id}
                              type="button"
                              disabled={saveMappingsMut.isPending}
                              onClick={() =>
                                saveMappingsMut.mutate([
                                  {
                                    exerciseId: t.exerciseId,
                                    equipmentKey: t.equipmentKey,
                                    hevyTemplateId: alt.template.id,
                                  },
                                ])
                              }
                              className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 cursor-pointer"
                            >
                              {alt.template.title} ({Math.round(alt.score * 100)}%)
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-[11px] text-amber-200">
                      {tr('hevy.map.noMatchPre')}{' '}
                      <strong>{tr('hevy.map.searchHevy')}</strong>
                      {tr('hevy.map.noMatchOr')}
                      <strong>{tr('hevy.map.createCustom')}</strong>.
                    </div>
                  )}

                  {isPickerOpen && (
                    <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 space-y-2.5">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={templateQuery}
                          onChange={(e) => setTemplateQuery(e.target.value)}
                          placeholder={tr('hevy.map.searchPlaceholder')}
                          className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-sky-500/50"
                        />
                      </div>
                      <div className="max-h-52 overflow-y-auto space-y-1.5">
                        {templatesQ.isLoading ? (
                          <p className="text-[11px] text-zinc-500 py-3 text-center">{tr('hevy.map.searching')}</p>
                        ) : (templatesQ.data?.items ?? []).length === 0 ? (
                          <p className="text-[11px] text-zinc-500 py-3 text-center">
                            {tr('hevy.map.noResults')}
                          </p>
                        ) : (
                          (templatesQ.data?.items ?? []).map((tpl) => (
                            <button
                              key={tpl.id}
                              type="button"
                              disabled={saveMappingsMut.isPending}
                              onClick={() =>
                                saveMappingsMut.mutate([
                                  {
                                    exerciseId: t.exerciseId,
                                    equipmentKey: t.equipmentKey,
                                    hevyTemplateId: tpl.id,
                                  },
                                ])
                              }
                              className="w-full text-left flex items-center justify-between gap-2.5 p-2 rounded-lg bg-zinc-900/70 hover:bg-zinc-800 border border-zinc-800/80 cursor-pointer"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <TemplateThumbnail url={tpl.thumbnailUrl} title={tpl.title} />
                                <div className="min-w-0">
                                  <p className="text-xs font-medium text-zinc-100 truncate">
                                    {tpl.title}
                                  </p>
                                  <p className="text-[10px] text-zinc-400">
                                    {tpl.primaryMuscleGroup} · {tpl.equipment} · {tpl.type}
                                  </p>
                                </div>
                              </div>
                              <span className="text-[11px] text-emerald-400 font-medium shrink-0">
                                {tr('hevy.map.choose')}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {isCustomOpen && (
                    <div className="rounded-xl bg-zinc-950 border border-sky-500/35 p-3 space-y-3">
                      <p className="text-xs font-semibold text-sky-200">
                        {tr('hevy.map.customFormTitle')}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-zinc-400 mb-1">
                            {tr('hevy.map.customNameLabel')}
                          </label>
                          <input
                            type="text"
                            value={customTitle}
                            onChange={(e) => setCustomTitle(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-zinc-400 mb-1">{tr('hevy.map.customTypeLabel')}</label>
                          <select
                            value={customType}
                            onChange={(e) =>
                              setCustomType(
                                e.target.value as (typeof HEVY_CUSTOM_EXERCISE_TYPES)[number]
                              )
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-100"
                          >
                            {HEVY_CUSTOM_EXERCISE_TYPES.map((et) => (
                              <option key={et} value={et}>
                                {HEVY_EXERCISE_TYPE_LABELS[et]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-zinc-400 mb-1">
                            {tr('hevy.map.customEquipLabel')}
                          </label>
                          <select
                            value={customEquip}
                            onChange={(e) =>
                              setCustomEquip(
                                e.target.value as (typeof HEVY_EQUIPMENT_CATEGORIES)[number]
                              )
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-100"
                          >
                            {HEVY_EQUIPMENT_CATEGORIES.map((eq) => (
                              <option key={eq} value={eq}>
                                {HEVY_EQUIPMENT_LABELS[eq]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-zinc-400 mb-1">
                            {tr('hevy.map.customMuscleLabel')}
                          </label>
                          <select
                            value={customMuscle}
                            onChange={(e) =>
                              setCustomMuscle(e.target.value as (typeof HEVY_MUSCLE_GROUPS)[number])
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-100"
                          >
                            {HEVY_MUSCLE_GROUPS.map((mg) => (
                              <option key={mg} value={mg}>
                                {HEVY_MUSCLE_LABELS[mg]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setCustomDraftKey(null)}
                          className="px-3 py-1.5 rounded-lg border border-zinc-700 text-xs text-zinc-300 cursor-pointer"
                        >
                          {tr('workout.cancel')}
                        </button>
                        <button
                          type="button"
                          disabled={createCustomMut.isPending || !customTitle.trim()}
                          onClick={() =>
                            createCustomMut.mutate({
                              exerciseId: t.exerciseId,
                              equipmentKey: t.equipmentKey,
                              title: customTitle.trim(),
                              exerciseType: customType,
                              equipmentCategory: customEquip,
                              muscleGroup: customMuscle,
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
                        >
                          {createCustomMut.isPending ? tr('hevy.map.creating') : tr('hevy.map.createAndMap')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </ModalDialog>
  );
}
