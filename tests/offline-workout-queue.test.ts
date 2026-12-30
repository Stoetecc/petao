import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { ensureFitnessWorkoutColumns } from '../src/server/db/migrate.js';
import type { ActiveWorkoutDraft } from '../src/client/lib/active-workout.js';
import { ApiError, isOfflineOrTransientNetworkError } from '../src/client/lib/api.js';
import {
  buildWorkoutSubmissionFromDraft,
  enqueueWorkoutSubmission,
  flushOfflineWorkoutQueue,
  getOfflineWorkoutQueue,
  OFFLINE_WORKOUT_QUEUE_KEY,
  removeQueuedWorkout,
  resetOfflineWorkoutQueueForTests,
  retryQueuedWorkout,
  subscribeOfflineWorkoutQueue,
} from '../src/client/lib/offline-workout-queue.js';
import type { FitnessExerciseDTO, FitnessWorkoutDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-offline-q-'));
  tempDirs.push(dir);
  return createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
  });
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie');
  expect(cookie).toBeTruthy();
  return cookie!.split(';')[0]!;
}

function installMockStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  (globalThis as { window: { localStorage: typeof localStorage } }).window = { localStorage };
  return store;
}

function makeExercise(overrides: Partial<FitnessExerciseDTO> = {}): FitnessExerciseDTO {
  return {
    id: 1,
    name: 'Press banca',
    muscleGroup: 'chest',
    secondaryMuscles: [],
    primarySubgroups: [],
    secondarySubgroups: [],
    equipment: 'barbell',
    loadMode: 'weight',
    loadUnit: null,
    loadOptions: [],
    notes: null,
    archived: false,
    workoutCount: 0,
    previousSession: null,
    best1RmKg: null,
    bestWeightKg: null,
    byEquipment: [],
    createdAt: 1700000000,
    updatedAt: 1700000000,
    ...overrides,
  };
}

function makeStrengthDraft(overrides: Partial<ActiveWorkoutDraft> = {}): ActiveWorkoutDraft {
  return {
    clientRequestId: 'wreq_test_strength_1',
    sessionKind: 'strength',
    editingWorkoutId: null,
    routineId: 2,
    name: 'Empuje A',
    dateIso: '2026-12-11',
    startedAt: 1700000000,
    manualDurationInput: '',
    notes: 'Buen entreno',
    preWorkout: false,
    blocks: [
      {
        exerciseId: 1,
        equipment: 'barbell',
        targetHint: '3 × 8 reps',
        defaultReps: 8,
        sets: [
          {
            uid: 's1',
            setType: 'normal',
            weightInput: '80',
            loadLabel: null,
            repsInput: '8',
            rirInput: '2',
            isCompleted: true,
          },
        ],
      },
    ],
    climbingRoutes: [],
    ...overrides,
  };
}

function makeClimbingDraft(overrides: Partial<ActiveWorkoutDraft> = {}): ActiveWorkoutDraft {
  return {
    clientRequestId: 'wreq_test_climb_1',
    sessionKind: 'indoor_climbing',
    editingWorkoutId: null,
    routineId: null,
    name: 'Natural Climb',
    dateIso: '2026-12-11',
    startedAt: 1700001000,
    manualDurationInput: '75',
    notes: '',
    preWorkout: false,
    blocks: [],
    climbingRoutes: [
      {
        uid: 'r1',
        colors: ['yellow'],
        manualGradeInput: '',
        attempts: 1,
        isCompleted: true,
        notes: '',
      },
      {
        uid: 'r2',
        colors: ['purple'],
        manualGradeInput: '6B+',
        attempts: 3,
        isCompleted: false,
        notes: 'Paso clave',
      },
    ],
    ...overrides,
  };
}

const originalIndexedDbDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

