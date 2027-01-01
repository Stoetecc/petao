import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { DrizzleDb } from '../../db/index.js';
import type { AppLocale } from '../../../shared/i18n.js';
import { isSafeHttpBaseUrl } from '../../../shared/schemas.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachChatStreamEventDTO,
  CoachChatThreadDTO,
  CoachChatThreadDetailDTO,
  CoachHypothesisDTO,
  CoachHypothesisStatus,
  CoachLiveStateDTO,
  CoachOutputDTO,
  CoachPeriod,
  CoachPlaybookEntryDTO,
  CoachPlaybookStatus,
  CoachPostWorkoutDebriefDTO,
  CoachPreWorkoutBriefingDTO,
  CoachRoutineAdvisorResponseDTO,
  CoachRunDetailDTO,
  CoachRunEdition,
  CoachRunKind,
  CoachRunSummaryDTO,
  CoachScope,
  CoachStatusDTO,
  CoachStreamEventDTO,
  CoachTrendWindow,
  DailyMusicFeatures,
} from '../../../shared/types.js';
import { DEFAULT_TIME_ZONE, getTodayIsoMadrid, nowUnix, shiftDateIso } from '../../utils/time.js';
import { listExercises } from '../fitness/exercises.js';
import { listRoutines } from '../fitness/routines.js';
import type { NtfyService } from '../ntfy.js';
import type { SettingsService } from '../settings.js';
import type { TrazaMusicService } from '../traza-music.js';
import {
  buildCoachPresetsAnalytics,
  buildDayFeatureMap,
  type CoachInput,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../analytics/index.js';
import { LlmClient } from '../llm-client.js';
import { sharedLlmQueue, type LlmPriority } from './llm-queue.js';
import {
  createChatThread,
  deleteChatThread,
  getChatThreadDetail,
  listChatThreads,
} from './chat.js';
import {
  getDefaultCoachRangeStart,
  loadCachedMusicFeatureMapSafe,
  loadCoachBaseDataset,
  loadMusicFeatureMapSafe,
  type LoadedCoachDataset,
} from './dataset-loader.js';
import { CoachLiveStreamHub } from './live-stream.js';
import { listPlaybookEntries, updatePlaybookStatus } from './playbook-store.js';
import { localizeHypothesis, localizePlaybookEntry } from './playbook-i18n.js';
import {
  buildCoachLlmPayload,
  executeCoachGenerate,
  type CoachRunExecutorDeps,
} from './run-executor.js';
import {
  applyHypothesesFromOutput,
  getCoachRun,
  listCoachHypotheses,
  listCoachRuns,
  rateCoachRun,
  setCoachRunExternalText,
  updateCoachHypothesis,
  type CoachRunsRepoDeps,
} from './runs-repository.js';
import {
  checkEveningAndRun,
  checkWakeupAndRun,
  hasPendingDueTargets,
  hasWakeupSleepForDate,
  runDue,
  type CoachScheduleDeps,
} from './schedule-runner.js';
import {
  discoverHypothesisCandidates,
  runScientificCycle,
  type ScientificCycleSummary,
  type ScientificDiscoverySummary,
} from './scientist.js';
import {
  generatePostWorkoutDebriefAction,
  generatePreWorkoutBriefingAction,
  getPostWorkoutDebriefAction,
  getPreWorkoutBriefingAction,
  runChatMessageStreamAction,
  runRoutineAdvisorAction,
  type CoachSessionActionsDeps,
} from './session-and-chat-actions.js';
import type { CoachModelsConfig } from './strategies.js';

export class HealthCoachService {
  private readonly llm: LlmClient;
  private isRunningDue = false;
  private runningDueMutex: Promise<void> = Promise.resolve();
  private activeGenerations = 0;
  private readonly liveHub = new CoachLiveStreamHub();
  private readonly repoDeps: CoachRunsRepoDeps;
  private readonly executorDeps: CoachRunExecutorDeps;
  private readonly scheduleDeps: CoachScheduleDeps;
  private readonly sessionDeps: CoachSessionActionsDeps;

  constructor(
    private readonly db: DrizzleDb,
    private readonly sqlite: Database.Database,
    private readonly settings: SettingsService,
    private readonly timeZone = DEFAULT_TIME_ZONE,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly ntfy?: NtfyService,
    private readonly trazaMusic?: TrazaMusicService,
    private readonly shutdownSignal?: AbortSignal
  ) {
    this.llm = new LlmClient(() => this.resolveLlmBaseUrl(), fetchImpl);
    this.repoDeps = {
      db: this.db,
      sqlite: this.sqlite,
      getAnalytics: (period, rawRangeStart, window, locale) =>
        this.getAnalytics(period, rawRangeStart, window, locale),
    };
    this.executorDeps = {
      db: this.db,
      sqlite: this.sqlite,
      settings: this.settings,
      timeZone: this.timeZone,
      fetchImpl: this.fetchImpl,
      llm: this.llm,
      shutdownSignal: this.shutdownSignal,
      liveHub: this.liveHub,
      resolveLlmBaseUrl: (server, urlOverride) => this.resolveLlmBaseUrl(server, urlOverride),
      loadBaseDataset: (period, rawRangeStart) => this.loadBaseDataset(period, rawRangeStart),
      loadCachedMusicFeatureMapSafe: (dailyLogs, workouts) =>
        this.loadCachedMusicFeatureMapSafe(dailyLogs, workouts),
      loadMusicFeatureMapSafe: (dailyLogs, workouts) =>
        this.loadMusicFeatureMapSafe(dailyLogs, workouts),
      getRun: (id, precomputedAnalytics) => this.getRun(id, precomputedAnalytics),
      applyHypothesesFromOutput: (runId, output, ts, createdIds) =>
        applyHypothesesFromOutput(this.repoDeps, runId, output, ts, createdIds),
    };
    this.scheduleDeps = {
      sqlite: this.sqlite,
      settings: this.settings,
      timeZone: this.timeZone,
      ntfy: this.ntfy,
      isBusy: () => this.isRunningDue || this.activeGenerations > 0,
      withRunningDueLock: async <T>(fn: () => Promise<T>): Promise<T> => {
        const prev = this.runningDueMutex;
        let release!: () => void;
        this.runningDueMutex = new Promise<void>((resolve) => {
          release = resolve;
        });
        await prev;
        this.isRunningDue = true;
        try {
          return await fn();
        } finally {
          this.isRunningDue = false;
          release();
        }
      },
      generate: (period, rawRangeStart, opts) => this.generate(period, rawRangeStart, opts),
    };
    this.sessionDeps = {
      db: this.db,
      sqlite: this.sqlite,
      settings: this.settings,
      timeZone: this.timeZone,
      fetchImpl: this.fetchImpl,
      llm: this.llm,
      resolveLlmBaseUrl: (server, urlOverride) => this.resolveLlmBaseUrl(server, urlOverride),
      loadBaseDataset: (period, rawRangeStart) => this.loadBaseDataset(period, rawRangeStart),
      loadMusicFeatureMapSafe: (dailyLogs, workouts) =>
        this.loadMusicFeatureMapSafe(dailyLogs, workouts),
    };

    // Recover any runs left in 'running' state after a container restart or crash
    this.sqlite
      .prepare(
        `UPDATE coach_runs
         SET status = 'pending',
             error = COALESCE(error, 'Interrumpido por reinicio del servidor'),
             updated_at = ?
         WHERE status = 'running'`
      )
      .run(nowUnix());
  }

  private runSerialized<T>(
    fn: () => Promise<T>,
    opts: { priority?: LlmPriority; signal?: AbortSignal } = {}
  ): Promise<T> {
    this.activeGenerations += 1;
    const priority = opts.priority ?? 'background';
    return sharedLlmQueue
      .enqueue(fn, { priority, signal: opts.signal })
      .finally(() => {
        this.activeGenerations = Math.max(0, this.activeGenerations - 1);
      });
  }

  private resolveLlmBaseUrl(server?: 'primary' | 'alt', urlOverride?: string): string {
    const cleanOverride = urlOverride?.trim().replace(/\/+$/, '');
    if (cleanOverride) {
      if (!isSafeHttpBaseUrl(cleanOverride)) {
        throw new Error('URL base LLM inválida');
      }
      return cleanOverride;
    }
    const cfg = this.settings.getInternal();
    const target = server ?? cfg.llmActiveServer;
    if (target === 'alt' && cfg.llmAltBaseUrl) {
      return cfg.llmAltBaseUrl;
    }
    return cfg.llmBaseUrl;
  }

  getLlmClient(): LlmClient {
    return this.llm;
  }

  getLiveState(): CoachLiveStateDTO {
    return this.liveHub.getLiveState();
  }

  subscribeLive(listener: (event: CoachStreamEventDTO) => void): () => void {
    return this.liveHub.subscribe(listener);
  }

  getDefaultRangeStart(period: CoachPeriod, now = new Date()): string {
    return getDefaultCoachRangeStart(period, this.timeZone, now);
  }

  private loadBaseDataset(period: CoachPeriod, rawRangeStart?: string): LoadedCoachDataset {
    return loadCoachBaseDataset(
      { sqlite: this.sqlite, settings: this.settings, timeZone: this.timeZone },
      period,
      rawRangeStart
    );
  }

  private loadCachedMusicFeatureMapSafe(
    dailyLogs: HealthDailyRow[],
    workouts: WorkoutLogRow[]
  ): Map<string, DailyMusicFeatures> {
    return loadCachedMusicFeatureMapSafe(this.trazaMusic, dailyLogs, workouts);
  }

  private async loadMusicFeatureMapSafe(
    dailyLogs: HealthDailyRow[],
    workouts: WorkoutLogRow[]
  ): Promise<Map<string, DailyMusicFeatures>> {
    return loadMusicFeatureMapSafe(this.trazaMusic, dailyLogs, workouts);
  }

  private buildAnalyticsWithMusic(
    period: CoachPeriod,
    rawRangeStart: string | undefined,
    window: CoachTrendWindow,
    musicByDate: Map<string, DailyMusicFeatures>,
    dataset: LoadedCoachDataset,
    locale: AppLocale = 'es'
  ): CoachAnalyticsResponseDTO {
    const todayIso = getTodayIsoMadrid(new Date(), this.timeZone);
    const cfg = this.settings.getInternal();
    const fitnessCtx = { db: this.db, sqlite: this.sqlite, timeZone: this.timeZone };
    const exercises = listExercises(fitnessCtx, false);
    const routines = listRoutines(fitnessCtx, false);
    return buildCoachPresetsAnalytics({
      period,
      rangeStart: dataset.range.rangeStart,
      window,
      dailyLogs: dataset.dailyLogs,
      bodyMetrics: dataset.bodyMetrics,
      workouts: dataset.workouts,
      climbingHistory: dataset.climbingHistory,
      dailyCheckins: dataset.dailyCheckins,
      musicByDate,
      tagLabels: dataset.tagLabels,
      exercises,
      routines,
      weeklyWorkoutGoal: cfg.fitnessWeeklyWorkoutGoal,
      routineAuditPreset: cfg.fitnessRoutineAuditPreset,
      ignoredSubgroups: cfg.fitnessAuditIgnoredSubgroups,
      goals: dataset.goals,
      profile: dataset.profile,
      timeZone: this.timeZone,
      todayIso,
      locale,
    });
  }

  getAnalytics(
    period: CoachPeriod,
    rawRangeStart?: string,
    window: CoachTrendWindow = '30d',
    locale?: AppLocale
  ): CoachAnalyticsResponseDTO {
    const resolvedLocale = locale ?? this.settings.getInternal().locale;
    const dataset = this.loadBaseDataset(period, rawRangeStart);
    const musicByDate = this.loadCachedMusicFeatureMapSafe(dataset.dailyLogs, dataset.workouts);
    return this.buildAnalyticsWithMusic(
      period,
      rawRangeStart,
      window,
      musicByDate,
      dataset,
      resolvedLocale
    );
  }

  async getAnalyticsAsync(
    period: CoachPeriod,
    rawRangeStart?: string,
    window: CoachTrendWindow = '30d',
    locale?: AppLocale
  ): Promise<CoachAnalyticsResponseDTO> {
    const resolvedLocale = locale ?? this.settings.getInternal().locale;
    const dataset = this.loadBaseDataset(period, rawRangeStart);
    const musicByDate = await this.loadMusicFeatureMapSafe(dataset.dailyLogs, dataset.workouts);
    return this.buildAnalyticsWithMusic(
      period,
      rawRangeStart,
      window,
      musicByDate,
      dataset,
      resolvedLocale
    );
  }

  async adviseRoutineAdjustments(opts: {
    userGoal?: string;
    server?: 'primary' | 'alt';
    model?: string;
    locale?: AppLocale;
  } = {}): Promise<CoachRoutineAdvisorResponseDTO> {
    return this.runSerialized(
      () => runRoutineAdvisorAction(this.sessionDeps, opts),
      { priority: 'interactive' }
    );
  }

  getPreWorkoutBriefing(
    routineId?: number | null,
    sessionKind?: 'strength' | 'indoor_climbing',
    locale?: AppLocale
  ): CoachPreWorkoutBriefingDTO {
    return getPreWorkoutBriefingAction(this.sessionDeps, routineId, sessionKind, locale);
  }

  async generatePreWorkoutBriefing(opts: {
    routineId?: number | null;
    sessionKind?: 'strength' | 'indoor_climbing';
    forceRefresh?: boolean;
    locale?: AppLocale;
  } = {}): Promise<CoachPreWorkoutBriefingDTO> {
    return this.runSerialized(
      () => generatePreWorkoutBriefingAction(this.sessionDeps, opts),
      { priority: 'interactive' }
    );
  }

  getPostWorkoutDebrief(workoutId: number, locale?: AppLocale): CoachPostWorkoutDebriefDTO | null {
    return getPostWorkoutDebriefAction(this.sessionDeps, workoutId, locale);
  }

  async generatePostWorkoutDebrief(
    workoutId: number,
    opts: { forceRefresh?: boolean; locale?: AppLocale } = {}
  ): Promise<CoachPostWorkoutDebriefDTO | null> {
    return this.runSerialized(
      () => generatePostWorkoutDebriefAction(this.sessionDeps, workoutId, opts),
      { priority: 'interactive' }
    );
  }

  buildInput(period: CoachPeriod, rawRangeStart?: string): { input: CoachInput; inputHash: string } {
    const { fullInput } = this.buildLlmPayload(period, rawRangeStart, {
      scope: 'overview',
      inputMode: 'full',
    });
    const inputHash = crypto.createHash('sha256').update(JSON.stringify(fullInput)).digest('hex');
    return { input: fullInput, inputHash };
  }

  buildLlmPayload(
    period: CoachPeriod,
    rawRangeStart?: string,
    opts: {
      scope?: CoachScope;
      inputMode?: 'digest' | 'full';
      edition?: CoachRunEdition;
      locale?: AppLocale;
      preloaded?: {
        dataset?: LoadedCoachDataset;
        analytics?: CoachAnalyticsResponseDTO;
        todayIso?: string;
      };
    } = {}
  ): {
    payload: unknown;
    fullInput: CoachInput;
    inputHash: string;
  } {
    return buildCoachLlmPayload(this.executorDeps, period, rawRangeStart, opts);
  }

  async generate(
    period: CoachPeriod,
    rawRangeStart?: string,
    opts: {
      scope?: CoachScope;
      inputMode?: 'digest' | 'full';
      strategy?: string;
      models?: Partial<CoachModelsConfig>;
      server?: 'primary' | 'alt';
      llmBaseUrl?: string;
      force?: boolean;
      isPrimary?: boolean;
      edition?: CoachRunEdition;
      locale?: AppLocale;
    } = {}
  ): Promise<CoachRunDetailDTO> {
    const priority: LlmPriority = opts.force ? 'interactive' : 'background';
    return this.runSerialized(
      () => executeCoachGenerate(this.executorDeps, period, rawRangeStart, opts),
      { priority }
    );
  }

  hasWakeupSleepForDate(dateIso = getTodayIsoMadrid(new Date(), this.timeZone)): boolean {
    return hasWakeupSleepForDate(this.scheduleDeps, dateIso);
  }

  hasPendingDueTargets(now = new Date()): boolean {
    return hasPendingDueTargets(this.scheduleDeps, now);
  }

  async checkWakeupAndRun(now = new Date()) {
    return checkWakeupAndRun(this.scheduleDeps, now);
  }

  async checkEveningAndRun(now = new Date()) {
    return checkEveningAndRun(this.scheduleDeps, now);
  }

  async runDue(
    now = new Date(),
    opts: { notify?: boolean; skipEmptyTargets?: boolean } = {}
  ): Promise<{ processed: number }> {
    return runDue(this.scheduleDeps, now, opts);
  }

  listRuns(opts: {
    period?: CoachPeriod;
    rangeStart?: string;
    scope?: string;
    kind?: CoachRunKind | 'all';
    primaryOnly?: boolean;
    limit?: number;
  } = {}): CoachRunSummaryDTO[] {
    return listCoachRuns(this.sqlite, opts);
  }

  getRun(
    id: number,
    precomputedAnalytics?: CoachAnalyticsResponseDTO,
    locale?: AppLocale
  ): CoachRunDetailDTO | null {
    return getCoachRun(this.repoDeps, id, precomputedAnalytics, locale);
  }

  rateRun(id: number, rating: -1 | 0 | 1, note?: string): CoachRunSummaryDTO | null {
    return rateCoachRun(this.repoDeps, id, rating, note);
  }

  setExternalText(id: number, text: string): CoachRunDetailDTO | null {
    return setCoachRunExternalText(this.repoDeps, id, text);
  }

  private applyHypothesesFromOutput(
    runId: number,
    output: CoachOutputDTO,
    ts: number,
    createdHypothesisIds: number[] = []
  ): void {
    applyHypothesesFromOutput(this.repoDeps, runId, output, ts, createdHypothesisIds);
  }

  private loadTagLabelsMap(): Record<string, string> {
    try {
      const rows = this.sqlite
        .prepare('SELECT slug, label FROM daily_tag_definitions')
        .all() as Array<{ slug: string; label: string }>;
      return Object.fromEntries(rows.map((r) => [r.slug, r.label]));
    } catch {
      return {};
    }
  }

  getConfiguredLocale(): AppLocale {
    return this.settings.getInternal().locale;
  }

  listHypotheses(status?: CoachHypothesisStatus, locale: AppLocale = 'es'): CoachHypothesisDTO[] {
    const items = listCoachHypotheses(this.sqlite, status);
    if (locale !== 'en') return items;
    const tagLabels = this.loadTagLabelsMap();
    return items.map((h) => localizeHypothesis(h, 'en', tagLabels));
  }

  listPlaybook(status?: CoachPlaybookStatus, locale: AppLocale = 'es'): CoachPlaybookEntryDTO[] {
    const items = listPlaybookEntries(this.sqlite, status);
    if (locale !== 'en') return items;
    const tagLabels = this.loadTagLabelsMap();
    return items.map((e) => localizePlaybookEntry(e, 'en', tagLabels));
  }

  updatePlaybookEntry(
    id: number,
    status: CoachPlaybookStatus,
    driftNote?: string | null
  ): CoachPlaybookEntryDTO | null {
    return updatePlaybookStatus(this.sqlite, id, status, driftNote);
  }

  private buildScientistDayMap(
    endIso: string,
    dataset: LoadedCoachDataset,
    musicByDate: Map<string, DailyMusicFeatures>
  ) {
    return buildDayFeatureMap({
      dailyLogs: dataset.dailyLogs,
      workouts: dataset.workouts,
      dailyCheckins: dataset.dailyCheckins,
      musicByDate,
      startIso: shiftDateIso(endIso, -179),
      endIso,
      timeZone: this.timeZone,
      sleepGoalMinutes: dataset.goals.sleepMinutes,
    });
  }

  runScientistNow(rangeEnd?: string): ScientificCycleSummary {
    const endIso = rangeEnd ?? getTodayIsoMadrid(new Date(), this.timeZone);
    const dataset = this.loadBaseDataset('day', endIso);
    const musicByDate = this.loadCachedMusicFeatureMapSafe(dataset.dailyLogs, dataset.workouts);
    const dayMap = this.buildScientistDayMap(endIso, dataset, musicByDate);
    return runScientificCycle({ sqlite: this.sqlite, dayMap, goals: dataset.goals, rangeEnd: endIso });
  }

  async runScientistNowAsync(rangeEnd?: string): Promise<ScientificCycleSummary> {
    const endIso = rangeEnd ?? getTodayIsoMadrid(new Date(), this.timeZone);
    const dataset = this.loadBaseDataset('day', endIso);
    const musicByDate = await this.loadMusicFeatureMapSafe(dataset.dailyLogs, dataset.workouts);
    const dayMap = this.buildScientistDayMap(endIso, dataset, musicByDate);
    return runScientificCycle({ sqlite: this.sqlite, dayMap, goals: dataset.goals, rangeEnd: endIso });
  }

  discoverAndEvaluateNow(rangeEnd?: string): ScientificDiscoverySummary {
    const endIso = rangeEnd ?? getTodayIsoMadrid(new Date(), this.timeZone);
    const dataset = this.loadBaseDataset('day', endIso);
    const musicByDate = this.loadCachedMusicFeatureMapSafe(dataset.dailyLogs, dataset.workouts);
    const dayMap = this.buildScientistDayMap(endIso, dataset, musicByDate);
    const discovered = discoverHypothesisCandidates({
      sqlite: this.sqlite,
      dayMap,
      goals: dataset.goals,
      rangeEnd: endIso,
      tagLabels: dataset.tagLabels,
      maxNew: 8,
    });
    const cycle = runScientificCycle({ sqlite: this.sqlite, dayMap, goals: dataset.goals, rangeEnd: endIso });
    return { discoveredCount: discovered.discoveredCount, ...cycle };
  }

  async discoverAndEvaluateNowAsync(rangeEnd?: string): Promise<ScientificDiscoverySummary> {
    const endIso = rangeEnd ?? getTodayIsoMadrid(new Date(), this.timeZone);
    const dataset = this.loadBaseDataset('day', endIso);
    const musicByDate = await this.loadMusicFeatureMapSafe(dataset.dailyLogs, dataset.workouts);
    const dayMap = this.buildScientistDayMap(endIso, dataset, musicByDate);
    const discovered = discoverHypothesisCandidates({
      sqlite: this.sqlite,
      dayMap,
      goals: dataset.goals,
      rangeEnd: endIso,
      tagLabels: dataset.tagLabels,
      maxNew: 8,
    });
    const cycle = runScientificCycle({ sqlite: this.sqlite, dayMap, goals: dataset.goals, rangeEnd: endIso });
    return { discoveredCount: discovered.discoveredCount, ...cycle };
  }

  updateHypothesis(
    id: number,
    status: CoachHypothesisStatus,
    evidence?: string
  ): CoachHypothesisDTO | null {
    return updateCoachHypothesis(this.repoDeps, id, status, evidence);
  }

  async getStatus(opts: { server?: 'primary' | 'alt'; baseUrl?: string } = {}): Promise<CoachStatusDTO> {
    const cfg = this.settings.getInternal();
    const pendingRow = this.sqlite
      .prepare("SELECT COUNT(*) AS c FROM coach_runs WHERE status = 'pending' AND is_primary = 1")
      .get() as { c: number };

    const targetUrl = this.resolveLlmBaseUrl(opts.server, opts.baseUrl);
    const probeClient =
      opts.server || opts.baseUrl
        ? new LlmClient(() => targetUrl, this.fetchImpl)
        : this.llm;

    try {
      const models = await probeClient.listModels(4_000);
      return {
        reachable: true,
        baseUrl: targetUrl,
        activeServer: cfg.llmActiveServer,
        primaryBaseUrl: cfg.llmBaseUrl,
        altBaseUrl: cfg.llmAltBaseUrl,
        models,
        pending: pendingRow.c,
        enabled: cfg.coachEnabled,
        strategy: cfg.coachStrategy,
      };
    } catch (err) {
      return {
        reachable: false,
        baseUrl: targetUrl,
        activeServer: cfg.llmActiveServer,
        primaryBaseUrl: cfg.llmBaseUrl,
        altBaseUrl: cfg.llmAltBaseUrl,
        models: [],
        pending: pendingRow.c,
        enabled: cfg.coachEnabled,
        strategy: cfg.coachStrategy,
        error: err instanceof Error ? err.message : 'LM Studio inaccesible',
      };
    }
  }

  threadExists(threadId: number): boolean {
    const row = this.sqlite
      .prepare('SELECT 1 FROM coach_chat_threads WHERE id = ? LIMIT 1')
      .get(threadId);
    return Boolean(row);
  }

  listChatThreads(limit = 40): CoachChatThreadDTO[] {
    return listChatThreads(this.sqlite, limit);
  }

  createChatThread(opts: {
    title?: string;
    contextPeriod?: CoachPeriod | null;
    contextRangeStart?: string | null;
    locale?: AppLocale;
  } = {}): CoachChatThreadDTO {
    return createChatThread(this.sqlite, {
      ...opts,
      locale: opts.locale ?? this.settings.getInternal().locale,
    });
  }

  getChatThread(threadId: number, locale?: AppLocale): CoachChatThreadDetailDTO | null {
    const basic = getChatThreadDetail(this.sqlite, threadId, null);
    if (!basic) return null;
    try {
      const period: CoachPeriod = basic.thread.contextPeriod ?? 'week';
      const rangeStart = basic.thread.contextRangeStart ?? undefined;
      const analytics = this.getAnalytics(
        period,
        rangeStart,
        '30d',
        locale ?? this.settings.getInternal().locale
      );
      return getChatThreadDetail(this.sqlite, threadId, analytics.v2?.evidenceCatalog ?? null) ?? basic;
    } catch {
      return basic;
    }
  }

  deleteChatThread(threadId: number): boolean {
    return deleteChatThread(this.sqlite, threadId);
  }

  async sendChatMessageStream(
    threadId: number,
    content: string,
    onEvent: (event: CoachChatStreamEventDTO) => Promise<void> | void,
    signal?: AbortSignal,
    locale?: AppLocale
  ): Promise<void> {
    if (signal?.aborted) {
      throw new DOMException('Chat cancelado', 'AbortError');
    }
    return this.runSerialized(
      () => runChatMessageStreamAction(this.sessionDeps, threadId, content, onEvent, signal, locale),
      { priority: 'interactive', signal }
    );
  }
}
