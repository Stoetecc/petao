import { Info } from 'lucide-react';
import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CoachAnalyticsResponseDTO,
  CoachCorrelationPointDTO,
} from '../../../../shared/types.js';
import { formatDateIso } from '../../../lib/format.js';
import {
  buildClockAxisTicks,
  formatCorrelationMetricTick,
  formatCorrelationMetricValue,
  getCorrelationMetricLabel,
} from '../../../lib/synergy-format.js';
import { useI18n } from '../../../i18n/index.js';
import { AnnotatedText, TermTooltip } from '../../TermTooltip.js';
import { ConditionedCards } from './ConditionedCards.js';

function SynergyPointTooltip({
  active,
  payload,
  metricA,
  metricB,
}: {
  active?: boolean;
  payload?: Array<{ payload?: CoachCorrelationPointDTO }>;
  metricA: string;
  metricB: string;
}) {
  const { locale } = useI18n();
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="rounded-xl bg-zinc-950 border border-zinc-700 px-3 py-2 text-[11px] shadow-lg space-y-1">
      <div className="text-[10px] text-zinc-400 mb-1 tabular-nums">
        {formatDateIso(point.dateIso)}
      </div>
      <div className="flex items-center justify-between gap-3 tabular-nums">
        <span className="text-zinc-400">{getCorrelationMetricLabel(metricA, locale)}</span>
        <span className="font-medium text-zinc-100">
          {formatCorrelationMetricValue(metricA, point.x, locale)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3 tabular-nums">
        <span className="text-zinc-400">{getCorrelationMetricLabel(metricB, locale)}</span>
        <span className="font-medium text-zinc-100">
          {formatCorrelationMetricValue(metricB, point.y, locale)}
        </span>
      </div>
    </div>
  );
}

export function SynergiesPresetView({
  data,
}: {
  data: CoachAnalyticsResponseDTO['presets']['synergies'];
}) {
  const { locale, t } = useI18n();
  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 px-3 py-2 flex items-center gap-2 text-[11px] text-zinc-400">
        <Info className="w-3.5 h-3.5 text-violet-400 shrink-0" />
        <span>
          {t('preset.syn.bannerPrefix', { days: data.windowDays })} (
          <TermTooltip termId="sample_size">n ≥ 14</TermTooltip>,{' '}
          <TermTooltip termId="coverage">{t('preset.syn.coverageMin')}</TermTooltip>,{' '}
          <TermTooltip termId="spearman_rho">{t('preset.syn.rhoMin')}</TermTooltip>).{' '}
          <strong className="text-zinc-300">{t('preset.syn.correlationNotCausation')}</strong>.
        </span>
      </div>

      {/* Spearman multi-lag correlations */}
      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-zinc-300">
          {t('preset.syn.correlationsTitlePrefix')}{' '}
          <TermTooltip termId="lag">{t('preset.syn.lagTerm')}</TermTooltip> (
          {data.correlations.length})
        </h4>

        {data.correlations.length === 0 ? (
          <div className="rounded-xl bg-zinc-950/60 border border-zinc-800/80 p-4 text-xs text-zinc-500">
            {t('preset.syn.correlationsEmpty')}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {data.correlations.map((corr) => {
              const isPos = corr.direction === 'positive';
              const isClockX = corr.metricA === 'sleepStartAt';
              const clockTicks = isClockX
                ? buildClockAxisTicks(corr.points.map((p) => p.x))
                : undefined;
              return (
                <div
                  key={corr.id}
                  className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[10px] text-zinc-500 uppercase tracking-wide">
                        {corr.domainA} → {corr.domainB}
                      </div>
                      <h5 className="text-xs font-semibold text-zinc-100">
                        <AnnotatedText text={corr.label} />
                      </h5>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums shrink-0 ${
                        isPos
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      }`}
                    >
                      <TermTooltip termId="spearman_rho">ρ</TermTooltip>{' '}
                      {corr.rho > 0 ? `+${corr.rho}` : corr.rho}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-[11px] text-zinc-400 tabular-nums">
                    <span>
                      <TermTooltip termId="sample_size">n = {corr.n}</TermTooltip>
                    </span>
                    <span>
                      <TermTooltip termId="coverage">{t('preset.syn.coverageLabel')}</TermTooltip>{' '}
                      {Math.round(corr.coverage * 100)}%
                    </span>
                    <span>
                      <TermTooltip termId="lag">{t('preset.syn.lagLabel')}</TermTooltip>:{' '}
                      {corr.lagDays === 0 ? '0d' : `+${corr.lagDays}d`}
                    </span>
                  </div>

                  {corr.points.length >= 6 && (
                    <div className="h-44 sm:h-48 w-full pt-1">
                      <ResponsiveContainer width="100%" height="100%">
                        <ScatterChart margin={{ top: 6, right: 12, bottom: 0, left: -16 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                          <XAxis
                            type="number"
                            dataKey="x"
                            name={getCorrelationMetricLabel(corr.metricA, locale)}
                            tick={{ fill: '#a1a1aa', fontSize: 10 }}
                            tickFormatter={(v) => formatCorrelationMetricTick(corr.metricA, Number(v))}
                            ticks={clockTicks && clockTicks.length > 0 ? clockTicks : undefined}
                            domain={
                              clockTicks && clockTicks.length >= 2
                                ? [clockTicks[0]!, clockTicks[clockTicks.length - 1]!]
                                : ['auto', 'auto']
                            }
                          />
                          <YAxis
                            type="number"
                            dataKey="y"
                            name={getCorrelationMetricLabel(corr.metricB, locale)}
                            tick={{ fill: '#a1a1aa', fontSize: 10 }}
                            tickFormatter={(v) => formatCorrelationMetricTick(corr.metricB, Number(v))}
                            domain={['auto', 'auto']}
                          />
                          <Tooltip
                            cursor={{ strokeDasharray: '3 3', stroke: '#52525b' }}
                            content={
                              <SynergyPointTooltip
                                metricA={corr.metricA}
                                metricB={corr.metricB}
                              />
                            }
                          />
                          <Scatter
                            data={corr.points}
                            fill={isPos ? '#34d399' : '#fbbf24'}
                            fillOpacity={0.75}
                          />
                        </ScatterChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* All Conditioned Comparisons */}
      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-zinc-300">
          {t('preset.syn.conditionedTitlePrefix')}{' '}
          <TermTooltip termId="conditioned_comparison">
            {t('preset.syn.conditionedTerm')}
          </TermTooltip>{' '}
          ({data.conditioned.length})
        </h4>
        <ConditionedCards
          items={data.conditioned}
          emptyMessage={t('preset.syn.conditionedEmpty')}
        />
      </div>
    </div>
  );
}
