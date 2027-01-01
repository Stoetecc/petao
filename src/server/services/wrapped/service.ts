import type Database from 'better-sqlite3';
import type {
  AnnualWrappedListItemDTO,
  AnnualWrappedNarrativeDTO,
  AnnualWrappedPayloadDTO,
  AnnualWrappedResponseDTO,
  AnnualWrappedStatusDTO,
} from '../../../shared/types.js';
import {
  DEFAULT_TIME_ZONE,
  getLocalDatePartsInTz,
  getYearInTz,
  nowUnix,
  parseLocalDateTimeIsoToUnixInTz,
} from '../../utils/time.js';
import type { LlmPriority } from '../health-coach/llm-queue.js';
import { localizePlaybookEntry } from '../health-coach/playbook-i18n.js';
import { listPlaybookEntries } from '../health-coach/playbook-store.js';
import { LlmClient } from '../llm-client.js';
import type { NtfyService } from '../ntfy.js';
import type { SettingsService } from '../settings.js';
import type { TrazaMusicService } from '../traza-music.js';
import { aggregateCoreWrappedData } from './aggregators.js';
import { buildAthleticDossier } from './athletic-profile.js';
import { aggregateAnnualCardioRoutes } from './cardio-routes.js';
import {
  ATHLETIC_PROFILE_PROMPT_VERSION,
  PREVIEW_CACHE_TTL_SEC,
  WRAPPED_PAYLOAD_VERSION,
  computeAthleticRadar,
} from './helpers.js';
import {
  buildCompassHighlights,
  buildLocalizedHeadline,
  buildPosterMeta,
  resolveWrappedArchetype,
  type WrappedLocale,
} from './i18n-narrative.js';
import { aggregateAnnualMusic } from './music-aggregator.js';
import {
  CONFIDENCE_RANK,
  UNLOCK_TARGET_TRACKED_DAYS,
  UNLOCK_TARGET_WORKOUTS,
  isPayloadValidV3,
  parseLocalesCache,
  runNewYearTriggerAndNotify,
  saveSnapshotLocale,
} from './service-helpers.js';

export class WrappedProfileRegenUnavailableError extends Error {
  constructor(
    message = 'El Coach IA (LLM local) no está disponible ahora mismo. Se conserva el análisis anterior.'
  ) {
    super(message);
    this.name = 'WrappedProfileRegenUnavailableError';
  }
}

/** Alias retrocompatible para consumidores previos. */
export const WrappedRerollUnavailableError = WrappedProfileRegenUnavailableError;

export class WrappedService {
  private readonly llm: LlmClient;
  private readonly inFlightByYear = new Map<string, Promise<AnnualWrappedResponseDTO>>();

  private makeInFlightKey(year: number, useLlm: boolean, locale: WrappedLocale): string {
    return `${year}:${useLlm ? 'llm' : 'det'}:${locale}`;
  }

  constructor(
    private readonly sqlite: Database.Database,
    private readonly settings: SettingsService,
    private readonly trazaMusic?: TrazaMusicService,
    private readonly ntfy?: NtfyService,
    private readonly timeZone = DEFAULT_TIME_ZONE,
    private readonly fetchImpl: typeof fetch = fetch
  ) {
    this.llm = new LlmClient(() => {
      const cfg = this.settings.getInternal();
      return cfg.llmActiveServer === 'alt' && cfg.llmAltBaseUrl
        ? cfg.llmAltBaseUrl
        : cfg.llmBaseUrl;
    }, this.fetchImpl);
  }

