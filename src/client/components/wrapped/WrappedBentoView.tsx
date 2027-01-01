import { Award, Download, Dumbbell, HeartPulse, Mountain, Music, Route, Share2 } from 'lucide-react';
import type { AnnualWrappedPayloadDTO } from '../../../shared/types.js';
import { formatNumber } from '../../lib/format.js';
import { useI18n } from '../../i18n/index.js';
import { WrappedAthleticCard } from './WrappedAthleticCard.js';
import { WrappedCheckinCalendar } from './WrappedCheckinCalendar.js';

export function WrappedBentoView({
  data,
  onDownloadPoster,
  onSharePoster,
  isExportingPoster,
  onRegenerateProfile,
  isRegeneratingProfile,
}: {
  data: AnnualWrappedPayloadDTO;
  onDownloadPoster: () => void;
  onSharePoster: () => void;
  isExportingPoster: boolean;
  onRegenerateProfile: () => void;
  isRegeneratingProfile: boolean;
}) {
  const { t } = useI18n();
  const monthly = data.overview.monthlyWorkouts ?? [];
  const maxW = Math.max(1, ...monthly.map((m) => m.workouts));
  const patterns = data.anatomy.movementPatterns ?? [];
  const maxPattern = Math.max(1, ...patterns.map((p) => p.effectiveSets));

  return (
    <div className="w-full max-w-4xl mx-auto space-y-4 pb-10">
      {/* Cabecera resumen */}
      <div className="rounded-3xl bg-zinc-950/85 border border-zinc-800 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-emerald-400">
              {data.isPreview
                ? t('wrapped.kickerPreview', { year: data.year })
                : t('wrapped.kickerSummary', { year: data.year })}
            </p>
            <h1 className="text-3xl sm:text-4xl font-black text-white tabular-nums">
              {data.overview.totalWorkouts}{' '}
              <span className="text-emerald-400 text-xl sm:text-2xl font-bold">
                {t('wrapped.sessions')}
              </span>
            </h1>
            <p className="text-sm text-zinc-200">{data.coach.narrative.headline}</p>
            {data.overview.totalMinutes > 0 && data.overview.timeEquivalenceLabel && (
              <p className="text-xs text-emerald-200/85 tabular-nums">
                {t('wrapped.timeInvestedTitle', { mins: formatNumber(data.overview.totalMinutes) })} ·{' '}
                {data.overview.timeEquivalenceLabel}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isExportingPoster}
              onClick={onDownloadPoster}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('wrapped.downloadPng')}</span>
            </button>
            <button
              type="button"
              disabled={isExportingPoster}
              onClick={onSharePoster}
              aria-label={t('wrapped.share')}
              title={t('wrapped.share')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 hover:bg-zinc-800 text-zinc-100 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {monthly.length > 0 && (
          <div className="pt-2 space-y-1.5">
            <div className="grid grid-cols-12 gap-1.5 items-end h-16">
              {monthly.map((m) => {
                const isPeak = m.workouts > 0 && m.workouts === maxW;
                const hPct =
                  m.workouts > 0 ? Math.max(16, Math.round((m.workouts / maxW) * 100)) : 8;
                return (
                  <div key={m.month} className="flex flex-col items-center h-full justify-end">
                    <div
                      title={`${m.label}: ${m.workouts}`}
                      className={`w-full rounded-t-sm ${
                        m.workouts === 0
                          ? 'bg-zinc-800'
                          : isPeak
                            ? 'bg-emerald-400'
                            : 'bg-emerald-500/55'
                      }`}
                      style={{ height: `${hPct}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-12 gap-1.5 text-[10px] text-zinc-500 text-center">
              {monthly.map((m) => (
                <span key={m.month}>{m.label.slice(0, 1)}</span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Grid principal Bento */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <WrappedAthleticCard
          profile={data.coach.athleticProfile}
          radar={data.coach.athleticRadar}
          year={data.year}
          onRegenerate={onRegenerateProfile}
          isRegenerating={isRegeneratingProfile}
        />

        <div className="space-y-4">
          {data.strength.totalSets > 0 && (
            <div className="rounded-2xl bg-zinc-950/85 border border-zinc-800 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-orange-300">
                <Dumbbell className="w-4 h-4" />
                <span>{t('wrapped.strengthKicker')}</span>
              </div>
              <p className="text-2xl font-black text-white tabular-nums">
                {formatNumber(data.strength.volumeTons)} t · {formatNumber(data.strength.totalSets)}{' '}
                {t('wrapped.setsShort')}
              </p>
              <p className="text-xs text-zinc-400">{data.strength.equivalenceLabel}</p>
              {patterns.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {data.anatomy.sessionsWithSets != null &&
                    data.anatomy.totalStrengthSessions != null &&
                    data.anatomy.sessionsWithSets < data.anatomy.totalStrengthSessions && (
                      <p className="text-[11px] text-zinc-500 tabular-nums">
                        {t('wrapped.anatomyCoverageNote', {
                          logged: data.anatomy.sessionsWithSets,
                          total: data.anatomy.totalStrengthSessions,
                        })}
                      </p>
                    )}
                  {patterns.map((p) => (
                    <div key={p.id} className="space-y-0.5 text-[11px]">
                      <div className="flex justify-between text-zinc-300 tabular-nums">
                        <span>{p.label}</span>
                        <span>{p.effectiveSets}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-orange-400"
                          style={{
                            width: `${p.effectiveSets > 0 ? Math.max(6, Math.round((p.effectiveSets / maxPattern) * 100)) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                  {data.climbing.sessionsCount > 0 && (
                    <p className="text-[11px] text-amber-200/80 pt-1 tabular-nums">
                      {t('wrapped.climbingPullNote', { n: data.climbing.sessionsCount })}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {data.cardioRoutes && data.cardioRoutes.sessionsCount > 0 && (
            <div className="rounded-2xl bg-zinc-950/85 border border-zinc-800 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-teal-300">
                <Route className="w-4 h-4" />
                <span>{t('wrapped.cardioKicker')}</span>
              </div>
              <p className="text-2xl font-black text-white tabular-nums">
                {formatNumber(data.cardioRoutes.totalDistanceKm)} km
              </p>
              <p className="text-xs text-zinc-400 tabular-nums">
                {t('wrapped.cardioSub', {
                  sessions: data.cardioRoutes.sessionsCount,
                  gps: data.cardioRoutes.gpsRoutesCount,
                  elev: formatNumber(data.cardioRoutes.totalElevationGainM),
                })}
              </p>
            </div>
          )}

          {data.climbing.sessionsCount > 0 && (
            <div className="rounded-2xl bg-zinc-950/85 border border-zinc-800 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                <Mountain className="w-4 h-4" />
                <span>{t('wrapped.climbKicker')}</span>
              </div>
              <p className="text-2xl font-black text-white tabular-nums">
                {data.climbing.completedRoutes} / {data.climbing.totalRoutes}
              </p>
              <p className="text-xs text-zinc-400">
                {data.climbing.bestGradeLabel ?? '—'} · Flash {data.climbing.flashRatePct ?? 0}%
              </p>
            </div>
          )}

          {data.health.loggedDays > 0 && (
            <div className="rounded-2xl bg-zinc-950/85 border border-zinc-800 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-sky-300">
                <HeartPulse className="w-4 h-4" />
                <span>{t('wrapped.healthKicker')}</span>
              </div>
              <p className="text-xl font-black text-white tabular-nums">
                {formatNumber(data.health.totalSleepHours)} h · HRV{' '}
                {data.health.avgHrvMs !== null ? `${data.health.avgHrvMs} ms` : '—'}
              </p>
              <p className="text-xs text-zinc-400 tabular-nums">
                {formatNumber(data.health.totalKm)} km · {formatNumber(data.health.totalSteps)}
              </p>
            </div>
          )}

          {data.music.hasData && (
            <div className="rounded-2xl bg-zinc-950/85 border border-zinc-800 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                <Music className="w-4 h-4" />
                <span>{t('wrapped.musicKicker')}</span>
              </div>
              <p className="text-xl font-black text-white tabular-nums">
                {data.music.listeningWorkoutHours} h {t('wrapped.withMusic')}
              </p>
              {data.music.topArtists[0] && (
                <p className="text-xs text-zinc-300">
                  #1 {data.music.topArtists[0].artistName} ({data.music.topArtists[0].listeningMin}m)
                </p>
              )}
            </div>
          )}

          {data.habitsAndBody.checkinCalendar && data.habitsAndBody.checkinCalendar.length > 0 && (
            <div className="rounded-2xl bg-zinc-950/85 border border-zinc-800 p-4 space-y-2.5">
              <p className="text-xs font-semibold text-cyan-300">{t('wrapped.calendar.kicker')}</p>
              <WrappedCheckinCalendar
                year={data.year}
                entries={data.habitsAndBody.checkinCalendar}
                avgEnergy={data.habitsAndBody.avgEnergyScore}
                avgStress={data.habitsAndBody.avgStressScore}
                compact
              />
            </div>
          )}

          {data.coach.narrative.compassHighlights.length > 0 && (
            <div className="rounded-2xl bg-cyan-500/10 border border-cyan-500/25 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
                <Award className="w-4 h-4" />
                <span>{t('wrapped.compassTitle', { nextYear: data.year + 1 })}</span>
              </div>
              <ul className="space-y-1 text-xs text-zinc-200 list-disc list-inside">
                {data.coach.narrative.compassHighlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
