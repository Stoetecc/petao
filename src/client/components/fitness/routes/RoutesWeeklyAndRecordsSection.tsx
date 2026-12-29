import { Mountain, Trophy } from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CardioRoutesOverviewDTO, FitnessWorkoutDTO } from '../../../../shared/types.js';
import { formatPace } from '../../../lib/fitness-constants.js';
import { formatDateIso } from '../../../lib/format.js';
import { useI18n } from '../../../i18n/index.js';
import { TermTooltip } from '../../TermTooltip.js';
import { WorkoutHrZonesBar } from '../WorkoutRouteAndTelemetryPanel.js';
import { CardioBestEffortsSection } from '../CardioBestEffortsSection.js';

export function RoutesWeeklyAndRecordsSection(props: {
  data: CardioRoutesOverviewDTO;
  weeklyChartData: Array<CardioRoutesOverviewDTO['weeklySeries'][number] & { label: string }>;
  weeklyMetric: 'distanceKm' | 'aerobicLoadScore' | 'aerobicEfficiencyMetersPerBeat';
  setWeeklyMetric: (m: 'distanceKm' | 'aerobicLoadScore' | 'aerobicEfficiencyMetersPerBeat') => void;
  selectedWorkout: FitnessWorkoutDTO | null;
  placeFilter: string | null;
  selectWorkout: (id: number) => void;
  handleTogglePlaceFilter: (place: string | null) => void;
}) {
  const { t } = useI18n();
  const {
    data,
    weeklyChartData,
    weeklyMetric,
    setWeeklyMetric,
    selectedWorkout,
    placeFilter,
    selectWorkout,
    handleTogglePlaceFilter,
  } = props;

  return (
    <>
      {/* Evolución semanal + Zonas FC */}
      {data && (weeklyChartData.some((d) => d.sessionsCount > 0) || data.hrZones) && (
        <section className="grid lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">{t('routes.weeklyTitle')}</h2>
              <div className="inline-flex rounded-lg bg-zinc-950 border border-zinc-800 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setWeeklyMetric('distanceKm')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    weeklyMetric === 'distanceKm'
                      ? 'bg-teal-500/20 text-teal-200 font-medium'
                      : 'text-zinc-400'
                  }`}
                >
                  km
                </button>
                <button
                  type="button"
                  onClick={() => setWeeklyMetric('aerobicLoadScore')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    weeklyMetric === 'aerobicLoadScore'
                      ? 'bg-teal-500/20 text-teal-200 font-medium'
                      : 'text-zinc-400'
                  }`}
                >
                  {t('routes.metricLoad')}
                </button>
                <button
                  type="button"
                  onClick={() => setWeeklyMetric('aerobicEfficiencyMetersPerBeat')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    weeklyMetric === 'aerobicEfficiencyMetersPerBeat'
                      ? 'bg-teal-500/20 text-teal-200 font-medium'
                      : 'text-zinc-400'
                  }`}
                >
                  {t('routes.metricEfficiency')}
                </button>
              </div>
            </div>
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={weeklyChartData} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#a1a1aa', fontSize: 10 }} />
                  <YAxis yAxisId="left" tick={{ fill: '#a1a1aa', fontSize: 10 }} />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    domain={['auto', 'auto']}
                    tick={{ fill: '#fb7185', fontSize: 10 }}
                    width={32}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#09090b',
                      borderColor: '#27272a',
                      borderRadius: '0.75rem',
                      fontSize: '11px',
                    }}
                  />
                  <Bar
                    yAxisId="left"
                    dataKey={weeklyMetric}
                    name={
                      weeklyMetric === 'distanceKm'
                        ? t('routes.chartDistName')
                        : weeklyMetric === 'aerobicEfficiencyMetersPerBeat'
                          ? t('routes.chartEfficiencyName')
                          : t('routes.chartLoadName')
                    }
                    fill="#14b8a6"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="avgHrBpm"
                    name={t('routes.chartHrName')}
                    stroke="#fb7185"
                    strokeWidth={2}
                    dot={{ r: 2.5 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-3">
            <h2 className="text-sm font-semibold text-zinc-100">
              <TermTooltip termId="hr_polarization">{t('routes.polarizationTitle')}</TermTooltip>
            </h2>
            {data.hrZones ? (
              <div className="space-y-3">
                <WorkoutHrZonesBar hrZones={data.hrZones} />
                <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                  <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-2.5">
                    <span className="block text-[10px] text-zinc-500">
                      <TermTooltip termId="hr_polarization">{t('routes.baseAerobic')}</TermTooltip>
                    </span>
                    <span className="text-base font-bold text-emerald-300">
                      {data.lowIntensityPct ?? 0}%
                    </span>
                  </div>
                  <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-2.5">
                    <span className="block text-[10px] text-zinc-500">
                      <TermTooltip termId="hr_polarization">{t('routes.highIntensity')}</TermTooltip>
                    </span>
                    <span className="text-base font-bold text-amber-300">
                      {data.highIntensityPct ?? 0}%
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-zinc-500">
                {t('routes.noHrZones')}
              </p>
            )}
          </div>
        </section>
      )}

      {/* Récords personales outdoor + Zonas exploradas */}
      {data && (
        <CardioBestEffortsSection
          bestEfforts={data.bestEfforts ?? []}
          aerobicEfficiencyTrend={data.aerobicEfficiencyTrend ?? null}
          onSelectWorkout={(id) => selectWorkout(id)}
        />
      )}

      {data && (data.records.length > 0 || data.places.length > 0) && (
        <section className="grid lg:grid-cols-2 gap-4">
          {data.records.length > 0 && (
            <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-400" />
                <span>{t('routes.recordsTitle')}</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {data.records.map((rec) => (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => selectWorkout(rec.workoutId)}
                    className={`text-left rounded-xl border p-3 space-y-0.5 cursor-pointer transition-colors ${
                      selectedWorkout?.id === rec.workoutId
                        ? 'bg-amber-500/10 border-amber-500/45'
                        : 'bg-zinc-950/80 hover:bg-zinc-900 border-zinc-800/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate">{rec.label}</span>
                        {!rec.inCurrentWindow && (
                          <span className="px-1.5 py-0.5 rounded-full bg-zinc-800 text-zinc-400 text-[9px] shrink-0">
                            {t('routes.historicBadge')}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0">{formatDateIso(rec.dateIso)}</span>
                    </div>
                    <div className="text-base font-bold text-amber-300 tabular-nums">
                      {rec.valueLabel}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate">
                      {rec.subLabel}
                      {rec.placeLabel ? ` · ${rec.placeLabel}` : ''}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {data.places.length > 0 && (
            <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                <Mountain className="w-4 h-4 text-teal-400" />
                <span>{t('routes.placesTitle')}</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {data.places.map((pl) => {
                  const active = placeFilter === pl.label;
                  return (
                    <button
                      key={pl.label}
                      type="button"
                      onClick={() => handleTogglePlaceFilter(active ? null : pl.label)}
                      className={`text-left rounded-xl border p-3 space-y-0.5 cursor-pointer transition-colors ${
                        active
                          ? 'bg-teal-500/15 border-teal-500/45'
                          : 'bg-zinc-950/80 hover:bg-zinc-900 border-zinc-800/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-zinc-100 truncate">
                          {pl.label}
                        </span>
                        <span className="text-[10px] text-teal-300 shrink-0">
                          {t('routes.sesShort', { n: pl.sessionsCount })}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-400 tabular-nums">
                        {pl.totalDistanceKm} km
                        {pl.totalElevationGainMeters > 0 ? ` · +${pl.totalElevationGainMeters}m` : ''}
                        {pl.bestPaceSecPerKm != null ? t('routes.bestPacePrefix', { pace: formatPace(pl.bestPaceSecPerKm) }) : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

    </>
  );
}
