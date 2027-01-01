import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Info,
  Layers,
  Loader2,
  Mountain,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { EXERCISE_LIBRARY } from '../../../../shared/exercise-library.js';
import {
  MUSCLE_GROUP_VISUALS,
  ROUTINE_AUDIT_PRESETS,
  STRENGTH_MUSCLE_GROUPS,
} from '../../../../shared/muscle-taxonomy.js';
import type {
  FitnessExerciseDTO,
  FitnessRoutineAuditDTO,
  MuscleGroup,
  MuscleSubgroup,
  RoutineAuditPreset,
  SettingsDTO,
} from '../../../../shared/types.js';
import { apiFetch } from '../../../lib/api.js';
import { getEquipmentLabel } from '../../../lib/fitness-constants.js';
import { TermTooltip } from '../../TermTooltip.js';
import { useToast } from '../../Toast.js';
import { MuscleBadge } from '../MuscleBadge.js';
import { ExerciseSearchButton } from '../ExerciseSearchButton.js';
import { useInvalidateFitness } from '../useFitnessOverview.js';
import { RoutinePatchCards } from './RoutinePatchCards.js';
import { useI18n } from '../../../i18n/index.js';
import {
  getMuscleGroupLabel,
  getMuscleSubgroupFunctionHint,
  getMuscleSubgroupLabel,
  getMuscleSubgroupShortLabel,
  getRoutineAuditPresetMeta,
} from '../../../i18n/domain-labels.js';

export interface SubgroupRoutineStudioSectionProps {
  exercises: ReadonlyArray<FitnessExerciseDTO>;
}

