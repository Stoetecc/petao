import { useSyncExternalStore } from 'react';
import { normalizeClimbingColors, normalizeManualClimbingGrade } from '../../shared/climbing.js';
import type {
  ExerciseEquipment,
  FitnessExerciseDTO,
  FitnessWorkoutDTO,
  WorkoutSetType,
} from '../../shared/types.js';
import { type ActiveWorkoutDraft, parseDecimal, parseReps } from './active-workout.js';
import { ApiError, apiFetch, type ApiRequestInit, isOfflineOrTransientNetworkError } from './api.js';
import { formatVolume, makeWorkoutRequestId } from './fitness-constants.js';
import { t } from '../i18n/index.js';

export const OFFLINE_WORKOUT_QUEUE_KEY = 'petao:offline-workout-queue:v1';
const IDB_NAME = 'petao-offline';
const IDB_VERSION = 1;
const IDB_STORE = 'workout_queue';

export interface WorkoutSubmissionRequest {
  endpoint: string;
  method: 'POST' | 'PATCH';
  payload: Record<string, unknown>;
}

export interface BuiltWorkoutSubmission {
  queueId: string;
  sessionKind: 'strength' | 'indoor_climbing';
  name: string;
  dateIso: string;
  summaryLabel: string;
  request: WorkoutSubmissionRequest;
}

export type OfflineQueueItemStatus = 'pending' | 'syncing' | 'failed_permanent';

export interface QueuedWorkoutItem {
  queueId: string;
  sessionKind: 'strength' | 'indoor_climbing';
  name: string;
  dateIso: string;
  summaryLabel: string;
  request: WorkoutSubmissionRequest;
  draftSnapshot: ActiveWorkoutDraft;
  queuedAt: number;
  attempts: number;
  lastAttemptAt: number | null;
  lastError: string | null;
  status: OfflineQueueItemStatus;
}

export interface FlushQueueResult {
  synced: FitnessWorkoutDTO[];
  remainingPending: number;
  permanentFailures: number;
}

/**
 * Valida un borrador activo (fuerza o escalada) y genera el payload listo para enviar o encolar offline.
 */
