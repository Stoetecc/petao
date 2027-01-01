import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Edit3, Trash2 } from 'lucide-react';
import { computeWhtr } from '../../shared/body-metrics.js';
import type {
  BodyMetricDTO,
  BodyTelemetryDTO,
  BodyTelemetryWindow,
} from '../../shared/types.js';
import { formatKg, parseDecimal } from '../lib/active-workout.js';
import { apiFetch } from '../lib/api.js';
import { todayLocalIso } from '../lib/fitness-constants.js';
import { formatDateIso } from '../lib/format.js';
import { DateInput } from '../components/DateInput.js';
import { BodyMorphologyAndPerimetersPanel } from '../components/body/BodyMorphologyAndPerimetersPanel.js';
import { BodyProfileAndQuickLogBar } from '../components/body/BodyProfileAndQuickLogBar.js';
import { BodyRelativeStrengthAndEnergyPanel } from '../components/body/BodyRelativeStrengthAndEnergyPanel.js';
import { BodyWeightAndPartitionPanel } from '../components/body/BodyWeightAndPartitionPanel.js';
import { BodyWeightPlateauNotice } from '../components/body/BodyWeightPlateauNotice.js';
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
import { TermTooltip } from '../components/TermTooltip.js';
import { useToast } from '../components/Toast.js';
import { useI18n } from '../i18n/index.js';

