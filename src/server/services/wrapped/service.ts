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
  getLocalHourMinuteInTz,
  getYearInTz,
  nowUnix,
  parseLocalDateTimeIsoToUnixInTz,
} from '../../utils/time.js';
import { listPlaybookEntries } from '../health-coach/playbook-store.js';
import { LlmClient } from '../llm-client.js';
import type { NtfyService } from '../ntfy.js';
import type { SettingsService } from '../settings.js';
import type { TrazaMusicService } from '../traza-music.js';
import { aggregateCoreWrappedData } from './aggregators.js';
import { aggregateAnnualCardioRoutes } from './cardio-routes.js';
import { buildCharacterCard } from './character-card.js';
import {
  CHARACTER_CARD_PROMPT_VERSION,
  PREVIEW_CACHE_TTL_SEC,
  WRAPPED_PAYLOAD_VERSION,
  buildDeterministicHeadline,
  computeRpgStats,
  resolveWrappedClickUrl,
} from './helpers.js';
import { aggregateAnnualMusic } from './music-aggregator.js';

export class WrappedRerollUnavailableError extends Error {
  constructor(message = 'El Coach IA (LLM local) no está disponible ahora mismo. Se conserva la ficha anterior.') {
    super(message);
    this.name = 'WrappedRerollUnavailableError';
  }
}

export class WrappedService {
  private readonly llm: LlmClient;
  private readonly inFlightByYear = new Map<number, Promise<AnnualWrappedResponseDTO>>();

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
    const showNewYearBanner = mmdd >= '01-01' && mmdd <= '01-15';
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

