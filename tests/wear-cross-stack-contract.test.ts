import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { mulberry32 } from '../src/server/services/analytics/stats-rigor.js';
import { getTodayIsoMadrid } from '../src/server/utils/time.js';
import {
  computeTargetDefaultReps,
  mergeLiveWorkoutDrafts,
  stepRepsInput,
  stepWeightInput,
  toggleHalfRepInput,
} from '../src/shared/live-workout.js';
import {
  finishLiveWorkoutSchema,
  putLiveWorkoutSchema,
  redeemWearPairCodeSchema,
  startLiveWorkoutSchema,
} from '../src/shared/schemas/live-workout.js';
import type {
  ClimbingColorId,
  LiveWorkoutStateDTO,
  SharedActiveWorkoutDraft,
  SharedDraftClimbingRoute,
  SharedDraftExerciseBlock,
  SharedDraftSetRow,
} from '../src/shared/types.js';

const GOLDEN_PATH = path.resolve(
  process.cwd(),
  'wear/app/src/test/resources/golden-live-workout-contract.json'
);

const FIXED_DATE_ISO = '2026-12-30';
const FIXED_PREV_DATE_ISO = '2026-12-23';
const FIXED_UNIX_SEC = 1767096000;
const FIXED_UNIX_MS = 1767096000000;

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

function createTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-wear-contract-'));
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
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) {
    contexts.pop()?.dbCtx.sqlite.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Normaliza campos variables entre ejecuciones (tokens, IDs aleatorios, reloj actual)
 * para que el golden JSON sea 100 % determinista en local y en CI.
 */
function normalizeDynamicValues(
  input: unknown,
  todayIso: string,
  replacements: {
    tokens?: string[];
    uidMap?: Map<string, string>;
    reqIdMap?: Map<string, string>;
    tsBaseSec?: number;
    tsBaseMs?: number;
  }
): unknown {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    if (replacements.tokens?.includes(input)) return '<WEAR_TOKEN>';
    if (input === todayIso) return FIXED_DATE_ISO;
    if (replacements.reqIdMap?.has(input)) return replacements.reqIdMap.get(input)!;
    if (replacements.uidMap?.has(input)) return replacements.uidMap.get(input)!;
    if (input.startsWith('wk_')) {
      const next = `wk_norm_${(replacements.reqIdMap?.size ?? 0) + 1}`;
      replacements.reqIdMap?.set(input, next);
      return next;
    }
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => normalizeDynamicValues(item, todayIso, replacements));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (k === 'appVersion' && typeof v === 'string') {
        out[k] = '<APP_VERSION>';
      } else if (k === 'uid' && typeof v === 'string') {
        const map = replacements.uidMap;
        if (map && !map.has(v)) {
          map.set(v, `uid_norm_${map.size + 1}`);
        }
        out[k] = map?.get(v) ?? v;
      } else if (
        (k === 'updatedAt' ||
          k === 'createdAt' ||
          k === 'startedAt' ||
          k === 'completedAt' ||
          k === 'frozenFinishedAt') &&
        typeof v === 'number' &&
        v > 1_000_000_000
      ) {
        const base = replacements.tsBaseSec ?? v;
        out[k] = FIXED_UNIX_SEC + Math.round(v - base);
      } else if (
        (k === 'metaUpdatedAtMs' || k === 'structureUpdatedAtMs' || k === 'updatedAtMs') &&
        typeof v === 'number' &&
        v > 1_000_000_000_000
      ) {
        const base = replacements.tsBaseMs ?? v;
        out[k] = FIXED_UNIX_MS + Math.round(v - base);
      } else if (k === 'deletedItemUids' && Array.isArray(v)) {
        out[k] = v.map((uid) =>
          typeof uid === 'string' && replacements.uidMap?.has(uid)
            ? replacements.uidMap.get(uid)!
            : uid
        );
      } else {
        out[k] = normalizeDynamicValues(v, todayIso, replacements);
      }
    }
    return out;
  }
  return input;
}

