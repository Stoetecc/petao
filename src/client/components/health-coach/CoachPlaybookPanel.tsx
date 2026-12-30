import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  FlaskConical,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type {
  CoachHypothesisDTO,
  CoachHypothesisRuleDTO,
  CoachHypothesisStatus,
  CoachPlaybookEntryDTO,
  CoachPlaybookStatus,
  CoachRuleMetric,
  CoachRulePredicateDTO,
  DailyTagDefinitionDTO,
} from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { resolveDailyTagMeta, useDailyTagMap } from '../../lib/checkins.js';
import { getConfidenceLabelText } from '../../i18n/domain-labels.js';
import { useI18n } from '../../i18n/index.js';
import { AnnotatedText, TermTooltip } from '../TermTooltip.js';
import { useToast } from '../Toast.js';

const KNOWN_RULE_METRICS = new Set<string>([
  'steps',
  'activeMinutes',
  'activeCaloriesKcal',
  'sleepMinutes',
  'sleepDeepMinutes',
  'sleepDeepPct',
  'sleepDebt7dMinutes',
  'bedtimeShifted',
  'restingHrBpm',
  'hrvMs',
  'readinessScore',
  'acwr',
  'trainingLoad',
  'effectiveSets',
  'climbingMinutes',
  'workoutStartHour',
  'workoutAvgRir',
  'workoutPrCount',
  'cardiacEfficiency',
  'intraSetRepDropPct',
  'intraSetRirDrop',
  'hasLoadWorkout',
  'hasPreWorkout',
  'hasAfternoonPreWorkout',
  'hasClimbing',
  'hasPullWorkout',
  'perceivedEnergy',
  'perceivedStress',
  'maxDiscomfortSeverity',
  'preSleepListeningMin',
  'preSleepMusicBpm',
  'preSleepMusicEnergy',
  'preSleepMusicArousal',
  'preSleepMusicLufs',
  'preSleepCalmShare',
  'preSleepSilenceBeforeMin',
  'workoutMusicBpm',
  'workoutMusicEnergy',
]);

type TranslateFn = ReturnType<typeof useI18n>['t'];

function formatRuleMetricLabel(
  metric: CoachRuleMetric,
  tagBySlug: ReadonlyMap<string, DailyTagDefinitionDTO>,
  t: TranslateFn
): string {
  if (KNOWN_RULE_METRICS.has(metric)) {
    return t(`coach.playbook.metric.${metric}` as Parameters<TranslateFn>[0]);
  }
  if (metric.startsWith('tag:')) {
    const slug = metric.slice(4);
    const { label } = resolveDailyTagMeta(slug, tagBySlug);
    return t('coach.playbook.tagLabel', { label });
  }
  return metric;
}

function formatPredicateRef(pred: CoachRulePredicateDTO, t: TranslateFn): string {
  switch (pred.ref) {
    case 'value':
      return String(pred.value);
    case 'median':
      return t('coach.playbook.median');
    case 'goal':
      return t('coach.playbook.goal');
    case 'median_plus':
      return `${t('coach.playbook.median')}+${pred.value}`;
    case 'median_minus':
      return `${t('coach.playbook.median')}-${pred.value}`;
    case 'goal_minus':
      return `${t('coach.playbook.goal')}-${pred.value}`;
  }
}

function formatRulePredicate(
  rule: CoachHypothesisRuleDTO,
  tagBySlug: ReadonlyMap<string, DailyTagDefinitionDTO>,
  t: TranslateFn
): string {
  const condLabel = formatRuleMetricLabel(rule.condition.metric, tagBySlug, t);
  const condOp = rule.condition.op === 'eq' ? '=' : rule.condition.op;
  const condWin = rule.conditionWindowDays === 2 ? ` ${t('coach.playbook.in48h')}` : '';
  const filterStr = rule.filter
    ? ` [${t('coach.playbook.ifPrefix')} ${formatRuleMetricLabel(rule.filter.metric, tagBySlug, t)} ${rule.filter.op === 'eq' ? '=' : rule.filter.op} ${formatPredicateRef(rule.filter, t)}]`
    : '';
  const outLabel = formatRuleMetricLabel(rule.outcome.metric, tagBySlug, t);
  const lag = rule.outcome.lagDays === 0 ? t('coach.playbook.sameDay') : `+${rule.outcome.lagDays}d`;
  const dir = rule.outcome.expectedDirection === 'up' ? '↑' : '↓';
  return `${condLabel} ${condOp} ${formatPredicateRef(rule.condition, t)}${condWin}${filterStr} → ${outLabel} (${dir}, ${lag})`;
}

