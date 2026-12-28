import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Footprints,
  HeartPulse,
  MapPin,
  Mountain,
  Route,
  Settings,
  Sparkles,
  Trophy,
  Watch,
} from 'lucide-react';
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
import type {
  CardioActivitySubtype,
  CardioOverviewWindow,
  CardioRouteSessionItemDTO,
  CardioRoutesOverviewDTO,
  FitnessWorkoutDTO,
  SettingsDTO,
} from '../../shared/types.js';
import { apiFetch } from '../lib/api.js';
import { resolveHealthModuleEnabled, useSettings } from '../lib/useSettings.js';
import { formatPace } from '../lib/fitness-constants.js';
import { formatDateIso, formatNumber } from '../lib/format.js';
import { useI18n } from '../i18n/index.js';
import { TermTooltip } from '../components/TermTooltip.js';
import { useToast } from '../components/Toast.js';
import {
  WorkoutHrZonesBar,
  WorkoutRouteAndTelemetryPanel,
} from '../components/fitness/WorkoutRouteAndTelemetryPanel.js';
import { WorkoutSoundtrackPanel } from '../components/fitness/WorkoutSoundtrackPanel.js';
import { CardioBestEffortsSection } from '../components/fitness/CardioBestEffortsSection.js';
import { PostWorkoutDebriefModal } from '../components/health-coach/PostWorkoutDebriefModal.js';

const WINDOW_OPTIONS: Array<{ id: CardioOverviewWindow; label: string }> = [
  { id: '30d', label: '30d' },
  { id: '90d', label: '90d' },
  { id: '365d', label: '365d' },
  { id: 'all', label: 'Todo' },
];

type SubtypeFilter = 'all' | 'gps' | CardioActivitySubtype;

const SUBTYPE_BADGE_CLS: Record<CardioActivitySubtype, string> = {
  walking: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  hiking: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  running: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  cycling: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  other_cardio: 'bg-zinc-800 text-zinc-300 border-zinc-700',
};

function formatDeltaPct(current: number, prev: number | null): string | null {
  if (prev === null || prev <= 0) return null;
  const pct = Math.round(((current - prev) / prev) * 100);
  if (!Number.isFinite(pct)) return null;
  return `${pct > 0 ? `+${pct}` : pct}%`;
}