    const hasPrevYearData = availableSet.has(prevYear);
    return {
      currentYear,
      showNewYearBanner: showNewYearBanner && hasPrevYearData,
      bannerTargetYear: showNewYearBanner && hasPrevYearData ? prevYear : null,
      availableYears,
      snapshots,
    };
  }

  async getOrGenerateWrapped(
    year: number,
    options: { force?: boolean; useLlm?: boolean } = {}
  ): Promise<AnnualWrappedResponseDTO> {
    const healthEnabled = this.settings.getInternal().healthModuleEnabled;
    if (!options.force) {
      const existing = this.sqlite
        .prepare(
          `SELECT year, status, is_preview, payload_json, generated_at, notified_at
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
          try {
            const payload = JSON.parse(existing.payload_json) as AnnualWrappedPayloadDTO;
            const versionStale =
              existing.is_preview === 1 &&
              (payload.payloadVersion ?? 1) < WRAPPED_PAYLOAD_VERSION;
            const healthFlagMismatch =
              !healthEnabled && (payload.health?.loggedDays ?? 0) > 0;
            if (
              !versionStale &&
              !healthFlagMismatch &&
              Array.isArray(payload.overview?.monthlyWorkouts) &&
              payload.coach?.characterCard &&
              payload.coach.characterCard.promptVersion === CHARACTER_CARD_PROMPT_VERSION &&
              payload.coach?.rpgStats
            ) {
              if (
                options.useLlm &&
                payload.coach.characterCard.source === 'deterministic' &&
                (existing.is_preview === 1 || year < currentYear || existing.is_preview === 0)
              ) {
                const upgradedCard = await buildCharacterCard(
                  { sqlite: this.sqlite, settings: this.settings, llm: this.llm, timeZone: this.timeZone },
                  payload,
                  { useLlm: true }
                );
                if (upgradedCard.source === 'llm') {
                  payload.coach.characterCard = upgradedCard;
                  payload.coach.archetypeTitle = upgradedCard.title;
                  payload.coach.narrative.archetypeTitle = upgradedCard.title;
                  payload.poster.archetypeTitle = upgradedCard.title;
                  const ts = nowUnix();
                  this.sqlite
                    .prepare(
                      `UPDATE annual_wrapped_snapshots
                       SET payload_json = ?, narrative_json = ?, updated_at = ?
                       WHERE year = ?`
                    )
                    .run(JSON.stringify(payload), JSON.stringify(payload.coach.narrative), ts, year);
                }
              }
              return {
                year: existing.year,
                isPreview: existing.is_preview === 1,
                generatedAt: existing.generated_at,
                notifiedAt: existing.notified_at ?? null,
                payload,
              };
            }
          } catch {
            // Si está corrupto, regenerar
          }
        }
      }
    }

    return this.generateWrapped(year, options);
  }

  async generateWrapped(
    year: number,
    options: { force?: boolean; useLlm?: boolean; isPreviewOverride?: boolean; nowUnixSec?: number } = {}
  ): Promise<AnnualWrappedResponseDTO> {
    const existingInFlight = this.inFlightByYear.get(year);
    if (existingInFlight) return existingInFlight;
    const task = this.generateWrappedInternal(year, options).finally(() => {
      if (this.inFlightByYear.get(year) === task) {
        this.inFlightByYear.delete(year);
      }
    });
    this.inFlightByYear.set(year, task);
    return task;
  }

  private async generateWrappedInternal(
    year: number,
    options: { force?: boolean; useLlm?: boolean; isPreviewOverride?: boolean; nowUnixSec?: number } = {}
  ): Promise<AnnualWrappedResponseDTO> {
    const now = options.nowUnixSec ?? nowUnix();
    const currentYear = getYearInTz(now, this.timeZone);
    const isPreview =
      options.isPreviewOverride !== undefined ? options.isPreviewOverride : year >= currentYear;
    const cfg = this.settings.getInternal();
    const weeklyGoal = cfg.fitnessWeeklyWorkoutGoal;

    const core = aggregateCoreWrappedData(this.sqlite, {
      year,
      timeZone: this.timeZone,
      weeklyGoal,
      healthModuleEnabled: cfg.healthModuleEnabled,
    });

    const cardioRoutes = aggregateAnnualCardioRoutes(this.sqlite, year, core.cardioWorkouts);
    const musicSection = await aggregateAnnualMusic(this.trazaMusic, {
      musicCandidateWorkouts: core.musicCandidateWorkouts,
      exactPrMoments: core.exactPrMoments,
      healthLogsForAnalytics: core.healthLogsForAnalytics,
      timeZone: this.timeZone,
    });

    const totalPrs = core.totalStrengthPrs + core.climbPrCount;
    let archetypeId = 'diesel_constante';
    let archetypeTitle = 'Diésel Constante';
    let archetypeReason =
      'Has construido el año a base de regularidad semanal y adherencia sostenida.';

    if (core.climbingSessions >= core.strengthSessions && core.climbingSessions >= 6) {
      archetypeId = 'escalador_metodico';
      archetypeTitle = 'Escalador Metódico';
      archetypeReason = `${core.climbingSessions} sesiones en pared con ${core.completedRoutes} encadenes y foco técnico constante.`;
    } else if (core.strengthSessions > 0 && core.climbingSessions >= 4) {
      archetypeId = 'atleta_hibrido';
      archetypeTitle = 'Atleta Híbrido';
      archetypeReason = `Combinaste ${core.strengthSessions} sesiones de hierro con ${core.climbingSessions} días de escalada indoor.`;
    } else if (totalPrs >= 15) {
      archetypeId = 'francotirador_prs';
      archetypeTitle = 'Francotirador de PRs';
      archetypeReason = `${totalPrs} récords personales tumbados a lo largo de ${year}.`;
    }

    const playbookLaws = listPlaybookEntries(this.sqlite, 'active')
      .slice(0, 3)
      .map((p) => ({
        title: p.title,
        domain: p.domain,
        summary: p.summary,
        confidence: p.confidence,
      }));

    const yearStartUnix =
      parseLocalDateTimeIsoToUnixInTz(`${year}-01-01T00:00:00`, this.timeZone) ?? 0;
    const yearEndUnix =
      parseLocalDateTimeIsoToUnixInTz(`${year}-12-31T23:59:59`, this.timeZone) ?? now;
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
      headline: buildDeterministicHeadline({
        year,
        isPreview,
        totalWorkouts: core.totalWorkouts,
        activeDays: core.activeDays,
        bestWeeklyStreak: core.bestWeeklyStreak,
        peakMonth: core.peakMonth,
        biggestE1RmGain: core.biggestE1RmGain,
      }),
      archetypeTitle,
      archetypeTagline: archetypeReason,
      compassHighlights: [
        totalPrs > 0
          ? `Consolidaste ${totalPrs} récords personales${core.biggestE1RmGain ? ` con un salto de +${core.biggestE1RmGain.deltaPct}% en ${core.biggestE1RmGain.name}` : ''}.`
          : `Acumulaste ${Math.round(core.totalMinutes / 60)} horas de entrenamiento activo.`,
        core.neglectedGroup && core.totalEffectiveMuscleSets > 0
          ? `Oportunidad ${year + 1}: dar más cariño a ${core.neglectedGroup.label} (${core.neglectedGroup.effectiveSets} series efectivas este año).`
          : `Mantener tu racha semanal récord de ${core.bestWeeklyStreak} semanas cumpliendo objetivo.`,
        core.health.avgHrvMs !== null
          ? `Base autonómica: HRV media ${core.health.avgHrvMs} ms y ${core.health.totalSleepHours} h de sueño registradas.`
          : cfg.healthModuleEnabled
            ? `Seguir registrando sueño y check-ins diarios para afinar la recuperación en ${year + 1}.`
            : `Consolidar tu frecuencia semanal (${weeklyGoal} días/semana) y progresión de cargas en ${year + 1}.`,
      ],
      model: null,
    };

    const rpgStats = computeRpgStats({
      strengthSessions: core.strengthSessions,
      volumeTons: core.volumeTons,
      totalPrs: core.totalStrengthPrs,
      biggestE1RmGainPct: core.biggestE1RmGain?.deltaPct ?? 0,
      climbingSessions: core.climbingSessions,
      completedRoutes: core.completedRoutes,
      flashRatePct: core.flashRatePct,
      climbPrCount: core.climbPrCount,
      loggedDays: core.health.loggedDays,
      avgHrvMs: core.health.avgHrvMs,
      deepAndRemPct: core.health.deepAndRemPct,
      totalSleepDays: core.health.totalSleepDays,
      avgRestingHrBpm: core.health.avgRestingHrBpm,
      totalHours: core.totalHours,
      totalKm: core.health.totalKm,
      bestWeeklyStreak: core.bestWeeklyStreak,
      totalActiveMinutes: core.health.totalActiveMinutes ?? 0,
      checkinDays: core.checkinDays,
      playbookLawsCount: playbookLaws.length,
      disciplinedLowEnergyWorkouts: core.habitsAndBody.disciplinedLowEnergyWorkouts ?? 0,
      coachChatCount,
      musicHasData: musicSection.hasData,
      workoutsWithMusic: musicSection.workoutsWithMusic,
      listeningWorkoutHours: musicSection.listeningWorkoutHours,
      talismanTracksCount: musicSection.talismanTracks.length,
      avgWorkoutBpm: musicSection.avgWorkoutBpm,
      healthModuleEnabled: cfg.healthModuleEnabled,
    });

    const posterStats: Array<{ label: string; value: string; accent: string }> = [
      { label: 'Sesiones', value: String(core.totalWorkouts), accent: 'emerald' },
      { label: 'Horas activas', value: `${core.totalHours} h`, accent: 'emerald' },
      { label: 'Tonelaje', value: `${core.volumeTons} t`, accent: 'orange' },
      { label: 'Récords (PR)', value: String(totalPrs), accent: 'amber' },
      {
        label: core.climbingSessions > 0 ? 'Vías encadenadas' : 'Pasos anuales',
        value:
          core.climbingSessions > 0
            ? String(core.completedRoutes)
            : core.health.totalSteps > 0
              ? `${Math.round(core.health.totalSteps / 1000)}k`
              : `${core.totalSets} series`,
        accent: 'sky',
      },
      {
        label: musicSection.hasData ? 'Artista top' : 'Mejor racha',
        value:
          musicSection.hasData && musicSection.topArtists[0]
            ? musicSection.topArtists[0].artistName
            : `${core.bestWeeklyStreak} sem`,
        accent: 'violet',
      },
    ];

    const payload: AnnualWrappedPayloadDTO = {
      payloadVersion: WRAPPED_PAYLOAD_VERSION,
      year,
      isPreview,
      generatedAt: now,
      overview: {
        totalWorkouts: core.totalWorkouts,
        strengthSessions: core.strengthSessions,
        climbingSessions: core.climbingSessions,
        otherSessions: core.otherSessions,
        activeDays: core.activeDays,
        totalMinutes: core.totalMinutes,
        totalHours: core.totalHours,
        bestWeeklyStreak: core.bestWeeklyStreak,
        weeklyGoal,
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
        topGroups: core.topGroups,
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
        rpgStats,
      },
      poster: {
        title: `PETAO WRAPPED ${year}`,
        subtitle: isPreview ? `Avance ${year}` : `Resumen definitivo ${year}`,
        archetypeTitle,
        stats: posterStats,
      },
    };

    const characterCard = await buildCharacterCard(
      { sqlite: this.sqlite, settings: this.settings, llm: this.llm, timeZone: this.timeZone },
      payload,
      { useLlm: Boolean(options.useLlm) }
    );
    payload.coach.characterCard = characterCard;
    payload.coach.archetypeTitle = characterCard.title;
    payload.coach.narrative.archetypeTitle = characterCard.title;
    payload.poster.archetypeTitle = characterCard.title;

    const existingRow = this.sqlite
      .prepare('SELECT notified_at FROM annual_wrapped_snapshots WHERE year = ? LIMIT 1')
      .get(year) as { notified_at: number | null } | undefined;

    this.sqlite
      .prepare(
        `INSERT INTO annual_wrapped_snapshots (
           year, status, is_preview, payload_json, narrative_json, generated_at, notified_at, updated_at
         ) VALUES (?, 'ready', ?, ?, ?, ?, ?, ?)
         ON CONFLICT(year) DO UPDATE SET
           status = excluded.status,
           is_preview = excluded.is_preview,
           payload_json = excluded.payload_json,
           narrative_json = excluded.narrative_json,
           generated_at = excluded.generated_at,
           updated_at = excluded.updated_at`
      )
      .run(
        year,
        isPreview ? 1 : 0,
        JSON.stringify(payload),
        JSON.stringify(payload.coach.narrative),
        now,
        existingRow?.notified_at ?? null,
        now
      );

    return {
      year,
      isPreview,
      generatedAt: now,
      notifiedAt: existingRow?.notified_at ?? null,
      payload,
    };
  }

  /**
   * Re-genera únicamente la Ficha RPG del Coach IA para un año existente (sin recalcular consultas ni Traza Music).
   */
  async rerollCharacterCard(year: number): Promise<AnnualWrappedResponseDTO> {
    const existing = this.sqlite
      .prepare(
        `SELECT year, is_preview, payload_json, generated_at, notified_at
         FROM annual_wrapped_snapshots
         WHERE year = ?
         LIMIT 1`
      )
      .get(year) as
      | {
          year: number;
          is_preview: number;
          payload_json: string;
          generated_at: number;
          notified_at: number | null;
        }
      | undefined;

    if (!existing) return this.generateWrapped(year, { force: true, useLlm: true });

    let payload: AnnualWrappedPayloadDTO;
    try {
      payload = JSON.parse(existing.payload_json) as AnnualWrappedPayloadDTO;
      if (!payload.coach?.rpgStats) {
        return this.generateWrapped(year, { force: true, useLlm: true });
      }
    } catch {
      return this.generateWrapped(year, { force: true, useLlm: true });
    }

    const card = await buildCharacterCard(
      { sqlite: this.sqlite, settings: this.settings, llm: this.llm, timeZone: this.timeZone },
      payload,
      { useLlm: true, temperature: 0.9 }
    );
    if (card.source !== 'llm') {
      throw new WrappedRerollUnavailableError();
    }
    payload.coach.characterCard = card;
    payload.coach.archetypeTitle = card.title;
    payload.coach.narrative.archetypeTitle = card.title;
    payload.poster.archetypeTitle = card.title;

    const now = nowUnix();
    this.sqlite
      .prepare(
        `UPDATE annual_wrapped_snapshots
         SET payload_json = ?, narrative_json = ?, updated_at = ?
         WHERE year = ?`
      )
      .run(JSON.stringify(payload), JSON.stringify(payload.coach.narrative), now, year);

    return {
      year: existing.year,
      isPreview: existing.is_preview === 1,
      generatedAt: existing.generated_at,
      notifiedAt: existing.notified_at ?? null,
      payload,
    };
  }

  /**
   * Entre el 1 de enero (a partir de las 09:00) y el 7 de enero (hora local),
   * congela el Wrapped definitivo del año recién cerrado y envía notificación push por ntfy una sola vez.
   */
  async checkNewYearTriggerAndNotify(now = new Date()): Promise<{
    triggered: boolean;
    year?: number;
    notified?: boolean;
  }> {
    const hm = getLocalHourMinuteInTz(now, this.timeZone);
    const mmdd = hm.iso.slice(5);
    const inTriggerWindow =
      (mmdd === '01-01' && hm.hour >= 9) || (mmdd >= '01-02' && mmdd <= '01-07');
    if (!inTriggerWindow) return { triggered: false };

    const targetYear = Number(hm.iso.slice(0, 4)) - 1;
    const cfg = this.settings.getInternal();
    const yearStart = `${targetYear}-01-01`;
    const yearEnd = `${targetYear}-12-31`;
    const hasYearData = cfg.healthModuleEnabled
      ? this.sqlite
          .prepare(
            `SELECT 1 FROM fitness_workouts WHERE date_iso >= ? AND date_iso <= ?
             UNION ALL
             SELECT 1 FROM health_daily_logs WHERE date_iso >= ? AND date_iso <= ?
             UNION ALL
             SELECT 1 FROM body_metrics WHERE date_iso >= ? AND date_iso <= ?
             UNION ALL
             SELECT 1 FROM daily_checkins WHERE date_iso >= ? AND date_iso <= ?
             LIMIT 1`
          )
          .get(yearStart, yearEnd, yearStart, yearEnd, yearStart, yearEnd, yearStart, yearEnd)
      : this.sqlite
          .prepare(
            `SELECT 1 FROM fitness_workouts WHERE date_iso >= ? AND date_iso <= ?
             UNION ALL
             SELECT 1 FROM body_metrics WHERE date_iso >= ? AND date_iso <= ?
             UNION ALL
             SELECT 1 FROM daily_checkins WHERE date_iso >= ? AND date_iso <= ?
             LIMIT 1`
          )
          .get(yearStart, yearEnd, yearStart, yearEnd, yearStart, yearEnd);
    if (!hasYearData) return { triggered: false, year: targetYear, notified: false };

    const existing = this.sqlite
      .prepare(
        'SELECT year, is_preview, notified_at FROM annual_wrapped_snapshots WHERE year = ? LIMIT 1'
      )
      .get(targetYear) as
      | { year: number; is_preview: number; notified_at: number | null }
      | undefined;

    const ntfyReady = Boolean(this.ntfy && cfg.ntfyEnabled && cfg.ntfyBaseUrl && cfg.ntfyTopic);

    if (existing && existing.is_preview === 0) {
      if (existing.notified_at !== null) {
        return { triggered: false, year: targetYear, notified: false };
      }
      let needsCardUpgrade = false;
      try {
        const parsedRow = this.sqlite
          .prepare('SELECT payload_json FROM annual_wrapped_snapshots WHERE year = ? LIMIT 1')
          .get(targetYear) as { payload_json: string } | undefined;
        if (parsedRow?.payload_json) {
          const parsed = JSON.parse(parsedRow.payload_json) as {
            coach?: { characterCard?: { source?: string } };
          };
          needsCardUpgrade =
            Boolean(this.llm) && parsed.coach?.characterCard?.source === 'deterministic';
        }
      } catch {
        needsCardUpgrade = false;
      }
      if (!ntfyReady && !needsCardUpgrade) {
        return { triggered: false, year: targetYear, notified: false };
      }
    }

    const nowSec = Math.floor(now.getTime() / 1000);
    const wrapped =
      existing && existing.is_preview === 0
        ? await this.getOrGenerateWrapped(targetYear, { useLlm: true })
        : await this.generateWrapped(targetYear, {
            force: true,
            useLlm: true,
            isPreviewOverride: false,
            nowUnixSec: nowSec,
          });

    let notified = false;
    if (this.ntfy && ntfyReady && existing?.notified_at == null) {
      try {
        const clickUrl = resolveWrappedClickUrl(cfg.ntfyClickUrl, targetYear);
        const totalAllPrs = wrapped.payload.strength.totalPrs + wrapped.payload.climbing.prCount;
        await this.ntfy.send({
          title: `🎆 Tu Petao Wrapped ${targetYear} ya está listo`,
          message: `${wrapped.payload.overview.totalWorkouts} sesiones · ${wrapped.payload.strength.volumeTons} t movidas · ${totalAllPrs} PRs. Pulsa para ver tu resumen anual.`,
          tags: ['tada', 'muscle'],
          priority: 3,
          ...(clickUrl ? { clickUrl, actionLabel: `Ver Wrapped ${targetYear}` } : {}),
        });
        this.sqlite
          .prepare('UPDATE annual_wrapped_snapshots SET notified_at = ?, updated_at = ? WHERE year = ?')
          .run(nowSec, nowSec, targetYear);
        notified = true;
      } catch (err) {
        console.warn(
          '[Wrapped] Error enviando push ntfy de Año Nuevo:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    return { triggered: true, year: targetYear, notified };
  }
}
