import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { WorkoutTelemetryResponseDTO } from '../../../../shared/types.js';
import { formatPace } from '../../../lib/fitness-constants.js';
import { useI18n } from '../../../i18n/index.js';
import { TermTooltip } from '../../TermTooltip.js';

export type TelemetryChartMetric = 'hrBpm' | 'paceSecPerKm' | 'cadenceSpm';
export type TelemetryChartXAxis = 'dist' | 'time';

export interface TelemetryChartPoint {
  idx: number;
  tMin: number;
  distKm: number | null;
  altMeters: number | null;
  hrBpm: number | null;
  paceSecPerKm: number | null;
  cadenceSpm: number | null;
}

function formatSplitDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface WorkoutTelemetryChartAndSplitsProps {
  chartData: TelemetryChartPoint[];
  splits: WorkoutTelemetryResponseDTO['splits'];
  bestPace: number | null;
  effectiveMetric: TelemetryChartMetric;
  effectiveXAxis: TelemetryChartXAxis;
  hasDistData: boolean;
  hasPace: boolean;
  hasCadence: boolean;
  hasAlt: boolean;
  isPlaying: boolean;
  activeIndex: number | null;
  onActiveIndexChange: (idx: number | null) => void;
  onChartMetricChange: (metric: TelemetryChartMetric) => void;
  onChartXAxisChange: (axis: TelemetryChartXAxis) => void;
}