export function CoachPlaybookPanel() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const { tagBySlug } = useDailyTagMap();
  const [showArchived, setShowArchived] = useState(false);

  const playbookQ = useQuery({
    queryKey: ['health-coach-playbook'],
    queryFn: () => apiFetch<{ items: CoachPlaybookEntryDTO[] }>('/api/health-coach/playbook'),
  });

  const hypothesesQ = useQuery({
    queryKey: ['health-coach-hypotheses'],
    queryFn: () => apiFetch<{ items: CoachHypothesisDTO[] }>('/api/health-coach/hypotheses'),
  });

  const scientistMut = useMutation({
    mutationFn: () =>
      apiFetch<{
        evaluatedHypotheses: number;
        confirmedCount: number;
        refutedCount: number;
        promotedToPlaybook: number;
        driftedPlaybookCount: number;
      }>('/api/health-coach/scientist/run', { method: 'POST' }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['health-coach-playbook'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-hypotheses'] });
      toast.success(
        t('coach.playbook.cycleDone', {
          evaluated: res.evaluatedHypotheses,
          promoted: res.promotedToPlaybook,
          drifted: res.driftedPlaybookCount,
        })
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.playbook.cycleError'));
    },
  });

  const discoverMut = useMutation({
    mutationFn: () =>
      apiFetch<{
        discoveredCount: number;
        evaluatedHypotheses: number;
        confirmedCount: number;
        refutedCount: number;
        promotedToPlaybook: number;
        driftedPlaybookCount: number;
      }>('/api/health-coach/scientist/discover', { method: 'POST' }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['health-coach-playbook'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-hypotheses'] });
      toast.success(
        t('coach.playbook.discoverDone', {
          discovered: res.discoveredCount,
          promoted: res.promotedToPlaybook,
        })
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.playbook.discoverError'));
    },
  });

  const playbookStatusMut = useMutation({
    mutationFn: ({ id, status }: { id: number; status: CoachPlaybookStatus }) =>
      apiFetch<CoachPlaybookEntryDTO>(`/api/health-coach/playbook/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['health-coach-playbook'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.playbook.statusError'));
    },
  });

  const hypMut = useMutation({
    mutationFn: ({ id, status }: { id: number; status: CoachHypothesisStatus }) =>
      apiFetch<CoachHypothesisDTO>(`/api/health-coach/hypotheses/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['health-coach-hypotheses'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-playbook'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.playbook.hypError'));
    },
  });

  const allPlaybook = playbookQ.data?.items ?? [];
  const visiblePlaybook = allPlaybook.filter((p) =>
    showArchived ? p.status === 'archived' : p.status !== 'archived'
  );
  const archivedCount = allPlaybook.filter((p) => p.status === 'archived').length;

  const hypotheses = hypothesesQ.data?.items ?? [];
  const openCount = hypotheses.filter((h) => h.status === 'open').length;

  return (
    <div className="space-y-4">
      {/* Header + Re-evaluate button */}
      <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-violet-400" />
            <span>
              <TermTooltip termId="playbook">{t('coach.playbook.title')}</TermTooltip>{' '}
              {t('coach.playbook.andLab')}
            </span>
          </h3>
          <p className="text-xs text-zinc-400">
            {t('coach.playbook.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={discoverMut.isPending || scientistMut.isPending}
            onClick={() => discoverMut.mutate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-violet-500/35 disabled:opacity-50 text-violet-200 font-semibold text-xs cursor-pointer"
          >
            {discoverMut.isPending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-violet-300" />
            )}
            <span>{t('coach.playbook.discover')}</span>
          </button>
          <button
            type="button"
            disabled={scientistMut.isPending || discoverMut.isPending}
            onClick={() => scientistMut.mutate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
          >
            {scientistMut.isPending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>{t('coach.playbook.reevaluateNow')}</span>
          </button>
        </div>
      </div>

      {/* Section 1: Playbook entries */}
      <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            {t('coach.playbook.confirmedLaws', { count: visiblePlaybook.length })}
          </h4>
          {archivedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="text-[11px] text-zinc-400 hover:text-zinc-200 underline underline-offset-4 cursor-pointer"
            >
              {showArchived
                ? t('coach.playbook.viewActive')
                : t('coach.playbook.viewArchivedCount', { count: archivedCount })}
            </button>
          )}
        </div>

        {playbookQ.isLoading ? (
          <p className="text-xs text-zinc-400">{t('coach.playbook.loadingPlaybook')}</p>
        ) : visiblePlaybook.length === 0 ? (
          <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-5 text-center space-y-1">
            <BookOpen className="w-5 h-5 text-violet-400/70 mx-auto" />
            <p className="text-xs text-zinc-300">
              {showArchived ? t('coach.playbook.emptyArchived') : t('coach.playbook.empty')}
            </p>
            {!showArchived && (
              <p className="text-[11px] text-zinc-500 max-w-md mx-auto">
                {t('coach.playbook.emptyHint')}
              </p>
            )}
          </div>
        ) : (
          <div className="grid md:grid-cols-2 gap-3">
            {visiblePlaybook.map((entry) => {
              const isDrifted = entry.status === 'drifted';
              const isObserving = entry.status === 'observing';
              const isActive = entry.status === 'active';
              return (
                <div
                  key={entry.id}
                  className={`rounded-xl border p-3.5 space-y-2.5 ${
                    isDrifted
                      ? 'bg-amber-500/5 border-amber-500/30'
                      : isObserving
                        ? 'bg-sky-500/5 border-sky-500/25'
                        : 'bg-zinc-950/80 border-zinc-800/80'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isActive && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          {t('coach.playbook.active')}
                        </span>
                      )}
                      {isObserving && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-sky-500/15 text-sky-300 border border-sky-500/30">
                          <FlaskConical className="w-2.5 h-2.5" />
                          {t('coach.playbook.observing')}
                        </span>
                      )}
                      {isDrifted && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          <AlertTriangle className="w-2.5 h-2.5" />
                          {t('coach.playbook.drift')}
                        </span>
                      )}
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-300 capitalize">
                        {entry.domain}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-500/10 border border-violet-500/25 text-violet-200">
                        {t('coach.evidence.confidence', {
                          level: getConfidenceLabelText(entry.confidence, locale),
                        })}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {(isObserving || isDrifted) && (
                        <button
                          type="button"
                          onClick={() =>
                            playbookStatusMut.mutate({
                              id: entry.id,
                              status: 'active',
                            })
                          }
                          title={t('coach.playbook.activateRuleTitle')}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-[11px] font-medium cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{t('coach.playbook.activateBtn')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          playbookStatusMut.mutate({
                            id: entry.id,
                            status: entry.status === 'archived' ? 'active' : 'archived',
                          })
                        }
                        className="p-1 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                        title={
                          entry.status === 'archived'
                            ? t('coach.playbook.restoreRuleTitle')
                            : t('coach.playbook.archiveRuleTitle')
                        }
                      >
                        {entry.status === 'archived' ? (
                          <RotateCcw className="w-3.5 h-3.5" />
                        ) : (
                          <Archive className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <h5 className="text-xs font-semibold text-zinc-100">{entry.title}</h5>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      <AnnotatedText text={entry.summary} onlyFirstPerTerm />
                    </p>
                  </div>

                  {entry.driftNote && (
                    <p className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5">
                      {entry.driftNote}
                    </p>
                  )}

                  {entry.stats && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-zinc-400 tabular-nums">
                      <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800">
                        <TermTooltip termId="sample_size">
                          n={entry.stats.nA}/{entry.stats.nB}
                        </TermTooltip>
                      </span>
                      {entry.stats.cliffsDelta != null && (
                        <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800">
                          <TermTooltip termId="cliffs_delta">
                            Cliff&apos;s d={entry.stats.cliffsDelta}
                          </TermTooltip>
                        </span>
                      )}
                      {entry.stats.deltaPct != null && (
                        <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800">
                          {entry.stats.deltaPct > 0 ? `+${entry.stats.deltaPct}%` : `${entry.stats.deltaPct}%`}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Hypothesis Laboratory */}
      <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
            <FlaskConical className="w-3.5 h-3.5 text-violet-400" />
            <span>
              {t('coach.playbook.labTitle', { total: hypotheses.length, open: openCount })}
            </span>
          </h4>
        </div>

        {hypothesesQ.isLoading ? (
          <p className="text-xs text-zinc-400">{t('coach.playbook.loadingHypotheses')}</p>
        ) : hypotheses.length === 0 ? (
          <p className="text-xs text-zinc-500">
            {t('coach.playbook.emptyHypotheses')}
          </p>
        ) : (
          <div className="space-y-2.5">
            {hypotheses.map((h) => {
              const ev = h.evalResult;
              const minTarget = h.rule?.minSamplesPerGroup ?? 6;
              const minGroupCount = ev ? Math.min(ev.nA, ev.nB) : 0;
              const progressPct = Math.min(100, Math.round((minGroupCount / minTarget) * 100));

              const statusBadge =
                h.status === 'confirmed'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : h.status === 'refuted'
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                    : h.status === 'expired'
                      ? 'bg-zinc-800 text-zinc-400 border-zinc-700'
                      : 'bg-violet-500/15 text-violet-200 border-violet-500/30';

              return (
                <div
                  key={h.id}
                  className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 flex-1 min-w-[220px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`text-[10px] px-2 py-0.5 rounded-full border capitalize ${statusBadge}`}>
                          {t(`coach.playbook.hypStatus.${h.status}` as Parameters<TranslateFn>[0])}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-400">
                          {h.source === 'scientist'
                            ? t('coach.playbook.sourceScientist')
                            : t('coach.playbook.sourceCoach')}
                        </span>
                        {h.domain && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-400">
                            {h.domain}
                          </span>
                        )}
                        {ev && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-300">
                            <TermTooltip termId="cliffs_delta">
                              {ev.effectSizeLabel}
                              {ev.cliffsDelta != null ? ` (d=${ev.cliffsDelta})` : ''}
                            </TermTooltip>
                          </span>
                        )}
                      </div>

                      <p className="text-xs font-medium text-zinc-100">
                        {h.title || h.text}
                      </p>
                      {h.title && h.title !== h.text && (
                        <p className="text-xs text-zinc-300">
                          <AnnotatedText text={h.text} onlyFirstPerTerm />
                        </p>
                      )}
                      {h.rule && (
                        <p className="text-[11px] font-mono text-violet-300/90">
                          {formatRulePredicate(h.rule, tagBySlug, t)}
                        </p>
                      )}
                      {h.evidence && (
                        <p className="text-[11px] text-zinc-400">
                          <AnnotatedText text={h.evidence} onlyFirstPerTerm />
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {h.status === 'open' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => hypMut.mutate({ id: h.id, status: 'confirmed' })}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-[11px] cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{t('coach.playbook.confirm')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => hypMut.mutate({ id: h.id, status: 'refuted' })}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-[11px] cursor-pointer"
                          >
                            <XCircle className="w-3 h-3" />
                            <span>{t('coach.playbook.discard')}</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => hypMut.mutate({ id: h.id, status: 'open' })}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 text-[11px] cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{t('coach.playbook.reopen')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {ev && h.rule && (
                    <div className="space-y-1 pt-1">
                      <div className="flex items-center justify-between text-[10px] text-zinc-500 tabular-nums">
                        <span>
                          {t('coach.playbook.minSample', {
                            min: minGroupCount,
                            target: minTarget,
                            nA: ev.nA,
                            nB: ev.nB,
                          })}
                        </span>
                        <span>{progressPct}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-zinc-900 overflow-hidden border border-zinc-800">
                        <div
                          className="h-full rounded-full bg-violet-500 transition-all"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