function makeSet(
  uid: string,
  opts: Partial<SharedDraftSetRow> = {}
): SharedDraftSetRow {
  return {
    uid,
    setType: opts.setType ?? 'normal',
    weightInput: opts.weightInput ?? '60',
    loadLabel: opts.loadLabel ?? null,
    repsInput: opts.repsInput ?? '8',
    rirInput: opts.rirInput ?? '2',
    isCompleted: opts.isCompleted ?? false,
    completedAt: opts.completedAt ?? null,
    dirtyByUser: opts.dirtyByUser ?? false,
    updatedAtMs: opts.updatedAtMs ?? 1000,
  };
}

function makeBlock(
  exerciseId: number,
  sets: SharedDraftSetRow[],
  opts: Partial<SharedDraftExerciseBlock> = {}
): SharedDraftExerciseBlock {
  return {
    ...(opts.uid !== undefined ? { uid: opts.uid } : {}),
    exerciseId,
    equipment: opts.equipment ?? 'barbell',
    targetHint: opts.targetHint ?? null,
    defaultReps: opts.defaultReps ?? null,
    routineItemNotes: opts.routineItemNotes ?? null,
    ...(opts.blockNote !== undefined ? { blockNote: opts.blockNote } : {}),
    suggestedTarget: opts.suggestedTarget ?? null,
    sets,
    updatedAtMs: opts.updatedAtMs ?? 1000,
  };
}

function makeRoute(
  uid: string,
  opts: Partial<SharedDraftClimbingRoute> = {}
): SharedDraftClimbingRoute {
  return {
    uid,
    colors: opts.colors ?? ['green'],
    manualGradeInput: opts.manualGradeInput ?? '',
    attempts: opts.attempts ?? 1,
    isCompleted: opts.isCompleted ?? true,
    completedAt: opts.completedAt ?? null,
    notes: opts.notes ?? '',
    updatedAtMs: opts.updatedAtMs ?? 1000,
  };
}

function makeDraft(
  overrides: Partial<SharedActiveWorkoutDraft> = {}
): SharedActiveWorkoutDraft {
  return {
    clientRequestId: 'wk_vec_0001',
    sessionKind: 'strength',
    editingWorkoutId: null,
    routineId: 1,
    name: 'Torso',
    dateIso: FIXED_DATE_ISO,
    startedAt: 1700000100,
    frozenFinishedAt: null,
    frozenDurationMinutes: null,
    manualDurationInput: '',
    notes: '',
    perceivedDifficulty: null,
    alreadySyncedToHevy: false,
    preWorkout: false,
    recordItemTimestamps: true,
    restAlertSec: 120,
    blocks: [],
    climbingRoutes: [],
    climbingPlan: null,
    tacticalBriefing: null,
    metaUpdatedAtMs: 1000,
    structureUpdatedAtMs: 1000,
    ...overrides,
  };
}

interface MergeVector {
  id: string;
  server: SharedActiveWorkoutDraft | null;
  local: SharedActiveWorkoutDraft | null;
  expected: SharedActiveWorkoutDraft | null;
}

interface PureFnVector {
  id: string;
  fn: 'stepWeightInput' | 'stepRepsInput' | 'toggleHalfRepInput' | 'computeDefaultReps';
  inputStr?: string;
  delta?: number;
  minReps?: number;
  maxReps?: number | null;
  expected: string | number;
}

