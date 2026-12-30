import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Loader2, MessageSquare, Sparkles } from 'lucide-react';
import type {
  CoachAnalyticsResponseDTO,
  CoachEvidenceItemDTO,
  CoachHypothesisDTO,
  CoachPeriod,
  CoachPlaybookEntryDTO,
  CoachPostPeriodWakeupDTO,
  CoachRunDetailDTO,
  CoachRunSummaryDTO,
  CoachScope,
  CoachStatusDTO,
  CoachTrendWindow,
} from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { useI18n } from '../../i18n/index.js';
import { invalidateSwApiDataCache } from '../../lib/coach-recovery.js';
import { useSettings } from '../../lib/useSettings.js';
import { lazyWithRetry } from '../../lib/lazy-retry.js';
import { AnnotatedText } from '../TermTooltip.js';
import { useToast } from '../Toast.js';
import { CoachLiveStreamContainer } from './CoachLiveStreamContainer.js';
import type { CoachDebugTab } from './CoachDiagnosticsDrawer.js';
import { CoachOverviewReportCard, type CoachWakeupCardData } from './CoachOverviewReportCard.js';
import { CoachPeriodHeaderBar } from './CoachPeriodHeaderBar.js';
import { CoachPresetAiCard } from './CoachPresetAiCard.js';
import { CoachPresetTabs } from './CoachPresetTabs.js';
import { CoachSignalsBanner } from './CoachSignalsBanner.js';
import { tokenAppearsInText } from './CoachUnmatchedText.js';
import { EvidenceDetailModal } from './EvidenceChips.js';
import {
  getDefaultAnchorForPeriod,
  getFirstOfMonth,
  getMondayOfWeek,
  getRangeStartForAnchor,
  stepAnchorByPeriod,
} from './period-utils.js';
import { AssimilationPresetView } from './presets/AssimilationPresetView.js';
import { useCoachViewPrefs } from './useCoachViewPrefs.js';

export {
  IDLE_LIVE_STATE,
  INITIAL_COACH_LIVE_REDUCER_STATE,
  parseCoachStreamEvent,
  reduceCoachLiveEvent,
  type CoachLiveReducerState,
} from './coach-live-reducer.js';
export {
  buildUnmatchedHighlightRegex,
  splitTextWithUnmatched,
} from './CoachUnmatchedText.js';

const CoachChatPanel = lazyWithRetry(() =>
  import('./CoachChatPanel.js').then((m) => ({ default: m.CoachChatPanel }))
);
const CoachPlaybookPanel = lazyWithRetry(() =>
  import('./CoachPlaybookPanel.js').then((m) => ({ default: m.CoachPlaybookPanel }))
);
const CoachDiagnosticsDrawer = lazyWithRetry(() =>
  import('./CoachDiagnosticsDrawer.js').then((m) => ({ default: m.CoachDiagnosticsDrawer }))
);
const BodyEnergyPresetView = lazyWithRetry(() =>
  import('./presets/BodyEnergyPresetView.js').then((m) => ({ default: m.BodyEnergyPresetView }))
);
const SleepAutonomicPresetView = lazyWithRetry(() =>
  import('./presets/SleepAutonomicPresetView.js').then((m) => ({
    default: m.SleepAutonomicPresetView,
  }))
);
const StrengthVolumePresetView = lazyWithRetry(() =>
  import('./presets/StrengthVolumePresetView.js').then((m) => ({
    default: m.StrengthVolumePresetView,
  }))
);
const SynergiesPresetView = lazyWithRetry(() =>
  import('./presets/SynergiesPresetView.js').then((m) => ({ default: m.SynergiesPresetView }))
);

function LazyFallback() {
  const { t } = useI18n();
  return (
    <div className="rounded-xl bg-zinc-900/50 border border-zinc-800 p-6 text-xs text-zinc-500">
      {t('coach.loadingModule')}
    </div>
  );
}