  getStatus(now = new Date()): AnnualWrappedStatusDTO {
    const parts = getLocalDatePartsInTz(Math.floor(now.getTime() / 1000), this.timeZone);
    const currentYear = parts.year;
    const mmdd = parts.iso.slice(5);
    const isNewYearWindow = mmdd >= '01-01' && mmdd <= '01-15';
    const isEndOfYearWindow = mmdd >= '12-28' && mmdd <= '12-31';
    const prevYear = currentYear - 1;

    const cfg = this.settings.getInternal();
    const yearSql = cfg.healthModuleEnabled
      ? `SELECT DISTINCT yr FROM (
           SELECT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr FROM fitness_workouts
           UNION
           SELECT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr FROM health_daily_logs
           UNION
           SELECT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr FROM body_metrics
           UNION
           SELECT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr FROM daily_checkins
         )
         WHERE yr BETWEEN 2000 AND 2100
         ORDER BY yr DESC`
      : `SELECT DISTINCT yr FROM (
           SELECT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr FROM fitness_workouts
           UNION
           SELECT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr FROM body_metrics
           UNION
           SELECT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr FROM daily_checkins
         )
         WHERE yr BETWEEN 2000 AND 2100
         ORDER BY yr DESC`;

    const yearRows = this.sqlite.prepare(yearSql).all() as Array<{ yr: number }>;
    const availableSet = new Set(yearRows.map((r) => r.yr));
    if (availableSet.size === 0) availableSet.add(currentYear);
    const availableYears = [...availableSet].sort((a, b) => b - a);

    const snapshotRows = this.sqlite
      .prepare(
        `SELECT year, status, is_preview, generated_at, notified_at
         FROM annual_wrapped_snapshots
         ORDER BY year DESC`
      )
      .all() as Array<{
      year: number;
      status: string;
      is_preview: number;
      generated_at: number;
      notified_at: number | null;
    }>;

    const snapshots: AnnualWrappedListItemDTO[] = snapshotRows.map((r) => ({
      year: r.year,
      status: r.status,
      isPreview: r.is_preview === 1,
      generatedAt: r.generated_at,
      notifiedAt: r.notified_at ?? null,
    }));

    let bannerTargetYear: number | null = null;
    if (isNewYearWindow && availableSet.has(prevYear)) {
      bannerTargetYear = prevYear;
    } else if (isEndOfYearWindow && availableSet.has(currentYear)) {
      bannerTargetYear = currentYear;
    }
    return {
      currentYear,
      showNewYearBanner: bannerTargetYear !== null,
      bannerTargetYear,
      availableYears,
      snapshots,
    };
  }

  async getOrGenerateWrapped(
    year: number,
    options: {
      force?: boolean;
      useLlm?: boolean;
      locale?: WrappedLocale;
      priority?: LlmPriority;
    } = {}
  ): Promise<AnnualWrappedResponseDTO> {
    const locale: WrappedLocale = options.locale ?? 'es';
    const useLlm = Boolean(options.useLlm);
    const priority: LlmPriority = options.priority ?? 'background';
    const healthEnabled = this.settings.getInternal().healthModuleEnabled;

    if (!options.force) {
      const existing = this.sqlite
        .prepare(
          `SELECT year, status, is_preview, payload_json, locales_cache_json, generated_at, notified_at
           FROM annual_wrapped_snapshots
           WHERE year = ?
           LIMIT 1`
        )
        .get(year) as
        | {
            year: number;
            status: string;
            is_preview: number;
            payload_json: string;
            locales_cache_json: string | null;
            generated_at: number;
            notified_at: number | null;
          }
        | undefined;

      if (existing) {
        const currentYear = getYearInTz(nowUnix(), this.timeZone);
        const timeStale =
          existing.is_preview === 1 &&
          (year < currentYear || nowUnix() - existing.generated_at > PREVIEW_CACHE_TTL_SEC);
        if (!timeStale) {
          let fallbackPayload: AnnualWrappedPayloadDTO | null = null;
          try {
            fallbackPayload = JSON.parse(existing.payload_json) as AnnualWrappedPayloadDTO;
          } catch {
            fallbackPayload = null;
          }
          const cacheMap = parseLocalesCache(existing.locales_cache_json, fallbackPayload);
          const candidate = cacheMap[locale];

          if (isPayloadValidV3(candidate, healthEnabled)) {
            if (
              useLlm &&
              candidate.isUnlocked &&
              candidate.coach.athleticProfile.source === 'deterministic'
            ) {
              const upgradeKey = this.makeInFlightKey(year, true, locale);
              const existingInFlight = this.inFlightByYear.get(upgradeKey);
              if (existingInFlight) return existingInFlight;

              const upgradeTask = (async (): Promise<AnnualWrappedResponseDTO> => {
                const { profile, narrative } = await buildAthleticDossier(
                  { settings: this.settings, llm: this.llm },
                  candidate,
                  candidate.coach.anecdotes ?? null,
                  { useLlm: true, priority, locale }
                );
                if (profile.source === 'llm') {
                  candidate.coach.athleticProfile = profile;
                  candidate.coach.narrative = narrative;
                  candidate.coach.archetypeTitle = profile.title;
                  candidate.poster.archetypeTitle = profile.title;
                  saveSnapshotLocale(
                    this.sqlite,
                    year,
                    existing.is_preview === 1,
                    candidate,
                    existing.generated_at,
                    existing.notified_at ?? null
                  );
                }
                return {
                  year: existing.year,
                  isPreview: existing.is_preview === 1,
                  generatedAt: existing.generated_at,
                  notifiedAt: existing.notified_at ?? null,
                  payload: candidate,
                };
              })().finally(() => {
                if (this.inFlightByYear.get(upgradeKey) === upgradeTask) {
                  this.inFlightByYear.delete(upgradeKey);
                }
              });

              this.inFlightByYear.set(upgradeKey, upgradeTask);
              return upgradeTask;
            }

            return {
              year: existing.year,
              isPreview: existing.is_preview === 1,
              generatedAt: existing.generated_at,
              notifiedAt: existing.notified_at ?? null,
              payload: candidate,
            };
          }
        }
      }
    }

    return this.generateWrapped(year, { ...options, locale, useLlm, priority });
  }

