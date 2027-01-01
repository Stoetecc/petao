import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, HeartPulse, Settings, Trash2, X } from 'lucide-react';
import type {
  HealthDailyLogDTO,
  HealthTelemetryDTO,
  HealthTelemetryWindowDays,
  SettingsDTO,
} from '../../shared/types.js';
import { formatKg, parseDecimal } from '../lib/active-workout.js';
import { apiFetch } from '../lib/api.js';
import { resolveHealthModuleEnabled, useSettings } from '../lib/useSettings.js';
import { formatSleepMinutes, todayLocalIso } from '../lib/fitness-constants.js';
import { formatDateIso, formatNumber } from '../lib/format.js';
import { DateInput } from '../components/DateInput.js';
import { DailyCheckinCard } from '../components/checkins/DailyCheckinCard.js';
import {
  FitnessPageSkeleton,
  FitnessSectionHeader,
} from '../components/fitness/FitnessSectionHeader.js';
import { FitnessQueryErrorCard } from '../components/FitnessQueryErrorCard.js';
import {
  useFitnessOverview,
  useFitnessViewPreferences,
  useInvalidateFitness,
} from '../components/fitness/useFitnessOverview.js';
import { useWorkoutLauncher } from '../components/fitness/useWorkoutLauncher.js';
import { AutonomicCorridorChart } from '../components/health/AutonomicCorridorChart.js';
import { HealthAutonomicHeader } from '../components/health/HealthAutonomicHeader.js';
import { HealthMultiHeatmapAndInspector } from '../components/health/HealthMultiHeatmapAndInspector.js';
import { SleepArchitectureAndCircadianPanel } from '../components/health/SleepArchitectureAndCircadianPanel.js';
import { TermTooltip } from '../components/TermTooltip.js';
import { useToast } from '../components/Toast.js';
import { useI18n } from '../i18n/index.js';