function buildDifferentialVectors(): { mergeVectors: MergeVector[]; pureVectors: PureFnVector[] } {
  const rng = mulberry32(20261230);
  const randInt = (min: number, max: number) => min + Math.floor(rng() * (max - min + 1));

  const mergeSpecs: Array<{
    id: string;
    server: SharedActiveWorkoutDraft | null;
    local: SharedActiveWorkoutDraft | null;
  }> = [
    {
      id: 'm01_null_local',
      server: makeDraft({ blocks: [makeBlock(1, [makeSet('s1')], { uid: 'b1' })] }),
      local: null,
    },
    {
      id: 'm02_null_server',
      server: null,
      local: makeDraft({ blocks: [makeBlock(1, [makeSet('s1')], { uid: 'b1' })] }),
    },
    {
      id: 'm03_different_client_request_id',
      server: makeDraft({ clientRequestId: 'wk_srv_1111' }),
      local: makeDraft({ clientRequestId: 'wk_loc_2222' }),
    },
    {
      id: 'm04_different_session_kind',
      server: makeDraft({ sessionKind: 'strength' }),
      local: makeDraft({ sessionKind: 'indoor_climbing' }),
    },
    {
      id: 'm05_concurrent_set_edits',
      server: makeDraft({
        blocks: [
          makeBlock(
            1,
            [
              makeSet('s1', { weightInput: '70', repsInput: '8', updatedAtMs: 1200 }),
              makeSet('s2', { weightInput: '75', repsInput: '9', updatedAtMs: 4000 }),
            ],
            { uid: 'b1', blockNote: 'Nota servidor', updatedAtMs: 5000 }
          ),
        ],
      }),
      local: makeDraft({
        blocks: [
          makeBlock(
            1,
            [
              makeSet('s1', { weightInput: '80', repsInput: '8', isCompleted: true, completedAt: 1700000500, updatedAtMs: 6000 }),
              makeSet('s2', { weightInput: '70', repsInput: '8', updatedAtMs: 1500 }),
            ],
            { uid: 'b1', blockNote: 'Nota local vieja', updatedAtMs: 2000 }
          ),
        ],
      }),
    },
    {
      id: 'm06_delete_set_tombstone',
      server: makeDraft({
        blocks: [makeBlock(1, [makeSet('s1'), makeSet('s2')], { uid: 'b1' })],
      }),
      local: makeDraft({
        blocks: [makeBlock(1, [makeSet('s2')], { uid: 'b1' })],
        deletedItemUids: ['s1'],
      }),
    },
    {
      id: 'm07_delete_block_tombstone_prevents_resurrection',
      server: makeDraft({
        blocks: [makeBlock(1, [makeSet('s1')], { uid: 'b1' })],
        deletedItemUids: ['b2'],
        structureUpdatedAtMs: 6000,
      }),
      local: makeDraft({
        blocks: [
          makeBlock(1, [makeSet('s1')], { uid: 'b1' }),
          makeBlock(2, [makeSet('s2'), makeSet('s3', { isCompleted: true, updatedAtMs: 9000 })], { uid: 'b2' }),
        ],
        structureUpdatedAtMs: 2000,
      }),
    },
    {
      id: 'm08_duplicate_exercise_with_uids_and_struct_ts',
      server: makeDraft({
        name: 'Viejo',
        metaUpdatedAtMs: 1000,
        structureUpdatedAtMs: 5000,
        blocks: [
          makeBlock(10, [makeSet('s2', { weightInput: '20' })], { uid: 'b2', equipment: 'dumbbell', updatedAtMs: 1000 }),
          makeBlock(10, [makeSet('s1', { weightInput: '60' })], { uid: 'b1', equipment: 'barbell', updatedAtMs: 1000 }),
        ],
      }),
      local: makeDraft({
        name: 'Nuevo',
        metaUpdatedAtMs: 7000,
        structureUpdatedAtMs: 2000,
        blocks: [
          makeBlock(10, [makeSet('s1', { weightInput: '62.5', isCompleted: true, updatedAtMs: 8000 })], { uid: 'b1', equipment: 'barbell', updatedAtMs: 3000 }),
          makeBlock(10, [makeSet('s2', { weightInput: '22', updatedAtMs: 8000 })], { uid: 'b2', equipment: 'dumbbell', blockNote: 'Codos dentro', updatedAtMs: 8000 }),
        ],
      }),
    },
    {
      id: 'm09_duplicate_exercise_legacy_without_uid',
      server: makeDraft({
        blocks: [
          makeBlock(10, [makeSet('a1', { isCompleted: true, updatedAtMs: 1000 })]),
          makeBlock(10, [makeSet('b1', { isCompleted: false, updatedAtMs: 1000 })]),
        ],
      }),
      local: makeDraft({
        blocks: [
          makeBlock(10, [makeSet('a1', { isCompleted: true, updatedAtMs: 2000 })]),
          makeBlock(10, [makeSet('b1', { isCompleted: true, updatedAtMs: 2000 })]),
        ],
      }),
    },
    {
      id: 'm10_rest_alert_server_newer',
      server: makeDraft({ restAlertSec: 90, metaUpdatedAtMs: 5000 }),
      local: makeDraft({ restAlertSec: 180, metaUpdatedAtMs: 2000 }),
    },
    {
      id: 'm11_rest_alert_local_zero_newer',
      server: makeDraft({ restAlertSec: 90, metaUpdatedAtMs: 2000 }),
      local: makeDraft({ restAlertSec: 0, metaUpdatedAtMs: 5000 }),
    },
    {
      id: 'm12_started_at_zero_local',
      server: makeDraft({ startedAt: 1700000100, routineId: 7 }),
      local: makeDraft({ startedAt: 0, routineId: null }),
    },
    {
      id: 'm13_started_at_both_zero',
      server: makeDraft({ startedAt: 0 }),
      local: makeDraft({ startedAt: 0 }),
    },
    {
      id: 'm14_indoor_climbing_concurrent_and_delete',
      server: makeDraft({
        sessionKind: 'indoor_climbing',
        name: 'Escalada indoor',
        climbingRoutes: [
          makeRoute('r1', { colors: ['blue'], attempts: 1, updatedAtMs: 1000 }),
          makeRoute('r2', { colors: ['yellow'], attempts: 3, notes: 'Paso dinámico', updatedAtMs: 5000 }),
          makeRoute('r3', { colors: ['green'], attempts: 2, updatedAtMs: 2000 }),
        ],
      }),
      local: makeDraft({
        sessionKind: 'indoor_climbing',
        name: 'Escalada indoor',
        climbingRoutes: [
          makeRoute('r2', { colors: ['yellow'], attempts: 2, updatedAtMs: 2000 }),
          makeRoute('r4', { colors: ['orange'], manualGradeInput: '6A', attempts: 1, updatedAtMs: 6000 }),
        ],
        deletedItemUids: ['r1'],
      }),
    },
    {
      id: 'm15_tie_timestamps_local_wins',
      server: makeDraft({
        name: 'Srv',
        metaUpdatedAtMs: 3000,
        structureUpdatedAtMs: 3000,
        blocks: [
          makeBlock(1, [makeSet('s1', { weightInput: '50', updatedAtMs: 3000 })], { uid: 'b1', blockNote: 'Srv', updatedAtMs: 3000 }),
        ],
      }),
      local: makeDraft({
        name: 'Loc',
        metaUpdatedAtMs: 3000,
        structureUpdatedAtMs: 3000,
        blocks: [
          makeBlock(1, [makeSet('s1', { weightInput: '55', updatedAtMs: 3000 })], { uid: 'b1', blockNote: 'Loc', updatedAtMs: 3000 }),
        ],
      }),
    },
    {
      id: 'm16_deleted_uids_filter_empty_and_bound_200',
      server: makeDraft({
        deletedItemUids: ['', ...Array.from({ length: 120 }, (_, i) => `del_srv_${i}`), ''],
        blocks: [makeBlock(1, [makeSet('del_srv_0'), makeSet('keep_1')], { uid: 'b1' })],
      }),
      local: makeDraft({
        deletedItemUids: ['', ...Array.from({ length: 110 }, (_, i) => `del_loc_${i}`), 'del_srv_10'],
        blocks: [makeBlock(1, [makeSet('keep_1'), makeSet('del_loc_109')], { uid: 'b1' })],
      }),
    },
    {
      id: 'm17_empty_secondary_block_not_resurrected',
      server: makeDraft({
        structureUpdatedAtMs: 1000,
        blocks: [
          makeBlock(1, [makeSet('s1')], { uid: 'b1' }),
          makeBlock(2, [makeSet('s2')], { uid: 'b2' }),
        ],
      }),
      local: makeDraft({
        structureUpdatedAtMs: 5000,
        blocks: [makeBlock(1, [makeSet('s1')], { uid: 'b1' })],
        deletedItemUids: ['s2'],
      }),
    },
    {
      id: 'm18_block_note_fallback_when_winner_omits',
      server: makeDraft({
        blocks: [makeBlock(1, [makeSet('s1')], { uid: 'b1', blockNote: 'Conservar', updatedAtMs: 1000 })],
      }),
      local: makeDraft({
        blocks: [makeBlock(1, [makeSet('s1')], { uid: 'b1', updatedAtMs: 5000 })],
      }),
    },
    {
      id: 'm19_block_note_empty_string_overrides',
      server: makeDraft({
        blocks: [makeBlock(1, [makeSet('s1')], { uid: 'b1', blockNote: 'Anterior', updatedAtMs: 1000 })],
      }),
      local: makeDraft({
        blocks: [makeBlock(1, [makeSet('s1')], { uid: 'b1', blockNote: '', updatedAtMs: 5000 })],
      }),
    },
    {
      id: 'm20_seeded_random_strength_merge',
      server: makeDraft({
        startedAt: 1700000000 + randInt(10, 500),
        restAlertSec: 60 * randInt(1, 3),
        metaUpdatedAtMs: 1000 * randInt(1, 5),
        structureUpdatedAtMs: 1000 * randInt(1, 5),
        blocks: [
          makeBlock(
            1,
            [
              makeSet('rs1', { weightInput: `${randInt(40, 100)}`, repsInput: `${randInt(5, 12)}`, updatedAtMs: 1000 * randInt(1, 9) }),
              makeSet('rs2', { weightInput: `${randInt(40, 100)}`, repsInput: `${randInt(5, 12)}`, updatedAtMs: 1000 * randInt(1, 9) }),
            ],
            { uid: 'rb1', updatedAtMs: 1000 * randInt(1, 9) }
          ),
        ],
      }),
      local: makeDraft({
        startedAt: 1700000000 + randInt(10, 500),
        restAlertSec: 60 * randInt(1, 3),
        metaUpdatedAtMs: 1000 * randInt(1, 5),
        structureUpdatedAtMs: 1000 * randInt(1, 5),
        blocks: [
          makeBlock(
            1,
            [
              makeSet('rs1', { weightInput: `${randInt(40, 100)}`, repsInput: `${randInt(5, 12)}`, isCompleted: true, updatedAtMs: 1000 * randInt(1, 9) }),
              makeSet('rs3', { weightInput: `${randInt(40, 100)}`, repsInput: `${randInt(5, 12)}`, updatedAtMs: 1000 * randInt(1, 9) }),
            ],
            { uid: 'rb1', updatedAtMs: 1000 * randInt(1, 9) }
          ),
        ],
      }),
    },
  ];

  const mergeVectors: MergeVector[] = mergeSpecs.map((spec) => ({
    ...spec,
    expected: mergeLiveWorkoutDrafts(spec.server, spec.local),
  }));

  const pureVectors: PureFnVector[] = [
    { id: 'p01_weight_comma', fn: 'stepWeightInput', inputStr: '80,5', delta: 2.5, expected: stepWeightInput('80,5', 2.5) },
    { id: 'p02_weight_clamp_zero', fn: 'stepWeightInput', inputStr: '1.25', delta: -2.5, expected: stepWeightInput('1.25', -2.5) },
    { id: 'p03_weight_clamp_max', fn: 'stepWeightInput', inputStr: '1999', delta: 5, expected: stepWeightInput('1999', 5) },
    { id: 'p04_weight_blank', fn: 'stepWeightInput', inputStr: '', delta: 2.5, expected: stepWeightInput('', 2.5) },
    { id: 'p05_weight_quarter', fn: 'stepWeightInput', inputStr: '20.25', delta: 1.25, expected: stepWeightInput('20.25', 1.25) },
    { id: 'p06_reps_inc', fn: 'stepRepsInput', inputStr: '8', delta: 1, expected: stepRepsInput('8', 1) },
    { id: 'p07_reps_half_preserve', fn: 'stepRepsInput', inputStr: '8,5', delta: 1, expected: stepRepsInput('8,5', 1) },
    { id: 'p08_reps_clamp_zero', fn: 'stepRepsInput', inputStr: '0.5', delta: -2, expected: stepRepsInput('0.5', -2) },
    { id: 'p09_reps_clamp_max', fn: 'stepRepsInput', inputStr: '4999.5', delta: 2, expected: stepRepsInput('4999.5', 2) },
    { id: 'p10_half_on', fn: 'toggleHalfRepInput', inputStr: '8', expected: toggleHalfRepInput('8') },
    { id: 'p11_half_off', fn: 'toggleHalfRepInput', inputStr: '8.5', expected: toggleHalfRepInput('8.5') },
    { id: 'p12_half_from_zero', fn: 'toggleHalfRepInput', inputStr: '0', expected: toggleHalfRepInput('0') },
    { id: 'p13_default_reps_half_up', fn: 'computeDefaultReps', minReps: 8, maxReps: 9, expected: computeTargetDefaultReps(8, 9) },
    { id: 'p14_default_reps_no_max', fn: 'computeDefaultReps', minReps: 10, maxReps: null, expected: computeTargetDefaultReps(10, null) },
    { id: 'p15_default_reps_floor_one', fn: 'computeDefaultReps', minReps: 0, maxReps: 0, expected: computeTargetDefaultReps(0, 0) },
  ];

  return { mergeVectors, pureVectors };
}

