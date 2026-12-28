import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Dumbbell,
  Eye,
  Loader2,
  Mountain,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { CLIMBING_LEVEL_BY_ID } from '../../../shared/climbing.js';
import type {
  CoachExerciseTargetDTO,
  CoachPreWorkoutBriefingDTO,
  CoachPreWorkoutLlmAdviceDTO,
  CoachReadinessTrafficLight,
  FitnessRoutineDTO,
  SettingsDTO,
} from '../../../shared/types.js';
import type { DraftTacticalBriefing } from '../../lib/active-workout.js';
import { apiFetch, isOfflineOrTransientNetworkError } from '../../lib/api.js';
import { useI18n } from '../../i18n/index.js';
import { resolveHealthModuleEnabled, useSettings } from '../../lib/useSettings.js';
import { invalidateSwApiDataCache, pollForRecoveredResult } from '../../lib/coach-recovery.js';
import type { GlossaryTermId } from '../../lib/glossary.js';
import { InlineMarkdown } from '../InlineMarkdown.js';
import { RoutinePreviewModal } from '../fitness/routines/RoutinePreviewModal.js';
import { NocturnalMetricsStrip } from './NocturnalMetricsStrip.js';
import { TermTooltip } from '../TermTooltip.js';
import { useToast } from '../Toast.js';

interface PreWorkoutBriefingCardProps {
  routines: FitnessRoutineDTO[];
  onStartRoutine: (
    routine: FitnessRoutineDTO,
    targets?: CoachExerciseTargetDTO[],
    briefing?: CoachPreWorkoutBriefingDTO
  ) => void;
  onStartClimbing: (briefing?: CoachPreWorkoutBriefingDTO) => void;
}

type BriefingSelection =
  | { kind: 'auto' }
  | { kind: 'routine'; routineId: number }
  | { kind: 'climbing' };

const TRAFFIC_UI: Record<
  CoachReadinessTrafficLight,
  { label: string; badgeClass: string; borderClass: string; Icon: typeof CheckCircle2 }
> = {
  green: {
    label: 'Listo para progresar',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    borderClass: 'border-emerald-500/25',
    Icon: CheckCircle2,
  },
  amber: {
    label: 'Precaución / RIR controlado',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    borderClass: 'border-amber-500/25',
    Icon: AlertTriangle,
  },
  red: {
    label: 'Descarga sugerida',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    borderClass: 'border-rose-500/30',
    Icon: ShieldAlert,
  },
};

