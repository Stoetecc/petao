import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { BodyTelemetryDTO, BodyTelemetryWindow } from '../../../shared/types.js';
import { formatDateIso } from '../../lib/format.js';
import { TermTooltip } from '../TermTooltip.js';
import { t, useI18n } from '../../i18n/index.js';

const WINDOW_LABELS: Array<{ key: BodyTelemetryWindow; days: number | null }> = [
  { key: '30d', days: 30 },
  { key: '90d', days: 90 },
  { key: '180d', days: 180 },
  { key: '365d', days: 365 },
  { key: 'all', days: null },
];

type ChartMode = 'ema_hydration' | 'tissue_comp';

function shiftIsoSimple(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function phaseBadge(phase: BodyTelemetryDTO['tissuePartitionByWindow']['30d']['phase']): {
  label: string;
  cls: string;
} {
  switch (phase) {
    case 'recomp':
      return { label: t('body.weight.phase.recomp'), cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
    case 'clean_bulk':
      return { label: t('body.weight.phase.clean_bulk'), cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' };
    case 'hyper_bulk':
      return { label: t('body.weight.phase.hyper_bulk'), cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
    case 'muscle_preserving_cut':
      return { label: t('body.weight.phase.muscle_preserving_cut'), cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
    case 'catabolic_cut':
      return { label: t('body.weight.phase.catabolic_cut'), cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
    case 'maintenance':
      return { label: t('body.weight.phase.maintenance'), cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' };
    default:
      return { label: t('body.weight.phase.insufficient'), cls: 'bg-zinc-800 text-zinc-400 border-zinc-700' };
  }
}

export function BodyWeightAndPartitionPanel({
  telemetry,
  windowKey,
  onChangeWindow,
}: {
  telemetry: BodyTelemetryDTO;
  windowKey: BodyTelemetryWindow;
  onChangeWindow: (w: BodyTelemetryWindow) => void;
}) {
  useI18n();
  const [chartMode, setChartMode] = useState<ChartMode>('ema_hydration');

  const filteredSeries = useMemo(() => {
    const def = WINDOW_LABELS.find((w) => w.key === windowKey);
    if (!def || def.days === null) return telemetry.series;
    const cutoff = shiftIsoSimple(telemetry.todayIso, -(def.days - 1));
    return telemetry.series.filter((p) => p.dateIso >= cutoff);
  }, [telemetry.series, telemetry.todayIso, windowKey]);

  const wk = telemetry.weightKinetics;
  const comp = telemetry.composition;
  const part = telemetry.tissuePartitionByWindow[windowKey];
  const pBadge = phaseBadge(part.phase);

  const hasWeight = filteredSeries.some((p) => p.rawWeightKg !== null || p.emaWeightKg !== null);
  const hasComp = filteredSeries.some((p) => p.leanMassKg !== null || p.bodyFatPct !== null);

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            {t('body.weight.titlePre')}<TermTooltip termId="ema">EMA</TermTooltip> +{' '}
            <TermTooltip termId="hydration_noise">{t('body.weight.titleNoise')}</TermTooltip>{t('body.weight.titleMid')}
            <TermTooltip termId="tissue_partition">{t('body.weight.titlePart')}</TermTooltip>
          </h2>
          <p className="text-xs text-zinc-500">
            {t('body.weight.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 text-xs">
            {WINDOW_LABELS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => onChangeWindow(opt.key)}
                className={`px-2.5 py-1 rounded-lg tabular-nums cursor-pointer ${
                  windowKey === opt.key
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-medium'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                {opt.key === 'all' ? t('body.windowAll') : opt.key}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 4 High-Density KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 tabular-nums">
        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="ema">{t('body.weight.emaCard')}</TermTooltip> &{' '}
            <TermTooltip termId="hydration_noise">{t('body.weight.titleNoise')}</TermTooltip>
          </div>
          <div className="text-xl font-bold text-cyan-300">
            {wk.latestEmaWeightKg !== null ? `${wk.latestEmaWeightKg} kg` : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('body.weight.rawLabel')} {wk.latestRawWeightKg !== null ? `${wk.latestRawWeightKg} kg` : '—'}
            {wk.hydrationNoiseKg !== null
              ? ` · ${t('body.weight.waterLabel')} ${wk.hydrationNoiseKg > 0 ? `+${wk.hydrationNoiseKg}` : wk.hydrationNoiseKg} kg`
              : ''}
            {wk.hydrationStd30dKg !== null ? ` (σ ±${wk.hydrationStd30dKg})` : ''}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">
            {t('body.weight.weeklyRate')}<TermTooltip termId="weight_eta">{t('body.weight.etaGoal')}</TermTooltip>
          </div>
          <div className="text-xl font-bold text-zinc-100">
            {wk.weeklyRateKg !== null
              ? `${wk.weeklyRateKg > 0 ? `+${wk.weeklyRateKg}` : wk.weeklyRateKg} ${t('body.weight.rateUnit')}`
              : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {wk.weeklyRatePctBw !== null
              ? `${wk.weeklyRatePctBw > 0 ? `+${wk.weeklyRatePctBw}` : wk.weeklyRatePctBw}${t('body.weight.bwUnit')}`
              : t('body.weight.rate28d')}
            {wk.etaWeeks !== null && wk.etaDateIso
              ? t('body.weight.etaWeeks', { n: wk.etaWeeks, date: formatDateIso(wk.etaDateIso) })
              : wk.goalDeltaKg !== null
                ? t('body.weight.goalDelta', { d: wk.goalDeltaKg > 0 ? `+${wk.goalDeltaKg}` : wk.goalDeltaKg })
                : ''}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="lean_mass">{t('body.weight.leanMass')}</TermTooltip> ·{' '}
            <TermTooltip termId="ffmi">FFMI</TermTooltip>
          </div>
          <div className="text-xl font-bold text-zinc-100">
            {comp.leanMassKg !== null ? `${comp.leanMassKg} kg` : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('body.weight.fatPrefix')} {comp.latestBodyFatPct !== null ? `${comp.latestBodyFatPct}%` : '—'}
            {comp.fatMassKg !== null ? ` (${comp.fatMassKg} kg)` : ''} ·{' '}
            <TermTooltip termId="ffmi">FFMI</TermTooltip>:{' '}
            {comp.ffmi !== null ? `${comp.ffmi} (norm ${comp.normalizedFfmi})` : '—'}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] text-zinc-400">
              <TermTooltip termId="tissue_partition">{t('body.weight.partition')}</TermTooltip> ({windowKey})
            </span>
            <span className={`px-1.5 py-0.5 rounded border text-[10px] ${pBadge.cls}`}>
              {pBadge.label}
            </span>
          </div>
          <div className="text-sm font-semibold text-zinc-100">
            {part.deltaLeanMassKg !== null && part.deltaFatMassKg !== null
              ? t('body.weight.leanFatLine', {
                  lean: part.deltaLeanMassKg > 0 ? `+${part.deltaLeanMassKg}` : part.deltaLeanMassKg,
                  fat: part.deltaFatMassKg > 0 ? `+${part.deltaFatMassKg}` : part.deltaFatMassKg,
                })
              : part.deltaWeightKg !== null
                ? t('body.weight.weightDelta', { w: part.deltaWeightKg > 0 ? `+${part.deltaWeightKg}` : part.deltaWeightKg })
                : t('body.weight.notEnough')}
          </div>
          <div className="text-[10px] text-zinc-500 line-clamp-2">
            {(() => {
              if (
                part.phase === 'insufficient_data' ||
                part.deltaWeightKg === null ||
                part.deltaLeanMassKg === null ||
                part.deltaFatMassKg === null
              ) {
                return null;
              }
              const fmt = (n: number) => (n > 0 ? `+${n}` : `${n}`);
              if (part.phase === 'muscle_preserving_cut') {
                const fatPct = Math.max(
                  0,
                  Math.min(100, Math.round((-part.deltaFatMassKg / Math.abs(part.deltaWeightKg)) * 100))
                );
                return t('body.weight.summary.muscle_preserving_cut', {
                  w: fmt(part.deltaWeightKg),
                  days: part.spanDays,
                  pct: fatPct,
                  fat: fmt(part.deltaFatMassKg),
                });
              }
              return t(`body.weight.summary.${part.phase}` as Parameters<typeof t>[0], {
                w: fmt(part.deltaWeightKg),
                days: part.spanDays,
                pct: part.leanSharePct ?? 0,
                lean: fmt(part.deltaLeanMassKg),
                fat: fmt(part.deltaFatMassKg),
              });
            })()}
          </div>
        </div>
      </div>

      {/* Chart Switcher + Recharts */}
      <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-zinc-200">
            {chartMode === 'ema_hydration'
              ? t('body.weight.chartEmaTitle')
              : t('body.weight.chartCompTitle')}
          </div>
          <div className="flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setChartMode('ema_hydration')}
              className={`px-2 py-0.5 rounded-md cursor-pointer ${
                chartMode === 'ema_hydration' ? 'bg-zinc-800 text-cyan-300' : 'text-zinc-400'
              }`}
            >
              {t('body.weight.tabEma')}
            </button>
            <button
              type="button"
              onClick={() => setChartMode('tissue_comp')}
              className={`px-2 py-0.5 rounded-md cursor-pointer ${
                chartMode === 'tissue_comp' ? 'bg-zinc-800 text-emerald-300' : 'text-zinc-400'
              }`}
            >
              {t('body.weight.tabComp')}
            </button>
          </div>
        </div>

        <div className="h-64 w-full">
          {chartMode === 'ema_hydration' ? (
            !hasWeight ? (
              <div className="h-full flex items-center justify-center text-xs text-zinc-500">
                {t('body.weight.emptyWeight')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={filteredSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                  <XAxis
                    dataKey="dateIso"
                    tick={{ fill: '#71717a', fontSize: 10 }}
                    tickFormatter={(v: string) => formatDateIso(v).slice(0, 5)}
                    minTickGap={20}
                  />
                  <YAxis
                    yAxisId="weight"
                    domain={['auto', 'auto']}
                    tick={{ fill: '#71717a', fontSize: 10 }}
                    unit=" kg"
                    width={48}
                  />
                  <YAxis
                    yAxisId="noise"
                    orientation="right"
                    domain={[-2.5, 2.5]}
                    tick={{ fill: '#71717a', fontSize: 10 }}
                    unit=" kg"
                    width={44}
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
                  {telemetry.profile.goalWeightKg !== null && (
                    <ReferenceLine
                      yAxisId="weight"
                      y={telemetry.profile.goalWeightKg}
                      stroke="#10b981"
                      strokeDasharray="4 4"
                    />
                  )}
                  <ReferenceLine yAxisId="noise" y={0} stroke="#3f3f46" />
                  <Bar
                    yAxisId="noise"
                    dataKey="hydrationNoiseKg"
                    name={t('body.weight.seriesNoise')}
                    fill="#38bdf8"
                    barSize={6}
                    radius={[2, 2, 0, 0]}
                  >
                    {filteredSeries.map((entry) => (
                      <Cell
                        key={entry.dateIso}
                        fill={(entry.hydrationNoiseKg ?? 0) >= 0 ? '#38bdf8' : '#f43f5e'}
                        fillOpacity={0.35}
                      />
                    ))}
                  </Bar>
                  <Line
                    yAxisId="weight"
                    type="monotone"
                    dataKey="emaWeightKg"
                    name={t('body.weight.seriesEma')}
                    stroke="#22d3ee"
                    strokeWidth={2.5}
                    connectNulls
                    dot={false}
                  />
                  <Line
                    yAxisId="weight"
                    type="monotone"
                    dataKey="rawWeightKg"
                    name={t('body.weight.seriesRaw')}
                    stroke="#e4e4e7"
                    strokeWidth={0}
                    strokeOpacity={0}
                    dot={{ r: 3.5, fill: '#f4f4f5', stroke: '#0891b2', strokeWidth: 1.5 }}
                    connectNulls={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            )
          ) : !hasComp ? (
            <div className="h-full flex items-center justify-center text-xs text-zinc-500">
              {t('body.weight.emptyComp')}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={filteredSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis
                  dataKey="dateIso"
                  tick={{ fill: '#71717a', fontSize: 10 }}
                  tickFormatter={(v: string) => formatDateIso(v).slice(0, 5)}
                  minTickGap={20}
                />
                <YAxis
                  yAxisId="lean"
                  domain={['auto', 'auto']}
                  tick={{ fill: '#71717a', fontSize: 10 }}
                  unit=" kg"
                  width={48}
                />
                <YAxis
                  yAxisId="fat"
                  orientation="right"
                  domain={['auto', 'auto']}
                  tick={{ fill: '#71717a', fontSize: 10 }}
                  unit="%"
                  width={40}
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
                <Line
                  yAxisId="lean"
                  type="monotone"
                  dataKey="leanMassKg"
                  name={t('body.weight.seriesLean')}
                  stroke="#10b981"
                  strokeWidth={2.3}
                  connectNulls
                  dot={{ r: 2.5 }}
                />
                <Line
                  yAxisId="fat"
                  type="monotone"
                  dataKey="bodyFatPct"
                  name={t('body.weight.seriesFatBia')}
                  stroke="#f59e0b"
                  strokeWidth={2}
                  connectNulls
                  dot={{ r: 2.5 }}
                />
                <Line
                  yAxisId="fat"
                  type="monotone"
                  dataKey="rfmBodyFatPct"
                  name={t('body.weight.seriesFatRfm')}
                  stroke="#a855f7"
                  strokeWidth={1.6}
                  strokeDasharray="4 4"
                  connectNulls
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </section>
  );
}
