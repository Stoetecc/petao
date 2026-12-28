import { Activity, AlertTriangle, CheckCircle2, Info, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import type { CoachAnalyticsResponseDTO, CoachPresetId, CoachSignalDTO } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { getReadinessLabelText } from '../../i18n/domain-labels.js';
import { AnnotatedText, TermTooltip } from '../TermTooltip.js';

interface CoachSignalsBannerProps {
  analytics: CoachAnalyticsResponseDTO;
  onSelectPreset: (preset: CoachPresetId) => void;
}

const PRESET_SHORT_LABELS: Record<CoachPresetId, string> = {
  assimilation: 'Carga × Recup.',
  sleep_autonomic: 'Sueño × HRV',
  strength_volume: 'Fuerza y Vol.',
  body_energy: 'Cuerpo y Energía',
  synergies: 'Sinergias',
};

const SEVERITY_STYLES: Record<
  CoachSignalDTO['severity'],
  { box: string; title: string; badge: string }
> = {
  alert: {
    box: 'bg-rose-500/10 border-rose-500/35 hover:border-rose-400/60',
    title: 'text-rose-200',
    badge: 'bg-rose-500/20 text-rose-300',
  },
  warning: {
    box: 'bg-amber-500/10 border-amber-500/30 hover:border-amber-400/55',
    title: 'text-amber-200',
    badge: 'bg-amber-500/20 text-amber-300',
  },
  positive: {
    box: 'bg-emerald-500/10 border-emerald-500/30 hover:border-emerald-400/55',
    title: 'text-emerald-200',
    badge: 'bg-emerald-500/20 text-emerald-300',
  },
  info: {
    box: 'bg-sky-500/10 border-sky-500/30 hover:border-sky-400/55',
    title: 'text-sky-200',
    badge: 'bg-sky-500/20 text-sky-300',
  },
};

export function CoachSignalsBanner({ analytics, onSelectPreset }: CoachSignalsBannerProps) {
  const { t, locale } = useI18n();
  const { readiness, signals, dataQuality, computedMs } = analytics;
  const presetShort = (preset: CoachPresetId) =>
    t(`coach.signals.presetShort.${preset}` as Parameters<typeof t>[0]);

  const readinessColor =
    readiness.label === 'alta'
      ? 'text-emerald-400'
      : readiness.label === 'normal'
        ? 'text-sky-400'
        : readiness.label === 'baja'
          ? 'text-rose-400'
          : 'text-zinc-500';

  const respPenalized =
    readiness.components.respiratoryZ != null && readiness.components.respiratoryZ >= 2;
  const tempPenalized =
    readiness.components.skinTempDeltaC != null && readiness.components.skinTempDeltaC >= 0.5;
  const strainPenalty = Math.min(15, (respPenalized ? 8 : 0) + (tempPenalized ? 8 : 0));

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-3">
      <div className="flex flex-wrap items-stretch gap-3">
        {/* Readiness Card */}
        <div className="rounded-xl bg-zinc-950/90 border border-zinc-800 px-4 py-3 min-w-[190px] flex-shrink-0 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1 font-medium text-zinc-300">
              <Activity className="w-3.5 h-3.5 text-violet-400" />
              <TermTooltip termId="readiness">Readiness</TermTooltip>
            </span>
            <span className="text-[10px] font-mono text-zinc-500">{computedMs} ms</span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className={`text-3xl font-bold tabular-nums ${readinessColor}`}>
              {readiness.score ?? '—'}
            </span>
            <span className="text-xs text-zinc-400 capitalize">
              {getReadinessLabelText(readiness.label, locale)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-zinc-500 tabular-nums">
            <span>
              <TermTooltip termId="hrv">HRV</TermTooltip> <TermTooltip termId="z_score">z</TermTooltip>:{' '}
              {readiness.components.hrvZ ?? '—'}
            </span>
            <span>
              <TermTooltip termId="rhr">RHR</TermTooltip> <TermTooltip termId="z_score">z</TermTooltip>:{' '}
              {readiness.components.rhrZ ?? '—'}
            </span>
            <span>
              <TermTooltip termId="sleep_debt">{t('coach.signals.debt7d')}</TermTooltip>:{' '}
              {readiness.components.sleepDebt7dMin != null
                ? `${readiness.components.sleepDebt7dMin}m`
                : '—'}
            </span>
          </div>
          {strainPenalty > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-amber-300/90 tabular-nums">
              {respPenalized && (
                <span>
                  <TermTooltip termId="respiratory_rate">FR</TermTooltip>{' '}
                  <TermTooltip termId="z_score">z</TermTooltip>: {readiness.components.respiratoryZ}
                </span>
              )}
              {tempPenalized && (
                <span>
                  <TermTooltip termId="skin_temp">ΔTemp</TermTooltip>: +
                  {readiness.components.skinTempDeltaC!.toFixed(2)}°C
                </span>
              )}
              <span className="text-rose-300 font-medium">(-{strainPenalty} pts)</span>
            </div>
          )}
        </div>

        {/* Deterministic Signals Strip */}
        <div className="flex-1 min-w-[240px] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-violet-400" />
              <span>
                <TermTooltip termId="deterministic_signals">{t('coach.signals.deterministicTitle')}</TermTooltip>{' '}
                {t('coach.signals.ofPeriod', { count: signals.length })}
              </span>
            </h3>
            {dataQuality.lowCoverageMetrics.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-950 border border-zinc-800 text-[10px] text-zinc-400">
                <Info className="w-3 h-3 text-amber-400" />
                <span>
                  <TermTooltip termId="coverage">{t('coach.signals.lowCoverage')}</TermTooltip>:{' '}
                  {dataQuality.lowCoverageMetrics.join(', ')}
                </span>
              </span>
            )}
          </div>

          {signals.length === 0 ? (
            <div className="rounded-xl bg-zinc-950/60 border border-zinc-800/80 px-3.5 py-3 flex items-center gap-2 text-xs text-zinc-400">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {t('coach.signals.empty')}
              </span>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {signals.map((sig) => {
                const st = SEVERITY_STYLES[sig.severity];
                const Icon =
                  sig.severity === 'alert' || sig.severity === 'warning'
                    ? AlertTriangle
                    : sig.direction === 'up'
                      ? TrendingUp
                      : sig.direction === 'down'
                        ? TrendingDown
                        : CheckCircle2;
                return (
                  <div
                    key={sig.id}
                    className={`relative flex flex-col gap-1 text-left rounded-xl border p-2.5 transition-colors ${st.box}`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectPreset(sig.preset)}
                      className="absolute -inset-px rounded-xl cursor-pointer focus:outline-none focus:ring-2 focus:ring-violet-400/60"
                      aria-label={t('coach.signals.openPresetAria', { title: sig.title, preset: presetShort(sig.preset) })}
                    />
                    <div className="relative z-10 pointer-events-none flex items-start justify-between gap-1.5">
                      <span className={`text-xs font-semibold flex items-center gap-1.5 ${st.title}`}>
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="line-clamp-1 pointer-events-auto">
                          <AnnotatedText text={sig.title} />
                        </span>
                      </span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${st.badge}`}>
                        {presetShort(sig.preset)}
                      </span>
                    </div>
                    <p className="relative z-10 pointer-events-none text-[11px] text-zinc-300/90 leading-snug line-clamp-2 [&_button]:pointer-events-auto">
                      <AnnotatedText text={sig.summary} />
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
