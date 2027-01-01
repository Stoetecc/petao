import type Database from 'better-sqlite3';
import type { DrizzleDb } from '../../db/index.js';
import type { AppLocale } from '../../../shared/i18n.js';
import { normalizeDiscomfortMap } from '../../../shared/checkins.js';
import type {
  CoachChatStreamEventDTO,
  CoachPeriod,
  CoachPostWorkoutDebriefDTO,
  CoachPreWorkoutBriefingDTO,
  CoachRoutineAdvisorResponseDTO,
  DiscomfortSeverity,
  DiscomfortZoneId,
} from '../../../shared/types.js';
import { getTodayIsoMadrid, shiftDateIso } from '../../utils/time.js';
import { classifyWorkoutActivity } from '../fitness.js';
import { listExercises } from '../fitness/exercises.js';
import { computeSubgroupAndRoutineAudit } from '../fitness/routine-optimizer.js';
import { listRoutines } from '../fitness/routines.js';
import type { SettingsService } from '../settings.js';
import {
  buildCoachPresetsAnalytics,
  buildDayFeatureMap,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../analytics/index.js';
import type { DailyMusicFeatures } from '../../../shared/types.js';
import { LlmClient } from '../llm-client.js';
import { EpisodeMemoryService } from './memory.js';
import { getChatThreadDetail, sendChatMessageStream } from './chat.js';
import type { LoadedCoachDataset } from './dataset-loader.js';
import { buildPostWorkoutDebrief, generatePostWorkoutDebrief } from './post-workout.js';
import { buildPreWorkoutBriefing, generatePreWorkoutAdvice } from './pre-workout.js';
import { generateRoutineAdvisorPlan } from './routine-advisor.js';

export interface CoachSessionActionsDeps {
  db: DrizzleDb;
  sqlite: Database.Database;
  settings: SettingsService;
  timeZone: string;
  fetchImpl: typeof fetch;
  llm: LlmClient;
  resolveLlmBaseUrl: (server?: 'primary' | 'alt', urlOverride?: string) => string;
  loadBaseDataset: (period: CoachPeriod, rawRangeStart?: string) => LoadedCoachDataset;
  loadMusicFeatureMapSafe: (
    dailyLogs: HealthDailyRow[],
    workouts: WorkoutLogRow[]
  ) => Promise<Map<string, DailyMusicFeatures>>;
}

export async function runRoutineAdvisorAction(
  deps: CoachSessionActionsDeps,
  opts: {
    userGoal?: string;
    server?: 'primary' | 'alt';
    model?: string;
    locale?: AppLocale;
  } = {}
): Promise<CoachRoutineAdvisorResponseDTO> {
  const todayIso = getTodayIsoMadrid(new Date(), deps.timeZone);
  const dataset = deps.loadBaseDataset('day', todayIso);
  const cfg = deps.settings.getInternal();
  const fitnessCtx = { db: deps.db, sqlite: deps.sqlite, timeZone: deps.timeZone };
  const exercises = listExercises(fitnessCtx, false);
  const routines = listRoutines(fitnessCtx, false);

  const checkinStart = shiftDateIso(todayIso, -6);
  const activeDiscomforts = new Map<DiscomfortZoneId, DiscomfortSeverity>();
  for (const c of dataset.dailyCheckins) {
    if (c.dateIso < checkinStart || c.dateIso > todayIso) continue;
    const norm = normalizeDiscomfortMap(c.discomforts);
    for (const [z, sev] of Object.entries(norm) as Array<
      [DiscomfortZoneId, DiscomfortSeverity]
    >) {
      const prev = activeDiscomforts.get(z);
      if (!prev || sev > prev) activeDiscomforts.set(z, sev);
    }
  }

  const audit = computeSubgroupAndRoutineAudit({
    anchorDateIso: todayIso,
    exercises,
    routines,
    workouts: dataset.workouts.map((w) => ({
      id: w.id,
      dateIso: w.dateIso,
      routineId: w.routineId ?? null,
      routineName: w.routineName,
      durationMinutes: w.durationMinutes,
      activityKind:
        w.activityKind ??
        classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name),
      climbingRoutesCount: w.climbingRoutes?.length ?? 0,
      sets: w.sets.map((s) => ({
        exerciseId: s.exerciseId,
        exerciseName: s.exerciseName,
        muscleGroup: s.muscleGroup,
        secondaryMuscles: s.secondaryMuscles,
        primarySubgroups: s.primarySubgroups,
        secondarySubgroups: s.secondarySubgroups,
        isCompleted: s.isCompleted,
        setType: s.setType,
        weightKg: s.weightKg,
        reps: s.reps,
        rir: s.rir,
      })),
    })),
    activeDiscomforts,
    weeklyWorkoutGoal: cfg.fitnessWeeklyWorkoutGoal,
    preset: cfg.fitnessRoutineAuditPreset,
    ignoredSubgroups: cfg.fitnessAuditIgnoredSubgroups,
  });

  const targetBaseUrl = deps.resolveLlmBaseUrl(opts.server);
  const llmClient =
    targetBaseUrl === deps.resolveLlmBaseUrl()
      ? deps.llm
      : new LlmClient(() => targetBaseUrl, deps.fetchImpl);
  const model = opts.model?.trim() || cfg.coachModelSynth || cfg.coachModelSpecialist;

  return generateRoutineAdvisorPlan({
    llm: llmClient,
    model,
    audit,
    exercises,
    routines,
    activeDiscomforts,
    userGoal: opts.userGoal,
    locale: opts.locale ?? cfg.locale,
  });
}

