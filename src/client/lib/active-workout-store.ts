import { useSyncExternalStore } from 'react';
import { mergeLiveWorkoutDrafts } from '../../shared/live-workout.js';
import type { LiveWorkoutStateDTO } from '../../shared/types.js';
import type { ActiveWorkoutDraft } from './active-workout.js';
import { ApiError, apiFetch, isOfflineOrTransientNetworkError } from './api.js';
import {
  ACTIVE_DRAFT_KEY,
  ACTIVE_SYNC_META_KEY,
  computeDraftMaxTimestampMs,
  loadDraft,
  loadSyncMeta,
  parseDraftClimbingPlan,
  parseDraftTacticalBriefing,
  saveDraft,
  saveSyncMetaToStorage,
  stampDraftChanges,
} from './active-workout-store/storage-and-diff.js';
import {
  getActiveSharedClockListenerCount,
  useActiveWorkoutClock,
  useSharedClockSec,
} from './active-workout-store/shared-clock.js';

export {
  ACTIVE_DRAFT_KEY,
  ACTIVE_SYNC_META_KEY,
  parseDraftClimbingPlan,
  parseDraftTacticalBriefing,
  loadDraft,
  saveDraft,
  stampDraftChanges,
  useSharedClockSec,
  getActiveSharedClockListenerCount,
  useActiveWorkoutClock,
};

type DraftListener = () => void;

const listeners = new Set<DraftListener>();
let initialized = false;
let currentDraft: ActiveWorkoutDraft | null = null;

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
let lastSyncActivityAtMs = Date.now();
let lastPollAtMs = 0;

function saveSyncMeta(): void {
  saveSyncMetaToStorage({
    lastKnownRevision,
    pendingPushDirty,
    pendingForceReplace,
    pendingClearAtMs,
    pendingClearClientRequestId,
  });
}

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
  const clearAtMs = pendingClearAtMs;
  const clearClientRequestId = pendingClearClientRequestId;
  pendingForceReplace = false;
  pendingPushDirty = false;
  const snapshot = currentDraft;
  let retryAfterError = false;

  try {
    const res = await apiFetch<LiveWorkoutStateDTO>('/api/v1/live-workout', {
      method: 'PUT',
      body: JSON.stringify({
        baseRevision: lastKnownRevision,
        source: 'web',
        forceReplace,
        ...(snapshot === null && clearClientRequestId
          ? { expectedClientRequestId: clearClientRequestId }
          : {}),
        draft: snapshot,
      }),
      timeoutMs: 6000,
    });
    lastKnownRevision = Math.max(lastKnownRevision, res.revision);
    if (snapshot === null && !pendingPushDirty && pendingClearClientRequestId === clearClientRequestId) {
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
    if (snapshot === null) {
      if (pendingClearClientRequestId === null && clearClientRequestId !== null) {
        pendingClearClientRequestId = clearClientRequestId;
      }
      if (pendingClearAtMs === null && clearAtMs !== null) {
        pendingClearAtMs = clearAtMs;
      }
    }
    if (err instanceof ApiError && err.status === 400) {
      retryAfterError = true;
    } else if (
      isOfflineOrTransientNetworkError(err) ||
      (err instanceof ApiError && err.status >= 500) ||
      !(err instanceof ApiError)
    ) {
      pendingPushDirty = true;
      pendingForceReplace = pendingForceReplace || forceReplace;
      retryAfterError = true;
    } else {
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
    if (res.revision > prevKnownRevision) {
      lastSyncActivityAtMs = Date.now();
    }
    lastKnownRevision = Math.max(lastKnownRevision, res.revision);
    saveSyncMeta();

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
    // Silent when offline or without valid session cookie
  } finally {
    pullInFlight = false;
  }
}

export function initLiveWorkoutBackgroundSync(): () => void {
  if (typeof window === 'undefined') return () => {};
  ensureInitialized();
  liveSyncEnabled = true;

  lastSyncActivityAtMs = Date.now();
  lastPollAtMs = Date.now();
  void pullLiveWorkoutState();

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      lastPollAtMs = Date.now();
      void pullLiveWorkoutState();
    }
  };
  const onOnline = () => {
    lastPollAtMs = Date.now();
    void pullLiveWorkoutState();
  };

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onOnline);
  const intervalId = window.setInterval(() => {
    if (document.visibilityState === 'hidden' && !pendingPushDirty) return;
    const now = Date.now();
    const isActive = pendingPushDirty || now - lastSyncActivityAtMs < 45_000;
    const intervalMs = isActive ? 6_000 : 24_000;
    if (!isActive && now - lastPollAtMs < intervalMs) return;
    if (
      pendingPushDirty ||
      currentDraft ||
      window.location.pathname === '/' ||
      window.location.pathname === '/routines'
    ) {
      lastPollAtMs = now;
      void pullLiveWorkoutState();
    }
  }, 6_000);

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
    lastSyncActivityAtMs = Date.now();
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
  lastSyncActivityAtMs = Date.now();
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
  lastSyncActivityAtMs = Date.now();
  lastPollAtMs = 0;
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
