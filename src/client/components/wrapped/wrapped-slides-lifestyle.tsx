import type { ReactNode } from 'react';
import {
  Activity,
  Award,
  BookOpen,
  Compass,
  Download,
  HeartPulse,
  Moon,
  Music,
  Share2,
} from 'lucide-react';
import type { AnnualWrappedPayloadDTO } from '../../../shared/types.js';
import type { AppLocale } from '../../../shared/i18n.js';
import { formatNumber } from '../../lib/format.js';
import { t } from '../../i18n/index.js';
import { WrappedRpgCard } from './WrappedRpgCard.js';

export interface StorySlide {
  id: string;
  accent: 'emerald' | 'orange' | 'amber' | 'sky' | 'cyan' | 'violet' | 'teal';
  kicker: string;
  render: () => ReactNode;
}

export const SLIDE_GLOW: Record<StorySlide['accent'], string> = {
  emerald: 'from-emerald-500/20 via-zinc-950 to-zinc-950',
  orange: 'from-orange-500/20 via-zinc-950 to-zinc-950',
  amber: 'from-amber-500/20 via-zinc-950 to-zinc-950',
  sky: 'from-sky-500/20 via-zinc-950 to-zinc-950',
  cyan: 'from-cyan-500/20 via-zinc-950 to-zinc-950',
  violet: 'from-violet-500/25 via-zinc-950 to-zinc-950',
  teal: 'from-teal-500/20 via-zinc-950 to-zinc-950',
};

export const ACCENT_TEXT: Record<StorySlide['accent'], string> = {
  emerald: 'text-emerald-400',
  orange: 'text-orange-400',
  amber: 'text-amber-400',
  sky: 'text-sky-400',
  cyan: 'text-cyan-400',
  violet: 'text-violet-400',
  teal: 'text-teal-400',
};

export function MetricTile({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  accent: StorySlide['accent'];
}) {
  return (
    <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800/90 p-3.5 space-y-1">
      <p className="text-[11px] text-zinc-400">{label}</p>
      <p className={`text-xl sm:text-2xl font-extrabold tabular-nums ${ACCENT_TEXT[accent]}`}>
        {value}
      </p>
      {sub && <p className="text-[11px] text-zinc-400 truncate">{sub}</p>}
    </div>
  );
}