export function buildWorkoutSubmissionFromDraft(
  currentDraft: ActiveWorkoutDraft,
  exerciseMap: ReadonlyMap<number, FitnessExerciseDTO>,
  nowUnixSec: number = Math.floor(Date.now() / 1000)
): BuiltWorkoutSubmission {
  if (currentDraft.sessionKind === 'indoor_climbing') {
    const draftRoutes = currentDraft.climbingRoutes ?? [];
    if (draftRoutes.length === 0) {
      throw new Error(t('queue.errNoRoute'));
    }

    const keepTimestamps = currentDraft.recordItemTimestamps !== false;
    const climbingRoutes = draftRoutes.map((r, idx) => {
      const colors = normalizeClimbingColors(r.colors);
      const rawGrade = r.manualGradeInput.trim();
      const manualGrade = rawGrade ? normalizeManualClimbingGrade(rawGrade) : null;
      if (rawGrade && !manualGrade) {
        throw new Error(t('queue.errInvalidGrade', { num: idx + 1, grade: rawGrade }));
      }
      if (colors.length === 0 && !manualGrade) {
        throw new Error(t('queue.errNoColorOrGrade', { num: idx + 1 }));
      }
      return {
        routeNumber: idx + 1,
        colors,
        manualGrade,
        attempts: Math.max(1, Math.min(100, Math.round(r.attempts || 1))),
        isCompleted: r.isCompleted,
        completedAt: keepTimestamps && r.isCompleted ? (r.completedAt ?? null) : null,
        notes: r.notes.trim() || null,
      };
    });

    const resolvedFinishedAt =
      typeof currentDraft.frozenFinishedAt === 'number' && Number.isFinite(currentDraft.frozenFinishedAt)
        ? currentDraft.frozenFinishedAt
        : nowUnixSec;
    const parsedManualDur = parseDecimal(currentDraft.manualDurationInput ?? '');
    const safeStartedAt =
      typeof currentDraft.startedAt === 'number' && Number.isFinite(currentDraft.startedAt)
        ? currentDraft.startedAt
        : nowUnixSec;
    const durationMinutes =
      parsedManualDur != null && parsedManualDur >= 0
        ? Math.min(1440, Math.max(0, Math.round(parsedManualDur)))
        : typeof currentDraft.frozenDurationMinutes === 'number' &&
            Number.isFinite(currentDraft.frozenDurationMinutes)
          ? Math.min(1440, Math.max(0, Math.round(currentDraft.frozenDurationMinutes)))
          : Math.min(1440, Math.max(1, Math.round((resolvedFinishedAt - safeStartedAt) / 60)));

    const name = currentDraft.name.trim() || t('queue.defaultClimbingName');
    const completedRoutes = climbingRoutes.filter((r) => r.isCompleted).length;
    const summaryLabel = t('queue.routesSummary', { done: completedRoutes, total: climbingRoutes.length });

    if (currentDraft.editingWorkoutId) {
      return {
        queueId: `patch-workout-${currentDraft.editingWorkoutId}`,
        sessionKind: 'indoor_climbing',
        name,
        dateIso: currentDraft.dateIso,
        summaryLabel,
        request: {
          endpoint: `/api/fitness/workouts/${currentDraft.editingWorkoutId}`,
          method: 'PATCH',
          payload: {
            sessionKind: 'indoor_climbing',
            name,
            dateIso: currentDraft.dateIso,
            ...(parsedManualDur != null && parsedManualDur >= 0 ? { durationMinutes } : {}),
            notes: currentDraft.notes.trim() || null,
            perceivedDifficulty: currentDraft.perceivedDifficulty ?? null,
            preWorkout: currentDraft.preWorkout,
            climbingRoutes,
          },
        },
      };
    }

    const clientRequestId =
      typeof currentDraft.clientRequestId === 'string' &&
      currentDraft.clientRequestId.trim().length >= 8
        ? currentDraft.clientRequestId.trim()
        : makeWorkoutRequestId();

    return {
      queueId: clientRequestId,
      sessionKind: 'indoor_climbing',
      name,
      dateIso: currentDraft.dateIso,
      summaryLabel,
      request: {
        endpoint: '/api/fitness/workouts',
        method: 'POST',
        payload: {
          sessionKind: 'indoor_climbing',
          clientRequestId,
          name,
          dateIso: currentDraft.dateIso,
          startedAt: currentDraft.startedAt,
          finishedAt: resolvedFinishedAt,
          durationMinutes,
          notes: currentDraft.notes.trim() || null,
          perceivedDifficulty: currentDraft.perceivedDifficulty ?? null,
          preWorkout: currentDraft.preWorkout,
          climbingRoutes,
        },
      },
    };
  }

  const allCandidateSets: Array<{
    blockIdx: number;
    exerciseId: number;
    equipment: ExerciseEquipment | null;
    setNumber: number;
    setType: WorkoutSetType;
    weightKg: number;
    loadLabel: string | null;
    reps: number;
    rir: number | null;
    isCompleted: boolean;
    completedAt: number | null;
    blockNoteNorm: string | null;
  }> = [];

  currentDraft.blocks.forEach((block, blockIdx) => {
    const ex = exerciseMap.get(block.exerciseId);
    const loadMode = ex?.loadMode ?? 'weight';
    const resolvedEquipment = block.equipment ?? ex?.equipment ?? null;
    const hasValidReps = block.sets.some((s) => parseReps(s.repsInput) > 0);
    if (ex && ex.equipment === null && !resolvedEquipment && hasValidReps) {
      throw new Error(t('queue.errNoEquipment', { name: ex.name }));
    }

    const blockNoteNorm = block.blockNote?.trim() || null;
    block.sets.forEach((s, idx) => {
      const weightKg =
        loadMode === 'weight' || loadMode === 'assisted' || loadMode === 'custom_number'
          ? (parseDecimal(s.weightInput) ?? 0)
          : 0;
      const reps = parseReps(s.repsInput);
      const rir = parseDecimal(s.rirInput);
      const loadLabel =
        loadMode === 'options' ? (s.loadLabel ?? ex?.loadOptions[0] ?? null) : null;
      allCandidateSets.push({
        blockIdx,
        exerciseId: block.exerciseId,
        equipment: resolvedEquipment,
        setNumber: idx + 1,
        setType: s.setType,
        weightKg: Math.max(0, weightKg),
        loadLabel,
        reps,
        rir: rir !== null ? Math.max(0, Math.min(10, rir)) : null,
        isCompleted: s.isCompleted,
        completedAt:
          currentDraft.recordItemTimestamps !== false && s.isCompleted
            ? (s.completedAt ?? null)
            : null,
        blockNoteNorm,
      });
    });
  });

  const completedSets = allCandidateSets.filter((s) => s.isCompleted && s.reps > 0);
  const rawFallbackSets =
    completedSets.length > 0
      ? completedSets
      : allCandidateSets
          .filter((s) => s.reps > 0)
          .map((s) => ({ ...s, isCompleted: true }));

  if (rawFallbackSets.length === 0) {
    throw new Error(t('queue.errNoSet'));
  }

  const blockCounters = new Map<number, number>();
  const fallbackSets = rawFallbackSets.map(({ blockIdx, blockNoteNorm, ...rest }) => {
    const idxInBlock = blockCounters.get(blockIdx) ?? 0;
    blockCounters.set(blockIdx, idxInBlock + 1);
    return {
      ...rest,
      setNumber: idxInBlock + 1,
      blockNote: idxInBlock === 0 ? blockNoteNorm : null,
    };
  });

  const resolvedFinishedAt =
    typeof currentDraft.frozenFinishedAt === 'number' && Number.isFinite(currentDraft.frozenFinishedAt)
      ? currentDraft.frozenFinishedAt
      : nowUnixSec;
  const parsedManualDur = parseDecimal(currentDraft.manualDurationInput ?? '');
  const safeStartedAt =
    typeof currentDraft.startedAt === 'number' && Number.isFinite(currentDraft.startedAt)
      ? currentDraft.startedAt
      : nowUnixSec;
  const durationMinutes =
    parsedManualDur != null && parsedManualDur >= 0
      ? Math.min(1440, Math.max(0, Math.round(parsedManualDur)))
      : typeof currentDraft.frozenDurationMinutes === 'number' &&
          Number.isFinite(currentDraft.frozenDurationMinutes)
        ? Math.min(1440, Math.max(1, Math.round(currentDraft.frozenDurationMinutes)))
        : Math.min(1440, Math.max(1, Math.round((resolvedFinishedAt - safeStartedAt) / 60)));
  const name = currentDraft.name.trim() || t('queue.defaultStrengthName');
  const totalVolumeKg = fallbackSets.reduce((acc, s) => {
    const ex = exerciseMap.get(s.exerciseId);
    if ((ex?.loadMode ?? 'weight') !== 'weight') return acc;
    const effEquip = s.equipment ?? ex?.equipment ?? null;
    const mult = effEquip === 'dumbbell' ? 2 : 1;
    return acc + s.weightKg * mult * s.reps;
  }, 0);
  const setsTxt = `${fallbackSets.length} ${fallbackSets.length === 1 ? t('queue.setOne') : t('queue.setMany')}`;
  const summaryLabel = totalVolumeKg > 0 ? `${setsTxt} · ${formatVolume(totalVolumeKg)}` : setsTxt;

  if (currentDraft.editingWorkoutId) {
    return {
      queueId: `patch-workout-${currentDraft.editingWorkoutId}`,
      sessionKind: 'strength',
      name,
      dateIso: currentDraft.dateIso,
      summaryLabel,
      request: {
        endpoint: `/api/fitness/workouts/${currentDraft.editingWorkoutId}`,
        method: 'PATCH',
        payload: {
          sessionKind: 'strength',
          routineId: currentDraft.routineId,
          name,
          dateIso: currentDraft.dateIso,
          ...(parsedManualDur != null && parsedManualDur >= 0 ? { durationMinutes } : {}),
          notes: currentDraft.notes.trim() || null,
          perceivedDifficulty: currentDraft.perceivedDifficulty ?? null,
          preWorkout: currentDraft.preWorkout,
          sets: fallbackSets,
        },
      },
    };
  }

  const clientRequestId =
    typeof currentDraft.clientRequestId === 'string' &&
    currentDraft.clientRequestId.trim().length >= 8
      ? currentDraft.clientRequestId.trim()
      : makeWorkoutRequestId();

  return {
    queueId: clientRequestId,
    sessionKind: 'strength',
    name,
    dateIso: currentDraft.dateIso,
    summaryLabel,
    request: {
      endpoint: '/api/fitness/workouts',
      method: 'POST',
      payload: {
        routineId: currentDraft.routineId,
        clientRequestId,
        name,
        dateIso: currentDraft.dateIso,
        startedAt: currentDraft.startedAt,
        finishedAt: resolvedFinishedAt,
        durationMinutes,
        notes: currentDraft.notes.trim() || null,
        perceivedDifficulty: currentDraft.perceivedDifficulty ?? null,
        preWorkout: currentDraft.preWorkout,
        sets: fallbackSets,
      },
    },
  };
}

function getStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function normalizeQueueItem(raw: unknown): QueuedWorkoutItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.queueId !== 'string' || !obj.queueId.trim()) return null;
  if (typeof obj.name !== 'string' || typeof obj.dateIso !== 'string') return null;
  const req = obj.request as Record<string, unknown> | undefined;
  if (
    !req ||
    typeof req.endpoint !== 'string' ||
    (req.method !== 'POST' && req.method !== 'PATCH') ||
    !req.payload ||
    typeof req.payload !== 'object'
  ) {
    return null;
  }
  const status: OfflineQueueItemStatus =
    obj.status === 'failed_permanent'
      ? 'failed_permanent'
      : obj.status === 'syncing'
        ? 'pending'
        : 'pending';

  return {
    queueId: obj.queueId,
    sessionKind: obj.sessionKind === 'indoor_climbing' ? 'indoor_climbing' : 'strength',
    name: obj.name,
    dateIso: obj.dateIso,
    summaryLabel: typeof obj.summaryLabel === 'string' ? obj.summaryLabel : '',
    request: {
      endpoint: req.endpoint,
      method: req.method,
      payload: req.payload as Record<string, unknown>,
    },
    draftSnapshot: obj.draftSnapshot as ActiveWorkoutDraft,
    queuedAt: typeof obj.queuedAt === 'number' && Number.isFinite(obj.queuedAt) ? obj.queuedAt : Date.now(),
    attempts: typeof obj.attempts === 'number' && Number.isFinite(obj.attempts) ? obj.attempts : 0,
    lastAttemptAt:
      typeof obj.lastAttemptAt === 'number' && Number.isFinite(obj.lastAttemptAt)
        ? obj.lastAttemptAt
        : null,
    lastError: typeof obj.lastError === 'string' ? obj.lastError : null,
    status,
  };
}

