import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CoachAnalyticsResponseDTO,
  CoachAutonomicMetric,
  CoachLoadMetric,
} from '../../../../shared/types.js';
import { useI18n } from '../../../i18n/index.js';
import type { TranslationKey } from '../../../i18n/types.js';
import { formatDateIso } from '../../../lib/format.js';
import { AnnotatedText, TermTooltip } from '../../TermTooltip.js';
import { ConditionedCards } from './ConditionedCards.js';

const STATUS_BADGE: Record<
  CoachAnalyticsResponseDTO['presets']['assimilation']['status'],
  { labelKey: TranslationKey; cls: string }
> = {
  asimilando: {
    labelKey: 'preset.assim.statusAssimilating',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  carga_alta_asimilada: {
    labelKey: 'preset.assim.statusHighLoad',
    cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  fatiga_acumulada: {
    labelKey: 'preset.assim.statusFatigue',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  },
  descarga: {
    labelKey: 'preset.assim.statusDeload',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  sin_datos: {
    labelKey: 'preset.assim.statusNoData',
    cls: 'bg-zinc-800 text-zinc-400 border-zinc-700',
  },
};

export function AssimilationPresetView({
  data,
  autonomicMetric,
  onChangeAutonomicMetric,
  loadMetric,
  onChangeLoadMetric,
}: {
  data: CoachAnalyticsResponseDTO['presets']['assimilation'];
  autonomicMetric: CoachAutonomicMetric;
  onChangeAutonomicMetric: (metric: CoachAutonomicMetric) => void;
  loadMetric: CoachLoadMetric;
  onChangeLoadMetric: (metric: CoachLoadMetric) => void;
}) {
  const { t } = useI18n();
  const statusMeta = STATUS_BADGE[data.status];
  const base = autonomicMetric === 'hrv' ? data.hrvBaseline30d : data.rhrBaseline30d;
  const hasLoadScore = data.series.some((p) => p.loadScore > 0);
  const effectiveLoadKey = loadMetric === 'loadScore' && hasLoadScore ? 'loadScore' : 'activeMinutes';

  return (
    <div className="space-y-4">
      {/* Status + KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="col-span-2 lg:col-span-1 rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1.5">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="assimilation">{t('preset.assim.statusTitle')}</TermTooltip>
          </div>
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${statusMeta.cls}`}
          >
            {t(statusMeta.labelKey)}
          </span>
          <p className="text-[11px] text-zinc-400 leading-snug">
            <AnnotatedText text={data.statusSummary} />
          </p>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="acwr">ACWR</TermTooltip> {t('preset.assim.training')}
          </div>
          <div className="text-xl font-bold text-zinc-100">
            {data.trainingAcwr.ratio !== null ? `${data.trainingAcwr.ratio}×` : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.assim.trainingAcwrSub', {
              acute: data.trainingAcwr.acute7dLoad ?? '—',
              base: data.trainingAcwr.chronic28dWeeklyLoad ?? '—',
            })}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="acwr">ACWR</TermTooltip> {t('preset.assim.activity')}
          </div>
          <div className="text-xl font-bold text-zinc-100">
            {data.activityAcwr.ratio !== null ? `${data.activityAcwr.ratio}×` : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            7d: {data.activityAcwr.acute7dAvgMin ?? '—'}m/d · 28d:{' '}
            {data.activityAcwr.chronic28dAvgMin ?? '—'}m/d
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">
            {autonomicMetric === 'hrv' ? (
              <>
                <TermTooltip termId="hrv">HRV</TermTooltip> {t('preset.assim.vsBase30d')}
              </>
            ) : (
              <>
                <TermTooltip termId="rhr">{t('preset.assim.rhr')}</TermTooltip>{' '}
                {t('preset.assim.vsBase30d')}
              </>
            )}
          </div>
          <div className="text-xl font-bold text-zinc-100">
            {base.current ?? '—'}{' '}
            <span className="text-xs font-normal text-zinc-400">
              {autonomicMetric === 'hrv' ? 'ms' : t('preset.assim.bpmUnit')}
            </span>
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.assim.baseLabel')}: {base.mean ?? '—'} ± {base.std ?? '—'} ·{' '}
            <TermTooltip termId="z_score">z</TermTooltip>: {base.zScore ?? '—'}
          </div>
        </div>
      </div>

      {/* Dual-axis Chart */}
      <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-zinc-200">
              {t('preset.assim.chartTitlePrefix')} ×{' '}
              {autonomicMetric === 'hrv' ? (
                <>
                  <TermTooltip termId="hrv">HRV</TermTooltip> (ms)
                </>
              ) : (
                <>
                  <TermTooltip termId="rhr">{t('preset.assim.rhr')}</TermTooltip> (
                  {t('preset.assim.bpmUnit')})
                </>
              )}
            </h4>
            <p className="text-[11px] text-zinc-500">
              {t('preset.assim.bandPrefix')}:{' '}
              <TermTooltip termId="baseline_sigma">{t('preset.assim.bandTerm')}</TermTooltip> (
              {base.bandLow ?? '—'}–{base.bandHigh ?? '—'}). {t('preset.assim.bandSuffix')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {hasLoadScore && (
              <div className="flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => onChangeLoadMetric('loadScore')}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    effectiveLoadKey === 'loadScore'
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400'
                  }`}
                >
                  {t('preset.assim.loadScore')}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLoadMetric('activeMinutes')}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    effectiveLoadKey === 'activeMinutes'
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400'
                  }`}
                >
                  {t('preset.assim.activeMinutes')}
                </button>
              </div>
            )}
            <div className="flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => onChangeAutonomicMetric('hrv')}
                className={`px-2 py-0.5 rounded-md cursor-pointer ${
                  autonomicMetric === 'hrv' ? 'bg-sky-500/20 text-sky-200' : 'text-zinc-400'
                }`}
              >
                HRV
              </button>
              <button
                type="button"
                onClick={() => onChangeAutonomicMetric('rhr')}
                className={`px-2 py-0.5 rounded-md cursor-pointer ${
                  autonomicMetric === 'rhr' ? 'bg-rose-500/20 text-rose-200' : 'text-zinc-400'
                }`}
              >
                {t('preset.assim.rhrShort')}
              </button>
            </div>
          </div>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data.series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
              <XAxis
                dataKey="dateIso"
                tick={{ fill: '#71717a', fontSize: 10 }}
                tickFormatter={(v: string) => formatDateIso(v).slice(0, 5)}
                minTickGap={20}
              />
              <YAxis
                yAxisId="load"
                tick={{ fill: '#71717a', fontSize: 10 }}
                width={34}
              />
              <YAxis
                yAxisId="auto"
                orientation="right"
                domain={['auto', 'auto']}
                tick={{ fill: '#71717a', fontSize: 10 }}
                width={38}
              />
              <Tooltip
                labelFormatter={(v) => formatDateIso(String(v))}
                contentStyle={{
                  backgroundColor: '#09090b',
                  borderColor: '#27272a',
                  borderRadius: '0.75rem',
                  fontSize: '11px',
                }}
              />
              {base.bandLow !== null && base.bandHigh !== null && (
                <ReferenceArea
                  yAxisId="auto"
                  y1={base.bandLow}
                  y2={base.bandHigh}
                  fill="#52525b"
                  fillOpacity={0.18}
                />
              )}
              {base.mean !== null && (
                <ReferenceLine
                  yAxisId="auto"
                  y={base.mean}
                  stroke="#71717a"
                  strokeDasharray="4 4"
                />
              )}
              <Bar
                yAxisId="load"
                dataKey={effectiveLoadKey}
                name={
                  effectiveLoadKey === 'loadScore'
                    ? t('preset.assim.loadScore')
                    : t('preset.assim.activeMinutes')
                }
                fill="#a78bfa"
                radius={[4, 4, 0, 0]}
              >
                {data.series.map((entry) => (
                  <Cell
                    key={entry.dateIso}
                    fill={entry.inPeriod ? '#8b5cf6' : '#3f3f46'}
                    fillOpacity={entry.inPeriod ? 0.85 : 0.45}
                  />
                ))}
              </Bar>
              <Line
                yAxisId="auto"
                type="monotone"
                dataKey={autonomicMetric === 'hrv' ? 'hrvMs' : 'rhrBpm'}
                name={autonomicMetric === 'hrv' ? 'HRV (ms)' : t('preset.assim.rhrSeriesName')}
                stroke={autonomicMetric === 'hrv' ? '#38bdf8' : '#fb7185'}
                strokeWidth={2}
                connectNulls
                dot={{ r: 2 }}
              />
              {autonomicMetric === 'hrv' && (
                <Line
                  yAxisId="auto"
                  type="monotone"
                  dataKey="hrvAvg7d"
                  name={t('preset.assim.hrvAvg7dSeries')}
                  stroke="#a5b4fc"
                  strokeWidth={1.5}
                  strokeDasharray="3 3"
                  connectNulls
                  dot={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Conditioned post-load comparisons */}
      {data.conditioned.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold text-zinc-300">
            <TermTooltip termId="autonomic">{t('preset.assim.autonomicResponse')}</TermTooltip>{' '}
            {t('preset.assim.conditionedAfterLoad')} (
            <TermTooltip termId="lag">+24 h / +48 h</TermTooltip>)
          </h4>
          <ConditionedCards items={data.conditioned} />
        </div>
      )}
    </div>
  );
}