function fetchRunsForPeriod(period: CoachPeriod, rangeStart: string) {
  return apiFetch<{ items: CoachRunSummaryDTO[] }>(
    `/api/health-coach/runs?period=${period}&rangeStart=${encodeURIComponent(rangeStart)}&limit=30`
  );
}

function fetchAnalyticsForPeriod(
  period: CoachPeriod,
  rangeStart: string,
  window: CoachTrendWindow,
  signal?: AbortSignal
) {
  return apiFetch<CoachAnalyticsResponseDTO>(
    `/api/health-coach/analytics?period=${period}&rangeStart=${encodeURIComponent(rangeStart)}&window=${window}`,
    { signal }
  );
}

export function CoachPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();

  const [activeTab, setActiveTab] = useState<'report' | 'playbook' | 'chat'>('report');
  const settingsQ = useSettings();
  const coachDiagnosticsMode = settingsQ.data?.coachDiagnosticsMode ?? false;

  const {
    viewPrefs,
    period,
    activePreset,
    trendWindow,
    autonomicMetric,
    loadMetric,
    energyBar,
    monthCalendarOpen,
    healthModuleEnabled,
    handlePeriodChange,
    handleSelectPreset,
    handleChangeTrendWindow,
    handleChangeAutonomicMetric,
    handleChangeLoadMetric,
    handleChangeEnergyBar,
    handleToggleMonthCalendar,
  } = useCoachViewPrefs(settingsQ.data);

  const [anchorDate, setAnchorDate] = useState<string>(() =>
    getDefaultAnchorForPeriod(viewPrefs.period)
  );
  const hasManualAnchorNavRef = useRef(false);
  const prevHydratedPeriodRef = useRef(period);
  useEffect(() => {
    if (prevHydratedPeriodRef.current !== period) {
      prevHydratedPeriodRef.current = period;
      if (!hasManualAnchorNavRef.current) {
        setAnchorDate(getDefaultAnchorForPeriod(period));
      }
    }
  }, [period]);
  const monthStart = useMemo(() => getFirstOfMonth(anchorDate), [anchorDate]);
  const weekStart = useMemo(() => getMondayOfWeek(anchorDate), [anchorDate]);
  const rangeStart = useMemo(
    () => getRangeStartForAnchor(period, anchorDate),
    [period, anchorDate]
  );
  const latestPeriodRef = useRef(period);
  const latestRangeStartRef = useRef(rangeStart);
  latestPeriodRef.current = period;
  latestRangeStartRef.current = rangeStart;

  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [showAdvancedGen, setShowAdvancedGen] = useState(false);
  const [overrideModel, setOverrideModel] = useState('');
  const [overrideServer, setOverrideServer] = useState<'' | 'primary' | 'alt'>('');
  const [showDebugDrawer, setShowDebugDrawer] = useState(false);
  const [debugTab, setDebugTab] = useState<CoachDebugTab>('steps');
  const [ratingNote, setRatingNote] = useState('');
  const [selectedEvidence, setSelectedEvidence] = useState<CoachEvidenceItemDTO | null>(null);

  const statusQ = useQuery({
    queryKey: ['health-coach-status'],
    queryFn: () => apiFetch<CoachStatusDTO>('/api/health-coach/status'),
    staleTime: 15_000,
  });

  const monthAnalyticsQ = useQuery({
    queryKey: ['health-coach-analytics', 'month', monthStart, trendWindow],
    queryFn: ({ signal }) => fetchAnalyticsForPeriod('month', monthStart, trendWindow, signal),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    enabled: activeTab === 'report' && period === 'month',
  });

  const weekAnalyticsQ = useQuery({
    queryKey: ['health-coach-analytics', 'week', weekStart, trendWindow],
    queryFn: ({ signal }) => fetchAnalyticsForPeriod('week', weekStart, trendWindow, signal),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    enabled: activeTab === 'report' && (period === 'week' || period === 'day'),
  });

  const dayAnalyticsQ = useQuery({
    queryKey: ['health-coach-analytics', 'day', anchorDate, trendWindow],
    queryFn: ({ signal }) => fetchAnalyticsForPeriod('day', anchorDate, trendWindow, signal),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    enabled: activeTab === 'report' && period === 'day',
  });

  const analyticsQ =
    period === 'month'
      ? monthAnalyticsQ
      : period === 'week'
        ? weekAnalyticsQ
        : dayAnalyticsQ;

  const runsForPeriodQ = useQuery({
    queryKey: ['health-coach-runs', period, rangeStart],
    queryFn: () => fetchRunsForPeriod(period, rangeStart),
    placeholderData: keepPreviousData,
    enabled: activeTab === 'report',
  });

  const hypothesesQ = useQuery({
    queryKey: ['health-coach-hypotheses'],
    queryFn: () => apiFetch<{ items: CoachHypothesisDTO[] }>('/api/health-coach/hypotheses'),
  });

  const playbookQ = useQuery({
    queryKey: ['health-coach-playbook'],
    queryFn: () => apiFetch<{ items: CoachPlaybookEntryDTO[] }>('/api/health-coach/playbook'),
  });

  const periodRuns = useMemo(
    () => (runsForPeriodQ.data?.items ?? []).filter((r) => !r.kind || r.kind === 'report'),
    [runsForPeriodQ.data?.items]
  );
  const overviewRuns = useMemo(
    () => periodRuns.filter((r) => !r.scope || r.scope === 'overview'),
    [periodRuns]
  );
  const activeRun = useMemo(() => {
    if (selectedRunId != null) {
      const found = overviewRuns.find((r) => r.id === selectedRunId);
      if (found) return found;
    }
    return overviewRuns.find((r) => r.isPrimary) ?? overviewRuns[0] ?? null;
  }, [overviewRuns, selectedRunId]);

  const activePresetRun = useMemo(() => {
    const matching = periodRuns.filter((r) => r.scope === activePreset);
    return matching.find((r) => r.isPrimary) ?? matching[0] ?? null;
  }, [periodRuns, activePreset]);

  const runDetailQ = useQuery({
    queryKey: ['health-coach-run-detail', activeRun?.id],
    queryFn: () => apiFetch<CoachRunDetailDTO>(`/api/health-coach/runs/${activeRun!.id}`),
    enabled: Boolean(activeRun?.id),
    placeholderData: keepPreviousData,
  });

  useEffect(() => {
    setSelectedRunId(null);
  }, [period, rangeStart]);

  useEffect(() => {
    setRatingNote(activeRun?.ratingNote ?? '');
  }, [activeRun?.id, activeRun?.ratingNote]);

  const generateMut = useMutation({
    mutationFn: (opts: {
      force?: boolean;
      custom?: boolean;
      scope?: CoachScope;
      period?: CoachPeriod;
      rangeStart?: string;
    }) => {
      const targetScope: CoachScope = opts.scope ?? 'overview';
      const targetPeriod = opts.period ?? latestPeriodRef.current;
      const targetRangeStart = opts.rangeStart ?? latestRangeStartRef.current;
      const payload: Record<string, unknown> = {
        period: targetPeriod,
        rangeStart: targetRangeStart,
        scope: targetScope,
        force: opts.force ?? false,
      };
      if (opts.custom) {
        if (overrideServer) payload.server = overrideServer;
        if (overrideModel) {
          payload.models = {
            specialist: overrideModel,
            synth: overrideModel,
            critic: overrideModel,
          };
        }
      }
      return apiFetch<CoachRunDetailDTO>('/api/health-coach/generate', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (run, vars) => {
      const targetPeriod = run.period ?? vars.period ?? latestPeriodRef.current;
      const targetRangeStart = run.rangeStart ?? vars.rangeStart ?? latestRangeStartRef.current;
      if (
        (!run.scope || run.scope === 'overview') &&
        targetPeriod === latestPeriodRef.current &&
        targetRangeStart === latestRangeStartRef.current
      ) {
        setSelectedRunId(run.id);
      }
      void invalidateSwApiDataCache();
      void qc.invalidateQueries({ queryKey: ['health-coach-runs', targetPeriod, targetRangeStart] });
      void qc.invalidateQueries({ queryKey: ['health-coach-hypotheses'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-playbook'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-status'] });
      if (run.status === 'done') {
        toast.success(
          run.scope && run.scope !== 'overview'
            ? t('coach.panel.presetGenerated')
            : t('coach.panel.summaryGenerated')
        );
      } else {
        toast.info(
          `${t('coach.panel.statusPrefix', { status: run.status })}${run.error ? ` — ${run.error}` : ''}`
        );
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.panel.generateError'));
    },
  });

  const rateMut = useMutation({
    mutationFn: ({
      id,
      rating,
      note,
    }: {
      id: number;
      rating: -1 | 0 | 1;
      note?: string;
      period?: CoachPeriod;
      rangeStart?: string;
    }) =>
      apiFetch<CoachRunSummaryDTO>(`/api/health-coach/runs/${id}/rating`, {
        method: 'POST',
        body: JSON.stringify({ rating, note }),
      }),
    onSuccess: (_data, vars) => {
      toast.success(t('coach.panel.ratingSaved'));
      const targetPeriod = vars.period ?? latestPeriodRef.current;
      const targetRangeStart = vars.rangeStart ?? latestRangeStartRef.current;
      void invalidateSwApiDataCache();
      void qc.invalidateQueries({ queryKey: ['health-coach-runs', targetPeriod, targetRangeStart] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.panel.ratingError'));
    },
  });

  const handleSelectDay = (dateIso: string) => {
    hasManualAnchorNavRef.current = true;
    setAnchorDate(dateIso);
    handlePeriodChange('day');
  };

  const handleSelectWeek = (weekMondayIso: string) => {
    hasManualAnchorNavRef.current = true;
    if (getMondayOfWeek(anchorDate) !== weekMondayIso) {
      setAnchorDate(weekMondayIso);
    }
    handlePeriodChange('week');
  };

  const visibleFactualText = useMemo(
    () =>
      activeRun?.output
        ? [
            activeRun.output.titular,
            activeRun.output.resumen,
            ...activeRun.output.logros.map((item) => item.texto),
            ...activeRun.output.alertas.map((item) => item.texto),
            ...activeRun.output.comparativa.map((item) => item.texto),
            ...(activeRun.output.diagnostico_cruzado ?? []).map((item) => item.texto),
          ].join(' ')
        : '',
    [activeRun?.output]
  );
  const unmatched = useMemo(
    () =>
      (activeRun?.metrics?.numberCheck?.unmatched ?? []).filter((tok) =>
        tokenAppearsInText(visibleFactualText, tok)
      ),
    [activeRun?.metrics?.numberCheck?.unmatched, visibleFactualText]
  );
  const presetFactualText = useMemo(
    () =>
      activePresetRun?.output
        ? [
            activePresetRun.output.titular,
            activePresetRun.output.resumen,
            ...activePresetRun.output.logros.map((item) => item.texto),
            ...activePresetRun.output.alertas.map((item) => item.texto),
            ...activePresetRun.output.comparativa.map((item) => item.texto),
            ...(activePresetRun.output.diagnostico_cruzado ?? []).map((item) => item.texto),
          ].join(' ')
        : '',
    [activePresetRun?.output]
  );
  const presetUnmatched = useMemo(
    () =>
      (activePresetRun?.metrics?.numberCheck?.unmatched ?? []).filter((tok) =>
        tokenAppearsInText(presetFactualText, tok)
      ),
    [activePresetRun?.metrics?.numberCheck?.unmatched, presetFactualText]
  );
  const openHypotheses = (hypothesesQ.data?.items ?? []).filter((h) => h.status === 'open');
  const driftedPlaybookCount = (playbookQ.data?.items ?? []).filter((p) => p.status === 'drifted').length;
  const playbookBadgeCount = openHypotheses.length + driftedPlaybookCount;
  const evidenceById =
    runDetailQ.data?.evidenceCatalog?.byId ?? analyticsQ.data?.v2?.evidenceCatalog?.byId;
  const activeRunTrace = runDetailQ.data?.trace ?? [];
  const postPeriodWakeup: CoachPostPeriodWakeupDTO | null =
    period === 'day'
      ? null
      : (runDetailQ.data?.input as { postPeriodWakeup?: CoachPostPeriodWakeupDTO } | null | undefined)
          ?.postPeriodWakeup ??
        analyticsQ.data?.postPeriodWakeup ??
        null;
  const wakeupCard: CoachWakeupCardData | null = useMemo(() => {
    if (period !== 'day') return postPeriodWakeup;
    const rawInput = runDetailQ.data?.input as
      | {
          sleep?: {
            durationMin?: { current?: number | null };
            avgDeltaGoalMin?: number | null;
            avgWaketime?: string | null;
          };
          recovery?: {
            hrvMs?: { current?: number | null };
            restingHrBpm?: { current?: number | null };
          };
          readiness?: CoachPostPeriodWakeupDTO['readiness'];
        }
      | null
      | undefined;
    const sleepMin = rawInput?.sleep?.durationMin?.current;
    if (typeof sleepMin !== 'number' || !Number.isFinite(sleepMin) || sleepMin <= 0) {
      return null;
    }
    const rawDelta = rawInput?.sleep?.avgDeltaGoalMin;
    const deltaGoalMin = typeof rawDelta === 'number' && Number.isFinite(rawDelta) ? rawDelta : 0;
    const readiness = rawInput?.readiness ?? activeRun?.readiness ?? {
      score: null,
      label: 'sin_datos',
      hrvZ: null,
      rhrZ: null,
      sleepDebt7dMin: null,
      acwrRatio: null,
    };
    return {
      dateIso: activeRun?.rangeStart ?? rangeStart,
      sleepMinutes: Math.round(sleepMin),
      deltaGoalMin: Math.round(deltaGoalMin),
      waketimeClock:
        typeof rawInput?.sleep?.avgWaketime === 'string' ? rawInput.sleep.avgWaketime : null,
      hrvMs:
        typeof rawInput?.recovery?.hrvMs?.current === 'number' &&
        Number.isFinite(rawInput.recovery.hrvMs.current)
          ? rawInput.recovery.hrvMs.current
          : null,
      restingHrBpm:
        typeof rawInput?.recovery?.restingHrBpm?.current === 'number' &&
        Number.isFinite(rawInput.recovery.restingHrBpm.current)
          ? rawInput.recovery.restingHrBpm.current
          : null,
      readiness,
    };
  }, [period, postPeriodWakeup, runDetailQ.data?.input, activeRun?.readiness, activeRun?.rangeStart, rangeStart]);


  return (
    <div className="space-y-4">
      {/* Top v2 navigation tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('report')}
          className={`px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
            activeTab === 'report'
              ? 'bg-violet-500/20 border-violet-500/40 text-violet-200'
              : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          {t('coach.panel.tabReport')}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('playbook')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
            activeTab === 'playbook'
              ? 'bg-violet-500/20 border-violet-500/40 text-violet-200'
              : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>{t('coach.panel.tabPlaybook')}</span>
          {playbookBadgeCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-violet-500/25 text-violet-200 tabular-nums">
              {playbookBadgeCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('chat')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
            activeTab === 'chat'
              ? 'bg-violet-500/20 border-violet-500/40 text-violet-200'
              : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>{t('coach.panel.tabChat')}</span>
        </button>
      </div>

      {activeTab === 'playbook' ? (
        <Suspense fallback={<LazyFallback />}>
          <CoachPlaybookPanel />
        </Suspense>
      ) : activeTab === 'chat' ? (
        <Suspense fallback={<LazyFallback />}>
          <CoachChatPanel period={period} rangeStart={rangeStart} />
        </Suspense>
      ) : (
        <>
      <CoachPeriodHeaderBar
        period={period}
        activePreset={activePreset}
        anchorDate={anchorDate}
        monthStart={monthStart}
        weekStart={weekStart}
        rangeStart={rangeStart}
        statusData={statusQ.data}
        activeRun={activeRun}
        overviewRuns={overviewRuns}
        monthAnalytics={monthAnalyticsQ.data}
        weekAnalytics={weekAnalyticsQ.data}
        dayAnalytics={dayAnalyticsQ.data}
        monthCalendarOpen={monthCalendarOpen}
        coachDiagnosticsMode={coachDiagnosticsMode}
        showAdvancedGen={showAdvancedGen}
        overrideModel={overrideModel}
        overrideServer={overrideServer}
        isGenerating={generateMut.isPending}
        isRunsPlaceholderData={runsForPeriodQ.isPlaceholderData}
        onStepPeriod={(delta) => {
          hasManualAnchorNavRef.current = true;
          setAnchorDate((cur) => stepAnchorByPeriod(period, cur, delta));
        }}
        onJumpLatest={() => {
          hasManualAnchorNavRef.current = true;
          setAnchorDate(getDefaultAnchorForPeriod(period));
        }}
        onSelectPeriod={(nextPeriod) => {
          hasManualAnchorNavRef.current = true;
          handlePeriodChange(nextPeriod);
        }}
        onToggleMonthCalendar={handleToggleMonthCalendar}
        onSelectDay={handleSelectDay}
        onSelectWeek={handleSelectWeek}
        onGenerate={(force, custom) =>
          generateMut.mutate({ force, custom, period, rangeStart })
        }
        onToggleAdvancedGen={() => setShowAdvancedGen((v) => !v)}
        onChangeOverrideModel={setOverrideModel}
        onChangeOverrideServer={setOverrideServer}
        onSelectRunId={setSelectedRunId}
      />


      <CoachLiveStreamContainer isStarting={generateMut.isPending} />

      {/* Deterministic Readiness + Signal Strip (always available without LLM) */}
      {analyticsQ.isLoading && !analyticsQ.data ? (
        <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-6 text-center text-xs text-zinc-400">
          {t('coach.panel.computingAnalytics')}
        </div>
      ) : analyticsQ.data ? (
        <>
          <CoachSignalsBanner
            analytics={analyticsQ.data}
            onSelectPreset={handleSelectPreset}
          />

          {/* 5 Visual Presets ("Lentes de Sinergia") */}
          <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-4">
            <CoachPresetTabs
              activePreset={activePreset}
              onSelectPreset={handleSelectPreset}
              signals={analyticsQ.data.signals}
              window={trendWindow}
              onChangeWindow={handleChangeTrendWindow}
              healthModuleEnabled={healthModuleEnabled}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/70 pb-2">
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  {t(`coach.preset.${activePreset}.label` as Parameters<typeof t>[0])}
                </h3>
                <p className="text-[11px] text-zinc-400">
                  <AnnotatedText
                    text={t(`coach.preset.${activePreset}.sub` as Parameters<typeof t>[0])}
                  />
                </p>
              </div>
              <button
                type="button"
                disabled={generateMut.isPending}
                onClick={() =>
                  generateMut.mutate({
                    force: Boolean(activePresetRun),
                    custom: showAdvancedGen,
                    scope: activePreset,
                    period,
                    rangeStart,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-violet-500/35 bg-violet-500/15 hover:bg-violet-500/25 disabled:opacity-50 text-violet-200 text-xs font-medium cursor-pointer"
              >
                {generateMut.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>
                  {activePresetRun
                    ? t('coach.panel.reanalyzePreset')
                    : t('coach.panel.analyzePreset')}
                </span>
              </button>
            </div>

            {activePreset === 'assimilation' && (
              <AssimilationPresetView
                data={analyticsQ.data.presets.assimilation}
                autonomicMetric={autonomicMetric}
                onChangeAutonomicMetric={handleChangeAutonomicMetric}
                loadMetric={loadMetric}
                onChangeLoadMetric={handleChangeLoadMetric}
              />
            )}
            {activePreset !== 'assimilation' && (
              <Suspense fallback={<LazyFallback />}>
                {activePreset === 'sleep_autonomic' && (
                  <SleepAutonomicPresetView data={analyticsQ.data.presets.sleepAutonomic} />
                )}
                {activePreset === 'strength_volume' && (
                  <StrengthVolumePresetView data={analyticsQ.data.presets.strengthVolume} />
                )}
                {activePreset === 'body_energy' && (
                  <BodyEnergyPresetView
                    data={analyticsQ.data.presets.bodyEnergy}
                    energyBar={energyBar}
                    onChangeEnergyBar={handleChangeEnergyBar}
                  />
                )}
                {activePreset === 'synergies' && (
                  <SynergiesPresetView data={analyticsQ.data.presets.synergies} />
                )}
              </Suspense>
            )}


            <CoachPresetAiCard
              activePresetRun={activePresetRun}
              presetUnmatched={presetUnmatched}
              evidenceById={analyticsQ.data?.v2?.evidenceCatalog?.byId}
              isGenerating={generateMut.isPending}
              onRetry={() =>
                generateMut.mutate({
                  force: true,
                  custom: showAdvancedGen,
                  scope: activePreset,
                  period,
                  rangeStart,
                })
              }
              onSelectEvidence={setSelectedEvidence}
            />
          </section>
        </>
      ) : null}

      <CoachOverviewReportCard
        period={period}
        rangeStart={rangeStart}
        isLoadingRuns={runsForPeriodQ.isLoading}
        activeRun={activeRun}
        unmatched={unmatched}
        evidenceById={evidenceById}
        activeRunTrace={activeRunTrace}
        postPeriodWakeup={postPeriodWakeup}
        wakeupCard={wakeupCard}
        coachDiagnosticsMode={coachDiagnosticsMode}
        showDebugDrawer={showDebugDrawer}
        isGenerating={generateMut.isPending}
        isRating={rateMut.isPending}
        ratingNote={ratingNote}
        onChangeRatingNote={setRatingNote}
        onGenerateOverview={(force) =>
          generateMut.mutate({ force, custom: false, period, rangeStart })
        }
        onRate={(vars) => rateMut.mutate(vars)}
        onOpenDebugInput={() => {
          setShowDebugDrawer(true);
          setDebugTab('input');
        }}
        onToggleDebugDrawer={() => setShowDebugDrawer((v) => !v)}
        onSelectEvidence={setSelectedEvidence}
      />

      {coachDiagnosticsMode && showDebugDrawer && (
        <Suspense fallback={<LazyFallback />}>
          <CoachDiagnosticsDrawer
            period={period}
            rangeStart={rangeStart}
            activePreset={activePreset}
            activeRun={activeRun}
            periodRuns={periodRuns}
            runDetail={runDetailQ.data}
            isLoadingRunDetail={runDetailQ.isLoading}
            isRunsPlaceholderData={runsForPeriodQ.isPlaceholderData}
            debugTab={debugTab}
            onChangeDebugTab={setDebugTab}
            onClose={() => setShowDebugDrawer(false)}
          />
        </Suspense>
      )}
        </>
      )}

      <EvidenceDetailModal item={selectedEvidence} onClose={() => setSelectedEvidence(null)} />
    </div>
  );
}