function installMockIndexedDb(initialRecords: Array<Record<string, unknown>> = []) {
  const store = new Map<string, Record<string, unknown>>();
  for (const rec of initialRecords) {
    if (typeof rec.queueId === 'string') {
      store.set(rec.queueId, rec);
    }
  }
  const objectStoreNames = new Set<string>(['workout_queue']);

  const mockIndexedDb = {
    open: () => {
      const req: Record<string, unknown> = {};
      const db = {
        objectStoreNames: {
          contains: (name: string) => objectStoreNames.has(name),
        },
        createObjectStore: (name: string) => {
          objectStoreNames.add(name);
        },
        close: () => {},
        transaction: () => {
          const tx: Record<string, unknown> = {
            objectStore: () => ({
              getAll: () => {
                const getReq: Record<string, unknown> = { result: Array.from(store.values()) };
                queueMicrotask(() => {
                  (getReq.onsuccess as (() => void) | undefined)?.();
                });
                return getReq;
              },
              clear: () => {
                store.clear();
              },
              put: (item: Record<string, unknown>) => {
                if (typeof item.queueId === 'string') {
                  store.set(item.queueId, item);
                }
              },
            }),
          };
          queueMicrotask(() => {
            (tx.oncomplete as (() => void) | undefined)?.();
          });
          return tx;
        },
      };
      queueMicrotask(() => {
        req.result = db;
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    writable: true,
    value: mockIndexedDb,
  });
  return store;
}

afterEach(() => {
  resetOfflineWorkoutQueueForTests();
  if (originalIndexedDbDescriptor) {
    Object.defineProperty(globalThis, 'indexedDB', originalIndexedDbDescriptor);
  } else {
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Idempotencia SQLite para sesiones offline (clientRequestId)', () => {
  it('deduplicates repeated POST /api/fitness/workouts with the same clientRequestId for strength and climbing', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const exRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          name: 'Press banca plano',
          muscleGroup: 'chest',
          equipment: 'barbell',
        }),
      });
      expect(exRes.status).toBe(201);
      const ex = (await exRes.json()) as FitnessExerciseDTO;

      const strengthPayload = {
        clientRequestId: 'wreq_strength_dup_001',
        name: 'Empuje',
        dateIso: '2026-12-11',
        startedAt: 1700000000,
        finishedAt: 1700002400,
        durationMinutes: 40,
        sets: [
          {
            exerciseId: ex.id,
            equipment: 'barbell',
            setNumber: 1,
            setType: 'normal',
            weightKg: 80,
            reps: 8,
            rir: 2,
            isCompleted: true,
          },
        ],
      };

      const s1 = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(strengthPayload),
      });
      const s2 = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(strengthPayload),
      });
      expect(s1.status).toBe(201);
      expect(s2.status).toBe(201);
      const w1 = (await s1.json()) as FitnessWorkoutDTO;
      const w2 = (await s2.json()) as FitnessWorkoutDTO;
      expect(w2.id).toBe(w1.id);
      expect(w2.sets).toHaveLength(1);

      const climbPayload = {
        sessionKind: 'indoor_climbing',
        clientRequestId: 'wreq_climb_dup_002',
        name: 'Rocódromo',
        dateIso: '2026-12-11',
        startedAt: 1700003000,
        finishedAt: 1700007500,
        durationMinutes: 75,
        climbingRoutes: [
          { routeNumber: 1, colors: ['yellow'], attempts: 1, isCompleted: true },
        ],
      };

      const c1 = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(climbPayload),
      });
      const c2 = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(climbPayload),
      });
      expect(c1.status).toBe(201);
      expect(c2.status).toBe(201);
      const cw1 = (await c1.json()) as FitnessWorkoutDTO;
      const cw2 = (await c2.json()) as FitnessWorkoutDTO;
      expect(cw2.id).toBe(cw1.id);

      const countRow = ctx.dbCtx.sqlite
        .prepare('SELECT COUNT(*) AS c FROM fitness_workouts')
        .get() as { c: number };
      expect(countRow.c).toBe(2);
    } finally {
      ctx.dbCtx.close();
    }
  });

  it('migrates legacy fitness_workouts without client_request_id preserving existing NULL rows', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-legacy-migrate-'));
    tempDirs.push(dir);
    const db = new Database(path.join(dir, 'legacy.db'));
    try {
      db.exec(`
        CREATE TABLE fitness_workouts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          routine_id INTEGER,
          name TEXT NOT NULL,
          date_iso TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          finished_at INTEGER,
          duration_minutes INTEGER NOT NULL DEFAULT 0,
          notes TEXT,
          source TEXT NOT NULL DEFAULT 'manual',
          external_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, created_at, updated_at)
        VALUES ('Sesión 1', '2026-12-01', 1700000000, 45, 1700000000, 1700000000);
        INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, created_at, updated_at)
        VALUES ('Sesión 2', '2026-12-02', 1700086400, 50, 1700086400, 1700086400);
      `);

      ensureFitnessWorkoutColumns(db);
      ensureFitnessWorkoutColumns(db);

      const cols = db.prepare('PRAGMA table_info(fitness_workouts)').all() as Array<{ name: string }>;
      expect(cols.some((c) => c.name === 'client_request_id')).toBe(true);

      const rows = db.prepare('SELECT id, client_request_id FROM fitness_workouts').all() as Array<{
        id: number;
        client_request_id: string | null;
      }>;
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.client_request_id === null)).toBe(true);
    } finally {
      db.close();
    }
  });
});