export function WorkoutTelemetryChartAndSplits({
  chartData,
  splits,
  bestPace,
  effectiveMetric,
  effectiveXAxis,
  hasDistData,
  hasPace,
  hasCadence,
  hasAlt,
  isPlaying,
  activeIndex,
  onActiveIndexChange,
  onChartMetricChange,
  onChartXAxisChange,
}: WorkoutTelemetryChartAndSplitsProps) {
  const { t } = useI18n();
  const maxSplitPace =
    splits.length > 0 ? Math.max(...splits.map((s) => s.paceSecPerKm)) : 1;
  const minSplitPace =
    splits.length > 0 ? Math.min(...splits.map((s) => s.paceSecPerKm)) : 1;

  return (
    <>
      {chartData.length >= 2 && (
        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="inline-flex rounded-md bg-zinc-900 border border-zinc-800 p-0.5">
              <button
                type="button"
                onClick={() => onChartMetricChange('hrBpm')}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  effectiveMetric === 'hrBpm' ? 'bg-rose-500/20 text-rose-200 font-medium' : 'text-zinc-400'
                }`}
              >
                {t('telemetry.metricHr')}
              </button>
              {hasPace && (
                <button
                  type="button"
                  onClick={() => onChartMetricChange('paceSecPerKm')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    effectiveMetric === 'paceSecPerKm' ? 'bg-emerald-500/20 text-emerald-200 font-medium' : 'text-zinc-400'
                  }`}
                >
                  {t('telemetry.metricPace')}
                </button>
              )}
              {hasCadence && (
                <button
                  type="button"
                  onClick={() => onChartMetricChange('cadenceSpm')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    effectiveMetric === 'cadenceSpm' ? 'bg-sky-500/20 text-sky-200 font-medium' : 'text-zinc-400'
                  }`}
                >
                  {t('telemetry.metricCadence')}
                </button>
              )}
            </div>

            {hasDistData && (
              <div className="inline-flex rounded-md bg-zinc-900 border border-zinc-800 p-0.5">
                <button
                  type="button"
                  onClick={() => onChartXAxisChange('dist')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    effectiveXAxis === 'dist' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
                  }`}
                >
                  km
                </button>
                <button
                  type="button"
                  onClick={() => onChartXAxisChange('time')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    effectiveXAxis === 'time' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
                  }`}
                >
                  min
                </button>
              </div>
            )}
          </div>

          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={chartData}
                onMouseMove={(state) => {
                  if (isPlaying) return;
                  const idx = state?.activeTooltipIndex;
                  if (typeof idx === 'number' && idx >= 0 && idx < chartData.length) {
                    onActiveIndexChange(idx);
                  }
                }}
                onMouseLeave={() => {
                  if (!isPlaying) onActiveIndexChange(null);
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis
                  dataKey={effectiveXAxis === 'dist' ? 'distKm' : 'tMin'}
                  tick={{ fill: '#71717a', fontSize: 10 }}
                  unit={effectiveXAxis === 'dist' ? ' km' : ' m'}
                  minTickGap={22}
                />
                <YAxis
                  yAxisId="main"
                  reversed={effectiveMetric === 'paceSecPerKm'}
                  domain={['auto', 'auto']}
                  tick={{ fill: '#71717a', fontSize: 10 }}
                  tickFormatter={(v: number) =>
                    effectiveMetric === 'paceSecPerKm' ? formatSplitDuration(Math.round(v)) : String(Math.round(v))
                  }
                  width={38}
                />
                {hasAlt && (
                  <YAxis
                    yAxisId="alt"
                    orientation="right"
                    domain={['auto', 'auto']}
                    tick={{ fill: '#71717a', fontSize: 9 }}
                    unit="m"
                    width={36}
                  />
                )}
                <Tooltip
                  labelFormatter={(v) =>
                    effectiveXAxis === 'dist' ? `${v} km` : `${v} min`
                  }
                  formatter={(value: unknown, name: string) => {
                    const num = Number(value);
                    if (!Number.isFinite(num)) return ['—', name];
                    if (name === t('telemetry.metricPace')) return [formatPace(Math.round(num)), name];
                    if (name === t('telemetry.altitude')) return [`${Math.round(num)} m`, name];
                    if (name === t('telemetry.metricCadence')) return [`${Math.round(num)} spm`, name];
                    return [`${Math.round(num)} bpm`, name];
                  }}
                  contentStyle={{
                    backgroundColor: '#09090b',
                    borderColor: '#27272a',
                    borderRadius: '0.75rem',
                    fontSize: '11px',
                  }}
                />
                {activeIndex !== null && chartData[activeIndex] && (() => {
                  const pt = chartData[activeIndex]!;
                  const xVal = effectiveXAxis === 'dist' ? pt.distKm : pt.tMin;
                  return xVal !== null ? (
                    <ReferenceLine
                      x={xVal}
                      yAxisId="main"
                      stroke="#2dd4bf"
                      strokeDasharray="3 3"
                      strokeWidth={1.5}
                    />
                  ) : null;
                })()}
                {hasAlt && (
                  <Area
                    yAxisId="alt"
                    type="monotone"
                    dataKey="altMeters"
                    name={t('telemetry.altitude')}
                    fill="#f59e0b"
                    fillOpacity={0.12}
                    stroke="#f59e0b"
                    strokeOpacity={0.45}
                    strokeWidth={1.25}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
                <Line
                  yAxisId="main"
                  type="monotone"
                  dataKey={effectiveMetric}
                  name={
                    effectiveMetric === 'hrBpm'
                      ? t('telemetry.metricHr')
                      : effectiveMetric === 'paceSecPerKm'
                        ? t('telemetry.metricPace')
                        : t('telemetry.metricCadence')
                  }
                  stroke={
                    effectiveMetric === 'hrBpm'
                      ? '#fb7185'
                      : effectiveMetric === 'paceSecPerKm'
                        ? '#10b981'
                        : '#38bdf8'
                  }
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {splits.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-zinc-300">
              <TermTooltip termId="pacing_splits">{t('telemetry.splitsTitle')}</TermTooltip>
            </span>
            {bestPace !== null && (
              <span className="text-[10px] text-emerald-300 tabular-nums">
                {t('telemetry.bestKm', { pace: formatPace(bestPace) })}
              </span>
            )}
          </div>
          <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5">
            {splits.map((s) => {
              const span = Math.max(1, maxSplitPace - minSplitPace);
              const speedRatio = 1 - (s.paceSecPerKm - minSplitPace) / span;
              const barWidthPct = Math.round(35 + speedRatio * 65);
              const isFastest = !s.isPartial && bestPace !== null && s.paceSecPerKm === bestPace;
              return (
                <div
                  key={`split-${s.km}-${s.isPartial ? 'p' : 'f'}`}
                  className="grid grid-cols-[44px_1fr_auto] items-center gap-2 text-[11px] tabular-nums"
                >
                  <span className="text-zinc-400 font-medium">
                    {s.isPartial ? `${(s.distanceMeters / 1000).toFixed(2)}` : `km ${s.km}`}
                  </span>
                  <div className="h-4 rounded bg-zinc-950/90 border border-zinc-800/70 overflow-hidden flex items-center relative">
                    <div
                      className={`h-full ${isFastest ? 'bg-emerald-500/45' : 'bg-sky-500/28'}`}
                      style={{ width: `${barWidthPct}%` }}
                    />
                    <span className="absolute left-1.5 text-[10px] font-medium text-zinc-100">
                      {formatPace(s.paceSecPerKm)}
                      {isFastest ? ' ⚡' : ''}
                    </span>
                  </div>
                  <div className="text-[10px] text-zinc-400 flex items-center gap-2 whitespace-nowrap">
                    {s.avgHrBpm !== null && <span className="text-rose-300">{s.avgHrBpm} bpm</span>}
                    {s.elevationGainMeters !== null && s.elevationGainMeters > 0 && (
                      <span className="text-amber-300">+{s.elevationGainMeters}m</span>
                    )}
                    {s.cadenceSpm !== null && <span className="hidden sm:inline">{s.cadenceSpm} spm</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