export function getPreWorkoutBriefingAction(
  deps: CoachSessionActionsDeps,
  routineId?: number | null,
  sessionKind?: 'strength' | 'indoor_climbing',
  locale?: AppLocale
): CoachPreWorkoutBriefingDTO {
  const todayIso = getTodayIsoMadrid(new Date(), deps.timeZone);
  const dataset = deps.loadBaseDataset('day', todayIso);
  const cfg = deps.settings.getInternal();
  return buildPreWorkoutBriefing({
    sqlite: deps.sqlite,
    dataset: {
      todayIso,
      dailyLogs: dataset.dailyLogs,
      bodyMetrics: dataset.bodyMetrics,
      workouts: dataset.workouts,
      dailyCheckins: dataset.dailyCheckins,
      tagLabels: dataset.tagLabels,
      goals: dataset.goals,
      profile: dataset.profile,
    },
    routineId: routineId ?? null,
    sessionKind,
    routinePlan: {
      mode: cfg.fitnessRoutineRecommendationMode,
      sequence: cfg.fitnessRoutineSequence,
      skipPolicy: cfg.fitnessRoutineSequenceSkipPolicy,
    },
    model: cfg.coachModelSynth,
    timeZone: deps.timeZone,
    locale: locale ?? cfg.locale,
  });
}

export async function generatePreWorkoutBriefingAction(
  deps: CoachSessionActionsDeps,
  opts: {
    routineId?: number | null;
    sessionKind?: 'strength' | 'indoor_climbing';
    forceRefresh?: boolean;
    locale?: AppLocale;
  } = {}
): Promise<CoachPreWorkoutBriefingDTO> {
  const todayIso = getTodayIsoMadrid(new Date(), deps.timeZone);
  const dataset = deps.loadBaseDataset('day', todayIso);
  const cfg = deps.settings.getInternal();
  return generatePreWorkoutAdvice({
    sqlite: deps.sqlite,
    dataset: {
      todayIso,
      dailyLogs: dataset.dailyLogs,
      bodyMetrics: dataset.bodyMetrics,
      workouts: dataset.workouts,
      dailyCheckins: dataset.dailyCheckins,
      tagLabels: dataset.tagLabels,
      goals: dataset.goals,
      profile: dataset.profile,
    },
    llm: deps.llm,
    model: cfg.coachModelSynth,
    athleteName: cfg.username,
    routineId: opts.routineId ?? null,
    sessionKind: opts.sessionKind,
    routinePlan: {
      mode: cfg.fitnessRoutineRecommendationMode,
      sequence: cfg.fitnessRoutineSequence,
      skipPolicy: cfg.fitnessRoutineSequenceSkipPolicy,
    },
    forceRefresh: opts.forceRefresh,
    timeZone: deps.timeZone,
    locale: opts.locale ?? cfg.locale,
  });
}

export function getPostWorkoutDebriefAction(
  deps: CoachSessionActionsDeps,
  workoutId: number,
  locale?: AppLocale
): CoachPostWorkoutDebriefDTO | null {
  const row = deps.sqlite
    .prepare(`SELECT date_iso FROM fitness_workouts WHERE id = ?`)
    .get(workoutId) as { date_iso: string } | undefined;
  if (!row) return null;
  const dataset = deps.loadBaseDataset('day', row.date_iso);
  const cfg = deps.settings.getInternal();
  return buildPostWorkoutDebrief({
    sqlite: deps.sqlite,
    dataset: {
      todayIso: row.date_iso,
      dailyLogs: dataset.dailyLogs,
      bodyMetrics: dataset.bodyMetrics,
      workouts: dataset.workouts,
      dailyCheckins: dataset.dailyCheckins,
      tagLabels: dataset.tagLabels,
      goals: dataset.goals,
      profile: dataset.profile,
    },
    workoutId,
    model: cfg.coachModelSynth,
    timeZone: deps.timeZone,
    locale: locale ?? cfg.locale,
  });
}