describe('Cola offline persistente de sesiones (offline-workout-queue)', () => {
  it('builds validated payloads for strength, new climbing, and editing climbing drafts', () => {
    const exMap = new Map<number, FitnessExerciseDTO>([
      [1, makeExercise({ id: 1, name: 'Press banca', equipment: 'barbell' })],
      [2, makeExercise({ id: 2, name: 'Remo', equipment: null })],
    ]);

    const strengthSub = buildWorkoutSubmissionFromDraft(makeStrengthDraft(), exMap, 1700002400);
    expect(strengthSub.queueId).toBe('wreq_test_strength_1');
    expect(strengthSub.request.method).toBe('POST');
    expect(strengthSub.request.endpoint).toBe('/api/fitness/workouts');
    expect(strengthSub.summaryLabel).toContain('1 serie');
    expect(strengthSub.request.payload.clientRequestId).toBe('wreq_test_strength_1');

    const climbSub = buildWorkoutSubmissionFromDraft(makeClimbingDraft(), exMap, 1700005500);
    expect(climbSub.queueId).toBe('wreq_test_climb_1');
    expect(climbSub.request.method).toBe('POST');
    expect(climbSub.summaryLabel).toBe('1/2 rutas');

    const editSub = buildWorkoutSubmissionFromDraft(
      makeClimbingDraft({ editingWorkoutId: 44 }),
      exMap,
      1700005500
    );
    expect(editSub.queueId).toBe('patch-workout-44');
    expect(editSub.request.method).toBe('PATCH');
    expect(editSub.request.endpoint).toBe('/api/fitness/workouts/44');

    expect(() =>
      buildWorkoutSubmissionFromDraft(makeStrengthDraft({ blocks: [] }), exMap)
    ).toThrow(/al menos una serie/);

    expect(() =>
      buildWorkoutSubmissionFromDraft(makeClimbingDraft({ climbingRoutes: [] }), exMap)
    ).toThrow(/al menos una ruta/);

    expect(() =>
      buildWorkoutSubmissionFromDraft(
        makeStrengthDraft({
          blocks: [
            {
              exerciseId: 2,
              equipment: null,
              targetHint: null,
              defaultReps: 8,
              sets: [
                {
                  uid: 'x',
                  setType: 'normal',
                  weightInput: '40',
                  loadLabel: null,
                  repsInput: '10',
                  rirInput: '',
                  isCompleted: true,
                },
              ],
            },
          ],
        }),
        exMap
      )
    ).toThrow(/equipamiento/);
  });

  it('persists queued sessions in localStorage, deduplicates same clientRequestId, and flushes FIFO', async () => {
    const storage = installMockStorage();
    const exMap = new Map<number, FitnessExerciseDTO>([[1, makeExercise()]]);

    const d1 = makeStrengthDraft({ clientRequestId: 'wreq_fifo_1', name: 'Sesión 1' });
    const d2 = makeClimbingDraft({ clientRequestId: 'wreq_fifo_2', name: 'Sesión 2' });

    const sub1 = buildWorkoutSubmissionFromDraft(d1, exMap, 1700002400);
    const sub1Updated = buildWorkoutSubmissionFromDraft(
      { ...d1, name: 'Sesión 1 editada' },
      exMap,
      1700002400
    );
    const sub2 = buildWorkoutSubmissionFromDraft(d2, exMap, 1700005500);

    enqueueWorkoutSubmission(sub1, d1);
    enqueueWorkoutSubmission(sub1Updated, { ...d1, name: 'Sesión 1 editada' });
    enqueueWorkoutSubmission(sub2, d2);

    expect(getOfflineWorkoutQueue()).toHaveLength(2);
    expect(getOfflineWorkoutQueue()[0]!.name).toBe('Sesión 1 editada');
    expect(storage.has(OFFLINE_WORKOUT_QUEUE_KEY)).toBe(true);

    const sentEndpoints: Array<{ method: string; name: string }> = [];
    const flushRes = await flushOfflineWorkoutQueue({
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { name: string };
        sentEndpoints.push({ method: String(init?.method ?? 'POST'), name: body.name });
        return { id: sentEndpoints.length, name: body.name } as unknown as FitnessWorkoutDTO;
      },
    });

    expect(flushRes.synced.map((s) => s.name)).toEqual(['Sesión 1 editada', 'Sesión 2']);
    expect(flushRes.remainingPending).toBe(0);
    expect(getOfflineWorkoutQueue()).toHaveLength(0);
    expect(storage.has(OFFLINE_WORKOUT_QUEUE_KEY)).toBe(false);
  });

  it('keeps items pending on network/503/401 errors, marks 400 as failed_permanent without blocking next items, and uses single-flight', async () => {
    installMockStorage();
    const exMap = new Map<number, FitnessExerciseDTO>([[1, makeExercise()]]);

    const d1 = makeStrengthDraft({ clientRequestId: 'wreq_err_1', name: 'Con fallo de red' });
    const d2 = makeClimbingDraft({ clientRequestId: 'wreq_err_2', name: 'Válida posterior' });
    enqueueWorkoutSubmission(buildWorkoutSubmissionFromDraft(d1, exMap, 1700002400), d1);
    enqueueWorkoutSubmission(buildWorkoutSubmissionFromDraft(d2, exMap, 1700005500), d2);

    // 1. Error de red transitorio: mantiene cola intacta e incrementa attempts
    const netRes = await flushOfflineWorkoutQueue({
      fetchFn: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(netRes.synced).toHaveLength(0);
    expect(netRes.remainingPending).toBe(2);
    expect(getOfflineWorkoutQueue()[0]!.attempts).toBe(1);
    expect(getOfflineWorkoutQueue()[0]!.status).toBe('pending');

    // 2. Error 401: detiene flush, dispara onUnauthorized y conserva los ítems en pending
    let unauthCalls = 0;
    const authRes = await flushOfflineWorkoutQueue({
      fetchFn: async () => {
        throw new ApiError('No autenticado', 401);
      },
      onUnauthorized: () => {
        unauthCalls += 1;
      },
    });
    expect(unauthCalls).toBe(1);
    expect(authRes.remainingPending).toBe(2);

    // 3. Error 400 en el primero marca failed_permanent y continúa sincronizando el segundo
    const partialRes = await flushOfflineWorkoutQueue({
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { clientRequestId?: string; name: string };
        if (body.clientRequestId === 'wreq_err_1') {
          throw new ApiError('Ejercicio inválido', 400);
        }
        return { id: 200, name: body.name } as unknown as FitnessWorkoutDTO;
      },
    });
    expect(partialRes.synced.map((s) => s.name)).toEqual(['Válida posterior']);
    expect(partialRes.permanentFailures).toBe(1);
    expect(getOfflineWorkoutQueue()).toHaveLength(1);
    expect(getOfflineWorkoutQueue()[0]!.status).toBe('failed_permanent');

    // Reintentar ítem fallido + single-flight concurrente
    retryQueuedWorkout('wreq_err_1');
    expect(getOfflineWorkoutQueue()[0]!.status).toBe('pending');

    let calls = 0;
    const p1 = flushOfflineWorkoutQueue({
      fetchFn: async (_url, init) => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 20));
        const body = JSON.parse(String(init?.body ?? '{}')) as { name: string };
        return { id: 201, name: body.name } as unknown as FitnessWorkoutDTO;
      },
    });
    const p2 = flushOfflineWorkoutQueue({
      fetchFn: async () => {
        calls += 1;
        return { id: 999, name: 'No debe ejecutarse' } as unknown as FitnessWorkoutDTO;
      },
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(calls).toBe(1);
    expect(r1).toBe(r2);
    expect(r1.synced).toHaveLength(1);
    expect(getOfflineWorkoutQueue()).toHaveLength(0);

    // Eliminar manual tras re-encolar
    enqueueWorkoutSubmission(buildWorkoutSubmissionFromDraft(d1, exMap, 1700002400), d1);
    removeQueuedWorkout('wreq_err_1');
    expect(getOfflineWorkoutQueue()).toHaveLength(0);
  });

  it('preserves weightKg for assisted exercises, clamps durationMinutes to 1440, and handles null in network error guard', () => {
    const exMap = new Map<number, FitnessExerciseDTO>([
      [10, makeExercise({ id: 10, name: 'Fondos asistidos', equipment: 'machine', loadMode: 'assisted' })],
    ]);
    const oldStart = 1700000000;
    const twoDaysLater = oldStart + 48 * 3600;
    const draft = makeStrengthDraft({
      startedAt: oldStart,
      blocks: [
        {
          exerciseId: 10,
          equipment: 'machine',
          targetHint: '3 × 10 reps',
          defaultReps: 10,
          sets: [
            {
              uid: 's_assisted',
              setType: 'normal',
              weightInput: '25',
              loadLabel: null,
              repsInput: '10',
              rirInput: '2',
              isCompleted: true,
            },
          ],
        },
      ],
    });

    const sub = buildWorkoutSubmissionFromDraft(draft, exMap, twoDaysLater);
    const payload = sub.request.payload as {
      durationMinutes: number;
      sets: Array<{ weightKg: number }>;
    };
    expect(payload.sets[0]?.weightKg).toBe(25);
    expect(payload.durationMinutes).toBe(1440);
    expect(isOfflineOrTransientNetworkError(null)).toBe(false);
    expect(isOfflineOrTransientNetworkError(new ApiError('Bad Request', 400))).toBe(false);
    expect(isOfflineOrTransientNetworkError(new ApiError('Timeout', 504))).toBe(true);
  });

  it('preserves 15kg and 0kg sets in assisted loadMode without dropping them', () => {
    const exMap = new Map<number, FitnessExerciseDTO>([
      [11, makeExercise({ id: 11, name: 'Dominadas asistidas', equipment: 'machine', loadMode: 'assisted' })],
    ]);
    const draft = makeStrengthDraft({
      blocks: [
        {
          exerciseId: 11,
          equipment: 'machine',
          targetHint: null,
          defaultReps: 8,
          sets: [
            {
              uid: 's_a1',
              setType: 'normal',
              weightInput: '15',
              loadLabel: null,
              repsInput: '8',
              rirInput: '2',
              isCompleted: true,
            },
            {
              uid: 's_a2',
              setType: 'normal',
              weightInput: '0',
              loadLabel: null,
              repsInput: '6',
              rirInput: '1',
              isCompleted: true,
            },
          ],
        },
      ],
    });
    const sub = buildWorkoutSubmissionFromDraft(draft, exMap, 1700001800);
    const payload = sub.request.payload as { sets: Array<{ weightKg: number; reps: number }> };
    expect(payload.sets).toHaveLength(2);
    expect(payload.sets[0]?.weightKg).toBe(15);
    expect(payload.sets[1]?.weightKg).toBe(0);
  });

  it('recovers syncing items back to pending and discards corrupt entries in localStorage', () => {
    const validSyncing = {
      queueId: 'wreq_recover_1',
      sessionKind: 'strength',
      name: 'Recuperada',
      dateIso: '2026-12-11',
      summaryLabel: '1 serie',
      request: { endpoint: '/api/fitness/workouts', method: 'POST', payload: { name: 'Recuperada' } },
      draftSnapshot: makeStrengthDraft(),
      queuedAt: 1000,
      attempts: 1,
      lastAttemptAt: 1001,
      lastError: null,
      status: 'syncing',
    };
    const corruptItems = [
      null,
      { queueId: '', name: 'NoId', dateIso: '2026-12-11' },
      { queueId: 'bad_method', name: 'Bad', dateIso: '2026-12-11', request: { endpoint: '/x', method: 'DELETE', payload: {} } },
      validSyncing,
    ];
    installMockStorage({ [OFFLINE_WORKOUT_QUEUE_KEY]: JSON.stringify(corruptItems) });

    const queue = getOfflineWorkoutQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0]?.queueId).toBe('wreq_recover_1');
    expect(queue[0]?.status).toBe('pending');

    resetOfflineWorkoutQueueForTests();
    installMockStorage({ [OFFLINE_WORKOUT_QUEUE_KEY]: '{invalid-json' });
    expect(getOfflineWorkoutQueue()).toEqual([]);
  });

  it('mirrors writes/deletes to IndexedDB and hydrates empty localStorage from IndexedDB', async () => {
    installMockStorage();
    const idbStore = installMockIndexedDb([
      {
        queueId: 'wreq_idb_1',
        sessionKind: 'strength',
        name: 'Desde IDB',
        dateIso: '2026-12-11',
        summaryLabel: '2 series',
        request: { endpoint: '/api/fitness/workouts', method: 'POST', payload: { name: 'Desde IDB' } },
        draftSnapshot: makeStrengthDraft({ clientRequestId: 'wreq_idb_1' }),
        queuedAt: 2000,
        attempts: 0,
        lastAttemptAt: null,
        lastError: null,
        status: 'syncing',
      },
    ]);

    let notified = 0;
    const unsub = subscribeOfflineWorkoutQueue(() => {
      notified += 1;
    });
    expect(getOfflineWorkoutQueue()).toEqual([]);

    await new Promise((r) => setTimeout(r, 20));
    expect(notified).toBeGreaterThanOrEqual(1);
    expect(getOfflineWorkoutQueue()).toHaveLength(1);
    expect(getOfflineWorkoutQueue()[0]?.queueId).toBe('wreq_idb_1');
    expect(getOfflineWorkoutQueue()[0]?.status).toBe('pending');

    const exMap = new Map<number, FitnessExerciseDTO>([[1, makeExercise()]]);
    const extraDraft = makeStrengthDraft({ clientRequestId: 'wreq_idb_2', name: 'Extra IDB' });
    enqueueWorkoutSubmission(buildWorkoutSubmissionFromDraft(extraDraft, exMap, 1700002400), extraDraft);
    await new Promise((r) => setTimeout(r, 20));
    expect(idbStore.has('wreq_idb_1')).toBe(true);
    expect(idbStore.has('wreq_idb_2')).toBe(true);

    removeQueuedWorkout('wreq_idb_1');
    await new Promise((r) => setTimeout(r, 20));
    expect(idbStore.has('wreq_idb_1')).toBe(false);
    expect(idbStore.has('wreq_idb_2')).toBe(true);
    unsub();
  });

  it('congela frozenFinishedAt y frozenDurationMinutes al encolar y re-editar borrador offline horas después', () => {
    installMockStorage();
    const exMap = new Map<number, FitnessExerciseDTO>([[1, makeExercise()]]);
    const startedAt = 1_700_000_000;
    const finishedAtFirst = startedAt + 3600; // 60 min

    const draft = makeStrengthDraft({ clientRequestId: 'wreq_freeze_1', startedAt });
    const firstSubmission = buildWorkoutSubmissionFromDraft(draft, exMap, finishedAtFirst);
    expect(firstSubmission.request.payload.durationMinutes).toBe(60);

    const queued = enqueueWorkoutSubmission(firstSubmission, draft);
    expect(queued.draftSnapshot.frozenFinishedAt).toBe(finishedAtFirst);
    expect(queued.draftSnapshot.frozenDurationMinutes).toBe(60);

    // Simular "Editar borrador" 3 horas después: la duración congelada se respeta y no infla a 240m
    const reeditedSubmission = buildWorkoutSubmissionFromDraft(
      queued.draftSnapshot,
      exMap,
      startedAt + 4 * 3600
    );
    expect(reeditedSubmission.request.payload.finishedAt).toBe(finishedAtFirst);
    expect(reeditedSubmission.request.payload.durationMinutes).toBe(60);
  });

  it('genera PATCH con blockNote, duración manual y perceivedDifficulty al editar fuerza guardada', () => {
    const exMap = new Map<number, FitnessExerciseDTO>([[1, makeExercise()]]);
    const base = makeStrengthDraft({
      editingWorkoutId: 42,
      manualDurationInput: '52',
      perceivedDifficulty: 'hard',
    });
    base.blocks = [
      {
        ...base.blocks[0]!,
        blockNote: 'Asiento 3, bien controlado',
      },
    ];
    const sub = buildWorkoutSubmissionFromDraft(base, exMap, 1_700_003_600);
    expect(sub.request.method).toBe('PATCH');
    expect(sub.request.endpoint).toBe('/api/fitness/workouts/42');
    expect(sub.request.payload.durationMinutes).toBe(52);
    expect(sub.request.payload.perceivedDifficulty).toBe('hard');
    const sets = sub.request.payload.sets as Array<{ blockNote: string | null }>;
    expect(sets[0]?.blockNote).toBe('Asiento 3, bien controlado');
  });

  it('regresión: preserva blockNote cuando se desmarca la serie 1 y renumera setNumber desde 1', () => {
    const exMap = new Map<number, FitnessExerciseDTO>([[1, makeExercise()]]);
    const base = makeStrengthDraft({ startedAt: Number.NaN });
    base.blocks = [
      {
        ...base.blocks[0]!,
        blockNote: 'Pausa 2s',
        sets: [
          { uid: 's1', setType: 'normal', weightInput: '60', loadLabel: null, repsInput: '8', rirInput: '', isCompleted: false },
          { uid: 's2', setType: 'normal', weightInput: '60', loadLabel: null, repsInput: '8', rirInput: '', isCompleted: true },
        ],
      },
    ];
    const sub = buildWorkoutSubmissionFromDraft(base, exMap, 1_700_003_600);
    expect(Number.isFinite(sub.request.payload.durationMinutes)).toBe(true);
    const sets = sub.request.payload.sets as Array<{ setNumber: number; blockNote: string | null }>;
    expect(sets).toHaveLength(1);
    expect(sets[0]?.setNumber).toBe(1);
    expect(sets[0]?.blockNote).toBe('Pausa 2s');
  });

  it('regresión: HTTP 429 es reintentable en cola offline y un flush recoge ítems encolados durante la ejecución', async () => {
    installMockStorage();
    resetOfflineWorkoutQueueForTests();
    const exMap = new Map<number, FitnessExerciseDTO>([[1, makeExercise()]]);
    const d1 = makeStrengthDraft({ clientRequestId: 'wreq_429_1' });
    const d2 = makeStrengthDraft({ clientRequestId: 'wreq_429_2' });
    enqueueWorkoutSubmission(buildWorkoutSubmissionFromDraft(d1, exMap, 1_700_003_600), d1);

    // 429 mantiene el item en pending
    const r429 = await flushOfflineWorkoutQueue({
      fetchFn: async () => {
        throw new ApiError('Demasiadas peticiones', 429);
      },
    });
    expect(r429.remainingPending).toBe(1);
    expect(r429.permanentFailures).toBe(0);

    // Ítem encolado durante el flush se envía en la misma pasada
    let calls = 0;
    const rBoth = await flushOfflineWorkoutQueue({
      fetchFn: async (_url, init) => {
        calls += 1;
        if (calls === 1) {
          enqueueWorkoutSubmission(buildWorkoutSubmissionFromDraft(d2, exMap, 1_700_003_600), d2);
        }
        return {
          id: calls,
          name: JSON.parse(String(init?.body ?? '{}')).name ?? 'ok',
        } as FitnessWorkoutDTO;
      },
    });
    expect(calls).toBe(2);
    expect(rBoth.synced).toHaveLength(2);
    expect(rBoth.remainingPending).toBe(0);
  });

  it('regresión: mutación local antes de resolver IndexedDB fusiona ambos entrenos sin perder el de IDB', async () => {
    installMockStorage();
    resetOfflineWorkoutQueueForTests();

    const idbItemA = {
      queueId: 'wreq_race_idb_A',
      sessionKind: 'strength',
      name: 'Entreno IDB A',
      dateIso: '2026-12-29',
      summaryLabel: '1 serie',
      request: {
        endpoint: '/api/fitness/workouts',
        method: 'POST',
        payload: { clientRequestId: 'wreq_race_idb_A', name: 'Entreno IDB A' },
      },
      draftSnapshot: makeStrengthDraft({ clientRequestId: 'wreq_race_idb_A', name: 'Entreno IDB A' }),
      queuedAt: 1000,
      attempts: 0,
      lastAttemptAt: null,
      lastError: null,
      status: 'pending',
    };
    const idbItemRemoved = {
      ...idbItemA,
      queueId: 'wreq_race_idb_deleted',
      name: 'Entreno borrado antes de hidratar',
      request: {
        endpoint: '/api/fitness/workouts',
        method: 'POST',
        payload: { clientRequestId: 'wreq_race_idb_deleted', name: 'Entreno borrado antes de hidratar' },
      },
      draftSnapshot: makeStrengthDraft({ clientRequestId: 'wreq_race_idb_deleted' }),
      queuedAt: 1500,
    };

    const idbStore = new Map<string, Record<string, unknown>>([
      [idbItemA.queueId, idbItemA],
      [idbItemRemoved.queueId, idbItemRemoved],
    ]);
    const objectStoreNames = new Set<string>(['workout_queue']);
    let releaseGetAll!: () => void;

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: {
        open: () => {
          const req: Record<string, unknown> = {};
          const db = {
            objectStoreNames: { contains: (name: string) => objectStoreNames.has(name) },
            createObjectStore: (name: string) => {
              objectStoreNames.add(name);
            },
            close: () => {},
            transaction: () => {
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  getAll: () => {
                    const getReq: Record<string, unknown> = {};
                    releaseGetAll = () => {
                      getReq.result = Array.from(idbStore.values());
                      (getReq.onsuccess as (() => void) | undefined)?.();
                    };
                    return getReq;
                  },
                  clear: () => {
                    idbStore.clear();
                  },
                  put: (item: Record<string, unknown>) => {
                    if (typeof item.queueId === 'string') {
                      idbStore.set(item.queueId, item);
                    }
                  },
                }),
              };
              queueMicrotask(() => {
                (tx.oncomplete as (() => void) | undefined)?.();
              });
              return tx;
            },
          };
          queueMicrotask(() => {
            req.result = db;
            (req.onsuccess as (() => void) | undefined)?.();
          });
          return req;
        },
      },
    });

    // Arranca hidratación con localStorage vacío
    expect(getOfflineWorkoutQueue()).toEqual([]);

    // Mutaciones locales antes de que IDB resuelva getAll()
    const exMap = new Map<number, FitnessExerciseDTO>([[1, makeExercise()]]);
    const draftB = makeStrengthDraft({ clientRequestId: 'wreq_race_local_B', name: 'Entreno Local B' });
    enqueueWorkoutSubmission(buildWorkoutSubmissionFromDraft(draftB, exMap, 1_700_003_600), draftB);
    removeQueuedWorkout('wreq_race_idb_deleted');

    // Esperar a que se haya registrado releaseGetAll y resolver la lectura de IDB
    await new Promise((r) => setTimeout(r, 15));
    expect(typeof releaseGetAll).toBe('function');
    releaseGetAll();
    await new Promise((r) => setTimeout(r, 25));

    const queue = getOfflineWorkoutQueue();
    expect(queue.map((it) => it.queueId)).toEqual(['wreq_race_idb_A', 'wreq_race_local_B']);
    expect(idbStore.has('wreq_race_idb_A')).toBe(true);
    expect(idbStore.has('wreq_race_local_B')).toBe(true);
    expect(idbStore.has('wreq_race_idb_deleted')).toBe(false);
  });
});
