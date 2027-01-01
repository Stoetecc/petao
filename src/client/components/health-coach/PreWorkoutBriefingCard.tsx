import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Eye,
  Mountain,
  Play,
  ShieldAlert,
} from 'lucide-react';
import type {
  CoachExerciseTargetDTO,
  CoachPreWorkoutBriefingDTO,
  CoachReadinessTrafficLight,
  FitnessRoutineDTO,
} from '../../../shared/types.js';
import { apiFetch, isOfflineOrTransientNetworkError } from '../../lib/api.js';
import {
  getDiscomfortZoneLabel,
  getMuscleGroupLabel,
} from '../../i18n/domain-labels.js';
import { useI18n } from '../../i18n/index.js';
import { resolveHealthModuleEnabled, useSettings } from '../../lib/useSettings.js';
import { invalidateSwApiDataCache, pollForRecoveredResult } from '../../lib/coach-recovery.js';
import { RoutinePreviewModal } from '../fitness/routines/RoutinePreviewModal.js';
import { NocturnalMetricsStrip } from './NocturnalMetricsStrip.js';
import {
  LiveTacticalBriefingCard,
  PreWorkoutLlmAdviceBox,
  PreWorkoutTargetsAndAdvice,
} from './PreWorkoutTargetsAndAdvice.js';
import { TermTooltip } from '../TermTooltip.js';
import { useToast } from '../Toast.js';

export { PreWorkoutLlmAdviceBox, LiveTacticalBriefingCard };

interface PreWorkoutBriefingCardProps {
  routines: FitnessRoutineDTO[];
  onStartRoutine: (
    routine: FitnessRoutineDTO,
    targets?: CoachExerciseTargetDTO[],
    briefing?: CoachPreWorkoutBriefingDTO,
    opts?: { deload?: boolean }
  ) => void;
  onStartClimbing: (briefing?: CoachPreWorkoutBriefingDTO) => void;
}

type BriefingSelection =
  | { kind: 'auto' }
  | { kind: 'routine'; routineId: number }
  | { kind: 'climbing' };

const TRAFFIC_UI: Record<
  CoachReadinessTrafficLight,
  { badgeClass: string; borderClass: string; Icon: typeof CheckCircle2 }
> = {
  green: {
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    borderClass: 'border-emerald-500/25',
    Icon: CheckCircle2,
  },
  amber: {
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    borderClass: 'border-amber-500/25',
    Icon: AlertTriangle,
  },
  red: {
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    borderClass: 'border-rose-500/30',
    Icon: ShieldAlert,
  },
};