function loadQueueFromLocalStorage(): QueuedWorkoutItem[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(OFFLINE_WORKOUT_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeQueueItem)
      .filter((item): item is QueuedWorkoutItem => item !== null)
      .sort((a, b) => a.queuedAt - b.queuedAt);
  } catch {
    return [];
  }
}

function saveQueueToLocalStorage(items: ReadonlyArray<QueuedWorkoutItem>): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (items.length === 0) {
      storage.removeItem(OFFLINE_WORKOUT_QUEUE_KEY);
    } else {
      storage.setItem(OFFLINE_WORKOUT_QUEUE_KEY, JSON.stringify(items));
    }
  } catch {
    // Ignorar errores de cuota o modo privado
  }
}

function openQueueDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'queueId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readAllFromIndexedDb(): Promise<QueuedWorkoutItem[]> {
  const db = await openQueueDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        db.close();
        const raw = Array.isArray(req.result) ? req.result : [];
        resolve(
          raw
            .map(normalizeQueueItem)
            .filter((item): item is QueuedWorkoutItem => item !== null)
            .sort((a, b) => a.queuedAt - b.queuedAt)
        );
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

async function mirrorQueueToIndexedDb(items: ReadonlyArray<QueuedWorkoutItem>): Promise<void> {
  const db = await openQueueDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.clear();
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

type QueueListener = () => void;

const listeners = new Set<QueueListener>();
let initialized = false;
let mutatedLocally = false;
let currentQueue: QueuedWorkoutItem[] = [];
let inFlightFlush: Promise<FlushQueueResult> | null = null;

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

let idbMirrorInFlight = false;
let idbPendingSnapshot: ReadonlyArray<QueuedWorkoutItem> | null = null;

function scheduleMirrorQueueToIndexedDb(items: ReadonlyArray<QueuedWorkoutItem>): void {
  idbPendingSnapshot = [...items];
  if (idbMirrorInFlight) return;
  idbMirrorInFlight = true;
  void (async () => {
    try {
      while (idbPendingSnapshot !== null) {
        const snapshot = idbPendingSnapshot;
        idbPendingSnapshot = null;
        await mirrorQueueToIndexedDb(snapshot);
      }
    } finally {
      idbMirrorInFlight = false;
    }
  })();
}

function commitQueue(next: QueuedWorkoutItem[]): void {
  mutatedLocally = true;
  currentQueue = next;
  saveQueueToLocalStorage(next);
  scheduleMirrorQueueToIndexedDb(next);
  notifyListeners();
}

function ensureInitialized(): void {
  if (initialized) return;
  initialized = true;
  currentQueue = loadQueueFromLocalStorage();
  if (typeof indexedDB !== 'undefined') {
    void readAllFromIndexedDb().then((idbItems) => {
      if (mutatedLocally || idbItems.length === 0) return;
      const existingIds = new Set(currentQueue.map((it) => it.queueId));
      const missingFromLs = idbItems.filter((it) => !existingIds.has(it.queueId));
      if (missingFromLs.length === 0) return;
      currentQueue = [...currentQueue, ...missingFromLs].sort((a, b) => a.queuedAt - b.queuedAt);
      saveQueueToLocalStorage(currentQueue);
      notifyListeners();
    });
  }
}

export function getOfflineWorkoutQueue(): QueuedWorkoutItem[] {
  ensureInitialized();
  return currentQueue;
}

export function subscribeOfflineWorkoutQueue(listener: QueueListener): () => void {
  ensureInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function enqueueWorkoutSubmission(
  submission: BuiltWorkoutSubmission,
  draftSnapshot: ActiveWorkoutDraft
): QueuedWorkoutItem {
  ensureInitialized();
  const existingIdx = currentQueue.findIndex((item) => item.queueId === submission.queueId);
  const nextItem: QueuedWorkoutItem = {
    queueId: submission.queueId,
    sessionKind: submission.sessionKind,
    name: submission.name,
    dateIso: submission.dateIso,
    summaryLabel: submission.summaryLabel,
    request: submission.request,
    draftSnapshot: {
      ...draftSnapshot,
      clientRequestId:
        submission.request.method === 'POST' ? submission.queueId : draftSnapshot.clientRequestId,
      ...(submission.request.method === 'POST' && typeof submission.request.payload.finishedAt === 'number'
        ? { frozenFinishedAt: submission.request.payload.finishedAt }
        : {}),
      ...(submission.request.method === 'POST' &&
      typeof submission.request.payload.durationMinutes === 'number'
        ? { frozenDurationMinutes: submission.request.payload.durationMinutes }
        : {}),
    },
    queuedAt: existingIdx >= 0 ? currentQueue[existingIdx]!.queuedAt : Date.now(),
    attempts: existingIdx >= 0 ? currentQueue[existingIdx]!.attempts : 0,
    lastAttemptAt: existingIdx >= 0 ? currentQueue[existingIdx]!.lastAttemptAt : null,
    lastError: null,
    status: 'pending',
  };

  const next =
    existingIdx >= 0
      ? currentQueue.map((item, idx) => (idx === existingIdx ? nextItem : item))
      : [...currentQueue, nextItem];
  commitQueue(next);
  return nextItem;
}

export function removeQueuedWorkout(queueId: string): void {
  ensureInitialized();
  const next = currentQueue.filter((item) => item.queueId !== queueId);
  if (next.length !== currentQueue.length) {
    commitQueue(next);
  }
}

export function retryQueuedWorkout(queueId: string): void {
  ensureInitialized();
  let changed = false;
  const next = currentQueue.map((item) => {
    if (item.queueId === queueId && item.status === 'failed_permanent') {
      changed = true;
      return { ...item, status: 'pending' as const, lastError: null };
    }
    return item;
  });
  if (changed) {
    commitQueue(next);
  }
}

function updateQueueItem(
  queueId: string,
  updater: (item: QueuedWorkoutItem) => QueuedWorkoutItem
): void {
  const next = currentQueue.map((item) => (item.queueId === queueId ? updater(item) : item));
  commitQueue(next);
}

/**
 * Sincroniza en orden FIFO las sesiones pendientes en cola offline.
 * Utiliza single-flight para evitar envíos paralelos duplicados.
 */
export function flushOfflineWorkoutQueue(options?: {
  fetchFn?: (url: string, init?: ApiRequestInit) => Promise<FitnessWorkoutDTO>;
  onUnauthorized?: () => void;
}): Promise<FlushQueueResult> {
  ensureInitialized();
  if (inFlightFlush) return inFlightFlush;

  const fetchFn =
    options?.fetchFn ?? ((url: string, init?: ApiRequestInit) => apiFetch<FitnessWorkoutDTO>(url, init));

  inFlightFlush = (async (): Promise<FlushQueueResult> => {
    const synced: FitnessWorkoutDTO[] = [];
    const attemptedIds = new Set<string>();
    let abortedTransient = false;

    while (!abortedTransient) {
      const nextItem = currentQueue.find(
        (item) => item.status === 'pending' && !attemptedIds.has(item.queueId)
      );
      if (!nextItem) break;
      const queueId = nextItem.queueId;
      attemptedIds.add(queueId);

      updateQueueItem(queueId, (it) => ({ ...it, status: 'syncing' }));

      try {
        const saved = await fetchFn(nextItem.request.endpoint, {
          method: nextItem.request.method,
          body: JSON.stringify(nextItem.request.payload),
          timeoutMs: 12_000,
        });
        synced.push(saved);
        commitQueue(currentQueue.filter((it) => it.queueId !== queueId));
      } catch (err) {
        const nowMs = Date.now();
        if (err instanceof ApiError && err.status === 401) {
          updateQueueItem(queueId, (it) => ({
            ...it,
            status: 'pending',
            lastAttemptAt: nowMs,
            lastError: t('queue.sessionExpired'),
          }));
          options?.onUnauthorized?.();
          abortedTransient = true;
          break;
        }

        const isRetryable429OrLock =
          err instanceof ApiError &&
          (err.status === 429 ||
            (err.status === 500 && /SQLITE_BUSY|database is locked/i.test(err.message)));

        if (isOfflineOrTransientNetworkError(err) || isRetryable429OrLock) {
          const msg = err instanceof Error ? err.message : t('queue.noConnection');
          updateQueueItem(queueId, (it) => ({
            ...it,
            status: 'pending',
            attempts: it.attempts + 1,
            lastAttemptAt: nowMs,
            lastError: msg,
          }));
          abortedTransient = true;
          break;
        }

        const permanentMsg = err instanceof Error ? err.message : t('queue.saveError');
        updateQueueItem(queueId, (it) => ({
          ...it,
          status: 'failed_permanent',
          attempts: it.attempts + 1,
          lastAttemptAt: nowMs,
          lastError: permanentMsg,
        }));
      }
    }

    return {
      synced,
      remainingPending: currentQueue.filter((it) => it.status === 'pending').length,
      permanentFailures: currentQueue.filter((it) => it.status === 'failed_permanent').length,
    };
  })().finally(() => {
    inFlightFlush = null;
  });

  return inFlightFlush;
}

export function resetOfflineWorkoutQueueForTests(): void {
  initialized = false;
  mutatedLocally = false;
  currentQueue = [];
  inFlightFlush = null;
  listeners.clear();
  const storage = getStorage();
  if (storage) {
    try {
      storage.removeItem(OFFLINE_WORKOUT_QUEUE_KEY);
    } catch {
      // Ignorar errores de almacenamiento
    }
  }
}

export function useOfflineWorkoutQueue(): {
  items: QueuedWorkoutItem[];
  pendingCount: number;
  syncingCount: number;
  failedCount: number;
} {
  const items = useSyncExternalStore(
    subscribeOfflineWorkoutQueue,
    getOfflineWorkoutQueue,
    () => []
  );
  let pendingCount = 0;
  let syncingCount = 0;
  let failedCount = 0;
  for (const item of items) {
    if (item.status === 'pending') pendingCount += 1;
    else if (item.status === 'syncing') syncingCount += 1;
    else if (item.status === 'failed_permanent') failedCount += 1;
  }
  return { items, pendingCount, syncingCount, failedCount };
}

function subscribeOnlineStatus(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

function getOnlineSnapshot(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribeOnlineStatus, getOnlineSnapshot, () => true);
}
