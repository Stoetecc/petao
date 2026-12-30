import { Clock, Footprints, HeartPulse, MapPin, Mountain, Route } from 'lucide-react';
import type { CardioRoutesOverviewDTO } from '../../../../shared/types.js';
import { formatPace } from '../../../lib/fitness-constants.js';
import { formatNumber } from '../../../lib/format.js';
import { useI18n } from '../../../i18n/index.js';
import { TermTooltip } from '../../TermTooltip.js';
import { formatDeltaPct, formatDurationHm } from './route-display-helpers.js';

export function RoutesKpisGrid({
  kpis,
  lowIntensityPct,
  distDelta,
  elevDelta,
  loadDelta,
}: {
  kpis: CardioRoutesOverviewDTO['kpis'];
  lowIntensityPct: number | null;
  distDelta: string | null;
  elevDelta: string | null;
  loadDelta: string | null;
}) {
  const { t } = useI18n();

  return (
    <>
      {/* KPIs agregados */}
      {kpis && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5 tabular-nums">
          <div className="rounded-xl bg-zinc-900/75 border border-zinc-800/80 p-3 space-y-1">
            <span className="block text-[10px] text-zinc-500 uppercase">{t('routes.totalDistance')}</span>
            <div className="text-lg font-bold text-zinc-100">
              {formatNumber(kpis.totalDistanceKm)} km
            </div>
            <div className="text-[10px] text-zinc-400">
              {t('routes.sesShort', { n: kpis.sessionsCount })}
              {distDelta && (
                <span className={`ml-1 font-mono ${distDelta.startsWith('+') ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {distDelta}
                </span>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-zinc-900/75 border border-zinc-800/80 p-3 space-y-1">
            <span className="block text-[10px] text-zinc-500 uppercase">
              <TermTooltip termId="elevation_gain">{t('routes.totalElevation')}</TermTooltip>
            </span>
            <div className="text-lg font-bold text-amber-300">
              +{formatNumber(kpis.totalElevationGainMeters)} m
            </div>
            <div className="text-[10px] text-zinc-400">
              {formatDurationHm(kpis.totalDurationMinutes)}
              {elevDelta && <span className="ml-1 font-mono text-zinc-300">{elevDelta}</span>}
            </div>
          </div>

          <div className="rounded-xl bg-zinc-900/75 border border-zinc-800/80 p-3 space-y-1">
            <span className="block text-[10px] text-zinc-500 uppercase">{t('routes.paceSpeed')}</span>
            <div className="text-lg font-bold text-teal-300">
              {kpis.avgPaceSecPerKm != null ? formatPace(kpis.avgPaceSecPerKm, { includeUnit: false }) : '—'}
              {kpis.avgPaceSecPerKm != null && (
                <span className="text-xs font-normal text-zinc-400 ml-0.5">/km</span>
              )}
            </div>
            <div className="text-[10px] text-zinc-400">
              {kpis.avgSpeedKmh != null ? `${kpis.avgSpeedKmh} km/h` : '—'}
              {kpis.avgCadenceSpm != null ? (
                <>
                  {' '}
                  · {kpis.avgCadenceSpm}{' '}
                  <TermTooltip termId="cadence_spm">spm</TermTooltip>
                </>
              ) : (
                ''
              )}
            </div>
          </div>

          <div className="rounded-xl bg-zinc-900/75 border border-zinc-800/80 p-3 space-y-1">
            <span className="block text-[10px] text-zinc-500 uppercase">
              <TermTooltip termId="aerobic_load">{t('routes.aerobicLoad')}</TermTooltip>
            </span>
            <div className="text-lg font-bold text-zinc-100">
              {kpis.totalAerobicLoadScore} <span className="text-xs font-normal text-zinc-400">pts</span>
            </div>
            <div className="text-[10px] text-zinc-400">
              {lowIntensityPct != null ? `${lowIntensityPct}% Z1–Z2` : '—'}
              {loadDelta && <span className="ml-1 font-mono text-teal-300">{loadDelta}</span>}
            </div>
          </div>

          <div className="rounded-xl bg-zinc-900/75 border border-zinc-800/80 p-3 space-y-1">
            <span className="block text-[10px] text-zinc-500 uppercase">
              <TermTooltip termId="aerobic_efficiency">{t('routes.efficiency')}</TermTooltip>
            </span>
            <div className="text-lg font-bold text-emerald-300">
              {kpis.aerobicEfficiencyMetersPerBeat ?? '—'}
              {kpis.aerobicEfficiencyMetersPerBeat != null && (
                <span className="text-[11px] font-normal text-zinc-400 ml-0.5">
                  {t('telemetry.metersPerBeatUnit')}
                </span>
              )}
            </div>
            <div className="text-[10px] text-zinc-400">
              {t('routes.hrAvgShort', { hr: kpis.avgHrBpm ?? '—' })}
              {kpis.avgCardiacDriftPct != null ? t('routes.driftShort', { pct: kpis.avgCardiacDriftPct }) : ''}
            </div>
          </div>

          <div className="rounded-xl bg-zinc-900/75 border border-zinc-800/80 p-3 space-y-1">
            <span className="block text-[10px] text-zinc-500 uppercase">{t('routes.gpsRoutes')}</span>
            <div className="text-lg font-bold text-sky-300">{kpis.gpsSessionsCount}</div>
            <div className="text-[10px] text-zinc-400">
              {kpis.exploredPlacesCount}{' '}
              {kpis.exploredPlacesCount === 1 ? t('routes.zoneOne') : t('routes.zoneMany')}
            </div>
          </div>
        </div>
      )}

    </>
  );
}
