import { formatNumber } from '../../lib/format.js';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Loader2, MapPin, Moon, RefreshCw, Route, Sparkles, TrendingUp, X } from 'lucide-react';
import type {
  CoachPostWorkoutDebriefDTO,
  WorkoutPerceivedDifficulty,
} from '../../../shared/types.js';
import { apiFetch, isOfflineOrTransientNetworkError } from '../../lib/api.js';
import { useI18n } from '../../i18n/index.js';
import { invalidateSwApiDataCache, pollForRecoveredResult } from '../../lib/coach-recovery.js';
import { formatPace } from '../../lib/fitness-constants.js';
import type { GlossaryTermId } from '../../lib/glossary.js';
import { WorkoutHrZonesBar } from '../fitness/WorkoutRouteAndTelemetryPanel.js';
import { WorkoutPerceivedDifficultyChips } from '../fitness/sessions/WorkoutPerceivedDifficultyChips.js';
import { InlineMarkdown } from '../InlineMarkdown.js';
import { TermTooltip } from '../TermTooltip.js';
import { useToast } from '../Toast.js';
import { ModalDialog } from '../ModalDialog.js';

interface PostWorkoutDebriefModalProps {
  workoutId: number | null;
  onClose: () => void;
}

const DROP_CLS: Record<'low' | 'moderate' | 'high', string> = {
  low: 'text-emerald-300',
  moderate: 'text-amber-300',
  high: 'text-rose-300',
};

