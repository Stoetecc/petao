import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { rirToHevyRpe, scoreTemplateMatch, translateEsFitnessText } from '../src/server/services/hevy.js';
import type {
  FitnessExerciseDTO,
  FitnessWorkoutDTO,
  HevyMappingTargetDTO,
  HevyStatusDTO,
  HevyTemplateDTO,
  SettingsDTO,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-hevy-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
    fetchImpl,
  });
  contexts.push(ctx);
  return ctx;
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  return res.headers.get('set-cookie')!.split(';')[0]!;
}

afterEach(() => {
  while (contexts.length > 0) {
    const ctx = contexts.pop();
    ctx?.dbCtx.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Hevy Integration', () => {
  it('convierte RIR a RPE respetando el enum cerrado de Hevy', () => {
    expect(rirToHevyRpe(0)).toBe(10);
    expect(rirToHevyRpe(0.5)).toBe(9.5);
    expect(rirToHevyRpe(2)).toBe(8);
    expect(rirToHevyRpe(3)).toBe(7);
    expect(rirToHevyRpe(3.5)).toBe(7); // 6.5 no existe en Hevy
    expect(rirToHevyRpe(4)).toBe(6);
    expect(rirToHevyRpe(5)).toBeNull();
    expect(rirToHevyRpe(null)).toBeNull();
  });

  it('empareja ejercicios en español con plantillas oficiales en inglés y distingue cable/machine/equipment', () => {
    expect(translateEsFitnessText('Jalón al pecho')).toEqual(
      expect.arrayContaining(['lat', 'pulldown'])
    );

    const benchBarbell: HevyTemplateDTO = {
      id: '79D0BB3A',
      title: 'Bench Press (Barbell)',
      type: 'weight_reps',
      primaryMuscleGroup: 'chest',
      secondaryMuscles: ['triceps', 'shoulders'],
      equipment: 'barbell',
      isCustom: false,
      thumbnailUrl: null,
    };
    const benchDumbbell: HevyTemplateDTO = {
      id: '3601968B',
      title: 'Bench Press (Dumbbell)',
      type: 'weight_reps',
      primaryMuscleGroup: 'chest',
      secondaryMuscles: ['triceps', 'shoulders'],
      equipment: 'dumbbell',
      isCustom: false,
      thumbnailUrl: null,
    };
    const latCable: HevyTemplateDTO = {
      id: '6A6C31A5',
      title: 'Lat Pulldown (Cable)',
      type: 'weight_reps',
      primaryMuscleGroup: 'lats',
      secondaryMuscles: ['biceps'],
      equipment: 'machine',
      isCustom: false,
      thumbnailUrl: null,
    };
    const latMachine: HevyTemplateDTO = {
      id: '473CF5B8',
      title: 'Lat Pulldown (Machine)',
      type: 'weight_reps',
      primaryMuscleGroup: 'lats',
      secondaryMuscles: ['biceps'],
      equipment: 'machine',
      isCustom: false,
      thumbnailUrl: null,
    };
    const dipsAssisted: HevyTemplateDTO = {
      id: '4B4BF8C2',
      title: 'Triceps Dip (Assisted)',
      type: 'bodyweight_assisted',
      primaryMuscleGroup: 'triceps',
      secondaryMuscles: ['chest'],
      equipment: 'machine',
      isCustom: false,
      thumbnailUrl: null,
    };

    const scoreDb = scoreTemplateMatch(
      {
        exerciseName: 'Press banca',
        muscleGroup: 'chest',
        primarySubgroups: ['chest_mid'],
        loadMode: 'weight',
        effectiveEquipment: 'dumbbell',
      },
      benchDumbbell
    );
    const scoreBb = scoreTemplateMatch(
      {
        exerciseName: 'Press banca',
        muscleGroup: 'chest',
        primarySubgroups: ['chest_mid'],
        loadMode: 'weight',
        effectiveEquipment: 'dumbbell',
      },
      benchBarbell
    );
    expect(scoreDb.score).toBeGreaterThan(scoreBb.score);
    expect(scoreDb.score).toBeGreaterThanOrEqual(0.72);

    const scoreCable = scoreTemplateMatch(
      {
        exerciseName: 'Jalón al pecho',
        muscleGroup: 'back',
        primarySubgroups: ['back_lats'],
        loadMode: 'weight',
        effectiveEquipment: 'cable',
      },
      latCable
    );
    const scoreMac = scoreTemplateMatch(
      {
        exerciseName: 'Jalón al pecho',
        muscleGroup: 'back',
        primarySubgroups: ['back_lats'],
        loadMode: 'weight',
        effectiveEquipment: 'cable',
      },
      latMachine
    );
    expect(scoreCable.score).toBeGreaterThan(scoreMac.score);

    const scoreAssisted = scoreTemplateMatch(
      {
        exerciseName: 'Fondos',
        muscleGroup: 'triceps',
        primarySubgroups: ['triceps_lateral_medial'],
        loadMode: 'assisted',
        effectiveEquipment: null,
      },
      dipsAssisted
    );
    expect(scoreAssisted.score).toBeGreaterThanOrEqual(0.72);

    const squatBarbell: HevyTemplateDTO = {
      id: 'D04AC939',
      title: 'Squat (Barbell)',
      type: 'weight_reps',
      primaryMuscleGroup: 'quadriceps',
      secondaryMuscles: ['glutes'],
      equipment: 'barbell',
      isCustom: false,
      thumbnailUrl: null,
    };
    const frontSquat: HevyTemplateDTO = {
      id: '5046D0A9',
      title: 'Front Squat',
      type: 'weight_reps',
      primaryMuscleGroup: 'quadriceps',
      secondaryMuscles: ['glutes'],
      equipment: 'barbell',
      isCustom: false,
      thumbnailUrl: null,
    };
    const fullSquat: HevyTemplateDTO = {
      id: '1283BBA6',
      title: 'Full Squat',
      type: 'weight_reps',
      primaryMuscleGroup: 'quadriceps',
      secondaryMuscles: ['glutes'],
      equipment: 'barbell',
      isCustom: false,
      thumbnailUrl: null,
    };
    const squatTarget = {
      exerciseName: 'Sentadilla libre',
      muscleGroup: 'quads' as const,
      primarySubgroups: ['quads_vasti' as const],
      loadMode: 'weight' as const,
      effectiveEquipment: 'barbell' as const,
    };
    expect(scoreTemplateMatch(squatTarget, squatBarbell).score).toBeGreaterThan(
      scoreTemplateMatch(squatTarget, frontSquat).score
    );
    expect(scoreTemplateMatch(squatTarget, squatBarbell).score).toBeGreaterThan(
      scoreTemplateMatch(squatTarget, fullSquat).score
    );

    const latCloseGrip: HevyTemplateDTO = {
      id: '4E5257DE',
      title: 'Lat Pulldown - Close Grip (Cable)',
      type: 'weight_reps',
      primaryMuscleGroup: 'lats',
      secondaryMuscles: ['biceps'],
      equipment: 'machine',
      isCustom: false,
      thumbnailUrl: null,
    };
    const latTarget = {
      exerciseName: 'Jalón al pecho',
      muscleGroup: 'back' as const,
      primarySubgroups: ['back_lats' as const],
      loadMode: 'weight' as const,
      effectiveEquipment: 'cable' as const,
    };
    expect(scoreTemplateMatch(latTarget, latCable).score).toBeGreaterThan(
      scoreTemplateMatch(latTarget, latCloseGrip).score
    );

    const seatedRowMachine: HevyTemplateDTO = {
      id: '1DF4A847',
      title: 'Seated Row (Machine)',
      type: 'weight_reps',
      primaryMuscleGroup: 'upper_back',
      secondaryMuscles: ['biceps'],
      equipment: 'machine',
      isCustom: false,
      thumbnailUrl: null,
    };
    const invertedRow: HevyTemplateDTO = {
      id: '425805F4',
      title: 'Inverted Row',
      type: 'reps_only',
      primaryMuscleGroup: 'upper_back',
      secondaryMuscles: ['biceps'],
      equipment: 'machine',
      isCustom: false,
      thumbnailUrl: null,
    };
    const rowTarget = {
      exerciseName: 'Remo',
      muscleGroup: 'back' as const,
      primarySubgroups: ['back_upper' as const],
      loadMode: 'weight' as const,
      effectiveEquipment: 'machine' as const,
    };
    expect(scoreTemplateMatch(rowTarget, seatedRowMachine).score).toBeGreaterThan(
      scoreTemplateMatch(rowTarget, invertedRow).score + 0.3
    );
  });

  it('sincroniza catálogo, deja pendientes entrenos sin mapeo, auto-sube como borrador privado sin notas ni sobrescribir al editar', async () => {
    const capturedCalls: Array<{
      method: string;
      path: string;
      headers: Record<string, string>;
      body: unknown;
    }> = [];
    let workoutSeq = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      const method = (init?.method ?? 'GET').toUpperCase();
      const headersObj: Record<string, string> = {};
      if (init?.headers) {
        new Headers(init.headers).forEach((v, k) => {
          headersObj[k] = v;
        });
      }
      const parsedBody =
        typeof init?.body === 'string' && init.body.length > 0 ? JSON.parse(init.body) : null;
      capturedCalls.push({ method, path: url.pathname + url.search, headers: headersObj, body: parsedBody });

      if (url.pathname === '/v1/user/info') {
        return new Response(
          JSON.stringify({
            data: {
              id: 'u-1',
              username: 'test_lifter',
              name: 'Test Lifter',
              url: 'https://hevy.com/user/test_lifter',
              weight_unit: 'kg',
              distance_unit: 'kilometers',
              is_pro: true,
            },
          }),
          { status: 200 }
        );
      }
      if (url.pathname === '/v1/workouts/count') {
        return new Response(JSON.stringify({ workout_count: 0 }), { status: 200 });
      }
      if (url.pathname === '/v1/exercise_templates' && method === 'GET') {
        const page = Number(url.searchParams.get('page') ?? '1');
        if (page === 1) {
          return new Response(
            JSON.stringify({
              page: 1,
              page_count: 2,
              exercise_templates: [
                {
                  id: '3601968B',
                  title: 'Bench Press (Dumbbell)',
                  type: 'weight_reps',
                  primary_muscle_group: 'chest',
                  secondary_muscle_groups: ['triceps'],
                  equipment: 'dumbbell',
                  is_custom: false,
                  thumbnail_url: 'https://pump-app.s3.eu-west-2.amazonaws.com/bench.jpg',
                },
                {
                  id: '99D5F10E',
                  title: 'Plank',
                  type: 'duration',
                  primary_muscle_group: 'abdominals',
                  secondary_muscle_groups: [],
                  equipment: 'none',
                  is_custom: false,
                  thumbnail_url: null,
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            page: 2,
            page_count: 2,
            exercise_templates: [
              {
                id: 'DCF3B31B',
                title: 'Crunch',
                type: 'reps_only',
                primary_muscle_group: 'abdominals',
                secondary_muscle_groups: [],
                equipment: 'none',
                is_custom: false,
                thumbnail_url: null,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.pathname === '/v1/exercise_templates' && method === 'POST') {
        return new Response(JSON.stringify({ id: 'CUSTOM-PELOTA-1' }), { status: 200 });
      }
      if (url.pathname === '/v1/workouts' && method === 'POST') {
        workoutSeq += 1;
        return new Response(
          JSON.stringify({
            workout: [{ id: `hevy-w-${workoutSeq}` }],
          }),
          { status: 201 }
        );
      }
      if (url.pathname.startsWith('/v1/workouts/') && method === 'PUT') {
        const wid = url.pathname.split('/').pop();
        return new Response(JSON.stringify({ id: wid }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    };

    const ctx = createTestContext(mockFetch);
    const cookie = await loginCookie(ctx);

    // 1. Configurar Hevy en ajustes y probar/sincronizar catálogo paginado
    const saveRes = await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        hevyEnabled: true,
        hevyAutoSyncWorkouts: true,
        hevyApiKey: 'hevy-test-key-uuid',
      }),
    });
    expect(saveRes.status).toBe(200);
    const settingsDto = (await saveRes.json()) as SettingsDTO;
    expect(settingsDto.hevyEnabled).toBe(true);
    expect(settingsDto.hevyApiKeyConfigured).toBe(true);
    expect(settingsDto.hevyApiKeyMasked).not.toContain('hevy-test-key-uuid');

    const testRes = await ctx.app.request('/api/settings/hevy/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({}),
    });
    expect(testRes.status).toBe(200);
    const testBody = (await testRes.json()) as { ok: boolean; status: HevyStatusDTO };
    expect(testBody.status.account?.username).toBe('test_lifter');
    expect(testBody.status.templatesCount).toBe(3);

    // 2. Crear ejercicios en Petao (uno mapeable a oficial, uno de duración, uno custom)
    const ex1Res = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Press banca',
        muscleGroup: 'chest',
        equipment: null,
      }),
    });
    const ex1 = (await ex1Res.json()) as FitnessExerciseDTO;

    const ex2Res = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Isquiotibiales con pelota',
        muscleGroup: 'calves',
        equipment: 'other',
        loadMode: 'options',
        loadUnit: 'Pelota',
        loadOptions: ['2 piernas', '1 pierna'],
      }),
    });
    const ex2 = (await ex2Res.json()) as FitnessExerciseDTO;

    const ex3Res = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Plancha',
        muscleGroup: 'core',
        equipment: 'bodyweight',
        loadMode: 'bodyweight',
      }),
    });
    const ex3 = (await ex3Res.json()) as FitnessExerciseDTO;

    // 3. Guardar sesión con notas y loadLabel antes de mapear -> debe quedar pending_mapping sin llamar POST /v1/workouts
    const historicalStart = 1_760_000_000;
    const historicalEnd = 1_760_003_600;
    const wRes = await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Torso A',
        dateIso: '2025-10-09',
        startedAt: historicalStart,
        finishedAt: historicalEnd,
        notes: 'Nota privada que NO debe salir en Hevy',
        sets: [
          {
            exerciseId: ex1.id,
            equipment: 'dumbbell',
            setType: 'normal',
            weightKg: 30,
            reps: 10,
            rir: 2,
            isCompleted: true,
          },
          {
            exerciseId: ex2.id,
            equipment: 'other',
            setType: 'normal',
            weightKg: 0,
            loadLabel: '1 pierna',
            reps: 12,
            rir: 1,
            isCompleted: true,
          },
          {
            exerciseId: ex3.id,
            equipment: 'bodyweight',
            setType: 'normal',
            weightKg: 0,
            reps: 45,
            rir: null,
            isCompleted: true,
          },
        ],
      }),
    });
    expect(wRes.status).toBe(201);
    const createdWorkout = (await wRes.json()) as FitnessWorkoutDTO;
    expect(createdWorkout.hevySync?.status).toBe('pending_mapping');
    expect(createdWorkout.hevySync?.unmappedExercises.length).toBe(3);
    expect(capturedCalls.some((c) => c.path === '/v1/workouts' && c.method === 'POST')).toBe(false);

    // Verificar que listMappingTargets descubre Press banca con equipmentKey 'dumbbell'
    const mapListRes = await ctx.app.request('/api/settings/hevy/mappings', {
      headers: { Cookie: cookie },
    });
    const mapListBody = (await mapListRes.json()) as { items: HevyMappingTargetDTO[] };
    const benchTarget = mapListBody.items.find((t) => t.exerciseId === ex1.id);
    expect(benchTarget?.equipmentKey).toBe('dumbbell');
    expect(benchTarget?.suggestions[0]?.template.id).toBe('3601968B');

    // 4. Mapear Press banca y Plancha -> aún falta ex2, así que sigue pending_mapping
    const putMapRes = await ctx.app.request('/api/settings/hevy/mappings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        items: [
          { exerciseId: ex1.id, equipmentKey: 'dumbbell', hevyTemplateId: '3601968B' },
          { exerciseId: ex3.id, equipmentKey: 'bodyweight', hevyTemplateId: '99D5F10E' },
        ],
      }),
    });
    expect(putMapRes.status).toBe(200);
    const putMapBody = (await putMapRes.json()) as { retriedWorkouts: number };
    expect(putMapBody.retriedWorkouts).toBe(0);

    // 5. Crear ejercicio custom para ex2 -> auto-sube el entreno pendiente!
    const customRes = await ctx.app.request('/api/settings/hevy/custom-exercise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        exerciseId: ex2.id,
        equipmentKey: 'other',
        title: 'Isquiotibiales con pelota',
        exerciseType: 'reps_only',
        equipmentCategory: 'other',
        muscleGroup: 'hamstrings',
      }),
    });
    expect(customRes.status).toBe(201);
    const customBody = (await customRes.json()) as { retriedWorkouts: number };
    expect(customBody.retriedWorkouts).toBe(1);

    const postWorkoutCall = capturedCalls.find(
      (c) => c.method === 'POST' && c.path === '/v1/workouts'
    );
    expect(postWorkoutCall).toBeDefined();
    expect(postWorkoutCall!.headers['api-key']).toBe('hevy-test-key-uuid');

    const sent = postWorkoutCall!.body as {
      workout: {
        title: string;
        description: null;
        start_time: string;
        end_time: string;
        is_private: boolean;
        exercises: Array<{
          exercise_template_id: string;
          notes?: unknown;
          pinned_notes?: unknown;
          sets: Array<{
            weight_kg: number | null;
            reps: number | null;
            duration_seconds: number | null;
            rpe: number | null;
          }>;
        }>;
      };
    };

    // Garantía de cero notas, borrador privado y timestamps históricos originales
    expect(sent.workout.title).toBe('Torso A');
    expect(sent.workout.description).toBeNull();
    expect(sent.workout.start_time).toBe(new Date(historicalStart * 1000).toISOString());
    expect(sent.workout.end_time).toBe(new Date(historicalEnd * 1000).toISOString());
    expect(sent.workout.is_private).toBe(true);
    expect(sent.workout.exercises).toHaveLength(3);
    for (const exPayload of sent.workout.exercises) {
      expect(exPayload.notes).toBeUndefined();
      expect(exPayload.pinned_notes).toBeUndefined();
    }
    expect(sent.workout.exercises[0]!.sets[0]).toMatchObject({
      weight_kg: 30,
      reps: 10,
      rpe: 8,
    });
    expect(sent.workout.exercises[1]!.sets[0]).toMatchObject({
      weight_kg: null,
      reps: 12,
      rpe: 9,
    });
    expect(sent.workout.exercises[2]!.sets[0]).toMatchObject({
      weight_kg: null,
      reps: null,
      duration_seconds: 45,
      rpe: null,
    });

    // 6. Editar entreno en Petao NO debe enviar PUT ni POST a Hevy (subida de un solo sentido)
    const callsBeforePatch = capturedCalls.length;
    const patchRes = await ctx.app.request(`/api/fitness/workouts/${createdWorkout.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Torso A (Editado)',
        notes: 'Seguirá sin enviarse',
      }),
    });
    expect(patchRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 40));

    expect(capturedCalls.length).toBe(callsBeforePatch);
    expect(capturedCalls.some((c) => c.method === 'PUT')).toBe(false);

    // 7. Subida manual individual sobre sesión ya sincronizada crea un POST nuevo con is_private: true
    const forcePostRes = await ctx.app.request(`/api/fitness/workouts/${createdWorkout.id}/hevy-sync`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(forcePostRes.status).toBe(200);
    const workoutPostCalls = capturedCalls.filter(
      (c) => c.method === 'POST' && c.path === '/v1/workouts'
    );
    expect(workoutPostCalls).toHaveLength(2);
    expect(
      (workoutPostCalls[1]!.body as { workout: { title: string; is_private: boolean } }).workout
    ).toMatchObject({
      title: 'Torso A (Editado)',
      is_private: true,
    });

    // 8. El endpoint masivo sync-workouts ya no existe
    const batchRes = await ctx.app.request('/api/settings/hevy/sync-workouts', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(batchRes.status).toBe(404);
  });

  it('soporta respuesta en texto plano al crear ejercicio personalizado en Hevy y evita duplicados', async () => {
    let customPostCount = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.pathname === '/v1/exercise_templates' && method === 'POST') {
        customPostCount += 1;
        return new Response('b40481c6-1e9e-4801-bd48-6e4a6b2670a4', {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      if (url.pathname === '/v1/workouts' && method === 'POST') {
        return new Response(JSON.stringify({ workout: [{ id: 'hevy-plain-w-1' }] }), { status: 201 });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    };

    const ctx = createTestContext(mockFetch);
    const cookie = await loginCookie(ctx);

    await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        hevyEnabled: true,
        hevyAutoSyncWorkouts: true,
        hevyApiKey: 'hevy-test-key-uuid',
      }),
    });

    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Rotación externa de hombro tumbado de lado',
        muscleGroup: 'shoulders',
        equipment: 'dumbbell',
      }),
    });
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Hombro',
        dateIso: '2025-10-12',
        startedAt: 1_760_250_000,
        finishedAt: 1_760_253_600,
        sets: [{ exerciseId: ex.id, equipment: 'dumbbell', reps: 15, weightKg: 4, isCompleted: true }],
      }),
    });

    const customRes = await ctx.app.request('/api/settings/hevy/custom-exercise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        exerciseId: ex.id,
        equipmentKey: 'dumbbell',
        title: 'Rotación externa de hombro tumbado de lado',
        exerciseType: 'weight_reps',
        equipmentCategory: 'dumbbell',
        muscleGroup: 'shoulders',
      }),
    });
    expect(customRes.status).toBe(201);
    const customBody = (await customRes.json()) as {
      ok: boolean;
      template: HevyTemplateDTO;
      retriedWorkouts: number;
    };
    expect(customBody.template.id).toBe('b40481c6-1e9e-4801-bd48-6e4a6b2670a4');
    expect(customBody.retriedWorkouts).toBe(1);
    expect(customPostCount).toBe(1);

    // Segundo intento con el mismo título reutiliza la plantilla cacheada sin llamar a POST otra vez
    const retryRes = await ctx.app.request('/api/settings/hevy/custom-exercise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        exerciseId: ex.id,
        equipmentKey: 'dumbbell',
        title: 'Rotación externa de hombro tumbado de lado',
        exerciseType: 'weight_reps',
        equipmentCategory: 'dumbbell',
        muscleGroup: 'shoulders',
      }),
    });
    expect(retryRes.status).toBe(201);
    expect(customPostCount).toBe(1);
  });

  it('escribe la obsesión reciente (7d) sin repetir entre posts y sin quemar canción si falla la red', async () => {
    let trazaSyncCalls = 0;
    const requestedWindows: Array<{ id: string; from?: number; to?: number; topLimit?: number }> = [];
    const postedWorkouts: Array<{ title: string; description: unknown; is_private: boolean }> = [];
    let failNextWorkoutPost = false;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      );
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.origin === 'https://traza.example.local') {
        if (url.pathname === '/api/v1/music/sync' && method === 'POST') {
          trazaSyncCalls += 1;
          return new Response(JSON.stringify({ ok: true, synced: true }), { status: 200 });
        }
        if (url.pathname === '/api/v1/music/windows/batch' && method === 'POST') {
          const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
            windows: Array<{ id: string; from?: number; to?: number; at?: number; topLimit?: number }>;
          };
          for (const w of reqBody.windows) {
            requestedWindows.push({ id: w.id, from: w.from, to: w.to, topLimit: w.topLimit });
          }
          const results = reqBody.windows.map((w) => ({
            id: w.id,
            window: {
              from: w.from ?? w.at ?? 0,
              to: w.to ?? w.at ?? 0,
              durationSec: 7 * 86_400,
              isPointQuery: w.at !== undefined,
            },
            items:
              w.at === undefined
                ? [
                    {
                      scrobbleId: 10,
                      startedAt: 1_760_000_000,
                      endedAt: 1_760_000_200,
                      rawEndedAt: 1_760_000_200,
                      durationMs: 200_000,
                      isEstimatedDuration: false,
                      overlapSec: 200,
                      overlapRatio: 1,
                      offsetIntoTrackSec: null,
                      track: {
                        trackId: 15217,
                        title: 'Moth And Bone',
                        artistName: 'Mastodon',
                        albumTitle: 'Marrow Deep',
                        rating: 5,
                        playCount: 42,
                        durationMs: 200_000,
                        genres: ['Metal'],
                        features: null,
                      },
                    },
                    {
                      scrobbleId: 11,
                      startedAt: 1_760_000_250,
                      endedAt: 1_760_000_450,
                      rawEndedAt: 1_760_000_450,
                      durationMs: 200_000,
                      isEstimatedDuration: false,
                      overlapSec: 200,
                      overlapRatio: 1,
                      offsetIntoTrackSec: null,
                      track: {
                        trackId: 15217,
                        title: 'Moth And Bone',
                        artistName: 'Mastodon',
                        albumTitle: 'Marrow Deep',
                        rating: 5,
                        playCount: 42,
                        durationMs: 200_000,
                        genres: ['Metal'],
                        features: null,
                      },
                    },
                    {
                      scrobbleId: 12,
                      startedAt: 1_760_000_600,
                      endedAt: 1_760_000_800,
                      rawEndedAt: 1_760_000_800,
                      durationMs: 200_000,
                      isEstimatedDuration: false,
                      overlapSec: 200,
                      overlapRatio: 1,
                      offsetIntoTrackSec: null,
                      track: {
                        trackId: 20400,
                        title: 'Schism',
                        artistName: 'Tool',
                        albumTitle: 'Lateralus',
                        rating: 5,
                        playCount: 30,
                        durationMs: 200_000,
                        genres: ['Metal'],
                        features: null,
                      },
                    },
                  ]
                : [],
          }));
          return new Response(JSON.stringify({ results }), { status: 200 });
        }
      }

      if (url.pathname === '/v1/exercise_templates' && method === 'POST') {
        return new Response('tpl-music-bench', {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      if (url.pathname === '/v1/workouts' && method === 'POST') {
        if (failNextWorkoutPost) {
          failNextWorkoutPost = false;
          throw new Error('ECONNREFUSED');
        }
        const sent = JSON.parse(String(init?.body ?? '{}')) as {
          workout: { title: string; description: unknown; is_private: boolean };
        };
        postedWorkouts.push(sent.workout);
        return new Response(
          JSON.stringify({ workout: [{ id: `hevy-music-w-${postedWorkouts.length}` }] }),
          { status: 201 }
        );
      }

      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    };

    const ctx = createTestContext(mockFetch);
    const cookie = await loginCookie(ctx);

    await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        hevyEnabled: true,
        hevyAutoSyncWorkouts: false,
        hevyApiKey: 'hevy-test-key-uuid',
        trazaMusicEnabled: true,
        trazaMusicBaseUrl: 'https://traza.example.local',
        trazaMusicToken: 'traza-secret',
      }),
    });

    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Press banca',
        muscleGroup: 'chest',
        equipment: 'barbell',
      }),
    });
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    const tplRes = await ctx.app.request('/api/settings/hevy/custom-exercise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        exerciseId: ex.id,
        equipmentKey: 'barbell',
        title: 'Press banca',
        exerciseType: 'weight_reps',
        equipmentCategory: 'barbell',
        muscleGroup: 'chest',
      }),
    });
    expect(tplRes.status).toBe(201);

    const recentEnd = Math.floor(Date.now() / 1000) - 600;
    const recentStart = recentEnd - 2400;
    const createWorkout = async (name: string, offsetSec: number) => {
      const res = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          name,
          dateIso: '2026-12-15',
          startedAt: recentStart - offsetSec,
          finishedAt: recentEnd - offsetSec,
          notes: 'Nota privada que no debe enviarse',
          sets: [{ exerciseId: ex.id, equipment: 'barbell', reps: 8, weightKg: 80, isCompleted: true }],
        }),
      });
      return (await res.json()) as FitnessWorkoutDTO;
    };

    const w1 = await createWorkout('Sesión 1', 0);
    // Simular corte de red en el primer intento de subida: debe quedar en error SIN quemar Mastodon
    failNextWorkoutPost = true;
    const failedSyncRes = await ctx.app.request(`/api/fitness/workouts/${w1.id}/hevy-sync`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(failedSyncRes.status).toBe(200);
    const failedBody = (await failedSyncRes.json()) as { sync: { status: string } };
    expect(failedBody.sync.status).toBe('error');

    // Reintento tras volver la red: usa la canción top A ("Obsesión reciente: Mastodon - Moth And Bone")
    const retrySyncRes = await ctx.app.request(`/api/fitness/workouts/${w1.id}/hevy-sync`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(retrySyncRes.status).toBe(200);
    const retryBody = (await retrySyncRes.json()) as { sync: { status: string } };
    expect(retryBody.sync.status).toBe('synced');
    expect(trazaSyncCalls).toBeGreaterThanOrEqual(1);
    expect(requestedWindows[0]).toMatchObject({
      from: recentEnd - 7 * 86_400,
      to: recentEnd,
      topLimit: 50,
    });
    expect(postedWorkouts[0]).toMatchObject({
      title: 'Sesión 1',
      description: 'Obsesión reciente: Mastodon - Moth And Bone',
      is_private: true,
    });

    // Sesión 2: salta Mastodon y elige la siguiente canción ("Tool - Schism")
    const w2 = await createWorkout('Sesión 2', 3600);
    const sync2Res = await ctx.app.request(`/api/fitness/workouts/${w2.id}/hevy-sync`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(sync2Res.status).toBe(200);
    expect(postedWorkouts[1]).toMatchObject({
      title: 'Sesión 2',
      description: 'Obsesión reciente: Tool - Schism',
      is_private: true,
    });

    // Sesión 3: ya no quedan canciones nuevas -> description null
    const w3 = await createWorkout('Sesión 3', 7200);
    const sync3Res = await ctx.app.request(`/api/fitness/workouts/${w3.id}/hevy-sync`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(sync3Res.status).toBe(200);
    expect(postedWorkouts[2]).toMatchObject({
      title: 'Sesión 3',
      description: null,
      is_private: true,
    });
  });

  it('sube sesiones de escalada agrupando rutas completadas por color/grado como ejercicios custom y reutilizando plantillas', async () => {
    const createdTemplates: Array<{
      title: string;
      exercise_type: string;
      equipment_category: string;
      muscle_group: string;
      other_muscles: string[];
    }> = [];
    const postedClimbWorkouts: Array<{
      title: string;
      is_private: boolean;
      exercises: Array<{
        exercise_template_id: string;
        sets: Array<{ type: string; reps: number | null; weight_kg: number | null }>;
      }>;
    }> = [];
    let tplSeq = 0;
    let wSeq = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      );
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.pathname === '/v1/exercise_templates' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          exercise: (typeof createdTemplates)[number];
        };
        createdTemplates.push(body.exercise);
        tplSeq += 1;
        return new Response(JSON.stringify({ id: `climb-tpl-${tplSeq}` }), { status: 201 });
      }
      if (url.pathname === '/v1/workouts' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          workout: (typeof postedClimbWorkouts)[number];
        };
        postedClimbWorkouts.push(body.workout);
        wSeq += 1;
        return new Response(JSON.stringify({ workout: [{ id: `climb-w-${wSeq}` }] }), {
          status: 201,
        });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    };

    const ctx = createTestContext(mockFetch);
    const cookie = await loginCookie(ctx);

    await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        hevyEnabled: true,
        hevyAutoSyncWorkouts: true,
        hevyApiKey: 'hevy-test-key-uuid',
      }),
    });

    // Sesión 1 de escalada: Verde, Amarillo, Verde, 6B, y una Roja sin completar (debe omitirse)
    const climb1Res = await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Boulder martes',
        dateIso: '2026-12-10',
        startedAt: 1_765_360_000,
        finishedAt: 1_765_364_200,
        climbingRoutes: [
          { colors: ['green'], attempts: 1, isCompleted: true },
          { colors: ['yellow'], attempts: 2, isCompleted: true },
          { colors: ['green'], attempts: 1, isCompleted: true },
          { manualGrade: '6B', attempts: 3, isCompleted: true },
          { colors: ['red'], attempts: 4, isCompleted: false },
        ],
      }),
    });
    expect(climb1Res.status).toBe(201);
    await new Promise((r) => setTimeout(r, 40));

    expect(createdTemplates).toEqual([
      {
        title: 'Escalada · Verde (V-6A)',
        exercise_type: 'reps_only',
        equipment_category: 'none',
        muscle_group: 'forearms',
        other_muscles: ['lats', 'upper_back', 'biceps', 'abdominals'],
      },
      {
        title: 'Escalada · Amarillo (6A+-6B+)',
        exercise_type: 'reps_only',
        equipment_category: 'none',
        muscle_group: 'forearms',
        other_muscles: ['lats', 'upper_back', 'biceps', 'abdominals'],
      },
      {
        title: 'Escalada · 6B',
        exercise_type: 'reps_only',
        equipment_category: 'none',
        muscle_group: 'forearms',
        other_muscles: ['lats', 'upper_back', 'biceps', 'abdominals'],
      },
    ]);

    expect(postedClimbWorkouts).toHaveLength(1);
    expect(postedClimbWorkouts[0]!.is_private).toBe(true);
    expect(postedClimbWorkouts[0]!.exercises).toHaveLength(3);
    expect(postedClimbWorkouts[0]!.exercises[0]).toMatchObject({
      exercise_template_id: 'climb-tpl-1',
      sets: [
        { type: 'normal', reps: 1, weight_kg: null },
        { type: 'normal', reps: 1, weight_kg: null },
      ],
    });
    expect(postedClimbWorkouts[0]!.exercises[1]).toMatchObject({
      exercise_template_id: 'climb-tpl-2',
      sets: [{ type: 'normal', reps: 1, weight_kg: null }],
    });
    expect(postedClimbWorkouts[0]!.exercises[2]).toMatchObject({
      exercise_template_id: 'climb-tpl-3',
      sets: [{ type: 'normal', reps: 1, weight_kg: null }],
    });

    // Sesión 2 con los mismos colores/grado reutiliza plantillas sin crear duplicados
    const climb2Res = await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Boulder jueves',
        dateIso: '2026-12-12',
        startedAt: 1_765_530_000,
        finishedAt: 1_765_533_600,
        climbingRoutes: [
          { colors: ['yellow'], attempts: 1, isCompleted: true },
          { manualGrade: '6B', attempts: 2, isCompleted: true },
        ],
      }),
    });
    expect(climb2Res.status).toBe(201);
    await new Promise((r) => setTimeout(r, 40));

    expect(createdTemplates).toHaveLength(3);
    expect(postedClimbWorkouts).toHaveLength(2);
    expect(postedClimbWorkouts[1]!.exercises[0]!.exercise_template_id).toBe('climb-tpl-2');
    expect(postedClimbWorkouts[1]!.exercises[1]!.exercise_template_id).toBe('climb-tpl-3');
  });

  it('sigue sincronizando con Hevy con description null si Traza devuelve error 500', async () => {
    let postedDescription: unknown = 'UNSET';

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      );
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.origin === 'https://traza.example.local') {
        return new Response(JSON.stringify({ error: 'Traza caído' }), { status: 500 });
      }
      if (url.pathname === '/v1/exercise_templates' && method === 'POST') {
        return new Response('tpl-fallback-pullup', {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      if (url.pathname === '/v1/workouts' && method === 'POST') {
        const sent = JSON.parse(String(init?.body ?? '{}')) as {
          workout: { description: unknown };
        };
        postedDescription = sent.workout.description;
        return new Response(JSON.stringify({ workout: [{ id: 'hevy-fallback-w-1' }] }), {
          status: 201,
        });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    };

    const ctx = createTestContext(mockFetch);
    const cookie = await loginCookie(ctx);

    await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        hevyEnabled: true,
        hevyAutoSyncWorkouts: false,
        hevyApiKey: 'hevy-test-key-uuid',
        trazaMusicEnabled: true,
        trazaMusicBaseUrl: 'https://traza.example.local',
        trazaMusicToken: 'traza-secret',
      }),
    });

    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Dominadas',
        muscleGroup: 'back',
        equipment: 'bodyweight',
      }),
    });
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    const tpl2Res = await ctx.app.request('/api/settings/hevy/custom-exercise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        exerciseId: ex.id,
        equipmentKey: 'bodyweight',
        title: 'Dominadas',
        exerciseType: 'reps_only',
        equipmentCategory: 'none',
        muscleGroup: 'lats',
      }),
    });
    expect(tpl2Res.status).toBe(201);

    const wRes = await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Espalda sin Traza',
        dateIso: '2026-10-12',
        startedAt: 1_760_250_000,
        finishedAt: 1_760_253_600,
        sets: [{ exerciseId: ex.id, equipment: 'bodyweight', reps: 10, weightKg: 0, isCompleted: true }],
      }),
    });
    const createdWorkout = (await wRes.json()) as FitnessWorkoutDTO;

    const syncRes = await ctx.app.request(`/api/fitness/workouts/${createdWorkout.id}/hevy-sync`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as { sync: { status: string } };
    expect(syncBody.sync.status).toBe('synced');
    expect(postedDescription).toBeNull();
  });

  it('recrea la rutina con POST si el PUT en Hevy devuelve 404 y propaga errores no-404', async () => {
    const routineRequests: Array<{ method: string; path: string; folderId?: number | null }> = [];
    let postSeq = 0;
    let putMode: 'ok' | '404' | '500' = 'ok';

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      );
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.pathname === '/v1/exercise_templates' && method === 'POST') {
        return new Response('tpl-rt-bench', {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }

      if (url.pathname === '/v1/routine_folders' && method === 'GET') {
        return new Response(
          JSON.stringify({ routine_folders: [{ id: 9001, title: 'Petao' }] }),
          { status: 200 }
        );
      }

      if (url.pathname === '/v1/routines' && method === 'POST') {
        postSeq += 1;
        const sent = JSON.parse(String(init?.body ?? '{}')) as {
          routine: { folder_id?: number | null };
        };
        routineRequests.push({ method, path: url.pathname, folderId: sent.routine.folder_id });
        const id = postSeq === 1 ? 'hevy-rt-old' : 'hevy-rt-new';
        return new Response(JSON.stringify({ routine: { id } }), { status: 201 });
      }

      if (url.pathname.startsWith('/v1/routines/') && method === 'PUT') {
        routineRequests.push({ method, path: url.pathname });
        if (putMode === '404') {
          return new Response(JSON.stringify({ error: 'Routine not found' }), { status: 404 });
        }
        if (putMode === '500') {
          return new Response(JSON.stringify({ error: 'Hevy internal error' }), { status: 500 });
        }
        const id = decodeURIComponent(url.pathname.slice('/v1/routines/'.length));
        return new Response(JSON.stringify({ routine: { id } }), { status: 200 });
      }

      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    };

    const ctx = createTestContext(mockFetch);
    const cookie = await loginCookie(ctx);

    await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        hevyEnabled: true,
        hevyAutoSyncWorkouts: false,
        hevyApiKey: 'hevy-test-key-uuid',
      }),
    });

    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Press banca',
        muscleGroup: 'chest',
        equipment: 'barbell',
      }),
    });
    const ex = (await exRes.json()) as FitnessExerciseDTO;

    const mapRes = await ctx.app.request('/api/settings/hevy/custom-exercise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        exerciseId: ex.id,
        equipmentKey: 'barbell',
        title: 'Bench Press (Barbell)',
        exerciseType: 'weight_reps',
        equipmentCategory: 'barbell',
        muscleGroup: 'chest',
      }),
    });
    expect(mapRes.status).toBe(201);

    const rtRes = await ctx.app.request('/api/fitness/routines', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Compensación',
        items: [{ exerciseId: ex.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 12 }],
      }),
    });
    expect(rtRes.status).toBe(201);

    // 1. Primer sync: POST -> hevy-rt-old
    const sync1 = await ctx.app.request('/api/settings/hevy/sync-routines', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(sync1.status).toBe(200);
    const body1 = (await sync1.json()) as {
      summary: { synced: number; errors: number; items: Array<{ status: string; hevyRoutineId: string | null }> };
    };
    expect(body1.summary.synced).toBe(1);
    expect(body1.summary.errors).toBe(0);
    expect(body1.summary.items[0]).toMatchObject({ status: 'synced', hevyRoutineId: 'hevy-rt-old' });

    // 2. Segundo sync: PUT /hevy-rt-old -> 404 -> fallback POST -> hevy-rt-new
    putMode = '404';
    const sync2 = await ctx.app.request('/api/settings/hevy/sync-routines', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(sync2.status).toBe(200);
    const body2 = (await sync2.json()) as {
      summary: { synced: number; errors: number; items: Array<{ status: string; hevyRoutineId: string | null }> };
    };
    expect(body2.summary.synced).toBe(1);
    expect(body2.summary.errors).toBe(0);
    expect(body2.summary.items[0]).toMatchObject({ status: 'synced', hevyRoutineId: 'hevy-rt-new' });

    // 3. Tercer sync: usa PUT con el nuevo ID persistido (hevy-rt-new)
    putMode = 'ok';
    const sync3 = await ctx.app.request('/api/settings/hevy/sync-routines', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(sync3.status).toBe(200);
    const body3 = (await sync3.json()) as {
      summary: { synced: number; errors: number; items: Array<{ status: string; hevyRoutineId: string | null }> };
    };
    expect(body3.summary.synced).toBe(1);
    expect(body3.summary.items[0]).toMatchObject({ status: 'synced', hevyRoutineId: 'hevy-rt-new' });

    // 4. Cuarto sync: si PUT devuelve 500, NO hace fallback a POST y reporta error
    putMode = '500';
    const sync4 = await ctx.app.request('/api/settings/hevy/sync-routines', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(sync4.status).toBe(200);
    const body4 = (await sync4.json()) as {
      summary: { synced: number; errors: number; items: Array<{ status: string; hevyRoutineId: string | null }> };
    };
    expect(body4.summary.synced).toBe(0);
    expect(body4.summary.errors).toBe(1);
    expect(body4.summary.items[0]!.status).toBe('error');

    expect(routineRequests).toEqual([
      { method: 'POST', path: '/v1/routines', folderId: 9001 },
      { method: 'PUT', path: '/v1/routines/hevy-rt-old' },
      { method: 'POST', path: '/v1/routines', folderId: 9001 },
      { method: 'PUT', path: '/v1/routines/hevy-rt-new' },
      { method: 'PUT', path: '/v1/routines/hevy-rt-new' },
    ]);
  });

  it('evita envíos duplicados con lock single-flight y pagina /v1/routine_folders', async () => {
    let workoutPosts = 0;
    let folderPagesFetched = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      );
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.pathname === '/v1/workouts' && method === 'POST') {
        workoutPosts += 1;
        await new Promise((r) => setTimeout(r, 35));
        return new Response(JSON.stringify({ workout: { id: `w-hevy-${workoutPosts}` } }), {
          status: 201,
        });
      }

      if (url.pathname === '/v1/routine_folders' && method === 'GET') {
        folderPagesFetched += 1;
        const page = Number(url.searchParams.get('page') ?? '1');
        if (page === 1) {
          return new Response(
            JSON.stringify({
              page_count: 2,
              routine_folders: [{ id: 1001, title: 'Otra' }],
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            page_count: 2,
            routine_folders: [{ id: 9002, title: 'Petao' }],
          }),
          { status: 200 }
        );
      }

      if (url.pathname === '/v1/routines' && method === 'POST') {
        const sent = JSON.parse(String(init?.body ?? '{}')) as { routine: { folder_id?: number | null } };
        expect(sent.routine.folder_id).toBe(9002);
        return new Response(JSON.stringify({ routine: { id: 'rt-folder-p2' } }), { status: 201 });
      }

      if (url.pathname === '/v1/exercise_templates' && method === 'POST') {
        return new Response('tpl-custom-1', { status: 200 });
      }

      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    };

    const ctx = createTestContext(mockFetch);
    const cookie = await loginCookie(ctx);
    await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        hevyEnabled: true,
        hevyAutoSyncWorkouts: false,
        hevyApiKey: 'hevy-test-key-uuid',
      }),
    });

    const ex = ctx.fitness.createExercise({ name: 'Banca lock', muscleGroup: 'chest', equipment: 'barbell' });
    await ctx.app.request('/api/settings/hevy/custom-exercise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        exerciseId: ex.id,
        equipmentKey: 'barbell',
        title: 'Banca Lock',
        exerciseType: 'weight_reps',
        equipmentCategory: 'barbell',
        muscleGroup: 'chest',
      }),
    });

    const w = ctx.fitness.createWorkout({
      name: 'Entreno lock',
      durationMinutes: 40,
      sets: [{ exerciseId: ex.id, equipment: 'barbell', weightKg: 70, reps: 8, isCompleted: true }],
    });

    const [r1, r2] = await Promise.all([ctx.hevy.syncWorkout(w.id), ctx.hevy.syncWorkout(w.id)]);
    expect(workoutPosts).toBe(1);
    expect(r1?.status).toBe('synced');
    expect(r2?.status).toBe('synced');

    ctx.fitness.createRoutine({
      name: 'Rutina folder p2',
      items: [{ exerciseId: ex.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 12 }],
    });
    const syncRt = await ctx.hevy.syncRoutines();
    expect(folderPagesFetched).toBe(2);
    expect(syncRt.items[0]?.hevyRoutineId).toBe('rt-folder-p2');
  });
});
