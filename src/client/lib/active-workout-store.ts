import { useEffect, useState, useSyncExternalStore } from 'react';
import { normalizeClimbingColors } from '../../shared/climbing.js';
import { mergeLiveWorkoutDrafts } from '../../shared/live-workout.js';
import type {
  CoachPreWorkoutLlmAdviceDTO,
  CoachReadinessTrafficLight,
  ExerciseEquipment,
  LiveWorkoutStateDTO,
  WorkoutPerceivedDifficulty,
} from '../../shared/types.js';
import type {
  ActiveWorkoutDraft,
  DraftClimbingPlan,
  DraftSuggestedTarget,
  DraftTacticalBriefing,
} from './active-workout.js';
import { ApiError, apiFetch, isOfflineOrTransientNetworkError } from './api.js';
import { makeUid, makeWorkoutRequestId } from './fitness-constants.js';

export const ACTIVE_DRAFT_KEY = 'petao:active-workout-draft:v1';
export const ACTIVE_SYNC_META_KEY = 'petao:active-workout-sync-meta:v1';

interface PersistedLiveSyncMeta {
  lastKnownRevision: number;
  pendingPushDirty: boolean;
  pendingForceReplace: boolean;
  pendingClearAtMs: number | null;
  pendingClearClientRequestId?: string | null;
}

const VALID_DIFFICULTIES = new Set<string>(['easy', 'just_right', 'hard', 'max_effort']);

export function parseDraftClimbingPlan(raw: unknown): DraftClimbingPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const action = obj.progressionAction;
  if (action !== 'push' && action !== 'hold' && action !== 'deload' && action !== 'new') {
    return null;
  }
  if (
    typeof obj.recommendedMinRoutes !== 'number' ||
    typeof obj.recommendedMaxRoutes !== 'number' ||
    typeof obj.recommendedMaxAttempts !== 'number' ||
    typeof obj.climbingMusclesFreshnessPct !== 'number' ||
    typeof obj.targetSummary !== 'string' ||
    typeof obj.guidance !== 'string'
  ) {
    return null;
  }
  return {
    progressionAction: action,
    recommendedMinRoutes: obj.recommendedMinRoutes,
    recommendedMaxRoutes: obj.recommendedMaxRoutes,
    warmupColors: normalizeClimbingColors(obj.warmupColors as string[]),
    workingColors: normalizeClimbingColors(obj.workingColors as string[]),
    projectColors: normalizeClimbingColors(obj.projectColors as string[]),
    recommendedMaxAttempts: obj.recommendedMaxAttempts,
    climbingMusclesFreshnessPct: obj.climbingMusclesFreshnessPct,
    targetSummary: obj.targetSummary,
    guidance: obj.guidance,
  };
}

export function parseDraftTacticalBriefing(raw: unknown): DraftTacticalBriefing | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const light = obj.trafficLight;
  if (light !== 'green' && light !== 'amber' && light !== 'red') return null;
  if (typeof obj.trafficReason !== 'string') return null;
  let llmAdvice: CoachPreWorkoutLlmAdviceDTO | null = null;
  if (obj.llmAdvice && typeof obj.llmAdvice === 'object') {
    const adv = obj.llmAdvice as Record<string, unknown>;
    if (typeof adv.headline === 'string' && typeof adv.strategySummary === 'string') {
      llmAdvice = {
        headline: adv.headline,
        strategySummary: adv.strategySummary,
        warnings: Array.isArray(adv.warnings)
          ? adv.warnings.filter((w): w is string => typeof w === 'string')
          : [],
        adjustments: Array.isArray(adv.adjustments)
          ? adv.adjustments.filter((a): a is string => typeof a === 'string')
          : [],
      };
    }
  }
  return {
    trafficLight: light as CoachReadinessTrafficLight,
    trafficReason: obj.trafficReason,
    llmAdvice,
  };
}

function getStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadDraft(): ActiveWorkoutDraft | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACTIVE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveWorkoutDraft;
    if (!parsed || typeof parsed.name !== 'string' || !Array.isArray(parsed.blocks)) {
      return null;
    }
    const rawDiff = (parsed as { perceivedDifficulty?: unknown }).perceivedDifficulty;
    const perceivedDifficulty: WorkoutPerceivedDifficulty | null =
      typeof rawDiff === 'string' && VALID_DIFFICULTIES.has(rawDiff)
        ? (rawDiff as WorkoutPerceivedDifficulty)
        : null;
    const rawDeleted = (parsed as { deletedItemUids?: unknown }).deletedItemUids;
    const deletedItemUids = Array.isArray(rawDeleted)
      ? rawDeleted.filter((u): u is string => typeof u === 'string' && u.length > 0).slice(-200)
      : undefined;

    return {
      ...parsed,
      clientRequestId:
        typeof parsed.clientRequestId === 'string' && parsed.clientRequestId.trim().length >= 8
          ? parsed.clientRequestId.trim()
          : makeWorkoutRequestId(),
      sessionKind: parsed.sessionKind === 'indoor_climbing' ? 'indoor_climbing' : 'strength',
      editingWorkoutId:
        typeof parsed.editingWorkoutId === 'number' ? parsed.editingWorkoutId : null,
      manualDurationInput:
        typeof parsed.manualDurationInput === 'string' ? parsed.manualDurationInput : '',
      perceivedDifficulty,
      alreadySyncedToHevy: Boolean((parsed as { alreadySyncedToHevy?: unknown }).alreadySyncedToHevy),
      preWorkout: Boolean((parsed as { preWorkout?: unknown }).preWorkout),
      recordItemTimestamps:
        typeof (parsed as { recordItemTimestamps?: unknown }).recordItemTimestamps === 'boolean'
          ? (parsed as { recordItemTimestamps: boolean }).recordItemTimestamps
          : undefined,
      restAlertSec:
        typeof (parsed as { restAlertSec?: unknown }).restAlertSec === 'number' &&
        Number.isFinite((parsed as { restAlertSec: number }).restAlertSec)
          ? Math.max(0, Math.min(900, Math.round((parsed as { restAlertSec: number }).restAlertSec)))
          : undefined,
      metaUpdatedAtMs:
        typeof (parsed as { metaUpdatedAtMs?: unknown }).metaUpdatedAtMs === 'number'
          ? (parsed as { metaUpdatedAtMs: number }).metaUpdatedAtMs
          : undefined,
      deletedItemUids: deletedItemUids && deletedItemUids.length > 0 ? deletedItemUids : undefined,
      blocks: parsed.blocks.map((b) => {
        const rawTarget = (b as { suggestedTarget?: unknown }).suggestedTarget;
        const suggestedTarget: DraftSuggestedTarget | null =
          rawTarget &&
          typeof rawTarget === 'object' &&
          typeof (rawTarget as { progressionAction?: unknown }).progressionAction === 'string' &&
          typeof (rawTarget as { rationale?: unknown }).rationale === 'string'
            ? {
                recommendedWeightKg:
                  typeof (rawTarget as { recommendedWeightKg?: unknown }).recommendedWeightKg ===
                  'number'
                    ? (rawTarget as { recommendedWeightKg: number }).recommendedWeightKg
                    : null,
                recommendedReps:
                  typeof (rawTarget as { recommendedReps?: unknown }).recommendedReps === 'number'
                    ? (rawTarget as { recommendedReps: number }).recommendedReps
                    : null,
                recommendedRir:
                  typeof (rawTarget as { recommendedRir?: unknown }).recommendedRir === 'number'
                    ? (rawTarget as { recommendedRir: number }).recommendedRir
                    : null,
                progressionAction: (rawTarget as DraftSuggestedTarget).progressionAction,
                rationale: (rawTarget as { rationale: string }).rationale,
                lastEquipment:
                  typeof (rawTarget as { lastEquipment?: unknown }).lastEquipment === 'string'
                    ? (rawTarget as { lastEquipment: ExerciseEquipment }).lastEquipment
                    : null,
              }
            : null;
        return {
          exerciseId: b.exerciseId,
          equipment: (b as { equipment?: ExerciseEquipment | null }).equipment ?? null,
          targetHint: b.targetHint ?? null,
          defaultReps:
            typeof (b as { defaultReps?: unknown }).defaultReps === 'number'
              ? (b as { defaultReps: number }).defaultReps
              : null,
          routineItemNotes:
            typeof (b as { routineItemNotes?: unknown }).routineItemNotes === 'string'
              ? (b as { routineItemNotes: string }).routineItemNotes
              : null,
          blockNote:
            typeof (b as { blockNote?: unknown }).blockNote === 'string'
              ? (b as { blockNote: string }).blockNote
              : undefined,
          updatedAtMs:
            typeof (b as { updatedAtMs?: unknown }).updatedAtMs === 'number'
              ? (b as { updatedAtMs: number }).updatedAtMs
              : undefined,
          suggestedTarget,
          sets: Array.isArray(b.sets)
            ? b.sets.map((row) => ({
                ...row,
                loadLabel:
                  typeof (row as { loadLabel?: unknown }).loadLabel === 'string'
                    ? (row as { loadLabel: string }).loadLabel
                    : null,
                completedAt:
                  typeof (row as { completedAt?: unknown }).completedAt === 'number'
                    ? (row as { completedAt: number }).completedAt
                    : null,
                updatedAtMs:
                  typeof (row as { updatedAtMs?: unknown }).updatedAtMs === 'number'
                    ? (row as { updatedAtMs: number }).updatedAtMs
                    : undefined,
              }))
            : [],
        };
      }),
      climbingRoutes: Array.isArray(parsed.climbingRoutes)
        ? parsed.climbingRoutes.map((r) => ({
            uid: typeof r.uid === 'string' ? r.uid : makeUid(),
            colors: normalizeClimbingColors(r.colors),
            manualGradeInput: typeof r.manualGradeInput === 'string' ? r.manualGradeInput : '',
            attempts: typeof r.attempts === 'number' && r.attempts >= 1 ? r.attempts : 1,
            isCompleted: r.isCompleted !== false,
            completedAt:
              typeof (r as { completedAt?: unknown }).completedAt === 'number'
                ? (r as { completedAt: number }).completedAt
                : null,
            notes: typeof r.notes === 'string' ? r.notes : '',
            updatedAtMs:
              typeof (r as { updatedAtMs?: unknown }).updatedAtMs === 'number'
                ? (r as { updatedAtMs: number }).updatedAtMs
                : undefined,
          }))
        : [],
      climbingPlan: parseDraftClimbingPlan((parsed as { climbingPlan?: unknown }).climbingPlan),
      tacticalBriefing: parseDraftTacticalBriefing(
        (parsed as { tacticalBriefing?: unknown }).tacticalBriefing
      ),
    };
  } catch {
    return null;
  }
}

