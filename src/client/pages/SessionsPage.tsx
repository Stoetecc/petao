import { Suspense, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CloudOff, Mountain, Play, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import type {
  AnnualWrappedStatusDTO,
  FitnessWorkoutDTO,
  HevyWorkoutSyncInfoDTO,
  WorkoutPerceivedDifficulty,
} from '../../shared/types.js';
import { type ActiveWorkoutDraft } from '../lib/active-workout.js';
import { apiFetch, isOfflineOrTransientNetworkError } from '../lib/api.js';
import { useI18n } from '../i18n/index.js';
import { useSettings } from '../lib/useSettings.js';
import { formatVolume, SECTION_PATHS } from '../lib/fitness-constants.js';
import { formatDateIso } from '../lib/format.js';
import {
  buildWorkoutSubmissionFromDraft,
  enqueueWorkoutSubmission,
  flushOfflineWorkoutQueue,
  removeQueuedWorkout,
  retryQueuedWorkout,
  useOfflineWorkoutQueue,
  useOnlineStatus,
} from '../lib/offline-workout-queue.js';
import { type RoutineSortBy, sortRoutines } from '../lib/routine-sort.js';
import { HeatmapGrid, ACTIVITY_META } from '../components/HeatmapGrid.js';
import { DailyCheckinCard } from '../components/checkins/DailyCheckinCard.js';
import { FitnessBanner } from '../components/fitness/banner/FitnessBanner.js';
import {
  FitnessPageSkeleton,
  FitnessSectionHeader,
} from '../components/fitness/FitnessSectionHeader.js';
import { ActiveClimbingWorkoutPanel } from '../components/fitness/sessions/ActiveClimbingWorkoutPanel.js';
import { ActiveStrengthWorkoutPanel } from '../components/fitness/sessions/ActiveStrengthWorkoutPanel.js';
import { WorkoutHistorySection } from '../components/fitness/sessions/WorkoutHistorySection.js';
import { WorkoutPerceivedDifficultyChips } from '../components/fitness/sessions/WorkoutPerceivedDifficultyChips.js';
import {
  useFitnessOverview,
  useFitnessViewPreferences,
  useInvalidateFitness,
} from '../components/fitness/useFitnessOverview.js';
import { useWorkoutLauncher } from '../components/fitness/useWorkoutLauncher.js';
import { PreWorkoutBriefingCard } from '../components/health-coach/PreWorkoutBriefingCard.js';
import { lazyWithRetry } from '../lib/lazy-retry.js';
import { useToast } from '../components/Toast.js';

const PostWorkoutDebriefModal = lazyWithRetry(() =>
  import('../components/health-coach/PostWorkoutDebriefModal.js').then((m) => ({
    default: m.PostWorkoutDebriefModal,
  }))
);
const ExerciseLibraryPickerModal = lazyWithRetry(() =>
  import('../components/fitness/routines/ExerciseLibraryPickerModal.js').then((m) => ({
    default: m.ExerciseLibraryPickerModal,
  }))
);

export function SessionsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialExpandedWorkoutId = useMemo(() => {
    const raw = Number(searchParams.get('workout'));
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }, [searchParams]);
  const invalidateAllFitness = useInvalidateFitness();

  const {
    selectedYear,
    routineSort,
    handleChangeHeatmapYear,
    handleChangeRoutineSortBy,
    handleToggleRoutineSortDirection,
  } = useFitnessViewPreferences();

  const { data, isLoading } = useFitnessOverview(selectedYear);
  const {
    draft,
    setDraft,
    exerciseMap,
    startEmptyWorkout,
    startClimbingWorkout,
    startFromRoutine,
    editStrengthWorkout,
    editClimbingWorkout,
    repeatClimbingWorkout,
    repeatPastWorkout,
    addExerciseToDraft,
  } = useWorkoutLauncher(data?.exercises);

  const isOnline = useOnlineStatus();
  const { items: queueItems, syncingCount } = useOfflineWorkoutQueue();
  const [debriefWorkoutId, setDebriefWorkoutId] = useState<number | null>(null);
  const [recentSavedWorkout, setRecentSavedWorkout] = useState<{
    id: number;
    name: string;
    perceivedDifficulty: WorkoutPerceivedDifficulty | null;
  } | null>(null);

  const wrappedStatusQ = useQuery({
    queryKey: ['wrapped-status'],
    queryFn: () => apiFetch<AnnualWrappedStatusDTO>('/api/wrapped'),
    staleTime: 10 * 60_000,
  });

  const settingsQ = useSettings();

  const [syncingHevyWorkoutId, setSyncingHevyWorkoutId] = useState<number | null>(null);
  const [showLibrary, setShowLibrary] = useState(false);

  const saveWorkoutMut = useMutation({
    mutationFn: async (currentDraft: ActiveWorkoutDraft) => {
      const submission = buildWorkoutSubmissionFromDraft(currentDraft, exerciseMap);

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const queuedItem = enqueueWorkoutSubmission(submission, currentDraft);
        return { mode: 'queued' as const, queuedItem };
      }

      try {
        const saved = await apiFetch<FitnessWorkoutDTO>(submission.request.endpoint, {
          method: submission.request.method,
          body: JSON.stringify(submission.request.payload),
          timeoutMs: 8000,
        });
        return { mode: 'saved' as const, saved };
      } catch (err) {
        if (isOfflineOrTransientNetworkError(err)) {
          const queuedItem = enqueueWorkoutSubmission(submission, currentDraft);
          return { mode: 'queued' as const, queuedItem };
        }
        throw err;
      }
    },
    onSuccess: (outcome) => {
      setDraft(null);
      if (outcome.mode === 'queued') {
        toast.info(
          t('sessions.queuedToast', {
            name: outcome.queuedItem.name,
            summary: outcome.queuedItem.summaryLabel,
          })
        );
        return;
      }

      const { saved } = outcome;
      setRecentSavedWorkout({
        id: saved.id,
        name: saved.name,
        perceivedDifficulty: saved.perceivedDifficulty ?? null,
      });
      const prTxt = saved.prCount > 0 ? ` · ${saved.prCount} PR(s)!` : '';
      const ghTxt =
        saved.linkedSource === 'google_health' ? ' · Google Health' : '';
      if (saved.activityKind === 'indoor_climbing' || saved.totalRoutes > 0) {
        const gradeTxt = saved.bestClimbingGrade
          ? t('history.maxGradeSuffix', { grade: saved.bestClimbingGrade })
          : '';
        toast.success(
          t('sessions.savedClimbingToast', {
            name: saved.name,
            done: saved.completedRoutes,
            total: saved.totalRoutes,
            grade: gradeTxt,
            pr: prTxt,
            gh: ghTxt,
          })
        );
      } else {
        toast.success(
          t('sessions.savedStrengthToast', {
            name: saved.name,
            volume: formatVolume(saved.totalVolumeKg),
            pr: prTxt,
            gh: ghTxt,
          })
        );
        if (saved.hevySync?.status === 'pending_mapping') {
          toast.info(
            t('sessions.hevyPendingToast', { count: saved.hevySync.unmappedExercises.length })
          );
        }
      }
      invalidateAllFitness();
      void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : t('sessions.saveError')),
  });

  const handleSyncOfflineQueue = async () => {
    const res = await flushOfflineWorkoutQueue({
      onUnauthorized: () => {
        void qc.invalidateQueries({ queryKey: ['auth-status'] });
      },
    });
    if (res.synced.length > 0) {
      invalidateAllFitness();
      void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
      toast.success(
        res.synced.length === 1
          ? t('sessions.syncedOneToast', { name: res.synced[0]!.name })
          : t('sessions.syncedManyToast', { count: res.synced.length })
      );
    } else if (res.remainingPending > 0) {
      toast.info(t('sessions.noStableConn'));
    }
  };

  const syncHevyMut = useMutation({
    mutationFn: (id: number) => {
      setSyncingHevyWorkoutId(id);
      return apiFetch<{
        ok: boolean;
        sync: HevyWorkoutSyncInfoDTO | null;
        workout: FitnessWorkoutDTO;
      }>(`/api/fitness/workouts/${id}/hevy-sync`, { method: 'POST' });
    },
    onSuccess: (res) => {
      invalidateAllFitness();
      void qc.invalidateQueries({ queryKey: ['hevy-status'] });
      if (res.sync?.status === 'synced') {
        toast.success(t('sessions.hevyUploadedToast', { name: res.workout.name }));
      } else if (res.sync?.status === 'pending_mapping') {
        toast.info(
          t('sessions.hevyPendingToast', { count: res.sync.unmappedExercises.length })
        );
      } else if (res.sync?.status === 'error') {
        toast.error(res.sync.lastError ?? t('sessions.hevySyncError'));
      }
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : t('sessions.hevyError')),
    onSettled: () => setSyncingHevyWorkoutId(null),
  });

  const updateDifficultyMut = useMutation({
    mutationFn: ({ id, perceivedDifficulty }: { id: number; perceivedDifficulty: WorkoutPerceivedDifficulty | null }) =>
      apiFetch<FitnessWorkoutDTO>(`/api/fitness/workouts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ perceivedDifficulty }),
      }),
    onSuccess: (updated) => {
      setRecentSavedWorkout((prev) =>
        prev && prev.id === updated.id
          ? { ...prev, perceivedDifficulty: updated.perceivedDifficulty ?? null }
          : prev
      );
      invalidateAllFitness();
      void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
      void qc.invalidateQueries({ queryKey: ['coach-post-workout', updated.id] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : t('sessions.saveError')),
  });

  const deleteWorkoutMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: boolean; hadHevySync?: boolean }>(`/api/fitness/workouts/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: (res) => {
      if (res.hadHevySync) {
        toast.info(t('sessions.deletedHevyInfo'));
      } else {
        toast.success(t('sessions.deletedSuccess'));
      }
      invalidateAllFitness();
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : t('sessions.deleteError')),
  });

  const sortedQuickLaunchRoutines = useMemo(
    () => sortRoutines(data?.routines ?? [], routineSort),
    [data?.routines, routineSort]
  );

  const lastClimbingWorkout = useMemo(() => {
    const list = (data?.recentWorkouts ?? []).filter((w) => w.activityKind === 'indoor_climbing');
    if (list.length === 0) return null;
    return [...list].sort((a, b) => {
      const cmp = b.dateIso.localeCompare(a.dateIso);
      return cmp !== 0 ? cmp : b.startedAt - a.startedAt;
    })[0]!;
  }, [data?.recentWorkouts]);

  if (isLoading || !data) {
    return <FitnessPageSkeleton />;
  }

  const { routines, exercises, recentWorkouts, heatmap365, availableYears } = data;

  return (
    <div className="space-y-5">
      <FitnessSectionHeader
        section="sessions"
        onStartEmptyWorkout={startEmptyWorkout}
        onStartClimbingWorkout={() => {
          void startClimbingWorkout();
        }}
      />

      {!draft &&
        wrappedStatusQ.data?.showNewYearBanner &&
        wrappedStatusQ.data.bannerTargetYear != null && (
          <Link
            to={`/wrapped/${wrappedStatusQ.data.bannerTargetYear}`}
            className="block rounded-2xl bg-gradient-to-r from-emerald-500/20 via-amber-500/15 to-violet-500/20 border border-emerald-500/35 px-4 py-3 hover:border-emerald-400/60 transition-colors"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Sparkles className="w-5 h-5 text-amber-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-white truncate">
                    {t('sessions.wrappedBannerTitle', { year: wrappedStatusQ.data.bannerTargetYear })}
                  </p>
                  <p className="text-[11px] text-zinc-300 truncate">
                    {t('sessions.wrappedBannerSubtitle')}
                  </p>
                </div>
              </div>
              <span className="px-3 py-1.5 rounded-xl bg-emerald-500 text-zinc-950 text-xs font-semibold shrink-0">
                {t('sessions.wrappedBannerOpen')}
              </span>
            </div>
          </Link>
        )}

      <div className="space-y-5">
        {draft && draft.sessionKind === 'indoor_climbing' ? (
          <ActiveClimbingWorkoutPanel
            draft={draft}
            isSaving={saveWorkoutMut.isPending}
            showGoogleHealthLinkHint={Boolean(data?.health.today.googleHealthConnected)}
            onChangeDraft={setDraft}
            onSave={(d) => saveWorkoutMut.mutate(d)}
          />
        ) : draft ? (
          <ActiveStrengthWorkoutPanel
            draft={draft}
            exercises={exercises}
            exerciseMap={exerciseMap}
            isSaving={saveWorkoutMut.isPending}
            onChangeDraft={setDraft}
            onAddExercise={addExerciseToDraft}
            onOpenExerciseLibrary={() => setShowLibrary(true)}
            onRequestCreateExercise={() =>
              navigate(SECTION_PATHS.routines, { state: { openNewExercise: true } })
            }
            onSave={(d) => saveWorkoutMut.mutate(d)}
          />
        ) : (
          <div className="space-y-5">
            {queueItems.length > 0 && (
              <section className="rounded-2xl bg-zinc-900/80 border border-amber-500/35 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                    <CloudOff className="w-4 h-4 text-amber-300 shrink-0" />
                    <span>{t('sessions.queueTitle', { count: queueItems.length })}</span>
                  </div>
                  {isOnline && (
                    <button
                      type="button"
                      disabled={syncingCount > 0}
                      onClick={() => void handleSyncOfflineQueue()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-semibold text-emerald-100 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingCount > 0 ? 'animate-spin' : ''}`} />
                      <span>{syncingCount > 0 ? t('sessions.syncingBtn') : t('sessions.syncNow')}</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {queueItems.map((item) => (
                    <div
                      key={item.queueId}
                      className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-zinc-100 truncate">{item.name}</span>
                          <span className="text-[11px] text-zinc-400">
                            {formatDateIso(item.dateIso)}
                          </span>
                          {item.summaryLabel && (
                            <span className="text-[11px] text-zinc-300 tabular-nums">
                              · {item.summaryLabel}
                            </span>
                          )}
                        </div>
                        <p
                          className={`text-[11px] mt-0.5 ${
                            item.status === 'failed_permanent'
                              ? 'text-rose-300'
                              : item.status === 'syncing'
                                ? 'text-emerald-300'
                                : 'text-amber-300/90'
                          }`}
                        >
                          {item.status === 'syncing'
                            ? t('sessions.queueSyncing')
                            : item.status === 'failed_permanent'
                              ? t('sessions.queueSaveError', {
                                  error: item.lastError ?? t('sessions.queueReviewDraft'),
                                })
                              : isOnline
                                ? t('sessions.queuePendingSync')
                                : t('sessions.queuePendingNet')}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.draftSnapshot && (
                          <button
                            type="button"
                            disabled={item.status === 'syncing'}
                            onClick={() => {
                              const p = item.request.payload;
                              const frozenFinishedAt =
                                item.draftSnapshot.frozenFinishedAt ??
                                (item.request.method === 'POST' && typeof p.finishedAt === 'number'
                                  ? p.finishedAt
                                  : null);
                              const frozenDurationMinutes =
                                item.draftSnapshot.frozenDurationMinutes ??
                                (item.request.method === 'POST' && typeof p.durationMinutes === 'number'
                                  ? p.durationMinutes
                                  : null);
                              setDraft({
                                ...item.draftSnapshot,
                                ...(frozenFinishedAt != null ? { frozenFinishedAt } : {}),
                                ...(frozenDurationMinutes != null ? { frozenDurationMinutes } : {}),
                              });
                              removeQueuedWorkout(item.queueId);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-200 cursor-pointer disabled:opacity-50"
                          >
                            {t('sessions.editDraft')}
                          </button>
                        )}
                        {item.status === 'failed_permanent' && (
                          <>
                            <button
                              type="button"
                              onClick={() => retryQueuedWorkout(item.queueId)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] text-emerald-200 cursor-pointer"
                            >
                              {t('sessions.retry')}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeQueuedWorkout(item.queueId)}
                              title={t('sessions.discardFailed')}
                              aria-label={t('sessions.discardFailed')}
                              className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {recentSavedWorkout && (
              <section className="rounded-2xl bg-violet-500/10 border border-violet-500/30 p-3.5 sm:px-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs text-violet-100">
                    <Sparkles className="w-4 h-4 text-violet-300 shrink-0" />
                    <span>{t('sessions.debriefPrompt', { name: recentSavedWorkout.name })}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDebriefWorkoutId(recentSavedWorkout.id)}
                      className="px-3 py-1.5 rounded-xl bg-violet-500/25 hover:bg-violet-500/35 border border-violet-400/40 text-xs font-semibold text-violet-100 cursor-pointer"
                    >
                      {t('sessions.viewDebrief')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRecentSavedWorkout(null)}
                    className="p-1 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                    aria-label={t('sessions.hideDebriefNotice')}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                </div>
                <WorkoutPerceivedDifficultyChips
                  compact
                  value={recentSavedWorkout.perceivedDifficulty}
                  disabled={updateDifficultyMut.isPending}
                  onChange={(next) =>
                    updateDifficultyMut.mutate({
                      id: recentSavedWorkout.id,
                      perceivedDifficulty: next,
                    })
                  }
                />
              </section>
            )}

            {/* Quick Launch Sessions Strip (arriba del todo para empezar en 1 toque en el gym) */}
            <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">{t('sessions.startTitle')}</h2>
                  <p className="text-xs text-zinc-500">{t('sessions.startSubtitle')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {routines.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={t('sessions.sortRoutinesAria')}
                        value={routineSort.sortBy}
                        onChange={(e) => handleChangeRoutineSortBy(e.target.value as RoutineSortBy)}
                        className="h-8 px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-emerald-500/50 cursor-pointer"
                      >
                        <option value="alphabetical">{t('sessions.sortAlphabetical')}</option>
                        <option value="createdAt">{t('sessions.sortCreatedAt')}</option>
                        <option value="lastPerformed">{t('sessions.sortLastPerformed')}</option>
                      </select>
                      <button
                        type="button"
                        onClick={handleToggleRoutineSortDirection}
                        title={
                          routineSort.direction === 'desc'
                            ? t('sessions.sortDescTitle')
                            : t('sessions.sortAscTitle')
                        }
                        aria-label={
                          routineSort.direction === 'desc'
                            ? t('sessions.sortDesc')
                            : t('sessions.sortAsc')
                        }
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-zinc-950 hover:bg-zinc-800/80 border border-zinc-800 text-xs text-zinc-300 cursor-pointer"
                      >
                        {routineSort.direction === 'desc' ? (
                          <ArrowDown className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <ArrowUp className="w-3.5 h-3.5 text-emerald-400" />
                        )}
                        <span className="hidden sm:inline">
                          {routineSort.direction === 'desc'
                            ? t('sessions.sortDesc')
                            : t('sessions.sortAsc')}
                        </span>
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      navigate(SECTION_PATHS.routines, { state: { openNewRoutine: true } })
                    }
                    className="text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer"
                  >
                    {t('sessions.newRoutine')}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {sortedQuickLaunchRoutines.map((rt) => (
                  <div
                    key={rt.id}
                    className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: rt.color }}
                        />
                        <p className="text-sm font-semibold text-zinc-100 truncate">{rt.name}</p>
                      </div>
                      <p className="text-[11px] text-zinc-400 truncate mt-1">
                        {t('sessions.exercisesCount', { count: rt.items.length })}
                        {rt.lastPerformedDateIso
                          ? t('sessions.lastDate', { date: formatDateIso(rt.lastPerformedDateIso) })
                          : t('sessions.neverDone')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void startFromRoutine(rt);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold shrink-0 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>{t('sessions.trainBtn')}</span>
                    </button>
                  </div>
                ))}

                <div className="rounded-xl bg-zinc-950/80 border border-amber-500/25 p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: '#f59e0b' }}
                      />
                      <p className="text-sm font-semibold text-zinc-100 truncate">
                        {t('sessions.indoorClimbing')}
                      </p>
                    </div>
                    <p className="text-[11px] text-zinc-400 truncate mt-1">
                      {lastClimbingWorkout
                        ? `${
                            lastClimbingWorkout.totalRoutes > 0
                              ? `${lastClimbingWorkout.totalRoutes} ${lastClimbingWorkout.totalRoutes === 1 ? t('sessions.routeOne') : t('sessions.routeMany')} · `
                              : ''
                          }${t('sessions.climbingLast', { date: formatDateIso(lastClimbingWorkout.dateIso) })}`
                        : t('sessions.climbingEmpty')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void startClimbingWorkout();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    <Mountain className="w-3.5 h-3.5 text-amber-400" />
                    <span>{t('sessions.climbBtn')}</span>
                  </button>
                </div>
              </div>

              {routines.length === 0 && (
                <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-4 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-zinc-400">{t('sessions.noRoutinesYet')}</span>
                  <div className="flex items-center gap-2">
                    {exercises.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setShowLibrary(true)}
                        className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-200 cursor-pointer"
                      >
                        {t('sessions.pickFromLibrary')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        navigate(SECTION_PATHS.routines, { state: { openNewRoutine: true } })
                      }
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300 font-medium cursor-pointer"
                    >
                      {t('sessions.createFirstRoutine')}
                    </button>
                  </div>
                </div>
              )}
            </section>

            <PreWorkoutBriefingCard
              routines={routines}
              onStartRoutine={(rt, targets, briefing) => {
                void startFromRoutine(rt, targets, briefing);
              }}
              onStartClimbing={(briefing) => {
                void startClimbingWorkout(briefing);
              }}
            />

            <DailyCheckinCard accent="emerald" defaultCollapsedWhenFilled />

            <FitnessBanner
              hidden={false}
              onStartRoutineId={(id) => {
                const routine = routines.find((x) => x.id === id);
                if (routine) void startFromRoutine(routine);
              }}
              onStartClimbing={() => {
                void startClimbingWorkout();
              }}
              onGoto={(target) => navigate(SECTION_PATHS[target])}
            />
          </div>
        )}

        {!draft && (
          <>
            {/* Heatmap anual */}
            <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    {t('sessions.consistencyTitle')}
                  </h2>
                  <p className="text-xs text-zinc-500">{t('sessions.consistencySubtitle')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleChangeHeatmapYear(null)}
                      className={`min-h-9 px-3 py-1 rounded-lg text-xs cursor-pointer ${
                        selectedYear === null
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      365d
                    </button>
                    {availableYears.map((yr) => (
                      <button
                        key={yr}
                        type="button"
                        onClick={() => handleChangeHeatmapYear(yr)}
                        className={`min-h-9 px-3 py-1 rounded-lg text-xs tabular-nums cursor-pointer ${
                          selectedYear === yr
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {yr}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <HeatmapGrid
                cells={heatmap365}
                accent="rose"
                unitLabel={t('sessions.heatmapUnit')}
                colorMode="activity"
              />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-[11px] text-zinc-400">
                {(['indoor_climbing', 'strength', 'walking', 'other'] as const).map((kind) => {
                  const meta = ACTIVITY_META[kind];
                  return (
                    <span key={kind} className="inline-flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-sm"
                        style={{ backgroundColor: meta.solidHex }}
                      />
                      <span>{t(`heatmap.activity.${kind}` as Parameters<typeof t>[0])}</span>
                    </span>
                  );
                })}
                <span className="text-zinc-400">{t('sessions.multiActivityHint')}</span>
              </div>
            </section>

            <WorkoutHistorySection
              recentWorkouts={recentWorkouts}
              initialExpandedWorkoutId={initialExpandedWorkoutId}
              hasActiveDraft={false}
              hevyEnabled={Boolean(settingsQ.data?.hevyEnabled)}
              syncingHevyWorkoutId={syncingHevyWorkoutId}
              onSyncWorkoutToHevy={(id) => syncHevyMut.mutate(id)}
              onOpenDebrief={(id) => setDebriefWorkoutId(id)}
              onEditClimbing={editClimbingWorkout}
              onEditStrength={editStrengthWorkout}
              onRepeatClimbing={repeatClimbingWorkout}
              onRepeatStrength={repeatPastWorkout}
              onDeleteWorkout={(id) => deleteWorkoutMut.mutate(id)}
            />
          </>
        )}
      </div>

      {debriefWorkoutId !== null && (
        <Suspense fallback={null}>
          <PostWorkoutDebriefModal
            workoutId={debriefWorkoutId}
            onClose={() => setDebriefWorkoutId(null)}
          />
        </Suspense>
      )}

      {showLibrary && (
        <Suspense fallback={null}>
          <ExerciseLibraryPickerModal
            isOpen={showLibrary}
            onClose={() => setShowLibrary(false)}
            exercises={exercises}
          />
        </Suspense>
      )}
    </div>
  );
}