export function PreWorkoutBriefingCard({
  routines,
  onStartRoutine,
  onStartClimbing,
}: PreWorkoutBriefingCardProps) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const [selection, setSelection] = useState<BriefingSelection>({ kind: 'auto' });
  const [showTargets, setShowTargets] = useState(false);
  const [showRoutinePreview, setShowRoutinePreview] = useState(false);
  const [showAllFresh, setShowAllFresh] = useState(false);

  useEffect(() => {
    if (
      selection.kind === 'routine' &&
      routines.length > 0 &&
      !routines.some((r) => r.id === selection.routineId)
    ) {
      setSelection({ kind: 'auto' });
    }
  }, [routines, selection]);

  const isClimbingSelected = selection.kind === 'climbing';
  const queryKeySuffix =
    selection.kind === 'climbing'
      ? 'climbing'
      : selection.kind === 'routine'
        ? selection.routineId
        : 'auto';

  const queryPath =
    selection.kind === 'climbing'
      ? '/api/health-coach/pre-workout?sessionKind=indoor_climbing'
      : selection.kind === 'routine'
        ? `/api/health-coach/pre-workout?routineId=${selection.routineId}`
        : '/api/health-coach/pre-workout';

  const settingsQ = useSettings();
  const healthModuleEnabled = resolveHealthModuleEnabled(settingsQ.data);

  const briefingQ = useQuery({
    queryKey: ['coach-pre-workout', queryKeySuffix, locale],
    queryFn: () => apiFetch<CoachPreWorkoutBriefingDTO>(queryPath),
  });

  const dismissCarryoverMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; dismissedDateIso: string }>(
        '/api/health-coach/pre-workout/dismiss-carryover',
        { method: 'POST' }
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
      toast.success(t('coach.pre.dismissCarryoverDone'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.pre.dismissCarryoverError'));
    },
  });

  const generateMut = useMutation({
    mutationFn: async (vars: {
      forceRefresh: boolean;
      keySuffix: string | number;
      selection: BriefingSelection;
      fallbackRoutineId: number | null;
      previousRunId: number | null;
      queryPath: string;
    }) => {
      try {
        return await apiFetch<CoachPreWorkoutBriefingDTO>('/api/health-coach/pre-workout/generate', {
          method: 'POST',
          body: JSON.stringify(
            vars.selection.kind === 'climbing'
              ? {
                  sessionKind: 'indoor_climbing',
                  routineId: null,
                  forceRefresh: vars.forceRefresh,
                }
              : {
                  sessionKind: 'strength',
                  routineId:
                    vars.selection.kind === 'routine'
                      ? vars.selection.routineId
                      : vars.fallbackRoutineId,
                  forceRefresh: vars.forceRefresh,
                }
          ),
        });
      } catch (err) {
        if (!isOfflineOrTransientNetworkError(err)) {
          throw err;
        }
        const recovered = await pollForRecoveredResult({
          fetchFresh: () =>
            apiFetch<CoachPreWorkoutBriefingDTO>(vars.queryPath, {
              headers: { 'X-Petao-Bypass-Sw': '1' },
            }),
          isRecovered: (fresh) =>
            Boolean(fresh.llmAdvice) && fresh.llmRunId !== vars.previousRunId,
        });
        if (recovered) {
          return recovered;
        }
        throw new Error(t('coach.pre.connectionLost'));
      }
    },
    onSuccess: (updated, vars) => {
      qc.setQueryData(['coach-pre-workout', vars.keySuffix, locale], updated);
      invalidateSwApiDataCache();
      toast.success(t('coach.pre.aiGenerated'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.pre.aiError'));
    },
  });

  if (briefingQ.isLoading && !briefingQ.data) {
    return (
      <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 animate-pulse space-y-3">
        <div className="h-5 w-48 bg-zinc-800 rounded" />
        <div className="h-14 w-full bg-zinc-950/80 rounded-xl" />
      </section>
    );
  }

  const data = briefingQ.data;
  if (!data) return null;

  const ui = TRAFFIC_UI[data.trafficLight];
  const TrafficIcon = ui.Icon;
  const targetRoutineMeta = isClimbingSelected ? null : data.selectedRoutine ?? data.recommendedRoutine;
  const matchedRoutine = targetRoutineMeta
    ? routines.find((r) => r.id === targetRoutineMeta.id) ?? null
    : null;
  const showClimbingAction = isClimbingSelected || (!matchedRoutine && routines.length === 0);

  const sleepLabel =
    data.sleepMinutes != null
      ? `${Math.floor(data.sleepMinutes / 60)}h ${String(data.sleepMinutes % 60).padStart(2, '0')}m`
      : '—';

  return (
    <section
      className={`rounded-2xl bg-zinc-900/75 border ${ui.borderClass} p-4 sm:p-5 space-y-3.5`}
    >
      {/* Header: Semáforo + Acción rápida */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between sm:justify-start gap-x-2 gap-y-1">
            <span
              className={`inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap text-xs font-semibold px-2.5 py-1 rounded-full border ${ui.badgeClass}`}
            >
              <TrafficIcon className="w-3.5 h-3.5 shrink-0" />
              <span>{t(`coach.pre.traffic.${data.trafficLight}` as Parameters<typeof t>[0])}</span>
            </span>
            <span className="text-[11px] text-zinc-500 whitespace-nowrap">
              {t('coach.pre.todayDate', { date: data.dateIso })}
            </span>
          </div>
          <p className="text-xs text-zinc-300 leading-relaxed">{data.trafficReason}</p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto sm:shrink-0">
          {routines.length >= 1 && (
            <div className="relative flex-1 min-w-[140px] sm:flex-none sm:min-w-0">
              <select
                aria-label={t('coach.pre.selectAria')}
                disabled={generateMut.isPending}
                value={
                  isClimbingSelected
                    ? 'climbing'
                    : selection.kind === 'routine'
                      ? String(selection.routineId)
                      : String(targetRoutineMeta?.id ?? '')
                }
                onChange={(e) => {
                  if (e.target.value === 'climbing') {
                    setSelection({ kind: 'climbing' });
                    return;
                  }
                  const v = Number(e.target.value);
                  if (!Number.isInteger(v) || v <= 0 || v === data.recommendedRoutine?.id) {
                    setSelection({ kind: 'auto' });
                    return;
                  }
                  setSelection({ kind: 'routine', routineId: v });
                }}
                className="w-full sm:max-w-[230px] appearance-none pl-3 pr-8 sm:pl-2.5 sm:pr-7 py-[9px] sm:py-[7px] rounded-xl bg-zinc-950 border border-zinc-800 text-xs leading-5 text-zinc-200 focus:outline-none focus:border-emerald-500/50 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed truncate"
              >
                {routines.map((rt) => {
                  const isRec = data.recommendedRoutine?.id === rt.id;
                  const isAlt = data.recommendedRoutine?.alternativeRoutine?.id === rt.id;
                  const suffix = isRec
                    ? data.recommendedRoutine?.mode === 'fixed_sequence'
                      ? ` (${t('coach.pre.dueToday')})`
                      : ` (${t('coach.pre.recommended')})`
                    : isAlt
                      ? ` (${t('coach.pre.freshAlt')})`
                      : '';
                  return (
                    <option key={rt.id} value={rt.id}>
                      {rt.name}
                      {suffix}
                    </option>
                  );
                })}
                <option value="climbing">{t('coach.pre.climbing')}</option>
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 sm:right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-400"
              />
            </div>
          )}

          {!showClimbingAction && matchedRoutine && (
            <button
              type="button"
              onClick={() => setShowRoutinePreview(true)}
              title={t('coach.pre.previewRoutineTitle', { name: matchedRoutine.name })}
              aria-label={t('coach.pre.previewRoutineTitle', { name: matchedRoutine.name })}
              className="inline-flex items-center justify-center gap-1.5 h-10 sm:h-9 px-3 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              <Eye className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>{t('coach.pre.previewRoutine')}</span>
            </button>
          )}

          {showClimbingAction ? (
            <button
              type="button"
              onClick={() => onStartClimbing(data)}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 h-10 sm:h-9 px-3.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Mountain className="w-3.5 h-3.5 shrink-0" />
              <span>{t('coach.pre.startClimbing')}</span>
            </button>
          ) : (
            matchedRoutine && (
              <button
                type="button"
                onClick={() => onStartRoutine(matchedRoutine, data.exerciseTargets, data)}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 h-10 sm:h-9 px-3.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>{t('coach.pre.startRoutineName', { name: matchedRoutine.name })}</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Métricas biométricas rápidas + Recomendación de rutina */}
      <div
        className={`grid gap-2 text-xs ${
          healthModuleEnabled ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-1'
        }`}
      >
        {healthModuleEnabled && (
          <>
            <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 px-3 py-2">
              <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                <TermTooltip termId="hrv">HRV</TermTooltip>
              </span>
              <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                {data.hrvMs != null ? `${data.hrvMs} ms` : '—'}
                {data.hrvZ != null && (
                  <span className="text-[11px] font-normal text-zinc-400 ml-1">
                    (
                    <TermTooltip termId="z_score">
                      z {data.hrvZ >= 0 ? `+${data.hrvZ}` : data.hrvZ}
                    </TermTooltip>
                    )
                  </span>
                )}
              </p>
            </div>
            <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 px-3 py-2">
              <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                <TermTooltip termId="rhr">{t('health.colRhr')}</TermTooltip>
              </span>
              <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                {data.restingHrBpm != null ? `${data.restingHrBpm} bpm` : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 px-3 py-2">
              <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                {t('coach.pre.sleepLabel')}
              </span>
              <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">{sleepLabel}</p>
            </div>
          </>
        )}
        <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 px-3 py-2">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">
            <TermTooltip termId="acwr">ACWR</TermTooltip> {t('coach.pre.loadWord')}
          </span>
          <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
            {data.acwr != null ? data.acwr.toFixed(2) : '—'}
          </p>
        </div>
      </div>

      {healthModuleEnabled && (
        <NocturnalMetricsStrip
          respiratoryRateBrpm={data.respiratoryRateBrpm}
          respiratoryRateZ={data.respiratoryRateZ}
          skinTempDeviationC={data.skinTempDeviationC}
          spo2AvgPct={data.spo2AvgPct}
        />
      )}

      {((data.discomfortAlerts && data.discomfortAlerts.length > 0) || data.carriedOverFromYesterday) && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 space-y-1 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-rose-200">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>{t('coach.pre.discomfortTitle')}</span>
            </div>
            {data.carriedOverFromYesterday && (
              <button
                type="button"
                disabled={dismissCarryoverMut.isPending}
                onClick={() => dismissCarryoverMut.mutate()}
                className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-zinc-950/70 hover:bg-zinc-900 border border-rose-500/40 text-rose-100 text-[11px] font-medium cursor-pointer disabled:opacity-50"
              >
                {t('coach.pre.dismissCarryoverBtn')}
              </button>
            )}
          </div>
          {data.discomfortAlerts && data.discomfortAlerts.length > 0 && (
            <ul className="space-y-0.5 text-[11px] text-rose-100/90">
              {data.discomfortAlerts.map((a) => (
                <li key={a.zone}>
                  <strong>
                    {getDiscomfortZoneLabel(a.zone, locale)} ({a.severity}/3)
                  </strong>
                  {a.affectsSelectedRoutine ? ` · ${t('coach.pre.affectsSession')}` : ''}:{' '}
                  {a.recommendation}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {data.deloadSuggestion && !isClimbingSelected && matchedRoutine && (
        <div className="rounded-xl bg-cyan-950/35 border border-cyan-500/35 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs">
          <div className="space-y-1 min-w-0">
            <p className="font-semibold text-cyan-200">
              {data.deloadSuggestion.level === 'recommended'
                ? t('coach.pre.deloadRecommendedTitle')
                : t('coach.pre.deloadConsiderTitle')}
            </p>
            <ul className="space-y-0.5 text-[11px] text-cyan-100/85 leading-snug">
              {data.deloadSuggestion.reasons.map((reason, idx) => (
                <li key={idx}>• {reason}</li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            onClick={() => onStartRoutine(matchedRoutine, data.exerciseTargets, data, { deload: true })}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/45 text-cyan-100 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            {t('coach.pre.startDeloadBtn')}
          </button>
        </div>
      )}

      {data.recommendedRoutine && !isClimbingSelected && (
        <div className="space-y-2">
          <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-start gap-2 min-w-0">
              <Activity className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span className="text-zinc-300 leading-relaxed">
                <strong className="text-zinc-100">
                  {data.recommendedRoutine.mode === 'fixed_sequence'
                    ? data.recommendedRoutine.recoveredSkipped
                      ? t('coach.pre.fixedCyclePending')
                      : t('coach.pre.fixedCycle')
                    : t('coach.pre.recommendedRotation')}
                </strong>{' '}
                {data.recommendedRoutine.name} — {data.recommendedRoutine.reason}
              </span>
            </div>
          </div>
          {data.recommendedRoutine.warning && (() => {
            const alt = data.recommendedRoutine.alternativeRoutine;
            const altSelected = Boolean(
              alt && selection.kind === 'routine' && selection.routineId === alt.id
            );
            return (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span className="text-amber-100/90 leading-relaxed">
                    {altSelected && alt
                      ? t('coach.pre.switchedToday', {
                          alt: alt.name,
                          pct: alt.avgFreshnessPct,
                          orig: data.recommendedRoutine.name,
                        })
                      : data.recommendedRoutine.warning}
                  </span>
                </div>
                {alt && !altSelected && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelection({
                        kind: 'routine',
                        routineId: alt.id,
                      })
                    }
                    className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    {t('coach.pre.switchToday', { name: alt.name })}
                  </button>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Frescura muscular */}
      {(() => {
        const hasNonFresh = data.muscleFreshness.some((m) => m.freshnessPct < 85);
        const freshCount = data.muscleFreshness.filter((m) => m.freshnessPct >= 85).length;
        const canFoldFresh = hasNonFresh && freshCount > 0;
        const visibleMuscles =
          canFoldFresh && !showAllFresh
            ? data.muscleFreshness.filter((m) => m.freshnessPct < 85)
            : data.muscleFreshness;
        return (
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-zinc-400">
              <TermTooltip termId="muscle_freshness">{t('coach.pre.muscleFreshness')}</TermTooltip>{' '}
              {t('coach.pre.muscleFreshnessHint')}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {visibleMuscles.map((m) => {
                const cls =
                  m.status === 'fresh'
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                    : m.status === 'recovering'
                      ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                      : 'bg-rose-500/10 text-rose-300 border-rose-500/25';
                return (
                  <span
                    key={m.muscleGroup}
                    title={`${t('coach.pre.effectiveSets7d', { count: m.effectiveSets7d })}${
                      m.lastTrainedDateIso
                        ? ` · ${t('coach.pre.lastTrained', { date: m.lastTrainedDateIso })}`
                        : ''
                    }`}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] tabular-nums ${cls}`}
                  >
                    <span>{getMuscleGroupLabel(m.muscleGroup as Parameters<typeof getMuscleGroupLabel>[0], locale)}</span>
                    <span className="font-semibold">{m.freshnessPct}%</span>
                    {m.recentSecondaryFromClimbing && (
                      <Mountain
                        className="w-3 h-3 text-cyan-300"
                        aria-label={t('coach.pre.climbingOverlap48h')}
                      />
                    )}
                  </span>
                );
              })}
              {canFoldFresh && (
                <button
                  type="button"
                  aria-expanded={showAllFresh}
                  onClick={() => setShowAllFresh((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-zinc-700/80 bg-zinc-900/70 hover:bg-zinc-800 text-[11px] font-medium text-emerald-300 cursor-pointer transition-colors"
                >
                  {showAllFresh
                    ? t('coach.pre.hideFresh')
                    : t('coach.pre.moreFresh', { n: freshCount })}
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Reglas activas del Playbook */}
      {data.activePlaybookRules.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="inline-flex items-center gap-1 text-[11px] text-violet-300 font-medium mr-1">
            <BookOpen className="w-3.5 h-3.5" />
            <span>
              <TermTooltip termId="playbook">Playbook</TermTooltip> {t('coach.pre.playbookActive')}:
            </span>
          </span>
          {data.activePlaybookRules.map((rule) => (
            <span
              key={rule.id}
              title={rule.statement}
              className="text-[11px] px-2 py-0.5 rounded-full bg-violet-500/10 border border-violet-500/25 text-violet-200"
            >
              {rule.title}
            </span>
          ))}
        </div>
      )}

      <PreWorkoutTargetsAndAdvice
        data={data}
        isClimbingSelected={isClimbingSelected}
        targetRoutineName={targetRoutineMeta?.name ?? t('coach.pre.theRoutine')}
        showTargets={showTargets}
        onToggleTargets={() => setShowTargets((v) => !v)}
        isGenerating={generateMut.isPending}
        onGenerateAi={(forceRefresh) =>
          generateMut.mutate({
            forceRefresh,
            keySuffix: queryKeySuffix,
            selection,
            fallbackRoutineId: briefingQ.data?.selectedRoutine?.id ?? null,
            previousRunId: briefingQ.data?.llmRunId ?? null,
            queryPath,
          })
        }
      />

      <RoutinePreviewModal
        routine={matchedRoutine}
        open={showRoutinePreview && Boolean(matchedRoutine)}
        onClose={() => setShowRoutinePreview(false)}
        exerciseTargets={data.exerciseTargets}
        onStartRoutine={(rt) => onStartRoutine(rt, data.exerciseTargets, data)}
      />
    </section>
  );
}