export function saveDraft(draft: ActiveWorkoutDraft | null): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (!draft) {
      storage.removeItem(ACTIVE_DRAFT_KEY);
    } else {
      storage.setItem(ACTIVE_DRAFT_KEY, JSON.stringify(draft));
    }
  } catch {
    // Ignorar errores de cuota o modo privado
  }
}

type DraftListener = () => void;

const listeners = new Set<DraftListener>();
let initialized = false;
let currentDraft: ActiveWorkoutDraft | null = null;

function loadSyncMeta(): PersistedLiveSyncMeta {
  const storage = getStorage();
  if (!storage) {
    return {
      lastKnownRevision: 0,
      pendingPushDirty: false,
      pendingForceReplace: false,
      pendingClearAtMs: null,
    };
  }
  try {
    const raw = storage.getItem(ACTIVE_SYNC_META_KEY);
    if (!raw) {
      return {
        lastKnownRevision: 0,
        pendingPushDirty: false,
        pendingForceReplace: false,
        pendingClearAtMs: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedLiveSyncMeta>;
    return {
      lastKnownRevision:
        typeof parsed.lastKnownRevision === 'number' && Number.isFinite(parsed.lastKnownRevision)
          ? Math.max(0, Math.floor(parsed.lastKnownRevision))
          : 0,
      pendingPushDirty: Boolean(parsed.pendingPushDirty),
      pendingForceReplace: Boolean(parsed.pendingForceReplace),
      pendingClearAtMs:
        typeof parsed.pendingClearAtMs === 'number' && Number.isFinite(parsed.pendingClearAtMs)
          ? parsed.pendingClearAtMs
          : null,
      pendingClearClientRequestId:
        typeof parsed.pendingClearClientRequestId === 'string' &&
        parsed.pendingClearClientRequestId.trim().length > 0
          ? parsed.pendingClearClientRequestId.trim()
          : null,
    };
  } catch {
    return {
      lastKnownRevision: 0,
      pendingPushDirty: false,
      pendingForceReplace: false,
      pendingClearAtMs: null,
    };
  }
}

function saveSyncMeta(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const meta: PersistedLiveSyncMeta = {
      lastKnownRevision,
      pendingPushDirty,
      pendingForceReplace,
      pendingClearAtMs,
      pendingClearClientRequestId,
    };
    storage.setItem(ACTIVE_SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignorar errores de cuota o modo privado
  }
}

function computeDraftMaxTimestampMs(draft: ActiveWorkoutDraft): number {
  let maxTs = Math.max(draft.metaUpdatedAtMs ?? 0, draft.startedAt * 1000);
  for (const b of draft.blocks) {
    if (typeof b.updatedAtMs === 'number' && b.updatedAtMs > maxTs) maxTs = b.updatedAtMs;
    for (const s of b.sets) {
      if (typeof s.updatedAtMs === 'number' && s.updatedAtMs > maxTs) maxTs = s.updatedAtMs;
      if (typeof s.completedAt === 'number' && s.completedAt * 1000 > maxTs) {
        maxTs = s.completedAt * 1000;
      }
    }
  }
  for (const r of draft.climbingRoutes ?? []) {
    if (typeof r.updatedAtMs === 'number' && r.updatedAtMs > maxTs) maxTs = r.updatedAtMs;
    if (typeof r.completedAt === 'number' && r.completedAt * 1000 > maxTs) {
      maxTs = r.completedAt * 1000;
    }
  }
  return maxTs;
}

// Live sync state (PWA <-> /api/v1/live-workout <-> Wear OS)
let liveSyncEnabled = false;
let lastKnownRevision = 0;
let localMutationEpoch = 0;
let pushTimerId: number | null = null;
let pushInFlight = false;
let pullInFlight = false;
let pendingForceReplace = false;
let pendingPushDirty = false;
let pendingClearAtMs: number | null = null;
let pendingClearClientRequestId: string | null = null;

function ensureInitialized(): void {
  if (initialized) return;
  initialized = true;
  currentDraft = loadDraft();
  const meta = loadSyncMeta();
  lastKnownRevision = meta.lastKnownRevision;
  pendingPushDirty = meta.pendingPushDirty;
  pendingForceReplace = meta.pendingForceReplace;
  pendingClearAtMs = meta.pendingClearAtMs;
  pendingClearClientRequestId = meta.pendingClearClientRequestId ?? null;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function areDraftSetsEqual(
  a: ActiveWorkoutDraft['blocks'][number]['sets'][number],
  b: ActiveWorkoutDraft['blocks'][number]['sets'][number]
): boolean {
  return (
    a.uid === b.uid &&
    a.setType === b.setType &&
    a.weightInput === b.weightInput &&
    a.repsInput === b.repsInput &&
    a.rirInput === b.rirInput &&
    (a.loadLabel ?? null) === (b.loadLabel ?? null) &&
    a.isCompleted === b.isCompleted &&
    (a.completedAt ?? null) === (b.completedAt ?? null)
  );
}

function areDraftRoutesEqual(
  a: NonNullable<ActiveWorkoutDraft['climbingRoutes']>[number],
  b: NonNullable<ActiveWorkoutDraft['climbingRoutes']>[number]
): boolean {
  if (
    a.uid !== b.uid ||
    a.manualGradeInput !== b.manualGradeInput ||
    a.attempts !== b.attempts ||
    a.isCompleted !== b.isCompleted ||
    (a.completedAt ?? null) !== (b.completedAt ?? null) ||
    a.notes !== b.notes ||
    a.colors.length !== b.colors.length
  ) {
    return false;
  }
  for (let i = 0; i < a.colors.length; i++) {
    if (a.colors[i] !== b.colors[i]) return false;
  }
  return true;
}

export function stampDraftChanges(
  prev: ActiveWorkoutDraft | null,
  next: ActiveWorkoutDraft,
  nowMs: number
): { draft: ActiveWorkoutDraft; immediate: boolean; forceReplace: boolean } {
  const isSameSession =
    Boolean(prev) &&
    prev!.editingWorkoutId == null &&
    next.editingWorkoutId == null &&
    Boolean(prev!.clientRequestId) &&
    prev!.clientRequestId === next.clientRequestId &&
    (prev!.sessionKind ?? 'strength') === (next.sessionKind ?? 'strength');

  if (!isSameSession) {
    return {
      draft: {
        ...next,
        metaUpdatedAtMs: next.metaUpdatedAtMs ?? nowMs,
        blocks: next.blocks.map((b) => ({
          ...b,
          updatedAtMs: b.updatedAtMs ?? nowMs,
          sets: b.sets.map((s) => ({ ...s, updatedAtMs: s.updatedAtMs ?? nowMs })),
        })),
        climbingRoutes: (next.climbingRoutes ?? []).map((r) => ({
          ...r,
          updatedAtMs: r.updatedAtMs ?? nowMs,
        })),
      },
      immediate: true,
      forceReplace: true,
    };
  }

  const prevSetByUid = new Map<string, ActiveWorkoutDraft['blocks'][number]['sets'][number]>();
  for (const b of prev!.blocks) {
    for (const s of b.sets) {
      prevSetByUid.set(s.uid, s);
    }
  }
  const prevRouteByUid = new Map<string, NonNullable<ActiveWorkoutDraft['climbingRoutes']>[number]>();
  for (const r of prev!.climbingRoutes ?? []) {
    prevRouteByUid.set(r.uid, r);
  }

  let immediate = false;
  let anyBlockChanged = prev!.blocks.length !== next.blocks.length;
  const nextSetUids = new Set<string>();
  const nextBlocks = next.blocks.map((b, bi) => {
    const prevBlock = prev!.blocks[bi]?.exerciseId === b.exerciseId ? prev!.blocks[bi] : undefined;
    const blockMetaChanged =
      !prevBlock ||
      prevBlock.equipment !== b.equipment ||
      (prevBlock.blockNote ?? '') !== (b.blockNote ?? '') ||
      (prevBlock.routineItemNotes ?? null) !== (b.routineItemNotes ?? null) ||
      prevBlock.targetHint !== b.targetHint ||
      (prevBlock.defaultReps ?? null) !== (b.defaultReps ?? null) ||
      (prevBlock.suggestedTarget ?? null) !== (b.suggestedTarget ?? null);

    let anySetChanged = !prevBlock || prevBlock.sets.length !== b.sets.length;
    const sets = b.sets.map((s) => {
      nextSetUids.add(s.uid);
      const prevSet = prevSetByUid.get(s.uid);
      const changed = !prevSet || !areDraftSetsEqual(prevSet, s);
      if (changed) {
        anySetChanged = true;
        if (!prevSet || prevSet.isCompleted !== s.isCompleted) {
          immediate = true;
        }
        return { ...s, updatedAtMs: nowMs };
      }
      return prevSet;
    });

    if (!blockMetaChanged && !anySetChanged && prevBlock) {
      return prevBlock;
    }
    anyBlockChanged = true;
    return {
      ...b,
      updatedAtMs: blockMetaChanged ? nowMs : (b.updatedAtMs ?? nowMs),
      sets,
    };
  });

  const nextRouteUids = new Set<string>();
  let anyRouteChanged = (prev!.climbingRoutes ?? []).length !== (next.climbingRoutes ?? []).length;
  const nextRoutes = (next.climbingRoutes ?? []).map((r) => {
    nextRouteUids.add(r.uid);
    const prevRoute = prevRouteByUid.get(r.uid);
    const changed = !prevRoute || !areDraftRoutesEqual(prevRoute, r);
    if (changed) {
      anyRouteChanged = true;
      if (!prevRoute || prevRoute.isCompleted !== r.isCompleted) {
        immediate = true;
      }
      return { ...r, updatedAtMs: nowMs };
    }
    return prevRoute;
  });

  const deletedList = [...(prev!.deletedItemUids ?? []), ...(next.deletedItemUids ?? [])];
  const deletedSet = new Set(deletedList);
  for (const uid of prevSetByUid.keys()) {
    if (!nextSetUids.has(uid) && !deletedSet.has(uid)) {
      deletedSet.add(uid);
      deletedList.push(uid);
      immediate = true;
    }
  }
  for (const uid of prevRouteByUid.keys()) {
    if (!nextRouteUids.has(uid) && !deletedSet.has(uid)) {
      deletedSet.add(uid);
      deletedList.push(uid);
      immediate = true;
    }
  }

  const restAlertChanged = (prev!.restAlertSec ?? null) !== (next.restAlertSec ?? null);
  if (restAlertChanged) {
    immediate = true;
  }

  const metaChanged =
    prev!.name !== next.name ||
    prev!.dateIso !== next.dateIso ||
    prev!.notes !== next.notes ||
    (prev!.perceivedDifficulty ?? null) !== (next.perceivedDifficulty ?? null) ||
    prev!.preWorkout !== next.preWorkout ||
    (prev!.recordItemTimestamps ?? true) !== (next.recordItemTimestamps ?? true) ||
    (prev!.manualDurationInput ?? '') !== (next.manualDurationInput ?? '') ||
    restAlertChanged;

  return {
    draft: {
      ...next,
      metaUpdatedAtMs: metaChanged ? nowMs : (next.metaUpdatedAtMs ?? nowMs),
      deletedItemUids: deletedList.length > 0 ? deletedList.slice(-200) : undefined,
      blocks: anyBlockChanged ? nextBlocks : prev!.blocks,
      climbingRoutes: anyRouteChanged ? nextRoutes : (prev!.climbingRoutes ?? []),
    },
    immediate,
    forceReplace: false,
  };
}

async function flushLiveSyncPush(): Promise<void> {
  if (!liveSyncEnabled || pushInFlight || !pendingPushDirty) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (currentDraft?.editingWorkoutId != null) {
    pendingPushDirty = false;
    saveSyncMeta();
    return;
  }

  pushInFlight = true;
  const forceReplace = pendingForceReplace;
  pendingForceReplace = false;
  pendingPushDirty = false;
  pendingClearAtMs = null;
  pendingClearClientRequestId = null;
  const snapshot = currentDraft;
  let retryAfterError = false;

  try {
    const res = await apiFetch<LiveWorkoutStateDTO>('/api/v1/live-workout', {
      method: 'PUT',
      body: JSON.stringify({
        baseRevision: lastKnownRevision,
        source: 'web',
        forceReplace,
        ...(snapshot === null && pendingClearClientRequestId
          ? { expectedClientRequestId: pendingClearClientRequestId }
          : {}),
        draft: snapshot,
      }),
      timeoutMs: 6000,
    });
    lastKnownRevision = Math.max(lastKnownRevision, res.revision);
    if (snapshot === null && !pendingPushDirty) {
      pendingClearAtMs = null;
      pendingClearClientRequestId = null;
    }
    saveSyncMeta();
    if (!pendingPushDirty && res.draft && currentDraft?.editingWorkoutId == null) {
      if (
        !currentDraft ||
        (currentDraft.clientRequestId === res.draft.clientRequestId &&
          JSON.stringify(currentDraft) !== JSON.stringify(res.draft))
      ) {
        currentDraft = res.draft;
        saveDraft(res.draft);
        notifyListeners();
      }
    }
  } catch (err) {
    console.warn('[LiveWorkout] Error sincronizando borrador:', err);
    if (err instanceof ApiError && err.status === 400) {
      // Error de validación determinista: no reintentar en bucle infinito silencioso
      retryAfterError = true;
    } else if (
      isOfflineOrTransientNetworkError(err) ||
      (err instanceof ApiError && err.status >= 500) ||
      !(err instanceof ApiError)
    ) {
      // Offline o fallo transitorio: reintentará en el siguiente evento online/intervalo
      pendingPushDirty = true;
      pendingForceReplace = pendingForceReplace || forceReplace;
      retryAfterError = true;
    } else {
      // 401/403/etc.: reintentará en próximo evento o poll cuando se recupere la sesión
      pendingPushDirty = true;
      pendingForceReplace = pendingForceReplace || forceReplace;
      retryAfterError = true;
    }
    saveSyncMeta();
  } finally {
    pushInFlight = false;
    if (!retryAfterError && pendingPushDirty && liveSyncEnabled) {
      scheduleLiveSyncPush(false, pendingForceReplace);
    }
  }
}

function scheduleLiveSyncPush(immediate: boolean, forceReplace: boolean): void {
  pendingPushDirty = true;
  if (forceReplace) pendingForceReplace = true;
  saveSyncMeta();
  if (!liveSyncEnabled || typeof window === 'undefined') return;

  if (pushTimerId !== null) {
    window.clearTimeout(pushTimerId);
    pushTimerId = null;
  }

  if (immediate) {
    void flushLiveSyncPush();
  } else {
    pushTimerId = window.setTimeout(() => {
      pushTimerId = null;
      void flushLiveSyncPush();
    }, 350);
  }
}

export async function pullLiveWorkoutState(): Promise<void> {
  if (!liveSyncEnabled || pullInFlight || pushInFlight) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (currentDraft?.editingWorkoutId != null) return;

  if (pendingPushDirty) {
    await flushLiveSyncPush();
    if (pendingPushDirty) return;
  }

  pullInFlight = true;
  const prevKnownRevision = lastKnownRevision;
  const startEpoch = localMutationEpoch;
  try {
    const res = await apiFetch<LiveWorkoutStateDTO>(
      `/api/v1/live-workout?sinceRevision=${lastKnownRevision}`,
      { timeoutMs: 6000 }
    );
    if (res.unchanged) return;
    lastKnownRevision = Math.max(lastKnownRevision, res.revision);
    saveSyncMeta();

    // Si el usuario editó o arrancó un push mientras llegaba el pull, no pisar trabajo local
    if (pushInFlight || pendingPushDirty || localMutationEpoch !== startEpoch) {
      if (
        currentDraft &&
        res.draft &&
        currentDraft.clientRequestId === res.draft.clientRequestId
      ) {
        const merged = mergeLiveWorkoutDrafts(res.draft, currentDraft);
        currentDraft = merged;
        saveDraft(merged);
        notifyListeners();
      }
      return;
    }

    if (res.draft === null) {
      if (currentDraft !== null && currentDraft.editingWorkoutId == null && res.revision > 0) {
        const localTsMs = computeDraftMaxTimestampMs(currentDraft);
        const serverTsMs = (res.updatedAt ?? 0) * 1000;
        if (prevKnownRevision === 0 && localTsMs > serverTsMs) {
          scheduleLiveSyncPush(true, true);
          return;
        }
        currentDraft = null;
        pendingClearAtMs = null;
        pendingClearClientRequestId = null;
        saveSyncMeta();
        saveDraft(null);
        notifyListeners();
      }
      return;
    }

    // Evitar resucitar un borrador antiguo del servidor si el usuario ya cerró/encoló la sesión offline
    if (currentDraft === null && pendingClearAtMs !== null) {
      const matchesCleared =
        !pendingClearClientRequestId || res.draft.clientRequestId === pendingClearClientRequestId;
      const serverTsMs = (res.updatedAt ?? 0) * 1000;
      if (matchesCleared && serverTsMs <= pendingClearAtMs) {
        scheduleLiveSyncPush(true, true);
        return;
      }
      pendingClearAtMs = null;
      pendingClearClientRequestId = null;
      saveSyncMeta();
    }

    // Si ambos borradores corresponden a la misma sesión (p. ej. tras recargar PWA después de trabajar offline),
    // fusionar siempre en lugar de sobrescribir destructivamente las series/rutas locales.
    if (
      currentDraft !== null &&
      currentDraft.editingWorkoutId == null &&
      currentDraft.clientRequestId &&
      currentDraft.clientRequestId === res.draft.clientRequestId
    ) {
      const merged = mergeLiveWorkoutDrafts(res.draft, currentDraft);
      const mergedJson = JSON.stringify(merged);
      if (mergedJson !== JSON.stringify(currentDraft)) {
        currentDraft = merged;
        saveDraft(merged);
        notifyListeners();
      }
      if (mergedJson !== JSON.stringify(res.draft)) {
        scheduleLiveSyncPush(false, false);
      }
      return;
    }

    if (JSON.stringify(currentDraft) !== JSON.stringify(res.draft)) {
      currentDraft = res.draft;
      saveDraft(res.draft);
      notifyListeners();
    }
  } catch {
    // Silencioso en offline o sin cookie válida
  } finally {
    pullInFlight = false;
  }
}

/**
 * Activa la sincronización en segundo plano del borrador activo con `/api/v1/live-workout`.
 * Devuelve la función de limpieza para desmontar listeners e intervalos.
 */
export function initLiveWorkoutBackgroundSync(): () => void {
  if (typeof window === 'undefined') return () => {};
  ensureInitialized();
  liveSyncEnabled = true;

  void pullLiveWorkoutState();

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      void pullLiveWorkoutState();
    }
  };
  const onOnline = () => {
    void pullLiveWorkoutState();
  };

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onOnline);
  const intervalId = window.setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (
      pendingPushDirty ||
      currentDraft ||
      window.location.pathname === '/' ||
      window.location.pathname === '/routines'
    ) {
      void pullLiveWorkoutState();
    }
  }, 6000);

  return () => {
    liveSyncEnabled = false;
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', onOnline);
    window.clearInterval(intervalId);
    if (pushTimerId !== null) {
      window.clearTimeout(pushTimerId);
      pushTimerId = null;
    }
  };
}

