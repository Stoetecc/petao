import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CoachPeriod,
  CoachPresetId,
  CoachRunDetailDTO,
  CoachRunSummaryDTO,
} from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { invalidateSwApiDataCache } from '../../lib/coach-recovery.js';
import { useI18n } from '../../i18n/index.js';
import { useToast } from '../Toast.js';

export type CoachDebugTab = 'steps' | 'input' | 'compare';

export interface CoachDiagnosticsDrawerProps {
  period: CoachPeriod;
  rangeStart: string;
  activePreset: CoachPresetId;
  activeRun: CoachRunSummaryDTO | null;
  periodRuns: CoachRunSummaryDTO[];
  runDetail: CoachRunDetailDTO | undefined;
  isLoadingRunDetail: boolean;
  isRunsPlaceholderData: boolean;
  debugTab: CoachDebugTab;
  onChangeDebugTab: (tab: CoachDebugTab) => void;
  onClose: () => void;
}

export function CoachDiagnosticsDrawer({
  period,
  rangeStart,
  activePreset,
  activeRun,
  periodRuns,
  runDetail,
  isLoadingRunDetail,
  isRunsPlaceholderData,
  debugTab,
  onChangeDebugTab,
  onClose,
}: CoachDiagnosticsDrawerProps) {
  const { t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const [inputPreviewMode, setInputPreviewMode] = useState<'activeRun' | 'overviewDigest' | 'presetDigest'>('activeRun');
  const [externalDraft, setExternalDraft] = useState('');

  useEffect(() => {
    setExternalDraft(activeRun?.externalText ?? '');
  }, [activeRun?.id, activeRun?.externalText]);

  const previewInputQ = useQuery({
    queryKey: [
      'health-coach-input-preview',
      period,
      rangeStart,
      inputPreviewMode === 'presetDigest' ? activePreset : 'overview',
    ],
    queryFn: () =>
      apiFetch<{ input: unknown }>(
        `/api/health-coach/input-preview?period=${period}&rangeStart=${encodeURIComponent(rangeStart)}&scope=${
          inputPreviewMode === 'presetDigest' ? activePreset : 'overview'
        }`
      ),
    enabled:
      inputPreviewMode !== 'activeRun' || (!activeRun && !isRunsPlaceholderData),
    placeholderData: keepPreviousData,
  });

  const externalMut = useMutation({
    mutationFn: ({
      id,
      text,
    }: {
      id: number;
      text: string;
      period?: CoachPeriod;
      rangeStart?: string;
    }) =>
      apiFetch<CoachRunDetailDTO>(`/api/health-coach/runs/${id}/external`, {
        method: 'PUT',
        body: JSON.stringify({ text }),
      }),
    onSuccess: (_data, vars) => {
      toast.success(t('coach.diag.externalSaved'));
      const targetPeriod = vars.period ?? period;
      const targetRangeStart = vars.rangeStart ?? rangeStart;
      void invalidateSwApiDataCache();
      void qc.invalidateQueries({ queryKey: ['health-coach-runs', targetPeriod, targetRangeStart] });
      void qc.invalidateQueries({ queryKey: ['health-coach-run-detail', vars.id] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coach.diag.externalError'));
    },
  });

  return (
      <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-2">
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'steps', label: t('coach.diag.tabSteps') },
                  { id: 'input', label: t('coach.diag.tabInput') },
                  { id: 'compare', label: t('coach.diag.tabCompare') },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onChangeDebugTab(tab.id)}
                  className={`px-3 py-1 rounded-lg text-xs cursor-pointer ${
                    debugTab === tab.id
                      ? 'bg-zinc-800 text-zinc-100 font-medium'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onClose()}
              className="text-xs text-zinc-500 hover:text-zinc-200 cursor-pointer"
            >
              {t('coach.diag.close')}
            </button>
          </div>

          {debugTab === 'steps' && (
            <div className="space-y-2">
              {isLoadingRunDetail ? (
                <p className="text-xs text-zinc-400">{t('coach.diag.loadingSteps')}</p>
              ) : (runDetail?.steps ?? []).length === 0 ? (
                <p className="text-xs text-zinc-500">{t('coach.diag.noSteps')}</p>
              ) : (
                runDetail!.steps.map((s, idx) => (
                  <details
                    key={idx}
                    className="rounded-xl bg-zinc-950/80 border border-zinc-800 px-3 py-2 text-xs"
                  >
                    <summary className="cursor-pointer flex flex-wrap items-center justify-between gap-2 text-zinc-200">
                      <span className="font-mono font-medium">{s.role}</span>
                      <span className="text-[11px] text-zinc-400 font-mono">
                        {s.model} · {(s.ms / 1000).toFixed(1)}s · {(s.promptTokens ?? 0) + (s.completionTokens ?? 0)} tok
                      </span>
                    </summary>
                    <pre className="mt-2 p-2 rounded-lg bg-zinc-900 overflow-x-auto text-[11px] text-zinc-300 max-h-64">
                      {JSON.stringify(s.parsed ?? s.raw, null, 2)}
                    </pre>
                  </details>
                ))
              )}
            </div>
          )}

          {debugTab === 'input' && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {activeRun?.metrics?.numberCheck ? (
                  <p className="text-xs text-zinc-400">
                    {t('coach.diag.numValidation', {
                      matched: activeRun.metrics.numberCheck.matched,
                      total: activeRun.metrics.numberCheck.total,
                      issues: activeRun.metrics.criticIssues ?? 0,
                    })}
                  </p>
                ) : (
                  <span className="text-xs text-zinc-500">{t('coach.diag.digestPreview')}</span>
                )}
                <div className="flex items-center gap-1 text-[11px]">
                  {activeRun && (
                    <button
                      type="button"
                      onClick={() => setInputPreviewMode('activeRun')}
                      className={`px-2 py-0.5 rounded-lg border cursor-pointer ${
                        inputPreviewMode === 'activeRun'
                          ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                          : 'border-zinc-800 text-zinc-400'
                      }`}
                    >
                      {t('coach.diag.modeActiveRun')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInputPreviewMode('overviewDigest')}
                    className={`px-2 py-0.5 rounded-lg border cursor-pointer ${
                      inputPreviewMode === 'overviewDigest'
                        ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                        : 'border-zinc-800 text-zinc-400'
                    }`}
                  >
                    {t('coach.diag.modeGlobalDigest')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setInputPreviewMode('presetDigest')}
                    className={`px-2 py-0.5 rounded-lg border cursor-pointer ${
                      inputPreviewMode === 'presetDigest'
                        ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                        : 'border-zinc-800 text-zinc-400'
                    }`}
                  >
                    {t('coach.diag.modePresetDigest', { preset: activePreset })}
                  </button>
                </div>
              </div>
              <pre className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 overflow-x-auto text-[11px] text-zinc-300 max-h-96">
                {JSON.stringify(
                  inputPreviewMode === 'activeRun' && activeRun
                    ? runDetail?.input ?? t('coach.diag.loading')
                    : previewInputQ.data?.input ?? t('coach.diag.loading'),
                  null,
                  2
                )}
              </pre>
            </div>
          )}

          {debugTab === 'compare' && (
            <div className="space-y-4">
              {periodRuns.length > 0 && (
                <div className="grid md:grid-cols-2 gap-3">
                  {periodRuns.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 font-mono">
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          <span>
                            #{r.id} · {r.scope && r.scope !== 'overview' ? `${r.scope} · ` : ''}
                            {r.model ?? r.strategy}
                          </span>
                          {r.edition === 'morning' && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full font-sans text-[10px] font-medium bg-sky-500/15 text-sky-300 border border-sky-500/30">
                              {t('coach.diag.morningProvisional')}
                            </span>
                          )}
                          {r.edition === 'evening' && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full font-sans text-[10px] font-medium bg-violet-500/15 text-violet-300 border border-violet-500/30">
                              {t('coach.diag.eveningProvisional')}
                            </span>
                          )}
                        </span>
                        <span>
                          {r.metrics?.numberCheck
                            ? `${r.metrics.numberCheck.matched}/${r.metrics.numberCheck.total} num · ${((r.metrics.totalMs ?? 0) / 1000).toFixed(1)}s`
                            : r.metrics
                              ? `${((r.metrics.totalMs ?? 0) / 1000).toFixed(1)}s`
                              : r.status}
                        </span>
                      </div>
                      <p className="font-semibold text-zinc-100">{r.output?.titular ?? '—'}</p>
                      <p className="text-zinc-300 leading-relaxed">{r.output?.resumen ?? r.error ?? '—'}</p>
                    </div>
                  ))}
                </div>
              )}

              {activeRun && (
                <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                  <label className="block text-xs font-medium text-zinc-300">
                    {t('coach.diag.externalLabel')}
                  </label>
                  <textarea
                    rows={4}
                    value={externalDraft}
                    onChange={(e) => setExternalDraft(e.target.value)}
                    placeholder={t('coach.diag.externalPlaceholder')}
                    className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                  />
                  <button
                    type="button"
                    disabled={externalMut.isPending}
                    onClick={() => externalMut.mutate({ id: activeRun.id, text: externalDraft, period, rangeStart })}
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs cursor-pointer"
                  >
                    {t('coach.diag.saveExternal')}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
  );
}
