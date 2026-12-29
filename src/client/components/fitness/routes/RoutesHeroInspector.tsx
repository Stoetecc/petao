import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Clock, Footprints, MapPin, Route, Sparkles, Watch } from 'lucide-react';
import type { CardioRouteSessionItemDTO, FitnessWorkoutDTO } from '../../../../shared/types.js';
import { formatPace } from '../../../lib/fitness-constants.js';
import { formatDateIso, formatNumber } from '../../../lib/format.js';
import { useI18n } from '../../../i18n/index.js';
import { WorkoutRouteAndTelemetryPanel } from '../WorkoutRouteAndTelemetryPanel.js';
import { WorkoutSoundtrackPanel } from '../WorkoutSoundtrackPanel.js';
import { formatDurationHm, SUBTYPE_BADGE_CLS } from './route-display-helpers.js';

export function RoutesHeroInspector(props: {
  selectedWorkout: FitnessWorkoutDTO | null;
  selectedCardioItem: CardioRouteSessionItemDTO | null;
  selectedIdxInFiltered: number;
  filteredWorkouts: ReadonlyArray<CardioRouteSessionItemDTO>;
  waitingForFallbackWorkout: boolean;
  selectWorkout: (id: number) => void;
  onOpenDebrief: (id: number) => void;
  allWorkoutsLength: number;
}) {
  const { t } = useI18n();
  const {
    selectedWorkout,
    selectedCardioItem,
    selectedIdxInFiltered,
    filteredWorkouts,
    waitingForFallbackWorkout,
    selectWorkout,
    onOpenDebrief,
    allWorkoutsLength,
  } = props;
  const allWorkouts = { length: allWorkoutsLength };

  return (
    <>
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
                  <span className="px-1.5 text-[10px] text-zinc-400 tabular-nums">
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
                onClick={() => onOpenDebrief(selectedWorkout.id)}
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

    </>
  );
}
