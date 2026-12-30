import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitBranch,
  Info,
  Lightbulb,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sunrise,
  ThumbsDown,
  ThumbsUp,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import type {
  CoachEvidenceItemDTO,
  CoachPeriod,
  CoachPostPeriodWakeupDTO,
  CoachRunSummaryDTO,
  CoachTraceEventDTO,
} from '../../../shared/types.js';
import { getReadinessLabelText } from '../../i18n/domain-labels.js';
import { useI18n } from '../../i18n/index.js';
import { TermTooltip } from '../TermTooltip.js';
import { HighlightUnmatchedText } from './CoachUnmatchedText.js';
import { EvidenceChips } from './EvidenceChips.js';
import { formatPeriodRangeHeaderEs } from './period-utils.js';

export interface CoachWakeupCardData {
  dateIso: string;
  sleepMinutes: number;
  deltaGoalMin: number;
  waketimeClock: string | null;
  hrvMs: number | null;
  restingHrBpm: number | null;
  readiness: { score: number | null };
}

interface CoachOverviewReportCardProps {
  period: CoachPeriod;
  rangeStart: string;
  isLoadingRuns: boolean;
  activeRun: CoachRunSummaryDTO | null;
  unmatched: string[];
  evidenceById: Record<string, CoachEvidenceItemDTO> | undefined;
  activeRunTrace: CoachTraceEventDTO[];
  postPeriodWakeup: CoachPostPeriodWakeupDTO | null;
  wakeupCard: CoachWakeupCardData | null;
  coachDiagnosticsMode: boolean;
  showDebugDrawer: boolean;
  isGenerating: boolean;
  isRating: boolean;
  ratingNote: string;
  onChangeRatingNote: (val: string) => void;
  onGenerateOverview: (force: boolean) => void;
  onRate: (vars: {
    id: number;
    rating: -1 | 0 | 1;
    note?: string;
    period?: CoachPeriod;
    rangeStart?: string;
  }) => void;
  onOpenDebugInput: () => void;
  onToggleDebugDrawer: () => void;
  onSelectEvidence: (item: CoachEvidenceItemDTO) => void;
}

