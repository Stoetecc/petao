import { Link } from 'react-router-dom';
import { ArrowRight, MapPin, Route } from 'lucide-react';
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
import type { CoachCardioPeriodSummaryDTO } from '../../../../shared/types.js';
import { getCardioSubtypeLabel } from '../../../i18n/domain-labels.js';
import { useI18n } from '../../../i18n/index.js';
import { formatPace } from '../../../lib/fitness-constants.js';
import { formatDateIso, formatNumber } from '../../../lib/format.js';
import { WorkoutHrZonesBar } from '../../fitness/WorkoutRouteAndTelemetryPanel.js';
import { TermTooltip } from '../../TermTooltip.js';

export function CardioRoutesAnalyticsCard({ data }: { data: CoachCardioPeriodSummaryDTO }) {
  const { locale, t } = useI18n();
  const hasWeeklyData = data.weekly.some((w) => w.sessions > 0);
  const weeklyChartData = data.weekly.map((w) => ({
    ...w,
    label: formatDateIso(w.weekStartIso).slice(0, 5),
  }));

  const driftCls =
    data.avgCardiacDriftPct === null
      ? 'text-zinc-300'
      : data.avgCardiacDriftPct <= 5
        ? 'text-emerald-300'
        : data.avgCardiacDriftPct <= 10
          ? 'text-amber-300'
          : 'text-rose-300';

  return (
    <div className="rounded-xl bg-teal-500/5 border border-teal-500/25 p-3.5 space-y-4">
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Route className="w-4 h-4 text-teal-400 shrink-0" />
          <h4 className="text-xs font-semibold text-teal-200">{t('preset.cardio.title')}</h4>
          <span className="text-[11px] text-zinc-400 tabular-nums">
            {data.sessionsCount} {t('preset.cardio.sesShort')} · {data.totalMinutes} min
          </span>
        </div>
        <Link
          to="/routes"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-300 hover:text-teal-200"
        >
          <span>{t('preset.cardio.openPanel')}</span>
          <ArrowRight className="w-3 h-3" />
        </Link>
      </div>

      {/* KPIs principales */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs tabular-nums">
        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2 space-y-0.5">
          <span className="block text-[10px] text-zinc-500">{t('preset.cardio.totalDistance')}</span>
          <span className="block font-semibold text-zinc-100">
            {formatNumber(data.totalDistanceKm)} km
          </span>
          <span className="block text-[10px] text-zinc-500">
            {t('preset.cardio.prev')}: {data.prevDistanceKm !== null ? `${data.prevDistanceKm} km` : '—'}
          </span>
        </div>

        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2 space-y-0.5">
          <span className="block text-[10px] text-zinc-500">
            <TermTooltip termId="elevation_gain">{t('preset.cardio.elevationGain')}</TermTooltip> /{' '}
            {t('preset.cardio.gpsRoutes')}
          </span>
          <span className="block font-semibold text-amber-300">
            +{formatNumber(data.totalElevationGainMeters)} m
          </span>
          <span className="block text-[10px] text-zinc-500">
            {t('preset.cardio.withGps', { count: data.gpsSessionsCount })} ·{' '}
            <TermTooltip termId="aerobic_load">{t('preset.cardio.loadWord')}</TermTooltip>{' '}
            {data.totalAerobicLoadScore} pts
          </span>
        </div>

        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2 space-y-0.5">
          <span className="block text-[10px] text-zinc-500">
            {t('preset.cardio.pace')} /{' '}
            <TermTooltip termId="cadence_spm">{t('preset.cardio.cadence')}</TermTooltip>
          </span>
          <span className="block font-semibold text-teal-300">
            {data.avgPaceSecPerKm !== null ? formatPace(data.avgPaceSecPerKm) : '—'}
          </span>
          <span className="block text-[10px] text-zinc-500">
            {t('preset.cardio.cadence')}:{' '}
            {data.avgCadenceSpm !== null ? `${data.avgCadenceSpm} spm` : '—'}
          </span>
        </div>

        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2 space-y-0.5">
          <span className="block text-[10px] text-zinc-500">
            {t('preset.cardio.hr')} /{' '}
            <TermTooltip termId="cardiac_drift">{t('preset.cardio.drift')}</TermTooltip> /{' '}
            <TermTooltip termId="aerobic_efficiency">{t('preset.cardio.efficiency')}</TermTooltip>
          </span>
          <span className="block font-semibold text-rose-300">
            {data.avgHrBpm !== null ? `${data.avgHrBpm} bpm` : '—'}
            {data.maxHrBpm !== null && (
              <span className="text-[10px] text-zinc-400 font-normal ml-1">
                ({t('preset.cardio.maxShort')} {data.maxHrBpm})
              </span>
            )}
          </span>
          <span className="block text-[10px] text-zinc-400">
            <span className={driftCls}>
              {data.avgCardiacDriftPct !== null
                ? `${t('preset.cardio.drift')} ${data.avgCardiacDriftPct > 0 ? `+${data.avgCardiacDriftPct}` : data.avgCardiacDriftPct}%`
                : `${t('preset.cardio.drift')} —`}
            </span>
            {data.aerobicEfficiencyMetersPerBeat !== null && (
              <span className="text-emerald-300 ml-1">
                · {data.aerobicEfficiencyMetersPerBeat} {t('preset.cardio.metersPerBeat')}
              </span>
            )}
          </span>
        </div>
      </div>

      {/* Zonas de FC */}
      {data.hrZones && (
        <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-1.5">
          <WorkoutHrZonesBar hrZones={data.hrZones} />
          {data.lowIntensityPct !== null && (
            <div className="text-[10px] text-zinc-400 tabular-nums">
              <TermTooltip termId="hr_polarization">{t('preset.cardio.polarization')}</TermTooltip>:{' '}
              <strong className="text-emerald-300">{data.lowIntensityPct}% Z1–Z2</strong> ·{' '}
              <strong className="text-amber-300">{data.highIntensityPct ?? 0}% Z3–Z4</strong>
            </div>
          )}
        </div>
      )}

      {/* Gráfica semanal + Zonas frecuentes */}
      <div className="grid lg:grid-cols-2 gap-3">
        {hasWeeklyData && (
          <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2">
            <h5 className="text-[11px] font-semibold text-zinc-200">
              {t('preset.cardio.weeklyTitle')}
            </h5>
            <div className="h-40 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={weeklyChartData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#a1a1aa', fontSize: 10 }} />
                  <YAxis yAxisId="left" tick={{ fill: '#a1a1aa', fontSize: 10 }} />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    domain={['auto', 'auto']}
                    tick={{ fill: '#fb7185', fontSize: 10 }}
                    width={30}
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
                    dataKey="distanceKm"
                    name="km"
                    fill="#14b8a6"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="avgHrBpm"
                    name={t('preset.cardio.seriesAvgHr')}
                    stroke="#fb7185"
                    strokeWidth={2}
                    dot={{ r: 2 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Últimas rutas / sesiones */}
        <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h5 className="text-[11px] font-semibold text-zinc-200">
              {t('preset.cardio.recentTitle')}
            </h5>
            {data.topPlaces.length > 0 && (
              <span className="text-[10px] text-teal-300 truncate max-w-[180px]">
                {data.topPlaces.slice(0, 2).map((p) => p.label).join(' · ')}
              </span>
            )}
          </div>
          {data.recentSessions.length === 0 ? (
            <p className="text-[11px] text-zinc-500">{t('preset.cardio.recentEmpty')}</p>
          ) : (
            <div className="space-y-1.5">
              {data.recentSessions.map((s) => (
                <Link
                  key={s.id}
                  to={`/routes?workout=${s.id}`}
                  className="flex items-center justify-between gap-2 rounded-lg bg-zinc-900/70 hover:bg-zinc-800/80 px-2.5 py-1.5 text-[11px] transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-zinc-100 truncate">{s.name}</span>
                      {s.hasGps && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-teal-500/15 text-teal-300 text-[9px] shrink-0">
                          <MapPin className="w-2.5 h-2.5" />
                          GPS
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-zinc-500 truncate">
                      {formatDateIso(s.dateIso)}
                      {s.placeLabel
                        ? ` · ${s.placeLabel}`
                        : ` · ${getCardioSubtypeLabel(s.subtypeLabel, locale)}`}
                    </div>
                  </div>
                  <div className="text-right tabular-nums shrink-0 text-[10px] text-zinc-300">
                    <div>
                      {s.distanceKm !== null ? `${s.distanceKm} km` : `${s.durationMinutes} min`}
                      {s.elevationGainMeters !== null && (
                        <span className="text-amber-300 ml-1">+{s.elevationGainMeters}m</span>
                      )}
                    </div>
                    <div className="text-zinc-500">
                      {s.avgHrBpm !== null ? `${s.avgHrBpm} bpm` : '—'}
                      {s.paceSecPerKm !== null ? ` · ${formatPace(s.paceSecPerKm, { includeUnit: false })}` : ''}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
