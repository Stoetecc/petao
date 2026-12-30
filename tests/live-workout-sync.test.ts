import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import type {
  FitnessWorkoutDTO,
  LiveWorkoutStateDTO,
  SharedActiveWorkoutDraft,
  WearPairingCodeDTO,
} from '../src/shared/types.js';
import { mergeLiveWorkoutDrafts } from '../src/shared/live-workout.js';
import {
  ACTIVE_DRAFT_KEY,
  getActiveWorkoutDraft,
  initLiveWorkoutBackgroundSync,
  loadDraft,
  pullLiveWorkoutState,
  resetActiveWorkoutDraftStoreForTests,
  saveDraft,
  setActiveWorkoutDraft,
  stampDraftChanges,
} from '../src/client/lib/active-workout-store.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

function createTestApp(): { ctx: PetaoContext; token: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-live-workout-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    configOverrides: {
      dataDir: dir,
      dbPath: path.join(dir, 'petao.db'),
      backupsDir: path.join(dir, 'backups'),
      timeZone: 'Europe/Madrid',
    },
  });
  contexts.push(ctx);
  const { token } = ctx.settings.rotateExternalApiToken();
  return { ctx, token };
}

afterEach(() => {
  while (contexts.length > 0) {
    contexts.pop()?.dbCtx.sqlite.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
  resetActiveWorkoutDraftStoreForTests();
});

describe('live-workout sync & Wear OS pairing', () => {
  it('emite PIN de 6 dígitos de un solo uso y bloquea al 5.º intento fallido', async () => {
    const { ctx } = createTestApp();
    const sessionToken = await ctx.auth.setupInitialPassword('clave-segura-123');

    const pairRes = await ctx.app.request('/api/settings/wear-pair', {
      method: 'POST',
      headers: { Cookie: `petao_session=${sessionToken}` },
    });
    expect(pairRes.status).toBe(200);
    const pairJson = (await pairRes.json()) as WearPairingCodeDTO & { ok: boolean };
    expect(pairJson.ok).toBe(true);
    expect(pairJson.code).toMatch(/^\d{6}$/);

    // 1.º canje correcto
    const redeemOk = await ctx.app.request('/api/auth/wear-pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairJson.code }),
    });
    expect(redeemOk.status).toBe(200);
    const redeemJson = (await redeemOk.json()) as { ok: boolean; token: string };
    expect(redeemJson.ok).toBe(true);
    expect(redeemJson.token.length).toBeGreaterThan(10);

    // Reutilizar el mismo PIN falla
    const redeemAgain = await ctx.app.request('/api/auth/wear-pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairJson.code }),
    });
    expect(redeemAgain.status).toBe(401);

    // Emitir un nuevo PIN y fallar 5 veces → se destruye
    const secondPair = ctx.liveWorkout.issueWearPairingCode();
    const wrongCode = secondPair.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      expect(ctx.liveWorkout.redeemWearPairingCode(wrongCode)).toBeNull();
    }
    expect(ctx.liveWorkout.redeemWearPairingCode(secondPair.code)).toBeNull();
  });

  it('inicia rutina de fuerza desde /api/v1/live-workout/start, hace merge concurrente y finaliza limpiando estado', async () => {
    const { ctx, token } = createTestApp();
    const ex = ctx.fitness.createExercise({
      name: 'Press Banca Plano',
      muscleGroup: 'chest',
      equipment: 'barbell',
      loadMode: 'weight',
      notes: 'Agarre medio',
    });
    const routine = ctx.fitness.createRoutine({
      name: 'Empuje A',
      color: '#10b981',
      items: [
        {
          exerciseId: ex.id,
          targetSets: 2,
          targetRepsMin: 8,
          targetRepsMax: 10,
          notes: 'Pausa 1s en pecho',
        },
      ],
    });

    const headers = {
      'X-Petao-Token': token,
      'Content-Type': 'application/json',
    };

    // Start
    const startRes = await ctx.app.request('/api/v1/live-workout/start', {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionKind: 'strength', routineId: routine.id, source: 'wear' }),
    });
    expect(startRes.status).toBe(201);
    const started = (await startRes.json()) as LiveWorkoutStateDTO;
    expect(started.draft?.sessionKind).toBe('strength');
    expect(started.draft?.blocks).toHaveLength(1);
    expect(started.draft?.blocks[0]?.routineItemNotes).toBe('Pausa 1s en pecho');
    expect(started.draft?.blocks[0]?.sets).toHaveLength(2);
    expect(started.exercises[0]?.notes).toBe('Agarre medio');

    // sinceRevision igual -> unchanged: true
    const unchangedRes = await ctx.app.request(
      `/api/v1/live-workout?sinceRevision=${started.revision}`,
      { headers }
    );
    const unchangedJson = (await unchangedRes.json()) as LiveWorkoutStateDTO;
    expect(unchangedJson.unchanged).toBe(true);

    const baseDraft = started.draft!;
    const set1Uid = baseDraft.blocks[0]!.sets[0]!.uid;
    const set2Uid = baseDraft.blocks[0]!.sets[1]!.uid;

    // Simular edición concurrente: web edita blockNote + S2, wear completa S1 con completedAt
    const nowSec = Math.floor(Date.now() / 1000);
    const baseMs = baseDraft.metaUpdatedAtMs ?? Date.now();
    const webDraft: SharedActiveWorkoutDraft = {
      ...baseDraft,
      blocks: [
        {
          ...baseDraft.blocks[0]!,
          blockNote: 'Hombro derecho cómodo',
          updatedAtMs: baseMs + 2000,
          sets: baseDraft.blocks[0]!.sets.map((s) =>
            s.uid === set2Uid
              ? { ...s, weightInput: '75', repsInput: '9', updatedAtMs: baseMs + 2500 }
              : s
          ),
        },
      ],
    };
    const wearDraft: SharedActiveWorkoutDraft = {
      ...baseDraft,
      blocks: [
        {
          ...baseDraft.blocks[0]!,
          updatedAtMs: baseMs + 1000,
          sets: baseDraft.blocks[0]!.sets.map((s) =>
            s.uid === set1Uid
              ? {
                  ...s,
                  weightInput: '80',
                  repsInput: '8',
                  isCompleted: true,
                  completedAt: nowSec - 90,
                  updatedAtMs: baseMs + 3000,
                }
              : s
          ),
        },
      ],
    };

    const webPut = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        baseRevision: started.revision,
        source: 'web',
        draft: webDraft,
      }),
    });
    expect(webPut.status).toBe(200);

    // Wear llega con baseRevision antigua → merge por uid
    const wearPut = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        baseRevision: started.revision,
        source: 'wear',
        draft: wearDraft,
      }),
    });
    expect(wearPut.status).toBe(200);
    const mergedState = (await wearPut.json()) as LiveWorkoutStateDTO;
    const mergedBlock = mergedState.draft!.blocks[0]!;
    expect(mergedBlock.blockNote).toBe('Hombro derecho cómodo');
    expect(mergedBlock.sets.find((s) => s.uid === set1Uid)?.isCompleted).toBe(true);
    expect(mergedBlock.sets.find((s) => s.uid === set1Uid)?.weightInput).toBe('80');
    expect(mergedBlock.sets.find((s) => s.uid === set2Uid)?.weightInput).toBe('75');

    // Finish con perceivedDifficulty desde wear
    const finishRes = await ctx.app.request('/api/v1/live-workout/finish', {
      method: 'POST',
      headers,
      body: JSON.stringify({ source: 'wear', perceivedDifficulty: 'just_right' }),
    });
    expect(finishRes.status).toBe(201);
    const saved = (await finishRes.json()) as FitnessWorkoutDTO;
    expect(saved.perceivedDifficulty).toBe('just_right');
    expect(saved.sets).toHaveLength(1);
    expect(saved.sets[0]?.weightKg).toBe(80);
    expect(saved.sets[0]?.blockNote).toBe('Hombro derecho cómodo');

    // Estado en vivo quedó limpio
    const afterFinish = ctx.liveWorkout.getState();
    expect(afterFinish.draft).toBeNull();
  });

  it('soporta escalada indoor con merge de rutas concurrentes, borrado y rechazo de editingWorkoutId', async () => {
    const { ctx, token } = createTestApp();
    const headers = {
      'X-Petao-Token': token,
      'Content-Type': 'application/json',
    };

    const startRes = await ctx.app.request('/api/v1/live-workout/start', {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionKind: 'indoor_climbing', source: 'wear' }),
    });
    expect(startRes.status).toBe(201);
    const started = (await startRes.json()) as LiveWorkoutStateDTO;
    expect(started.draft?.sessionKind).toBe('indoor_climbing');

    const nowSec = Math.floor(Date.now() / 1000);
    const rWeb = {
      uid: 'route_web_1',
      colors: ['blue' as const],
      manualGradeInput: '',
      attempts: 1,
      isCompleted: true,
      completedAt: nowSec - 120,
      notes: '',
      updatedAtMs: 1000,
    };
    const rWear = {
      uid: 'route_wear_1',
      colors: ['yellow' as const],
      manualGradeInput: '6B',
      attempts: 2,
      isCompleted: true,
      completedAt: nowSec - 30,
      notes: '',
      updatedAtMs: 2000,
    };

    const merged = mergeLiveWorkoutDrafts(
      { ...started.draft!, climbingRoutes: [rWeb] },
      { ...started.draft!, climbingRoutes: [rWear] }
    );
    expect(merged?.climbingRoutes?.map((r) => r.uid).sort()).toEqual([
      'route_wear_1',
      'route_web_1',
    ]);

    const afterDelete = mergeLiveWorkoutDrafts(merged, {
      ...merged!,
      climbingRoutes: [rWear],
      deletedItemUids: ['route_web_1'],
    });
    expect(afterDelete?.climbingRoutes?.map((r) => r.uid)).toEqual(['route_wear_1']);

    // Rechazar edición histórica
    const rejectEdit = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        source: 'web',
        draft: {
          ...started.draft!,
          editingWorkoutId: 42,
        },
      }),
    });
    expect(rejectEdit.status).toBe(400);

    // Guardar escalada vía /finish
    await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ source: 'wear', draft: afterDelete }),
    });
    const finishRes = await ctx.app.request('/api/v1/live-workout/finish', {
      method: 'POST',
      headers,
      body: JSON.stringify({ source: 'wear', perceivedDifficulty: 'hard' }),
    });
    expect(finishRes.status).toBe(201);
    const saved = (await finishRes.json()) as FitnessWorkoutDTO;
    expect(saved.activityKind).toBe('indoor_climbing');
    expect(saved.perceivedDifficulty).toBe('hard');
    expect(saved.climbingRoutes).toHaveLength(1);
    expect(saved.climbingRoutes[0]?.manualGrade).toBe('6B');
    expect(saved.climbingRoutes[0]?.attempts).toBe(2);
  });

  it('rehidrata routineItemNotes, blockNote y perceivedDifficulty en loadDraft()', () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { localStorage: fakeStorage };
    try {
      const draft: SharedActiveWorkoutDraft = {
        clientRequestId: 'wk_test_rehydrate_1',
        sessionKind: 'strength',
        routineId: 1,
        name: 'Fuerza test',
        dateIso: '2026-12-25',
        startedAt: 1766690000,
        notes: '',
        perceivedDifficulty: 'max_effort',
        alreadySyncedToHevy: true,
        preWorkout: false,
        blocks: [
          {
            exerciseId: 7,
            equipment: 'barbell',
            targetHint: '3×8',
            defaultReps: 8,
            routineItemNotes: 'Asiento 4',
            blockNote: 'Subir 2,5 kg la próxima',
            sets: [
              {
                uid: 'set_1',
                setType: 'normal',
                weightInput: '60',
                loadLabel: null,
                repsInput: '8',
                rirInput: '1',
                isCompleted: true,
                completedAt: 1766690100,
                updatedAtMs: 123456,
              },
            ],
            updatedAtMs: 123450,
          },
        ],
      };
      saveDraft(draft);
      expect(store.has(ACTIVE_DRAFT_KEY)).toBe(true);
      const loaded = loadDraft();
      expect(loaded?.perceivedDifficulty).toBe('max_effort');
      expect(loaded?.alreadySyncedToHevy).toBe(true);
      expect(loaded?.blocks[0]?.routineItemNotes).toBe('Asiento 4');
      expect(loaded?.blocks[0]?.blockNote).toBe('Subir 2,5 kg la próxima');
      expect(loaded?.blocks[0]?.updatedAtMs).toBe(123450);
      expect(loaded?.blocks[0]?.sets[0]?.updatedAtMs).toBe(123456);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it('sincroniza restAlertSec según metaUpdatedAtMs en mergeLiveWorkoutDrafts y lo preserva en loadDraft()', () => {
    const serverDraft: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_rest_sync_1',
      sessionKind: 'strength',
      routineId: 1,
      name: 'Empuje',
      dateIso: '2026-12-26',
      startedAt: 1766700000,
      notes: '',
      preWorkout: false,
      restAlertSec: 90,
      metaUpdatedAtMs: 1000,
      blocks: [],
    };
    const incomingOlder: SharedActiveWorkoutDraft = {
      ...serverDraft,
      restAlertSec: 180,
      metaUpdatedAtMs: 500,
    };
    const mergedOlder = mergeLiveWorkoutDrafts(serverDraft, incomingOlder);
    expect(mergedOlder?.restAlertSec).toBe(90);

    const incomingNewer: SharedActiveWorkoutDraft = {
      ...serverDraft,
      restAlertSec: 120,
      metaUpdatedAtMs: 2000,
    };
    const mergedNewer = mergeLiveWorkoutDrafts(serverDraft, incomingNewer);
    expect(mergedNewer?.restAlertSec).toBe(120);

    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    };
    try {
      saveDraft(incomingNewer);
      expect(loadDraft()?.restAlertSec).toBe(120);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it('acepta null explícitos estilo kotlinx.serialization (encodeDefaults = true) en PUT /api/v1/live-workout', async () => {
    const { ctx, token } = createTestApp();
    const ex = ctx.fitness.createExercise({
      name: 'Sentadilla',
      muscleGroup: 'quads',
      equipment: 'barbell',
      loadMode: 'weight',
    });
    const headers = {
      'X-Petao-Token': token,
      'Content-Type': 'application/json',
    };

    const wearStylePayload = {
      baseRevision: 0,
      source: 'wear',
      forceReplace: true,
      draft: {
        clientRequestId: null,
        sessionKind: null,
        editingWorkoutId: null,
        routineId: null,
        name: 'Fuerza desde reloj',
        dateIso: '2026-12-26',
        startedAt: 1798236800,
        frozenFinishedAt: null,
        frozenDurationMinutes: null,
        manualDurationInput: null,
        notes: '',
        perceivedDifficulty: null,
        alreadySyncedToHevy: null,
        preWorkout: false,
        recordItemTimestamps: null,
        restAlertSec: 120,
        blocks: [
          {
            exerciseId: ex.id,
            equipment: null,
            targetHint: null,
            defaultReps: null,
            routineItemNotes: null,
            blockNote: null,
            suggestedTarget: null,
            updatedAtMs: null,
            sets: [
              {
                uid: 'set_wear_null_1',
                setType: 'normal',
                weightInput: '80',
                loadLabel: null,
                repsInput: '8',
                rirInput: '2',
                isCompleted: true,
                completedAt: 1798236850,
                dirtyByUser: null,
                updatedAtMs: null,
              },
            ],
          },
        ],
        climbingRoutes: null,
        climbingPlan: null,
        tacticalBriefing: null,
        metaUpdatedAtMs: null,
        deletedItemUids: null,
      },
    };

    const putRes = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify(wearStylePayload),
    });
    expect(putRes.status).toBe(200);
    const saved = (await putRes.json()) as LiveWorkoutStateDTO;
    expect(saved.draft?.name).toBe('Fuerza desde reloj');
    expect(saved.draft?.sessionKind).toBe('strength');
    expect(saved.draft?.clientRequestId).toBeTruthy();
    expect(saved.draft?.blocks[0]?.equipment).toBeNull();
    expect(saved.draft?.blocks[0]?.sets[0]?.weightInput).toBe('80');

    const getRes = await ctx.app.request('/api/v1/live-workout', { headers });
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as LiveWorkoutStateDTO;
    expect(fetched.draft?.name).toBe('Fuerza desde reloj');
    expect(fetched.draft?.blocks[0]?.sets[0]?.uid).toBe('set_wear_null_1');
  });

  it('active-workout-store evita borrar borrador local por pull concurrente, encadena PUTs y sincroniza restAlertSec', async () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevDocument = (globalThis as { document?: unknown }).document;
    const prevFetch = globalThis.fetch;

    const fakeWindow = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
      location: { pathname: '/' },
      addEventListener: () => {},
      removeEventListener: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      setTimeout: (cb: () => void, ms?: number) => {
        if (ms && ms <= 500) {
          cb();
          return 1;
        }
        return 1;
      },
      clearTimeout: () => {},
    };
    const fakeDocument = {
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    (globalThis as { window?: unknown }).window = fakeWindow;
    (globalThis as { document?: unknown }).document = fakeDocument;

    const makeJsonResponse = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    const flushMicrotasks = async () => {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
      await new Promise((resolve) => globalThis.setTimeout(resolve, 10));
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    };

    try {
      // 1) En arranque (lastKnownRevision === 0), borrador local más reciente que el clear del servidor se sube en vez de borrarse
      const newerLocalDraft: SharedActiveWorkoutDraft = {
        clientRequestId: 'wreq_local_newer_1',
        sessionKind: 'strength',
        editingWorkoutId: null,
        routineId: 1,
        name: 'Local más reciente',
        dateIso: '2026-12-26',
        startedAt: 2000,
        metaUpdatedAtMs: 2_000_000,
        notes: '',
        preWorkout: false,
        blocks: [],
      };
      saveDraft(newerLocalDraft);

      const calls: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = [];
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
        calls.push({ method, url, body });
        if (method === 'GET') {
          return makeJsonResponse({
            revision: 8,
            updatedAt: 1000,
            updatedBy: 'wear',
            draft: null,
            exercises: [],
          });
        }
        return makeJsonResponse({
          revision: 9,
          updatedAt: 2000,
          updatedBy: 'web',
          draft: body?.draft ?? null,
          exercises: [],
        });
      };

      let cleanup = initLiveWorkoutBackgroundSync();
      await flushMicrotasks();
      expect(getActiveWorkoutDraft()?.name).toBe('Local más reciente');
      expect(calls.some((c) => c.method === 'PUT' && c.body?.forceReplace === true)).toBe(true);
      cleanup();

      // 2) Borrador local más antiguo que el clear del servidor SÍ se limpia
      resetActiveWorkoutDraftStoreForTests();
      store.clear();
      calls.length = 0;
      saveDraft({
        ...newerLocalDraft,
        clientRequestId: 'wreq_local_older_1',
        startedAt: 500,
        metaUpdatedAtMs: 500_000,
      });
      globalThis.fetch = async (input, init) => {
        const method = init?.method ?? 'GET';
        calls.push({ method, url: String(input), body: null });
        return makeJsonResponse({
          revision: 8,
          updatedAt: 1000,
          updatedBy: 'wear',
          draft: null,
          exercises: [],
        });
      };
      cleanup = initLiveWorkoutBackgroundSync();
      await flushMicrotasks();
      expect(getActiveWorkoutDraft()).toBeNull();
      cleanup();

      // 3) Pull en vuelo que devuelve draft:null NO borra borrador iniciado durante el pull
      resetActiveWorkoutDraftStoreForTests();
      store.clear();
      calls.length = 0;
      let resolveDelayedGet!: (res: Response) => void;
      globalThis.fetch = async (input, init) => {
        const method = init?.method ?? 'GET';
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
        calls.push({ method, url: String(input), body });
        if (method === 'GET') {
          return new Promise<Response>((resolve) => {
            resolveDelayedGet = resolve;
          });
        }
        return makeJsonResponse({
          revision: 10,
          updatedAt: 3000,
          updatedBy: 'web',
          draft: body?.draft ?? null,
          exercises: [],
        });
      };
      cleanup = initLiveWorkoutBackgroundSync();
      const createdDraft: SharedActiveWorkoutDraft = {
        ...newerLocalDraft,
        clientRequestId: 'wreq_race_123456',
        name: 'Entreno en curso',
        restAlertSec: 90,
      };
      setActiveWorkoutDraft(createdDraft);
      resolveDelayedGet(
        makeJsonResponse({
          revision: 8,
          updatedAt: 1000,
          updatedBy: 'wear',
          draft: null,
          exercises: [],
        })
      );
      await flushMicrotasks();
      expect(getActiveWorkoutDraft()?.name).toBe('Entreno en curso');

      // 4) Cambiar restAlertSec dispara push inmediato y actualiza metaUpdatedAtMs
      const putCountBefore = calls.filter((c) => c.method === 'PUT').length;
      setActiveWorkoutDraft({
        ...getActiveWorkoutDraft()!,
        restAlertSec: 180,
      });
      await flushMicrotasks();
      const putsAfter = calls.filter((c) => c.method === 'PUT');
      expect(putsAfter.length).toBeGreaterThan(putCountBefore);
      expect((putsAfter[putsAfter.length - 1]?.body?.draft as SharedActiveWorkoutDraft)?.restAlertSec).toBe(180);

      // 5) Pull adicional con servidor devolviendo draft:null tras el PUT se ignora si hay mutación en vuelo
      let resolveSecondGet!: (res: Response) => void;
      const pullPromise = pullLiveWorkoutState();
      await Promise.resolve();
      if (resolveDelayedGet) {
        resolveSecondGet = resolveDelayedGet;
        resolveSecondGet(
          makeJsonResponse({
            revision: 11,
            updatedAt: 3500,
            updatedBy: 'web',
            draft: getActiveWorkoutDraft(),
            exercises: [],
          })
        );
      }
      await pullPromise;
      expect(getActiveWorkoutDraft()?.restAlertSec).toBe(180);
      cleanup();
    } finally {
      globalThis.fetch = prevFetch;
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('regresión: PUT obsoleto no resucita entreno finalizado/descartado ni pisa otra sesión ni sube revision al rechazarse', async () => {
    const { ctx, token } = createTestApp();
    const ex = ctx.fitness.createExercise({
      name: 'Press banca',
      muscleGroup: 'chest',
      equipment: 'barbell',
      loadMode: 'weight',
    });
    const headers = { 'X-Petao-Token': token, 'Content-Type': 'application/json' };

    const draftA: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_stale_test_A',
      sessionKind: 'strength',
      routineId: null,
      name: 'Sesión A',
      dateIso: '2026-12-29',
      startedAt: 1766990000,
      notes: '',
      preWorkout: false,
      blocks: [
        {
          exerciseId: ex.id,
          equipment: 'barbell',
          targetHint: null,
          defaultReps: 8,
          sets: [
            { uid: 's1', setType: 'normal', weightInput: '60', loadLabel: null, repsInput: '8', rirInput: '2', isCompleted: true },
          ],
        },
      ],
    };

    // 1. Subir A (rev 1)
    const put1 = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ baseRevision: 0, source: 'wear', forceReplace: true, draft: draftA }),
    });
    const state1 = (await put1.json()) as { revision: number };
    expect(state1.revision).toBe(1);

    // 2. Finalizar A (rev 2, draft = null)
    const fin = await ctx.app.request('/api/v1/live-workout/finish', {
      method: 'POST',
      headers,
      body: JSON.stringify({ source: 'web', draft: draftA }),
    });
    expect(fin.status).toBe(201);

    const stateAfterFin = ctx.liveWorkout.getState();
    expect(stateAfterFin.draft).toBeNull();
    expect(stateAfterFin.revision).toBe(2);

    // 3. Dispositivo offline envía PUT obsoleto de A (baseRevision: 1, forceReplace: false) -> NO resucita ni sube revision
    const staleRes = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ baseRevision: 1, source: 'wear', forceReplace: false, draft: draftA }),
    });
    const stateAfterStale = (await staleRes.json()) as { revision: number; draft: SharedActiveWorkoutDraft | null };
    expect(stateAfterStale.draft).toBeNull();
    expect(stateAfterStale.revision).toBe(2);

    // 4. Iniciar sesión B (rev 3)
    const draftB: SharedActiveWorkoutDraft = { ...draftA, clientRequestId: 'wk_stale_test_B', name: 'Sesión B' };
    const putB = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ baseRevision: 2, source: 'wear', forceReplace: true, draft: draftB }),
    });
    const stateB = (await putB.json()) as { revision: number };
    expect(stateB.revision).toBe(3);

    // 5. Clear diferido con expectedClientRequestId de A -> NO borra B ni sube revision
    const clearOld = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        baseRevision: 2,
        source: 'web',
        forceReplace: true,
        expectedClientRequestId: 'wk_stale_test_A',
        draft: null,
      }),
    });
    const stateAfterClearOld = (await clearOld.json()) as {
      revision: number;
      draft: SharedActiveWorkoutDraft | null;
    };
    expect(stateAfterClearOld.draft?.clientRequestId).toBe('wk_stale_test_B');
    expect(stateAfterClearOld.revision).toBe(3);
  });

  it('regresión: finish fusiona ediciones concurrentes del servidor y preserva blockNote si se desmarca la serie 1', async () => {
    const { ctx, token } = createTestApp();
    const ex = ctx.fitness.createExercise({
      name: 'Sentadilla',
      muscleGroup: 'quads',
      equipment: 'barbell',
      loadMode: 'weight',
    });
    const headers = { 'X-Petao-Token': token, 'Content-Type': 'application/json' };

    const serverDraft: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_finish_merge_1',
      sessionKind: 'strength',
      routineId: null,
      name: 'Pierna',
      dateIso: '2026-12-29',
      startedAt: 1766990000,
      notes: '',
      preWorkout: false,
      blocks: [
        {
          exerciseId: ex.id,
          equipment: 'barbell',
          targetHint: null,
          defaultReps: 5,
          blockNote: 'Bajar lento',
          sets: [
            { uid: 's1', setType: 'normal', weightInput: '80', loadLabel: null, repsInput: '5', rirInput: '2', isCompleted: false, updatedAtMs: 200 },
            { uid: 's2', setType: 'normal', weightInput: '80', loadLabel: null, repsInput: '5', rirInput: '1', isCompleted: true, updatedAtMs: 200 },
          ],
        },
      ],
    };
    await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ baseRevision: 0, source: 'web', forceReplace: true, draft: serverDraft }),
    });

    // Wear envía draft sin la serie s1 (older) ni blockNote -> finish fusiona con serverDraft
    const wearDraft: SharedActiveWorkoutDraft = {
      ...serverDraft,
      blocks: [
        {
          exerciseId: ex.id,
          equipment: 'barbell',
          targetHint: null,
          defaultReps: 5,
          sets: [
            { uid: 's2', setType: 'normal', weightInput: '80', loadLabel: null, repsInput: '5', rirInput: '1', isCompleted: true, updatedAtMs: 200 },
            { uid: 's3', setType: 'normal', weightInput: '85', loadLabel: null, repsInput: '5', rirInput: '0', isCompleted: true, updatedAtMs: 300 },
          ],
        },
      ],
    };
    const fin = await ctx.app.request('/api/v1/live-workout/finish', {
      method: 'POST',
      headers,
      body: JSON.stringify({ source: 'wear', draft: wearDraft }),
    });
    expect(fin.status).toBe(201);
    const saved = (await fin.json()) as { sets: Array<{ setNumber: number; blockNote: string | null }> };
    expect(saved.sets).toHaveLength(2);
    expect(saved.sets[0]?.setNumber).toBe(1);
    expect(saved.sets[0]?.blockNote).toBe('Bajar lento');
  });

  it('regresión: setActiveWorkoutDraft(null) con store vacío no dispara PUT de borrado', async () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevDocument = (globalThis as { document?: unknown }).document;
    const prevFetch = globalThis.fetch;
    let putCount = 0;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') putCount += 1;
      return new Response(
        JSON.stringify({ revision: 1, updatedAt: 100, updatedBy: 'web', draft: null, exercises: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
      location: { pathname: '/' },
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as { document?: unknown }).document = {
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      resetActiveWorkoutDraftStoreForTests();
      const cleanup = initLiveWorkoutBackgroundSync();
      setActiveWorkoutDraft(null);
      await new Promise((r) => setTimeout(r, 20));
      expect(putCount).toBe(0);
      cleanup();
    } finally {
      globalThis.fetch = prevFetch;
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('regresión: expectedClientRequestId tras cierre offline no borra sesión nueva B del reloj', async () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevDocument = (globalThis as { document?: unknown }).document;
    const prevFetch = globalThis.fetch;

    const { ctx, token } = createTestApp();
    const ex = ctx.fitness.createExercise({
      name: 'Remo con barra',
      muscleGroup: 'back',
      equipment: 'barbell',
      loadMode: 'weight',
    });
    const headers = { 'X-Petao-Token': token, 'Content-Type': 'application/json' };

    const draftA: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_offline_clear_A',
      sessionKind: 'strength',
      routineId: null,
      name: 'Sesión A',
      dateIso: '2026-12-29',
      startedAt: 1766990000,
      notes: '',
      preWorkout: false,
      blocks: [
        {
          exerciseId: ex.id,
          equipment: 'barbell',
          targetHint: null,
          defaultReps: 8,
          sets: [
            {
              uid: 'sa1',
              setType: 'normal',
              weightInput: '70',
              loadLabel: null,
              repsInput: '8',
              rirInput: '2',
              isCompleted: true,
            },
          ],
        },
      ],
    };
    const draftB: SharedActiveWorkoutDraft = {
      ...draftA,
      clientRequestId: 'wk_offline_clear_B',
      name: 'Sesión B reloj',
      startedAt: 1766993600,
    };

    // Servidor ya tiene sesión B activa iniciada desde el reloj
    await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ baseRevision: 0, source: 'wear', forceReplace: true, draft: draftB }),
    });

    const sentPuts: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      if (method === 'PUT' && body) {
        sentPuts.push(body);
      }
      return ctx.app.request(url, {
        method,
        headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
        body: init?.body,
      });
    }) as typeof fetch;

    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
      location: { pathname: '/' },
      setTimeout: (cb: () => void, ms?: number) => {
        if (ms && ms <= 500) {
          cb();
          return 1;
        }
        return 1;
      },
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as { document?: unknown }).document = {
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      resetActiveWorkoutDraftStoreForTests();
      saveDraft(draftA);
      const cleanup = initLiveWorkoutBackgroundSync();
      // Cierre local de A mientras hay sesión B en el servidor
      setActiveWorkoutDraft(null);
      await new Promise((r) => setTimeout(r, 40));

      const clearPut = sentPuts.find((b) => b.draft === null);
      expect(clearPut?.expectedClientRequestId).toBe('wk_offline_clear_A');
      expect(ctx.liveWorkout.getState().draft?.clientRequestId).toBe('wk_offline_clear_B');
      cleanup();
    } finally {
      globalThis.fetch = prevFetch;
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('regresión: forceReplace: true no resucita una sesión ya guardada en fitness_workouts', async () => {
    const { ctx, token } = createTestApp();
    const ex = ctx.fitness.createExercise({
      name: 'Dominadas',
      muscleGroup: 'back',
      equipment: 'bodyweight',
      loadMode: 'bodyweight',
    });
    const headers = { 'X-Petao-Token': token, 'Content-Type': 'application/json' };

    const draft: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_saved_no_resurrect_1',
      sessionKind: 'strength',
      routineId: null,
      name: 'Espalda',
      dateIso: '2026-12-29',
      startedAt: 1766990000,
      notes: '',
      preWorkout: false,
      blocks: [
        {
          exerciseId: ex.id,
          equipment: 'bodyweight',
          targetHint: null,
          defaultReps: 10,
          sets: [
            {
              uid: 'sd1',
              setType: 'normal',
              weightInput: '0',
              loadLabel: null,
              repsInput: '10',
              rirInput: '1',
              isCompleted: true,
            },
          ],
        },
      ],
    };

    const finRes = await ctx.app.request('/api/v1/live-workout/finish', {
      method: 'POST',
      headers,
      body: JSON.stringify({ source: 'web', draft }),
    });
    expect(finRes.status).toBe(201);
    const revAfterFinish = ctx.liveWorkout.getState().revision;

    const resurrectRes = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        baseRevision: 0,
        source: 'wear',
        forceReplace: true,
        draft,
      }),
    });
    expect(resurrectRes.status).toBe(200);
    const stateAfter = (await resurrectRes.json()) as LiveWorkoutStateDTO;
    expect(stateAfter.draft).toBeNull();
    expect(stateAfter.revision).toBe(revAfterFinish);
  });

  it('regresión: mergeBlocks respeta el orden del ganador de metaUpdatedAtMs', () => {
    const base: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_block_order_1',
      sessionKind: 'strength',
      routineId: null,
      name: 'Full body',
      dateIso: '2026-12-29',
      startedAt: 1766990000,
      notes: '',
      preWorkout: false,
      blocks: [],
    };
    const blockA = {
      exerciseId: 1,
      equipment: 'barbell' as const,
      targetHint: null,
      defaultReps: 8,
      updatedAtMs: 1000,
      sets: [
        { uid: 'a1', setType: 'normal' as const, weightInput: '60', loadLabel: null, repsInput: '8', rirInput: '2', isCompleted: false, updatedAtMs: 1000 },
      ],
    };
    const blockB = {
      exerciseId: 2,
      equipment: 'dumbbell' as const,
      targetHint: null,
      defaultReps: 10,
      updatedAtMs: 1000,
      sets: [
        { uid: 'b1', setType: 'normal' as const, weightInput: '20', loadLabel: null, repsInput: '10', rirInput: '2', isCompleted: false, updatedAtMs: 1000 },
      ],
    };

    // Móvil (servidor) reordena a [B, A] con metaUpdatedAtMs más reciente (2000)
    const serverDraft: SharedActiveWorkoutDraft = {
      ...base,
      metaUpdatedAtMs: 2000,
      blocks: [blockB, blockA],
    };
    // Reloj (incoming) marca serie a1 como completada pero conserva orden antiguo [A, B] y metaUpdatedAtMs 1000
    const incomingWearDraft: SharedActiveWorkoutDraft = {
      ...base,
      metaUpdatedAtMs: 1000,
      blocks: [
        {
          ...blockA,
          sets: [{ ...blockA.sets[0]!, isCompleted: true, updatedAtMs: 3000 }],
        },
        blockB,
      ],
    };

    const merged = mergeLiveWorkoutDrafts(serverDraft, incomingWearDraft);
    expect(merged?.blocks.map((b) => b.exerciseId)).toEqual([2, 1]);
    expect(merged?.blocks[1]?.sets[0]?.isCompleted).toBe(true);
  });

  it('decisión 4: 2 bloques del mismo exerciseId con distinto block.uid no se cruzan al fusionar', () => {
    const base: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_same_ex_uid_1',
      sessionKind: 'strength',
      routineId: null,
      name: 'Fuerza',
      dateIso: '2026-12-30',
      startedAt: 1767000000,
      notes: '',
      preWorkout: false,
      metaUpdatedAtMs: 1000,
      structureUpdatedAtMs: 1000,
      blocks: [],
    };
    const blk1 = {
      uid: 'blk_1',
      exerciseId: 10,
      equipment: 'barbell' as const,
      targetHint: null,
      defaultReps: 8,
      blockNote: 'Bloque 1',
      updatedAtMs: 1000,
      sets: [
        { uid: 's1', setType: 'normal' as const, weightInput: '60', loadLabel: null, repsInput: '8', rirInput: '2', isCompleted: false, updatedAtMs: 1000 },
      ],
    };
    const blk2 = {
      uid: 'blk_2',
      exerciseId: 10,
      equipment: 'dumbbell' as const,
      targetHint: null,
      defaultReps: 10,
      blockNote: 'Bloque 2',
      updatedAtMs: 1000,
      sets: [
        { uid: 's2', setType: 'normal' as const, weightInput: '20', loadLabel: null, repsInput: '10', rirInput: '2', isCompleted: false, updatedAtMs: 1000 },
      ],
    };

    // Servidor tiene [blk_2, blk_1] con estructura más reciente; reloj tiene [blk_1, blk_2] y edita blk_2
    const serverDraft: SharedActiveWorkoutDraft = {
      ...base,
      structureUpdatedAtMs: 2000,
      blocks: [blk2, blk1],
    };
    const incomingWear: SharedActiveWorkoutDraft = {
      ...base,
      structureUpdatedAtMs: 1000,
      blocks: [
        { ...blk1, sets: [{ ...blk1.sets[0]!, isCompleted: true, updatedAtMs: 3000 }] },
        { ...blk2, blockNote: 'Bloque 2 actualizado', updatedAtMs: 3000 },
      ],
    };

    const merged = mergeLiveWorkoutDrafts(serverDraft, incomingWear);
    expect(merged?.blocks.map((b) => b.uid)).toEqual(['blk_2', 'blk_1']);
    expect(merged?.blocks[0]?.blockNote).toBe('Bloque 2 actualizado');
    expect(merged?.blocks[0]?.sets.map((s) => s.uid)).toEqual(['s2']);
    expect(merged?.blocks[1]?.blockNote).toBe('Bloque 1');
    expect(merged?.blocks[1]?.sets[0]?.isCompleted).toBe(true);
    expect(merged?.structureUpdatedAtMs).toBe(2000);
  });

  it('decisión 4: borrar un bloque emite tombstone block.uid e impide resurrección aunque el reloj añada serie concurrente', () => {
    const prevDraft: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_tombstone_blk_1',
      sessionKind: 'strength',
      routineId: null,
      name: 'Torso',
      dateIso: '2026-12-30',
      startedAt: 1767000000,
      notes: '',
      preWorkout: false,
      metaUpdatedAtMs: 1000,
      structureUpdatedAtMs: 1000,
      blocks: [
        {
          uid: 'blk_keep',
          exerciseId: 1,
          equipment: 'barbell',
          targetHint: null,
          defaultReps: 8,
          sets: [
            { uid: 'k1', setType: 'normal', weightInput: '70', loadLabel: null, repsInput: '8', rirInput: '2', isCompleted: true, updatedAtMs: 1000 },
          ],
        },
        {
          uid: 'blk_del',
          exerciseId: 2,
          equipment: 'dumbbell',
          targetHint: null,
          defaultReps: 10,
          sets: [
            { uid: 'd1', setType: 'normal', weightInput: '20', loadLabel: null, repsInput: '10', rirInput: '2', isCompleted: false, updatedAtMs: 1000 },
          ],
        },
      ],
    };

    // Web elimina blk_del -> stampDraftChanges sella structureUpdatedAtMs y añade blk_del + d1 a deletedItemUids
    const stamped = stampDraftChanges(
      prevDraft,
      { ...prevDraft, blocks: [prevDraft.blocks[0]!] },
      5000
    );
    expect(stamped.immediate).toBe(true);
    expect(stamped.draft.structureUpdatedAtMs).toBe(5000);
    expect(stamped.draft.deletedItemUids).toContain('blk_del');
    expect(stamped.draft.deletedItemUids).toContain('d1');

    // Reloj offline añade una serie d2 al bloque blk_del eliminado
    const wearConcurrent: SharedActiveWorkoutDraft = {
      ...prevDraft,
      structureUpdatedAtMs: 1000,
      blocks: [
        prevDraft.blocks[0]!,
        {
          ...prevDraft.blocks[1]!,
          sets: [
            ...prevDraft.blocks[1]!.sets,
            { uid: 'd2', setType: 'normal', weightInput: '22', loadLabel: null, repsInput: '8', rirInput: '1', isCompleted: true, updatedAtMs: 6000 },
          ],
        },
      ],
    };

    const merged = mergeLiveWorkoutDrafts(stamped.draft, wearConcurrent);
    expect(merged?.blocks.map((b) => b.uid)).toEqual(['blk_keep']);
    expect(merged?.deletedItemUids).toContain('blk_del');
  });

  it('decisión 4: structureUpdatedAtMs gobierna el orden de bloques independientemente de metaUpdatedAtMs', () => {
    const base: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_struct_vs_meta_1',
      sessionKind: 'strength',
      routineId: null,
      name: 'Original',
      dateIso: '2026-12-30',
      startedAt: 1767000000,
      notes: '',
      preWorkout: false,
      blocks: [],
    };
    const blockA = {
      uid: 'blk_a',
      exerciseId: 1,
      equipment: 'barbell' as const,
      targetHint: null,
      defaultReps: 8,
      sets: [
        { uid: 'a1', setType: 'normal' as const, weightInput: '60', loadLabel: null, repsInput: '8', rirInput: '2', isCompleted: false, updatedAtMs: 1000 },
      ],
    };
    const blockB = {
      uid: 'blk_b',
      exerciseId: 2,
      equipment: 'dumbbell' as const,
      targetHint: null,
      defaultReps: 10,
      sets: [
        { uid: 'b1', setType: 'normal' as const, weightInput: '20', loadLabel: null, repsInput: '10', rirInput: '2', isCompleted: false, updatedAtMs: 1000 },
      ],
    };

    // Servidor tiene estructura más nueva ([B, A], structureUpdatedAtMs: 3000) pero metaUpdatedAtMs más viejo (1000)
    const serverDraft: SharedActiveWorkoutDraft = {
      ...base,
      name: 'Nombre viejo',
      metaUpdatedAtMs: 1000,
      structureUpdatedAtMs: 3000,
      blocks: [blockB, blockA],
    };
    // Incoming edita metadatos (metaUpdatedAtMs: 5000) pero mantiene orden antiguo ([A, B], structureUpdatedAtMs: 1500)
    const incomingDraft: SharedActiveWorkoutDraft = {
      ...base,
      name: 'Nombre nuevo',
      metaUpdatedAtMs: 5000,
      structureUpdatedAtMs: 1500,
      blocks: [blockA, blockB],
    };

    const merged = mergeLiveWorkoutDrafts(serverDraft, incomingDraft);
    expect(merged?.name).toBe('Nombre nuevo');
    expect(merged?.metaUpdatedAtMs).toBe(5000);
    expect(merged?.structureUpdatedAtMs).toBe(3000);
    expect(merged?.blocks.map((b) => b.uid)).toEqual(['blk_b', 'blk_a']);
  });
});