export function HealthPage() {
  const toast = useToast();
  const { t } = useI18n();
  const qc = useQueryClient();
  const invalidateAllFitness = useInvalidateFitness();
  const manualFormRef = useRef<HTMLElement | null>(null);
  const checkinCardRef = useRef<HTMLDivElement | null>(null);
  const syncRefreshTimerRef = useRef<number | null>(null);
  const scrollFormTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (syncRefreshTimerRef.current !== null) {
        window.clearTimeout(syncRefreshTimerRef.current);
      }
      if (scrollFormTimerRef.current !== null) {
        window.clearTimeout(scrollFormTimerRef.current);
      }
    };
  }, []);

  const { selectedYear, handleChangeHeatmapYear } = useFitnessViewPreferences();
  const [windowDays, setWindowDays] = useState<HealthTelemetryWindowDays>(90);
  const [checkinDateIso, setCheckinDateIso] = useState<string>(todayLocalIso);

  const settingsQ = useSettings();
  const healthModuleEnabled = resolveHealthModuleEnabled(settingsQ.data);

  const { data, isLoading, isError, isFetching, refetch } = useFitnessOverview(selectedYear);
  const telemetryQ = useQuery({
    queryKey: ['health-telemetry', selectedYear, windowDays],
    queryFn: () => {
      const qs = new URLSearchParams({ days: String(windowDays) });
      if (selectedYear) qs.set('year', String(selectedYear));
      return apiFetch<HealthTelemetryDTO>(`/api/fitness/health-telemetry?${qs.toString()}`);
    },
    enabled: healthModuleEnabled,
    placeholderData: keepPreviousData,
  });

  const enableHealthMut = useMutation({
    mutationFn: () =>
      apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ healthModuleEnabled: true }),
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['settings'], updated);
      toast.success(t('health.toastEnabled'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('health.toastEnableError'));
    },
  });

  const { startEmptyWorkout, startClimbingWorkout } = useWorkoutLauncher(data?.exercises);

  const [showHealthManualForm, setShowHealthManualForm] = useState(false);
  const [hlDateIso, setHlDateIso] = useState<string>(todayLocalIso);
  const [isHlDateValid, setIsHlDateValid] = useState(true);
  const [hlSteps, setHlSteps] = useState('');
  const [hlSleepHours, setHlSleepHours] = useState('');
  const [hlSleepDeepMin, setHlSleepDeepMin] = useState('');
  const [hlSleepRemMin, setHlSleepRemMin] = useState('');
  const [hlSleepAwakeMin, setHlSleepAwakeMin] = useState('');
  const [hlRestingHr, setHlRestingHr] = useState('');
  const [hlHrvMs, setHlHrvMs] = useState('');
  const [hlSpo2Pct, setHlSpo2Pct] = useState('');
  const [hlRespRate, setHlRespRate] = useState('');
  const [hlSkinTemp, setHlSkinTemp] = useState('');
  const [hlActiveMinutes, setHlActiveMinutes] = useState('');
  const [hlActiveKcal, setHlActiveKcal] = useState('');

  const syncGoogleHealthMut = useMutation({
    mutationFn: (days: number) =>
      apiFetch('/api/sync/google-health', {
        method: 'POST',
        body: JSON.stringify({ days }),
      }),
    onSuccess: () => {
      toast.info(t('health.toastSyncStarted'));
      if (syncRefreshTimerRef.current !== null) {
        window.clearTimeout(syncRefreshTimerRef.current);
      }
      syncRefreshTimerRef.current = window.setTimeout(() => {
        syncRefreshTimerRef.current = null;
        invalidateAllFitness();
      }, 2500);
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : t('health.toastSyncError')),
  });

  const resetManualFields = () => {
    setHlSteps('');
    setHlSleepHours('');
    setHlSleepDeepMin('');
    setHlSleepRemMin('');
    setHlSleepAwakeMin('');
    setHlRestingHr('');
    setHlHrvMs('');
    setHlSpo2Pct('');
    setHlRespRate('');
    setHlSkinTemp('');
    setHlActiveMinutes('');
    setHlActiveKcal('');
  };

  const openFormForDate = (dateIso: string) => {
    const existing = data?.health.logs.find((l) => l.dateIso === dateIso);
    setHlDateIso(dateIso);
    if (existing) {
      setHlSteps(existing.steps != null ? String(existing.steps) : '');
      setHlSleepHours(
        existing.sleepMinutes != null ? String(Math.round((existing.sleepMinutes / 60) * 100) / 100) : ''
      );
      setHlSleepDeepMin(existing.sleepDeepMinutes != null ? String(existing.sleepDeepMinutes) : '');
      setHlSleepRemMin(existing.sleepRemMinutes != null ? String(existing.sleepRemMinutes) : '');
      setHlSleepAwakeMin(existing.sleepAwakeMinutes != null ? String(existing.sleepAwakeMinutes) : '');
      setHlRestingHr(existing.restingHrBpm != null ? String(existing.restingHrBpm) : '');
      setHlHrvMs(existing.hrvMs != null ? String(existing.hrvMs) : '');
      setHlSpo2Pct(existing.spo2AvgPct != null ? String(existing.spo2AvgPct) : '');
      setHlRespRate(existing.respiratoryRateBrpm != null ? String(existing.respiratoryRateBrpm) : '');
      setHlSkinTemp(existing.skinTempDeviationC != null ? String(existing.skinTempDeviationC) : '');
      setHlActiveMinutes(existing.activeMinutes != null ? String(existing.activeMinutes) : '');
      setHlActiveKcal(
        existing.activeCaloriesKcal != null ? String(existing.activeCaloriesKcal) : ''
      );
    } else {
      resetManualFields();
    }
    setShowHealthManualForm(true);
    if (scrollFormTimerRef.current !== null) {
      window.clearTimeout(scrollFormTimerRef.current);
    }
    scrollFormTimerRef.current = window.setTimeout(() => {
      scrollFormTimerRef.current = null;
      manualFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
  };

  const saveHealthLogMut = useMutation({
    mutationFn: async () => {
      const sleepHoursVal = parseDecimal(hlSleepHours);
      const sleepMinutes = sleepHoursVal != null ? Math.round(sleepHoursVal * 60) : null;
      const stepsVal = parseDecimal(hlSteps);
      const deepVal = parseDecimal(hlSleepDeepMin);
      const remVal = parseDecimal(hlSleepRemMin);
      const awakeVal = parseDecimal(hlSleepAwakeMin);
      const hrVal = parseDecimal(hlRestingHr);
      const hrvVal = parseDecimal(hlHrvMs);
      const spo2Val = parseDecimal(hlSpo2Pct);
      const respVal = parseDecimal(hlRespRate);
      const tempVal = parseDecimal(hlSkinTemp);
      const actMinVal = parseDecimal(hlActiveMinutes);
      const actKcalVal = parseDecimal(hlActiveKcal);

      return apiFetch<HealthDailyLogDTO>('/api/fitness/health-logs', {
        method: 'POST',
        body: JSON.stringify({
          dateIso: hlDateIso,
          steps: stepsVal != null ? Math.round(stepsVal) : null,
          sleepMinutes,
          sleepDeepMinutes: deepVal != null ? Math.round(deepVal) : null,
          sleepRemMinutes: remVal != null ? Math.round(remVal) : null,
          sleepAwakeMinutes: awakeVal != null ? Math.round(awakeVal) : null,
          restingHrBpm: hrVal != null ? Math.round(hrVal) : null,
          hrvMs: hrvVal,
          spo2AvgPct: spo2Val,
          respiratoryRateBrpm: respVal,
          skinTempDeviationC: tempVal,
          activeMinutes: actMinVal != null ? Math.round(actMinVal) : null,
          activeCaloriesKcal: actKcalVal != null ? Math.round(actKcalVal) : null,
        }),
      });
    },
    onSuccess: () => {
      toast.success(t('health.toastSaved'));
      resetManualFields();
      setShowHealthManualForm(false);
      invalidateAllFitness();
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : t('health.toastSaveError')),
  });

  const deleteHealthLogMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/fitness/health-logs/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success(t('health.toastDeleted'));
      invalidateAllFitness();
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : t('health.toastDeleteError')),
  });

  if (settingsQ.data && !settingsQ.data.healthModuleEnabled) {
    return (
      <div className="space-y-5">
        <FitnessSectionHeader
          section="health"
          onStartEmptyWorkout={startEmptyWorkout}
          onStartClimbingWorkout={() => {
            void startClimbingWorkout();
          }}
        />
        <section className="max-w-2xl rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 shrink-0">
              <HeartPulse className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-zinc-100">
                {t('health.disabledTitle')}
              </h2>
              <p className="text-xs text-zinc-400 leading-relaxed">
                {t('health.disabledBody')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={enableHealthMut.isPending}
              onClick={() => enableHealthMut.mutate()}
              className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {enableHealthMut.isPending ? t('health.enabling') : t('health.enableBtn')}
            </button>
            <Link
              to="/settings"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>{t('health.goSettings')}</span>
            </Link>
          </div>
        </section>
      </div>
    );
  }

  if (settingsQ.isLoading || (isLoading && !data) || (telemetryQ.isLoading && !telemetryQ.data)) {
    return <FitnessPageSkeleton />;
  }

  if ((isError && !data) || (telemetryQ.isError && !telemetryQ.data)) {
    return (
      <div className="space-y-5">
        <FitnessSectionHeader
          section="health"
          onStartEmptyWorkout={startEmptyWorkout}
          onStartClimbingWorkout={() => {
            void startClimbingWorkout();
          }}
        />
        <FitnessQueryErrorCard
          accent="sky"
          isRetrying={isFetching || telemetryQ.isFetching}
          onRetry={() => {
            if (isError && !data) void refetch();
            if (telemetryQ.isError && !telemetryQ.data) void telemetryQ.refetch();
          }}
        />
      </div>
    );
  }

  if (!data || !telemetryQ.data) {
    return <FitnessPageSkeleton />;
  }

  const telemetry = telemetryQ.data;
  const ht = data.health.today;
  const readinessByDate = new Map<string, number | null>([
    ...telemetry.heatmapDays.map((d) => [d.dateIso, d.readinessScore] as const),
    ...telemetry.series.map((d) => [d.dateIso, d.readinessScore] as const),
  ]);

  return (
    <div className="space-y-5">
      <FitnessSectionHeader
        section="health"
        onStartEmptyWorkout={startEmptyWorkout}
        onStartClimbingWorkout={() => {
          void startClimbingWorkout();
        }}
      />

      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-900/90 border border-zinc-800/80">
        <Link
          to="/health"
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-500/20 text-sky-200 border border-sky-500/35"
        >
          {t('routes.tabHealth')}
        </Link>
        <Link
          to="/routes"
          className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-zinc-100"
        >
          {t('routes.tabRoutes')}
        </Link>
      </div>

      <HealthAutonomicHeader
        telemetry={telemetry}
        googleHealthConnected={ht.googleHealthConnected}
        windowDays={windowDays}
        onChangeWindowDays={setWindowDays}
        isSyncing={syncGoogleHealthMut.isPending}
        onSyncGoogleHealth={() => syncGoogleHealthMut.mutate(14)}
        showManualForm={showHealthManualForm}
        onToggleManualForm={() => setShowHealthManualForm((v) => !v)}
      />

      {/* Manual Override Form (with HRV, sleep stages & nocturnal biosensors) */}
      {showHealthManualForm && (
        <section
          ref={manualFormRef}
          className="rounded-2xl bg-zinc-900/70 border border-sky-500/35 p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                {t('health.formTitle')}
              </h3>
              <p className="text-xs text-zinc-500">
                {t('health.formSubtitle')}
              </p>
            </div>
            <button
              type="button"
              aria-label={t('health.closeFormAria')}
              onClick={() => setShowHealthManualForm(false)}
              className="min-h-9 min-w-9 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
            <div className="flex flex-col text-[11px] text-zinc-400">
              <span>{t('body.date')}</span>
              <DateInput
                value={hlDateIso}
                allowClear={false}
                required
                ariaLabel={t('health.dateAria')}
                wrapperClassName="w-full mt-1"
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums focus:outline-none focus:border-sky-500/60"
                onValidityChange={setIsHlDateValid}
                onChange={(iso) => {
                  if (iso) setHlDateIso(iso);
                }}
              />
            </div>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('health.hrv')}
              <input
                type="text"
                inputMode="decimal"
                value={hlHrvMs}
                onChange={(e) => setHlHrvMs(e.target.value)}
                placeholder="62.5"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('health.rhr')}
              <input
                type="text"
                inputMode="numeric"
                value={hlRestingHr}
                onChange={(e) => setHlRestingHr(e.target.value)}
                placeholder="54"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('health.sleepTotal')}
              <input
                type="text"
                inputMode="decimal"
                value={hlSleepHours}
                onChange={(e) => setHlSleepHours(e.target.value)}
                placeholder="7.5"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('health.deep')}
              <input
                type="text"
                inputMode="numeric"
                value={hlSleepDeepMin}
                onChange={(e) => setHlSleepDeepMin(e.target.value)}
                placeholder="90"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              REM (min)
              <input
                type="text"
                inputMode="numeric"
                value={hlSleepRemMin}
                onChange={(e) => setHlSleepRemMin(e.target.value)}
                placeholder="105"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('health.awake')}
              <input
                type="text"
                inputMode="numeric"
                value={hlSleepAwakeMin}
                onChange={(e) => setHlSleepAwakeMin(e.target.value)}
                placeholder="20"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              SpO₂ (%)
              <input
                type="text"
                inputMode="decimal"
                value={hlSpo2Pct}
                onChange={(e) => setHlSpo2Pct(e.target.value)}
                placeholder="97.4"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('health.respRate')}
              <input
                type="text"
                inputMode="decimal"
                value={hlRespRate}
                onChange={(e) => setHlRespRate(e.target.value)}
                placeholder="14.2"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('health.skinTemp')}
              <input
                type="text"
                inputMode="decimal"
                value={hlSkinTemp}
                onChange={(e) => setHlSkinTemp(e.target.value)}
                placeholder="+0.2"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('health.steps')}
              <input
                type="text"
                inputMode="numeric"
                value={hlSteps}
                onChange={(e) => setHlSteps(e.target.value)}
                placeholder="9500"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('health.activeMinKcal')}
              <div className="mt-1 flex gap-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  value={hlActiveMinutes}
                  onChange={(e) => setHlActiveMinutes(e.target.value)}
                  placeholder="min"
                  className="w-1/2 rounded-xl bg-zinc-950 border border-zinc-800 px-2 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  value={hlActiveKcal}
                  onChange={(e) => setHlActiveKcal(e.target.value)}
                  placeholder="kcal"
                  className="w-1/2 rounded-xl bg-zinc-950 border border-zinc-800 px-2 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
                />
              </div>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saveHealthLogMut.isPending || !isHlDateValid}
              onClick={() => {
                if (!isHlDateValid) return;
                saveHealthLogMut.mutate();
              }}
              className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {t('health.saveDay')}
            </button>
          </div>
        </section>
      )}

      {/* Micro check-in diario y tags de contexto */}
      <div ref={checkinCardRef}>
        <DailyCheckinCard
          accent="sky"
          selectedDateIso={checkinDateIso}
          onChangeDateIso={setCheckinDateIso}
        />
      </div>

      {/* Autonomic Corridor & 2D Quadrant */}
      <AutonomicCorridorChart series={telemetry.series} />

      {/* Sleep Architecture, Circadian Window & Biosensors */}
      <SleepArchitectureAndCircadianPanel telemetry={telemetry} />

      {/* Multi-metric 365d Heatmap + Interactive Day X-Ray */}
      <HealthMultiHeatmapAndInspector
        telemetry={telemetry}
        selectedYear={selectedYear}
        onChangeYear={handleChangeHeatmapYear}
        onEditDate={openFormForDate}
        onEditCheckinDate={(iso) => {
          setCheckinDateIso(iso);
          window.setTimeout(() => {
            checkinCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 40);
        }}
      />

      {/* Enriched Daily Health Logs Table */}
      <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-semibold text-zinc-100">
          {t('health.historyTitle', { n: data.health.logs.length })}
        </h2>
        {data.health.logs.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4">
            {t('health.historyEmpty')}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-zinc-800 text-[11px] text-zinc-500">
                  <th className="py-2 pr-3">{t('body.date')}</th>
                  <th className="py-2 pr-3">
                    <TermTooltip termId="readiness">Readiness</TermTooltip>
                  </th>
                  <th className="py-2 pr-3">{t('health.colSleep')}</th>
                  <th className="py-2 pr-3">
                    {t('health.colStages')} (<TermTooltip termId="sleep_deep">P</TermTooltip>/
                    <TermTooltip termId="sleep_rem">R</TermTooltip>)
                  </th>
                  <th className="py-2 pr-3">
                    <TermTooltip termId="hrv">{t('health.colHrv')}</TermTooltip>
                  </th>
                  <th className="py-2 pr-3">
                    <TermTooltip termId="rhr">{t('health.colRhr')}</TermTooltip>
                  </th>
                  <th className="py-2 pr-3">
                    {t('health.colBio')} (<TermTooltip termId="respiratory_rate">FR</TermTooltip> ·{' '}
                    <TermTooltip termId="skin_temp">ΔT</TermTooltip> ·{' '}
                    <TermTooltip termId="spo2">SpO₂</TermTooltip>)
                  </th>
                  <th className="py-2 pr-3">{t('health.colStepsKcal')}</th>
                  <th className="py-2 pr-3">{t('body.colSource')}</th>
                  <th className="py-2 text-right">{t('body.colActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 tabular-nums">
                {data.health.logs.map((l) => {
                  const rScore = readinessByDate.get(l.dateIso) ?? null;
                  const eff =
                    l.sleepMinutes != null &&
                    l.sleepMinutes > 0 &&
                    l.sleepAwakeMinutes != null &&
                    l.sleepAwakeMinutes >= 0
                      ? Math.round((l.sleepMinutes / (l.sleepMinutes + l.sleepAwakeMinutes)) * 100)
                      : null;
                  const bioParts = [
                    l.respiratoryRateBrpm != null ? `${formatKg(l.respiratoryRateBrpm)}rpm` : null,
                    l.skinTempDeviationC != null
                      ? `${l.skinTempDeviationC > 0 ? `+${l.skinTempDeviationC}` : l.skinTempDeviationC}°`
                      : null,
                    l.spo2AvgPct != null ? `${formatKg(l.spo2AvgPct)}%` : null,
                  ].filter(Boolean);

                  return (
                    <tr key={l.id} className="text-zinc-300">
                      <td className="py-2.5 pr-3 font-medium text-zinc-100 whitespace-nowrap">
                        {formatDateIso(l.dateIso)}
                      </td>
                      <td className="py-2.5 pr-3">
                        {rScore != null ? (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${
                              rScore >= 75
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : rScore >= 50
                                  ? 'bg-sky-500/15 text-sky-300'
                                  : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {rScore}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {formatSleepMinutes(l.sleepMinutes)}
                        {eff != null && <span className="text-zinc-500 ml-1">({eff}%)</span>}
                      </td>
                      <td className="py-2.5 pr-3 text-zinc-400 whitespace-nowrap">
                        {l.sleepDeepMinutes != null || l.sleepRemMinutes != null
                          ? `${l.sleepDeepMinutes ?? 0}m / ${l.sleepRemMinutes ?? 0}m`
                          : '—'}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {l.hrvMs != null ? `${formatKg(l.hrvMs)} ms` : '—'}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {l.restingHrBpm != null ? `${l.restingHrBpm} bpm` : '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-zinc-400 whitespace-nowrap">
                        {bioParts.length > 0 ? bioParts.join(' · ') : '—'}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {l.steps != null ? formatNumber(l.steps) : '—'}
                        {l.activeCaloriesKcal != null && (
                          <span className="text-zinc-500 ml-1">· {l.activeCaloriesKcal} kcal</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-zinc-500">{l.source}</td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openFormForDate(l.dateIso)}
                          className="p-1 text-zinc-400 hover:text-zinc-100 mr-1 cursor-pointer"
                          title={t('health.editDay')}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(t('health.confirmDelete', { date: formatDateIso(l.dateIso) }))) {
                              deleteHealthLogMut.mutate(l.id);
                            }
                          }}
                          className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer"
                          title={t('body.deleteTitle')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