export function getActiveWorkoutDraft(): ActiveWorkoutDraft | null {
  ensureInitialized();
  return currentDraft;
}

/**
 * Actualiza el borrador activo y lo persiste de forma síncrona antes de notificar,
 * evitando condiciones de carrera al navegar entre rutas justo tras iniciar una sesión.
 */
export function setActiveWorkoutDraft(
  next: ActiveWorkoutDraft | null,
  options?: { fromRemote?: boolean; forceReplace?: boolean }
): void {
  ensureInitialized();
  const prev = currentDraft;

  if (options?.fromRemote) {
    currentDraft = next;
    saveDraft(next);
    notifyListeners();
    return;
  }

  if (next === null) {
    localMutationEpoch += 1;
    const shouldSyncClear = prev !== null && prev.editingWorkoutId == null;
    currentDraft = null;
    saveDraft(null);
    if (shouldSyncClear) {
      pendingClearAtMs = Date.now();
      pendingClearClientRequestId = prev.clientRequestId ?? null;
      saveSyncMeta();
    }
    notifyListeners();
    if (shouldSyncClear) {
      scheduleLiveSyncPush(true, true);
    }
    return;
  }

  localMutationEpoch += 1;
  pendingClearAtMs = null;
  pendingClearClientRequestId = null;
  const stamped = stampDraftChanges(prev, next, Date.now());
  currentDraft = stamped.draft;
  saveDraft(stamped.draft);
  saveSyncMeta();
  notifyListeners();

  if (stamped.draft.editingWorkoutId == null) {
    scheduleLiveSyncPush(stamped.immediate, Boolean(options?.forceReplace || stamped.forceReplace));
  }
}