const ACTION_BADGE: Record<string, { label: string; cls: string }> = {
  push: { label: 'Subir', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  hold: { label: 'Consolidar', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  deload: { label: 'Descarga', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  new: { label: 'Nuevo', cls: 'bg-zinc-800 text-zinc-300 border-zinc-700' },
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
    queryKey: ['coach-pre-workout', queryKeySuffix],
    queryFn: () => apiFetch<CoachPreWorkoutBriefingDTO>(queryPath),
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
        throw new Error(
          'Se perdió la conexión esperando a la IA. Si el servidor termina, aparecerá al recargar.'
        );
      }
    },
    onSuccess: (updated, vars) => {
      qc.setQueryData(['coach-pre-workout', vars.keySuffix], updated);
      invalidateSwApiDataCache();
      toast.success('Briefing pre-entreno listo');
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'No se pudo generar el análisis IA');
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
              <span>{ui.label}</span>
            </span>
            <span className="text-[11px] text-zinc-500 whitespace-nowrap">
              Briefing de hoy ({data.dateIso})
            </span>
          </div>
          <p className="text-xs text-zinc-300 leading-relaxed">{data.trafficReason}</p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto sm:shrink-0">
          {routines.length >= 1 && (
            <div className="relative flex-1 min-w-[140px] sm:flex-none sm:min-w-0">
              <select
                aria-label="Sesión o rutina para briefing"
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
                      ? ' (Toca hoy)'
                      : ' (Recomendada)'
                    : isAlt
                      ? ' (Alternativa fresca)'
                      : '';
                  return (
                    <option key={rt.id} value={rt.id}>
                      {rt.name}
                      {suffix}
                    </option>
                  );
                })}
                <option value="climbing">Escalada indoor</option>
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
              title={`Ver ejercicios de ${matchedRoutine.name}`}
              aria-label={`Ver ejercicios de ${matchedRoutine.name}`}
              className="inline-flex items-center justify-center gap-1.5 h-10 sm:h-9 px-3 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              <Eye className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>Ver rutina</span>
            </button>
          )}

          {showClimbingAction ? (
            <button
              type="button"
              onClick={() => onStartClimbing(data)}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 h-10 sm:h-9 px-3.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Mountain className="w-3.5 h-3.5 shrink-0" />
              <span>Empezar Escalada</span>
            </button>
          ) : (
            matchedRoutine && (
              <button
                type="button"
                onClick={() => onStartRoutine(matchedRoutine, data.exerciseTargets, data)}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 h-10 sm:h-9 px-3.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>Empezar {matchedRoutine.name}</span>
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
                <TermTooltip termId="rhr">FC reposo</TermTooltip>
              </span>
              <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                {data.restingHrBpm != null ? `${data.restingHrBpm} bpm` : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 px-3 py-2">
              <span className="text-[10px] uppercase tracking-wider text-zinc-500">Sueño</span>
              <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">{sleepLabel}</p>
            </div>
          </>
        )}
        <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 px-3 py-2">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">
            <TermTooltip termId="acwr">ACWR</TermTooltip> carga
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

      {data.discomfortAlerts && data.discomfortAlerts.length > 0 && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 space-y-1 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-rose-200">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span>Molestias activas detectadas en tu check-in</span>
          </div>
          <ul className="space-y-0.5 text-[11px] text-rose-100/90">
            {data.discomfortAlerts.map((a) => (
              <li key={a.zone}>
                <strong>
                  {a.label} ({a.severity}/3)
                </strong>
                {a.affectsSelectedRoutine ? ' · Afecta a la sesión' : ''}: {a.recommendation}
              </li>
            ))}
          </ul>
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
                      ? 'Ciclo fijo · pendiente:'
                      : 'Ciclo fijo:'
                    : 'Rotación recomendada:'}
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
                      ? `Has cambiado hoy a ${alt.name} (${alt.avgFreshnessPct}% fresco). ${data.recommendedRoutine.name} quedará pendiente en el ciclo.`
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
                    Cambiar hoy a {alt.name}
                  </button>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Frescura muscular */}
      <div className="space-y-1.5">
        <p className="text-[11px] font-medium text-zinc-400">
          <TermTooltip termId="muscle_freshness">Frescura muscular</TermTooltip> (primarios ×1 + secundarios ×0.5 + escalada 48h)
        </p>
        <div className="flex flex-wrap gap-1.5">
          {data.muscleFreshness.map((m) => {
            const cls =
              m.status === 'fresh'
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                : m.status === 'recovering'
                  ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                  : 'bg-rose-500/10 text-rose-300 border-rose-500/25';
            return (
              <span
                key={m.muscleGroup}
                title={`${m.effectiveSets7d} series efectivas 7d${m.lastTrainedDateIso ? ` · Último: ${m.lastTrainedDateIso}` : ''}`}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] tabular-nums ${cls}`}
              >
                <span>{m.label}</span>
                <span className="font-semibold">{m.freshnessPct}%</span>
                {m.recentSecondaryFromClimbing && (
                  <Mountain className="w-3 h-3 text-cyan-300" aria-label="Solape escalada 48h" />
                )}
              </span>
            );
          })}
        </div>
      </div>

      {/* Reglas activas del Playbook */}
      {data.activePlaybookRules.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="inline-flex items-center gap-1 text-[11px] text-violet-300 font-medium mr-1">
            <BookOpen className="w-3.5 h-3.5" />
            <span>
              <TermTooltip termId="playbook">Playbook</TermTooltip> activo:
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

      {/* Objetivos por ejercicio / Plan sugerido de escalada (colapsable) */}
      {isClimbingSelected && data.climbingContext ? (
        <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80">
          <button
            type="button"
            onClick={() => setShowTargets((v) => !v)}
            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-zinc-200 cursor-pointer"
          >
            <span className="inline-flex flex-wrap items-center gap-1.5 min-w-0 text-left">
              <Mountain className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                Plan sugerido para Escalada indoor · frescura{' '}
                {data.climbingContext.climbingMusclesFreshnessPct}%
              </span>
              {(() => {
                const badge =
                  ACTION_BADGE[data.climbingContext.progressionAction] ?? ACTION_BADGE.hold!;
                return (
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border tabular-nums ${badge.cls}`}
                  >
                    {badge.label} · {data.climbingContext.recommendedMinRoutes}-
                    {data.climbingContext.recommendedMaxRoutes} rutas
                  </span>
                );
              })()}
            </span>
            {showTargets ? (
              <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
            )}
          </button>

          {showTargets && (
            <div className="px-3.5 pb-3 pt-2 border-t border-zinc-800/70 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/10 border border-sky-500/25 text-sky-200">
                  <span className="text-sky-300 font-medium">Calent.:</span>
                  {data.climbingContext.warmupColors.map((c) => (
                    <span key={c} className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-full border border-white/25"
                        style={{ backgroundColor: CLIMBING_LEVEL_BY_ID[c].hex }}
                      />
                      <span>{CLIMBING_LEVEL_BY_ID[c].colorEs}</span>
                    </span>
                  ))}
                </span>

                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-200">
                  <span className="text-amber-300 font-medium">Bloque:</span>
                  {data.climbingContext.workingColors.map((c) => (
                    <span key={c} className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-full border border-white/25"
                        style={{ backgroundColor: CLIMBING_LEVEL_BY_ID[c].hex }}
                      />
                      <span>{CLIMBING_LEVEL_BY_ID[c].colorEs}</span>
                    </span>
                  ))}
                </span>

                {data.climbingContext.projectColors.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-500/10 border border-violet-500/25 text-violet-200">
                    <span className="text-violet-300 font-medium">Proyecto:</span>
                    {data.climbingContext.projectColors.map((c) => (
                      <span key={c} className="inline-flex items-center gap-1">
                        <span
                          className="w-2 h-2 rounded-full border border-white/25"
                          style={{ backgroundColor: CLIMBING_LEVEL_BY_ID[c].hex }}
                        />
                        <span>{CLIMBING_LEVEL_BY_ID[c].colorEs}</span>
                      </span>
                    ))}
                  </span>
                )}

                <span className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-300 tabular-nums">
                  Máx. {data.climbingContext.recommendedMaxAttempts} int./bloque
                </span>
              </div>

              <p className="text-zinc-200 leading-relaxed">{data.climbingContext.guidance}</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                {data.climbingContext.lastDateIso ? (
                  <>
                    <span>
                      Última sesión:{' '}
                      <strong className="text-zinc-200">
                        {data.climbingContext.daysSinceLast === 0
                          ? 'hoy'
                          : data.climbingContext.daysSinceLast === 1
                            ? 'hace 1 día'
                            : `hace ${data.climbingContext.daysSinceLast} días`}
                      </strong>
                    </span>
                    <span>
                      Rutas:{' '}
                      <strong className="text-zinc-200">
                        {data.climbingContext.lastCompletedRoutes}/{data.climbingContext.lastTotalRoutes}
                      </strong>{' '}
                      completadas
                    </span>
                    {data.climbingContext.lastBestRouteLabel && (
                      <span>
                        Grado máx:{' '}
                        <strong className="text-amber-300">
                          {data.climbingContext.lastBestRouteLabel}
                        </strong>
                      </span>
                    )}
                    <span>
                      Últimos 14d:{' '}
                      <strong className="text-zinc-200">
                        {data.climbingContext.sessionsLast14d}{' '}
                        {data.climbingContext.sessionsLast14d === 1 ? 'sesión' : 'sesiones'}
                      </strong>
                    </span>
                  </>
                ) : (
                  <span>Sin sesiones de escalada registradas aún</span>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        data.exerciseTargets.length > 0 && (
          <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80">
            <button
              type="button"
              onClick={() => setShowTargets((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-zinc-200 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 text-left">
                <Dumbbell className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  Objetivos sugeridos para {targetRoutineMeta?.name ?? 'la rutina'} (
                  {data.exerciseTargets.length})
                </span>
              </span>
              {showTargets ? (
                <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
              )}
            </button>

            {showTargets && (
              <div className="px-3.5 pb-3 pt-1 border-t border-zinc-800/70 space-y-2">
                {data.exerciseTargets.map((t) => {
                  const badge = ACTION_BADGE[t.progressionAction] ?? ACTION_BADGE.hold!;
                  return (
                    <div
                      key={t.exerciseId}
                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 text-xs py-1.5 border-b border-zinc-900 last:border-0"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-zinc-100 truncate">{t.exerciseName}</p>
                        <p className="text-[11px] text-zinc-400">{t.rationale}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0 tabular-nums">
                        {t.lastWeightKg != null && t.lastReps != null && (
                          <span className="text-[11px] text-zinc-500">
                            Últ: {t.lastWeightKg}kg × {t.lastReps}
                          </span>
                        )}
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${badge.cls}`}>
                          <TrendingUp className="w-3 h-3 inline mr-1" />
                          {t.recommendedWeightKg != null
                            ? `${t.recommendedWeightKg}kg × ${t.recommendedReps ?? '-'}`
                            : `${t.recommendedReps ?? '-'} reps`}
                          {t.recommendedRir != null ? ` · RIR ${t.recommendedRir}` : ''}{' '}
                          ({badge.label})
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )
      )}

      {/* Consejero IA Pre-entreno (bajo demanda + cache) */}
      <div className="pt-1 border-t border-zinc-800/80 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium text-violet-300 min-w-0">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{t('coach.pre.title')}</span>
            {data.llmAdvice && data.llmModel && (
              <span className="text-[10px] text-zinc-500 font-normal">
                · {data.llmModel}
                {data.llmCached ? ' (cache)' : ''}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {data.llmAdvice && (data.llmLocale ?? 'es') !== locale && (
              <button
                type="button"
                disabled={generateMut.isPending}
                onClick={() =>
                  generateMut.mutate({
                    forceRefresh: true,
                    keySuffix: queryKeySuffix,
                    selection,
                    fallbackRoutineId: briefingQ.data?.selectedRoutine?.id ?? null,
                    previousRunId: briefingQ.data?.llmRunId ?? null,
                    queryPath,
                  })
                }
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3" />
                <span>{locale === 'en' ? t('coach.regen.toEn') : t('coach.regen.toEs')}</span>
              </button>
            )}

            <button
              type="button"
              disabled={generateMut.isPending}
              onClick={() =>
                generateMut.mutate({
                  forceRefresh: Boolean(data.llmAdvice),
                  keySuffix: queryKeySuffix,
                  selection,
                  fallbackRoutineId: briefingQ.data?.selectedRoutine?.id ?? null,
                  previousRunId: briefingQ.data?.llmRunId ?? null,
                  queryPath,
                })
              }
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-violet-200 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              {generateMut.isPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : data.llmAdvice ? (
                <RefreshCw className="w-3.5 h-3.5" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {generateMut.isPending
                  ? t('coach.live.thinking')
                  : data.llmAdvice
                    ? t('coach.pre.regenerateAi')
                    : t('coach.pre.generateAi')}
              </span>
            </button>
          </div>
        </div>

        {data.llmAdvice && <PreWorkoutLlmAdviceBox advice={data.llmAdvice} />}
      </div>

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

export function PreWorkoutLlmAdviceBox({ advice }: { advice: CoachPreWorkoutLlmAdviceDTO }) {
  const seenTerms = new Set<GlossaryTermId>();
  return (
    <div className="rounded-xl bg-violet-500/5 border border-violet-500/20 p-3 space-y-2 text-xs">
      <p className="font-semibold text-zinc-100">
        <InlineMarkdown text={advice.headline} annotateGlossary seenTerms={seenTerms} />
      </p>
      <p className="text-zinc-300 leading-relaxed">
        <InlineMarkdown
          text={advice.strategySummary}
          annotateGlossary
          seenTerms={seenTerms}
          strongClassName="font-bold text-zinc-100"
        />
      </p>
      {advice.warnings.length > 0 && (
        <ul className="space-y-1 text-amber-200/90 list-disc list-inside">
          {advice.warnings.map((w, idx) => (
            <li key={idx}>
              <InlineMarkdown
                text={w}
                annotateGlossary
                seenTerms={seenTerms}
                strongClassName="font-bold text-amber-100"
              />
            </li>
          ))}
        </ul>
      )}
      {advice.adjustments.length > 0 && (
        <ul className="space-y-1 text-emerald-200/90 list-disc list-inside">
          {advice.adjustments.map((a, idx) => (
            <li key={idx}>
              <InlineMarkdown
                text={a}
                annotateGlossary
                seenTerms={seenTerms}
                strongClassName="font-bold text-emerald-100"
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function LiveTacticalBriefingCard({
  briefing,
}: {
  briefing: DraftTacticalBriefing | null | undefined;
}) {
  const [open, setOpen] = useState(false);
  if (!briefing?.llmAdvice) return null;

  return (
    <div className="rounded-xl bg-violet-500/5 border border-violet-500/25">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs text-left cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 text-violet-200 font-medium">
          <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
          <span className="truncate">
            Lectura táctica IA · {briefing.llmAdvice.headline}
          </span>
        </span>
        {open ? (
          <ChevronUp className="w-4 h-4 text-violet-300 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-violet-300 shrink-0" />
        )}
      </button>
      {open && (
        <div className="px-3 pb-3 pt-1 border-t border-violet-500/15">
          <PreWorkoutLlmAdviceBox advice={briefing.llmAdvice} />
        </div>
      )}
    </div>
  );
}
