import { Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  MapPin,
  Mountain,
  RefreshCw,
  RotateCcw,
  Route,
  Sparkles,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import { CLIMBING_LEVEL_BY_ID } from '../../../../shared/climbing.js';
import type { ExerciseEquipment, FitnessWorkoutDTO } from '../../../../shared/types.js';
import { formatSetPerformance } from '../../../lib/active-workout.js';
import {
  formatPace,
  formatVolume,
  getEquipmentLabel,
  getSetTypeMeta,
} from '../../../lib/fitness-constants.js';
import { formatDateIso, formatNumber } from '../../../lib/format.js';
import { useI18n } from '../../../i18n/index.js';
import { formatLocalizedClimbingRouteLabel } from '../../../i18n/domain-labels.js';
import { lazyWithRetry } from '../../../lib/lazy-retry.js';
import { TermTooltip } from '../../TermTooltip.js';
import { WorkoutHrZonesBar } from '../WorkoutHrZonesBar.js';
import { WorkoutSoundtrackPanel } from '../WorkoutSoundtrackPanel.js';
import { WorkoutPerceivedDifficultyBadge } from './WorkoutPerceivedDifficultyChips.js';

const WorkoutRouteAndTelemetryPanel = lazyWithRetry(() =>
  import('../WorkoutRouteAndTelemetryPanel.js').then((m) => ({
    default: m.WorkoutRouteAndTelemetryPanel,
  }))
);

export interface WorkoutHistorySectionProps {
  recentWorkouts: ReadonlyArray<FitnessWorkoutDTO>;
  initialExpandedWorkoutId?: number | null;
  hasActiveDraft: boolean;
  hevyEnabled?: boolean;
  syncingHevyWorkoutId?: number | null;
  onSyncWorkoutToHevy?: (workoutId: number) => void;
  onOpenDebrief: (workoutId: number) => void;
  onEditClimbing: (workout: FitnessWorkoutDTO) => void;
  onEditStrength: (workout: FitnessWorkoutDTO) => void;
  onRepeatClimbing: (workout: FitnessWorkoutDTO) => void;
  onRepeatStrength: (workout: FitnessWorkoutDTO) => void;
  onDeleteWorkout: (workoutId: number) => void;
}

export function WorkoutHistorySection({
  recentWorkouts,
  initialExpandedWorkoutId = null,
  hasActiveDraft,
  hevyEnabled = false,
  syncingHevyWorkoutId = null,
  onSyncWorkoutToHevy,
  onOpenDebrief,
  onEditClimbing,
  onEditStrength,
  onRepeatClimbing,
  onRepeatStrength,
  onDeleteWorkout,
}: WorkoutHistorySectionProps) {
  const { t, locale } = useI18n();
  const [expandedWorkoutId, setExpandedWorkoutId] = useState<number | null>(
    initialExpandedWorkoutId
  );

  useEffect(() => {
    if (initialExpandedWorkoutId == null) return;
    setExpandedWorkoutId(initialExpandedWorkoutId);
    const t = window.setTimeout(() => {
      document
        .getElementById(`workout-${initialExpandedWorkoutId}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    return () => window.clearTimeout(t);
  }, [initialExpandedWorkoutId]);

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3.5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-zinc-100">
          {t('history.title', { count: recentWorkouts.length })}
        </h2>
      </div>

      {recentWorkouts.length === 0 ? (
        <p className="text-xs text-zinc-500 py-6 text-center">
          {t('history.empty')}
        </p>
      ) : (
        <div className="space-y-2.5">
          {recentWorkouts.map((w) => {
            const isExpanded = expandedWorkoutId === w.id;
            const isCardioOrRoute =
              w.sets.length === 0 &&
              w.climbingRoutes.length === 0 &&
              w.activityKind !== 'strength' &&
              w.activityKind !== 'indoor_climbing';
            const groupedSets = new Map<
              string,
              {
                exerciseName: string;
                equipment: ExerciseEquipment | null;
                sets: FitnessWorkoutDTO['sets'];
              }
            >();
            for (const s of w.sets) {
              const key = `${s.exerciseName}::${s.equipment ?? ''}`;
              let group = groupedSets.get(key);
              if (!group) {
                group = {
                  exerciseName: s.exerciseName,
                  equipment: s.equipment,
                  sets: [],
                };
                groupedSets.set(key, group);
              }
              group.sets.push(s);
            }

            return (
              <div
                key={w.id}
                id={`workout-${w.id}`}
                className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-3.5 space-y-2.5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
                  <div className="w-full sm:w-auto sm:flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedWorkoutId(isExpanded ? null : w.id)}
                        aria-expanded={isExpanded}
                        className="text-left inline-flex flex-wrap items-center gap-1.5 sm:gap-2 cursor-pointer"
                      >
                        <span className="text-sm font-semibold text-zinc-100">{w.name}</span>
                        {w.activityKind === 'indoor_climbing' && (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            <Mountain className="w-3 h-3 shrink-0" />
                            {t('history.indoorClimbing')}
                          </span>
                        )}
                        {w.source === 'google_health' && (
                          <span className="whitespace-nowrap text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            Google Health
                          </span>
                        )}
                        {w.linkedSource === 'google_health' && (
                          <span className="whitespace-nowrap text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            {t('history.ghLinked')}
                          </span>
                        )}
                        {w.hasGps && (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-medium px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
                            <MapPin className="w-2.5 h-2.5 shrink-0" />
                            {w.routePlaceLabel ?? 'GPS'}
                          </span>
                        )}
                        {w.preWorkout && (
                          <span
                            title={t('history.preWorkoutTitle')}
                            className="inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30"
                          >
                            <Zap className="w-3 h-3 shrink-0" />
                            {t('history.preWorkout')}
                          </span>
                        )}
                        <span className="whitespace-nowrap text-[11px] text-zinc-500 tabular-nums">
                          {formatDateIso(w.dateIso)}
                        </span>
                      </button>
                      {w.prCount > 0 && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          <Award className="w-3 h-3 shrink-0" />
                          {w.prCount} <TermTooltip termId="pr">PR</TermTooltip>
                        </span>
                      )}
                      <WorkoutPerceivedDifficultyBadge value={w.perceivedDifficulty} />
                      {w.isDeload && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-200 border border-cyan-500/35">
                          {t('history.deloadBadge')}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedWorkoutId(isExpanded ? null : w.id)}
                      className="w-full text-left text-xs text-zinc-400 mt-1 leading-relaxed tabular-nums cursor-pointer"
                    >
                      {w.totalRoutes > 0 ? (
                        <>
                          {w.durationMinutes} min · {w.completedRoutes}/{w.totalRoutes}{' '}
                          {w.totalRoutes === 1 ? t('workout.routeOne') : t('workout.routesLabel')}
                          {w.bestClimbingGrade ? t('history.maxGradeSuffix', { grade: w.bestClimbingGrade }) : ''}
                          {w.avgHrBpm != null ? ` · ${w.avgHrBpm} bpm` : ''}
                        </>
                      ) : w.totalSets > 0 ? (
                        <>
                          {w.durationMinutes} min · {w.totalSets} {t('workout.setsLabel')} ·{' '}
                          {formatVolume(w.totalVolumeKg)}
                          {w.avgHrBpm != null ? ` · ${w.avgHrBpm} bpm` : ''}
                          {w.exerciseNames.length > 0
                            ? ` · ${w.exerciseNames.slice(0, 4).join(', ')}`
                            : ''}
                        </>
                      ) : (
                        <>
                          {w.durationMinutes} min
                          {w.caloriesKcal != null ? ` · ${w.caloriesKcal} kcal` : ''}
                          {w.avgHrBpm != null ? ` · ${w.avgHrBpm} bpm` : ''}
                          {w.distanceMeters != null && w.distanceMeters > 0
                            ? ` · ${(w.distanceMeters / 1000).toFixed(2)} km`
                            : ''}
                          {w.paceSecPerKm != null && w.distanceMeters != null && w.distanceMeters >= 100
                            ? ` · ${formatPace(w.paceSecPerKm)}`
                            : ''}
                          {w.elevationGainMeters != null && w.elevationGainMeters > 0
                            ? ` · +${w.elevationGainMeters} m`
                            : ''}
                          {w.activeZoneMinutes != null && w.activeZoneMinutes > 0
                            ? ` · ${w.activeZoneMinutes}${t('history.zoneSuffix')}`
                            : ''}
                          {w.steps != null && w.steps > 0
                            ? ` · ${formatNumber(w.steps)}${t('history.stepsSuffix')}`
                            : ''}
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-1.5 pt-2 sm:pt-0 border-t border-zinc-800/60 sm:border-0 shrink-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {((w.totalSets > 0 && w.activityKind !== 'indoor_climbing') ||
                        (w.activityKind === 'indoor_climbing' && w.completedRoutes > 0) ||
                        w.climbingRoutes.some((r) => r.isCompleted)) && (
                        <>
                          {w.hevySync?.status === 'synced' ? (
                            <button
                              type="button"
                              disabled={syncingHevyWorkoutId === w.id}
                              onClick={() => {
                                if (
                                  window.confirm(t('history.hevyResyncConfirm'))
                                ) {
                                  onSyncWorkoutToHevy?.(w.id);
                                }
                              }}
                              title={t('history.hevySyncedTitle')}
                              className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 text-[11px] sm:text-xs text-sky-200 whitespace-nowrap cursor-pointer disabled:opacity-50"
                            >
                              {syncingHevyWorkoutId === w.id ? (
                                <RefreshCw className="w-3 h-3 shrink-0 animate-spin" />
                              ) : (
                                <Check className="w-3 h-3 shrink-0 text-emerald-400" />
                              )}
                              <span>Hevy</span>
                            </button>
                          ) : w.hevySync?.status === 'pending_mapping' ? (
                            <Link
                              to="/settings#hevy"
                              title={t('history.hevyMissingMap', {
                                names: w.hevySync.unmappedExercises.map((u) => u.exerciseName).join(', '),
                              })}
                              className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-[11px] sm:text-xs text-amber-200 whitespace-nowrap"
                            >
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>
                                {t('history.hevyMapBtn', { n: w.hevySync.unmappedExercises.length })}
                              </span>
                            </Link>
                          ) : w.hevySync?.status === 'syncing' ? (
                            <span
                              title={t('history.hevyUploadingTitle')}
                              className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-[11px] sm:text-xs text-sky-200 whitespace-nowrap"
                            >
                              <RefreshCw className="w-3 h-3 shrink-0 animate-spin" />
                              <span>{t('history.hevyUploading')}</span>
                            </span>
                          ) : w.hevySync?.status === 'error' ? (
                            <button
                              type="button"
                              disabled={syncingHevyWorkoutId === w.id}
                              onClick={() => onSyncWorkoutToHevy?.(w.id)}
                              title={w.hevySync.lastError ?? t('history.hevyErrorDefault')}
                              className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-[11px] sm:text-xs text-rose-200 whitespace-nowrap cursor-pointer disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`w-3 h-3 shrink-0 ${syncingHevyWorkoutId === w.id ? 'animate-spin' : ''}`}
                              />
                              <span>{t('history.hevyRetry')}</span>
                            </button>
                          ) : hevyEnabled ? (
                            <button
                              type="button"
                              disabled={syncingHevyWorkoutId === w.id}
                              onClick={() => onSyncWorkoutToHevy?.(w.id)}
                              title={t('history.hevyUploadTitle')}
                              className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] sm:text-xs text-zinc-300 whitespace-nowrap cursor-pointer disabled:opacity-50"
                            >
                              {syncingHevyWorkoutId === w.id ? (
                                <RefreshCw className="w-3 h-3 shrink-0 animate-spin" />
                              ) : (
                                <Upload className="w-3 h-3 shrink-0 text-sky-400" />
                              )}
                              <span>Hevy</span>
                            </button>
                          ) : null}
                        </>
                      )}
                      {(isCardioOrRoute || w.hasGps) && (
                        <Link
                          to={`/routes?workout=${w.id}`}
                          title={t('history.openRoutesTitle')}
                          className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 border border-teal-500/30 text-[11px] sm:text-xs text-teal-200 whitespace-nowrap"
                        >
                          <Route className="w-3 h-3 shrink-0" />
                          <span>{w.hasGps ? t('history.viewRoute') : t('history.viewCardio')}</span>
                        </Link>
                      )}
                      {(w.source === 'manual' ||
                        w.source === 'google_health' ||
                        w.sets.length > 0 ||
                        w.climbingRoutes.length > 0) && (
                        <button
                          type="button"
                          onClick={() => onOpenDebrief(w.id)}
                          title={t('history.viewDebriefTitle')}
                          className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-violet-500/10 hover:bg-violet-500/20 border border-violet-500/25 text-[11px] sm:text-xs text-violet-200 whitespace-nowrap cursor-pointer"
                        >
                          <Sparkles className="w-3 h-3 shrink-0" />
                          <span>Debrief</span>
                        </button>
                      )}
                      {!hasActiveDraft && w.activityKind === 'indoor_climbing' && (
                        <button
                          type="button"
                          onClick={() => onEditClimbing(w)}
                          title={
                            w.climbingRoutes.length > 0
                              ? t('history.editRoutesTitle')
                              : t('history.assignRoutesTitle')
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-[11px] sm:text-xs text-amber-200 whitespace-nowrap cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3 shrink-0" />
                          <span>{w.climbingRoutes.length > 0 ? t('history.editRoutes') : t('history.addRoutes')}</span>
                        </button>
                      )}
                      {!hasActiveDraft && w.climbingRoutes.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onRepeatClimbing(w)}
                          title={t('history.repeatClimbingTitle')}
                          className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] sm:text-xs text-zinc-300 whitespace-nowrap cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3 shrink-0" />
                          <span>{t('history.repeat')}</span>
                        </button>
                      )}
                      {!hasActiveDraft && w.sets.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => onEditStrength(w)}
                            title={t('history.editStrengthTitle')}
                            className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-[11px] sm:text-xs text-sky-200 whitespace-nowrap cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3 shrink-0" />
                            <span>{t('history.editStrength')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRepeatStrength(w)}
                            title={t('history.repeatStrengthTitle')}
                            className="inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] sm:text-xs text-zinc-300 whitespace-nowrap cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3 shrink-0" />
                            <span>{t('history.repeat')}</span>
                          </button>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setExpandedWorkoutId(isExpanded ? null : w.id)}
                        aria-label={isExpanded ? t('history.collapseAria') : t('history.expandAria')}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(t('history.confirmDelete', { name: w.name }))) {
                            onDeleteWorkout(w.id);
                          }
                        }}
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 cursor-pointer"
                        title={t('history.deleteTitle')}
                        aria-label={t('history.deleteTitle')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {isExpanded && isCardioOrRoute && (
                  <div className="pt-2 border-t border-zinc-800/80 space-y-2.5">
                    {w.notes && (
                      <p className="text-xs text-zinc-400 italic">“{w.notes}”</p>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                      <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                        <span className="block text-[10px] text-zinc-500">{t('history.distPace')}</span>
                        <span className="font-semibold text-zinc-100">
                          {w.distanceMeters != null && w.distanceMeters > 0
                            ? `${(w.distanceMeters / 1000).toFixed(2)} km`
                            : '—'}
                          {w.paceSecPerKm != null && w.distanceMeters != null && w.distanceMeters >= 100 && (
                            <span className="text-[10px] text-zinc-400 font-normal ml-1">
                              · {formatPace(w.paceSecPerKm)}
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                        <span className="block text-[10px] text-zinc-500">{t('history.avgHrMax')}</span>
                        <span className="font-semibold text-zinc-100">
                          {w.avgHrBpm != null ? `${w.avgHrBpm} bpm` : '—'}
                          {w.maxHrBpm != null && (
                            <span className="text-[10px] text-rose-300 font-normal ml-1">
                              ({w.maxHrBpm})
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                        <span className="block text-[10px] text-zinc-500">{t('history.elevSteps')}</span>
                        <span className="font-semibold text-zinc-100">
                          {w.elevationGainMeters != null && w.elevationGainMeters > 0
                            ? `+${w.elevationGainMeters} m`
                            : '—'}
                          {w.steps != null && w.steps > 0 && (
                            <span className="text-[10px] text-zinc-400 font-normal ml-1">
                              · {formatNumber(w.steps)}
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                        <span className="block text-[10px] text-zinc-500">{t('history.calZone')}</span>
                        <span className="font-semibold text-zinc-100">
                          {w.caloriesKcal != null ? `${w.caloriesKcal} kcal` : '—'}
                          {w.activeZoneMinutes != null && w.activeZoneMinutes > 0 && (
                            <span className="text-[10px] text-teal-300 font-normal ml-1">
                              · {w.activeZoneMinutes}m
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                    {w.hrZones && <WorkoutHrZonesBar hrZones={w.hrZones} />}
                    <Link
                      to={`/routes?workout=${w.id}`}
                      className="flex items-center justify-between gap-2 rounded-xl bg-teal-500/10 hover:bg-teal-500/18 border border-teal-500/30 px-3 py-2.5 text-xs font-medium text-teal-200 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Route className="w-4 h-4 text-teal-400 shrink-0" />
                        <span>
                          {w.hasGps
                            ? t('history.openGpsFull')
                            : t('history.openCardioFull')}
                        </span>
                      </span>
                      <ArrowRight className="w-4 h-4 shrink-0 text-teal-300" />
                    </Link>
                  </div>
                )}

                {isExpanded && !isCardioOrRoute && (
                  <div className="pt-2 border-t border-zinc-800/80 space-y-2">
                    {w.notes && (
                      <p className="text-xs text-zinc-400 italic">“{w.notes}”</p>
                    )}
                    {(w.caloriesKcal != null ||
                      w.avgHrBpm != null ||
                      w.maxHrBpm != null ||
                      w.distanceMeters != null ||
                      w.activeZoneMinutes != null ||
                      w.steps != null ||
                      w.cadenceAvgSpm != null) && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs tabular-nums">
                        {w.caloriesKcal != null && (
                          <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                            <span className="block text-[10px] text-zinc-500">{t('history.calories')}</span>
                            <span className="font-semibold text-zinc-100">{w.caloriesKcal} kcal</span>
                          </div>
                        )}
                        {(w.avgHrBpm != null || w.maxHrBpm != null) && (
                          <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                            <span className="block text-[10px] text-zinc-500">
                              {w.avgHrBpm != null ? t('history.avgHr') : t('history.maxHr')}
                            </span>
                            <span className="font-semibold text-zinc-100">
                              {w.avgHrBpm != null ? (
                                <>
                                  {w.avgHrBpm} bpm
                                  {w.maxHrBpm != null ? (
                                    <span className="text-[10px] text-rose-300 font-normal ml-1">
                                      ({t('history.maxLower', { val: w.maxHrBpm })})
                                    </span>
                                  ) : null}
                                </>
                              ) : (
                                `${w.maxHrBpm} bpm`
                              )}
                            </span>
                          </div>
                        )}
                        {w.distanceMeters != null && w.distanceMeters > 0 && (
                          <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                            <span className="block text-[10px] text-zinc-500">{t('history.distance')}</span>
                            <span className="font-semibold text-zinc-100">
                              {(w.distanceMeters / 1000).toFixed(2)} km
                            </span>
                          </div>
                        )}
                        {w.paceSecPerKm != null && w.distanceMeters != null && w.distanceMeters >= 100 && (
                          <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                            <span className="block text-[10px] text-zinc-500">{t('history.avgPace')}</span>
                            <span className="font-semibold text-zinc-100">{formatPace(w.paceSecPerKm)}</span>
                          </div>
                        )}
                        {w.elevationGainMeters != null && w.elevationGainMeters > 0 && (
                          <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                            <span className="block text-[10px] text-zinc-500">{t('history.elevation')}</span>
                            <span className="font-semibold text-zinc-100">{w.elevationGainMeters} m</span>
                          </div>
                        )}
                        {w.activeZoneMinutes != null && w.activeZoneMinutes > 0 && (
                          <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                            <span className="block text-[10px] text-zinc-500">{t('history.zoneMin')}</span>
                            <span className="font-semibold text-zinc-100">{w.activeZoneMinutes} min</span>
                          </div>
                        )}
                        {w.steps != null && w.steps > 0 && (
                          <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                            <span className="block text-[10px] text-zinc-500">{t('history.steps')}</span>
                            <span className="font-semibold text-zinc-100">
                              {formatNumber(w.steps)}
                            </span>
                          </div>
                        )}
                        {w.cadenceAvgSpm != null && w.cadenceAvgSpm > 0 && (
                          <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                            <span className="block text-[10px] text-zinc-500">{t('history.cadence')}</span>
                            <span className="font-semibold text-zinc-100">{w.cadenceAvgSpm} spm</span>
                          </div>
                        )}
                        {w.strideLengthMeters != null && w.strideLengthMeters > 0 && (
                          <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                            <span className="block text-[10px] text-zinc-500">{t('history.stride')}</span>
                            <span className="font-semibold text-zinc-100">{w.strideLengthMeters} m</span>
                          </div>
                        )}
                      </div>
                    )}
                    {w.hrZones &&
                      w.source !== 'google_health' &&
                      w.linkedSource !== 'google_health' && (
                        <WorkoutHrZonesBar hrZones={w.hrZones} />
                      )}
                    {w.climbingRoutes.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {w.climbingRoutes.map((r) => (
                          <span
                            key={r.id}
                            className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg border tabular-nums ${
                              r.isPr
                                ? 'bg-amber-500/15 border-amber-500/45 text-amber-200 font-medium'
                                : r.isCompleted
                                  ? 'bg-zinc-900/80 border-zinc-800 text-zinc-200'
                                  : 'bg-zinc-950 border-zinc-800/70 text-zinc-400'
                            }`}
                          >
                            <span className="text-[10px] text-zinc-500">R{r.routeNumber}</span>
                            {r.colors.map((c) => (
                              <span
                                key={c}
                                className="w-2.5 h-2.5 rounded-full border border-white/25 shrink-0"
                                style={{ backgroundColor: CLIMBING_LEVEL_BY_ID[c].hex }}
                              />
                            ))}
                            <span className="font-medium">
                              {formatLocalizedClimbingRouteLabel(r, locale)}
                            </span>
                            <span className="text-[10px] text-zinc-400">
                              {r.isCompleted
                                ? r.attempts <= 1
                                  ? <TermTooltip termId="climbing_flash">Flash</TermTooltip>
                                  : t('history.attemptsShort', { n: r.attempts })
                                : t('history.projectAttempts', { n: r.attempts })}
                            </span>
                            {r.notes && (
                              <span className="text-[10px] text-zinc-500 italic">· {r.notes}</span>
                            )}
                            {r.isPr && <span className="text-amber-400">★</span>}
                          </span>
                        ))}
                      </div>
                    )}
                    {groupedSets.size > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {Array.from(groupedSets.entries()).map(([groupKey, group]) => (
                          <div
                            key={groupKey}
                            className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 p-2.5"
                          >
                            <p className="text-xs font-semibold text-zinc-200 mb-1 flex items-center gap-1.5">
                              <span>{group.exerciseName}</span>
                              {group.equipment && (
                                <span className="text-[10px] font-normal px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-400">
                                  {getEquipmentLabel(group.equipment, locale)}
                                </span>
                              )}
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {group.sets.map((s) => (
                                <span
                                  key={s.id}
                                  className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md border tabular-nums ${
                                    s.isPr
                                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-200 font-medium'
                                      : 'bg-zinc-950 border-zinc-800 text-zinc-300'
                                  }`}
                                >
                                  {s.setType !== 'normal' && (
                                    <span className="text-[10px] text-zinc-500">
                                      [{getSetTypeMeta(s.setType, locale).short}]
                                    </span>
                                  )}
                                  <span>
                                    {formatSetPerformance({
                                      loadMode: s.loadMode,
                                      loadUnit: s.loadUnit,
                                      weightKg: s.weightKg,
                                      loadLabel: s.loadLabel,
                                      reps: s.reps,
                                      locale,
                                    })}
                                  </span>
                                  {s.rir != null && (
                                    <span className="text-[10px] text-zinc-500">
                                      @{s.rir}
                                    </span>
                                  )}
                                  {s.isPr && <span className="text-amber-400">★</span>}
                                </span>
                              ))}
                            </div>
                            {(() => {
                              const bNote = group.sets.find((s) => s.blockNote && s.blockNote.trim())?.blockNote;
                              return bNote ? (
                                <p className="text-[11px] text-sky-300/85 italic mt-1.5">
                                  “{bNote}”
                                </p>
                              ) : null;
                            })()}
                          </div>
                        ))}
                      </div>
                    )}
                    <Suspense fallback={null}>
                      <WorkoutRouteAndTelemetryPanel workout={w} />
                    </Suspense>
                    <WorkoutSoundtrackPanel workoutId={w.id} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