  async generateWrapped(
    year: number,
    options: {
      force?: boolean;
      useLlm?: boolean;
      isPreviewOverride?: boolean;
      nowUnixSec?: number;
      locale?: WrappedLocale;
      priority?: LlmPriority;
    } = {}
  ): Promise<AnnualWrappedResponseDTO> {
    const locale: WrappedLocale = options.locale ?? 'es';
    const useLlm = Boolean(options.useLlm);
    const key = this.makeInFlightKey(year, useLlm, locale);
    const existingInFlight = this.inFlightByYear.get(key);
    if (existingInFlight) return existingInFlight;
    const task = this.generateWrappedInternal(year, { ...options, locale, useLlm }).finally(() => {
      if (this.inFlightByYear.get(key) === task) {
        this.inFlightByYear.delete(key);
      }
    });
    this.inFlightByYear.set(key, task);
    return task;
  }

  private async generateWrappedInternal(
    year: number,
    options: {
      force?: boolean;
      useLlm?: boolean;
      isPreviewOverride?: boolean;
      nowUnixSec?: number;
      locale?: WrappedLocale;
      priority?: LlmPriority;
    } = {}
  ): Promise<AnnualWrappedResponseDTO> {
    const locale: WrappedLocale = options.locale ?? 'es';
    const priority: LlmPriority = options.priority ?? 'background';
    const now = options.nowUnixSec ?? nowUnix();
    const nowParts = getLocalDatePartsInTz(now, this.timeZone);
    const currentYear = getYearInTz(now, this.timeZone);
    const isPreview =
      options.isPreviewOverride !== undefined ? options.isPreviewOverride : year >= currentYear;
    const cfg = this.settings.getInternal();

    const existingRow = this.sqlite
      .prepare('SELECT is_preview, payload_json, notified_at FROM annual_wrapped_snapshots WHERE year = ? LIMIT 1')
      .get(year) as
      | { is_preview: number; payload_json: string; notified_at: number | null }
      | undefined;

    let weeklyGoal = cfg.fitnessWeeklyWorkoutGoal;
    const healthModuleEnabled = cfg.healthModuleEnabled;
    if (existingRow && existingRow.is_preview === 0 && year < currentYear && !options.force) {
      try {
        const prev = JSON.parse(existingRow.payload_json) as AnnualWrappedPayloadDTO;
        if (prev.frozenSettings) weeklyGoal = prev.frozenSettings.weeklyGoal;
      } catch {
        // Ignorar
      }
    }

    const cutoffMmDd = isPreview && year === currentYear ? nowParts.iso.slice(5) : null;

    const core = aggregateCoreWrappedData(this.sqlite, {
      year,
      timeZone: this.timeZone,
      weeklyGoal,
      healthModuleEnabled,
      locale,
      cutoffMmDd,
      isPreview,
      nowUnixSec: now,
    });

    const cardioRoutes = aggregateAnnualCardioRoutes(
      this.sqlite,
      year,
      core.cardioWorkouts,
      locale
    );
    const musicSection = await aggregateAnnualMusic(this.trazaMusic, {
      musicCandidateWorkouts: core.musicCandidateWorkouts,
      exactPrMoments: core.exactPrMoments,
      healthLogsForAnalytics: core.healthLogsForAnalytics,
      timeZone: this.timeZone,
    });

    const totalPrs = core.totalStrengthPrs + core.climbPrCount;
    const trackedDays = Math.max(core.health.loggedDays, core.checkinDays);
    const isUnlocked =
      core.totalWorkouts >= UNLOCK_TARGET_WORKOUTS ||
      core.activeDays >= UNLOCK_TARGET_WORKOUTS ||
      trackedDays >= UNLOCK_TARGET_TRACKED_DAYS;

    const yearStartUnix =
      parseLocalDateTimeIsoToUnixInTz(`${year}-01-01T00:00:00`, this.timeZone) ?? 0;
    const yearEndUnix =
      parseLocalDateTimeIsoToUnixInTz(`${year}-12-31T23:59:59`, this.timeZone) ?? now;

    const rawPlaybook = listPlaybookEntries(this.sqlite, 'active');
    const filteredPlaybook =
      year < currentYear ? rawPlaybook.filter((p) => p.createdAt <= yearEndUnix) : rawPlaybook;
    const playbookLaws = filteredPlaybook
      .slice()
      .sort((a, b) => (CONFIDENCE_RANK[b.confidence] ?? 0) - (CONFIDENCE_RANK[a.confidence] ?? 0))
      .slice(0, 3)
      .map((p) => localizePlaybookEntry(p, locale, core.tagLabels))
      .map((p) => ({
        title: p.title,
        domain: p.domain,
        summary: p.summary,
        confidence: p.confidence,
      }));

    const { archetypeId, archetypeTitle, archetypeReason } = resolveWrappedArchetype({
      isUnlocked,
      totalWorkouts: core.totalWorkouts,
      strengthSessions: core.strengthSessions,
      climbingSessions: core.climbingSessions,
      cardioSessions: cardioRoutes?.sessionsCount ?? core.cardioSessions,
      cardioDistanceKm: cardioRoutes?.totalDistanceKm ?? 0,
      cardioElevationGainM: cardioRoutes?.totalElevationGainM ?? 0,
      h1Workouts: core.h1Workouts,
      h2Workouts: core.h2Workouts,
      completedRoutes: core.completedRoutes,
      totalPrs,
      biggestE1RmDeltaPct: core.biggestE1RmGain?.deltaPct ?? 0,
      biggestE1RmConsolidated: core.biggestE1RmGain?.isConsolidated ?? false,
      bestWeeklyStreak: core.bestWeeklyStreak,
      checkinDays: core.checkinDays,
      loggedDays: core.health.loggedDays,
      playbookLawsCount: playbookLaws.length,
      year,
      locale,
    });

    const chatCountRow = this.sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM coach_chat_messages
         WHERE role = 'user' AND created_at >= ? AND created_at <= ?`
      )
      .get(yearStartUnix, yearEndUnix) as { cnt: number } | undefined;
    const coachChatCount = chatCountRow?.cnt ?? 0;

    const narrative: AnnualWrappedNarrativeDTO = {
      source: 'deterministic',
      headline: buildLocalizedHeadline(
        {
          year,
          isPreview,
          totalWorkouts: core.totalWorkouts,
          activeDays: core.activeDays,
          bestWeeklyStreak: core.bestWeeklyStreak,
          peakMonth: core.peakMonth,
          biggestE1RmGain: core.biggestE1RmGain,
          cardioDistanceKm: cardioRoutes?.totalDistanceKm ?? 0,
        },
        locale
      ),
      archetypeTitle,
      archetypeTagline: archetypeReason,
      compassHighlights: buildCompassHighlights({
        year,
        totalPrs,
        biggestE1RmGain: core.biggestE1RmGain,
        totalMinutes: core.totalMinutes,
        neglectedGroup: core.neglectedGroup,
        totalEffectiveMuscleSets: core.totalEffectiveMuscleSets,
        bestWeeklyStreak: core.bestWeeklyStreak,
        avgHrvMs: core.health.avgHrvMs,
        totalSleepHours: core.health.totalSleepHours,
        healthModuleEnabled,
        weeklyGoal,
        cardioDistanceKm: cardioRoutes?.totalDistanceKm ?? 0,
        locale,
      }),
      model: null,
    };

    const athleticRadar = computeAthleticRadar({
      totalWorkouts: core.totalWorkouts,
      strengthSessions: core.strengthSessions,
      volumeTons: core.volumeTons,
      totalSets: core.totalSets,
      totalPrs: core.totalStrengthPrs,
      biggestE1RmGainPct: core.biggestE1RmGain?.deltaPct ?? 0,
      biggestE1RmConsolidated: core.biggestE1RmGain?.isConsolidated ?? false,
      climbingSessions: core.climbingSessions,
      completedRoutes: core.completedRoutes,
      flashRatePct: core.flashRatePct,
      climbPrCount: core.climbPrCount,
      cardioSessions: cardioRoutes?.sessionsCount ?? core.cardioSessions,
      cardioDistanceKm: cardioRoutes?.totalDistanceKm ?? 0,
      cardioElevationGainM: cardioRoutes?.totalElevationGainM ?? 0,
      aerobicEfficiencyDeltaPct: cardioRoutes?.aerobicEfficiency?.deltaPct ?? null,
      walkingSessions: core.walkingSessions,
      activeDays: core.activeDays,
      weeksMeetingGoal: core.weeksMeetingGoal,
      activeSpanWeeks: core.activeSpanWeeks,
      bestWeeklyStreak: core.bestWeeklyStreak,
      totalHours: core.totalHours,
      totalKm: core.health.totalKm,
      totalActiveMinutes: core.health.totalActiveMinutes ?? 0,
      loggedDays: core.health.loggedDays,
      avgHrvMs: core.health.avgHrvMs,
      deepAndRemPct: core.health.deepAndRemPct,
      totalSleepDays: core.health.totalSleepDays,
      avgRestingHrBpm: core.health.avgRestingHrBpm,
      avgRir: core.avgRir,
      perceivedDifficultyLogged: core.perceivedDifficulty?.totalLogged ?? 0,
      checkinDays: core.checkinDays,
      disciplinedLowEnergyWorkouts: core.habitsAndBody.disciplinedLowEnergyWorkouts ?? 0,
      activePatternCount: core.movementPatterns.filter(
        (p) => p.effectiveSets >= 1 || (p.id === 'pull' && core.climbingSessions >= 3)
      ).length,
      uniqueExercisesCount: core.uniqueExercisesCount,
      yoyWorkoutsDeltaPct: core.yearOverYear?.workoutsDeltaPct ?? null,
      healthModuleEnabled,
    });

    const poster = buildPosterMeta({
      year,
      isPreview,
      totalWorkouts: core.totalWorkouts,
      totalHours: core.totalHours,
      strengthSessions: core.strengthSessions,
      volumeTons: core.volumeTons,
      totalPrs,
      climbingSessions: core.climbingSessions,
      completedRoutes: core.completedRoutes,
      cardioSessions: cardioRoutes?.sessionsCount ?? core.cardioSessions,
      cardioDistanceKm: cardioRoutes?.totalDistanceKm ?? 0,
      cardioElevationGainM: cardioRoutes?.totalElevationGainM ?? 0,
      totalSteps: core.health.totalSteps,
      totalSets: core.totalSets,
      musicHasData: musicSection.hasData,
      topArtistName: musicSection.topArtists[0]?.artistName ?? null,
      bestWeeklyStreak: core.bestWeeklyStreak,
      archetypeTitle,
      locale,
    });

    const payload: AnnualWrappedPayloadDTO = {
      payloadVersion: WRAPPED_PAYLOAD_VERSION,
      locale,
      year,
      isPreview,
      isUnlocked,
      unlockProgress: {
        workouts: core.totalWorkouts,
        targetWorkouts: UNLOCK_TARGET_WORKOUTS,
        trackedDays,
        targetTrackedDays: UNLOCK_TARGET_TRACKED_DAYS,
      },
      frozenSettings: { weeklyGoal, healthModuleEnabled },
      generatedAt: now,
      overview: {
        totalWorkouts: core.totalWorkouts,
        strengthSessions: core.strengthSessions,
        climbingSessions: core.climbingSessions,
        cardioSessions: core.cardioSessions,
        otherSessions: core.otherSessions,
        activeDays: core.activeDays,
        totalMinutes: core.totalMinutes,
        totalHours: core.totalHours,
        strengthMinutes: core.strengthMinutes,
        climbingMinutes: core.climbingMinutes,
        cardioMinutes: core.cardioMinutes,
        timeEquivalenceLabel: core.timeEquivalenceLabel,
        bestWeeklyStreak: core.bestWeeklyStreak,
        weeklyGoal,
        firstActiveMonth: core.firstActiveMonth,
        favoriteWeekday: core.favoriteWeekday,
        favoriteTimeSlot: core.favoriteTimeSlot,
        peakMonth: core.peakMonth,
        monthlyWorkouts: core.monthlyWorkouts,
        yearOverYear: core.yearOverYear,
        topRoutine: core.topRoutine,
        walkingSessions: core.walkingSessions,
        walkingKm: core.walkingKm,
        perceivedDifficulty: core.perceivedDifficulty,
      },
      strength: {
        totalVolumeKg: Math.round(core.totalVolumeKg),
        volumeTons: core.volumeTons,
        equivalenceLabel: core.equivalenceLabel,
        totalSets: core.totalSets,
        totalPrs: core.totalStrengthPrs,
        topExercise: core.topExercise,
        biggestE1RmGain: core.biggestE1RmGain,
        avgRir: core.avgRir,
        failureOrDropSets: core.failureOrDropSets,
        preWorkoutSessions: core.preWorkoutSessions,
        preWorkoutPct: core.preWorkoutPct,
        favoriteEquipment: core.favoriteEquipment,
        avgWorkoutHrBpm: core.avgWorkoutHrBpm,
        totalWorkoutCaloriesKcal: core.totalWorkoutCaloriesKcal,
      },
      anatomy: {
        totalEffectiveSets: core.totalEffectiveMuscleSets,
        sessionsWithSets: core.sessionsWithSets,
        totalStrengthSessions: core.strengthSessions,
        topGroups: core.topGroups,
        movementPatterns: core.movementPatterns,
        neglectedGroup: core.neglectedGroup,
        topSubgroups: core.topSubgroups,
        neglectedEssentialSubgroup: core.neglectedEssentialSubgroup,
      },
      cardioRoutes,
      climbing: {
        sessionsCount: core.climbingSessions,
        totalRoutes: core.totalRoutes,
        completedRoutes: core.completedRoutes,
        sendRatePct: core.sendRatePct,
        flashCount: core.flashCount,
        flashRatePct: core.flashRatePct,
        totalAttempts: core.totalAttempts,
        prCount: core.climbPrCount,
        bestGradeLabel: core.bestGradeLabel,
        verticalMetersEst: core.verticalMetersEst,
        verticalEquivalence: core.verticalEquivalence,
        colorBreakdown: core.colorBreakdown,
        nemesisRoute: core.nemesisRoute,
      },
      health: core.health,
      habitsAndBody: core.habitsAndBody,
      music: musicSection,
      coach: {
        archetypeId,
        archetypeTitle,
        archetypeReason,
        playbookLaws,
        narrative,
        coachChatCount,
        athleticRadar,
        anecdotes: core.anecdotes,
        athleticProfile: {
          promptVersion: ATHLETIC_PROFILE_PROMPT_VERSION,
          source: 'deterministic',
          model: null,
          tier: 'base',
          disciplineTag: '',
          title: archetypeTitle,
          motto: '',
          signatureStrength: { title: '', detail: '' },
          keyHabit: { title: '', detail: '' },
          competitiveEdge: { title: '', detail: '' },
          blindSpot: { title: '', detail: '' },
          seasonChronicle: '',
          honestAudit: '',
        },
      },
      poster,
    };

    const dossier = await buildAthleticDossier(
      { settings: this.settings, llm: this.llm },
      payload,
      core.anecdotes,
      { useLlm: Boolean(options.useLlm) && isUnlocked, priority, locale }
    );
    payload.coach.athleticProfile = dossier.profile;
    payload.coach.narrative = dossier.narrative;
    payload.coach.archetypeTitle = dossier.profile.title;
    payload.poster.archetypeTitle = dossier.profile.title;

    saveSnapshotLocale(this.sqlite, year, isPreview, payload, now, existingRow?.notified_at ?? null);

    return {
      year,
      isPreview,
      generatedAt: now,
      notifiedAt: existingRow?.notified_at ?? null,
      payload,
    };
  }

  async regenerateAthleticProfile(
    year: number,
    options: { locale?: WrappedLocale } = {}
  ): Promise<AnnualWrappedResponseDTO> {
    const locale: WrappedLocale = options.locale ?? 'es';
    const existing = this.sqlite
      .prepare(
        `SELECT year, is_preview, payload_json, locales_cache_json, generated_at, notified_at
         FROM annual_wrapped_snapshots
         WHERE year = ?
         LIMIT 1`
      )
      .get(year) as
      | {
          year: number;
          is_preview: number;
          payload_json: string;
          locales_cache_json: string | null;
          generated_at: number;
          notified_at: number | null;
        }
      | undefined;

    if (!existing) {
      return this.generateWrapped(year, { force: true, useLlm: true, locale, priority: 'interactive' });
    }

    let fallbackPayload: AnnualWrappedPayloadDTO | null = null;
    try {
      fallbackPayload = JSON.parse(existing.payload_json) as AnnualWrappedPayloadDTO;
    } catch {
      fallbackPayload = null;
    }
    const cacheMap = parseLocalesCache(existing.locales_cache_json, fallbackPayload);
    const payload = cacheMap[locale];

    if (!isPayloadValidV3(payload, this.settings.getInternal().healthModuleEnabled)) {
      return this.generateWrapped(year, { force: true, useLlm: true, locale, priority: 'interactive' });
    }

    const { profile, narrative } = await buildAthleticDossier(
      { settings: this.settings, llm: this.llm },
      payload,
      payload.coach.anecdotes ?? null,
      { useLlm: true, temperature: 0.85, priority: 'interactive', locale }
    );
    if (profile.source !== 'llm') {
      throw new WrappedProfileRegenUnavailableError();
    }
    payload.coach.athleticProfile = profile;
    payload.coach.narrative = narrative;
    payload.coach.archetypeTitle = profile.title;
    payload.poster.archetypeTitle = profile.title;

    saveSnapshotLocale(
      this.sqlite,
      year,
      existing.is_preview === 1,
      payload,
      existing.generated_at,
      existing.notified_at ?? null
    );

    return {
      year: existing.year,
      isPreview: existing.is_preview === 1,
      generatedAt: existing.generated_at,
      notifiedAt: existing.notified_at ?? null,
      payload,
    };
  }

  /** Alias retrocompatible para rutas heredadas. */
  async rerollCharacterCard(
    year: number,
    options: { locale?: WrappedLocale } = {}
  ): Promise<AnnualWrappedResponseDTO> {
    return this.regenerateAthleticProfile(year, options);
  }

  async checkNewYearTriggerAndNotify(now = new Date()): Promise<{
    triggered: boolean;
    year?: number;
    notified?: boolean;
  }> {
    return runNewYearTriggerAndNotify(
      {
        sqlite: this.sqlite,
        settings: this.settings,
        ntfy: this.ntfy,
        timeZone: this.timeZone,
        hasLlm: Boolean(this.llm),
        getOrGenerateWrapped: (y, o) => this.getOrGenerateWrapped(y, o),
        generateWrapped: (y, o) => this.generateWrapped(y, o),
      },
      now
    );
  }
}