function normalizeExerciseText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function SubgroupRoutineStudioSection({
  exercises,
}: SubgroupRoutineStudioSectionProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const { t, locale } = useI18n();
  const invalidateAllFitness = useInvalidateFitness();

  const [isExpanded, setIsExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<'signals' | 'optimize' | 'gaps'>('signals');
  const [libraryFilterGroup, setLibraryFilterGroup] = useState<MuscleGroup | 'all'>('all');
  const [showFullLibrary, setShowFullLibrary] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<RoutineAuditPreset>('essential');
  const [hasPresetOverride, setHasPresetOverride] = useState(false);

  const settingsQ = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsDTO>('/api/settings'),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!hasPresetOverride && settingsQ.data?.fitnessRoutineAuditPreset) {
      setSelectedPreset(settingsQ.data.fitnessRoutineAuditPreset);
    }
  }, [hasPresetOverride, settingsQ.data?.fitnessRoutineAuditPreset]);

  const auditQ = useQuery({
    queryKey: ['fitness-routine-audit', selectedPreset],
    queryFn: () =>
      apiFetch<FitnessRoutineAuditDTO>(`/api/fitness/routine-audit?preset=${selectedPreset}`),
    enabled: isExpanded,
    placeholderData: keepPreviousData,
  });

  const savePresetMut = useMutation({
    mutationFn: (preset: RoutineAuditPreset) =>
      apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ fitnessRoutineAuditPreset: preset }),
      }),
    onSuccess: (serverSettings, preset) => {
      qc.setQueryData<SettingsDTO>(['settings'], (prev) =>
        prev ? { ...prev, fitnessRoutineAuditPreset: preset } : serverSettings
      );
      void qc.invalidateQueries({ queryKey: ['health-coach-analytics'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('studio.toastPresetError'));
    },
  });

  const handleSelectPreset = (nextPreset: RoutineAuditPreset) => {
    setHasPresetOverride(true);
    setSelectedPreset(nextPreset);
    savePresetMut.mutate(nextPreset);
  };

  const saveIgnoredMut = useMutation({
    mutationFn: ({ next }: { next: MuscleSubgroup[]; action: 'ignore' | 'restore' }) =>
      apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ fitnessAuditIgnoredSubgroups: next }),
      }),
    onSuccess: (serverSettings, vars) => {
      qc.setQueryData<SettingsDTO>(['settings'], (prev) =>
        prev ? { ...prev, fitnessAuditIgnoredSubgroups: vars.next } : serverSettings
      );
      void qc.invalidateQueries({ queryKey: ['fitness-routine-audit'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-analytics'] });
      toast.success(
        vars.action === 'ignore'
          ? t('studio.toastIgnored')
          : t('studio.toastRestored')
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('studio.toastIgnoreError'));
    },
  });

  const handleIgnoreSubgroup = (sg: MuscleSubgroup) => {
    const current = audit?.ignoredSubgroups ?? settingsQ.data?.fitnessAuditIgnoredSubgroups ?? [];
    if (current.includes(sg)) return;
    saveIgnoredMut.mutate({ next: [...current, sg], action: 'ignore' });
  };

  const handleRestoreSubgroup = (sg: MuscleSubgroup) => {
    const current = audit?.ignoredSubgroups ?? settingsQ.data?.fitnessAuditIgnoredSubgroups ?? [];
    saveIgnoredMut.mutate({ next: current.filter((item) => item !== sg), action: 'restore' });
  };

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
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('studio.toastImportError'));
    },
  });

  const existingNormNames = useMemo(
    () => new Set(exercises.map((e) => normalizeExerciseText(e.name))),
    [exercises]
  );

  const audit = auditQ.data;
  const gapsOnly = useMemo(
    () => (audit?.catalogGaps ?? []).filter((g) => g.isGap),
    [audit?.catalogGaps]
  );

  const filteredLibrary = useMemo(() => {
    if (libraryFilterGroup === 'all') return EXERCISE_LIBRARY;
    return EXERCISE_LIBRARY.filter((it) => it.muscleGroup === libraryFilterGroup);
  }, [libraryFilterGroup]);

  const evolutionSignals = audit?.evolutionSignals ?? [];
  const warnSignalsCount = evolutionSignals.filter((s) => s.severity === 'warn').length;
  const ignoredSubgroups = audit?.ignoredSubgroups ?? [];

  if (!isExpanded) {
    const summaryText =
      evolutionSignals.length > 0
        ? evolutionSignals.length === 1
          ? t('studio.signalOne')
          : t('studio.signalMany', { n: evolutionSignals.length })
        : t('studio.noUrgent');

    return (
      <section>
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          aria-expanded={false}
          className="w-full rounded-2xl bg-zinc-900/45 border border-zinc-800/70 px-4 py-3 hover:border-zinc-700/80 transition-colors flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <Compass className="w-4 h-4 text-zinc-400 shrink-0" />
            <span className="text-xs font-medium text-zinc-300">
              {t('studio.title')}
            </span>
            {audit && (
              evolutionSignals.length > 0 ? (
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium tabular-nums ${
                    warnSignalsCount > 0
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                      : 'bg-zinc-800/80 border-zinc-700 text-zinc-300'
                  }`}
                >
                  {summaryText}
                </span>
              ) : (
                <span className="text-[11px] text-zinc-500">{summaryText}</span>
              )
            )}
          </div>
          <span className="inline-flex items-center gap-1 text-xs text-zinc-400 shrink-0">
            <span>{t('studio.open')}</span>
            <ChevronDown className="w-4 h-4" />
          </span>
        </button>
      </section>
    );
  }

  if (auditQ.isLoading && !audit) {
    return (
      <section className="rounded-2xl bg-zinc-900/45 border border-zinc-800/70 px-4 py-3 text-xs text-zinc-500">
        {t('studio.loading')}
      </section>
    );
  }

  if (!audit) return null;

  const missingInRoutines = audit.subgroups.filter(
    (s) =>
      s.auditedInPreset &&
      s.plannedDirectWeeklySets === 0 &&
      (audit.preset === 'bodybuilding' || s.plannedEffectiveWeeklySets < s.mevWeeklySets)
  );
  const coveragePct = Math.round(
    (audit.plannedCoveredSubgroups / Math.max(1, audit.totalSubgroups)) * 100
  );
  const activePresetMeta = getRoutineAuditPresetMeta(selectedPreset, locale);

  const handleFillAllGaps = () => {
    const slugs = gapsOnly
      .map((g) => g.recommendedLibraryItems[0]?.slug)
      .filter((s): s is string => Boolean(s));
    if (slugs.length === 0) return;
    importLibraryMut.mutate(Array.from(new Set(slugs)));
  };

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Compass className="w-4 h-4 text-orange-400" />
            <span>{t('studio.title')}</span>
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            {t('studio.subtitle', { n: audit.catalogGapCount })}
            {audit.climbingSessions28d > 0
              ? t('studio.climbSessions', { n: audit.climbingSessions28d })
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl bg-zinc-950 border border-zinc-800 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('signals')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                activeTab === 'signals'
                  ? 'bg-orange-500/20 text-orange-200 border border-orange-500/40'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{t('studio.tabSignals', { n: evolutionSignals.length })}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('optimize')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                activeTab === 'optimize'
                  ? 'bg-orange-500/20 text-orange-200 border border-orange-500/40'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t('studio.tabOptimize', { n: audit.patches.length })}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('gaps')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                activeTab === 'gaps'
                  ? 'bg-orange-500/20 text-orange-200 border border-orange-500/40'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{t('studio.tabGaps', { n: audit.catalogGapCount })}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIsExpanded(false)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer transition-colors"
          >
            <span>{t('studio.hide')}</span>
            <ChevronUp className="w-4 h-4" />
          </button>
        </div>
      </div>

      {activeTab === 'signals' ? (
        <div className="space-y-3">
          {evolutionSignals.length === 0 ? (
            <div className="rounded-xl bg-zinc-950/70 border border-emerald-500/20 p-3.5 flex items-center gap-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {t('studio.signalsEmpty')}
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
              {evolutionSignals.map((sig) => {
                const isWarn = sig.severity === 'warn';
                return (
                  <div
                    key={sig.id}
                    className={`rounded-xl bg-zinc-950/85 border p-3 space-y-1.5 ${
                      isWarn ? 'border-amber-500/30' : 'border-zinc-800/90'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-100">{sig.title}</span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-medium shrink-0 ${
                          isWarn
                            ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                            : 'bg-zinc-800/80 border-zinc-700 text-zinc-300'
                        }`}
                      >
                        {isWarn ? (
                          <AlertTriangle className="w-3 h-3" />
                        ) : (
                          <Info className="w-3 h-3" />
                        )}
                        <span>{t(`studio.signalKind.${sig.kind}` as Parameters<typeof t>[0])}</span>
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">{sig.detail}</p>
                    <p className="text-[11px] text-zinc-300 leading-relaxed">
                      <span className="text-zinc-500">{t('studio.suggestionPrefix')}</span> {sig.suggestedAction}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          <RoutinePatchCards
            patches={[]}
            accent="violet"
            emptyMessage={t('studio.architectHint')}
          />
        </div>
      ) : activeTab === 'optimize' ? (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-500">
              {t('studio.presetModeLabel')}
            </span>
            <div className="flex items-center gap-1 rounded-xl bg-zinc-950 border border-zinc-800 p-1">
              {ROUTINE_AUDIT_PRESETS.map((presetId) => {
                const meta = getRoutineAuditPresetMeta(presetId, locale);
                const isActive = selectedPreset === presetId;
                return (
                  <button
                    key={presetId}
                    type="button"
                    title={meta.description}
                    onClick={() => handleSelectPreset(presetId)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-zinc-800 text-zinc-100 border border-zinc-600'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {meta.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Planned coverage bar */}
          <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/90 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-zinc-200 tabular-nums">
                {t('studio.coverageLabel', {
                  preset: activePresetMeta.shortLabel,
                  covered: audit.plannedCoveredSubgroups,
                  total: audit.totalSubgroups,
                  pct: coveragePct,
                })}
              </span>
              <span className="text-[11px] text-zinc-400 tabular-nums">
                {t('studio.executedPrefix')}<TermTooltip termId="mev_mrv">MEV</TermTooltip>:{' '}
                {audit.executedCoveredSubgroups}/{audit.totalSubgroups}
                {audit.synergyCoveredSubgroups > 0
                  ? t('studio.synergySuffix', { n: audit.synergyCoveredSubgroups })
                  : ''}
              </span>
            </div>
            <p className="text-[11px] text-zinc-500">
              {t('studio.goalSummary', {
                desc: activePresetMeta.description,
                goal: audit.weeklyWorkoutGoal,
                max: audit.maxRecommendedPatches,
              })}
            </p>
            <div className="h-2 rounded-full bg-zinc-900 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-orange-500 to-emerald-400 transition-all"
                style={{ width: `${coveragePct}%` }}
              />
            </div>

            {missingInRoutines.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <span className="block text-[11px] text-zinc-400">
                  {audit.preset === 'bodybuilding'
                    ? t('studio.missingFull', { n: missingInRoutines.length })
                    : t('studio.missingPreset', { preset: activePresetMeta.shortLabel, n: missingInRoutines.length })}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {missingInRoutines.map((sg) => {
                    const visual = MUSCLE_GROUP_VISUALS[sg.parentGroup];
                    return (
                      <span
                        key={sg.subgroup}
                        title={sg.diagnosticNote}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] ${visual.badgeCls}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${visual.dotCls}`} />
                        <span>{getMuscleSubgroupShortLabel(sg.subgroup, locale)}</span>
                        {sg.isPriorityAntagonist && (
                          <Mountain className="w-3 h-3 text-amber-300 shrink-0" />
                        )}
                        <button
                          type="button"
                          title={t('studio.ignoreTitle', {
                            label: getMuscleSubgroupLabel(sg.subgroup, locale),
                          })}
                          disabled={saveIgnoredMut.isPending}
                          onClick={() => handleIgnoreSubgroup(sg.subgroup)}
                          className="ml-0.5 rounded hover:bg-zinc-950/40 p-0.5 text-current opacity-70 hover:opacity-100 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {ignoredSubgroups.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-zinc-800/70">
                <span className="block text-[11px] text-zinc-500">
                  {t('studio.ignoredLabel', { n: ignoredSubgroups.length })}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {ignoredSubgroups.map((sgId) => (
                      <button
                        key={sgId}
                        type="button"
                        disabled={saveIgnoredMut.isPending}
                        onClick={() => handleRestoreSubgroup(sgId)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-zinc-700/80 bg-zinc-900/70 text-[11px] text-zinc-400 hover:text-zinc-200 hover:border-zinc-600 cursor-pointer transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{getMuscleSubgroupShortLabel(sgId, locale)}</span>
                      </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <RoutinePatchCards
            patches={audit.patches}
            accent="orange"
            onIgnoreSubgroup={handleIgnoreSubgroup}
          />
        </div>
      ) : (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-950/80 border border-zinc-800/90 p-3">
            <div className="text-xs text-zinc-300">
              {gapsOnly.length === 0 ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
                  <CheckCircle2 className="w-4 h-4" />
                  {t('studio.gapsComplete')}
                </span>
              ) : (
                <span>
                  {t('studio.gapsMissingPre')}
                  <strong className="text-orange-300">{t('studio.gapsMissingCount', { n: gapsOnly.length })}</strong>
                  {t('studio.gapsMissingPost')}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {gapsOnly.length > 0 && (
                <button
                  type="button"
                  disabled={importLibraryMut.isPending}
                  onClick={handleFillAllGaps}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
                >
                  {importLibraryMut.isPending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>{t('studio.fillAllGaps')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowFullLibrary((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-300 cursor-pointer"
              >
                {showFullLibrary
                  ? t('studio.hideLibrary')
                  : t('studio.exploreLibrary', { n: EXERCISE_LIBRARY.length })}
              </button>
            </div>
          </div>

          {gapsOnly.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {gapsOnly.map((gap) => {
                const visual = MUSCLE_GROUP_VISUALS[gap.parentGroup];
                return (
                  <div
                    key={gap.subgroup}
                    className={`rounded-xl bg-zinc-950/85 border border-zinc-800/90 border-l-2 ${visual.borderLeftCls} p-3 space-y-2`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <MuscleBadge muscleGroup={gap.parentGroup} />
                          <span className="text-xs font-semibold text-zinc-100">
                            {getMuscleSubgroupLabel(gap.subgroup, locale)}
                          </span>
                          {gap.isClimbingAntagonist && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              <TermTooltip termId="climbing_antagonists">{t('studio.antagonistBadge')}</TermTooltip>
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-500 mt-1">
                          {getMuscleSubgroupFunctionHint(gap.subgroup, locale)}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-1">
                      {gap.recommendedLibraryItems.map((lib) => (
                        <div
                          key={lib.slug}
                          className="flex items-center justify-between gap-2 rounded-lg bg-zinc-900/75 border border-zinc-800/80 px-2.5 py-1.5 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <p className="font-medium text-zinc-200 truncate">{lib.name}</p>
                              <ExerciseSearchButton exerciseName={lib.name} />
                            </div>
                            <p className="text-[10px] text-zinc-500">
                              {getEquipmentLabel(lib.equipment, locale)} · {lib.defaultSets}×
                              {lib.defaultRepsMin}-{lib.defaultRepsMax}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={importLibraryMut.isPending}
                            onClick={() => importLibraryMut.mutate([lib.slug])}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/35 text-orange-200 text-[11px] font-medium shrink-0 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>{t('studio.createBtn')}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {showFullLibrary && (
            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/90 p-3.5 space-y-3">
              <div className="flex items-center gap-1 overflow-x-auto pb-1 max-w-full min-w-0">
                <button
                  type="button"
                  onClick={() => setLibraryFilterGroup('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] border shrink-0 cursor-pointer ${
                    libraryFilterGroup === 'all'
                      ? 'bg-zinc-800 text-zinc-100 border-zinc-600 font-medium'
                      : 'border-zinc-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {t('routines.pickerAll', { n: EXERCISE_LIBRARY.length })}
                </button>
                {STRENGTH_MUSCLE_GROUPS.map((mg) => {
                  const visual = MUSCLE_GROUP_VISUALS[mg];
                  const active = libraryFilterGroup === mg;
                  return (
                    <button
                      key={mg}
                      type="button"
                      onClick={() => setLibraryFilterGroup(mg)}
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

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 max-h-96 overflow-y-auto pr-1">
                {filteredLibrary.map((lib) => {
                  const exists = existingNormNames.has(normalizeExerciseText(lib.name));
                  return (
                    <div
                      key={lib.slug}
                      className="rounded-lg bg-zinc-900/70 border border-zinc-800/80 p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1">
                          <p className="font-medium text-zinc-100 truncate">{lib.name}</p>
                          <ExerciseSearchButton exerciseName={lib.name} />
                        </div>
                        <MuscleBadge
                          muscleGroup={lib.muscleGroup}
                          subgroups={lib.primarySubgroups}
                          showSubgroups
                          suffix={`· ${getEquipmentLabel(lib.equipment, locale)}`}
                        />
                      </div>
                      {exists ? (
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300 shrink-0">
                          <Check className="w-3 h-3" />
                          <span>{t('studio.inCatalog')}</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={importLibraryMut.isPending}
                          onClick={() => importLibraryMut.mutate([lib.slug])}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-800 hover:bg-orange-500/20 border border-zinc-700 hover:border-orange-500/40 text-zinc-200 text-[11px] shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>{t('studio.addBtn')}</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