function splitLawSummary(summary: string): { main: string; stats: string | null } {
  const idx = summary.search(/\((?:Mediana|Median)\s/);
  if (idx <= 0) return { main: summary, stats: null };
  return {
    main: summary.slice(0, idx).trim(),
    stats: summary.slice(idx).trim(),
  };
}

export function buildLifestyleAndFinaleSlides(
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

  // 6. Banda Sonora del Hierro (Traza Music)
  if (data.music.hasData) {
    slides.push({
      id: 'music',
      accent: 'amber',
      kicker: tr('wrapped.musicKicker'),
      render: () => (
        <div className="space-y-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold">
              <Music className="w-3.5 h-3.5" />
              <span>{tr('wrapped.musicBadge')}</span>
            </div>
            <h2 className="text-4xl font-black text-white tabular-nums">
              {data.music.listeningWorkoutHours} h{' '}
              <span className="text-amber-400 text-2xl">{tr('wrapped.withMusic')}</span>
            </h2>
            <p className="text-xs text-zinc-300 tabular-nums">
              {tr('wrapped.musicSub', {
                with: data.music.workoutsWithMusic,
                silent: data.music.silentWorkouts,
                pct: data.music.monkModePct ?? 0,
              })}
            </p>
          </div>

          <div className="flex flex-wrap gap-2 text-xs tabular-nums">
            {data.music.avgWorkoutBpm != null && (
              <span className="px-3 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-amber-200">
                {tr('wrapped.avgBpm', { bpm: data.music.avgWorkoutBpm })}
              </span>
            )}
            {data.music.avgWorkoutEnergy != null && (
              <span className="px-3 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-emerald-200">
                {tr('wrapped.energyPct', { pct: Math.round(data.music.avgWorkoutEnergy * 100) })}
              </span>
            )}
            {data.music.dominantMacroGenre && (
              <span className="px-3 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-sky-200">
                {data.music.dominantMacroGenre}
              </span>
            )}
            {data.music.dominantMood && (
              <span className="px-3 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-violet-200 capitalize">
                {data.music.dominantMood}
              </span>
            )}
          </div>

          {data.music.topTracks.length > 0 && (
            <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-2">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400">
                {tr('wrapped.topTracks')}
              </p>
              <div className="space-y-1.5">
                {data.music.topTracks.slice(0, 4).map((t, i) => (
                  <div
                    key={`${t.artistName}-${t.title}`}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-zinc-100 truncate">
                      <span className="text-amber-400 font-bold mr-1.5">#{i + 1}</span>
                      {t.artistName} — {t.title}
                    </span>
                    <span className="text-zinc-400 tabular-nums shrink-0">{t.listeningMin}m</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.music.topArtists.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
              {data.music.topArtists.slice(0, 3).map((ar, idx) => (
                <span
                  key={ar.artistName}
                  className="px-2.5 py-1 rounded-full bg-zinc-900/90 border border-zinc-800 text-zinc-200"
                >
                  <span className="text-amber-400 font-semibold mr-1">#{idx + 1}</span>
                  {ar.artistName} · {ar.listeningMin}m
                </span>
              ))}
            </div>
          )}

          {data.music.talismanTracks.length > 0 && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-500/35 p-4 space-y-1.5">
              <p className="text-[11px] uppercase tracking-wider text-amber-300 font-semibold">
                {tr('wrapped.talismanTitle')}
              </p>
              <p className="text-sm font-bold text-white">
                {data.music.talismanTracks[0]!.artistName} — {data.music.talismanTracks[0]!.title}
              </p>
              <p className="text-[11px] text-amber-200/80">
                {data.music.talismanTracks[0]!.isExactTimestamp
                  ? tr('wrapped.talismanExact', { n: data.music.talismanTracks[0]!.hits })
                  : tr('wrapped.talismanSession', { n: data.music.talismanTracks[0]!.hits })}
              </p>
            </div>
          )}

          {data.music.bestHrvNightMusic && (
            <div className="rounded-2xl bg-sky-500/10 border border-sky-500/30 p-3.5 space-y-1 text-xs">
              <p className="text-[10px] uppercase tracking-wider text-sky-300 font-semibold">
                {tr('wrapped.bestHrvMusic')}
              </p>
              <p className="text-zinc-200 tabular-nums">
                {[
                  data.music.bestHrvNightMusic.avgBpm !== null
                    ? `${data.music.bestHrvNightMusic.avgBpm} BPM`
                    : null,
                  data.music.bestHrvNightMusic.calmShare !== null
                    ? tr('wrapped.calmPct', { pct: Math.round(data.music.bestHrvNightMusic.calmShare * 100) })
                    : null,
                  data.music.bestHrvNightMusic.avgEnergy !== null
                    ? tr('wrapped.energyLowerPct', { pct: Math.round(data.music.bestHrvNightMusic.avgEnergy * 100) })
                    : null,
                  data.music.bestHrvNightMusic.dominantMood,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          )}
        </div>
      ),
    });
  }

  // 7. Motor Invisible — Salud y Sueño
  if (data.health.loggedDays > 0) {
    slides.push({
      id: 'health',
      accent: 'sky',
      kicker: tr('wrapped.healthKicker'),
      render: () => (
        <div className="space-y-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-300 text-xs font-semibold">
              <HeartPulse className="w-3.5 h-3.5" />
              <span>{tr('wrapped.healthBadge')}</span>
            </div>
            <h2 className="text-4xl font-black text-white tabular-nums">
              {formatNumber(data.health.totalKm)}{' '}
              <span className="text-sky-400 text-2xl">{tr('wrapped.kmCovered')}</span>
            </h2>
            {data.health.totalSteps > 0 && (
              <p className="text-xs text-zinc-300 tabular-nums">
                {tr('wrapped.stepsCount', { n: formatNumber(data.health.totalSteps) })}
                {data.health.avgDailySteps !== null
                  ? ` · ${formatNumber(data.health.avgDailySteps)}/d`
                  : ''}
              </p>
            )}
            <p className="text-xs text-sky-200/90">{data.health.geoEquivalence}</p>
          </div>

          <div className="grid grid-cols-2 gap-3 tabular-nums">
            <MetricTile
              label={tr('wrapped.totalSleep')}
              value={`${formatNumber(data.health.totalSleepHours)} h`}
              sub={
                data.health.deepAndRemPct !== null
                  ? tr('wrapped.deepRemSub', { pct: data.health.deepAndRemPct })
                  : tr('wrapped.nightsSub', { n: data.health.totalSleepDays })
              }
              accent="sky"
            />
            <MetricTile
              label={tr('wrapped.hrvRhr')}
              value={data.health.avgHrvMs !== null ? `${data.health.avgHrvMs} ms` : '—'}
              sub={
                data.health.avgRestingHrBpm !== null
                  ? tr('wrapped.rhrSub', { bpm: data.health.avgRestingHrBpm })
                  : tr('wrapped.annualAvg')
              }
              accent="sky"
            />
          </div>

          {data.health.bestRecoveryNight && (
            <div className="rounded-2xl bg-zinc-900/80 border border-sky-500/30 p-4 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                <Moon className="w-3.5 h-3.5" />
                {tr('wrapped.bestNight')}
              </p>
              <p className="text-sm font-bold text-white tabular-nums">
                {data.health.bestRecoveryNight.dateIso} · HRV {data.health.bestRecoveryNight.hrvMs}{' '}
                ms
                {data.health.bestRecoveryNight.sleepMinutes
                  ? ` · ${(data.health.bestRecoveryNight.sleepMinutes / 60).toFixed(1)} h`
                  : ''}
              </p>
            </div>
          )}

          {(data.health.q1VsQ4.q1Hrv !== null || data.health.q1VsQ4.q4Hrv !== null) && (
            <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-3.5 text-xs text-zinc-300 tabular-nums flex items-center justify-between">
              <span>{tr('wrapped.q1q4')}</span>
              <span>
                HRV {data.health.q1VsQ4.q1Hrv ?? '—'} → {data.health.q1VsQ4.q4Hrv ?? '—'} ms · RHR{' '}
                {data.health.q1VsQ4.q1Rhr ?? '—'} → {data.health.q1VsQ4.q4Rhr ?? '—'} {tr('wrapped.bpmUnit')}
              </span>
            </div>
          )}

          {(data.health.chronotypeLabel ||
            (data.health.deepSleepHours ?? 0) > 0 ||
            (data.health.totalActiveCaloriesKcal ?? 0) > 0 ||
            data.health.minRestingHrBpm != null) && (
            <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
              {data.health.chronotypeLabel && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-sky-500/30 text-sky-200">
                  {data.health.chronotypeLabel}
                  {data.health.medianBedtime
                    ? ` · ${data.health.medianBedtime} → ${data.health.medianWakeTime ?? '—'}`
                    : ''}
                </span>
              )}
              {((data.health.deepSleepHours ?? 0) > 0 || (data.health.remSleepHours ?? 0) > 0) && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-200">
                  {tr('wrapped.sleepStagesChip', {
                    deep: data.health.deepSleepHours ?? 0,
                    rem: data.health.remSleepHours ?? 0,
                  })}
                </span>
              )}
              {(data.health.totalActiveCaloriesKcal ?? 0) > 0 && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-amber-200">
                  {tr('wrapped.activeKcalChip', {
                    kcal:
                      data.health.totalActiveCaloriesKcal != null
                        ? formatNumber(data.health.totalActiveCaloriesKcal)
                        : '',
                  })}
                </span>
              )}
              {data.health.minRestingHrBpm != null && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-emerald-200">
                  {tr('wrapped.minHrChip', { val: data.health.minRestingHrBpm })}
                </span>
              )}
            </div>
          )}
        </div>
      ),
    });
  }

  // 8. Hábitos, Cuerpo y Plot Twist
  if (
    data.habitsAndBody.checkinDays > 0 ||
    data.habitsAndBody.topCorrelation ||
    data.habitsAndBody.weightEndKg !== null
  ) {
    slides.push({
      id: 'habits',
      accent: 'cyan',
      kicker: tr('wrapped.habitsKicker'),
      render: () => (
        <div className="space-y-5">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-xs font-semibold">
              <Activity className="w-3.5 h-3.5" />
              <span>{tr('wrapped.habitsBadge')}</span>
            </div>
            <h2 className="text-3xl sm:text-4xl font-black text-white tabular-nums">
              {tr('wrapped.daysLogged', { n: data.habitsAndBody.checkinDays })}
            </h2>
          </div>

          <div className="grid grid-cols-2 gap-3 tabular-nums">
            <MetricTile
              label={tr('wrapped.bestEnergyMonth')}
              value={data.habitsAndBody.bestEnergyMonth?.monthLabel ?? '—'}
              sub={
                data.habitsAndBody.bestEnergyMonth
                  ? tr('wrapped.energyVal', { n: data.habitsAndBody.bestEnergyMonth.avgEnergy })
                  : undefined
              }
              accent="cyan"
            />
            <MetricTile
              label={tr('wrapped.weightTrend')}
              value={
                data.habitsAndBody.weightEndKg !== null
                  ? `${data.habitsAndBody.weightEndKg} kg`
                  : '—'
              }
              sub={
                data.habitsAndBody.weightDeltaKg !== null
                  ? tr('wrapped.weightInYear', {
                      d: `${data.habitsAndBody.weightDeltaKg > 0 ? '+' : ''}${data.habitsAndBody.weightDeltaKg}`,
                      year: data.year,
                    })
                  : undefined
              }
              accent="cyan"
            />
          </div>

          {data.habitsAndBody.topTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {data.habitsAndBody.topTags.map((t) => (
                <span
                  key={t.slug}
                  className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 tabular-nums"
                >
                  {t.label} · {t.count}×
                </span>
              ))}
            </div>
          )}

          {data.habitsAndBody.topCorrelation && (
            <div className="rounded-2xl bg-cyan-500/10 border border-cyan-500/30 p-4 space-y-1">
              <p className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold">
                {tr('wrapped.plotTwist')}
              </p>
              <p className="text-sm font-bold text-white">
                {data.habitsAndBody.topCorrelation.label}
              </p>
              <p className="text-xs text-cyan-200/80 tabular-nums">
                Spearman ρ = {data.habitsAndBody.topCorrelation.rho} (n ={' '}
                {data.habitsAndBody.topCorrelation.n})
              </p>
            </div>
          )}

          {(data.habitsAndBody.avgEnergyScore != null ||
            data.habitsAndBody.avgStressScore != null ||
            (data.habitsAndBody.disciplinedLowEnergyWorkouts ?? 0) > 0 ||
            data.habitsAndBody.topDiscomfort ||
            data.habitsAndBody.bodyFatDeltaPct != null ||
            data.habitsAndBody.muscleMassDeltaKg != null) && (
            <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
              {(data.habitsAndBody.avgEnergyScore != null ||
                data.habitsAndBody.avgStressScore != null) && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-cyan-200">
                  {tr('wrapped.energyStressChip', {
                    energy: data.habitsAndBody.avgEnergyScore ?? '—',
                    stress: data.habitsAndBody.avgStressScore ?? '—',
                  })}
                </span>
              )}
              {(data.habitsAndBody.disciplinedLowEnergyWorkouts ?? 0) > 0 && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-emerald-200">
                  {tr('wrapped.disciplinedDays', { n: data.habitsAndBody.disciplinedLowEnergyWorkouts ?? 0 })}
                </span>
              )}
              {data.habitsAndBody.topDiscomfort && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-orange-200">
                  {tr('wrapped.discomfortChip', {
                    label: data.habitsAndBody.topDiscomfort.label,
                    days: data.habitsAndBody.topDiscomfort.daysCount,
                  })}
                </span>
              )}
              {data.habitsAndBody.bodyFatDeltaPct != null && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-200">
                  {tr('wrapped.fatDeltaChip', {
                    delta: `${data.habitsAndBody.bodyFatDeltaPct > 0 ? '+' : ''}${data.habitsAndBody.bodyFatDeltaPct}`,
                  })}
                </span>
              )}
              {data.habitsAndBody.muscleMassDeltaKg != null && (
                <span className="px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-200">
                  {tr('wrapped.muscleDeltaChip', {
                    delta: `${data.habitsAndBody.muscleMassDeltaKg > 0 ? '+' : ''}${data.habitsAndBody.muscleMassDeltaKg}`,
                  })}
                </span>
              )}
            </div>
          )}
        </div>
      ),
    });
  }

  // 9. Playbook y Brújula
  slides.push({
    id: 'playbook',
    accent: 'cyan',
    kicker: tr('wrapped.playbookKicker'),
    render: () => (
      <div className="space-y-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-200 text-xs font-semibold">
            <BookOpen className="w-3.5 h-3.5" />
            <span>{tr('wrapped.scienceOfYear', { year: data.year })}</span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-white">
            {tr('wrapped.lawsTitle', { nextYear: data.year + 1 })}
          </h2>
          <p className="text-xs text-zinc-300">{data.coach.narrative.headline}</p>
        </div>

        {data.coach.playbookLaws.length > 0 ? (
          <div className="space-y-2.5">
            <p className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold">
              {tr('wrapped.provenLaws')}
            </p>
            {data.coach.playbookLaws.map((law, i) => {
              const { main, stats } = splitLawSummary(law.summary);
              return (
                <div
                  key={i}
                  className="rounded-2xl bg-zinc-900/85 border border-cyan-500/25 p-3.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-white">{law.title}</p>
                    <span className="px-2 py-0.5 rounded-full bg-zinc-950 border border-zinc-800 text-[10px] text-cyan-300 shrink-0">
                      {law.confidence}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-200 leading-snug">{main}</p>
                  {stats && (
                    <p className="text-[11px] text-zinc-400 tabular-nums leading-snug">{stats}</p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-2xl bg-zinc-900/75 border border-zinc-800 p-4 text-xs text-zinc-300">
            {tr('wrapped.noLawsYet')}
          </div>
        )}

        <div className="rounded-2xl bg-cyan-500/10 border border-cyan-500/30 p-4 space-y-2">
          <p className="text-[10px] uppercase tracking-wider text-cyan-300 font-semibold flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5" />
            {tr('wrapped.compassTitle', { nextYear: data.year + 1 })}
          </p>
          <ul className="space-y-1.5 text-xs text-zinc-100 list-disc list-inside">
            {data.coach.narrative.compassHighlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>

        {(data.coach.coachChatCount ?? 0) > 0 && (
          <p className="text-[11px] text-zinc-400 text-center tabular-nums">
            {tr('wrapped.coachChats', { n: data.coach.coachChatCount ?? 0, year: data.year })}
          </p>
        )}
      </div>
    ),
  });

  // 10. Ficha RPG
  const characterCard = data.coach.characterCard ?? {
    source: 'deterministic' as const,
    model: null,
    characterClass: tr('wrapped.fallbackClass'),
    title: data.coach.archetypeTitle,
    rarity: 'epico' as const,
    battleCry: data.coach.narrative.archetypeTagline,
    weaponName: data.strength.topExercise?.name ?? tr('wrapped.fallbackWeapon'),
    weaponNote: tr('wrapped.fallbackWeaponNote', { tons: data.strength.volumeTons }),
    relicName: data.music.topArtists[0]?.artistName ?? tr('wrapped.fallbackRelic'),
    relicNote: tr('wrapped.fallbackRelicNote', { wks: data.overview.bestWeeklyStreak }),
    passiveBuffTitle: tr('wrapped.fallbackBuffTitle'),
    passiveBuffText: data.coach.narrative.headline,
    kryptoniteTitle: data.anatomy.neglectedGroup?.label ?? tr('wrapped.fallbackKryptoniteTitle'),
    kryptoniteText: data.anatomy.neglectedGroup
      ? tr('wrapped.fallbackKryptoniteSets', { n: data.anatomy.neglectedGroup.effectiveSets })
      : tr('wrapped.fallbackKryptoniteDefault'),
    epicLore: data.coach.archetypeReason,
    dmRoast: data.coach.narrative.archetypeTagline,
  };
  const rpgStats = data.coach.rpgStats ?? {
    str: 55,
    dex: 45,
    con: 55,
    sta: 55,
    wis: 50,
    brd: 45,
  };

  slides.push({
    id: 'character',
    accent: 'violet',
    kicker: tr('wrapped.rpgKicker'),
    render: () => (
      <WrappedRpgCard
        card={characterCard}
        stats={rpgStats}
        year={data.year}
        onReroll={onRerollCharacter}
        isRerolling={isRerollingCharacter}
      />
    ),
  });

  // 11. Póster 9:16 descargable
  slides.push({
    id: 'poster',
    accent: 'emerald',
    kicker: tr('wrapped.posterKicker'),
    render: () => (
      <div className="space-y-4 flex flex-col items-center">
        <div className="flex items-center gap-2 text-xs text-emerald-300 font-semibold">
          <Award className="w-4 h-4" />
          <span>{tr('wrapped.posterTitle', { year: data.year })}</span>
        </div>

        {posterUrl ? (
          <img
            src={posterUrl}
            alt={tr('wrapped.posterAlt', { year: data.year })}
            className="w-full max-w-[260px] rounded-2xl border border-zinc-800 shadow-2xl"
          />
        ) : (
          <div className="w-[240px] aspect-[9/16] rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-xs text-zinc-400">
            {tr('wrapped.posterRendering')}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDownloadPoster();
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{tr('wrapped.downloadPng')}</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSharePoster();
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-100 font-semibold text-xs cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
            <span>{tr('wrapped.share')}</span>
          </button>
        </div>
      </div>
    ),
  });

  return slides;
}
