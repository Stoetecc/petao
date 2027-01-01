import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Route, Settings, Upload } from 'lucide-react';
import type {
  CardioActivitySubtype,
  CardioOverviewWindow,
  CardioRoutesOverviewDTO,
  FitnessWorkoutDTO,
  SettingsDTO,
} from '../../shared/types.js';
import { apiFetch } from '../lib/api.js';
import { resolveHealthModuleEnabled, useSettings } from '../lib/useSettings.js';
import { formatDateIso } from '../lib/format.js';
import { useI18n } from '../i18n/index.js';
import { useToast } from '../components/Toast.js';
import { PostWorkoutDebriefModal } from '../components/health-coach/PostWorkoutDebriefModal.js';
import {
  formatDeltaPct,
  type SubtypeFilter,
  WINDOW_OPTIONS,
} from '../components/fitness/routes/route-display-helpers.js';
import { RoutesKpisGrid } from '../components/fitness/routes/RoutesKpisGrid.js';
import { RoutesHeroInspector } from '../components/fitness/routes/RoutesHeroInspector.js';
import { RoutesGallerySection } from '../components/fitness/routes/RoutesGallerySection.js';
import { RoutesWeeklyAndRecordsSection } from '../components/fitness/routes/RoutesWeeklyAndRecordsSection.js';

export function RoutesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { t, locale } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [windowRange, setWindowRange] = useState<CardioOverviewWindow>('90d');
  const [subtypeFilter, setSubtypeFilter] = useState<SubtypeFilter>('all');
  const [placeFilter, setPlaceFilter] = useState<string | null>(null);
  const [weeklyMetric, setWeeklyMetric] = useState<
    'distanceKm' | 'aerobicLoadScore' | 'aerobicEfficiencyMetersPerBeat'
  >('distanceKm');
  const [debriefWorkoutId, setDebriefWorkoutId] = useState<number | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const settingsQ = useSettings();
  const healthModuleEnabled = resolveHealthModuleEnabled(settingsQ.data);

  const importTrackMut = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/fitness/workouts/import-track', {
        method: 'POST',
        body: formData,
        credentials: 'same-origin',
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        duplicate?: boolean;
        workout?: FitnessWorkoutDTO;
      };
      if (!res.ok) {
        throw new Error(json.error || t('routes.importError'));
      }
      return json;
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['cardio-overview'] });
      void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
      if (res.workout?.id) {
        const next = new URLSearchParams(searchParams);
        next.set('workout', String(res.workout.id));
        setSearchParams(next, { replace: true });
      }
      toast.success(
        res.duplicate
          ? t('routes.importDuplicate')
          : t('routes.importSuccess', { name: res.workout?.name ?? '' })
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('routes.importError'));
    },
  });

  const handleImportFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    importTrackMut.mutate(file);
  };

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
    placeholderData: keepPreviousData,
  });

  const data = overviewQ.data;
  const allWorkouts = data?.workouts ?? [];

  const requestedInWindow =
    requestedWorkoutId != null && allWorkouts.some((w) => w.id === requestedWorkoutId);
  const fallbackWorkoutQ = useQuery({
    queryKey: ['workout-detail-fallback', requestedWorkoutId],
    queryFn: () => apiFetch<FitnessWorkoutDTO>(`/api/fitness/workouts/${requestedWorkoutId}`),
    enabled: Boolean(data) && requestedWorkoutId != null && !requestedInWindow,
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

  const hiddenImportInput = (
    <input
      ref={importInputRef}
      type="file"
      accept=".gpx,.tcx,application/gpx+xml,application/xml,text/xml"
      className="hidden"
      onChange={handleImportFileChange}
    />
  );

  if (settingsQ.data && !settingsQ.data.healthModuleEnabled && allWorkouts.length === 0 && !overviewQ.isLoading) {
    return (
      <div className="space-y-5">
        {hiddenImportInput}
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 flex items-center gap-2.5">
            <Route className="w-6 h-6 text-teal-400" />
            <span>{t('routes.title')}</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">{t('routes.subtitle')}</p>
        </div>

        <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-8 text-center space-y-4">
          <Route className="w-9 h-9 text-teal-400/80 mx-auto" />
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="text-base font-semibold text-zinc-100">{t('routes.disabledTitle')}</h2>
            <p className="text-xs text-zinc-400 leading-relaxed">{t('routes.disabledBody')}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              disabled={importTrackMut.isPending}
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t('routes.importTrack')}</span>
            </button>
            <button
              type="button"
              disabled={enableHealthMut.isPending}
              onClick={() => enableHealthMut.mutate()}
              className="px-4 py-2 rounded-xl border border-teal-500/35 bg-teal-500/10 hover:bg-teal-500/20 disabled:opacity-50 text-teal-200 font-semibold text-xs cursor-pointer"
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
            <span>{t('routes.title')}</span>
          </h1>
        </div>
        <section className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-6 text-center space-y-3">
          <AlertTriangle className="w-7 h-7 text-rose-400 mx-auto" />
          <p className="text-sm font-medium text-rose-200">{t('routes.loadErrorTitle')}</p>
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
      {hiddenImportInput}
      {/* Cabecera */}
      {healthModuleEnabled && (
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
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 flex items-center gap-2.5">
            <Route className="w-6 h-6 text-teal-400" />
            <span>{t('routes.title')}</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">{t('routes.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={importTrackMut.isPending}
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/35 text-xs font-medium text-teal-200 cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t('routes.importTrack')}</span>
          </button>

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
                {locale === 'en' ? opt.labelEn : opt.labelEs}
              </button>
            ))}
          </div>
        </div>
      </div>

      {kpis && (
        <RoutesKpisGrid
          kpis={kpis}
          lowIntensityPct={data?.lowIntensityPct ?? null}
          distDelta={distDelta}
          elevDelta={elevDelta}
          loadDelta={loadDelta}
        />
      )}

      <RoutesHeroInspector
        selectedWorkout={selectedWorkout}
        selectedCardioItem={selectedCardioItem}
        selectedIdxInFiltered={selectedIdxInFiltered}
        filteredWorkouts={filteredWorkouts}
        waitingForFallbackWorkout={waitingForFallbackWorkout}
        selectWorkout={selectWorkout}
        onOpenDebrief={setDebriefWorkoutId}
        allWorkoutsLength={allWorkouts.length}
      />

      <RoutesGallerySection
        allWorkouts={allWorkouts}
        filteredWorkouts={filteredWorkouts}
        selectedWorkoutId={selectedWorkout?.id ?? null}
        subtypeFilter={subtypeFilter}
        placeFilter={placeFilter}
        availableSubtypes={availableSubtypes}
        handleTogglePlaceFilter={handleTogglePlaceFilter}
        handleSetSubtypeFilter={handleSetSubtypeFilter}
        selectWorkout={selectWorkout}
      />

      {data && (
        <RoutesWeeklyAndRecordsSection
          data={data}
          weeklyChartData={weeklyChartData}
          weeklyMetric={weeklyMetric}
          setWeeklyMetric={setWeeklyMetric}
          selectedWorkout={selectedWorkout}
          placeFilter={placeFilter}
          selectWorkout={selectWorkout}
          handleTogglePlaceFilter={handleTogglePlaceFilter}
        />
      )}

      <PostWorkoutDebriefModal
        workoutId={debriefWorkoutId}
        onClose={() => setDebriefWorkoutId(null)}
      />
    </div>
  );
}
