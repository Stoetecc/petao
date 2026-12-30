import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CoachAnalyticsResponseDTO,
  CoachEnergyBarMetric,
} from '../../../../shared/types.js';
import { useI18n } from '../../../i18n/index.js';
import { formatDateIso, formatNumber } from '../../../lib/format.js';
import { TermTooltip } from '../../TermTooltip.js';

export function BodyEnergyPresetView({
  data,
  energyBar,
  onChangeEnergyBar,
}: {
  data: CoachAnalyticsResponseDTO['presets']['bodyEnergy'];
  energyBar: CoachEnergyBarMetric;
  onChangeEnergyBar: (metric: CoachEnergyBarMetric) => void;
}) {
  const { t } = useI18n();
  const { kpis, series } = data;

  const pct = Math.min(100, Math.round(kpis.stepsPctComplete));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="ema">{t('preset.body.emaWeight')}</TermTooltip>{' '}
            {t('preset.body.realTrend')}
          </div>
          <div className="text-xl font-bold text-cyan-300">
            {kpis.emaWeightKg !== null ? `${kpis.emaWeightKg} kg` : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.body.latest')}: {kpis.latestWeightKg !== null ? `${kpis.latestWeightKg} kg` : '—'}
            {kpis.weeklyRateKg !== null
              ? ` · ${kpis.weeklyRateKg > 0 ? `+${kpis.weeklyRateKg}` : kpis.weeklyRateKg} ${t('preset.body.kgPerWeek')}`
              : ''}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">{t('preset.body.goalAndComp')}</div>
          <div className="text-sm font-semibold text-zinc-100">
            {kpis.goalWeightKg !== null
              ? t('preset.body.goalWeight', { kg: kpis.goalWeightKg })
              : t('preset.body.noGoal')}
            {kpis.goalDeltaKg !== null && (
              <span className="text-zinc-400 font-normal">
                {' '}
                ({kpis.goalDeltaKg > 0 ? `+${kpis.goalDeltaKg}` : kpis.goalDeltaKg} kg)
              </span>
            )}
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.body.bodyFat')}:{' '}
            {kpis.latestBodyFatPct !== null ? `${kpis.latestBodyFatPct}%` : '—'}
            {kpis.leanMassKg !== null ? (
              <>
                {' '}
                · <TermTooltip termId="lean_mass">{t('preset.body.leanMass')}</TermTooltip>:{' '}
                {kpis.leanMassKg} kg
              </>
            ) : (
              ''
            )}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">{t('preset.body.metabolicProfile')}</div>
          <div className="text-sm font-semibold text-zinc-100">
            <TermTooltip termId="bmr">BMR</TermTooltip>:{' '}
            {kpis.bmrKcal !== null ? `${kpis.bmrKcal} kcal` : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            <TermTooltip termId="imc">{t('preset.body.bmi')}</TermTooltip>: {kpis.bmi ?? '—'} ·{' '}
            <TermTooltip termId="ffmi">FFMI</TermTooltip>: {kpis.ffmi ?? '—'}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1.5 tabular-nums">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-zinc-400">{t('preset.body.weeklySteps')}</span>
            <span className="text-emerald-300 font-mono">{kpis.stepsPctComplete}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden">
            <div className="h-full bg-emerald-400 rounded-full" style={{ width: `${pct}%` }} />
          </div>
          <div className="text-[10px] text-zinc-500">
            {formatNumber(kpis.weekToDateSteps)} / {formatNumber(kpis.stepsWeeklyGoal)} ·{' '}
            {t('preset.body.streakWeeks', { count: kpis.stepsStreakWeeks })}
          </div>
        </div>
      </div>

      {/* EMA Weight + Steps/Calories Chart */}
      <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-zinc-200">
              {t('preset.body.chartTitlePrefix')}{' '}
              <TermTooltip termId="ema">{t('preset.body.emaCurve')}</TermTooltip> ×{' '}
              {energyBar === 'steps' ? t('preset.body.dailySteps') : t('preset.body.activeKcal')}
            </h4>
            <p className="text-[11px] text-zinc-500">
              {t('preset.body.chartSubPrefix')}{' '}
              <TermTooltip termId="ema">{t('preset.body.emaTrend')}</TermTooltip>{' '}
              {t('preset.body.chartSubSuffix')}
            </p>
          </div>
          <div className="flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onChangeEnergyBar('steps')}
              className={`px-2 py-0.5 rounded-md cursor-pointer ${
                energyBar === 'steps' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
              }`}
            >
              {t('preset.body.stepsBtn')}
            </button>
            <button
              type="button"
              onClick={() => onChangeEnergyBar('activeCaloriesKcal')}
              className={`px-2 py-0.5 rounded-md cursor-pointer ${
                energyBar === 'activeCaloriesKcal' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
              }`}
            >
              {t('preset.body.activeKcal')}
            </button>
          </div>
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
                yAxisId="weight"
                domain={['auto', 'auto']}
                tick={{ fill: '#71717a', fontSize: 10 }}
                unit="kg"
                width={44}
              />
              <YAxis
                yAxisId="energy"
                orientation="right"
                tick={{ fill: '#71717a', fontSize: 10 }}
                width={42}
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
              {kpis.goalWeightKg !== null && (
                <ReferenceLine
                  yAxisId="weight"
                  y={kpis.goalWeightKg}
                  stroke="#10b981"
                  strokeDasharray="4 4"
                />
              )}
              <Bar
                yAxisId="energy"
                dataKey={energyBar}
                name={energyBar === 'steps' ? t('preset.body.seriesSteps') : t('preset.body.activeKcal')}
                fill="#a1a1aa"
                fillOpacity={0.28}
                radius={[4, 4, 0, 0]}
              />
              <Line
                yAxisId="weight"
                type="monotone"
                dataKey="emaWeightKg"
                name={t('preset.body.seriesEmaWeight')}
                stroke="#22d3ee"
                strokeWidth={2.5}
                connectNulls
                dot={false}
              />
              <Line
                yAxisId="weight"
                type="monotone"
                dataKey="rawWeightKg"
                name={t('preset.body.seriesRawWeight')}
                stroke="#e4e4e7"
                strokeWidth={0}
                strokeOpacity={0}
                dot={{ r: 3.5, fill: '#f4f4f5', stroke: '#0891b2', strokeWidth: 1.5 }}
                connectNulls={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