describe('contrato cruzado Backend TS ↔ Wear OS Kotlin', () => {
  it('verifica el golden JSON determinista y los esquemas Zod en sentido Wear → Backend', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));
    try {
    const ctx = createTestContext();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');

    // 1. Emparejamiento real POST /api/auth/wear-pair
    const issued = ctx.liveWorkout.issueWearPairingCode();
    const pairRes = await ctx.app.request('/api/auth/wear-pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: issued.code }),
    });
    expect(pairRes.status).toBe(200);
    const pairRaw = (await pairRes.json()) as {
      ok: boolean;
      token: string;
      appVersion: string;
      timeZone: string;
    };
    const token = pairRaw.token;
    const headers = {
      'X-Petao-Token': token,
      'Content-Type': 'application/json',
    };

    // 2. Poblar ejercicios de todos los loadMode
    const exWeight = ctx.fitness.createExercise({
      name: 'Press Banca Barra',
      muscleGroup: 'chest',
      equipment: 'barbell',
      loadMode: 'weight',
      notes: 'Retracción escapular',
    });
    const exAssisted = ctx.fitness.createExercise({
      name: 'Dominadas Asistidas',
      muscleGroup: 'back',
      equipment: 'machine',
      loadMode: 'assisted',
      notes: '0 kg equivale a peso corporal libre',
    });
    const exBodyweight = ctx.fitness.createExercise({
      name: 'Fondos Paralelas',
      muscleGroup: 'chest',
      equipment: 'bodyweight',
      loadMode: 'bodyweight',
    });
    const exOptions = ctx.fitness.createExercise({
      name: 'Face Pull Banda',
      muscleGroup: 'shoulders',
      equipment: 'band',
      loadMode: 'options',
      loadOptions: ['Ligera', 'Media', 'Fuerte'],
    });
    const exCustom = ctx.fitness.createExercise({
      name: 'Rueda Abdominal',
      muscleGroup: 'core',
      equipment: 'other',
      loadMode: 'custom_number',
      loadUnit: 'cm',
    });

    // 3. Sesión previa de fuerza (genera previousSession + lastBlockNote + assisted 0 kg)
    ctx.fitness.createWorkout({
      name: 'Fullbody Previo',
      dateIso: FIXED_PREV_DATE_ISO,
      durationMinutes: 55,
      perceivedDifficulty: 'just_right',
      sets: [
        {
          exerciseId: exWeight.id,
          equipment: 'barbell',
          setNumber: 1,
          setType: 'normal',
          weightKg: 80,
          reps: 8,
          rir: 2,
          blockNote: 'Hombros estables',
        },
        {
          exerciseId: exWeight.id,
          equipment: 'barbell',
          setNumber: 2,
          setType: 'normal',
          weightKg: 80,
          reps: 8,
          rir: 2,
          blockNote: 'Hombros estables',
        },
        {
          exerciseId: exAssisted.id,
          equipment: 'machine',
          setNumber: 1,
          setType: 'normal',
          weightKg: 0,
          reps: 10,
          rir: 1,
        },
        {
          exerciseId: exBodyweight.id,
          equipment: 'bodyweight',
          setNumber: 1,
          setType: 'normal',
          weightKg: 0,
          reps: 12,
          rir: 2,
        },
        {
          exerciseId: exOptions.id,
          equipment: 'band',
          setNumber: 1,
          setType: 'normal',
          weightKg: 0,
          loadLabel: 'Media',
          reps: 15,
          rir: 2,
        },
        {
          exerciseId: exCustom.id,
          equipment: 'other',
          setNumber: 1,
          setType: 'normal',
          weightKg: 120,
          reps: 10,
          rir: 2,
        },
      ],
    });

    // Sesión previa de escalada para enriquecer climbingPlan
    ctx.fitness.createWorkout({
      name: 'Boulder Previo',
      sessionKind: 'indoor_climbing',
      dateIso: FIXED_PREV_DATE_ISO,
      durationMinutes: 70,
      perceivedDifficulty: 'just_right',
      climbingRoutes: [
        { colors: ['green'] as ClimbingColorId[], attempts: 1, isCompleted: true },
        { colors: ['yellow'] as ClimbingColorId[], attempts: 2, isCompleted: true },
      ],
    });

    // 4. Rutina completa con todos los loadMode
    const routine = ctx.fitness.createRoutine({
      name: 'Fullbody Contrato',
      color: '#10b981',
      items: [
        { exerciseId: exWeight.id, targetSets: 2, targetRepsMin: 8, targetRepsMax: 9, notes: 'Pausa 1s' },
        { exerciseId: exAssisted.id, targetSets: 1, targetRepsMin: 8, targetRepsMax: 10 },
        { exerciseId: exBodyweight.id, targetSets: 1, targetRepsMin: 10, targetRepsMax: null },
        { exerciseId: exOptions.id, targetSets: 1, targetRepsMin: 12, targetRepsMax: 15 },
        { exerciseId: exCustom.id, targetSets: 1, targetRepsMin: 8, targetRepsMax: 12 },
      ],
    });

    // 5. GET /api/v1/routines
    const routinesRes = await ctx.app.request('/api/v1/routines', { headers });
    expect(routinesRes.status).toBe(200);
    const routinesRaw = await routinesRes.json();

    // 6. POST /api/v1/live-workout/start (strength)
    const startStrengthRes = await ctx.app.request('/api/v1/live-workout/start', {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionKind: 'strength', routineId: routine.id, source: 'wear' }),
    });
    expect(startStrengthRes.status).toBe(201);
    const startStrengthRaw = (await startStrengthRes.json()) as LiveWorkoutStateDTO;

    // 7. PUT /api/v1/live-workout (conflicto concurrente web + wear)
    const baseDraft = startStrengthRaw.draft!;
    const baseMs = baseDraft.metaUpdatedAtMs ?? Date.now();
    const s1Uid = baseDraft.blocks[0]!.sets[0]!.uid;
    const s2Uid = baseDraft.blocks[0]!.sets[1]!.uid;

    const webPutRes = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        baseRevision: startStrengthRaw.revision,
        source: 'web',
        draft: {
          ...baseDraft,
          blocks: baseDraft.blocks.map((b, idx) =>
            idx === 0
              ? {
                  ...b,
                  blockNote: 'Nota web concurrente',
                  updatedAtMs: baseMs + 2000,
                  sets: b.sets.map((s) =>
                    s.uid === s2Uid ? { ...s, weightInput: '82.5', updatedAtMs: baseMs + 2500 } : s
                  ),
                }
              : b
          ),
        },
      }),
    });
    expect(webPutRes.status).toBe(200);

    const wearPutRes = await ctx.app.request('/api/v1/live-workout', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        baseRevision: startStrengthRaw.revision,
        source: 'wear',
        draft: {
          ...baseDraft,
          blocks: baseDraft.blocks.map((b, idx) =>
            idx === 0
              ? {
                  ...b,
                  updatedAtMs: baseMs + 1000,
                  sets: b.sets.map((s) =>
                    s.uid === s1Uid
                      ? { ...s, isCompleted: true, completedAt: startStrengthRaw.updatedAt, updatedAtMs: baseMs + 3000 }
                      : s
                  ),
                }
              : b
          ),
        },
      }),
    });
    expect(wearPutRes.status).toBe(200);
    const conflictPutRaw = (await wearPutRes.json()) as LiveWorkoutStateDTO;

    // 8. GET /api/v1/live-workout?sinceRevision=... -> unchanged: true
    const unchangedRes = await ctx.app.request(
      `/api/v1/live-workout?sinceRevision=${conflictPutRaw.revision}`,
      { headers }
    );
    expect(unchangedRes.status).toBe(200);
    const unchangedRaw = await unchangedRes.json();

    // 9. POST /api/v1/live-workout/start (indoor_climbing)
    const startClimbRes = await ctx.app.request('/api/v1/live-workout/start', {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionKind: 'indoor_climbing', source: 'wear' }),
    });
    expect(startClimbRes.status).toBe(201);
    const startClimbRaw = (await startClimbRes.json()) as LiveWorkoutStateDTO;

    // 10. Normalización determinista de respuestas reales HTTP
    const normCtx = {
      tokens: [token],
      uidMap: new Map<string, string>(),
      reqIdMap: new Map<string, string>(),
      tsBaseSec: startStrengthRaw.updatedAt,
      tsBaseMs: baseMs,
    };

    const httpResponses = {
      wearPair: normalizeDynamicValues(pairRaw, todayIso, normCtx),
      routines: normalizeDynamicValues(routinesRaw, todayIso, {
        ...normCtx,
        tsBaseSec:
          (routinesRaw as { items?: Array<{ createdAt?: number }> }).items?.[0]?.createdAt ??
          startStrengthRaw.updatedAt,
      }),
      startStrength: normalizeDynamicValues(startStrengthRaw, todayIso, normCtx),
      conflictPut: normalizeDynamicValues(conflictPutRaw, todayIso, normCtx),
      unchangedPoll: normalizeDynamicValues(unchangedRaw, todayIso, normCtx),
      startClimbing: normalizeDynamicValues(startClimbRaw, todayIso, {
        ...normCtx,
        tsBaseSec: startClimbRaw.updatedAt,
        tsBaseMs: startClimbRaw.draft?.metaUpdatedAtMs ?? baseMs,
      }),
    };

    // 11. Validar sentido inverso Wear -> Backend Zod (encodeDefaults = true)
    expect(redeemWearPairCodeSchema.safeParse({ code: '123456' }).success).toBe(true);
    expect(
      startLiveWorkoutSchema.safeParse({ sessionKind: 'strength', routineId: null, source: 'wear' })
        .success
    ).toBe(true);
    expect(
      putLiveWorkoutSchema.safeParse({
        baseRevision: 1,
        source: 'wear',
        forceReplace: false,
        expectedClientRequestId: null,
        draft: {
          clientRequestId: 'wk_wear_roundtrip',
          sessionKind: 'strength',
          editingWorkoutId: null,
          routineId: null,
          name: 'Vacía',
          dateIso: FIXED_DATE_ISO,
          startedAt: FIXED_UNIX_SEC,
          frozenFinishedAt: null,
          frozenDurationMinutes: null,
          manualDurationInput: '',
          notes: '',
          perceivedDifficulty: null,
          alreadySyncedToHevy: false,
          preWorkout: false,
          recordItemTimestamps: true,
          restAlertSec: null,
          blocks: [],
          climbingRoutes: [],
          climbingPlan: null,
          tacticalBriefing: null,
          metaUpdatedAtMs: null,
          structureUpdatedAtMs: null,
          deletedItemUids: null,
        },
      }).success
    ).toBe(true);
    const finishNullDraft = finishLiveWorkoutSchema.safeParse({
      source: 'wear',
      perceivedDifficulty: null,
      draft: null,
    });
    expect(finishNullDraft.success).toBe(true);
    if (finishNullDraft.success) {
      expect(finishNullDraft.data.draft).toBeUndefined();
    }
    expect(
      finishLiveWorkoutSchema.safeParse({
        source: 'wear',
        perceivedDifficulty: 'hard',
        draft: startStrengthRaw.draft,
      }).success
    ).toBe(true);

    // 12. 35 vectores diferenciales deterministas
    const { mergeVectors, pureVectors } = buildDifferentialVectors();
    expect(mergeVectors).toHaveLength(20);
    expect(pureVectors).toHaveLength(15);

    const goldenPayload = {
      schemaVersion: 1,
      httpResponses,
      mergeVectors,
      pureVectors,
    };

    const canonicalPayload = JSON.parse(JSON.stringify(goldenPayload));

    if (process.env.UPDATE_GOLDEN === '1' || !fs.existsSync(GOLDEN_PATH)) {
      fs.mkdirSync(path.dirname(GOLDEN_PATH), { recursive: true });
      fs.writeFileSync(GOLDEN_PATH, `${JSON.stringify(canonicalPayload, null, 2)}\n`, 'utf8');
    }

    const committed = JSON.parse(fs.readFileSync(GOLDEN_PATH, 'utf8'));
    expect(canonicalPayload).toEqual(committed);
    } finally {
      vi.useRealTimers();
    }
  });
});
