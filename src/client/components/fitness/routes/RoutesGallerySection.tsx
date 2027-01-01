import { useEffect, useState } from 'react';
import { HeartPulse, MapPin } from 'lucide-react';
import type { CardioActivitySubtype, CardioRouteSessionItemDTO } from '../../../../shared/types.js';
import { formatPace } from '../../../lib/fitness-constants.js';
import { formatDateIso } from '../../../lib/format.js';
import { useI18n } from '../../../i18n/index.js';
import {
  MiniRouteSparkline,
  MiniZonesBar,
  SUBTYPE_BADGE_CLS,
  type SubtypeFilter,
} from './route-display-helpers.js';

const PAGE_SIZE = 24;

export function RoutesGallerySection(props: {
  allWorkouts: ReadonlyArray<CardioRouteSessionItemDTO>;
  filteredWorkouts: ReadonlyArray<CardioRouteSessionItemDTO>;
  selectedWorkoutId: number | null;
  subtypeFilter: SubtypeFilter;
  placeFilter: string | null;
  availableSubtypes: ReadonlyArray<{ id: CardioActivitySubtype; label: string; count: number }>;
  handleTogglePlaceFilter: (place: string | null) => void;
  handleSetSubtypeFilter: (filter: SubtypeFilter) => void;
  selectWorkout: (id: number) => void;
}) {
  const { t } = useI18n();
  const {
    allWorkouts,
    filteredWorkouts,
    selectedWorkoutId,
    subtypeFilter,
    placeFilter,
    availableSubtypes,
    handleTogglePlaceFilter,
    handleSetSubtypeFilter,
    selectWorkout,
  } = props;
  const selectedWorkout = selectedWorkoutId != null ? { id: selectedWorkoutId } : null;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [subtypeFilter, placeFilter]);

  const visibleWorkouts = filteredWorkouts.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredWorkouts.length - visibleWorkouts.length);

  return (
    <>
      {/* Filtros + Galería de rutas con mini-trazado SVG */}
      {allWorkouts.length > 0 && (
        <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-100">
                {t('routes.sessionsCount', { n: filteredWorkouts.length })}
              </h2>
              {placeFilter && (
                <button
                  type="button"
                  onClick={() => handleTogglePlaceFilter(null)}
                  aria-label={`${t('routes.clearFilters')}: ${placeFilter}`}
                  className="inline-flex items-center gap-1 min-h-8 px-2.5 py-0.5 rounded-full bg-teal-500/20 border border-teal-500/35 text-[11px] font-medium text-teal-200 cursor-pointer"
                >
                  <MapPin className="w-3 h-3" />
                  <span>{placeFilter} ×</span>
                </button>
              )}
            </div>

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
                  handleSetSubtypeFilter('all');
                  handleTogglePlaceFilter(null);
                }}
                className="px-3 py-1.5 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/35 text-xs text-teal-200 cursor-pointer"
              >
                {t('routes.clearFilters')}
              </button>
            </div>
          ) : (
          <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {visibleWorkouts.map((w) => {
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
          {remainingCount > 0 && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                className="px-4 py-2 rounded-xl bg-zinc-950/80 hover:bg-zinc-800 border border-zinc-700/80 text-xs font-medium text-teal-200 cursor-pointer transition-colors"
              >
                {t('routes.showMore', { n: remainingCount })}
              </button>
            </div>
          )}
          </>
          )}
        </section>
      )}

    </>
  );
}