function formatDurationHm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`;
}

function MiniRouteSparkline({
  points,
  active,
}: {
  points: ReadonlyArray<[number, number]>;
  active?: boolean;
}) {
  if (points.length < 2) {
    return (
      <div className="w-20 h-14 rounded-lg bg-zinc-900/90 border border-zinc-800/80 flex items-center justify-center shrink-0">
        <Activity className={`w-4 h-4 ${active ? 'text-teal-300' : 'text-zinc-600'}`} />
      </div>
    );
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const [lat, lon] of points) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }

  const w = 80;
  const h = 56;
  const pad = 7;
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const lonScale = Math.max(0.2, Math.cos(midLatRad));
  const spanX = Math.max(1e-5, (maxLon - minLon) * lonScale);
  const spanY = Math.max(1e-5, maxLat - minLat);
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
  const ox = (w - spanX * scale) / 2;
  const oy = (h - spanY * scale) / 2;

  const poly = points
    .map(([lat, lon]) => {
      const x = ox + (lon - minLon) * lonScale * scale;
      const y = h - (oy + (lat - minLat) * scale);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const first = points[0]!;
  const last = points[points.length - 1]!;
  const sx = ox + (first[1] - minLon) * lonScale * scale;
  const sy = h - (oy + (first[0] - minLat) * scale);
  const ex = ox + (last[1] - minLon) * lonScale * scale;
  const ey = h - (oy + (last[0] - minLat) * scale);

  return (
    <div
      className={`w-20 h-14 rounded-lg border shrink-0 overflow-hidden ${
        active ? 'bg-teal-950/40 border-teal-500/40' : 'bg-zinc-950 border-zinc-800/80'
      }`}
    >
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="w-full h-full">
        <polyline
          points={poly}
          fill="none"
          stroke={active ? '#2dd4bf' : '#38bdf8'}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx={sx} cy={sy} r={2.2} fill="#10b981" />
        <circle cx={ex} cy={ey} r={2.2} fill="#f59e0b" />
      </svg>
    </div>
  );
}

function MiniZonesBar({ workout }: { workout: CardioRouteSessionItemDTO }) {
  const z = workout.hrZones;
  if (!z || z.totalSec <= 0) return null;
  return (
    <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden flex">
      {z.lightSec > 0 && (
        <div className="bg-sky-400" style={{ width: `${(z.lightSec / z.totalSec) * 100}%` }} />
      )}
      {z.moderateSec > 0 && (
        <div
          className="bg-emerald-400"
          style={{ width: `${(z.moderateSec / z.totalSec) * 100}%` }}
        />
      )}
      {z.vigorousSec > 0 && (
        <div
          className="bg-amber-400"
          style={{ width: `${(z.vigorousSec / z.totalSec) * 100}%` }}
        />
      )}
      {z.peakSec > 0 && (
        <div className="bg-rose-500" style={{ width: `${(z.peakSec / z.totalSec) * 100}%` }} />
      )}
    </div>
  );
}

export function RoutesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [windowRange, setWindowRange] = useState<CardioOverviewWindow>('90d');
  const [subtypeFilter, setSubtypeFilter] = useState<SubtypeFilter>('all');
  const [placeFilter, setPlaceFilter] = useState<string | null>(null);
  const [weeklyMetric, setWeeklyMetric] = useState<
    'distanceKm' | 'aerobicLoadScore' | 'aerobicEfficiencyMetersPerBeat'
  >('distanceKm');
  const [debriefWorkoutId, setDebriefWorkoutId] = useState<number | null>(null);

  const settingsQ = useSettings();
  const healthModuleEnabled = resolveHealthModuleEnabled(settingsQ.data);

  const enableHealthMut = useMutation({
    mutationFn: () =>
      apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ healthModuleEnabled: true }),
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['settings'], updated);
      toast.success(t('routes.enabledToast'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('routes.enableError'));
    },
  });

  const requestedWorkoutId = useMemo(() => {
    const raw = Number(searchParams.get('workout'));
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }, [searchParams]);

  const overviewQ = useQuery({
    queryKey: ['cardio-overview', windowRange],
    queryFn: () =>
      apiFetch<CardioRoutesOverviewDTO>(`/api/fitness/cardio-overview?window=${windowRange}`),
    enabled: healthModuleEnabled,
    placeholderData: keepPreviousData,
  });

  const data = overviewQ.data;
  const allWorkouts = data?.workouts ?? [];

  // Fallback fetch if ?workout=<id> is outside the selected window
  const requestedInWindow =
    requestedWorkoutId != null && allWorkouts.some((w) => w.id === requestedWorkoutId);
  const fallbackWorkoutQ = useQuery({
    queryKey: ['workout-detail-fallback', requestedWorkoutId],
    queryFn: () => apiFetch<FitnessWorkoutDTO>(`/api/fitness/workouts/${requestedWorkoutId}`),
    enabled: healthModuleEnabled && Boolean(data) && requestedWorkoutId != null && !requestedInWindow,
    staleTime: 60_000,
  });

  const filteredWorkouts = useMemo(() => {
    return allWorkouts.filter((w) => {
      if (placeFilter && (w.routePlaceLabel ?? '').trim() !== placeFilter) return false;
      if (subtypeFilter === 'gps') return w.hasGps || w.hasGpsTrack;
      if (subtypeFilter !== 'all') return w.subtype === subtypeFilter;
      return true;
    });
  }, [allWorkouts, placeFilter, subtypeFilter]);

  const availableSubtypes = useMemo(() => {
    const counts = new Map<CardioActivitySubtype, { label: string; count: number }>();
    for (const w of allWorkouts) {
      const cur = counts.get(w.subtype) ?? { label: w.subtypeLabel, count: 0 };
      cur.count += 1;
      counts.set(w.subtype, cur);
    }
    return [...counts.entries()].map(([id, v]) => ({ id, ...v }));
  }, [allWorkouts]);

  const waitingForFallbackWorkout =
    requestedWorkoutId != null && !requestedInWindow && fallbackWorkoutQ.isLoading;

  const selectedWorkout: FitnessWorkoutDTO | null = useMemo(() => {
    if (requestedWorkoutId != null) {
      const inFiltered = filteredWorkouts.find((w) => w.id === requestedWorkoutId);
      if (inFiltered) return inFiltered;
      const inList = allWorkouts.find((w) => w.id === requestedWorkoutId);
      if (inList) return inList;
      if (fallbackWorkoutQ.data && fallbackWorkoutQ.data.id === requestedWorkoutId) {
        return fallbackWorkoutQ.data;
      }
      if (waitingForFallbackWorkout) return null;
    }
    return filteredWorkouts[0] ?? allWorkouts[0] ?? null;
  }, [
    allWorkouts,
    fallbackWorkoutQ.data,
    filteredWorkouts,
    requestedWorkoutId,
    waitingForFallbackWorkout,
  ]);

  const selectedCardioItem = useMemo(
    () => (selectedWorkout ? allWorkouts.find((w) => w.id === selectedWorkout.id) ?? null : null),
    [allWorkouts, selectedWorkout]
  );

  const selectedIdxInFiltered = useMemo(() => {
    if (!selectedWorkout) return -1;
    return filteredWorkouts.findIndex((w) => w.id === selectedWorkout.id);
  }, [filteredWorkouts, selectedWorkout]);

  const selectWorkout = (id: number) => {
    const next = new URLSearchParams(searchParams);
    next.set('workout', String(id));
    setSearchParams(next, { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSetSubtypeFilter = (nextFilter: SubtypeFilter) => {
    setSubtypeFilter(nextFilter);
    if (requestedWorkoutId != null && nextFilter !== 'all') {
      const nextMatches = allWorkouts.filter((w) => {
        if (placeFilter && (w.routePlaceLabel ?? '').trim() !== placeFilter) return false;
        if (nextFilter === 'gps') return w.hasGps || w.hasGpsTrack;
        return w.subtype === nextFilter;
      });
      if (nextMatches.length > 0 && !nextMatches.some((w) => w.id === requestedWorkoutId)) {
        const next = new URLSearchParams(searchParams);
        next.set('workout', String(nextMatches[0]!.id));
        setSearchParams(next, { replace: true });
      }
    }
  };

  const handleTogglePlaceFilter = (label: string | null) => {
    setPlaceFilter(label);
    if (label && requestedWorkoutId != null) {
      const nextMatches = allWorkouts.filter((w) => {
        if ((w.routePlaceLabel ?? '').trim() !== label) return false;
        if (subtypeFilter === 'gps') return w.hasGps || w.hasGpsTrack;
        if (subtypeFilter !== 'all') return w.subtype === subtypeFilter;
        return true;
      });
      if (nextMatches.length > 0 && !nextMatches.some((w) => w.id === requestedWorkoutId)) {
        const next = new URLSearchParams(searchParams);
        next.set('workout', String(nextMatches[0]!.id));
        setSearchParams(next, { replace: true });
      }
    }
  };

  useEffect(() => {
    if (placeFilter && data && !data.places.some((p) => p.label === placeFilter)) {
      setPlaceFilter(null);
    }
  }, [data, placeFilter]);

  if (settingsQ.data && !settingsQ.data.healthModuleEnabled) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 flex items-center gap-2.5">
            <Route className="w-6 h-6 text-teal-400" />
            <span>{t('routes.title')}</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            {t('routes.subtitle')}
          </p>
        </div>

        <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-8 text-center space-y-4">
          <Route className="w-9 h-9 text-teal-400/80 mx-auto" />
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="text-base font-semibold text-zinc-100">
              {t('routes.disabledTitle')}
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {t('routes.disabledBody')}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              disabled={enableHealthMut.isPending}
              onClick={() => enableHealthMut.mutate()}
              className="px-4 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {t('routes.enableBtn')}
            </button>
            <Link
              to="/settings#google-health"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>{t('routes.goSettings')}</span>
            </Link>
          </div>
        </section>
      </div>
    );
  }

  if (overviewQ.isLoading && !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-14 rounded-2xl bg-zinc-900 border border-zinc-800" />
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-20 rounded-xl bg-zinc-900 border border-zinc-800" />
          ))}
        </div>
        <div className="h-96 rounded-2xl bg-zinc-900 border border-zinc-800" />
      </div>
    );
  }

  if (overviewQ.isError && !data) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 flex items-center gap-2.5">
            <Route className="w-6 h-6 text-teal-400" />
            <span>Rutas y Cardio</span>
          </h1>
        </div>
        <section className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-6 text-center space-y-3">
          <AlertTriangle className="w-7 h-7 text-rose-400 mx-auto" />
          <p className="text-sm font-medium text-rose-200">
            {t('routes.loadErrorTitle')}
          </p>
          <p className="text-xs text-zinc-400">
            {overviewQ.error instanceof Error ? overviewQ.error.message : t('routes.loadErrorFallback')}
          </p>
          <button
            type="button"
            onClick={() => void overviewQ.refetch()}
            className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-100 cursor-pointer"
          >
            {t('routes.retry')}
          </button>
        </section>
      </div>
    );
  }

  const kpis = data?.kpis;
  const distDelta = kpis ? formatDeltaPct(kpis.totalDistanceKm, kpis.prevDistanceKm) : null;
  const elevDelta = kpis
    ? formatDeltaPct(kpis.totalElevationGainMeters, kpis.prevElevationGainMeters)
    : null;
  const loadDelta = kpis
    ? formatDeltaPct(kpis.totalAerobicLoadScore, kpis.prevAerobicLoadScore)
    : null;

  const weeklyChartData = (data?.weeklySeries ?? []).map((p) => ({
    ...p,
    label: formatDateIso(p.weekStartIso).slice(0, 5),
  }));

  return (
    <div className="space-y-5">
      {/* Cabecera */}
      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-900/90 border border-zinc-800/80">
        <Link
          to="/health"
          className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-zinc-100"
        >
          {t('routes.tabHealth')}
        </Link>
        <Link
          to="/routes"
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-500/20 text-teal-200 border border-teal-500/35"
        >
          {t('routes.tabRoutes')}
        </Link>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 flex items-center gap-2.5">
            <Route className="w-6 h-6 text-teal-400" />
            <span>{t('routes.title')}</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            {t('routes.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-zinc-900/80 border border-zinc-800 p-1">
          {WINDOW_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setWindowRange(opt.id)}
              className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                windowRange === opt.id
                  ? 'bg-teal-500/20 text-teal-200 border border-teal-500/35'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {opt.id === 'all' ? t('routes.windowAll') : opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* KPIs agregados */}
      {kpis && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5 tabular-nums">
          <div className="rounded-xl bg-zinc-900/75 border border-zinc-800/80 p-3 space-y-1">
            <span className="block text-[10px] text-zinc-500 uppercase">{t('routes.totalDistance')}</span>
            <div className="text-lg font-bold text-zinc-100">
              {formatNumber(kpis.totalDistanceKm)} km
            </div>
            <div className="text-[10px] text-zinc-400">
              {kpis.sessionsCount} ses.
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
              {data.lowIntensityPct != null ? `${data.lowIntensityPct}% Z1–Z2` : '—'}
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
                <span className="text-[11px] font-normal text-zinc-400 ml-0.5">m/lat</span>
              )}
            </div>
            <div className="text-[10px] text-zinc-400">
              FC {kpis.avgHrBpm ?? '—'} bpm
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

      {/* Visor principal (Hero Inspector) */}
      {waitingForFallbackWorkout ? (
        <section className="rounded-2xl bg-zinc-900/75 border border-teal-500/20 p-5 h-80 animate-pulse flex items-center justify-center text-xs text-zinc-500">
          {t('routes.loadingWorkout')}
        </section>
      ) : selectedWorkout ? (
        <section className="rounded-2xl bg-zinc-900/75 border border-teal-500/25 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-semibold text-zinc-100">
                  {selectedWorkout.name}
                </h2>
                {selectedCardioItem && (
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-medium ${SUBTYPE_BADGE_CLS[selectedCardioItem.subtype]}`}
                  >
                    {selectedCardioItem.subtypeLabel}
                  </span>
                )}
                {selectedWorkout.routePlaceLabel && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-500/15 border border-teal-500/30 text-[10px] text-teal-200">
                    <MapPin className="w-2.5 h-2.5" />
                    {selectedWorkout.routePlaceLabel}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400 tabular-nums">
                <span>{formatDateIso(selectedWorkout.dateIso)}</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {formatDurationHm(selectedWorkout.durationMinutes)}
                </span>
                {selectedWorkout.distanceMeters != null && selectedWorkout.distanceMeters > 0 && (
                  <span className="font-medium text-zinc-200">
                    {(selectedWorkout.distanceMeters / 1000).toFixed(2)} km
                  </span>
                )}
                {selectedWorkout.paceSecPerKm != null && selectedWorkout.distanceMeters != null && selectedWorkout.distanceMeters >= 100 && (
                  <span className="text-teal-300">{formatPace(selectedWorkout.paceSecPerKm)}</span>
                )}
                {selectedWorkout.steps != null && selectedWorkout.steps > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Footprints className="w-3 h-3" />
                    {formatNumber(selectedWorkout.steps)}
                  </span>
                )}
                {selectedWorkout.caloriesKcal != null && (
                  <span>{selectedWorkout.caloriesKcal} kcal</span>
                )}
                {selectedWorkout.deviceName && (
                  <span className="inline-flex items-center gap-1 text-zinc-500">
                    <Watch className="w-3 h-3" />
                    {selectedWorkout.deviceName}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {filteredWorkouts.length > 1 && selectedIdxInFiltered >= 0 && (
                <div className="inline-flex items-center rounded-lg bg-zinc-950 border border-zinc-800 p-0.5">
                  <button
                    type="button"
                    disabled={selectedIdxInFiltered <= 0}
                    onClick={() => {
                      const prev = filteredWorkouts[selectedIdxInFiltered - 1];
                      if (prev) selectWorkout(prev.id);
                    }}
                    title={t('routes.newerRoute')}
                    aria-label={t('routes.newerRoute')}
                    className="p-1.5 rounded text-zinc-300 hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-1.5 text-[10px] text-zinc-500 tabular-nums">
                    {selectedIdxInFiltered + 1}/{filteredWorkouts.length}
                  </span>
                  <button
                    type="button"
                    disabled={selectedIdxInFiltered >= filteredWorkouts.length - 1}
                    onClick={() => {
                      const next = filteredWorkouts[selectedIdxInFiltered + 1];
                      if (next) selectWorkout(next.id);
                    }}
                    title={t('routes.olderRoute')}
                    aria-label={t('routes.olderRoute')}
                    className="p-1.5 rounded text-zinc-300 hover:bg-zinc-800 disabled:opacity-30 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setDebriefWorkoutId(selectedWorkout.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-xs font-medium text-violet-200 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t('routes.debriefBtn')}</span>
              </button>
            </div>
          </div>

          {selectedWorkout.notes && (
            <p className="text-xs text-zinc-400 italic">“{selectedWorkout.notes}”</p>
          )}

          <WorkoutRouteAndTelemetryPanel workout={selectedWorkout} variant="hero" />
          <WorkoutSoundtrackPanel workoutId={selectedWorkout.id} />
        </section>
      ) : (
        <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-8 text-center space-y-2">
          <Route className="w-8 h-8 text-zinc-600 mx-auto" />
          <p className="text-sm font-medium text-zinc-300">
            {t('routes.emptyTitle')}
          </p>
          <p className="text-xs text-zinc-500">
            {t('routes.emptyPre')}
            <Link to="/settings#google-health" className="text-teal-300 underline">
              {t('nav.settings')}
            </Link>
            {t('routes.emptyMid')}
          </p>
        </section>
      )}

      {/* Filtros + Galería de rutas con mini-trazado SVG */}
      {allWorkouts.length > 0 && (
        <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <h2 className="text-sm font-semibold text-zinc-100">
              {t('routes.sessionsCount', { n: filteredWorkouts.length })}
              {placeFilter && (
                <button
                  type="button"
                  onClick={() => handleTogglePlaceFilter(null)}
                  className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-500/20 border border-teal-500/35 text-[10px] font-medium text-teal-200 cursor-pointer"
                >
                  <MapPin className="w-2.5 h-2.5" />
                  {placeFilter} ×
                </button>
              )}
            </h2>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all' as const, label: t('routes.allActivities') },
                  { id: 'gps' as const, label: t('routes.withGps') },
                  ...availableSubtypes.map((s) => ({
                    id: s.id as SubtypeFilter,
                    label: `${s.label} (${s.count})`,
                  })),
                ] as Array<{ id: SubtypeFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSetSubtypeFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition-colors ${
                    subtypeFilter === tab.id
                      ? 'bg-teal-500/20 text-teal-200 border-teal-500/40 font-medium'
                      : 'bg-zinc-950/70 text-zinc-400 hover:text-zinc-200 border-zinc-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredWorkouts.length === 0 ? (
            <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-6 text-center space-y-2">
              <p className="text-xs text-zinc-400">
                {t('routes.noMatchFilter')}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSubtypeFilter('all');
                  setPlaceFilter(null);
                }}
                className="px-3 py-1.5 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/35 text-xs text-teal-200 cursor-pointer"
              >
                {t('routes.clearFilters')}
              </button>
            </div>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {filteredWorkouts.map((w) => {
              const isSelected = selectedWorkout?.id === w.id;
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => selectWorkout(w.id)}
                  className={`w-full text-left rounded-xl border p-3 flex items-start gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-teal-500/10 border-teal-500/45'
                      : 'bg-zinc-950/80 border-zinc-800/80 hover:border-zinc-700'
                  }`}
                >
                  <MiniRouteSparkline points={w.miniTrack} active={isSelected} />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold text-zinc-100 truncate">{w.name}</span>
                      <span className="text-[10px] text-zinc-500 tabular-nums shrink-0">
                        {formatDateIso(w.dateIso)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className={`px-1.5 py-0.5 rounded border ${SUBTYPE_BADGE_CLS[w.subtype]}`}>
                        {w.subtypeLabel}
                      </span>
                      {w.routePlaceLabel && (
                        <span className="inline-flex items-center gap-0.5 text-teal-300/90 truncate max-w-[140px]">
                          <MapPin className="w-2.5 h-2.5 shrink-0" />
                          {w.routePlaceLabel}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-zinc-300 tabular-nums">
                      {w.distanceMeters != null && w.distanceMeters > 0 && (
                        <span className="font-semibold text-zinc-100">
                          {(w.distanceMeters / 1000).toFixed(2)} km
                        </span>
                      )}
                      <span className="text-zinc-400">{w.durationMinutes} min</span>
                      {w.paceSecPerKm != null && w.distanceMeters != null && w.distanceMeters >= 100 && (
                        <span className="text-teal-300">{formatPace(w.paceSecPerKm)}</span>
                      )}
                      {w.elevationGainMeters != null && w.elevationGainMeters > 0 && (
                        <span className="text-amber-300">+{w.elevationGainMeters}m</span>
                      )}
                      {w.avgHrBpm != null && (
                        <span className="inline-flex items-center gap-0.5 text-rose-300">
                          <HeartPulse className="w-3 h-3" />
                          {w.avgHrBpm}
                        </span>
                      )}
                    </div>
                    <MiniZonesBar workout={w} />
                  </div>
                </button>
              );
            })}
          </div>
          )}
        </section>
      )}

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
          onSelectWorkout={(id) => {
            const next = new URLSearchParams(searchParams);
            next.set('workout', String(id));
            setSearchParams(next);
          }}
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

      <PostWorkoutDebriefModal
        workoutId={debriefWorkoutId}
        onClose={() => setDebriefWorkoutId(null)}
      />
    </div>
  );
}