export function CoachOverviewReportCard({
  period,
  rangeStart,
  isLoadingRuns,
  activeRun,
  unmatched,
  evidenceById,
  activeRunTrace,
  postPeriodWakeup,
  wakeupCard,
  coachDiagnosticsMode,
  showDebugDrawer,
  isGenerating,
  isRating,
  ratingNote,
  onChangeRatingNote,
  onGenerateOverview,
  onRate,
  onOpenDebugInput,
  onToggleDebugDrawer,
  onSelectEvidence,
}: CoachOverviewReportCardProps) {
  const { t, locale } = useI18n();

  return (
    <>
      {/* Executive Overview Report Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          {t('coach.report.heading')}
        </h3>
        <span className="text-[11px] text-zinc-500">
          {t('coach.report.optionalHint')}
        </span>
      </div>

      {/* Fixed disclaimer */}
      <div className="rounded-xl bg-zinc-900/50 border border-zinc-800/80 px-3.5 py-2.5 flex items-center gap-2 text-[11px] text-zinc-400">
        <Info className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
        <span>
          {t('coach.report.disclaimerPrefix')}{' '}
          <strong className="text-zinc-300">{t('coach.report.disclaimerBold')}</strong>.
        </span>
      </div>

      {/* Main Content */}
      {isLoadingRuns ? (
        <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-8 text-center text-xs text-zinc-400">
          {t('coach.report.loading')}
        </div>
      ) : !activeRun ? (
        <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-8 text-center space-y-3">
          <Sparkles className="w-7 h-7 text-violet-400 mx-auto opacity-80" />
          <p className="text-sm font-medium text-zinc-200">
            {t('coach.report.emptyTitle', {
              period: formatPeriodRangeHeaderEs(period, rangeStart, locale),
            })}
          </p>
          <p className="text-xs text-zinc-400 max-w-md mx-auto">
            {t('coach.report.emptyDesc')}
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => onGenerateOverview(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {isGenerating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{t('coach.report.generateBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenDebugInput();
              }}
              className="px-3 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-300 cursor-pointer"
            >
              {t('coach.report.viewInput')}
            </button>
          </div>
        </div>
      ) : activeRun.status !== 'done' || !activeRun.output ? (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-amber-200">
              {t('coach.report.statusAttempts', {
                status: activeRun.status,
                attempts: activeRun.attempts,
              })}
            </p>
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => onGenerateOverview(true)}
              className="px-3 py-1.5 rounded-xl bg-amber-400 text-zinc-950 text-xs font-semibold cursor-pointer"
            >
              {t('app.retry')}
            </button>
          </div>
          {activeRun.error && <p className="text-xs text-amber-200/80 font-mono">{activeRun.error}</p>}
        </div>
      ) : (
        <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-5 space-y-5">
          {/* Headline + Deterministic Readiness */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 flex-1 min-w-[240px]">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                <span className="font-mono">{activeRun.rangeStart}</span>
                {activeRun.rangeEnd !== activeRun.rangeStart && (
                  <span className="font-mono">→ {activeRun.rangeEnd}</span>
                )}
                <span>· {activeRun.model ?? activeRun.strategy}</span>
                {coachDiagnosticsMode && activeRun.metrics && (
                  <span>
                    · {((activeRun.metrics.totalMs ?? 0) / 1000).toFixed(1)}s ·{' '}
                    {activeRun.metrics.totalTokens ?? 0} tok
                  </span>
                )}
                {activeRun.verification && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                      activeRun.verification.passed
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                        : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                    }`}
                  >
                    {activeRun.verification.passed ? (
                      <ShieldCheck className="w-3 h-3" />
                    ) : (
                      <ShieldAlert className="w-3 h-3" />
                    )}
                    <span>
                      {activeRun.verification.passed
                        ? t('coach.report.verifiedRefs', {
                            count: activeRun.verification.verifiedRefsCount,
                          })
                        : t('coach.report.warningsCount', {
                            count: activeRun.verification.issues.length,
                          })}
                      {activeRun.verification.repaired ? ` · ${t('coach.report.repaired')}` : ''}
                    </span>
                  </span>
                )}
                {activeRun.edition === 'morning' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-sky-500/15 text-sky-300 border border-sky-500/30">
                    {t('coach.panel.morningEdition')}
                  </span>
                )}
                {activeRun.edition === 'evening' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-violet-500/15 text-violet-300 border border-violet-500/30">
                    {t('coach.panel.eveningEdition')}
                  </span>
                )}
              </div>
              <h2 className="text-lg font-semibold text-zinc-100">
                <HighlightUnmatchedText text={activeRun.output.titular} unmatched={unmatched} />
              </h2>
              <p className="text-sm text-zinc-300 leading-relaxed">
                <HighlightUnmatchedText text={activeRun.output.resumen} unmatched={unmatched} />
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              {activeRun.readiness && (
                <div className="rounded-2xl bg-zinc-950/90 border border-zinc-800 px-4 py-3 min-w-[175px] space-y-1">
                  <div className="text-[11px] text-zinc-400">
                    <TermTooltip termId="readiness">Readiness</TermTooltip> ({t('coach.report.byCode')})
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span
                      className={`text-2xl font-bold tabular-nums ${
                        activeRun.readiness.label === 'alta'
                          ? 'text-emerald-400'
                          : activeRun.readiness.label === 'normal'
                            ? 'text-sky-400'
                            : activeRun.readiness.label === 'baja'
                              ? 'text-rose-400'
                              : 'text-zinc-500'
                      }`}
                    >
                      {activeRun.readiness.score ?? '—'}
                    </span>
                    <span className="text-xs text-zinc-400 capitalize">
                      {getReadinessLabelText(activeRun.readiness.label, locale)}
                    </span>
                  </div>
                  <div className="text-[10px] text-zinc-500 space-y-0.5 tabular-nums">
                    <div>
                      <TermTooltip termId="hrv">HRV</TermTooltip> <TermTooltip termId="z_score">z</TermTooltip>:{' '}
                      {activeRun.readiness.components.hrvZ ?? '—'}
                    </div>
                    <div>
                      <TermTooltip termId="rhr">{t('health.colRhr')}</TermTooltip>{' '}
                      <TermTooltip termId="z_score">z</TermTooltip>:{' '}
                      {activeRun.readiness.components.rhrZ ?? '—'}
                    </div>
                    <div>
                      <TermTooltip termId="sleep_debt">{t('coach.signals.debt7d')}</TermTooltip>:{' '}
                      {activeRun.readiness.components.sleepDebt7dMin != null
                        ? `${activeRun.readiness.components.sleepDebt7dMin} min`
                        : '—'}
                    </div>
                    {(() => {
                      const respPen =
                        activeRun.readiness.components.respiratoryZ != null &&
                        activeRun.readiness.components.respiratoryZ >= 2;
                      const tempPen =
                        activeRun.readiness.components.skinTempDeltaC != null &&
                        activeRun.readiness.components.skinTempDeltaC >= 0.5;
                      const pen = Math.min(15, (respPen ? 8 : 0) + (tempPen ? 8 : 0));
                      if (pen === 0) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-amber-300/90 pt-0.5">
                          {respPen && (
                            <span>
                              <TermTooltip termId="respiratory_rate">
                                {locale === 'en' ? 'RR' : 'FR'}
                              </TermTooltip>{' '}
                              <TermTooltip termId="z_score">z</TermTooltip>:{' '}
                              {activeRun.readiness.components.respiratoryZ}
                            </span>
                          )}
                          {tempPen && (
                            <span>
                              <TermTooltip termId="skin_temp">ΔTemp</TermTooltip>: +
                              {activeRun.readiness.components.skinTempDeltaC!.toFixed(2)}°C
                            </span>
                          )}
                          <span className="text-rose-300 font-medium">(-{pen} pts)</span>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {wakeupCard && (
                <div className="rounded-2xl bg-zinc-950/90 border border-sky-500/25 px-4 py-3 min-w-[190px] space-y-1">
                  <div className="text-[11px] text-sky-300 flex items-center gap-1.5 font-medium">
                    <Sunrise className="w-3.5 h-3.5" />
                    <span>{t('coach.report.wakeupDate', { date: wakeupCard.dateIso })}</span>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-xl font-bold text-zinc-100 tabular-nums">
                      {Math.floor(wakeupCard.sleepMinutes / 60)}h{' '}
                      {wakeupCard.sleepMinutes % 60}m
                    </span>
                    <span
                      className={`text-[11px] tabular-nums ${
                        wakeupCard.deltaGoalMin >= 0 ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {wakeupCard.deltaGoalMin >= 0
                        ? `+${wakeupCard.deltaGoalMin}`
                        : wakeupCard.deltaGoalMin}{' '}
                      min
                    </span>
                  </div>
                  <div className="text-[10px] text-zinc-400 space-y-0.5 tabular-nums">
                    <div>
                      {t('coach.report.wakeupLabel')}: {wakeupCard.waketimeClock ?? '—'} · Readiness:{' '}
                      {wakeupCard.readiness.score ?? '—'}
                    </div>
                    <div>
                      HRV: {wakeupCard.hrvMs != null ? `${wakeupCard.hrvMs} ms` : '—'} ·{' '}
                      {t('health.colRhr')}:{' '}
                      {wakeupCard.restingHrBpm != null
                        ? `${wakeupCard.restingHrBpm} bpm`
                        : '—'}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* NumberCheck warning if any unmatched numbers */}
          {unmatched.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-[11px] text-amber-200 flex flex-wrap items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {t('coach.report.unmatchedNumbers', { count: unmatched.length })}{' '}
                <span className="font-mono">{unmatched.join(', ')}</span>
              </span>
            </div>
          )}

          {/* Grid: Logros, Alertas, Comparativa, Sugerencias */}
          <div className="grid md:grid-cols-2 gap-4">
            {activeRun.output.logros.length > 0 && (
              <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/20 p-3.5 space-y-2">
                <h3 className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t('coach.panel.wins')}</span>
                </h3>
                <ul className="space-y-2 text-xs text-zinc-200">
                  {activeRun.output.logros.map((item, i) => (
                    <li key={i} className="leading-relaxed">
                      • <HighlightUnmatchedText text={item.texto} unmatched={unmatched} />
                      <EvidenceChips
                        refs={item.evidenceRefs}
                        evidenceById={evidenceById}
                        onSelect={onSelectEvidence}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeRun.output.alertas.length > 0 && (
              <div className="rounded-xl bg-amber-500/5 border border-amber-500/20 p-3.5 space-y-2">
                <h3 className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>{t('coach.panel.alerts')}</span>
                </h3>
                <ul className="space-y-2 text-xs text-zinc-200">
                  {activeRun.output.alertas.map((item, i) => (
                    <li key={i} className="leading-relaxed">
                      • <HighlightUnmatchedText text={item.texto} unmatched={unmatched} />
                      <EvidenceChips
                        refs={item.evidenceRefs}
                        evidenceById={evidenceById}
                        onSelect={onSelectEvidence}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeRun.output.comparativa.length > 0 && (
              <div className="rounded-xl bg-sky-500/5 border border-sky-500/20 p-3.5 space-y-2">
                <h3 className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>{t('coach.panel.comparison')}</span>
                </h3>
                <ul className="space-y-2 text-xs text-zinc-200">
                  {activeRun.output.comparativa.map((item, i) => (
                    <li key={i} className="leading-relaxed">
                      • <HighlightUnmatchedText text={item.texto} unmatched={unmatched} />
                      <EvidenceChips
                        refs={item.evidenceRefs}
                        evidenceById={evidenceById}
                        onSelect={onSelectEvidence}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeRun.output.sugerencias.length > 0 && (
              <div className="rounded-xl bg-violet-500/5 border border-violet-500/20 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-violet-300 flex items-center gap-1.5">
                    <Lightbulb className="w-3.5 h-3.5" />
                    <span>
                      {period === 'day'
                        ? activeRun.edition === 'morning'
                          ? t('coach.report.recToday')
                          : t('coach.report.recTomorrow')
                        : period === 'week'
                          ? t('coach.report.recNextWeek')
                          : t('coach.report.recNextMonth')}
                    </span>
                  </h3>
                  {period !== 'day' && postPeriodWakeup && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-300">
                      {t('coach.report.postSleepIncluded')}
                    </span>
                  )}
                </div>
                <ul className="space-y-1.5 text-xs text-zinc-200">
                  {activeRun.output.sugerencias.map((item, i) => (
                    <li key={i} className="leading-relaxed">
                      • <HighlightUnmatchedText text={item.texto} unmatched={[]} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Diagnóstico Cruzado (Sinergias) */}
          {(activeRun.output.diagnostico_cruzado?.length ?? 0) > 0 && (
            <div className="rounded-xl bg-violet-500/5 border border-violet-500/25 p-3.5 space-y-2">
              <h3 className="text-xs font-semibold text-violet-300 flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5" />
                <span>{t('coach.report.crossDiagnosisTitle')}</span>
              </h3>
              <ul className="space-y-2 text-xs text-zinc-200">
                {activeRun.output.diagnostico_cruzado!.map((item, i) => (
                  <li key={i} className="leading-relaxed">
                    • <HighlightUnmatchedText text={item.texto} unmatched={unmatched} />
                    <EvidenceChips
                      refs={item.evidenceRefs}
                      evidenceById={evidenceById}
                      onSelect={onSelectEvidence}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Collapsible Investigation Trace */}
          {activeRunTrace.length > 0 && (
            <details className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 px-3.5 py-2.5 text-xs">
              <summary className="cursor-pointer flex items-center justify-between gap-2 text-zinc-300 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5 text-violet-400" />
                  <span>{t('coach.report.traceTitle', { count: activeRunTrace.length })}</span>
                </span>
                <span className="text-[11px] text-zinc-500">
                  {t('coach.report.toolCallsCount', {
                    count: activeRunTrace.filter((ev) => ev.type === 'tool_call').length,
                  })}
                </span>
              </summary>
              <div className="mt-2.5 space-y-1.5">
                {activeRunTrace.map((ev, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-1.5 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-violet-300">
                        R{ev.round} · {ev.type}
                        {ev.toolName ? ` (${ev.toolName})` : ''}
                      </span>
                      {(ev.ms != null || ev.tokens != null) && (
                        <span className="font-mono text-zinc-500">
                          {ev.ms != null ? `${(ev.ms / 1000).toFixed(1)}s` : ''}
                          {ev.tokens != null ? ` · ${ev.tokens} tok` : ''}
                        </span>
                      )}
                    </div>
                    {ev.args && Object.keys(ev.args).length > 0 && (
                      <p className="text-[10px] font-mono text-zinc-400 break-all">
                        args: {JSON.stringify(ev.args)}
                      </p>
                    )}
                    {ev.summary && <p className="text-[11px] text-zinc-300">{ev.summary}</p>}
                    {ev.evidenceIds && ev.evidenceIds.length > 0 && (
                      <EvidenceChips
                        refs={ev.evidenceIds}
                        evidenceById={evidenceById}
                        onSelect={onSelectEvidence}
                      />
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}

          {/* Rating controls */}
          <div className="pt-3 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <button
                type="button"
                onClick={() =>
                  onRate({
                    id: activeRun.id,
                    rating: activeRun.rating === 1 ? 0 : 1,
                    note: ratingNote,
                    period,
                    rangeStart,
                  })
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer ${
                  activeRun.rating === 1
                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <ThumbsUp className="w-3.5 h-3.5" />
                <span>{t('coach.panel.rateGood')}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onRate({
                    id: activeRun.id,
                    rating: activeRun.rating === -1 ? 0 : -1,
                    note: ratingNote,
                    period,
                    rangeStart,
                  })
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer ${
                  activeRun.rating === -1
                    ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <ThumbsDown className="w-3.5 h-3.5" />
                <span>{t('coach.report.rateWeak')}</span>
              </button>
              {coachDiagnosticsMode && (
                <>
                  <input
                    type="text"
                    value={ratingNote}
                    onChange={(e) => onChangeRatingNote(e.target.value)}
                    placeholder={t('coach.report.ratingNotePlaceholder')}
                    className="flex-1 min-w-[180px] px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                  />
                  <button
                    type="button"
                    disabled={isRating}
                    onClick={() =>
                      onRate({
                        id: activeRun.id,
                        rating: (activeRun.rating ?? 0) as -1 | 0 | 1,
                        note: ratingNote,
                        period,
                        rangeStart,
                      })
                    }
                    className="px-3 py-1.5 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200 cursor-pointer"
                  >
                    {t('coach.report.saveNote')}
                  </button>
                </>
              )}
            </div>

            {coachDiagnosticsMode && (
              <button
                type="button"
                onClick={() => onToggleDebugDrawer()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-xs text-zinc-300 cursor-pointer"
              >
                {showDebugDrawer ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
                <span>{t('coach.report.viewDataSteps')}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
