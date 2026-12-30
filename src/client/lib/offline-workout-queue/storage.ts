import type { ActiveWorkoutDraft } from '../active-workout.js';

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

export function getStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function normalizeQueueItem(raw: unknown): QueuedWorkoutItem | null {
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

export function loadQueueFromLocalStorage(): QueuedWorkoutItem[] {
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

export function saveQueueToLocalStorage(items: ReadonlyArray<QueuedWorkoutItem>): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (items.length === 0) {
      storage.removeItem(OFFLINE_WORKOUT_QUEUE_KEY);
    } else {
      storage.setItem(OFFLINE_WORKOUT_QUEUE_KEY, JSON.stringify(items));
    }
  } catch {
    // Ignore quota or private mode errors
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

export async function readAllFromIndexedDb(): Promise<QueuedWorkoutItem[]> {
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

export async function mirrorQueueToIndexedDb(items: ReadonlyArray<QueuedWorkoutItem>): Promise<void> {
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
