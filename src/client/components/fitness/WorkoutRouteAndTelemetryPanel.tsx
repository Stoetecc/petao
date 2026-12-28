import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Download,
  HeartPulse,
  MapPin,
  Pause,
  Play,
  RefreshCw,
  Settings,
  Watch,
} from 'lucide-react';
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
import type {
  FitnessWorkoutDTO,
  SettingsDTO,
  WorkoutHrZonesDTO,
  WorkoutTelemetryResponseDTO,
} from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { invalidateSwApiDataCache } from '../../lib/coach-recovery.js';
import { formatPace } from '../../lib/fitness-constants.js';
import { useI18n } from '../../i18n/index.js';
import { TermTooltip } from '../TermTooltip.js';
import { WorkoutRouteMap } from './WorkoutRouteMap.js';

function formatZoneMin(sec: number): string {
  const mins = Math.round(sec / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h ${m}m`;
  }
  return `${mins}m`;
}

function formatSplitDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function WorkoutHrZonesBar({ hrZones }: { hrZones: WorkoutHrZonesDTO }) {
  const { t } = useI18n();
  const total = Math.max(1, hrZones.totalSec);
  const items = [
    { key: 'light', label: t('telemetry.zone.light'), sec: hrZones.lightSec, cls: 'bg-sky-400', textCls: 'text-sky-300' },
    { key: 'moderate', label: t('telemetry.zone.moderate'), sec: hrZones.moderateSec, cls: 'bg-emerald-400', textCls: 'text-emerald-300' },
    { key: 'vigorous', label: t('telemetry.zone.vigorous'), sec: hrZones.vigorousSec, cls: 'bg-amber-400', textCls: 'text-amber-300' },
    { key: 'peak', label: t('telemetry.zone.peak'), sec: hrZones.peakSec, cls: 'bg-rose-500', textCls: 'text-rose-300' },
  ];

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
        <span>
          <TermTooltip termId="hr_zones">{t('telemetry.hrZones')}</TermTooltip>
        </span>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 tabular-nums">
          {items
            .filter((it) => it.sec > 0)
            .map((it) => {
              const pct = Math.round((it.sec / total) * 100);
              return (
                <span key={it.key} className="inline-flex items-center gap-1">
                  <span className={`w-1.5 h-1.5 rounded-full ${it.cls}`} />
                  <span className={it.textCls}>{it.label}</span>
                  <span className="text-zinc-300">
                    {formatZoneMin(it.sec)} ({pct}%)
                  </span>
                </span>
              );
            })}
        </div>
      </div>
      <div className="h-2 rounded-full bg-zinc-900 overflow-hidden flex">
        {items.map((it) =>
          it.sec > 0 ? (
            <div
              key={it.key}
              className={it.cls}
              style={{ width: `${(it.sec / total) * 100}%` }}
              title={`${it.label}: ${formatZoneMin(it.sec)}`}
            />
          ) : null
        )}
      </div>
    </div>
  );
}

type ChartMetric = 'hrBpm' | 'paceSecPerKm' | 'cadenceSpm';
type ChartXAxis = 'dist' | 'time';

function formatDurationShort(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function WorkoutRouteAndTelemetryPanel({
  workout,
  variant = 'embedded',
}: {
  workout: FitnessWorkoutDTO;
  variant?: 'embedded' | 'hero';
}) {
  const qc = useQueryClient();
  const { t } = useI18n();
  const hasGoogleHealthLink =
    workout.source === 'google_health' || workout.linkedSource === 'google_health';
  const autoLoad =
    variant === 'hero' ||
    (hasGoogleHealthLink &&
      (workout.hasGps || (workout.totalSets === 0 && workout.totalRoutes === 0)));

  const [enabled, setEnabled] = useState(autoLoad);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<1 | 2 | 3 | 4>(1);
  const [chartMetric, setChartMetric] = useState<ChartMetric>('hrBpm');
  const [chartXAxis, setChartXAxis] = useState<ChartXAxis>(
    (workout.distanceMeters ?? 0) >= 200 ? 'dist' : 'time'
  );

  useEffect(() => {
    setIsPlaying(false);
    setActiveIndex(null);
    setRefreshError(null);
    setChartXAxis((workout.distanceMeters ?? 0) >= 200 ? 'dist' : 'time');
    if (variant === 'hero') setEnabled(true);
  }, [workout.id, workout.distanceMeters, variant]);

  const settingsQ = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsDTO>('/api/settings'),
    staleTime: 5 * 60_000,
  });

  const telemetryQ = useQuery({
    queryKey: ['workout-telemetry', workout.id],
    queryFn: () =>
      apiFetch<WorkoutTelemetryResponseDTO>(`/api/fitness/workouts/${workout.id}/telemetry`, {
        headers: { 'X-Petao-Bypass-Sw': '1' },
      }),
    enabled: enabled && hasGoogleHealthLink,
    staleTime: 10 * 60_000,
  });

  const handleRefresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const fresh = await apiFetch<WorkoutTelemetryResponseDTO>(
        `/api/fitness/workouts/${workout.id}/telemetry?refresh=1`,
        { headers: { 'X-Petao-Bypass-Sw': '1' } }
      );
      qc.setQueryData(['workout-telemetry', workout.id], fresh);
      invalidateSwApiDataCache();
      void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
      void qc.invalidateQueries({ queryKey: ['cardio-overview'] });
      void qc.invalidateQueries({ queryKey: ['health-telemetry'] });
      void qc.invalidateQueries({ queryKey: ['workout-detail-fallback', workout.id] });
    } catch (err) {
      setRefreshError(
        err instanceof Error ? err.message : t('telemetry.refreshError')
      );
    } finally {
      setRefreshing(false);
    }
  };

  const data = telemetryQ.data;
  const seriesLen = data?.series?.length ?? 0;

  useEffect(() => {
    if (!isPlaying || seriesLen < 2) return;
    const stepMs = Math.round(150 / playSpeed);
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => {
        const cur = prev === null ? 0 : prev + 1;
        return cur >= seriesLen - 1 ? seriesLen - 1 : cur;
      });
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, playSpeed, seriesLen]);

  useEffect(() => {
    if (isPlaying && seriesLen >= 2 && activeIndex !== null && activeIndex >= seriesLen - 1) {
      setIsPlaying(false);
    }
  }, [activeIndex, isPlaying, seriesLen]);

  const chartData = useMemo(() => {
    if (!data?.series) return [];
    return data.series.map((p, idx) => ({
      idx,
      tMin: Math.round((p.tSec / 60) * 10) / 10,
      distKm: p.distMeters !== null ? Math.round((p.distMeters / 1000) * 100) / 100 : null,
      altMeters: p.altMeters,
      hrBpm: p.hrBpm,
      paceSecPerKm: p.paceSecPerKm,
      cadenceSpm: p.cadenceSpm,
    }));
  }, [data?.series]);

  if (!hasGoogleHealthLink) {
    if (variant !== 'hero') return null;
    const elevBonus = (workout.elevationGainMeters ?? 0) * 0.08;
    const manualLoad =
      Math.round(
        (workout.hrZones && workout.hrZones.totalSec > 0
          ? (workout.hrZones.lightSec / 60) * 0.4 +
            (workout.hrZones.moderateSec / 60) * 1.0 +
            (workout.hrZones.vigorousSec / 60) * 1.8 +
            (workout.hrZones.peakSec / 60) * 2.5 +
            elevBonus
          : workout.activeZoneMinutes != null && workout.activeZoneMinutes > 0
            ? workout.activeZoneMinutes + elevBonus
            : workout.durationMinutes * 0.5 + elevBonus) * 10
      ) / 10;
    const manualSpeed =
      workout.distanceMeters != null && workout.distanceMeters >= 200 && workout.durationMinutes > 0
        ? Math.round((workout.distanceMeters / 1000 / (workout.durationMinutes / 60)) * 10) / 10
        : null;
    const manualEff =
      workout.distanceMeters != null &&
      workout.distanceMeters >= 300 &&
      workout.durationMinutes >= 5 &&
      workout.avgHrBpm != null &&
      workout.avgHrBpm >= 50
        ? Math.round((workout.distanceMeters / workout.durationMinutes / workout.avgHrBpm) * 100) / 100
        : null;

    return (
      <div className="rounded-xl bg-zinc-900/65 border border-zinc-800/80 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Activity className="w-3.5 h-3.5 text-teal-400 shrink-0" />
          <span className="font-semibold text-zinc-200">{t('telemetry.manualTitle')}</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
          <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2">
            <span className="block text-[10px] text-zinc-500">
              <TermTooltip termId="aerobic_load">{t('routes.aerobicLoad')}</TermTooltip>
            </span>
            <span className="font-semibold text-teal-300">{manualLoad} pts</span>
          </div>
          {manualSpeed !== null && (
            <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2">
              <span className="block text-[10px] text-zinc-500">{t('telemetry.avgSpeed')}</span>
              <span className="font-semibold text-zinc-100">{manualSpeed} km/h</span>
            </div>
          )}
          {manualEff !== null && (
            <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2">
              <span className="block text-[10px] text-zinc-500">
                <TermTooltip termId="aerobic_efficiency">{t('telemetry.aerobicEff')}</TermTooltip>
              </span>
              <span className="font-semibold text-emerald-300">{manualEff} m/lat</span>
            </div>
          )}
          {workout.elevationGainMeters != null && workout.elevationGainMeters > 0 && (
            <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2">
              <span className="block text-[10px] text-zinc-500">
                <TermTooltip termId="elevation_gain">{t('routes.totalElevation')}</TermTooltip>
              </span>
              <span className="font-semibold text-amber-300">+{workout.elevationGainMeters} m</span>
            </div>
          )}
        </div>
        {workout.hrZones && workout.hrZones.totalSec > 0 && (
          <WorkoutHrZonesBar hrZones={workout.hrZones} />
        )}
        <p className="text-[11px] text-zinc-500">
          {t('telemetry.manualNote')}
        </p>
      </div>
    );
  }

  if (!enabled) {
    return (
      <div className="pt-1 space-y-2">
        {workout.hrZones && <WorkoutHrZonesBar hrZones={workout.hrZones} />}
        <button
          type="button"
          onClick={() => setEnabled(true)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-sky-200 cursor-pointer"
        >
          <HeartPulse className="w-3.5 h-3.5 text-sky-400" />
          <span>{t('telemetry.viewCurveBtn')}</span>
        </button>
      </div>
    );
  }

  if (telemetryQ.isLoading) {
    return (
      <div className="rounded-xl bg-zinc-900/60 border border-zinc-800/80 p-3 text-xs text-zinc-400 flex items-center gap-2">
        <Activity className="w-4 h-4 text-sky-400 animate-pulse" />
        <span>{t('telemetry.loading')}</span>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-xl bg-zinc-900/60 border border-zinc-800/80 p-3 text-xs text-zinc-400 flex items-center justify-between gap-2">
        <span>{t('telemetry.loadError')}</span>
        <button
          type="button"
          onClick={() => void telemetryQ.refetch()}
          className="px-2 py-1 rounded-md border border-zinc-700 hover:bg-zinc-800 text-[11px] text-zinc-200 cursor-pointer"
        >
          {t('routes.retry')}
        </button>
      </div>
    );
  }

  const hasDistData = chartData.some((d) => d.distKm !== null && d.distKm > 0);
  const effectiveXAxis: ChartXAxis = chartXAxis === 'dist' && hasDistData ? 'dist' : 'time';
  const hasPace = chartData.some((d) => d.paceSecPerKm !== null);
  const hasCadence = chartData.some((d) => d.cadenceSpm !== null);
  const hasAlt = chartData.some((d) => d.altMeters !== null);
  const effectiveMetric: ChartMetric =
    chartMetric === 'paceSecPerKm' && !hasPace
      ? 'hrBpm'
      : chartMetric === 'cadenceSpm' && !hasCadence
        ? 'hrBpm'
        : chartMetric;

  const hrZones = data.hrZones ?? workout.hrZones;
  const bestPace = data.summary.bestSplitPaceSecPerKm;
  const maxSplitPace =
    data.splits.length > 0 ? Math.max(...data.splits.map((s) => s.paceSecPerKm)) : 1;
  const minSplitPace =
    data.splits.length > 0 ? Math.min(...data.splits.map((s) => s.paceSecPerKm)) : 1;

  const drift = data.summary.cardiacDriftPct;
  const driftCls =
    drift === null
      ? 'text-zinc-300'
      : drift <= 5
        ? 'text-emerald-300'
        : drift <= 10
          ? 'text-amber-300'
          : 'text-rose-300';

  const elevBonus = (data.summary.elevationGainMeters ?? workout.elevationGainMeters ?? 0) * 0.08;
  const aerobicLoadScore =
    Math.round(
      (hrZones && hrZones.totalSec > 0
        ? (hrZones.lightSec / 60) * 0.4 +
          (hrZones.moderateSec / 60) * 1.0 +
          (hrZones.vigorousSec / 60) * 1.8 +
          (hrZones.peakSec / 60) * 2.5 +
          elevBonus
        : workout.activeZoneMinutes != null && workout.activeZoneMinutes > 0
          ? workout.activeZoneMinutes + elevBonus
          : workout.durationMinutes * 0.5 + elevBonus) * 10
    ) / 10;

  const avgSpeedKmh =
    workout.distanceMeters != null && workout.distanceMeters >= 200 && workout.durationMinutes > 0
      ? Math.round((workout.distanceMeters / 1000 / (workout.durationMinutes / 60)) * 10) / 10
      : null;

  const aerobicEfficiency =
    workout.distanceMeters != null &&
    workout.distanceMeters >= 300 &&
    workout.durationMinutes >= 5 &&
    workout.avgHrBpm != null &&
    workout.avgHrBpm >= 50
      ? Math.round((workout.distanceMeters / workout.durationMinutes / workout.avgHrBpm) * 100) / 100
      : null;

  const pacingComparison = (() => {
    const fullSplits = data.splits.filter((s) => !s.isPartial && s.paceSecPerKm > 0);
    if (fullSplits.length < 2) return null;
    const mid = Math.floor(fullSplits.length / 2);
    const first = fullSplits.slice(0, mid);
    const second = fullSplits.slice(mid);
    const avgFirst = Math.round(first.reduce((a, s) => a + s.paceSecPerKm, 0) / first.length);
    const avgSecond = Math.round(second.reduce((a, s) => a + s.paceSecPerKm, 0) / second.length);
    const deltaSec = avgSecond - avgFirst;
    const label =
      deltaSec <= -5
        ? t('telemetry.negativeSplit')
        : deltaSec >= 8
          ? t('telemetry.positiveSplit')
          : t('telemetry.evenPace');
    const cls =
      deltaSec <= -5
        ? 'text-emerald-300'
        : deltaSec >= 8
          ? 'text-amber-300'
          : 'text-teal-300';
    return { avgFirst, avgSecond, deltaSec, label, cls };
  })();

  const activeScrubPoint =
    activeIndex !== null && data.series[activeIndex] ? data.series[activeIndex]! : null;

  return (
    <div className="rounded-xl bg-zinc-900/65 border border-zinc-800/80 p-3 sm:p-3.5 space-y-3">
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Activity className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="font-semibold text-zinc-200">{t('telemetry.title')}</span>
          {(data.placeLabel || workout.routePlaceLabel) && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-[10px] text-sky-200">
              <MapPin className="w-2.5 h-2.5" />
              {data.placeLabel ?? workout.routePlaceLabel}
            </span>
          )}
          {(data.deviceName || workout.deviceName) && (
            <span className="inline-flex items-center gap-1 text-[10px] text-zinc-400">
              <Watch className="w-3 h-3" />
              {data.deviceName ?? workout.deviceName}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {data.hasGpsTrack && (
            <>
              <a
                href={`/api/fitness/workouts/${workout.id}/gpx`}
                download
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-[11px] font-medium text-sky-200"
              >
                <Download className="w-3 h-3" />
                GPX
              </a>
              <a
                href={`/api/fitness/workouts/${workout.id}/tcx`}
                download
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-[11px] font-medium text-zinc-200"
              >
                <Download className="w-3 h-3" />
                TCX
              </a>
              <span className="text-[10px] text-zinc-500">
                <TermTooltip termId="gpx_tcx">?</TermTooltip>
              </span>
            </>
          )}
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            title={t('telemetry.refreshTitle')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-800 hover:bg-zinc-800 disabled:opacity-40 text-[11px] text-zinc-300 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{t('telemetry.refreshBtn')}</span>
          </button>
        </div>
      </div>

      {/* Aviso si falta scope GPS */}
      {data.gpsScopeMissing && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/35 p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-100">
          <div className="space-y-0.5">
            <p className="font-semibold">{t('telemetry.gpsMissingTitle')}</p>
            <p className="text-amber-200/80">
              {t('telemetry.gpsMissingPre')}<code className="text-amber-100">location.readonly</code>{t('telemetry.gpsMissingPost')}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Link
              to="/settings#google-health"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-[11px]"
            >
              <Settings className="w-3 h-3" />
              {t('nav.settings')}
            </Link>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              className="px-2 py-1 rounded-lg border border-amber-500/40 hover:bg-amber-500/20 text-[11px] text-amber-100 cursor-pointer"
            >
              {t('telemetry.retryGps')}
            </button>
          </div>
        </div>
      )}

      {refreshError && (
        <p className="text-[11px] text-rose-300">{refreshError}</p>
      )}
      {data.sourceError && (
        <p className="text-[11px] text-amber-300/90">{t('telemetry.syncWarning', { err: data.sourceError })}</p>
      )}

      {/* Mapa GPS */}
      {data.hasGpsTrack && data.bbox && data.series.length > 0 && (
        <WorkoutRouteMap
          bbox={data.bbox}
          series={data.series}
          placeLabel={data.placeLabel}
          activeIndex={activeIndex}
          onActiveIndexChange={setActiveIndex}
          cartoApiKey={settingsQ.data?.cartoApiKey}
          defaultTall={variant === 'hero'}
          disableHoverScrub={isPlaying}
        />
      )}

      {/* Replay / Scrubber interactivo */}
      {data.hasGpsTrack && data.bbox && data.series.length >= 4 && (
        <div className="rounded-lg bg-zinc-950/80 border border-zinc-800/80 px-2.5 py-2 flex flex-wrap items-center gap-2.5 text-[11px]">
          <button
            type="button"
            onClick={() => {
              if (!isPlaying && (activeIndex === null || activeIndex >= data.series.length - 1)) {
                setActiveIndex(0);
              }
              setIsPlaying((p) => !p);
            }}
            aria-label={isPlaying ? t('telemetry.pauseAria') : t('telemetry.playAria')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/35 text-teal-200 font-medium cursor-pointer shrink-0"
          >
            {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 fill-current" />}
            <span>{isPlaying ? t('telemetry.pauseBtn') : 'Replay'}</span>
          </button>
          <button
            type="button"
            onClick={() => setPlaySpeed((s) => (s === 4 ? 1 : ((s + 1) as 1 | 2 | 3 | 4)))}
            className="px-1.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-[10px] font-mono text-zinc-300 hover:text-zinc-100 cursor-pointer shrink-0"
            title={t('telemetry.speedTitle')}
          >
            {playSpeed}×
          </button>
          <input
            type="range"
            min={0}
            max={data.series.length - 1}
            value={activeIndex ?? 0}
            onChange={(e) => {
              setIsPlaying(false);
              setActiveIndex(Number(e.target.value));
            }}
            aria-label={t('telemetry.positionAria')}
            className="flex-1 min-w-[120px] accent-teal-400 cursor-pointer"
          />
          {activeScrubPoint && (
            <div className="flex flex-wrap items-center gap-2 text-[10px] tabular-nums text-zinc-300">
              {activeScrubPoint.distMeters !== null && (
                <span className="font-semibold text-teal-300">
                  {(activeScrubPoint.distMeters / 1000).toFixed(2)} km
                </span>
              )}
              <span className="text-zinc-400">{formatDurationShort(activeScrubPoint.tSec)}</span>
              {activeScrubPoint.hrBpm !== null && (
                <span className="text-rose-300">{activeScrubPoint.hrBpm} bpm</span>
              )}
              {activeScrubPoint.paceSecPerKm !== null && (
                <span className="text-emerald-300">{formatPace(activeScrubPoint.paceSecPerKm)}</span>
              )}
              {activeScrubPoint.altMeters !== null && (
                <span className="text-amber-300">{Math.round(activeScrubPoint.altMeters)} m</span>
              )}
            </div>
          )}
        </div>
      )}

      {/* KPIs fisiológicos y biomecánicos avanzados */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
        <div className="rounded-lg bg-zinc-950/80 border border-zinc-800/80 px-2.5 py-2">
          <span className="block text-[10px] text-zinc-500">{t('telemetry.hrMaxMin')}</span>
          <span className="font-semibold text-rose-300">
            {data.summary.maxHrBpm !== null ? `${data.summary.maxHrBpm} bpm` : '—'}
          </span>
          {data.summary.minHrBpm !== null && (
            <span className="text-[10px] text-zinc-500 ml-1">({data.summary.minHrBpm})</span>
          )}
        </div>
        <div className="rounded-lg bg-zinc-950/80 border border-zinc-800/80 px-2.5 py-2">
          <span className="block text-[10px] text-zinc-500">
            <TermTooltip termId="cardiac_drift">{t('telemetry.cardiacDrift')}</TermTooltip>
          </span>
          <span className={`font-semibold ${driftCls}`}>
            {drift !== null ? `${drift > 0 ? `+${drift}` : drift}%` : '—'}
          </span>
        </div>
        <div className="rounded-lg bg-zinc-950/80 border border-zinc-800/80 px-2.5 py-2">
          <span className="block text-[10px] text-zinc-500">
            <TermTooltip termId="cadence_spm">{t('telemetry.cadence')}</TermTooltip> /{' '}
            <TermTooltip termId="stride_length">{t('telemetry.stride')}</TermTooltip>
          </span>
          <span className="font-semibold text-zinc-100">
            {data.summary.avgCadenceSpm !== null ? `${data.summary.avgCadenceSpm} spm` : '—'}
          </span>
          {data.summary.strideLengthMeters !== null && (
            <span className="text-[10px] text-zinc-500 ml-1">
              · {data.summary.strideLengthMeters} m
            </span>
          )}
        </div>
        <div className="rounded-lg bg-zinc-950/80 border border-zinc-800/80 px-2.5 py-2">
          <span className="block text-[10px] text-zinc-500">
            <TermTooltip termId="elevation_gain">{t('telemetry.elevation')}</TermTooltip> / {t('telemetry.altitude')}
          </span>
          <span className="font-semibold text-amber-300">
            {data.summary.elevationGainMeters !== null
              ? `+${data.summary.elevationGainMeters} m`
              : '—'}
          </span>
          {data.summary.elevationLossMeters !== null && (
            <span className="text-[10px] text-zinc-400 ml-1">
              / −{data.summary.elevationLossMeters} m
            </span>
          )}
        </div>
      </div>

      {/* Pacing, velocidad, eficiencia y carga aeróbica */}
      {(pacingComparison ||
        avgSpeedKmh !== null ||
        aerobicEfficiency !== null ||
        data.summary.minAltitudeMeters !== null ||
        aerobicLoadScore > 0) && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
          <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/70 px-2.5 py-2">
            <span className="block text-[10px] text-zinc-500">
              <TermTooltip termId="aerobic_load">{t('routes.aerobicLoad')}</TermTooltip>
            </span>
            <span className="font-semibold text-teal-300">{aerobicLoadScore} pts</span>
          </div>
          {avgSpeedKmh !== null && (
            <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/70 px-2.5 py-2">
              <span className="block text-[10px] text-zinc-500">{t('telemetry.avgSpeed')}</span>
              <span className="font-semibold text-zinc-100">{avgSpeedKmh} km/h</span>
            </div>
          )}
          {aerobicEfficiency !== null && (
            <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/70 px-2.5 py-2">
              <span className="block text-[10px] text-zinc-500">
                <TermTooltip termId="aerobic_efficiency">{t('telemetry.aerobicEff')}</TermTooltip>
              </span>
              <span className="font-semibold text-emerald-300">{aerobicEfficiency} m/lat</span>
            </div>
          )}
          {pacingComparison ? (
            <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/70 px-2.5 py-2">
              <span className="block text-[10px] text-zinc-500">
                <TermTooltip termId="pacing_splits">{t('telemetry.pacingHalf')}</TermTooltip>
              </span>
              <span className={`font-semibold text-[11px] ${pacingComparison.cls}`}>
                {pacingComparison.label}
              </span>
              <span className="block text-[10px] text-zinc-400">
                {formatPace(pacingComparison.avgFirst, { includeUnit: false })} →{' '}
                {formatPace(pacingComparison.avgSecond)}
              </span>
            </div>
          ) : data.summary.minAltitudeMeters !== null && data.summary.maxAltitudeMeters !== null ? (
            <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/70 px-2.5 py-2">
              <span className="block text-[10px] text-zinc-500">{t('telemetry.altRange')}</span>
              <span className="font-semibold text-amber-200">
                {data.summary.minAltitudeMeters} → {data.summary.maxAltitudeMeters} m
              </span>
            </div>
          ) : null}
        </div>
      )}

      {/* Zonas de FC */}
      {hrZones && <WorkoutHrZonesBar hrZones={hrZones} />}

      {/* Gráfica sincronizada */}
      {chartData.length >= 2 && (
        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="inline-flex rounded-md bg-zinc-900 border border-zinc-800 p-0.5">
              <button
                type="button"
                onClick={() => setChartMetric('hrBpm')}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  effectiveMetric === 'hrBpm' ? 'bg-rose-500/20 text-rose-200 font-medium' : 'text-zinc-400'
                }`}
              >
                {t('telemetry.metricHr')}
              </button>
              {hasPace && (
                <button
                  type="button"
                  onClick={() => setChartMetric('paceSecPerKm')}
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
                  onClick={() => setChartMetric('cadenceSpm')}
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
                  onClick={() => setChartXAxis('dist')}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    effectiveXAxis === 'dist' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
                  }`}
                >
                  km
                </button>
                <button
                  type="button"
                  onClick={() => setChartXAxis('time')}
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
                    setActiveIndex(idx);
                  }
                }}
                onMouseLeave={() => {
                  if (!isPlaying) setActiveIndex(null);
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

      {/* Parciales por kilómetro */}
      {data.splits.length > 0 && (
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
            {data.splits.map((s) => {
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
    </div>
  );
}