export function BodyPage() {
  const toast = useToast();
  const { t } = useI18n();
  const invalidateAllFitness = useInvalidateFitness();
  const [searchParams, setSearchParams] = useSearchParams();
  const logFormRef = useRef<HTMLElement | null>(null);
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  const { selectedYear } = useFitnessViewPreferences();
  const { data, isLoading, isError, isFetching, refetch } = useFitnessOverview(selectedYear);
  const telemetryQ = useQuery({
    queryKey: ['body-telemetry'],
    queryFn: () => apiFetch<BodyTelemetryDTO>('/api/fitness/body-telemetry'),
    placeholderData: keepPreviousData,
  });

  const { startEmptyWorkout, startClimbingWorkout } = useWorkoutLauncher(data?.exercises);

  const [windowKey, setWindowKey] = useState<BodyTelemetryWindow>('90d');
  const [profileOpen, setProfileOpen] = useState(false);
  const [logFormOpen, setLogFormOpen] = useState(false);

  const [bmDateIso, setBmDateIso] = useState<string>(todayLocalIso);
  const [isBmDateValid, setIsBmDateValid] = useState(true);
  const [bmWeight, setBmWeight] = useState('');
  const [bmFat, setBmFat] = useState('');
  const [bmMuscle, setBmMuscle] = useState('');
  const [bmWaist, setBmWaist] = useState('');
  const [bmChest, setBmChest] = useState('');
  const [bmHip, setBmHip] = useState('');
  const [bmArm, setBmArm] = useState('');
  const [bmThigh, setBmThigh] = useState('');
  const [bmNotes, setBmNotes] = useState('');
  const [showPerimeters, setShowPerimeters] = useState(false);

  const openPerimeterLogForm = useCallback(() => {
    setShowPerimeters(true);
    setLogFormOpen(true);
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = window.setTimeout(() => {
      scrollTimerRef.current = null;
      logFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
  }, []);

  useEffect(() => {
    if (searchParams.get('logPerimeters') !== '1') return;
    openPerimeterLogForm();
    const next = new URLSearchParams(searchParams);
    next.delete('logPerimeters');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, openPerimeterLogForm]);

  const saveBodyMetricMut = useMutation({
    mutationFn: async () => {
      return apiFetch<BodyMetricDTO>('/api/fitness/body-metrics', {
        method: 'POST',
        body: JSON.stringify({
          dateIso: bmDateIso,
          source: 'manual',
          weightKg: parseDecimal(bmWeight),
          bodyFatPct: parseDecimal(bmFat),
          muscleMassKg: parseDecimal(bmMuscle),
          waistCm: parseDecimal(bmWaist),
          chestCm: parseDecimal(bmChest),
          hipCm: parseDecimal(bmHip),
          armCm: parseDecimal(bmArm),
          thighCm: parseDecimal(bmThigh),
          notes: bmNotes.trim() || null,
        }),
      });
    },
    onSuccess: () => {
      toast.success(t('body.toastSaved'));
      setBmWeight('');
      setBmFat('');
      setBmMuscle('');
      setBmWaist('');
      setBmChest('');
      setBmHip('');
      setBmArm('');
      setBmThigh('');
      setBmNotes('');
      setLogFormOpen(false);
      invalidateAllFitness();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : t('body.toastSaveError')),
  });

  const deleteBodyMetricMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/fitness/body-metrics/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success(t('body.toastDeleted'));
      invalidateAllFitness();
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : t('body.toastDeleteError')),
  });

  const loadMetricIntoForm = (m: BodyMetricDTO) => {
    setBmDateIso(m.dateIso);
    setBmWeight(m.weightKg != null ? String(m.weightKg) : '');
    setBmFat(m.bodyFatPct != null ? String(m.bodyFatPct) : '');
    setBmMuscle(m.muscleMassKg != null ? String(m.muscleMassKg) : '');
    setBmWaist(m.waistCm != null ? String(m.waistCm) : '');
    setBmChest(m.chestCm != null ? String(m.chestCm) : '');
    setBmHip(m.hipCm != null ? String(m.hipCm) : '');
    setBmArm(m.armCm != null ? String(m.armCm) : '');
    setBmThigh(m.thighCm != null ? String(m.thighCm) : '');
    setBmNotes(m.notes ?? '');
    if (m.waistCm || m.chestCm || m.hipCm || m.armCm || m.thighCm) {
      setShowPerimeters(true);
    }
    setLogFormOpen(true);
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = window.setTimeout(() => {
      scrollTimerRef.current = null;
      logFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
  };

  if ((isLoading && !data) || (telemetryQ.isLoading && !telemetryQ.data)) {
    return <FitnessPageSkeleton />;
  }

  if ((isError && !data) || (telemetryQ.isError && !telemetryQ.data)) {
    return (
      <div className="space-y-5">
        <FitnessSectionHeader
          section="body"
          onStartEmptyWorkout={startEmptyWorkout}
          onStartClimbingWorkout={() => {
            void startClimbingWorkout();
          }}
        />
        <FitnessQueryErrorCard
          accent="cyan"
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
  const { bodyMetrics } = data;
  const emaByDate = new Map(telemetry.series.map((p) => [p.dateIso, p.emaWeightKg]));
  const heightCm = telemetry.profile.heightCm;
  const showLogForm = logFormOpen || bodyMetrics.length === 0;

  return (
    <div className="space-y-5">
      <FitnessSectionHeader
        section="body"
        onStartEmptyWorkout={startEmptyWorkout}
        onStartClimbingWorkout={() => {
          void startClimbingWorkout();
        }}
      />

      <BodyProfileAndQuickLogBar
        telemetry={telemetry}
        profileOpen={profileOpen}
        onToggleProfile={() => setProfileOpen((v) => !v)}
        logFormOpen={showLogForm}
        onToggleLogForm={() => setLogFormOpen((v) => !v)}
      />

      {/* Quick Upsert Form */}
      {showLogForm && (
        <section
          ref={logFormRef}
          className="rounded-2xl bg-zinc-900/70 border border-cyan-500/35 p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">{t('body.logTitle')}</h2>
              <p className="text-xs text-zinc-500">
                {t('body.logSubtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPerimeters(!showPerimeters)}
              className="text-xs text-cyan-400 hover:text-cyan-300 cursor-pointer"
            >
              {showPerimeters ? t('body.hidePerimeters') : t('body.addPerimeters')}
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="flex flex-col text-[11px] text-zinc-400">
              <span>{t('body.date')}</span>
              <DateInput
                value={bmDateIso}
                allowClear={false}
                required
                ariaLabel={t('body.dateAria')}
                wrapperClassName="w-full mt-1"
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-base sm:text-xs text-zinc-100 tabular-nums focus:outline-none focus:border-cyan-500/60"
                onValidityChange={setIsBmDateValid}
                onChange={(iso) => {
                  if (iso) setBmDateIso(iso);
                }}
              />
            </div>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('body.weightKg')}
              <input
                type="text"
                inputMode="decimal"
                value={bmWeight}
                onChange={(e) => setBmWeight(e.target.value)}
                placeholder="78.4"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('body.bodyFatPct')}
              <input
                type="text"
                inputMode="decimal"
                value={bmFat}
                onChange={(e) => setBmFat(e.target.value)}
                placeholder="15.2"
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
            <label className="flex flex-col text-[11px] text-zinc-400">
              {t('body.muscleMassKg')}
              <input
                type="text"
                inputMode="decimal"
                value={bmMuscle}
                onChange={(e) => setBmMuscle(e.target.value)}
                placeholder={t('body.optional')}
                className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-base sm:text-xs text-zinc-100 tabular-nums"
              />
            </label>
          </div>

          {showPerimeters && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
              {[
                { label: t('body.waistCm'), val: bmWaist, set: setBmWaist },
                { label: t('body.chestCm'), val: bmChest, set: setBmChest },
                { label: t('body.hipCm'), val: bmHip, set: setBmHip },
                { label: t('body.armCm'), val: bmArm, set: setBmArm },
                { label: t('body.thighCm'), val: bmThigh, set: setBmThigh },
              ].map((f) => (
                <label key={f.label} className="flex flex-col text-[11px] text-zinc-400">
                  {f.label}
                  <input
                    type="text"
                    inputMode="decimal"
                    value={f.val}
                    onChange={(e) => f.set(e.target.value)}
                    placeholder="cm"
                    className="mt-1 rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-base sm:text-xs text-zinc-100 tabular-nums"
                  />
                </label>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={bmNotes}
              onChange={(e) => setBmNotes(e.target.value)}
              placeholder={t('body.notesPlaceholder')}
              className="flex-1 min-w-[200px] rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-base sm:text-xs text-zinc-200"
            />
            <button
              type="button"
              disabled={saveBodyMetricMut.isPending || !isBmDateValid}
              onClick={() => {
                if (!isBmDateValid) return;
                saveBodyMetricMut.mutate();
              }}
              className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {t('body.saveBtn')}
            </button>
          </div>
        </section>
      )}

      {/* Calm dismissible weight plateau notice */}
      <BodyWeightPlateauNotice
        plateau={telemetry.plateau}
        energyFlux28d={telemetry.energyFlux28d}
      />

      {/* Weight EMA + Hydration Noise + Tissue Partition */}
      <BodyWeightAndPartitionPanel
        telemetry={telemetry}
        windowKey={windowKey}
        onChangeWindow={setWindowKey}
      />

      {/* Morphology Indices + Perimeter Symmetry */}
      <BodyMorphologyAndPerimetersPanel
        telemetry={telemetry}
        windowKey={windowKey}
        onOpenPerimeterLog={openPerimeterLogForm}
      />

      {/* Relative Strength + Climbing + Empirical Energy Flux */}
      <BodyRelativeStrengthAndEnergyPanel telemetry={telemetry} />

      {/* Enriched Body Metrics Table */}
      <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-semibold text-zinc-100">
          {t('body.historyTitle', { n: bodyMetrics.length })}
        </h2>
        {bodyMetrics.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4">{t('body.historyEmpty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-zinc-800 text-[11px] text-zinc-500">
                  <th className="py-2 pr-3">{t('body.date')}</th>
                  <th className="py-2 pr-3">
                    {t('body.colWeight')} (<TermTooltip termId="ema">EMA</TermTooltip>)
                  </th>
                  <th className="py-2 pr-3">
                    {t('body.colFat')} (<TermTooltip termId="lean_mass">{t('body.colLean')}</TermTooltip>)
                  </th>
                  <th className="py-2 pr-3">{t('body.colMuscle')}</th>
                  <th className="py-2 pr-3">
                    {t('body.colWaist')} (<TermTooltip termId="whtr">WHtR</TermTooltip>)
                  </th>
                  <th className="py-2 pr-3">{t('body.colExtras')}</th>
                  <th className="py-2 pr-3">{t('body.colSource')}</th>
                  <th className="py-2 text-right">{t('body.colActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 tabular-nums">
                {bodyMetrics.map((m) => {
                  const emaW = emaByDate.get(m.dateIso) ?? null;
                  const refW = m.weightKg ?? emaW;
                  const leanKg =
                    refW != null && m.bodyFatPct != null
                      ? Math.round(refW * (1 - m.bodyFatPct / 100) * 10) / 10
                      : null;
                  const whtr =
                    m.waistCm != null && heightCm != null
                      ? computeWhtr(m.waistCm, heightCm)?.ratio ?? null
                      : null;
                  const extras = [
                    m.chestCm != null ? `${t('body.morph.chest')} ${formatKg(m.chestCm)}` : null,
                    m.hipCm != null ? `${t('body.morph.hipShort')} ${formatKg(m.hipCm)}` : null,
                    m.armCm != null ? `${t('body.morph.arm')} ${formatKg(m.armCm)}` : null,
                    m.thighCm != null ? `${t('body.morph.thigh')} ${formatKg(m.thighCm)}` : null,
                    m.notes ? m.notes : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <tr key={m.id} className="text-zinc-300">
                      <td className="py-2.5 pr-3 font-medium text-zinc-100 whitespace-nowrap">
                        {formatDateIso(m.dateIso)}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {m.weightKg != null ? `${formatKg(m.weightKg)} kg` : '—'}
                        {emaW != null && (
                          <span className="text-cyan-400/80 ml-1">({formatKg(emaW)})</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {m.bodyFatPct != null ? `${formatKg(m.bodyFatPct)}%` : '—'}
                        {leanKg != null && (
                          <span className="text-zinc-500 ml-1">({formatKg(leanKg)} kg)</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {m.muscleMassKg != null ? `${formatKg(m.muscleMassKg)} kg` : '—'}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {m.waistCm != null ? `${formatKg(m.waistCm)} cm` : '—'}
                        {whtr != null && (
                          <span className="text-zinc-500 ml-1">({whtr.toFixed(2)})</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-zinc-400">{extras || '—'}</td>
                      <td className="py-2.5 pr-3 text-zinc-500">{m.source}</td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => loadMetricIntoForm(m)}
                          className="p-1 text-zinc-400 hover:text-zinc-100 mr-1 cursor-pointer"
                          title={t('body.editTitle')}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(t('body.confirmDelete', { date: formatDateIso(m.dateIso) }))) {
                              deleteBodyMetricMut.mutate(m.id);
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