export function subscribeActiveWorkoutDraft(listener: DraftListener): () => void {
  ensureInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetActiveWorkoutDraftStoreForTests(): void {
  initialized = false;
  currentDraft = null;
  liveSyncEnabled = false;
  lastKnownRevision = 0;
  localMutationEpoch = 0;
  pushInFlight = false;
  pullInFlight = false;
  pendingForceReplace = false;
  pendingPushDirty = false;
  pendingClearAtMs = null;
  pendingClearClientRequestId = null;
  if (pushTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(pushTimerId);
  }
  pushTimerId = null;
  listeners.clear();
}

export function useActiveWorkoutDraft(): [
  ActiveWorkoutDraft | null,
  (next: ActiveWorkoutDraft | null) => void,
] {
  const draft = useSyncExternalStore(
    subscribeActiveWorkoutDraft,
    getActiveWorkoutDraft,
    () => null
  );
  return [draft, setActiveWorkoutDraft];
}

export interface ActiveWorkoutSummary {
  name: string;
  sessionKind: 'strength' | 'indoor_climbing';
}

let cachedSummary: ActiveWorkoutSummary | null = null;

function getActiveWorkoutSummarySnapshot(): ActiveWorkoutSummary | null {
  ensureInitialized();
  if (!currentDraft) {
    cachedSummary = null;
    return null;
  }
  const kind = currentDraft.sessionKind === 'indoor_climbing' ? 'indoor_climbing' : 'strength';
  if (
    cachedSummary &&
    cachedSummary.name === currentDraft.name &&
    cachedSummary.sessionKind === kind
  ) {
    return cachedSummary;
  }
  cachedSummary = { name: currentDraft.name, sessionKind: kind };
  return cachedSummary;
}

export function useActiveWorkoutSummary(): ActiveWorkoutSummary | null {
  return useSyncExternalStore(
    subscribeActiveWorkoutDraft,
    getActiveWorkoutSummarySnapshot,
    () => null
  );
}

// Single ref-counted 1Hz shared clock across all live workout components
const sharedClockListeners = new Set<() => void>();
let sharedClockIntervalId: number | null = null;
let sharedClockNowSec = Math.floor(Date.now() / 1000);

function subscribeSharedClock(listener: () => void): () => void {
  sharedClockListeners.add(listener);
  if (sharedClockIntervalId === null && typeof window !== 'undefined') {
    sharedClockNowSec = Math.floor(Date.now() / 1000);
    sharedClockIntervalId = window.setInterval(() => {
      sharedClockNowSec = Math.floor(Date.now() / 1000);
      for (const fn of sharedClockListeners) fn();
    }, 1000);
  }
  return () => {
    sharedClockListeners.delete(listener);
    if (sharedClockListeners.size === 0 && sharedClockIntervalId !== null && typeof window !== 'undefined') {
      window.clearInterval(sharedClockIntervalId);
      sharedClockIntervalId = null;
    }
  };
}

export function useSharedClockSec(enabled: boolean): number {
  return useSyncExternalStore(
    enabled ? subscribeSharedClock : () => () => {},
    () => (enabled ? sharedClockNowSec : Math.floor(Date.now() / 1000)),
    () => 0
  );
}

export function getActiveSharedClockListenerCount(): number {
  return sharedClockListeners.size;
}

export function useActiveWorkoutClock(enabled: boolean): number {
  return useSharedClockSec(enabled);
}