export function PostWorkoutDebriefModal({ workoutId, onClose }: PostWorkoutDebriefModalProps) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();

  const debriefQ = useQuery({
    queryKey: ['coach-post-workout', workoutId, locale],
    enabled: workoutId != null,
    queryFn: () => apiFetch<CoachPostWorkoutDebriefDTO>(`/api/health-coach/post-workout/${workoutId}`),
  });

  const generateMut = useMutation({
    mutationFn: async (vars: { forceRefresh: boolean; previousRunId: number | null }) => {
      try {
        return await apiFetch<CoachPostWorkoutDebriefDTO>(
          `/api/health-coach/post-workout/${workoutId}/generate`,
          {
            method: 'POST',
            body: JSON.stringify({ forceRefresh: vars.forceRefresh }),
          }
        );
      } catch (err) {
        if (!isOfflineOrTransientNetworkError(err)) {
          throw err;
        }
        const recovered = await pollForRecoveredResult({
          fetchFresh: () =>
            apiFetch<CoachPostWorkoutDebriefDTO>(`/api/health-coach/post-workout/${workoutId}`, {
              headers: { 'X-Petao-Bypass-Sw': '1' },
            }),
          isRecovered: (fresh) =>
            Boolean(fresh.llmDebrief) && fresh.llmRunId !== vars.previousRunId,
        });
        if (recovered) {
          return recovered;
        }
        throw new Error(t('coach.pre.connectionLost'));
      }
    },
    onSuccess: (updated) => {
      qc.setQueryData(['coach-post-workout', workoutId, locale], updated);
      invalidateSwApiDataCache();
      toast.success(t('coach.post.aiGenerated'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.post.aiError'));
    },
  });

  const updateDifficultyMut = useMutation({
    mutationFn: (perceivedDifficulty: WorkoutPerceivedDifficulty | null) =>
      apiFetch(`/api/fitness/workouts/${workoutId}`, {
        method: 'PATCH',
        body: JSON.stringify({ perceivedDifficulty }),
      }),
    onSuccess: (_, perceivedDifficulty) => {
      qc.setQueryData<CoachPostWorkoutDebriefDTO | undefined>(
        ['coach-post-workout', workoutId, locale],
        (prev) => (prev ? { ...prev, perceivedDifficulty } : prev)
      );
      void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
      void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : t('coach.post.difficultyError')),
  });

  if (workoutId == null) return null;

  const data = debriefQ.data;

  return (
    <ModalDialog
      open={workoutId != null}
      onClose={onClose}
      ariaLabel={t('coach.post.title')}
      mobilePlacement="bottom"
      closeOnBackdropClick
      dialogClassName="sm:max-w-xl"
      panelClassName="w-full max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-zinc-900 border border-zinc-800 p-4 sm:p-5 space-y-4 shadow-2xl"
    >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-violet-400 font-semibold">
              {t('coach.post.title')}
            </p>
            <h3 className="text-base font-bold text-zinc-100 mt-0.5 flex flex-wrap items-center gap-2">
              <span>{data ? data.workoutName : t('coach.post.loading')}</span>
              {data?.isDeload && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-200 border border-cyan-500/35">
                  {t('coach.post.deloadBadge')}
                </span>
              )}
            </h3>
            {data && (
              <p className="text-xs text-zinc-400 tabular-nums">
                {data.activityKind === 'indoor_climbing' || data.climbingSummary
                  ? `${data.dateIso} · ${data.durationMinutes} min · ${data.climbingSummary?.completedRoutes ?? 0}/${data.climbingSummary?.totalRoutes ?? 0} ${t('coach.post.routesWord')}${data.climbingSummary?.bestGradeLabel ? ` · ${t('coach.post.maxShort')} ${data.climbingSummary.bestGradeLabel}` : ''}`
                  : data.cardioSummary && data.totalSets === 0
                    ? `${data.dateIso} · ${data.durationMinutes} min${data.cardioSummary.distanceMeters != null && data.cardioSummary.distanceMeters > 0 ? ` · ${(data.cardioSummary.distanceMeters / 1000).toFixed(2)} km` : ''}${data.cardioSummary.paceSecPerKm != null ? ` · ${formatPace(data.cardioSummary.paceSecPerKm)}` : ''}`
                    : `${data.dateIso} · ${data.durationMinutes} min · ${data.totalSets} ${t('coach.post.setsWord')} · ${formatNumber(data.totalVolumeKg)} kg`}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
            aria-label={t('coach.post.closeAria')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {debriefQ.isLoading && (
          <div className="py-8 flex items-center justify-center text-xs text-zinc-400 gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>{t('coach.post.calculating')}</span>
          </div>
        )}

        {debriefQ.isError && (
          <p className="text-xs text-rose-400 py-4">
            {t('coach.post.loadError')}
          </p>
        )}

        {data && (
          <>
            <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 px-3 py-2.5">
              <WorkoutPerceivedDifficultyChips
                compact
                value={data.perceivedDifficulty ?? null}
                disabled={updateDifficultyMut.isPending}
                onChange={(next) => updateDifficultyMut.mutate(next)}
              />
            </div>

            {/* KPIs */}
            {data.activityKind === 'indoor_climbing' || data.climbingSummary ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">
                      <TermTooltip termId="session_load">{t('coach.post.sessionLoad')}</TermTooltip>
                    </span>
                    <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                      {data.sessionLoadScore} pts
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">
                      {t('coach.post.routesSent')}
                    </span>
                    <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                      {data.climbingSummary?.completedRoutes ?? 0}/
                      {data.climbingSummary?.totalRoutes ?? 0}
                      {data.climbingSummary?.routesVsAvgPct != null
                        ? ` (${data.climbingSummary.routesVsAvgPct >= 0 ? '+' : ''}${data.climbingSummary.routesVsAvgPct}%)`
                        : ''}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">
                      {t('coach.post.maxGrade')}
                    </span>
                    <p className="font-semibold text-amber-300 tabular-nums mt-0.5 truncate">
                      {data.climbingSummary?.bestGradeLabel ?? '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">
                      <TermTooltip termId="climbing_flash">{t('coach.post.flashOnsight')}</TermTooltip>
                    </span>
                    <p className="font-semibold text-emerald-300 tabular-nums mt-0.5">
                      {data.climbingSummary?.flashCount ?? 0} ({data.climbingSummary?.totalAttempts ?? 0} {t('coach.post.attShort')})
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">
                      <TermTooltip termId="acwr">ACWR</TermTooltip> {t('coach.post.afterSession')}
                    </span>
                    <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                      {data.acwrAfter != null ? data.acwrAfter.toFixed(2) : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">
                      <TermTooltip termId="pr">PRs</TermTooltip> {t('coach.post.achieved')}
                    </span>
                    <p className="font-semibold text-amber-300 tabular-nums mt-0.5 inline-flex items-center gap-1">
                      <Award className="w-3.5 h-3.5" />
                      <span>{data.prCount}</span>
                    </p>
                  </div>
                </div>

                {data.climbingSummary && data.climbingSummary.routesBreakdown.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {data.climbingSummary.routesBreakdown.map((lbl, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300"
                      >
                        #{idx + 1} {lbl}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : data.cardioSummary && data.totalSets === 0 ? (
              <div className="space-y-2.5">
                {data.cardioSummary.routePlaceLabel && (
                  <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-500/30 text-[11px] font-medium text-sky-200">
                    <MapPin className="w-3 h-3" />
                    <span>{data.cardioSummary.routePlaceLabel}</span>
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">
                      <TermTooltip termId="aerobic_load">{t('coach.post.aerobicLoad')}</TermTooltip>
                    </span>
                    <p className="font-semibold text-sky-300 tabular-nums mt-0.5">
                      {data.cardioSummary.aerobicLoadScore} pts
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">{t('coach.post.distance')}</span>
                    <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                      {data.cardioSummary.distanceMeters != null && data.cardioSummary.distanceMeters > 0
                        ? `${(data.cardioSummary.distanceMeters / 1000).toFixed(2)} km`
                        : '—'}
                      {data.cardioSummary.distanceVsAvg90dPct != null && (
                        <span className="text-[10px] text-zinc-400 font-normal ml-1">
                          ({data.cardioSummary.distanceVsAvg90dPct >= 0 ? '+' : ''}
                          {data.cardioSummary.distanceVsAvg90dPct}%)
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">{t('coach.post.avgPace')}</span>
                    <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                      {data.cardioSummary.paceSecPerKm != null
                        ? formatPace(data.cardioSummary.paceSecPerKm)
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">{t('coach.post.hrAvgMax')}</span>
                    <p className="font-semibold text-rose-300 tabular-nums mt-0.5">
                      {data.cardioSummary.avgHrBpm != null ? `${data.cardioSummary.avgHrBpm} bpm` : '—'}
                      {data.cardioSummary.maxHrBpm != null && (
                        <span className="text-[10px] text-zinc-400 font-normal ml-1">
                          / {data.cardioSummary.maxHrBpm}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">
                      <TermTooltip termId="elevation_gain">{t('coach.post.elevation')}</TermTooltip> /{' '}
                      <TermTooltip termId="cadence_spm">{t('coach.post.cadence')}</TermTooltip>
                    </span>
                    <p className="font-semibold text-amber-300 tabular-nums mt-0.5">
                      {data.cardioSummary.elevationGainMeters != null
                        ? `+${data.cardioSummary.elevationGainMeters} m`
                        : '—'}
                      {data.cardioSummary.cadenceAvgSpm != null && (
                        <span className="text-[10px] text-zinc-300 font-normal ml-1">
                          · {data.cardioSummary.cadenceAvgSpm} spm
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <span className="text-[10px] text-zinc-500 uppercase">
                      <TermTooltip termId="cardiac_drift">{t('coach.post.cardiacDrift')}</TermTooltip>
                    </span>
                    <p
                      className={`font-semibold tabular-nums mt-0.5 ${
                        data.cardioSummary.cardiacDriftPct == null
                          ? 'text-zinc-100'
                          : data.cardioSummary.cardiacDriftPct <= 5
                            ? 'text-emerald-300'
                            : data.cardioSummary.cardiacDriftPct <= 10
                              ? 'text-amber-300'
                              : 'text-rose-300'
                      }`}
                    >
                      {data.cardioSummary.cardiacDriftPct != null
                        ? `${data.cardioSummary.cardiacDriftPct > 0 ? `+${data.cardioSummary.cardiacDriftPct}` : data.cardioSummary.cardiacDriftPct}%`
                        : '—'}
                    </p>
                  </div>
                </div>
                {data.cardioSummary.hrZones && (
                  <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                    <WorkoutHrZonesBar hrZones={data.cardioSummary.hrZones} />
                  </div>
                )}
                {workoutId != null && (
                  <div className="flex justify-end">
                    <Link
                      to={`/routes?workout=${workoutId}`}
                      onClick={onClose}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/35 text-xs font-medium text-teal-200"
                    >
                      <Route className="w-3.5 h-3.5 text-teal-400" />
                      <span>{t('coach.post.openInRoutes')}</span>
                    </Link>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                  <span className="text-[10px] text-zinc-500 uppercase">
                    <TermTooltip termId="session_load">{t('coach.post.sessionLoad')}</TermTooltip>
                  </span>
                  <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                    {data.sessionLoadScore} pts
                  </p>
                </div>
                <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                  <span className="text-[10px] text-zinc-500 uppercase">
                    {t('coach.post.volumeVsAvg')}
                  </span>
                  <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                    {data.volumeVsRoutineAvgPct != null
                      ? `${data.volumeVsRoutineAvgPct >= 0 ? '+' : ''}${data.volumeVsRoutineAvgPct}%`
                      : t('coach.post.initialBaseline')}
                  </p>
                </div>
                <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                  <span className="text-[10px] text-zinc-500 uppercase">
                    <TermTooltip termId="intra_set_fatigue">{t('coach.post.intraSetFatigue')}</TermTooltip>
                  </span>
                  <p className="font-semibold tabular-nums mt-0.5">
                    {data.intraSetFatigueDropPct != null && data.intraSetDropClass ? (
                      <span className={DROP_CLS[data.intraSetDropClass]}>
                        {data.intraSetFatigueDropPct}% (
                        {data.intraSetDropClass === 'low'
                          ? t('coach.post.dropLow')
                          : data.intraSetDropClass === 'moderate'
                            ? t('coach.post.dropMod')
                            : t('coach.post.dropHigh')}
                        )
                      </span>
                    ) : (
                      <span className="text-zinc-400">—</span>
                    )}
                  </p>
                </div>
                <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                  <span className="text-[10px] text-zinc-500 uppercase">
                    <TermTooltip termId="rir">RIR</TermTooltip> {t('coach.post.avgWord')}
                  </span>
                  <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                    {data.avgRir != null ? data.avgRir : '—'}
                  </p>
                </div>
                <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                  <span className="text-[10px] text-zinc-500 uppercase">
                    <TermTooltip termId="acwr">ACWR</TermTooltip> {t('coach.post.afterSession')}
                  </span>
                  <p className="font-semibold text-zinc-100 tabular-nums mt-0.5">
                    {data.acwrAfter != null ? data.acwrAfter.toFixed(2) : '—'}
                  </p>
                </div>
                <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
                  <span className="text-[10px] text-zinc-500 uppercase">
                    <TermTooltip termId="pr">PRs</TermTooltip> {t('coach.post.achieved')}
                  </span>
                  <p className="font-semibold text-amber-300 tabular-nums mt-0.5 inline-flex items-center gap-1">
                    <Award className="w-3.5 h-3.5" />
                    <span>{data.prCount}</span>
                  </p>
                </div>
              </div>
            )}

            {/* Subidas de e1RM */}
            {data.estimated1RmGains.length > 0 && (
              <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/20 p-3 space-y-1.5">
                <p className="text-xs font-semibold text-emerald-300 inline-flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>
                    {t('coach.post.e1rmProgressPrefix')}{' '}
                    <TermTooltip termId="e1rm">{t('coach.post.e1rmTerm')}</TermTooltip>
                  </span>
                </p>
                <div className="space-y-1">
                  {data.estimated1RmGains.map((g) => (
                    <div
                      key={g.exerciseId}
                      className="flex items-center justify-between text-xs tabular-nums"
                    >
                      <span className="text-zinc-200">{g.exerciseName}</span>
                      <span className="text-emerald-300 font-semibold">
                        {g.previousBest1RmKg} → {g.current1RmKg} kg (+{g.deltaKg} kg · +{g.deltaPct}%)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Recomendación de sueño */}
            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-3 flex items-start gap-2.5 text-xs">
              <Moon className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-zinc-200">{t('coach.post.recoveryNext')}</p>
                <p className="text-zinc-400 mt-0.5 leading-relaxed">
                  {data.nextSessionSleepRecommendation}
                </p>
              </div>
            </div>

            {/* Debrief IA opcional */}
            <div className="pt-2 border-t border-zinc-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-violet-300 inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{t('coach.post.title')}</span>
                  {data.llmDebrief && data.llmModel && (
                    <span className="text-[10px] text-zinc-500 font-normal">
                      · {data.llmModel}
                      {data.llmCached ? ' (cache)' : ''}
                    </span>
                  )}
                </span>

                <div className="flex items-center gap-1.5">
                  {data.llmDebrief && (data.llmLocale ?? 'es') !== locale && (
                    <button
                      type="button"
                      disabled={generateMut.isPending}
                      onClick={() =>
                        generateMut.mutate({
                          forceRefresh: true,
                          previousRunId: data.llmRunId ?? null,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] font-medium cursor-pointer disabled:opacity-50"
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
                        forceRefresh: Boolean(data.llmDebrief),
                        previousRunId: data.llmRunId ?? null,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-violet-200 text-xs font-medium cursor-pointer disabled:opacity-50"
                  >
                    {generateMut.isPending ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : data.llmDebrief ? (
                      <RefreshCw className="w-3.5 h-3.5" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {generateMut.isPending
                        ? t('coach.live.thinking')
                        : data.llmDebrief
                          ? t('coach.post.regenerateAi')
                          : t('coach.post.generateAi')}
                    </span>
                  </button>
                </div>
              </div>

              {data.llmDebrief && (() => {
                const seenTerms = new Set<GlossaryTermId>();
                return (
                  <div className="rounded-xl bg-violet-500/5 border border-violet-500/20 p-3 space-y-2 text-xs">
                    <p className="font-semibold text-zinc-100">
                      <InlineMarkdown
                        text={data.llmDebrief.headline}
                        annotateGlossary
                        seenTerms={seenTerms}
                      />
                    </p>
                    <p className="text-zinc-300 leading-relaxed">
                      <InlineMarkdown
                        text={data.llmDebrief.summary}
                        annotateGlossary
                        seenTerms={seenTerms}
                        strongClassName="font-bold text-zinc-100"
                      />
                    </p>
                    {data.llmDebrief.highlights.length > 0 && (
                      <ul className="space-y-1 text-emerald-200/90 list-disc list-inside">
                        {data.llmDebrief.highlights.map((h, i) => (
                          <li key={i}>
                            <InlineMarkdown
                              text={h}
                              annotateGlossary
                              seenTerms={seenTerms}
                              strongClassName="font-bold text-emerald-100"
                            />
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="text-violet-200">
                      <strong>{t('coach.post.nextTimeFocus')}:</strong>{' '}
                      <InlineMarkdown
                        text={data.llmDebrief.nextTimeFocus}
                        annotateGlossary
                        seenTerms={seenTerms}
                        strongClassName="font-bold text-violet-100"
                      />
                    </p>
                  </div>
                );
              })()}
            </div>
          </>
        )}
      </ModalDialog>
  );
}
