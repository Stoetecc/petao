import { Dumbbell, Flame, Mountain, Route } from 'lucide-react';
import type { AnnualWrappedPayloadDTO } from '../../../shared/types.js';
import type { AppLocale } from '../../../shared/i18n.js';
import { formatNumber } from '../../lib/format.js';
import { t } from '../../i18n/index.js';
import { TermTooltip } from '../TermTooltip.js';
import {
  ACCENT_TEXT,
  MetricTile,
  SLIDE_GLOW,
  buildLifestyleAndFinaleSlides,
  type StorySlide,
} from './wrapped-slides-lifestyle.js';

export { ACCENT_TEXT, MetricTile, SLIDE_GLOW, type StorySlide };

function formatDurationCompact(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatPaceMinPerKm(paceSecPerKm: number): string {
  const total = Math.max(0, Math.round(paceSecPerKm));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}/km`;
}

export function buildWrappedSlides(
  data: AnnualWrappedPayloadDTO,
  posterUrl: string | null,
  onDownloadPoster: () => void,
  onSharePoster: () => void,
  onRerollCharacter: () => void,
  isRerollingCharacter: boolean,
  locale: AppLocale
): StorySlide[] {
  const slides: StorySlide[] = [];
  const tr = (key: Parameters<typeof t>[0], params?: Parameters<typeof t>[1]) =>
    t(key, params, locale);

  // 1. Apertura
  const monthlyWorkouts = data.overview.monthlyWorkouts ?? [];
  const maxMonthWorkouts = Math.max(1, ...monthlyWorkouts.map((m) => m.workouts));
  const yoy = data.overview.yearOverYear ?? null;
  const perceivedDom = data.overview.perceivedDifficulty?.dominant ?? null;
  const perceivedLabel = perceivedDom
    ? tr(`wrapped.perceived.${perceivedDom.id}` as Parameters<typeof t>[0])
    : null;

  slides.push({
    id: 'overview',
    accent: 'emerald',
    kicker: data.isPreview
      ? tr('wrapped.kickerPreview', { year: data.year })
      : tr('wrapped.kickerSummary', { year: data.year }),
    render: () => (
      <div className="space-y-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
            <Flame className="w-3.5 h-3.5" />
            <span>{tr('wrapped.heroBadge')}</span>
          </div>
          <h2 className="text-4xl sm:text-5xl font-black tracking-tight text-white tabular-nums">
            {data.overview.totalWorkouts}{' '}
            <span className="text-emerald-400 font-bold text-2xl sm:text-3xl">
              {tr('wrapped.sessions')}
            </span>
          </h2>
          <p className="text-sm text-zinc-200 font-medium">{data.coach.narrative.headline}</p>
          <p className="text-xs text-zinc-400">
            {tr('wrapped.activeLine', {
              days: data.overview.activeDays,
              hours: data.overview.totalHours,
            })}
          </p>
        </div>

        {yoy && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-xs text-emerald-200 tabular-nums">
            <span className="font-semibold text-emerald-300">vs {yoy.prevYear}:</span>
            <span>
              {yoy.workoutsDelta >= 0 ? '+' : ''}
              {yoy.workoutsDelta} {tr('wrapped.sessions')}
              {yoy.workoutsDeltaPct !== null
                ? ` (${yoy.workoutsDeltaPct >= 0 ? '+' : ''}${yoy.workoutsDeltaPct}%)`
                : ''}
            </span>
            {yoy.volumeTonsDelta !== null && (
              <span>
                · {yoy.volumeTonsDelta >= 0 ? '+' : ''}
                {yoy.volumeTonsDelta} t
              </span>
            )}
            <span>
              · {yoy.totalHoursDelta >= 0 ? '+' : ''}
              {yoy.totalHoursDelta} h
            </span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 tabular-nums">
          <MetricTile
            label={tr('wrapped.strength')}
            value={String(data.overview.strengthSessions)}
            sub={tr('wrapped.sessions')}
            accent="emerald"
          />
          <MetricTile
            label={tr('wrapped.climbing')}
            value={String(data.overview.climbingSessions)}
            sub={tr('wrapped.sessions')}
            accent="amber"
          />
          <MetricTile
            label={tr('wrapped.bestStreak')}
            value={tr('wrapped.streakVal', { n: data.overview.bestWeeklyStreak })}
            sub={tr('wrapped.goalPerWk', { n: data.overview.weeklyGoal })}
            accent="emerald"
          />
          <MetricTile
            label={tr('wrapped.peakMonth')}
            value={data.overview.peakMonth ? data.overview.peakMonth.monthLabel : '—'}
            sub={
              data.overview.peakMonth
                ? `${data.overview.peakMonth.workouts} ${tr('wrapped.sessions')}`
                : tr('wrapped.noData')
            }
            accent="sky"
          />
        </div>

        {monthlyWorkouts.length > 0 && (
          <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-3 space-y-2">
            <p className="text-[10px] uppercase tracking-wider text-zinc-400">
              {tr('wrapped.monthlyRhythm', { year: data.year })}
            </p>
            <div className="grid grid-cols-12 gap-1 items-end h-14">
              {monthlyWorkouts.map((m) => {
                const isPeak = m.workouts > 0 && m.workouts === maxMonthWorkouts;
                const heightPct =
                  m.workouts > 0 ? Math.max(18, Math.round((m.workouts / maxMonthWorkouts) * 100)) : 8;
                return (
                  <div key={m.month} className="flex flex-col items-center gap-1 h-full justify-end">
                    <div
                      title={`${m.label}: ${m.workouts} ${tr('wrapped.sessions')}`}
                      className={`w-full rounded-t-sm transition-all ${
                        m.workouts === 0
                          ? 'bg-zinc-800/80'
                          : isPeak
                            ? 'bg-emerald-400'
                            : 'bg-emerald-500/55'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-12 gap-1 text-[9px] text-zinc-500 text-center">
              {monthlyWorkouts.map((m) => (
                <span key={m.month}>{m.label.slice(0, 1)}</span>
              ))}
            </div>
          </div>
        )}

        {(data.overview.favoriteWeekday ||
          data.overview.favoriteTimeSlot ||
          data.overview.topRoutine ||
          (data.overview.walkingKm != null && data.overview.walkingKm > 0) ||
          (perceivedDom && perceivedLabel)) && (
          <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-3.5 text-xs text-zinc-200 space-y-1.5">
            {(data.overview.favoriteWeekday || data.overview.favoriteTimeSlot) && (
              <p>
                <span className="text-zinc-400">{tr('wrapped.naturalHabitat')}</span>
                <strong className="text-emerald-300">
                  {data.overview.favoriteWeekday ?? tr('wrapped.weekdays')}
                </strong>
                {data.overview.favoriteTimeSlot ? ` · ${data.overview.favoriteTimeSlot}` : ''}
              </p>
            )}
            {(data.overview.topRoutine ||
              (data.overview.walkingKm != null && data.overview.walkingKm > 0)) && (
              <p className="text-[11px] text-zinc-400 tabular-nums">
                {data.overview.topRoutine && (
                  <>
                    {tr('wrapped.topRoutine')}{' '}
                    <span className="text-zinc-200 font-medium">{data.overview.topRoutine.name}</span>{' '}
                    ({data.overview.topRoutine.count}×)
                  </>
                )}
                {data.overview.walkingKm != null && data.overview.walkingKm > 0
                  ? data.overview.topRoutine
                    ? tr('wrapped.walkingKm', { km: data.overview.walkingKm })
                    : tr('wrapped.walkingKmStandalone', { km: data.overview.walkingKm })
                  : ''}
              </p>
            )}
            {perceivedDom && perceivedLabel && data.overview.perceivedDifficulty && (
              <p className="text-[11px] text-emerald-200/90 tabular-nums">
                {tr('wrapped.perceivedDominant', {
                  label: perceivedLabel,
                  pct: perceivedDom.pct,
                  n: data.overview.perceivedDifficulty.totalLogged,
                })}
              </p>
            )}
          </div>
        )}
      </div>
    ),
  });

  // 2. Fuerza & Tonelaje
  if (data.strength.totalSets > 0 || data.strength.totalVolumeKg > 0) {
    slides.push({
      id: 'strength',
      accent: 'emerald',
      kicker: tr('wrapped.strengthKicker'),
      render: () => (
        <div className="space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
              <Dumbbell className="w-3.5 h-3.5" />
              <span>{tr('wrapped.totalTonnage')}</span>
            </div>
            <h2 className="text-4xl sm:text-5xl font-black tracking-tight text-white tabular-nums">
              {formatNumber(data.strength.volumeTons)}{' '}
              <span className="text-emerald-400 text-2xl sm:text-3xl">{tr('wrapped.tons')}</span>
            </h2>
            <p className="text-sm text-emerald-200/90 font-medium">
              {data.strength.equivalenceLabel}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 tabular-nums">
            <MetricTile
              label={tr('wrapped.setsDone')}
              value={formatNumber(data.strength.totalSets)}
              accent="emerald"
            />
            <MetricTile
              label={tr('wrapped.prs')}
              value={String(data.strength.totalPrs)}
              accent="amber"
            />
          </div>

          {data.strength.topExercise && (
            <div className="rounded-2xl bg-zinc-900/85 border border-zinc-800 p-4 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400">
                {tr('wrapped.sigExercise')}
              </p>
              <p className="text-lg font-bold text-white">{data.strength.topExercise.name}</p>
              <p className="text-xs text-zinc-400 tabular-nums">
                {tr('wrapped.kgAccum', {
                  sets: data.strength.topExercise.setsCount,
                  kg: formatNumber(data.strength.topExercise.volumeKg),
                })}
              </p>
            </div>
          )}

          {data.strength.biggestE1RmGain && (
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-emerald-300">
                {tr('wrapped.biggestGain')}
                <TermTooltip termId="e1rm">e1RM</TermTooltip>)
              </p>
              <p className="text-base font-bold text-white">{data.strength.biggestE1RmGain.name}</p>
              <p className="text-xs text-emerald-200 tabular-nums">
                {data.strength.biggestE1RmGain.startE1RmKg} kg →{' '}
                {data.strength.biggestE1RmGain.endE1RmKg} kg (+
                {data.strength.biggestE1RmGain.deltaPct}%)
              </p>
            </div>
          )}

          {(data.strength.avgRir != null ||
            data.strength.favoriteEquipment ||
            (data.strength.preWorkoutPct ?? 0) > 0 ||
            data.strength.avgWorkoutHrBpm != null) && (
            <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
              {data.strength.avgRir != null && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-emerald-200">
                  <TermTooltip termId="rir">RIR</TermTooltip>{' '}
                  {tr('wrapped.avgRir', { val: data.strength.avgRir })}
                </span>
              )}
              {data.strength.favoriteEquipment && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-200">
                  {tr('wrapped.weaponPrefix', { val: data.strength.favoriteEquipment.label })}
                </span>
              )}
              {(data.strength.preWorkoutPct ?? 0) > 0 && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-amber-200">
                  {tr('wrapped.preWorkout', { pct: data.strength.preWorkoutPct ?? 0 })}
                </span>
              )}
              {data.strength.avgWorkoutHrBpm != null && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-sky-200">
                  {tr('wrapped.avgHr', { val: data.strength.avgWorkoutHrBpm })}
                </span>
              )}
            </div>
          )}
        </div>
      ),
    });
  }

  // 3. Radiografía anatómica (con subgrupos)
  if (data.anatomy.totalEffectiveSets > 0 && data.anatomy.topGroups.length > 0) {
    const maxSets = data.anatomy.topGroups[0]!.effectiveSets || 1;
    const topSubgroups = data.anatomy.topSubgroups ?? [];
    const neglectedSub = data.anatomy.neglectedEssentialSubgroup ?? null;

    slides.push({
      id: 'anatomy',
      accent: 'orange',
      kicker: tr('wrapped.anatomyKicker'),
      render: () => (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <h2 className="text-3xl sm:text-4xl font-black text-white">
              {tr('wrapped.superpowersPre')}
              <span className="text-orange-400">{tr('wrapped.superpowersWord')}</span>
            </h2>
            <p className="text-xs text-zinc-400 tabular-nums">
              {tr('wrapped.effectiveSetsSub', { n: data.anatomy.totalEffectiveSets })}
            </p>
          </div>

          <div className="space-y-2.5">
            {data.anatomy.topGroups.map((g, idx) => (
              <div key={g.group} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-100">
                    #{idx + 1} {g.label}
                  </span>
                  <span className="text-zinc-300 tabular-nums">
                    {tr('wrapped.setsWithPct', { n: g.effectiveSets, pct: g.pct })}
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.max(8, Math.round((g.effectiveSets / maxSets) * 100))}%`,
                      backgroundColor: g.hex,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>

          {topSubgroups.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                {tr('wrapped.topSubgroupsTitle')}
              </p>
              <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
                {topSubgroups.slice(0, 5).map((sg) => (
                  <span
                    key={sg.subgroup}
                    className="px-2.5 py-1 rounded-full bg-zinc-900/90 border border-zinc-800 text-orange-100"
                  >
                    {sg.label} · {sg.effectiveSets}
                  </span>
                ))}
              </div>
            </div>
          )}

          {(data.anatomy.neglectedGroup || neglectedSub) && (
            <div className="rounded-2xl bg-zinc-900/85 border border-orange-500/30 p-3.5 text-xs space-y-1">
              <p className="text-orange-300 font-semibold uppercase tracking-wider text-[10px]">
                {tr('wrapped.neglectedTitle')}
              </p>
              {data.anatomy.neglectedGroup && (
                <p className="text-sm text-zinc-100">
                  <strong>{data.anatomy.neglectedGroup.label}</strong>{' '}
                  {tr('wrapped.neglectedBody', { n: data.anatomy.neglectedGroup.effectiveSets })}
                </p>
              )}
              {neglectedSub && (
                <p className="text-[11px] text-orange-200/80 tabular-nums">
                  {tr('wrapped.neglectedSubgroup', {
                    label: neglectedSub.label,
                    n: neglectedSub.effectiveSets,
                  })}
                </p>
              )}
            </div>
          )}
        </div>
      ),
    });
  }

  // 4. Rutas GPS, Cardio y Best Efforts (nuevo 2026)
  if (data.cardioRoutes && data.cardioRoutes.sessionsCount > 0) {
    const cr = data.cardioRoutes;
    slides.push({
      id: 'cardio-routes',
      accent: 'teal',
      kicker: tr('wrapped.cardioKicker'),
      render: () => (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-teal-500/15 border border-teal-500/30 text-teal-300 text-xs font-semibold">
              <Route className="w-3.5 h-3.5" />
              <span>{tr('wrapped.cardioBadge')}</span>
            </div>
            <h2 className="text-4xl font-black text-white tabular-nums">
              {formatNumber(cr.totalDistanceKm)}{' '}
              <span className="text-teal-400 text-2xl">{tr('wrapped.cardioKmUnit')}</span>
            </h2>
            <p className="text-xs text-zinc-300 tabular-nums">
              {tr('wrapped.cardioSub', {
                sessions: cr.sessionsCount,
                gps: cr.gpsRoutesCount,
                elev: formatNumber(cr.totalElevationGainM),
              })}
            </p>
          </div>

          {cr.subtypeBreakdown.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
              {cr.subtypeBreakdown.map((st) => (
                <span
                  key={st.subtype}
                  className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-teal-100"
                >
                  {st.label}: {st.sessionsCount} · {formatNumber(st.distanceKm)} km
                </span>
              ))}
            </div>
          )}

          {cr.longestRoute && (
            <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-3.5 space-y-1">
              <p className="text-[10px] uppercase tracking-wider text-teal-300 font-semibold">
                {tr('wrapped.longestRoute')}
              </p>
              <p className="text-sm font-bold text-white truncate">{cr.longestRoute.name}</p>
              <p className="text-xs text-zinc-300 tabular-nums">
                {formatNumber(cr.longestRoute.distanceKm)} km
                {cr.longestRoute.elevationGainM != null
                  ? ` · +${formatNumber(cr.longestRoute.elevationGainM)} m`
                  : ''}{' '}
                · {cr.longestRoute.dateIso}
              </p>
            </div>
          )}

          {cr.bestEfforts.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                {tr('wrapped.bestEffortsTitle')}
              </p>
              <div className="grid grid-cols-2 gap-2 tabular-nums">
                {cr.bestEfforts.slice(0, 4).map((be) => (
                  <div
                    key={be.distanceId}
                    className="rounded-xl bg-zinc-900/85 border border-teal-500/25 px-3 py-2"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-teal-300">{be.label}</span>
                      <span className="text-zinc-400">{formatPaceMinPerKm(be.paceSecPerKm)}</span>
                    </div>
                    <p className="text-base font-black text-white">
                      {formatDurationCompact(be.durationSec)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {cr.aerobicEfficiency && (
            <div className="rounded-2xl bg-teal-500/10 border border-teal-500/30 p-3.5 text-xs space-y-1 tabular-nums">
              <p className="text-[10px] uppercase tracking-wider text-teal-300 font-semibold">
                {tr('wrapped.aerobicEffTitle', { subtype: cr.aerobicEfficiency.subtypeLabel })}
              </p>
              <p className="text-sm font-bold text-white">
                {cr.aerobicEfficiency.avgMetersPerBeat} {tr('wrapped.metersPerBeat')}
                {cr.aerobicEfficiency.deltaPct !== null && (
                  <span
                    className={`ml-2 text-xs font-semibold ${
                      cr.aerobicEfficiency.deltaPct >= 0 ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {cr.aerobicEfficiency.deltaPct >= 0 ? '+' : ''}
                    {cr.aerobicEfficiency.deltaPct}% H1→H2
                  </span>
                )}
              </p>
            </div>
          )}
        </div>
      ),
    });
  }

  // 5. Escalada & Tenacidad
  if (data.climbing.sessionsCount > 0 || data.climbing.totalRoutes > 0) {
    slides.push({
      id: 'climbing',
      accent: 'emerald',
      kicker: tr('wrapped.climbKicker'),
      render: () => (
        <div className="space-y-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold">
              <Mountain className="w-3.5 h-3.5" />
              <span>{tr('wrapped.climbBadge')}</span>
            </div>
            <h2 className="text-4xl font-black text-white tabular-nums">
              {data.climbing.completedRoutes}{' '}
              <span className="text-emerald-400 text-2xl">
                {tr('wrapped.sends', { n: data.climbing.totalRoutes })}
              </span>
            </h2>
            <p className="text-xs text-zinc-300 tabular-nums">
              {data.climbing.sendRatePct !== null
                ? tr('wrapped.sendRate', { pct: data.climbing.sendRatePct })
                : ''}
              {tr('wrapped.verticalSub', {
                att: data.climbing.totalAttempts,
                m: data.climbing.verticalMetersEst,
                eq: data.climbing.verticalEquivalence,
              })}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2.5 tabular-nums">
            <MetricTile
              label={tr('wrapped.ceiling')}
              value={data.climbing.bestGradeLabel ?? '—'}
              accent="amber"
            />
            <MetricTile
              label="Flash"
              value={data.climbing.flashRatePct !== null ? `${data.climbing.flashRatePct}%` : '—'}
              sub={tr('wrapped.routesCount', { n: data.climbing.flashCount })}
              accent="emerald"
            />
            <MetricTile
              label={tr('wrapped.wallPrs')}
              value={String(data.climbing.prCount)}
              accent="amber"
            />
          </div>

          {data.climbing.colorBreakdown.length > 0 && (
            <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-2.5">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400">
                {tr('wrapped.palette')}
              </p>
              <div className="flex flex-wrap gap-2">
                {data.climbing.colorBreakdown.map((c) => (
                  <span
                    key={c.colorId}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 tabular-nums"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-white/25"
                      style={{ backgroundColor: c.hex }}
                    />
                    <span>{c.label}:</span>
                    <strong>{c.completedCount}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}

          {data.climbing.nemesisRoute && (
            <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 text-xs">
              <p className="text-zinc-400 uppercase tracking-wider text-[10px] mb-1">
                {data.climbing.nemesisRoute.isCompleted === false
                  ? tr('wrapped.pendingProject')
                  : tr('wrapped.nemesisBeaten')}
              </p>
              <p className="text-sm text-zinc-100">
                <strong>{data.climbing.nemesisRoute.label}</strong>{' '}
                {data.climbing.nemesisRoute.isCompleted === false
                  ? tr('wrapped.stillResisting')
                  : tr('wrapped.fellAfter')}{' '}
                <strong className="text-amber-300">
                  {tr('wrapped.attempts', { n: data.climbing.nemesisRoute.attempts })}
                </strong>{' '}
                ({data.climbing.nemesisRoute.dateIso}).
              </p>
            </div>
          )}
        </div>
      ),
    });
  }

  slides.push(
    ...buildLifestyleAndFinaleSlides(
      data,
      posterUrl,
      onDownloadPoster,
      onSharePoster,
      onRerollCharacter,
      isRerollingCharacter,
      locale
    )
  );

  return slides;
}
