import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import {
  ensureMuscleSubgroupsV3,
  ensureMuscleSubgroupsV3Fix1,
  ensureMuscleSubgroupsV3Fix2,
  runMigrations,
} from '../src/server/db/migrate.js';
import { computeSubgroupAndRoutineAudit } from '../src/server/services/fitness/routine-optimizer.js';
import { getTodayIsoMadrid, nowUnix, shiftDateIso } from '../src/server/utils/time.js';
import { EXERCISE_LIBRARY, getLibraryExercisesForSubgroup } from '../src/shared/exercise-library.js';
import {
  inferExerciseClassification,
  MUSCLE_SUBGROUPS,
} from '../src/shared/muscle-taxonomy.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachRoutineAdvisorResponseDTO,
  FitnessExerciseDTO,
  FitnessRoutineAuditDTO,
  FitnessRoutineDTO,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const activeContexts: PetaoContext[] = [];
const openDbs: Database.Database[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-subgroups-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    fetchImpl,
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
  });
  activeContexts.push(ctx);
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
  while (activeContexts.length > 0) {
    try {
      activeContexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // ignore close errors
    }
  }
  while (openDbs.length > 0) {
    try {
      openDbs.pop()!.close();
    } catch {
      // ignore close errors
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Taxonomía de Subgrupos Musculares, Biblioteca y Optimizador v1.3.0', () => {
  it('cubre los 31 subgrupos en EXERCISE_LIBRARY y clasifica ejercicios en español/inglés', () => {
    expect(MUSCLE_SUBGROUPS.length).toBe(31);
    for (const sg of MUSCLE_SUBGROUPS) {
      const candidates = getLibraryExercisesForSubgroup(sg);
      expect(candidates.length, `Subgrupo ${sg} sin suficientes plantillas`).toBeGreaterThanOrEqual(2);
    }
    expect(EXERCISE_LIBRARY.length).toBeGreaterThanOrEqual(62);

    const inclinePress = inferExerciseClassification({
      name: 'Press inclinado con mancuernas',
      muscleGroup: 'chest',
      equipment: 'dumbbell',
    });
    expect(inclinePress.primarySubgroups).toContain('chest_upper');
    expect(inclinePress.secondarySubgroups).toContain('triceps_lateral_medial');

    const calf = inferExerciseClassification({
      name: 'Elevación de talones sentado para sóleo',
      muscleGroup: 'quads',
    });
    expect(calf.suggestedMuscleGroup).toBe('calves');
    expect(calf.primarySubgroups).toEqual(['calves_soleus']);

    const forearm = inferExerciseClassification({
      name: 'Extensión de muñeca inversa',
      muscleGroup: 'other',
    });
    expect(forearm.suggestedMuscleGroup).toBe('forearms');
    expect(forearm.primarySubgroups).toEqual(['forearms_extensors']);
    expect(forearm.secondarySubgroups).toEqual([]);
    expect(forearm.derivedSecondaryMuscles).toEqual([]);

    const reverseCurl = inferExerciseClassification({
      name: 'Curl invertido con barra Z',
      muscleGroup: 'forearms',
    });
    expect(reverseCurl.suggestedMuscleGroup).toBe('forearms');
    expect(reverseCurl.primarySubgroups).toEqual(['forearms_extensors']);
    expect(reverseCurl.secondarySubgroups).toEqual(['biceps_brachialis']);
    expect(reverseCurl.derivedSecondaryMuscles).toEqual(['biceps']);

    const lateralRaises = inferExerciseClassification({
      name: 'Elevaciones laterales',
      muscleGroup: 'shoulders',
    });
    expect(lateralRaises.suggestedMuscleGroup).toBe('shoulders');
    expect(lateralRaises.primarySubgroups).toEqual(['shoulders_side']);
    expect(lateralRaises.secondarySubgroups).toEqual([]);
    expect(lateralRaises.derivedSecondaryMuscles).toEqual([]);

    const hamsBall = inferExerciseClassification({
      name: 'Isquiotibiales con pelota',
      muscleGroup: 'other',
    });
    expect(hamsBall.suggestedMuscleGroup).toBe('hamstrings');
    expect(hamsBall.primarySubgroups).toEqual(['hamstrings_curl']);
    expect(hamsBall.derivedSecondaryMuscles).toEqual(['glutes']);
  });

  it('migra ejercicios existentes de forma idempotente en ensureMuscleSubgroupsV3 preservando datos', () => {
    const sqlite = new Database(':memory:');
    openDbs.push(sqlite);
    runMigrations(sqlite);

    const ts = nowUnix();
    // Simulamos una base previa al flag migration.muscle_subgroups_v3
    sqlite
      .prepare("DELETE FROM app_settings WHERE key = 'migration.muscle_subgroups_v3'")
      .run();
    sqlite
      .prepare(
        `INSERT INTO fitness_exercises
         (name, norm_name, muscle_group, secondary_muscles_json, primary_subgroups_json, secondary_subgroups_json, equipment, created_at, updated_at)
         VALUES
         ('Gemelos de pie en máquina', 'gemelos de pie en maquina', 'quads', '[]', '[]', '[]', 'machine', ?, ?),
         ('Extensión tras nuca con polea', 'extension tras nuca con polea', 'triceps', '[]', '[]', '[]', 'cable', ?, ?),
         ('Press banca', 'press banca', 'chest', '["triceps"]', '[]', '[]', 'barbell', ?, ?)`
      )
      .run(ts, ts, ts, ts, ts, ts);

    ensureMuscleSubgroupsV3(sqlite);

    const rows = sqlite
      .prepare(
        'SELECT name, muscle_group, secondary_muscles_json, primary_subgroups_json, secondary_subgroups_json FROM fitness_exercises ORDER BY id ASC'
      )
      .all() as Array<{
      name: string;
      muscle_group: string;
      secondary_muscles_json: string;
      primary_subgroups_json: string;
      secondary_subgroups_json: string;
    }>;

    expect(rows[0]!.muscle_group).toBe('calves');
    expect(JSON.parse(rows[0]!.primary_subgroups_json)).toEqual(['calves_gastrocnemius']);
    expect(rows[1]!.muscle_group).toBe('triceps');
    expect(JSON.parse(rows[1]!.primary_subgroups_json)).toEqual(['triceps_long']);
    // Respeta secondary_muscles_json existente si ya tenía datos
    expect(rows[2]!.secondary_muscles_json).toBe('["triceps"]');
    expect(JSON.parse(rows[2]!.primary_subgroups_json)).toEqual(['chest_mid']);

    // Idempotencia al volver a ejecutar
    ensureMuscleSubgroupsV3(sqlite);
    const rowsAfter = sqlite
      .prepare('SELECT COUNT(*) AS c FROM fitness_exercises')
      .get() as { c: number };
    expect(rowsAfter.c).toBe(3);
  });

  it('corrige ejercicios legados de forma idempotente en ensureMuscleSubgroupsV3Fix2', () => {
    const sqlite = new Database(':memory:');
    openDbs.push(sqlite);
    runMigrations(sqlite);

    const ts = nowUnix();
    sqlite
      .prepare("DELETE FROM app_settings WHERE key = 'migration.muscle_subgroups_v3_fix2'")
      .run();

    sqlite
      .prepare(
        `INSERT INTO fitness_exercises
         (name, norm_name, muscle_group, secondary_muscles_json, primary_subgroups_json, secondary_subgroups_json, equipment, created_at, updated_at)
         VALUES
         ('Isquiotibiales con pelota', 'isquiotibiales con pelota', 'calves', '["glutes"]', '["calves_tibialis"]', '[]', 'other', ?, ?),
         ('Elevaciones laterales', 'elevaciones laterales', 'shoulders', '["back"]', '["shoulders_side"]', '["back_traps"]', 'dumbbell', ?, ?),
         ('Extensión de pierna', 'extension de pierna', 'quads', '["glutes"]', '["quads_rectus"]', '["quads_vasti"]', 'machine', ?, ?),
         ('Flexión de pierna', 'flexion de pierna', 'hamstrings', '["glutes","back"]', '["hamstrings_curl"]', '["calves_gastrocnemius"]', 'machine', ?, ?),
         ('Extensión de muñeca inversa con mancuerna', 'extension de muneca inversa con mancuerna', 'forearms', '["biceps"]', '["forearms_extensors"]', '["biceps_brachialis"]', 'dumbbell', ?, ?)`
      )
      .run(ts, ts, ts, ts, ts, ts, ts, ts, ts, ts);

    ensureMuscleSubgroupsV3Fix2(sqlite);

    const rows = sqlite
      .prepare(
        'SELECT name, muscle_group, secondary_muscles_json, primary_subgroups_json, secondary_subgroups_json FROM fitness_exercises ORDER BY id ASC'
      )
      .all() as Array<{
      name: string;
      muscle_group: string;
      secondary_muscles_json: string;
      primary_subgroups_json: string;
      secondary_subgroups_json: string;
    }>;

    // 1. Isquiotibiales con pelota: calves -> hamstrings
    expect(rows[0]!.muscle_group).toBe('hamstrings');
    expect(JSON.parse(rows[0]!.primary_subgroups_json)).toEqual(['hamstrings_curl']);
    expect(JSON.parse(rows[0]!.secondary_muscles_json)).toEqual(['glutes']);

    // 2. Elevaciones laterales: sin back_traps ni back
    expect(rows[1]!.muscle_group).toBe('shoulders');
    expect(JSON.parse(rows[1]!.secondary_subgroups_json)).toEqual([]);
    expect(JSON.parse(rows[1]!.secondary_muscles_json)).toEqual([]);

    // 3. Extensión de pierna: sin glutes heredado
    expect(rows[2]!.muscle_group).toBe('quads');
    expect(JSON.parse(rows[2]!.secondary_muscles_json)).toEqual([]);

    // 4. Flexión de pierna: sincronizada con calves_gastrocnemius -> ['calves'] (sin glutes/back)
    expect(rows[3]!.muscle_group).toBe('hamstrings');
    expect(JSON.parse(rows[3]!.secondary_muscles_json)).toEqual(['calves']);

    // 5. Extensión de muñeca inversa: sin biceps_brachialis ni biceps
    expect(rows[4]!.muscle_group).toBe('forearms');
    expect(JSON.parse(rows[4]!.secondary_subgroups_json)).toEqual([]);
    expect(JSON.parse(rows[4]!.secondary_muscles_json)).toEqual([]);

    // Idempotencia al volver a ejecutar
    ensureMuscleSubgroupsV3Fix2(sqlite);
    const flag = sqlite
      .prepare("SELECT value FROM app_settings WHERE key = 'migration.muscle_subgroups_v3_fix2'")
      .get() as { value: string };
    expect(flag.value).toBe('1');
  });

  it('importa ejercicios de biblioteca de forma idempotente y reactiva archivados', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    const firstRes = await ctx.app.request('/api/fitness/exercises/from-library', {
      method: 'POST',
      headers,
      body: JSON.stringify({ slugs: ['face-pull-polea', 'soleo-sentado-maquina'] }),
    });
    expect(firstRes.status).toBe(201);
    const firstBody = (await firstRes.json()) as {
      inserted: number;
      exercises: FitnessExerciseDTO[];
    };
    expect(firstBody.inserted).toBe(2);
    const facePull = firstBody.exercises.find((e) => e.name === 'Face pull en polea con cuerda')!;
    expect(facePull.primarySubgroups).toEqual(['shoulders_rear']);

    // Re-importar los mismos slugs es idempotente
    const dupRes = await ctx.app.request('/api/fitness/exercises/from-library', {
      method: 'POST',
      headers,
      body: JSON.stringify({ slugs: ['face-pull-polea'] }),
    });
    expect(dupRes.status).toBe(201);
    const dupBody = (await dupRes.json()) as { inserted: number };
    expect(dupBody.inserted).toBe(0);

    // Archivar creando un entreno y borrar -> al reimportar se desarchiva
    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Hombros',
        sets: [{ exerciseId: facePull.id, weightKg: 20, reps: 15 }],
      }),
    });
    await ctx.app.request(`/api/fitness/exercises/${facePull.id}`, {
      method: 'DELETE',
      headers,
    });
    const reactivateRes = await ctx.app.request('/api/fitness/exercises/from-library', {
      method: 'POST',
      headers,
      body: JSON.stringify({ slugs: ['face-pull-polea'] }),
    });
    expect(reactivateRes.status).toBe(201);
    const reactivateBody = (await reactivateRes.json()) as { unarchived: number };
    expect(reactivateBody.unarchived).toBe(1);
  });

  it('permite importar en bloque toda la biblioteca curada (72 ejercicios) de una sola vez', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    const allSlugs = EXERCISE_LIBRARY.map((item) => item.slug);
    const bulkRes = await ctx.app.request('/api/fitness/exercises/from-library', {
      method: 'POST',
      headers,
      body: JSON.stringify({ slugs: allSlugs }),
    });
    expect(bulkRes.status).toBe(201);
    const bulkBody = (await bulkRes.json()) as {
      inserted: number;
      exercises: FitnessExerciseDTO[];
    };
    expect(bulkBody.inserted).toBe(EXERCISE_LIBRARY.length);
    expect(bulkBody.exercises.length).toBe(EXERCISE_LIBRARY.length);
  });

  it('distingue structural_gap, adherence_gap, indirect_only, escalada/antagonistas y genera parches swap/add respetando molestias', () => {
    const todayIso = '2026-12-12';
    const baseTime = 1790000000;

    const bench: FitnessExerciseDTO = {
      id: 1,
      name: 'Press de banca con barra',
      muscleGroup: 'chest',
      secondaryMuscles: ['shoulders', 'triceps'],
      primarySubgroups: ['chest_mid'],
      secondarySubgroups: ['chest_upper', 'shoulders_front', 'triceps_lateral_medial'],
      equipment: 'barbell',
      loadMode: 'weight',
      loadUnit: null,
      loadOptions: [],
      notes: null,
      archived: false,
      workoutCount: 4,
      bestWeightKg: 80,
      best1RmKg: 100,
      previousSession: null,
      byEquipment: [],
      createdAt: baseTime,
      updatedAt: baseTime,
    };

    const flies: FitnessExerciseDTO = {
      ...bench,
      id: 2,
      name: 'Aperturas en máquina',
      secondaryMuscles: ['shoulders'],
      primarySubgroups: ['chest_mid'],
      secondarySubgroups: ['chest_upper', 'shoulders_front'],
      equipment: 'machine',
    };

    const tricepsPushdown: FitnessExerciseDTO = {
      ...bench,
      id: 3,
      name: 'Extensión de tríceps en polea alta',
      muscleGroup: 'triceps',
      secondaryMuscles: [],
      primarySubgroups: ['triceps_lateral_medial'],
      secondarySubgroups: ['triceps_long'],
      equipment: 'cable',
    };

    const overheadPress: FitnessExerciseDTO = {
      ...bench,
      id: 4,
      name: 'Press militar con barra',
      muscleGroup: 'shoulders',
      secondaryMuscles: ['triceps'],
      primarySubgroups: ['shoulders_front'],
      secondarySubgroups: ['shoulders_side', 'triceps_lateral_medial'],
      equipment: 'barbell',
    };

    const pushRoutine: FitnessRoutineDTO = {
      id: 10,
      name: 'Empuje A',
      description: null,
      color: '#f43f5e',
      sortOrder: 0,
      archived: false,
      lastPerformedDateIso: shiftDateIso(todayIso, -2),
      workoutCount: 4,
      createdAt: baseTime,
      updatedAt: baseTime,
      items: [
        {
          id: 101,
          exerciseId: 1,
          exerciseName: bench.name,
          muscleGroup: 'chest',
          secondaryMuscles: bench.secondaryMuscles,
          primarySubgroups: bench.primarySubgroups,
          secondarySubgroups: bench.secondarySubgroups,
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadOptions: [],
          sortOrder: 0,
          targetSets: 4,
          targetRepsMin: 6,
          targetRepsMax: 8,
          notes: null,
          best1RmKg: 100,
          previousSession: null,
        },
        {
          id: 102,
          exerciseId: 2,
          exerciseName: flies.name,
          muscleGroup: 'chest',
          secondaryMuscles: flies.secondaryMuscles,
          primarySubgroups: flies.primarySubgroups,
          secondarySubgroups: flies.secondarySubgroups,
          equipment: 'machine',
          loadMode: 'weight',
          loadUnit: null,
          loadOptions: [],
          sortOrder: 1,
          targetSets: 4,
          targetRepsMin: 10,
          targetRepsMax: 12,
          notes: null,
          best1RmKg: null,
          previousSession: null,
        },
        {
          id: 103,
          exerciseId: 3,
          exerciseName: tricepsPushdown.name,
          muscleGroup: 'triceps',
          secondaryMuscles: [],
          primarySubgroups: tricepsPushdown.primarySubgroups,
          secondarySubgroups: tricepsPushdown.secondarySubgroups,
          equipment: 'cable',
          loadMode: 'weight',
          loadUnit: null,
          loadOptions: [],
          sortOrder: 2,
          targetSets: 3,
          targetRepsMin: 10,
          targetRepsMax: 14,
          notes: null,
          best1RmKg: null,
          previousSession: null,
        },
        {
          id: 104,
          exerciseId: 4,
          exerciseName: overheadPress.name,
          muscleGroup: 'shoulders',
          secondaryMuscles: ['triceps'],
          primarySubgroups: overheadPress.primarySubgroups,
          secondarySubgroups: overheadPress.secondarySubgroups,
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadOptions: [],
          sortOrder: 3,
          targetSets: 3,
          targetRepsMin: 6,
          targetRepsMax: 10,
          notes: null,
          best1RmKg: null,
          previousSession: null,
        },
      ],
    };

    const workouts = [
      // 4 sesiones de pecho (chest_mid=4*4=16 -> 4 ser/sem = cubierto) pero sin realizar flies ni overheadPress?
      // Hacemos 4 sesiones de Press banca (4 sets = 16 sets / 4 = 4/sem) + 0 sesiones de Press militar (adherence_gap)
      ...[2, 9, 16, 23].map((daysAgo, i) => ({
        id: 500 + i,
        dateIso: shiftDateIso(todayIso, -daysAgo),
        routineId: 10,
        routineName: 'Empuje A',
        durationMinutes: 50,
        activityKind: 'strength' as const,
        climbingRoutesCount: 0,
        sets: [
          ...Array.from({ length: 4 }, () => ({
            exerciseId: 1,
            exerciseName: bench.name,
            muscleGroup: 'chest' as const,
            primarySubgroups: bench.primarySubgroups,
            secondarySubgroups: bench.secondarySubgroups,
            isCompleted: true,
            setType: 'normal',
          })),
        ],
      })),
      // 6 sesiones de escalada en 28d -> cubre flexores de antebrazo implícitamente y dispara prioridad de antagonistas
      ...[1, 5, 10, 14, 19, 24].map((daysAgo, i) => ({
        id: 600 + i,
        dateIso: shiftDateIso(todayIso, -daysAgo),
        routineId: null,
        routineName: null,
        durationMinutes: 75,
        activityKind: 'indoor_climbing' as const,
        climbingRoutesCount: 10,
        sets: [],
      })),
    ];

    const audit = computeSubgroupAndRoutineAudit({
      anchorDateIso: todayIso,
      exercises: [bench, flies, tricepsPushdown, overheadPress],
      routines: [pushRoutine],
      workouts,
      // Molestia severa (3) en lumbar debe bloquear parches para erectores/lumbar
      activeDiscomforts: new Map([['lower_back', 3]]),
      weeklyWorkoutGoal: 4,
    });

    const chestMid = audit.subgroups.find((s) => s.subgroup === 'chest_mid')!;
    const chestUpper = audit.subgroups.find((s) => s.subgroup === 'chest_upper')!;
    const shouldersFront = audit.subgroups.find((s) => s.subgroup === 'shoulders_front')!;
    const forearmFlex = audit.subgroups.find((s) => s.subgroup === 'forearms_flexors')!;
    const forearmExt = audit.subgroups.find((s) => s.subgroup === 'forearms_extensors')!;
    const calvesSoleus = audit.subgroups.find((s) => s.subgroup === 'calves_soleus')!;

    expect(chestMid.status).toBe('covered');
    expect(chestUpper.status).toBe('indirect_only'); // Recibe 2.8 ser/sem (0.7x de 4 ser/sem) < MEV 3
    expect(shouldersFront.status).toBe('adherence_gap'); // Está en Empuje A pero 0 ejecutadas
    expect(forearmFlex.climbingImplicitWeeklySets).toBeGreaterThan(2);
    expect(forearmFlex.status).toBe('covered');
    expect(forearmExt.isPriorityAntagonist).toBe(true);
    expect(calvesSoleus.status).toBe('structural_gap');

    // Empuje A tiene solapamiento de chest_mid (8 series en 2 ejercicios) -> genera al menos un swap
    expect(audit.routineProfiles[0]!.overlappedSubgroups.some((o) => o.subgroup === 'chest_mid')).toBe(
      true
    );
    expect(audit.patches.some((p) => p.kind === 'swap' && p.replaceRoutineItemId === 102)).toBe(true);
    // Bloquea parches hacia back_erectors por molestia severidad 3 en lower_back
    expect(audit.patches.some((p) => p.targetSubgroup === 'back_erectors')).toBe(false);
  });

  it('aplica parches en 1 clic creando desde biblioteca y valida sugerencias del Arquitecto IA', async () => {
    const llmResponse = {
      summary: 'Añadimos deltoides posterior para equilibrar la escalada.',
      rationaleBullets: [
        'Sustituir ejercicio duplicado por face pull.',
        'Mantener el volumen total de la sesión bajo control.',
      ],
      patches: [
        {
          kind: 'add',
          routineId: 1,
          targetSubgroup: 'shoulders_rear',
          exerciseId: null,
          librarySlug: 'face-pull-polea',
          replaceRoutineItemId: null,
          targetSets: 3,
          targetRepsMin: 12,
          targetRepsMax: 15,
          reason: 'Antagonista esencial tras sesiones de escalada.',
        },
        // Parche alucinado con ID/slug inexistentes: debe ser filtrado en servidor
        {
          kind: 'swap',
          routineId: 9999,
          targetSubgroup: 'shoulders_rear',
          exerciseId: 88888,
          librarySlug: 'slug-inventado',
          replaceRoutineItemId: 77777,
          targetSets: 3,
          targetRepsMin: 10,
          targetRepsMax: 12,
          reason: 'Alucinación que debe descartarse.',
        },
      ],
    };

    let capturedRequestBody: Record<string, unknown> | null = null;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/chat/completions')) {
        if (typeof init?.body === 'string') {
          capturedRequestBody = JSON.parse(init.body) as Record<string, unknown>;
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(llmResponse) }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 100, completion_tokens: 80 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const ctx = createTestContext(mockFetch);
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    const exRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Press banca con barra',
        muscleGroup: 'chest',
        equipment: 'barbell',
      }),
    });
    const bench = (await exRes.json()) as FitnessExerciseDTO;

    const rtRes = await ctx.app.request('/api/fitness/routines', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Torso',
        items: [{ exerciseId: bench.id, targetSets: 4, targetRepsMin: 6, targetRepsMax: 8 }],
      }),
    });
    const routine = (await rtRes.json()) as FitnessRoutineDTO;
    expect(routine.id).toBe(1);

    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Rocódromo',
        dateIso: todayIso,
        durationMinutes: 60,
        climbingRoutes: [{ colors: ['green'], attempts: 1, isCompleted: true }],
      }),
    });

    // Endpoint GET /api/fitness/routine-audit y analytics
    const auditRes = await ctx.app.request('/api/fitness/routine-audit', { headers });
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as FitnessRoutineAuditDTO;
    expect(auditBody.climbingSessions28d).toBe(1);
    expect(auditBody.patches.length).toBeGreaterThan(0);

    const analyticsRes = await ctx.app.request(
      `/api/health-coach/analytics?period=day&rangeStart=${todayIso}`,
      { headers }
    );
    expect(analyticsRes.status).toBe(200);
    const analyticsBody = (await analyticsRes.json()) as CoachAnalyticsResponseDTO;
    expect(analyticsBody.presets.strengthVolume.subgroupAudit).toBeDefined();

    // POST /api/health-coach/routine-advisor filtra el parche inventado y conserva el válido
    const advisorRes = await ctx.app.request('/api/health-coach/routine-advisor', {
      method: 'POST',
      headers,
      body: JSON.stringify({ userGoal: 'Prioriza antagonistas de escalada' }),
    });
    expect(advisorRes.status).toBe(200);
    const advisorBody = (await advisorRes.json()) as CoachRoutineAdvisorResponseDTO;
    expect(capturedRequestBody).not.toBeNull();
    expect(capturedRequestBody).toHaveProperty('max_tokens', 1600);
    expect(capturedRequestBody).toHaveProperty('reasoning_effort', 'low');
    expect(advisorBody.patches).toHaveLength(1);
    expect(advisorBody.patches[0]!.librarySlug).toBe('face-pull-polea');

    // POST /api/fitness/routines/:id/apply-patch aplica el parche creando Face pull desde la biblioteca
    const applyRes = await ctx.app.request(`/api/fitness/routines/${routine.id}/apply-patch`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        kind: advisorBody.patches[0]!.kind,
        exerciseId: advisorBody.patches[0]!.exerciseId,
        librarySlug: advisorBody.patches[0]!.librarySlug,
        replaceRoutineItemId: advisorBody.patches[0]!.replaceRoutineItemId,
        targetSets: advisorBody.patches[0]!.targetSets,
        targetRepsMin: advisorBody.patches[0]!.targetRepsMin,
        targetRepsMax: advisorBody.patches[0]!.targetRepsMax,
      }),
    });
    expect(applyRes.status).toBe(200);
    const applyBody = (await applyRes.json()) as {
      routine: FitnessRoutineDTO;
      createdExerciseId: number | null;
    };
    expect(applyBody.createdExerciseId).toBeGreaterThan(0);
    expect(applyBody.routine.items).toHaveLength(2);
    expect(applyBody.routine.items[1]!.exerciseName).toBe('Face pull en polea con cuerda');
  });

  it('corrige las 3 reglas de clasificación en v3_fix1 y bloquea cruces Torso/Pierna en el optimizador', () => {
    const extTriceps = inferExerciseClassification({
      name: 'Extensión de tríceps sobre la cabeza',
      muscleGroup: 'triceps',
    });
    expect(extTriceps.primarySubgroups).toEqual(['triceps_long']);

    const extLeg = inferExerciseClassification({
      name: 'Extensión de pierna',
      muscleGroup: 'quads',
    });
    expect(extLeg.primarySubgroups).toEqual(['quads_rectus']);

    const flexLeg = inferExerciseClassification({
      name: 'Flexión de pierna',
      muscleGroup: 'hamstrings',
    });
    expect(flexLeg.primarySubgroups).toEqual(['hamstrings_curl']);

    const sqlite = new Database(':memory:');
    openDbs.push(sqlite);
    runMigrations(sqlite);
    const ts = nowUnix();

    sqlite.prepare("DELETE FROM app_settings WHERE key = 'migration.muscle_subgroups_v3_fix1'").run();
    sqlite
      .prepare(
        `INSERT INTO fitness_exercises
         (name, norm_name, muscle_group, secondary_muscles_json, primary_subgroups_json, secondary_subgroups_json, created_at, updated_at)
         VALUES
         ('Extensión de tríceps sobre la cabeza', 'extension de triceps sobre la cabeza', 'triceps', '[]', '["triceps_lateral_medial"]', '["triceps_long"]', ?, ?),
         ('Extensión de pierna', 'extension de pierna', 'quads', '[]', '["quads_vasti"]', '["glutes_max"]', ?, ?),
         ('Flexión de pierna', 'flexion de pierna', 'hamstrings', '[]', '["hamstrings_hinge"]', '["glutes_max"]', ?, ?)`
      )
      .run(ts, ts, ts, ts, ts, ts);

    ensureMuscleSubgroupsV3Fix1(sqlite);

    const fixedRows = sqlite
      .prepare('SELECT name, primary_subgroups_json FROM fitness_exercises ORDER BY id ASC')
      .all() as Array<{ name: string; primary_subgroups_json: string }>;
    expect(JSON.parse(fixedRows[0]!.primary_subgroups_json)).toEqual(['triceps_long']);
    expect(JSON.parse(fixedRows[1]!.primary_subgroups_json)).toEqual(['quads_rectus']);
    expect(JSON.parse(fixedRows[2]!.primary_subgroups_json)).toEqual(['hamstrings_curl']);

    // Bloqueo de cruces Torso/Pierna: rutina upper ('Pecho/Espalda') + rutina legs ('Perna')
    const baseEx: FitnessExerciseDTO = {
      id: 1,
      name: 'Press banca',
      muscleGroup: 'chest',
      secondaryMuscles: ['triceps'],
      primarySubgroups: ['chest_mid'],
      secondarySubgroups: ['chest_upper'],
      equipment: 'barbell',
      loadMode: 'weight',
      loadUnit: null,
      loadOptions: [],
      notes: null,
      archived: false,
      workoutCount: 0,
      bestWeightKg: null,
      best1RmKg: null,
      previousSession: null,
      byEquipment: [],
      createdAt: ts,
      updatedAt: ts,
    };
    const rowEx: FitnessExerciseDTO = {
      ...baseEx,
      id: 2,
      name: 'Remo con barra',
      muscleGroup: 'back',
      secondaryMuscles: ['biceps'],
      primarySubgroups: ['back_upper'],
      secondarySubgroups: ['back_lats'],
    };
    const squatEx: FitnessExerciseDTO = {
      ...baseEx,
      id: 3,
      name: 'Sentadilla con barra',
      muscleGroup: 'quads',
      secondaryMuscles: ['glutes'],
      primarySubgroups: ['quads_vasti'],
      secondarySubgroups: ['glutes_max'],
    };

    const upperRoutine: FitnessRoutineDTO = {
      id: 10,
      name: 'Pecho/Espalda',
      description: null,
      color: '#38bdf8',
      sortOrder: 0,
      archived: false,
      lastPerformedDateIso: null,
      workoutCount: 0,
      createdAt: ts,
      updatedAt: ts,
      items: [
        {
          id: 201,
          exerciseId: 1,
          exerciseName: baseEx.name,
          muscleGroup: 'chest',
          secondaryMuscles: ['triceps'],
          primarySubgroups: ['chest_mid'],
          secondarySubgroups: ['chest_upper'],
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadOptions: [],
          sortOrder: 0,
          targetSets: 4,
          targetRepsMin: 6,
          targetRepsMax: 8,
          notes: null,
          best1RmKg: null,
          previousSession: null,
        },
        {
          id: 202,
          exerciseId: 2,
          exerciseName: rowEx.name,
          muscleGroup: 'back',
          secondaryMuscles: ['biceps'],
          primarySubgroups: ['back_upper'],
          secondarySubgroups: ['back_lats'],
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadOptions: [],
          sortOrder: 1,
          targetSets: 4,
          targetRepsMin: 8,
          targetRepsMax: 10,
          notes: null,
          best1RmKg: null,
          previousSession: null,
        },
      ],
    };

    const legsRoutine: FitnessRoutineDTO = {
      id: 20,
      name: 'Perna',
      description: null,
      color: '#34d399',
      sortOrder: 1,
      archived: false,
      lastPerformedDateIso: null,
      workoutCount: 0,
      createdAt: ts,
      updatedAt: ts,
      items: [
        {
          id: 203,
          exerciseId: 3,
          exerciseName: squatEx.name,
          muscleGroup: 'quads',
          secondaryMuscles: ['glutes'],
          primarySubgroups: ['quads_vasti'],
          secondarySubgroups: ['glutes_max'],
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadOptions: [],
          sortOrder: 0,
          targetSets: 4,
          targetRepsMin: 6,
          targetRepsMax: 8,
          notes: null,
          best1RmKg: null,
          previousSession: null,
        },
      ],
    };

    const audit = computeSubgroupAndRoutineAudit({
      anchorDateIso: '2026-12-12',
      exercises: [baseEx, rowEx, squatEx],
      routines: [upperRoutine, legsRoutine],
      workouts: [],
      weeklyWorkoutGoal: 4,
    });

    const upperPatches = audit.patches.filter((p) => p.routineId === upperRoutine.id);
    const legGroups = new Set(['quads', 'hamstrings', 'glutes', 'calves']);
    expect(upperPatches.some((p) => legGroups.has(p.muscleGroup))).toBe(false);

    const legPatches = audit.patches.filter((p) => p.routineId === legsRoutine.id);
    const upperOnlyGroups = new Set(['chest', 'shoulders', 'biceps', 'triceps', 'forearms']);
    expect(
      legPatches.some(
        (p) => upperOnlyGroups.has(p.muscleGroup) || p.targetSubgroup === 'back_lats' || p.targetSubgroup === 'back_upper'
      )
    ).toBe(false);
  });

  it('aplica sinergia intra-músculo 0.7x, presets de exigencia y presupuesto según objetivo semanal', () => {
    const ts = Math.floor(Date.now() / 1000);
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');

    const bench: FitnessExerciseDTO = {
      id: 1,
      name: 'Press banca',
      muscleGroup: 'chest',
      secondaryMuscles: ['triceps', 'shoulders'],
      primarySubgroups: ['chest_mid'],
      secondarySubgroups: ['chest_upper', 'shoulders_front', 'triceps_lateral_medial'],
      equipment: 'barbell',
      loadMode: 'weight',
      loadUnit: null,
      loadOptions: [],
      notes: null,
      archived: false,
      workoutCount: 4,
      bestWeightKg: 80,
      best1RmKg: 95,
      previousSession: null,
      byEquipment: [],
      createdAt: ts,
      updatedAt: ts,
    };

    const flies: FitnessExerciseDTO = {
      ...bench,
      id: 2,
      name: 'Aperturas pecho',
      primarySubgroups: ['chest_mid'],
      secondarySubgroups: ['chest_upper', 'shoulders_front'],
    };

    const ohp: FitnessExerciseDTO = {
      ...bench,
      id: 3,
      name: 'Press militar',
      muscleGroup: 'shoulders',
      secondaryMuscles: ['triceps', 'chest'],
      primarySubgroups: ['shoulders_front'],
      secondarySubgroups: ['shoulders_side', 'triceps_lateral_medial', 'chest_upper'],
    };

    const pushRoutine: FitnessRoutineDTO = {
      id: 10,
      name: 'Empuje',
      description: null,
      color: '#f97316',
      sortOrder: 0,
      archived: false,
      lastPerformedDateIso: todayIso,
      workoutCount: 4,
      createdAt: ts,
      updatedAt: ts,
      items: [
        {
          id: 101,
          exerciseId: 1,
          exerciseName: bench.name,
          muscleGroup: 'chest',
          secondaryMuscles: bench.secondaryMuscles,
          primarySubgroups: bench.primarySubgroups,
          secondarySubgroups: bench.secondarySubgroups,
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadOptions: [],
          sortOrder: 0,
          targetSets: 3,
          targetRepsMin: 8,
          targetRepsMax: 12,
          notes: null,
          best1RmKg: null,
          previousSession: null,
        },
        {
          id: 102,
          exerciseId: 2,
          exerciseName: flies.name,
          muscleGroup: 'chest',
          secondaryMuscles: flies.secondaryMuscles,
          primarySubgroups: flies.primarySubgroups,
          secondarySubgroups: flies.secondarySubgroups,
          equipment: 'machine',
          loadMode: 'weight',
          loadUnit: null,
          loadOptions: [],
          sortOrder: 1,
          targetSets: 3,
          targetRepsMin: 10,
          targetRepsMax: 12,
          notes: null,
          best1RmKg: null,
          previousSession: null,
        },
        {
          id: 103,
          exerciseId: 3,
          exerciseName: ohp.name,
          muscleGroup: 'shoulders',
          secondaryMuscles: ohp.secondaryMuscles,
          primarySubgroups: ohp.primarySubgroups,
          secondarySubgroups: ohp.secondarySubgroups,
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadOptions: [],
          sortOrder: 2,
          targetSets: 3,
          targetRepsMin: 8,
          targetRepsMax: 12,
          notes: null,
          best1RmKg: null,
          previousSession: null,
        },
      ],
    };

    const squat: FitnessExerciseDTO = {
      ...bench,
      id: 4,
      name: 'Sentadilla',
      muscleGroup: 'quads',
      secondaryMuscles: ['glutes'],
      primarySubgroups: ['quads_vasti'],
      secondarySubgroups: ['glutes_max'],
    };

    const legsRoutine: FitnessRoutineDTO = {
      ...pushRoutine,
      id: 11,
      name: 'Pierna',
      sortOrder: 1,
      items: [
        {
          ...pushRoutine.items[0]!,
          id: 111,
          exerciseId: 4,
          exerciseName: squat.name,
          muscleGroup: 'quads',
          secondaryMuscles: ['glutes'],
          primarySubgroups: ['quads_vasti'],
          secondarySubgroups: ['glutes_max'],
        },
      ],
    };

    const workouts = [0, 7, 14, 21].map((offset, idx) => ({
      id: idx + 1,
      dateIso: shiftDateIso(todayIso, -offset),
      routineId: 10,
      routineName: 'Empuje',
      durationMinutes: 50,
      activityKind: 'strength' as const,
      climbingRoutesCount: 0,
      sets: [
        ...Array.from({ length: 3 }, () => ({
          exerciseId: 1,
          exerciseName: bench.name,
          muscleGroup: 'chest' as const,
          primarySubgroups: bench.primarySubgroups,
          secondarySubgroups: bench.secondarySubgroups,
          isCompleted: true,
          setType: 'normal',
        })),
        ...Array.from({ length: 3 }, () => ({
          exerciseId: 2,
          exerciseName: flies.name,
          muscleGroup: 'chest' as const,
          primarySubgroups: flies.primarySubgroups,
          secondarySubgroups: flies.secondarySubgroups,
          isCompleted: true,
          setType: 'normal',
        })),
        ...Array.from({ length: 3 }, () => ({
          exerciseId: 3,
          exerciseName: ohp.name,
          muscleGroup: 'shoulders' as const,
          primarySubgroups: ohp.primarySubgroups,
          secondarySubgroups: ohp.secondarySubgroups,
          isCompleted: true,
          setType: 'normal',
        })),
      ],
    }));

    // En Equilibrado: 3*0.7 + 3*0.7 + 3*0.5 = 5.7 ser/sem -> synergy_covered sin parche
    const balancedAudit = computeSubgroupAndRoutineAudit({
      anchorDateIso: todayIso,
      exercises: [bench, flies, ohp, squat],
      routines: [pushRoutine, legsRoutine],
      workouts,
      weeklyWorkoutGoal: 3,
      preset: 'balanced',
    });
    const chestUpperBal = balancedAudit.subgroups.find((s) => s.subgroup === 'chest_upper')!;
    expect(chestUpperBal.executedIndirectWeeklySets).toBeCloseTo(5.7, 1);
    expect(chestUpperBal.status).toBe('synergy_covered');
    expect(balancedAudit.synergyCoveredSubgroups).toBeGreaterThan(0);
    expect(balancedAudit.patches.some((p) => p.targetSubgroup === 'chest_upper')).toBe(false);
    expect(balancedAudit.maxRecommendedPatches).toBe(5);
    expect(balancedAudit.patches.length).toBeLessThanOrEqual(5);

    // En Detalle 31/31: no acepta synergy_covered -> indirect_only
    const bbAudit = computeSubgroupAndRoutineAudit({
      anchorDateIso: todayIso,
      exercises: [bench, flies, ohp, squat],
      routines: [pushRoutine, legsRoutine],
      workouts,
      weeklyWorkoutGoal: 3,
      preset: 'bodybuilding',
    });
    expect(bbAudit.subgroups.find((s) => s.subgroup === 'chest_upper')!.status).toBe('indirect_only');
    expect(bbAudit.maxRecommendedPatches).toBe(8);
    expect(bbAudit.totalSubgroups).toBe(31);

    // En Esencial sin escalada: 16 subgrupos y excluye detalle como tibial/trapecio/pecho inf.
    const essentialNoClimb = computeSubgroupAndRoutineAudit({
      anchorDateIso: todayIso,
      exercises: [bench, flies, ohp, squat],
      routines: [pushRoutine, legsRoutine],
      workouts,
      weeklyWorkoutGoal: 3,
      preset: 'essential',
    });
    expect(essentialNoClimb.totalSubgroups).toBe(16);
    expect(essentialNoClimb.maxRecommendedPatches).toBe(4);
    expect(essentialNoClimb.patches.length).toBeLessThanOrEqual(4);
    expect(
      essentialNoClimb.patches.some(
        (p) =>
          p.targetSubgroup === 'calves_tibialis' ||
          p.targetSubgroup === 'back_traps' ||
          p.targetSubgroup === 'chest_lower'
      )
    ).toBe(false);

    // Con escalada en Esencial: promueve los antagonistas adicionales (16 + 3 = 19)
    const essentialWithClimb = computeSubgroupAndRoutineAudit({
      anchorDateIso: todayIso,
      exercises: [bench, flies, ohp, squat],
      routines: [pushRoutine, legsRoutine],
      workouts: [
        ...workouts,
        {
          id: 99,
          dateIso: todayIso,
          routineId: null,
          routineName: 'Rocódromo',
          durationMinutes: 60,
          activityKind: 'indoor_climbing' as const,
          climbingRoutesCount: 6,
          sets: [],
        },
      ],
      weeklyWorkoutGoal: 3,
      preset: 'essential',
    });
    expect(essentialWithClimb.totalSubgroups).toBe(19);
    expect(
      essentialWithClimb.subgroups.find((s) => s.subgroup === 'forearms_extensors')?.auditedInPreset
    ).toBe(true);
  });

  it('persiste fitnessRoutineAuditPreset en settings y soporta ?preset= en /api/fitness/routine-audit', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    const putRes = await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ fitnessRoutineAuditPreset: 'essential', fitnessWeeklyWorkoutGoal: 3 }),
    });
    expect(putRes.status).toBe(200);
    const updatedSettings = (await putRes.json()) as { fitnessRoutineAuditPreset: string };
    expect(updatedSettings.fitnessRoutineAuditPreset).toBe('essential');

    const auditDefaultRes = await ctx.app.request('/api/fitness/routine-audit', { headers });
    expect(auditDefaultRes.status).toBe(200);
    const auditDefault = (await auditDefaultRes.json()) as FitnessRoutineAuditDTO;
    expect(auditDefault.preset).toBe('essential');
    expect(auditDefault.weeklyWorkoutGoal).toBe(3);
    expect(auditDefault.maxRecommendedPatches).toBe(4);
    expect(auditDefault.totalSubgroups).toBe(16);

    const auditOverrideRes = await ctx.app.request('/api/fitness/routine-audit?preset=bodybuilding', {
      headers,
    });
    expect(auditOverrideRes.status).toBe(200);
    const auditOverride = (await auditOverrideRes.json()) as FitnessRoutineAuditDTO;
    expect(auditOverride.preset).toBe('bodybuilding');
    expect(auditOverride.totalSubgroups).toBe(31);
  });

  it('excluye rutinas archivadas de GET /api/fitness/routines y /api/fitness/routine-audit y permite restaurarlas', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    const exBenchRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Press banca test',
        muscleGroup: 'chest',
        primarySubgroups: ['chest_mid'],
        equipment: 'barbell',
      }),
    });
    expect(exBenchRes.status).toBe(201);
    const exBench = (await exBenchRes.json()) as FitnessExerciseDTO;

    const exSquatRes = await ctx.app.request('/api/fitness/exercises', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Sentadilla test',
        muscleGroup: 'quads',
        primarySubgroups: ['quads_vasti'],
        equipment: 'barbell',
      }),
    });
    expect(exSquatRes.status).toBe(201);
    const exSquat = (await exSquatRes.json()) as FitnessExerciseDTO;

    const rtActiveRes = await ctx.app.request('/api/fitness/routines', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Torso activo',
        items: [{ exerciseId: exBench.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 12 }],
      }),
    });
    expect(rtActiveRes.status).toBe(201);
    const rtActive = (await rtActiveRes.json()) as FitnessRoutineDTO;

    const rtArchivedRes = await ctx.app.request('/api/fitness/routines', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Pierna antigua',
        items: [{ exerciseId: exSquat.id, targetSets: 4, targetRepsMin: 8, targetRepsMax: 10 }],
      }),
    });
    expect(rtArchivedRes.status).toBe(201);
    const rtArchived = (await rtArchivedRes.json()) as FitnessRoutineDTO;

    const archiveRes = await ctx.app.request(`/api/fitness/routines/${rtArchived.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ archived: true }),
    });
    expect(archiveRes.status).toBe(200);
    const archivedDto = (await archiveRes.json()) as FitnessRoutineDTO;
    expect(archivedDto.archived).toBe(true);

    const activeListRes = await ctx.app.request('/api/fitness/routines', { headers });
    expect(activeListRes.status).toBe(200);
    const activeList = (await activeListRes.json()) as { items: FitnessRoutineDTO[] };
    expect(activeList.items.map((r) => r.id)).toEqual([rtActive.id]);

    const allListRes = await ctx.app.request('/api/fitness/routines?archived=1', { headers });
    expect(allListRes.status).toBe(200);
    const allList = (await allListRes.json()) as { items: FitnessRoutineDTO[] };
    expect(allList.items.length).toBe(2);
    expect(allList.items.find((r) => r.id === rtArchived.id)?.archived).toBe(true);

    const auditArchivedRes = await ctx.app.request('/api/fitness/routine-audit', { headers });
    expect(auditArchivedRes.status).toBe(200);
    const auditArchived = (await auditArchivedRes.json()) as FitnessRoutineAuditDTO;
    expect(auditArchived.routineProfiles.map((p) => p.routineId)).toEqual([rtActive.id]);
    const quadsVastiWhileArchived = auditArchived.subgroups.find((s) => s.subgroup === 'quads_vasti');
    expect(quadsVastiWhileArchived?.plannedDirectWeeklySets).toBe(0);

    const restoreRes = await ctx.app.request(`/api/fitness/routines/${rtArchived.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ archived: false }),
    });
    expect(restoreRes.status).toBe(200);
    expect(((await restoreRes.json()) as FitnessRoutineDTO).archived).toBe(false);

    const restoredListRes = await ctx.app.request('/api/fitness/routines', { headers });
    expect(restoredListRes.status).toBe(200);
    const restoredList = (await restoredListRes.json()) as { items: FitnessRoutineDTO[] };
    expect(restoredList.items.map((r) => r.id)).toEqual([rtActive.id, rtArchived.id]);

    const auditRestoredRes = await ctx.app.request('/api/fitness/routine-audit', { headers });
    expect(auditRestoredRes.status).toBe(200);
    const auditRestored = (await auditRestoredRes.json()) as FitnessRoutineAuditDTO;
    expect(auditRestored.routineProfiles.map((p) => p.routineId)).toEqual([
      rtActive.id,
      rtArchived.id,
    ]);
    const quadsVastiRestored = auditRestored.subgroups.find((s) => s.subgroup === 'quads_vasti');
    expect(quadsVastiRestored?.plannedDirectWeeklySets).toBeGreaterThan(0);
  });

  it('deduplica parches add con acentos (NFD) mediante /api/fitness/routine-audit', async () => {
    const ctx = createTestContext();
    const exWithAccent = ctx.fitness.createExercise({
      name: 'Elevación lateral con mancuerna',
      muscleGroup: 'shoulders',
      primarySubgroups: ['shoulders_side'],
      equipment: 'dumbbell',
    });
    const exBiceps = ctx.fitness.createExercise({
      name: 'Curl bíceps barra',
      muscleGroup: 'biceps',
      primarySubgroups: ['biceps_long'],
      equipment: 'barbell',
    });
    const routine = ctx.fitness.createRoutine({
      name: 'Upper',
      items: [
        { exerciseId: exWithAccent.id, targetSets: 3, targetRepsMin: 12, targetRepsMax: 15 },
        { exerciseId: exBiceps.id, targetSets: 4, targetRepsMin: 8, targetRepsMax: 12 },
      ],
    });

    const audit = computeSubgroupAndRoutineAudit({
      anchorDateIso: getTodayIsoMadrid(),
      exercises: [exWithAccent, exBiceps],
      routines: [routine],
      workouts: [],
      weeklyWorkoutGoal: 3,
      preset: 'essential',
    });

    // Ningún parche add debe volver a sugerir un ejercicio equivalente sin acentos ("Elevacion lateral...")
    const addPatches = audit.patches.filter((p) => p.kind === 'add');
    const dupLateral = addPatches.filter((p) =>
      p.exerciseName
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .includes('elevacion lateral')
    );
    expect(dupLateral).toHaveLength(0);
  });
});
