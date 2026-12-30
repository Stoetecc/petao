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
import type { CoachAnalyticsResponseDTO } from '../../../../shared/types.js';
import { useI18n } from '../../../i18n/index.js';
import { formatDateIso } from '../../../lib/format.js';
import { TermTooltip } from '../../TermTooltip.js';
import { NocturnalMetricsStrip } from '../NocturnalMetricsStrip.js';
import { ConditionedCards } from './ConditionedCards.js';

function formatMinToHm(min: number | null): string {
  if (min === null) return '—';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function SleepAutonomicPresetView({
  data,
}: {
  data: CoachAnalyticsResponseDTO['presets']['sleepAutonomic'];
}) {
  const { t } = useI18n();
  const { kpis, series, conditioned } = data;
  const goalHours = Math.round((kpis.goalMinutes / 60) * 10) / 10;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">{t('preset.sleep.avgSleep')}</div>
          <div className="text-xl font-bold text-zinc-100">{formatMinToHm(kpis.avgDurationMin)}</div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.sleep.goal', { goal: formatMinToHm(kpis.goalMinutes) })}
            {kpis.deltaPrevMin !== null
              ? ` · ${kpis.deltaPrevMin > 0 ? `+${kpis.deltaPrevMin}` : kpis.deltaPrevMin}m ${t('preset.sleep.vsPrev')}`
              : ''}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="sleep_debt">{t('preset.sleep.debt7d')}</TermTooltip>
          </div>
          <div
            className={`text-xl font-bold ${
              (kpis.debt7dMin ?? 0) >= 300
                ? 'text-rose-400'
                : (kpis.debt7dMin ?? 0) >= 180
                  ? 'text-amber-300'
                  : 'text-emerald-300'
            }`}
          >
            {kpis.debt7dMin !== null ? formatMinToHm(kpis.debt7dMin) : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.sleep.preWorkoutDays', { count: kpis.preWorkoutDays })}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">{t('preset.sleep.stages')}</div>
          <div className="text-sm font-semibold text-zinc-100">
            <TermTooltip termId="sleep_deep">{t('preset.sleep.deepShort')}</TermTooltip>{' '}
            {kpis.deepPct ?? '—'}% · <TermTooltip termId="sleep_rem">REM</TermTooltip>{' '}
            {kpis.remPct ?? '—'}%
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.sleep.awake', { pct: kpis.awakePct ?? '—' })}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="circadian_regularity">{t('preset.sleep.regularity')}</TermTooltip>
          </div>
          <div className="text-sm font-semibold text-zinc-100">
            {kpis.avgBedtime ?? '—'} → {kpis.avgWaketime ?? '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.sleep.bedtimeStd', {
              val: kpis.bedtimeStdMin !== null ? `±${kpis.bedtimeStdMin} min` : '—',
            })}
            {kpis.weekendDeltaMin !== null
              ? ` · ${t('preset.sleep.weekend')}: ${kpis.weekendDeltaMin > 0 ? `+${kpis.weekendDeltaMin}` : kpis.weekendDeltaMin}m`
              : ''}
          </div>
        </div>
      </div>

      <NocturnalMetricsStrip
        respiratoryRateBrpm={kpis.respiratoryRateBrpm}
        respiratoryRateZ={kpis.respiratoryRateZ}
        skinTempDeviationC={kpis.skinTempDeviationC}
        spo2AvgPct={kpis.spo2AvgPct}
      />

      {/* Sleep + HRV Chart */}
      <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3.5 space-y-3">
        <div>
          <h4 className="text-xs font-semibold text-zinc-200">
            {t('preset.sleep.chartTitlePrefix')} <TermTooltip termId="hrv">HRV</TermTooltip>{' '}
            {t('preset.sleep.chartTitleSuffix')}
          </h4>
          <p className="text-[11px] text-zinc-500">
            {t('preset.sleep.chartSubtitle', { hours: goalHours })}
          </p>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
              <XAxis
                dataKey="dateIso"
                tick={{ fill: '#71717a', fontSize: 10 }}
                tickFormatter={(v: string) => formatDateIso(v).slice(0, 5)}
                minTickGap={20}
              />
              <YAxis
                yAxisId="sleep"
                tick={{ fill: '#71717a', fontSize: 10 }}
                unit="h"
                width={34}
              />
              <YAxis
                yAxisId="hrv"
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
              <ReferenceLine
                yAxisId="sleep"
                y={goalHours}
                stroke="#38bdf8"
                strokeDasharray="4 4"
              />
              <Bar
                yAxisId="sleep"
                dataKey="sleepHours"
                name={t('preset.sleep.seriesSleepHours')}
                fill="#38bdf8"
                radius={[4, 4, 0, 0]}
              >
                {series.map((entry) => (
                  <Cell
                    key={entry.dateIso}
                    fill={
                      entry.preWorkout
                        ? '#f59e0b'
                        : entry.inPeriod
                          ? '#0ea5e9'
                          : '#3f3f46'
                    }
                    fillOpacity={entry.inPeriod || entry.preWorkout ? 0.85 : 0.45}
                  />
                ))}
              </Bar>
              <Line
                yAxisId="hrv"
                type="monotone"
                dataKey="hrvMs"
                name="HRV (ms)"
                stroke="#a78bfa"
                strokeWidth={2}
                connectNulls
                dot={{ r: 2 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Conditioned Comparisons */}
      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-zinc-300">
          <TermTooltip termId="conditioned_comparison">
            {t('preset.sleep.conditionedTerm')}
          </TermTooltip>{' '}
          {t('preset.sleep.conditionedSuffix')}
        </h4>
        <ConditionedCards
          items={conditioned}
          emptyMessage={t('preset.sleep.conditionedEmpty')}
        />
      </div>
    </div>
  );
}