export async function generatePostWorkoutDebriefAction(
  deps: CoachSessionActionsDeps,
  workoutId: number,
  opts: { forceRefresh?: boolean; locale?: AppLocale } = {}
): Promise<CoachPostWorkoutDebriefDTO | null> {
  const row = deps.sqlite
    .prepare(`SELECT date_iso FROM fitness_workouts WHERE id = ?`)
    .get(workoutId) as { date_iso: string } | undefined;
  if (!row) return null;
  const dataset = deps.loadBaseDataset('day', row.date_iso);
  const cfg = deps.settings.getInternal();
  return generatePostWorkoutDebrief({
    sqlite: deps.sqlite,
    dataset: {
      todayIso: row.date_iso,
      dailyLogs: dataset.dailyLogs,
      bodyMetrics: dataset.bodyMetrics,
      workouts: dataset.workouts,
      dailyCheckins: dataset.dailyCheckins,
      tagLabels: dataset.tagLabels,
      goals: dataset.goals,
      profile: dataset.profile,
    },
    llm: deps.llm,
    model: cfg.coachModelSynth,
    athleteName: cfg.username,
    workoutId,
    forceRefresh: opts.forceRefresh,
    timeZone: deps.timeZone,
    locale: opts.locale ?? cfg.locale,
  });
}

export async function runChatMessageStreamAction(
  deps: CoachSessionActionsDeps,
  threadId: number,
  content: string,
  onEvent: (event: CoachChatStreamEventDTO) => Promise<void> | void,
  signal?: AbortSignal,
  locale?: AppLocale
): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException('Chat cancelado', 'AbortError');
  }
  const threadDetail = getChatThreadDetail(deps.sqlite, threadId, null);
  if (!threadDetail) {
    throw new Error('Hilo de chat no encontrado');
  }
  const cfg = deps.settings.getInternal();
  const period: CoachPeriod = threadDetail.thread.contextPeriod ?? 'week';
  const rawRangeStart = threadDetail.thread.contextRangeStart ?? undefined;
  const {
    range,
    dailyLogs,
    bodyMetrics,
    workouts,
    climbingHistory,
    dailyCheckins,
    tagLabels,
    goals,
    profile,
  } = deps.loadBaseDataset(period, rawRangeStart);
  const musicByDate = await deps.loadMusicFeatureMapSafe(dailyLogs, workouts);
  const fitnessCtx = { db: deps.db, sqlite: deps.sqlite, timeZone: deps.timeZone };
  const routines = listRoutines(fitnessCtx, false);
  const analytics = buildCoachPresetsAnalytics({
    period,
    rangeStart: range.rangeStart,
    window: '30d',
    dailyLogs,
    bodyMetrics,
    workouts,
    climbingHistory,
    dailyCheckins,
    musicByDate,
    tagLabels,
    exercises: listExercises(fitnessCtx, false),
    routines,
    weeklyWorkoutGoal: cfg.fitnessWeeklyWorkoutGoal,
    routineAuditPreset: cfg.fitnessRoutineAuditPreset,
    ignoredSubgroups: cfg.fitnessAuditIgnoredSubgroups,
    goals,
    profile,
    timeZone: deps.timeZone,
    todayIso: getTodayIsoMadrid(new Date(), deps.timeZone),
    locale: locale ?? cfg.locale,
  });
  const dayMap = buildDayFeatureMap({
    dailyLogs,
    workouts,
    dailyCheckins,
    musicByDate,
    startIso: shiftDateIso(range.rangeEnd, -179),
    endIso: range.rangeEnd,
    timeZone: deps.timeZone,
    sleepGoalMinutes: goals.sleepMinutes,
  });
  const memory = new EpisodeMemoryService(
    deps.sqlite,
    deps.llm,
    () => cfg.coachModelEmbedding
  );

  await sendChatMessageStream({
    sqlite: deps.sqlite,
    threadId,
    userContent: content,
    model: cfg.coachModelSynth,
    maxToolRounds: cfg.coachMaxToolRounds,
    athleteName: cfg.username,
    rangeEnd: range.rangeEnd,
    analytics,
    dayMap,
    dailyLogs,
    bodyMetrics,
    workouts,
    routines,
    tagLabels,
    musicByDate,
    goals,
    llm: deps.llm,
    memory,
    onEvent,
    signal,
    hasBiometrics: dailyLogs.length > 0,
    locale: locale ?? cfg.locale,
  });
}
