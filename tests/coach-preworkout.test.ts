import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { buildPreWorkoutBriefing } from '../src/server/services/health-coach/pre-workout.js';
import { getTodayIsoMadrid, nowUnix, shiftDateIso } from '../src/server/utils/time.js';
import type { CoachPostWorkoutDebriefDTO, CoachPreWorkoutBriefingDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];
const activeContexts: PetaoContext[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-coach-pre-'));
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
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function seedFitnessFixtures(ctx: PetaoContext) {
  const now = nowUnix();
  const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
  const d1 = shiftDateIso(todayIso, -1);
  const d3 = shiftDateIso(todayIso, -3);
  const d5 = shiftDateIso(todayIso, -5);
  const d7 = shiftDateIso(todayIso, -7);

  const benchId = Number(
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
         VALUES ('Press Banca', 'press banca', 'chest', '["triceps","shoulders"]', 'barbell', 'weight', ?, ?)`
      )
      .run(now, now).lastInsertRowid
  );
  const rowId = Number(
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
         VALUES ('Remo Barra', 'remo barra', 'back', '["biceps"]', 'barbell', 'weight', ?, ?)`
      )
      .run(now, now).lastInsertRowid
  );

  const pushRoutineId = Number(
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_routines (name, description, color, created_at, updated_at)
         VALUES ('Push', 'Empuje', '#10b981', ?, ?)`
      )
      .run(now, now).lastInsertRowid
  );
  const pullRoutineId = Number(
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_routines (name, description, color, created_at, updated_at)
         VALUES ('Pull', 'Tirón', '#3b82f6', ?, ?)`
      )
      .run(now, now).lastInsertRowid
  );

  ctx.dbCtx.sqlite
    .prepare(
      `INSERT INTO fitness_routine_items (routine_id, exercise_id, sort_order, target_sets, target_reps_min, target_reps_max)
       VALUES (?, ?, 1, 3, 6, 8), (?, ?, 1, 3, 8, 10)`
    )
    .run(pushRoutineId, benchId, pullRoutineId, rowId);

  // Baseline workouts across prior 3 weeks (3 sets each) so 28d chronic load keeps ACWR in ~1.0 normal range
  for (const offset of [9, 11, 13, 15, 17, 19, 21, 23, 25, 27]) {
    const dBase = shiftDateIso(todayIso, -offset);
    const tBase = now - offset * 86400;
    const wBase = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
           VALUES (?, 'Push', ?, ?, ?, 50, 'manual', ?, ?)`
        )
        .run(pushRoutineId, dBase, tBase, tBase + 3000, now, now).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_sets (workout_id, exercise_id, set_number, set_type, weight_kg, reps, rir, is_completed, created_at)
         VALUES (?, ?, 1, 'normal', 75, 8, 2, 1, ?), (?, ?, 2, 'normal', 75, 8, 2, 1, ?), (?, ?, 3, 'normal', 75, 8, 2, 1, ?)`
      )
      .run(wBase, benchId, now, wBase, benchId, now, wBase, benchId, now);
  }

  // Pull trained 5 days ago
  const wPullOld = Number(
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
         VALUES (?, 'Pull', ?, ?, ?, 45, 'manual', ?, ?)`
      )
      .run(pullRoutineId, d5, now - 5 * 86400, now - 5 * 86400 + 2700, now, now).lastInsertRowid
  );
  ctx.dbCtx.sqlite
    .prepare(
      `INSERT INTO fitness_workout_sets (workout_id, exercise_id, set_number, set_type, weight_kg, reps, rir, is_completed, created_at)
       VALUES (?, ?, 1, 'normal', 70, 8, 2, 1, ?), (?, ?, 2, 'normal', 70, 8, 2, 1, ?), (?, ?, 3, 'normal', 70, 8, 2, 1, ?)`
    )
    .run(wPullOld, rowId, now, wPullOld, rowId, now, wPullOld, rowId, now);

  // Push trained 7 days ago, then again 3 days ago (72h+ -> chest is fresh) with higher weight -> e1RM gain!
  const wPushPrev = Number(
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
         VALUES (?, 'Push', ?, ?, ?, 40, 'manual', ?, ?)`
      )
      .run(pushRoutineId, d7, now - 7 * 86400, now - 7 * 86400 + 2400, now, now).lastInsertRowid
  );
  ctx.dbCtx.sqlite
    .prepare(
      `INSERT INTO fitness_workout_sets (workout_id, exercise_id, set_number, set_type, weight_kg, reps, rir, is_completed, created_at)
       VALUES (?, ?, 1, 'normal', 80, 8, 2, 1, ?), (?, ?, 2, 'normal', 80, 8, 2, 1, ?), (?, ?, 3, 'normal', 80, 8, 2, 1, ?)`
    )
    .run(wPushPrev, benchId, now, wPushPrev, benchId, now, wPushPrev, benchId, now);

  // Climbing session yesterday (last 48h) -> triggers climbing secondary overlap on back/biceps/core
  const climbId = Number(
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, exercise_type, created_at, updated_at)
         VALUES (NULL, 'Escalada Boulder', ?, ?, ?, 75, 'google_health', 'CLIMBING', ?, ?)`
      )
      .run(d1, now - 86400, now - 86400 + 4500, now, now).lastInsertRowid
  );

  // Push session 3 days ago with stronger top set (PR / e1RM gain vs wPushPrev)
  const wPushLatest = Number(
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
         VALUES (?, 'Push', ?, ?, ?, 50, 'manual', ?, ?)`
      )
      .run(pushRoutineId, d3, now - 3 * 86400, now - 3 * 86400 + 3000, now, now).lastInsertRowid
  );
  ctx.dbCtx.sqlite
    .prepare(
      `INSERT INTO fitness_workout_sets (workout_id, exercise_id, set_number, set_type, weight_kg, reps, rir, is_completed, is_pr, created_at)
       VALUES (?, ?, 1, 'normal', 85, 8, 2, 1, 1, ?), (?, ?, 2, 'normal', 85, 8, 2, 1, 0, ?), (?, ?, 3, 'normal', 85, 8, 2, 1, 0, ?)`
    )
    .run(wPushLatest, benchId, now, wPushLatest, benchId, now, wPushLatest, benchId, now);

  return { todayIso, benchId, rowId, pushRoutineId, pullRoutineId, climbId, wPushLatest };
}

function seedBaselineHealth(ctx: PetaoContext, todayIso: string, todayHrvMs: number) {
  ctx.settings.update({ healthModuleEnabled: true });
  const now = nowUnix();
  for (let offset = 20; offset >= 1; offset--) {
    const d = shiftDateIso(todayIso, -offset);
    const hrv = 60 + (offset % 3 === 0 ? 3 : offset % 3 === 1 ? -3 : 0);
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO health_daily_logs (date_iso, steps, sleep_minutes, resting_hr_bpm, hrv_ms, source, updated_at)
         VALUES (?, 9000, 450, 52, ?, 'google_health', ?)`
      )
      .run(d, hrv, now);
  }
  ctx.dbCtx.sqlite
    .prepare(
      `INSERT INTO health_daily_logs (date_iso, steps, sleep_minutes, resting_hr_bpm, hrv_ms, source, updated_at)
       VALUES (?, 9500, 450, 52, ?, 'google_health', ?)`
    )
    .run(todayIso, todayHrvMs, now);
}

describe('Coach Pre-Workout & Post-Workout (H5)', () => {
  it('pondera secundarios a 0.5x, detecta solape de escalada 48h y recomienda rotación', () => {
    const ctx = createTestContext();
    const { todayIso, pushRoutineId, pullRoutineId } = seedFitnessFixtures(ctx);
    seedBaselineHealth(ctx, todayIso, 62);

    const ds = ctx.healthCoach.getAnalytics('day', todayIso, '30d');
    expect(ds.readiness.label).toBeDefined();

    // Build briefing via service (which loads full dataset)
    const briefing = ctx.healthCoach.getPreWorkoutBriefing();
    expect(briefing.trafficLight).toBe('green');
    expect([pushRoutineId, pullRoutineId]).toContain(briefing.recommendedRoutine?.id);

    const biceps = briefing.muscleFreshness.find((m) => m.muscleGroup === 'biceps');
    expect(biceps).toBeDefined();
    // Climbing 75m (5 equiv x 0.5 = 2.5) + 3 sets on Remo Barra (0.5x = 1.5) = 4
    expect(biceps!.effectiveSets7d).toBeGreaterThanOrEqual(4);
    expect(biceps!.recentSecondaryFromClimbing).toBe(true);
    // Con decaimiento exponencial continuo sin doble penalización volumePenalty, bíceps queda algo por debajo de 90
    expect(biceps!.freshnessPct).toBeLessThan(90);

    const triceps = briefing.muscleFreshness.find((m) => m.muscleGroup === 'triceps');
    expect(triceps).toBeDefined();
    expect(triceps!.recentSecondaryFromClimbing).toBe(false);
  });

  it('no desploma a fatigado un grupo que solo recibió estímulo secundario ligero (<20h)', () => {
    const ctx = createTestContext();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    const now = nowUnix();

    const curlId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Bíceps en polea', 'biceps en polea', 'biceps', '["forearms"]', 'cable', 'weight', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );

    const startedAt = now - 3 * 3600; // hace 3 horas (<20h)
    const wId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
           VALUES ('Brazo', ?, ?, ?, 40, 'manual', ?, ?)`
        )
        .run(todayIso, startedAt, startedAt + 2400, now, now).lastInsertRowid
    );

    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_sets (workout_id, exercise_id, set_number, set_type, weight_kg, reps, rir, is_completed, created_at)
         VALUES (?, ?, 1, 'normal', 25, 10, 2, 1, ?), (?, ?, 2, 'normal', 25, 10, 2, 1, ?), (?, ?, 3, 'normal', 25, 10, 2, 1, ?)`
      )
      .run(wId, curlId, now, wId, curlId, now, wId, curlId, now);

    const briefing = ctx.healthCoach.getPreWorkoutBriefing();
    const biceps = briefing.muscleFreshness.find((m) => m.muscleGroup === 'biceps');
    const forearms = briefing.muscleFreshness.find((m) => m.muscleGroup === 'forearms');

    // 3 series @ RIR 2 hace 3h con decaimiento exponencial continuo (sin doble volumePenalty) -> recovering (~46%)
    expect(biceps).toBeDefined();
    expect(biceps!.status).toBe('recovering');
    expect(biceps!.freshnessPct).toBeLessThan(55);

    expect(forearms).toBeDefined();
    expect(forearms!.effectiveSets7d).toBe(1.5);
    expect(forearms!.status).toBe('fresh');
    expect(forearms!.freshnessPct).toBeGreaterThanOrEqual(75);
  });

  it('activa semáforo rojo y acción deload cuando hrvZ <= -1.5', () => {
    const ctx = createTestContext();
    const { todayIso, pushRoutineId } = seedFitnessFixtures(ctx);
    // Sharp drop in HRV from ~60ms baseline to 20ms -> hrvZ << -1.5
    seedBaselineHealth(ctx, todayIso, 20);

    const briefing = ctx.healthCoach.getPreWorkoutBriefing(pushRoutineId);
    expect(briefing.hrvZ).not.toBeNull();
    expect(briefing.hrvZ!).toBeLessThanOrEqual(-1.5);
    expect(briefing.trafficLight).toBe('red');
    expect(briefing.trafficReason.toLowerCase()).toContain('alerta roja');
    expect(briefing.exerciseTargets[0]?.progressionAction).toBe('deload');

    // Direct call smoke check on exported builder
    const direct = buildPreWorkoutBriefing({
      sqlite: ctx.dbCtx.sqlite,
      dataset: {
        todayIso,
        dailyLogs: [],
        bodyMetrics: [],
        workouts: [],
        goals: { sleepMinutes: 480, stepsWeekly: 70000 },
        profile: {},
      },
      timeZone: 'Europe/Madrid',
    });
    expect(direct.trafficLight).toBe('green');
  });

  it('expone endpoints pre-workout y post-workout con caché en coach_runs', async () => {
    let llmCalls = 0;
    const capturedSystemPrompts: string[] = [];
    const capturedReasoningEfforts: Array<string | undefined> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/chat/completions')) {
        llmCalls += 1;
        const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role: string; content: string }>;
          reasoning_effort?: string;
        };
        capturedReasoningEfforts.push(reqBody.reasoning_effort);
        const sysMsg = reqBody.messages?.find((m) => m.role === 'system')?.content ?? '';
        capturedSystemPrompts.push(sysMsg);
        const payload =
          llmCalls === 1
            ? {
                headline: 'Día verde para progresar en banca',
                strategySummary: 'HRV estable y descanso sólido; sube +2.5 kg en el primer bloque.',
                warnings: ['Antebrazos tocados por escalada reciente'],
                adjustments: ['Añade 2 min extra de descanso antes del top set'],
              }
            : {
                headline: 'Sesión sólida de empuje con nuevo e1RM',
                summary: 'Superaste tu marca previa manteniendo RIR 2 en todas las series.',
                highlights: ['Press Banca subió e1RM respecto a la sesión previa'],
                nextTimeFocus: 'Mantén la técnica estable al subir a 87.5 kg.',
              };
        return new Response(
          JSON.stringify({
            model: 'google/gemma-4-12b-qat',
            choices: [{ message: { content: JSON.stringify(payload) } }],
            usage: { prompt_tokens: 120, completion_tokens: 60 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL in test: ${url}`);
    };

    const ctx = createTestContext(mockFetch);
    const { todayIso, pushRoutineId, wPushLatest } = seedFitnessFixtures(ctx);
    seedBaselineHealth(ctx, todayIso, 62);
    const cookie = await loginCookie(ctx);

    // 1. GET pre-workout
    const getPre = await ctx.app.request(`/api/health-coach/pre-workout?routineId=${pushRoutineId}`, {
      headers: { Cookie: cookie },
    });
    expect(getPre.status).toBe(200);
    const preDto = (await getPre.json()) as CoachPreWorkoutBriefingDTO;
    expect(preDto.llmAdvice).toBeNull();
    expect(preDto.selectedRoutine?.id).toBe(pushRoutineId);
    expect(preDto.exerciseTargets.length).toBe(1);
    expect(preDto.exerciseTargets[0]?.progressionAction).toBe('push');

    // 2. POST pre-workout/generate (generates + caches)
    const genPre1 = await ctx.app.request('/api/health-coach/pre-workout/generate', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ routineId: pushRoutineId }),
    });
    expect(genPre1.status).toBe(200);
    const preGenDto1 = (await genPre1.json()) as CoachPreWorkoutBriefingDTO;
    expect(preGenDto1.llmAdvice?.headline).toContain('Día verde');
    expect(preGenDto1.llmCached).toBe(false);
    expect(llmCalls).toBe(1);

    // 3. Repeat without forceRefresh -> served from coach_runs cache
    const genPre2 = await ctx.app.request('/api/health-coach/pre-workout/generate', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ routineId: pushRoutineId }),
    });
    expect(genPre2.status).toBe(200);
    const preGenDto2 = (await genPre2.json()) as CoachPreWorkoutBriefingDTO;
    expect(preGenDto2.llmCached).toBe(true);
    expect(llmCalls).toBe(1);

    // 4. GET post-workout/:workoutId
    const getPost = await ctx.app.request(`/api/health-coach/post-workout/${wPushLatest}`, {
      headers: { Cookie: cookie },
    });
    expect(getPost.status).toBe(200);
    const postDto = (await getPost.json()) as CoachPostWorkoutDebriefDTO;
    expect(postDto.workoutId).toBe(wPushLatest);
    expect(postDto.estimated1RmGains.length).toBe(1);
    expect(postDto.estimated1RmGains[0]?.deltaKg).toBeGreaterThan(0);

    // 5. POST post-workout/:workoutId/generate + cache
    const genPost1 = await ctx.app.request(`/api/health-coach/post-workout/${wPushLatest}/generate`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(genPost1.status).toBe(200);
    const postGenDto1 = (await genPost1.json()) as CoachPostWorkoutDebriefDTO;
    expect(postGenDto1.llmDebrief?.headline).toContain('e1RM');
    expect(postGenDto1.llmCached).toBe(false);
    expect(llmCalls).toBe(2);

    const genPost2 = await ctx.app.request(`/api/health-coach/post-workout/${wPushLatest}/generate`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(genPost2.status).toBe(200);
    const postGenDto2 = (await genPost2.json()) as CoachPostWorkoutDebriefDTO;
    expect(postGenDto2.llmCached).toBe(true);
    expect(llmCalls).toBe(2);
    expect(capturedSystemPrompts).toHaveLength(2);
    expect(capturedReasoningEfforts).toEqual(['none', 'none']);
    for (const sysPrompt of capturedSystemPrompts) {
      expect(sysPrompt).toContain('de la app Petao');
      expect(sysPrompt).toContain('admin');
      expect(sysPrompt).toContain('"Petao" es el nombre de la aplicación, NO el del usuario');
    }

    // 6. 404 on unknown workoutId
    const notFound = await ctx.app.request('/api/health-coach/post-workout/999999', {
      headers: { Cookie: cookie },
    });
    expect(notFound.status).toBe(404);
  });

  it('calcula debrief post-entreno específico para sesiones de escalada con rutas y PRs', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
    const todayIso = getTodayIsoMadrid();
    const fourDaysAgo = shiftDateIso(todayIso, -4);

    await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Natural Climb',
        dateIso: fourDaysAgo,
        durationMinutes: 60,
        climbingRoutes: [{ colors: ['green'], attempts: 1, isCompleted: true }],
      }),
    });

    const w2Res = await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Natural Climb 2',
        dateIso: todayIso,
        durationMinutes: 75,
        climbingRoutes: [
          { colors: ['yellow'], attempts: 1, isCompleted: true },
          { colors: ['purple'], manualGrade: '6B+', attempts: 3, isCompleted: true },
        ],
      }),
    });
    expect(w2Res.status).toBe(201);
    const w2 = (await w2Res.json()) as { id: number };

    const getPost = await ctx.app.request(`/api/health-coach/post-workout/${w2.id}`, {
      headers: { Cookie: cookie },
    });
    expect(getPost.status).toBe(200);
    const debrief = (await getPost.json()) as CoachPostWorkoutDebriefDTO;
    expect(debrief.activityKind).toBe('indoor_climbing');
    expect(debrief.prCount).toBe(2);
    expect(debrief.climbingSummary?.totalRoutes).toBe(2);
    expect(debrief.climbingSummary?.completedRoutes).toBe(2);
    expect(debrief.climbingSummary?.flashCount).toBe(1);
    expect(debrief.climbingSummary?.bestGradeLabel).toContain('6B+');
    expect(debrief.nextSessionSleepRecommendation.toLowerCase()).toContain('escalada');
  });

  it('construye y cachea briefing pre-entreno específico para escalada indoor sin pisar rutinas', async () => {
    let llmCalls = 0;
    const capturedUserPayloads: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/chat/completions')) {
        llmCalls += 1;
        const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role: string; content: string }>;
        };
        capturedUserPayloads.push(reqBody.messages?.find((m) => m.role === 'user')?.content ?? '');
        const payload =
          llmCalls === 1
            ? {
                headline: 'Escalada técnica hoy',
                strategySummary: 'Controla el agarre y calienta bien los antebrazos.',
                warnings: ['Evita regletas al límite si notas fatiga'],
                adjustments: ['Descansa 3 min entre intentos duros'],
              }
            : {
                headline: 'Fuerza en empuje',
                strategySummary: 'Buen día para consolidar Press Banca.',
                warnings: [],
                adjustments: [],
              };
        return new Response(
          JSON.stringify({
            model: 'google/gemma-4-12b-qat',
            choices: [{ message: { content: JSON.stringify(payload) } }],
            usage: { prompt_tokens: 100, completion_tokens: 50 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL in test: ${url}`);
    };

    const ctx = createTestContext(mockFetch);
    const { todayIso, pushRoutineId } = seedFitnessFixtures(ctx);
    seedBaselineHealth(ctx, todayIso, 62);
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    // Crear una sesión de escalada hoy (más reciente que d1 del fixture) con rutas completadas y pendientes
    const climbRes = await ctx.app.request('/api/fitness/workouts', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sessionKind: 'indoor_climbing',
        name: 'Natural Climb bloque',
        dateIso: todayIso,
        durationMinutes: 65,
        climbingRoutes: [
          { colors: ['yellow'], attempts: 1, isCompleted: true },
          { colors: ['purple'], manualGrade: '6B+', attempts: 2, isCompleted: true },
          { colors: ['black'], manualGrade: '7A', attempts: 3, isCompleted: false },
        ],
      }),
    });
    expect(climbRes.status).toBe(201);

    // 1. Verificación directa de buildPreWorkoutBriefing para escalada
    const directClimbing = ctx.healthCoach.getPreWorkoutBriefing(null, 'indoor_climbing');
    expect(directClimbing.sessionKind).toBe('indoor_climbing');
    expect(directClimbing.selectedRoutine).toBeNull();
    expect(directClimbing.exerciseTargets).toHaveLength(0);
    expect(directClimbing.climbingContext).not.toBeNull();
    expect(directClimbing.climbingContext?.lastDateIso).toBe(todayIso);
    expect(directClimbing.climbingContext?.sessionsLast14d).toBe(2);
    expect(directClimbing.climbingContext?.lastTotalRoutes).toBe(3);
    expect(directClimbing.climbingContext?.lastCompletedRoutes).toBe(2);
    expect(directClimbing.climbingContext?.lastBestRouteLabel).toContain('7A');
    expect(directClimbing.climbingContext?.climbingMusclesFreshnessPct).toBeGreaterThan(0);
    expect(directClimbing.climbingContext?.guidance.length).toBeGreaterThan(10);

    // 2. GET /api/health-coach/pre-workout?sessionKind=indoor_climbing
    const getClimb = await ctx.app.request('/api/health-coach/pre-workout?sessionKind=indoor_climbing', {
      headers: { Cookie: cookie },
    });
    expect(getClimb.status).toBe(200);
    const climbDto = (await getClimb.json()) as CoachPreWorkoutBriefingDTO;
    expect(climbDto.sessionKind).toBe('indoor_climbing');
    expect(climbDto.selectedRoutine).toBeNull();
    expect(climbDto.climbingContext?.lastTotalRoutes).toBe(3);

    // 3. POST /api/health-coach/pre-workout/generate con sessionKind=indoor_climbing
    const genClimb1 = await ctx.app.request('/api/health-coach/pre-workout/generate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionKind: 'indoor_climbing' }),
    });
    expect(genClimb1.status).toBe(200);
    const genClimbDto1 = (await genClimb1.json()) as CoachPreWorkoutBriefingDTO;
    expect(genClimbDto1.llmAdvice?.headline).toBe('Escalada técnica hoy');
    expect(genClimbDto1.llmCached).toBe(false);
    expect(llmCalls).toBe(1);
    expect(capturedUserPayloads[0]).toContain('Escalada indoor');

    // 4. Caché independiente para climbing en coach_runs (scope = 'climbing')
    const genClimb2 = await ctx.app.request('/api/health-coach/pre-workout/generate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionKind: 'indoor_climbing' }),
    });
    expect(genClimb2.status).toBe(200);
    const genClimbDto2 = (await genClimb2.json()) as CoachPreWorkoutBriefingDTO;
    expect(genClimbDto2.llmCached).toBe(true);
    expect(llmCalls).toBe(1);

    // 5. Generar rutina de fuerza no pisa el caché de climbing
    const genStrength = await ctx.app.request('/api/health-coach/pre-workout/generate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ routineId: pushRoutineId, sessionKind: 'strength' }),
    });
    expect(genStrength.status).toBe(200);
    const genStrengthDto = (await genStrength.json()) as CoachPreWorkoutBriefingDTO;
    expect(genStrengthDto.llmAdvice?.headline).toBe('Fuerza en empuje');
    expect(llmCalls).toBe(2);

    const getClimbAfter = await ctx.app.request('/api/health-coach/pre-workout?sessionKind=indoor_climbing', {
      headers: { Cookie: cookie },
    });
    const climbAfterDto = (await getClimbAfter.json()) as CoachPreWorkoutBriefingDTO;
    expect(climbAfterDto.llmAdvice?.headline).toBe('Escalada técnica hoy');
    expect(climbAfterDto.llmCached).toBe(true);

    const scopes = ctx.dbCtx.sqlite
      .prepare(`SELECT scope FROM coach_runs WHERE kind = 'pre_workout' ORDER BY id ASC`)
      .all() as Array<{ scope: string }>;
    expect(scopes.map((s) => s.scope)).toEqual(['climbing', `routine:${pushRoutineId}`]);
  });

  it('redondea medias repeticiones (.5) a la repetición completa siguiente en objetivos hold, push y deload', () => {
    const ctx = createTestContext();
    const now = nowUnix();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    seedBaselineHealth(ctx, todayIso, 62);

    const insertExercise = (name: string, muscle: string) =>
      Number(
        ctx.dbCtx.sqlite
          .prepare(
            `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
             VALUES (?, ?, ?, '[]', 'dumbbell', 'weight', ?, ?)`
          )
          .run(name, name.toLowerCase(), muscle, now, now).lastInsertRowid
      );

    const pressMilitarId = insertExercise('Press militar', 'shoulders');
    const elevLateralesId = insertExercise('Elevaciones laterales', 'shoulders');
    const push65Id = insertExercise('Curl predicador', 'biceps');
    const push75Id = insertExercise('Extensión polea', 'triceps');
    const push85Id = insertExercise('Remo mancuerna', 'back');
    const pushHighRirId = insertExercise('Press inclinado', 'chest');
    const newExerciseId = insertExercise('Aperturas polea', 'chest');

    const routineId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_routines (name, description, color, created_at, updated_at)
           VALUES ('Brazo/Hombro', 'Rutina de prueba', '#10b981', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );

    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_routine_items (routine_id, exercise_id, sort_order, target_sets, target_reps_min, target_reps_max)
         VALUES (?, ?, 1, 3, 6, 8), (?, ?, 2, 3, 10, 12), (?, ?, 3, 3, 6, 8), (?, ?, 4, 3, 6, 8), (?, ?, 5, 3, 6, 8), (?, ?, 6, 3, 6, 10), (?, ?, 7, 3, 10, 12)`
      )
      .run(
        routineId,
        pressMilitarId,
        routineId,
        elevLateralesId,
        routineId,
        push65Id,
        routineId,
        push75Id,
        routineId,
        push85Id,
        routineId,
        pushHighRirId,
        routineId,
        newExerciseId
      );

    const d4 = shiftDateIso(todayIso, -4);
    const t4 = now - 4 * 86400;
    const workoutId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
           VALUES (?, 'Brazo/Hombro', ?, ?, ?, 45, 'manual', ?, ?)`
        )
        .run(routineId, d4, t4, t4 + 2700, now, now).lastInsertRowid
    );

    const insertSet = ctx.dbCtx.sqlite.prepare(
      `INSERT INTO fitness_workout_sets (workout_id, exercise_id, equipment, set_number, set_type, weight_kg, reps, rir, is_completed, created_at)
       VALUES (?, ?, 'dumbbell', 1, 'normal', ?, ?, ?, 1, ?)`
    );
    // hold (RIR 0 < 1.5)
    insertSet.run(workoutId, pressMilitarId, 22.5, 6.5, 0, now);
    insertSet.run(workoutId, elevLateralesId, 10, 10, 0, now);
    // push (RIR 2 >= 1.5, baja fatiga)
    insertSet.run(workoutId, push65Id, 20, 6.5, 2, now);
    insertSet.run(workoutId, push75Id, 30, 7.5, 2, now);
    insertSet.run(workoutId, push85Id, 25, 8.5, 2, now);
    // push con RIR >= 3 -> recommendedRir: 2
    insertSet.run(workoutId, pushHighRirId, 32.5, 7, 3, now);

    const greenBriefing = ctx.healthCoach.getPreWorkoutBriefing(routineId);
    expect(greenBriefing.trafficLight).toBe('green');

    const byEx = new Map(greenBriefing.exerciseTargets.map((t) => [t.exerciseId, t]));

    // 1. Consolidar (hold) con 6.5 -> sugiere 7 reps limpias y RIR 2; con 10 enteras -> mantiene 10
    const tHoldHalf = byEx.get(pressMilitarId)!;
    expect(tHoldHalf.lastWeightKg).toBe(22.5);
    expect(tHoldHalf.lastReps).toBe(6.5);
    expect(tHoldHalf.lastEquipment).toBe('dumbbell');
    expect(tHoldHalf.progressionAction).toBe('hold');
    expect(tHoldHalf.recommendedWeightKg).toBe(22.5);
    expect(tHoldHalf.recommendedReps).toBe(7);
    expect(tHoldHalf.recommendedRir).toBe(2);
    expect(tHoldHalf.rationale).toContain('7 reps limpias');

    const tHoldWhole = byEx.get(elevLateralesId)!;
    expect(tHoldWhole.progressionAction).toBe('hold');
    expect(tHoldWhole.recommendedReps).toBe(10);
    expect(tHoldWhole.recommendedRir).toBe(2);
    expect(tHoldWhole.rationale).toBe('Consolida carga y técnica de la última sesión antes de subir.');

    // 2. Progresar (push) con 6.5 -> 7; con 7.5 -> 8 mismo peso (RIR 1); con 8.5 (techo 8 cumplido) -> sube peso y vuelve a 6 (RIR 2)
    const tPush65 = byEx.get(push65Id)!;
    expect(tPush65.progressionAction).toBe('push');
    expect(tPush65.recommendedWeightKg).toBe(20);
    expect(tPush65.recommendedReps).toBe(7);
    expect(tPush65.recommendedRir).toBe(1);
    expect(Number.isInteger(tPush65.recommendedReps)).toBe(true);

    const tPush75 = byEx.get(push75Id)!;
    expect(tPush75.progressionAction).toBe('push');
    expect(tPush75.recommendedWeightKg).toBe(30);
    expect(tPush75.recommendedReps).toBe(8);
    expect(tPush75.recommendedRir).toBe(1);

    const tPush85 = byEx.get(push85Id)!;
    expect(tPush85.progressionAction).toBe('push');
    expect(tPush85.recommendedWeightKg).toBe(26.25);
    expect(tPush85.recommendedReps).toBe(6);
    expect(tPush85.recommendedRir).toBe(2);

    const tPushHighRir = byEx.get(pushHighRirId)!;
    expect(tPushHighRir.progressionAction).toBe('push');
    expect(tPushHighRir.recommendedWeightKg).toBe(32.5);
    expect(tPushHighRir.recommendedReps).toBe(8);
    expect(tPushHighRir.recommendedRir).toBe(2);

    // Ejercicio nuevo sin historial -> recommendedRir 2, lastEquipment null
    const tNew = byEx.get(newExerciseId)!;
    expect(tNew.progressionAction).toBe('new');
    expect(tNew.lastEquipment).toBeNull();
    expect(tNew.recommendedWeightKg).toBeNull();
    expect(tNew.recommendedReps).toBe(10);
    expect(tNew.recommendedRir).toBe(2);

    // 3. Descarga (deload) con semáforo rojo -> baja reps a target_reps_min (6) y peso con RIR 3 (sin subir tonelaje)
    ctx.dbCtx.sqlite
      .prepare(`UPDATE health_daily_logs SET hrv_ms = 20 WHERE date_iso = ?`)
      .run(todayIso);

    const redBriefing = ctx.healthCoach.getPreWorkoutBriefing(routineId);
    expect(redBriefing.trafficLight).toBe('red');
    const tDeload75 = redBriefing.exerciseTargets.find((t) => t.exerciseId === push75Id)!;
    expect(tDeload75.progressionAction).toBe('deload');
    expect(tDeload75.lastReps).toBe(7.5);
    expect(tDeload75.recommendedReps).toBe(6);
    expect(tDeload75.recommendedWeightKg).toBe(27.5);
    expect(tDeload75.recommendedRir).toBe(3);
  });

  it('reduce repeticiones (-15%) en descarga para ejercicios sin lastre (weightKg = 0)', () => {
    const ctx = createTestContext();
    const now = nowUnix();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    seedBaselineHealth(ctx, todayIso, 20); // red traffic light

    const pullupsId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Dominadas', 'dominadas', 'back', '["biceps"]', 'bodyweight', 'bodyweight', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );
    const routineId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_routines (name, description, color, created_at, updated_at)
           VALUES ('Calistenia', 'Peso corporal', '#10b981', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_routine_items (routine_id, exercise_id, sort_order, target_sets, target_reps_min, target_reps_max)
         VALUES (?, ?, 1, 3, 8, 12)`
      )
      .run(routineId, pullupsId);

    const d3 = shiftDateIso(todayIso, -3);
    const t3 = now - 3 * 86400;
    const wId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
           VALUES (?, 'Calistenia', ?, ?, ?, 40, 'manual', ?, ?)`
        )
        .run(routineId, d3, t3, t3 + 2400, now, now).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_sets (workout_id, exercise_id, equipment, set_number, set_type, weight_kg, reps, rir, is_completed, created_at)
         VALUES (?, ?, 'bodyweight', 1, 'normal', 0, 10, 2, 1, ?)`
      )
      .run(wId, pullupsId, now);

    const briefing = ctx.healthCoach.getPreWorkoutBriefing(routineId);
    expect(briefing.trafficLight).toBe('red');
    const target = briefing.exerciseTargets[0]!;
    expect(target.progressionAction).toBe('deload');
    expect(target.recommendedWeightKg).toBeNull();
    expect(target.recommendedReps).toBe(9);
    expect(target.recommendedReps).toBeLessThan(10);
    expect(target.recommendedRir).toBe(3);
    expect(target.rationale).toContain('-15% reps');
  });

  it('construye plan estructurado de escalada para modos new, push, hold y deload', () => {
    const ctx = createTestContext();
    const now = nowUnix();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    seedBaselineHealth(ctx, todayIso, 65); // green

    // 1. Sin historial -> modo 'new'
    const newBriefing = ctx.healthCoach.getPreWorkoutBriefing(null, 'indoor_climbing');
    expect(newBriefing.climbingContext).toMatchObject({
      progressionAction: 'new',
      recommendedMinRoutes: 5,
      recommendedMaxRoutes: 8,
      warmupColors: ['blue'],
      workingColors: ['green', 'orange'],
      projectColors: [],
      recommendedMaxAttempts: 3,
    });
    expect(newBriefing.climbingContext?.targetSummary).toContain('5-8 rutas');

    // Insertar sesión de escalada hace 3 días (8 rutas, máx completada 'purple', proyecto 'red')
    const d3 = shiftDateIso(todayIso, -3);
    const t3 = now - 3 * 86400;
    const climbId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, finished_at, duration_minutes, source, exercise_type, created_at, updated_at)
           VALUES ('Natural Climb', ?, ?, ?, 70, 'manual', 'climbing', ?, ?)`
        )
        .run(d3, t3, t3 + 4200, now, now).lastInsertRowid
    );
    const insertRoute = ctx.dbCtx.sqlite.prepare(
      `INSERT INTO fitness_climbing_routes (workout_id, route_number, colors_json, manual_grade, grade_score, attempts, is_completed, is_pr, created_at)
       VALUES (?, ?, ?, NULL, 50, ?, ?, 0, ?)`
    );
    insertRoute.run(climbId, 1, '["green"]', 1, 1, now);
    insertRoute.run(climbId, 2, '["orange"]', 1, 1, now);
    insertRoute.run(climbId, 3, '["yellow"]', 1, 1, now);
    insertRoute.run(climbId, 4, '["yellow"]', 2, 1, now);
    insertRoute.run(climbId, 5, '["purple"]', 2, 1, now);
    insertRoute.run(climbId, 6, '["purple"]', 3, 1, now);
    insertRoute.run(climbId, 7, '["red"]', 3, 0, now);
    insertRoute.run(climbId, 8, '["red"]', 2, 0, now);

    // 2. Semáforo verde + fresco + >=1 día desde última sesión -> 'push'
    // 6 completadas [green, orange, yellow, yellow, purple, purple] -> P75 = yellow
    const pushBriefing = ctx.healthCoach.getPreWorkoutBriefing(null, 'indoor_climbing');
    expect(pushBriefing.climbingContext).toMatchObject({
      progressionAction: 'push',
      recommendedMinRoutes: 7,
      recommendedMaxRoutes: 10,
      warmupColors: ['green', 'orange'],
      workingColors: ['yellow'],
      projectColors: ['red'],
      recommendedMaxAttempts: 4,
    });
    expect(pushBriefing.climbingContext?.targetSummary).toContain('Proyecto Rojo');

    // 3. Semáforo ámbar (sueño justo < 390 min) -> 'hold'
    ctx.dbCtx.sqlite
      .prepare(`UPDATE health_daily_logs SET sleep_minutes = 330 WHERE date_iso = ?`)
      .run(todayIso);

    const holdBriefing = ctx.healthCoach.getPreWorkoutBriefing(null, 'indoor_climbing');
    expect(holdBriefing.trafficLight).toBe('amber');
    expect(holdBriefing.climbingContext?.progressionAction).toBe('hold');
    expect(holdBriefing.climbingContext?.recommendedMaxAttempts).toBe(3);
    expect(holdBriefing.climbingContext?.workingColors).toEqual(['yellow']);
    expect(holdBriefing.climbingContext?.projectColors).toEqual(['red']);

    // 4. Semáforo rojo -> 'deload' (sin projectColors y menor volumen/intentos)
    ctx.dbCtx.sqlite
      .prepare(`UPDATE health_daily_logs SET hrv_ms = 20 WHERE date_iso = ?`)
      .run(todayIso);

    const deloadBriefing = ctx.healthCoach.getPreWorkoutBriefing(null, 'indoor_climbing');
    expect(deloadBriefing.trafficLight).toBe('red');
    expect(deloadBriefing.climbingContext?.progressionAction).toBe('deload');
    expect(deloadBriefing.climbingContext?.projectColors).toEqual([]);
    expect(deloadBriefing.climbingContext?.recommendedMaxAttempts).toBe(2);
    expect(deloadBriefing.climbingContext?.workingColors).toEqual(['orange']);
    expect(deloadBriefing.climbingContext?.warmupColors).toEqual(['green']);
  });

  it('recomienda reducir ayuda al llegar al techo en verde y subir ayuda en semáforo rojo para ejercicios assisted', () => {
    const ctx = createTestContext();
    const todayIso = getTodayIsoMadrid();
    seedBaselineHealth(ctx, todayIso, 65);
    const now = Math.floor(Date.now() / 1000);

    const dipsId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Fondos', 'fondos', 'triceps', '["chest","shoulders"]', NULL, 'assisted', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );
    const routineId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_routines (name, color, sort_order, created_at, updated_at)
           VALUES ('Tríceps asistido', '#10b981', 0, ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_routine_items (routine_id, exercise_id, sort_order, target_sets, target_reps_min, target_reps_max)
         VALUES (?, ?, 0, 3, 8, 12)`
      )
      .run(routineId, dipsId);

    const d3 = shiftDateIso(todayIso, -3);
    const t3 = now - 3 * 86400;
    const wId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
           VALUES (?, 'Tríceps asistido', ?, ?, ?, 40, 'manual', ?, ?)`
        )
        .run(routineId, d3, t3, t3 + 2400, now, now).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_sets (workout_id, exercise_id, equipment, set_number, set_type, weight_kg, reps, rir, is_completed, created_at)
         VALUES (?, ?, 'machine', 1, 'normal', 25, 12, 2, 1, ?), (?, ?, 'machine', 2, 'normal', 25, 12, 2, 1, ?)`
      )
      .run(wId, dipsId, now, wId, dipsId, now);

    const greenBriefing = ctx.healthCoach.getPreWorkoutBriefing(routineId);
    expect(greenBriefing.trafficLight).toBe('green');
    expect(greenBriefing.exerciseTargets[0]).toMatchObject({
      exerciseId: dipsId,
      progressionAction: 'push',
      recommendedWeightKg: 22.5,
      recommendedReps: 8,
    });

    // Red traffic light -> deload by increasing assistance (+5 kg)
    ctx.dbCtx.sqlite
      .prepare(`UPDATE health_daily_logs SET hrv_ms = 20 WHERE date_iso = ?`)
      .run(todayIso);
    const redBriefing = ctx.healthCoach.getPreWorkoutBriefing(routineId);
    expect(redBriefing.trafficLight).toBe('red');
    expect(redBriefing.exerciseTargets[0]).toMatchObject({
      exerciseId: dipsId,
      progressionAction: 'deload',
      recommendedWeightKg: 30,
    });
  });

  it('excluye ejercicios assisted de estimated1RmGains y segmenta progreso por equipamiento', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);
    const todayIso = getTodayIsoMadrid();
    const d5 = shiftDateIso(todayIso, -5);
    const now = nowUnix();

    const dipsId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Fondos Asistidos', 'fondos asistidos', 'triceps', '[]', 'machine', 'assisted', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );
    const curlId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
           VALUES ('Curl', 'curl', 'biceps', '[]', 'dumbbell', 'weight', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );

    const wPrior = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
           VALUES ('Brazo', ?, ?, ?, 40, 'manual', ?, ?)`
        )
        .run(d5, now - 5 * 86400, now - 5 * 86400 + 2400, now, now).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_sets (workout_id, exercise_id, equipment, set_number, set_type, weight_kg, reps, is_completed, created_at)
         VALUES
          (?, ?, 'machine', 1, 'normal', 20, 8, 1, ?),
          (?, ?, 'barbell', 1, 'normal', 40, 8, 1, ?),
          (?, ?, 'dumbbell', 1, 'normal', 12, 8, 1, ?)`
      )
      .run(wPrior, dipsId, now, wPrior, curlId, now, wPrior, curlId, now);

    const wToday = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
           VALUES ('Brazo', ?, ?, ?, 45, 'manual', ?, ?)`
        )
        .run(todayIso, now - 3600, now, now, now).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_sets (workout_id, exercise_id, equipment, set_number, set_type, weight_kg, reps, is_completed, created_at)
         VALUES
          (?, ?, 'machine', 1, 'normal', 30, 10, 1, ?),
          (?, ?, 'dumbbell', 1, 'normal', 15, 8, 1, ?)`
      )
      .run(wToday, dipsId, now, wToday, curlId, now);

    const res = await ctx.app.request(`/api/health-coach/post-workout/${wToday}`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const dto = (await res.json()) as CoachPostWorkoutDebriefDTO;
    expect(dto.estimated1RmGains.map((g) => g.exerciseId)).toEqual([curlId]);
    expect(dto.estimated1RmGains[0]?.current1RmKg).toBeGreaterThan(
      dto.estimated1RmGains[0]?.previousBest1RmKg ?? 0
    );
  });

  it('invalida la caché de pre-workout/post-workout si cambia input_hash o el modelo, y filtra D+1', async () => {
    let llmCalls = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/chat/completions')) {
        llmCalls += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          model?: string;
          user?: string;
          messages?: Array<{ role: string; content: string }>;
        };
        const userMsg = body.messages?.find((m) => m.role === 'user')?.content ?? '';
        const isPost = userMsg.includes('debrief post-entreno');
        const payload = isPost
          ? {
              headline: `Post #${llmCalls}`,
              summary: 'Resumen post.',
              highlights: ['Buen ritmo'],
              nextTimeFocus: 'Mantener técnica',
            }
          : {
              headline: `Pre #${llmCalls}`,
              strategySummary: 'Planifica tus series.',
              warnings: [],
              adjustments: [],
            };
        return new Response(
          JSON.stringify({
            model: body.model ?? 'google/gemma-4-12b-qat',
            choices: [{ message: { content: JSON.stringify(payload) } }],
            usage: { prompt_tokens: 50, completion_tokens: 30 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const ctx = createTestContext(mockFetch);
    const { todayIso, benchId, pushRoutineId, wPushLatest } = seedFitnessFixtures(ctx);
    seedBaselineHealth(ctx, todayIso, 65);
    const cookie = await loginCookie(ctx);
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

    // Insertar datos futuros (D+1): no deben contaminar hrvMs ni exerciseTargets
    const tomorrowIso = shiftDateIso(todayIso, 1);
    const now = nowUnix();
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO health_daily_logs (date_iso, steps, sleep_minutes, resting_hr_bpm, hrv_ms, source, updated_at)
         VALUES (?, 12000, 480, 49, 99, 'google_health', ?)`
      )
      .run(tomorrowIso, now);
    const wFuture = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
           VALUES (?, 'Push futuro', ?, ?, ?, 40, 'manual', ?, ?)`
        )
        .run(pushRoutineId, tomorrowIso, now + 86400, now + 86400 + 2400, now, now).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_sets (workout_id, exercise_id, set_number, set_type, weight_kg, reps, rir, is_completed, created_at)
         VALUES (?, ?, 1, 'normal', 150, 5, 1, 1, ?)`
      )
      .run(wFuture, benchId, now);

    const directPre = ctx.healthCoach.getPreWorkoutBriefing(pushRoutineId);
    expect(directPre.hrvMs).toBe(65);
    expect(directPre.exerciseTargets[0]?.lastWeightKg).toBe(85);

    // 1. Generar y verificar acierto de caché
    const g1 = await ctx.app.request('/api/health-coach/pre-workout/generate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ routineId: pushRoutineId }),
    });
    expect(g1.status).toBe(200);
    expect(((await g1.json()) as CoachPreWorkoutBriefingDTO).llmCached).toBe(false);
    expect(llmCalls).toBe(1);

    // 2. Cambiar biometría de hoy -> cambia input_hash -> invalida caché
    ctx.dbCtx.sqlite
      .prepare(`UPDATE health_daily_logs SET hrv_ms = 22 WHERE date_iso = ?`)
      .run(todayIso);
    const getStale = await ctx.app.request(`/api/health-coach/pre-workout?routineId=${pushRoutineId}`, {
      headers: { Cookie: cookie },
    });
    expect(((await getStale.json()) as CoachPreWorkoutBriefingDTO).llmAdvice).toBeNull();

    const g2 = await ctx.app.request('/api/health-coach/pre-workout/generate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ routineId: pushRoutineId }),
    });
    expect(((await g2.json()) as CoachPreWorkoutBriefingDTO).llmCached).toBe(false);
    expect(llmCalls).toBe(2);

    // 3. Generar post-workout y cambiar modelo activo -> invalida caché de ambos
    const p1 = await ctx.app.request(`/api/health-coach/post-workout/${wPushLatest}/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    expect(((await p1.json()) as CoachPostWorkoutDebriefDTO).llmCached).toBe(false);
    expect(llmCalls).toBe(3);

    const settingsRes = await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ coachModelSynth: 'otro-modelo/coach' }),
    });
    expect(settingsRes.status).toBe(200);

    const p2 = await ctx.app.request(`/api/health-coach/post-workout/${wPushLatest}/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    const p2Dto = (await p2.json()) as CoachPostWorkoutDebriefDTO;
    expect(p2Dto.llmCached).toBe(false);
    expect(p2Dto.llmModel).toBe('otro-modelo/coach');
    expect(llmCalls).toBe(4);
  });

  it('explicita escalas 1-5 y 1-3 del check-in en el prompt y contexto pre-entreno', async () => {
    let capturedSystem = '';
    let capturedUser = '';
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/chat/completions')) {
        const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role: string; content: string }>;
        };
        capturedSystem = reqBody.messages?.find((m) => m.role === 'system')?.content ?? '';
        capturedUser = reqBody.messages?.find((m) => m.role === 'user')?.content ?? '';
        return new Response(
          JSON.stringify({
            model: 'google/gemma-4-12b-qat',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    headline: 'Sesión controlada',
                    strategySummary: 'Energía normal (3/5), controla hombro.',
                    warnings: ['Molestia moderada en hombro (2/3)'],
                    adjustments: ['Mantén RIR 2-3 en empuje'],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 40 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL in test: ${url}`);
    };

    const ctx = createTestContext(mockFetch);
    const { todayIso, pushRoutineId } = seedFitnessFixtures(ctx);
    seedBaselineHealth(ctx, todayIso, 62);
    const cookie = await loginCookie(ctx);

    const checkinRes = await ctx.app.request(`/api/checkins/${todayIso}`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        energyScore: 3,
        stressScore: 2,
        discomforts: { shoulder: 2 },
      }),
    });
    expect(checkinRes.status).toBe(200);

    const genRes = await ctx.app.request('/api/health-coach/pre-workout/generate', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ routineId: pushRoutineId }),
    });
    expect(genRes.status).toBe(200);
    expect(capturedSystem).toContain('1-5 para energía y estrés');
    expect(capturedSystem).toContain('3/5 es nivel medio/normal');
    expect(capturedSystem).toContain('1-3 para molestias');
    expect(capturedUser).toContain('"energiaSobre5":"3/5"');
    expect(capturedUser).toContain('"estresSobre5":"2/5"');
    expect(capturedUser).toContain('"severidadSobre3":"2/3"');
  });

  it('marca semáforo rojo si hay fiebre cutánea (>= 0.5 °C) o SpO2 < 94% en log fresco aunque HRV/FCR sean normales', () => {
    const ctx = createTestContext();
    const { todayIso, pushRoutineId } = seedFitnessFixtures(ctx);
    seedBaselineHealth(ctx, todayIso, 62);

    ctx.googleHealth.upsertDailyLog(
      {
        dateIso: todayIso,
        sleepMinutes: 460,
        hrvMs: 64,
        restingHrBpm: 54,
        skinTempDeviationC: 0.65,
        spo2AvgPct: 93.2,
      },
      'google_health'
    );

    const briefing = ctx.healthCoach.getPreWorkoutBriefing(pushRoutineId);
    expect(briefing.trafficLight).toBe('red');
    expect(briefing.trafficReason).toContain('Temp. cutánea alterada');
    expect(briefing.trafficReason).toContain('SpO₂ nocturna baja');
  });

  it('ignora rutinas archivadas, evita biometría caduca, respeta meta baja de sueño y no afirma HRV óptima sin biométricos', async () => {
    const ctx = createTestContext();
    const { todayIso, pushRoutineId, pullRoutineId } = seedFitnessFixtures(ctx);

    // 1. Archivar la rutina que llevaría más días sin hacerse (pullRoutineId)
    const now = nowUnix();
    ctx.dbCtx.sqlite
      .prepare('UPDATE fitness_routines SET archived = 1, updated_at = ? WHERE id = ?')
      .run(now, pullRoutineId);

    // Añadir un log biométrico muy antiguo (>2 días) con Salud activa -> NO debe devolverse como fresco
    ctx.settings.update({ healthModuleEnabled: true, coachGoalSleepMinutes: 300 });
    const oldDate = shiftDateIso(todayIso, -10);
    ctx.googleHealth.upsertDailyLog(
      { dateIso: oldDate, hrvMs: 25, restingHrBpm: 80, sleepMinutes: 250 },
      'google_health'
    );

    const staleBriefing = ctx.healthCoach.getPreWorkoutBriefing(null);
    expect(staleBriefing.recommendedRoutine?.id).toBe(pushRoutineId);
    expect(staleBriefing.selectedRoutine?.id).toBe(pushRoutineId);
    expect(staleBriefing.hrvMs).toBeNull();
    expect(staleBriefing.restingHrBpm).toBeNull();
    expect(staleBriefing.sleepMinutes).toBeNull();
    expect(staleBriefing.trafficLight).toBe('green');
    expect(staleBriefing.trafficReason).not.toContain('HRV, FC de reposo');

    // 2. Meta de sueño baja (300 min = 5h) cumplida con 305 min en log fresco -> debe quedar VERDE (no ámbar)
    ctx.googleHealth.upsertDailyLog(
      { dateIso: todayIso, hrvMs: 62, restingHrBpm: 52, sleepMinutes: 305 },
      'google_health'
    );
    const lowGoalBriefing = ctx.healthCoach.getPreWorkoutBriefing(pushRoutineId);
    expect(lowGoalBriefing.trafficLight).toBe('green');
  });

  it('respeta secuencia fija (recover_skipped y advance), avisa por fatiga con alternativa y conserva secuencia en modo libre', () => {
    const ctx = createTestContext();
    const todayIso = getTodayIsoMadrid();
    const { sqlite } = ctx.dbCtx;
    const nowTs = Math.floor(Date.now() / 1000);

    const exChest = ctx.fitness.createExercise({ name: 'Press banca seq', muscleGroup: 'chest' });
    const exQuads = ctx.fitness.createExercise({ name: 'Sentadilla seq', muscleGroup: 'quads' });
    const exBack = ctx.fitness.createExercise({ name: 'Remo seq', muscleGroup: 'back' });
    const exHam = ctx.fitness.createExercise({ name: 'Peso muerto rumano seq', muscleGroup: 'hamstrings' });

    const r1 = ctx.fitness.createRoutine({
      name: '1.Torso A',
      color: '#10b981',
      items: [{ exerciseId: exChest.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10 }],
    });
    const r2 = ctx.fitness.createRoutine({
      name: '2.Pierna A',
      color: '#06b6d4',
      items: [{ exerciseId: exQuads.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10 }],
    });
    const r3 = ctx.fitness.createRoutine({
      name: '3.Torso B',
      color: '#f59e0b',
      items: [{ exerciseId: exBack.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10 }],
    });
    const r4 = ctx.fitness.createRoutine({
      name: '4.Pierna B',
      color: '#8b5cf6',
      items: [{ exerciseId: exHam.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10 }],
    });

    // Activar secuencia fija 1 -> 2 -> 3 -> 4 con recover_skipped
    ctx.settings.update({
      fitnessRoutineRecommendationMode: 'fixed_sequence',
      fitnessRoutineSequence: [r1.id, r2.id, r3.id, r4.id],
      fitnessRoutineSequenceSkipPolicy: 'recover_skipped',
    });

    const insertWorkout = (routineId: number, daysAgo: number, exId: number, sets = 3) => {
      const d = shiftDateIso(todayIso, -daysAgo);
      const startedAt = nowTs - daysAgo * 86_400;
      const wId = Number(
        sqlite
          .prepare(
            `INSERT INTO fitness_workouts (routine_id, name, source, date_iso, started_at, duration_minutes, created_at, updated_at)
             VALUES (?, 'Sesión', 'manual', ?, ?, 50, ?, ?)`
          )
          .run(routineId, d, startedAt, startedAt, startedAt).lastInsertRowid
      );
      for (let i = 0; i < sets; i++) {
        sqlite
          .prepare(
            `INSERT INTO fitness_workout_sets (workout_id, exercise_id, set_number, set_type, weight_kg, reps, is_completed, created_at)
             VALUES (?, ?, ?, 'normal', 60, 10, 1, ?)`
          )
          .run(wId, exId, i + 1, startedAt);
      }
    };

    // Secuencia 1, 2 -> toca 3 incluso aunque 3 tenga espalda fatigada
    insertWorkout(r1.id, 6, exChest.id, 3);
    insertWorkout(r2.id, 4, exQuads.id, 3);
    // Fatigar espalda hoy con sesión suelta de escalada/remo (sin routine_id)
    const todayTs = nowTs - 3600;
    const fatWId = Number(
      sqlite
        .prepare(
          `INSERT INTO fitness_workouts (routine_id, name, source, date_iso, started_at, duration_minutes, created_at, updated_at)
           VALUES (NULL, 'Tirón extra', 'manual', ?, ?, 40, ?, ?)`
        )
        .run(todayIso, todayTs, todayTs, todayTs).lastInsertRowid
    );
    for (let i = 0; i < 6; i++) {
      sqlite
        .prepare(
          `INSERT INTO fitness_workout_sets (workout_id, exercise_id, set_number, set_type, weight_kg, reps, is_completed, created_at)
           VALUES (?, ?, ?, 'normal', 50, 10, 1, ?)`
        )
        .run(fatWId, exBack.id, i + 1, todayTs);
    }

    const dueBriefing = ctx.healthCoach.getPreWorkoutBriefing();
    expect(dueBriefing.recommendedRoutine?.id).toBe(r3.id);
    expect(dueBriefing.recommendedRoutine?.mode).toBe('fixed_sequence');
    expect(dueBriefing.recommendedRoutine?.sequencePosition).toBe(3);
    expect(dueBriefing.recommendedRoutine?.sequenceLength).toBe(4);
    expect(dueBriefing.recommendedRoutine?.recoveredSkipped).toBe(false);
    expect(dueBriefing.recommendedRoutine?.warning).toBeTruthy();
    expect(dueBriefing.recommendedRoutine?.alternativeRoutine).toBeTruthy();
    expect(dueBriefing.recommendedRoutine?.alternativeRoutine?.id).not.toBe(r3.id);

    // Simular salto: hizo r4 -> con recover_skipped recupera r3 pendiente
    insertWorkout(r4.id, 1, exHam.id, 3);
    const recoverBriefing = ctx.healthCoach.getPreWorkoutBriefing();
    expect(recoverBriefing.recommendedRoutine?.id).toBe(r3.id);
    expect(recoverBriefing.recommendedRoutine?.recoveredSkipped).toBe(true);

    // Cambiar a 'advance' -> tras r4 salta a r1
    ctx.settings.update({ fitnessRoutineSequenceSkipPolicy: 'advance' });
    const advanceBriefing = ctx.healthCoach.getPreWorkoutBriefing();
    expect(advanceBriefing.recommendedRoutine?.id).toBe(r1.id);
    expect(advanceBriefing.recommendedRoutine?.recoveredSkipped).toBe(false);

    // Volver a modo libre no borra la secuencia guardada
    ctx.settings.update({ fitnessRoutineRecommendationMode: 'free_freshness' });
    expect(ctx.settings.getPublicSettings().fitnessRoutineSequence).toEqual([
      r1.id,
      r2.id,
      r3.id,
      r4.id,
    ]);
    const freeBriefing = ctx.healthCoach.getPreWorkoutBriefing();
    expect(freeBriefing.recommendedRoutine?.mode).toBe('free_freshness');
    expect(freeBriefing.recommendedRoutine?.warning).toBeNull();
  });

  it('filtra activePlaybookRules en pre-entreno para mostrar solo reglas aplicables hoy', () => {
    const ctx = createTestContext();
    const now = nowUnix();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    seedBaselineHealth(ctx, todayIso, 70);

    // Hoy durmió bien (470m) -> regla de sueño corto NO debe aparecer
    ctx.dbCtx.sqlite
      .prepare('UPDATE health_daily_logs SET sleep_minutes = 470 WHERE date_iso = ?')
      .run(todayIso);

    const ts = now;
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO coach_playbook
           (slug, domain, title, summary, rule_json, stats_json, confidence, status, created_at, updated_at)
         VALUES
           ('rule-short-sleep', 'strength_volume', 'Dormir poco baja RIR', 'Aplica solo con sueño < 405m', ?, ?, 'alta', 'active', ?, ?),
           ('rule-good-sleep', 'sleep_autonomic', 'Sueño bueno hoy', 'Aplica cuando duermes >= 450m', ?, ?, 'media', 'active', ?, ?)`
      )
      .run(
        JSON.stringify({
          condition: { metric: 'sleepMinutes', op: '<', ref: 'value', value: 405 },
          filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
          outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'down' },
        }),
        JSON.stringify({
          evaluatedAtIso: todayIso,
          windowDays: 120,
          nA: 10,
          nB: 10,
          medianA: 1,
          medianB: 2,
          meanA: 1,
          meanB: 2,
          delta: -1,
          deltaPct: -50,
          cliffsDelta: -0.8,
          effectSizeLabel: 'grande',
          temporalConsistency: 1,
          verdict: 'confirmed',
          summary: 'ok',
        }),
        ts,
        ts,
        JSON.stringify({
          condition: { metric: 'sleepMinutes', op: '>=', ref: 'value', value: 450 },
          outcome: { metric: 'readinessScore', lagDays: 0, expectedDirection: 'up' },
        }),
        JSON.stringify({
          evaluatedAtIso: todayIso,
          windowDays: 120,
          nA: 10,
          nB: 10,
          medianA: 72,
          medianB: 60,
          meanA: 72,
          meanB: 60,
          delta: 12,
          deltaPct: 20,
          cliffsDelta: 0.45,
          effectSizeLabel: 'medio',
          temporalConsistency: 1,
          verdict: 'confirmed',
          summary: 'ok',
        }),
        ts,
        ts
      );

    const briefing = ctx.healthCoach.getPreWorkoutBriefing();
    expect(briefing.activePlaybookRules.map((r) => r.title)).toEqual(['Sueño bueno hoy']);
  });

  it('hereda molestia 3/3 como 2/3 y enfermo como ámbar con check-in parcial, y permite descartarlo en 1 toque', async () => {
    const ctx = createTestContext();
    const { todayIso, pushRoutineId } = seedFitnessFixtures(ctx);
    seedBaselineHealth(ctx, todayIso, 62);
    const cookie = await loginCookie(ctx);
    const yesterdayIso = shiftDateIso(todayIso, -1);

    // Ayer: molestia 3/3 en hombro y etiqueta enfermo
    const yRes = await ctx.app.request(`/api/checkins/${yesterdayIso}`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        energyScore: 2,
        stressScore: 4,
        tags: ['enfermo'],
        discomforts: { shoulder: 3 },
      }),
    });
    expect(yRes.status).toBe(200);

    // Hoy: check-in parcial sin molestias ni enfermo
    const tRes = await ctx.app.request(`/api/checkins/${todayIso}`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        energyScore: 4,
        discomforts: {},
      }),
    });
    expect(tRes.status).toBe(200);

    const carried = ctx.healthCoach.getPreWorkoutBriefing(pushRoutineId);
    expect(carried.carriedOverFromYesterday).toBe(true);
    expect(carried.trafficLight).toBe('amber');
    expect(carried.trafficReason.toLowerCase()).toContain('enfermo');
    const shoulderAlert = carried.discomfortAlerts?.find((a) => a.zone === 'shoulder');
    expect(shoulderAlert).toBeDefined();
    expect(shoulderAlert?.severity).toBe(2);

    // Descarte en 1 toque
    const dismissRes = await ctx.app.request('/api/health-coach/pre-workout/dismiss-carryover', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(dismissRes.status).toBe(200);
    expect(await dismissRes.json()).toEqual({ ok: true, dismissedDateIso: todayIso });

    const dismissed = ctx.healthCoach.getPreWorkoutBriefing(pushRoutineId);
    expect(dismissed.carriedOverFromYesterday).toBe(false);
    expect(dismissed.discomfortAlerts).toHaveLength(0);
    expect(dismissed.trafficLight).toBe('green');
  });

  it('sin RIR bloquea push con failure o solo 1 serie en techo y permite push con >=2 series en techo sin failure', () => {
    const ctx = createTestContext();
    const now = nowUnix();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    seedBaselineHealth(ctx, todayIso, 65);

    const insertEx = (name: string) =>
      Number(
        ctx.dbCtx.sqlite
          .prepare(
            `INSERT INTO fitness_exercises (name, norm_name, muscle_group, secondary_muscles_json, equipment, load_mode, created_at, updated_at)
             VALUES (?, ?, 'chest', '[]', 'barbell', 'weight', ?, ?)`
          )
          .run(name, name.toLowerCase(), now, now).lastInsertRowid
      );

    const exOneSet = insertEx('Banca una en techo');
    const exFailure = insertEx('Banca fallo');
    const exTwoSets = insertEx('Banca dos en techo');

    const routineId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_routines (name, color, created_at, updated_at)
           VALUES ('Sin RIR', '#10b981', ?, ?)`
        )
        .run(now, now).lastInsertRowid
    );
    ctx.dbCtx.sqlite
      .prepare(
        `INSERT INTO fitness_routine_items (routine_id, exercise_id, sort_order, target_sets, target_reps_min, target_reps_max)
         VALUES (?, ?, 1, 3, 6, 8), (?, ?, 2, 3, 6, 8), (?, ?, 3, 3, 6, 8)`
      )
      .run(routineId, exOneSet, routineId, exFailure, routineId, exTwoSets);

    const d4 = shiftDateIso(todayIso, -4);
    const t4 = now - 4 * 86400;
    const wId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (routine_id, name, date_iso, started_at, finished_at, duration_minutes, source, created_at, updated_at)
           VALUES (?, 'Sin RIR', ?, ?, ?, 45, 'manual', ?, ?)`
        )
        .run(routineId, d4, t4, t4 + 2700, now, now).lastInsertRowid
    );
    const insertSet = ctx.dbCtx.sqlite.prepare(
      `INSERT INTO fitness_workout_sets (workout_id, exercise_id, equipment, set_number, set_type, weight_kg, reps, rir, is_completed, created_at)
       VALUES (?, ?, 'barbell', ?, ?, ?, ?, NULL, 1, ?)`
    );
    // 1 serie en techo (8 reps) + 1 por debajo (7 reps), sin RIR -> hold
    insertSet.run(wId, exOneSet, 1, 'normal', 80, 8, now);
    insertSet.run(wId, exOneSet, 2, 'normal', 80, 7, now);
    // 2 series en techo pero una marked as failure -> hold
    insertSet.run(wId, exFailure, 1, 'normal', 80, 8, now);
    insertSet.run(wId, exFailure, 2, 'failure', 80, 8, now);
    // 2 series en techo sin failure -> push (+2.5 kg)
    insertSet.run(wId, exTwoSets, 1, 'normal', 80, 8, now);
    insertSet.run(wId, exTwoSets, 2, 'normal', 80, 8, now);

    const briefing = ctx.healthCoach.getPreWorkoutBriefing(routineId);
    expect(briefing.trafficLight).toBe('green');
    const byEx = new Map(briefing.exerciseTargets.map((t) => [t.exerciseId, t]));
    expect(byEx.get(exOneSet)?.progressionAction).toBe('hold');
    expect(byEx.get(exFailure)?.progressionAction).toBe('hold');
    expect(byEx.get(exTwoSets)?.progressionAction).toBe('push');
    expect(byEx.get(exTwoSets)?.recommendedWeightKg).toBe(82.5);
  });

  it('usa P75 en escalada: 7 naranjas y 1 amarilla aislada fijan workingColors orange y projectColors yellow', () => {
    const ctx = createTestContext();
    const now = nowUnix();
    const todayIso = getTodayIsoMadrid(new Date(), 'Europe/Madrid');
    seedBaselineHealth(ctx, todayIso, 65);

    const d3 = shiftDateIso(todayIso, -3);
    const t3 = now - 3 * 86400;
    const climbId = Number(
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, finished_at, duration_minutes, source, exercise_type, created_at, updated_at)
           VALUES ('Boulder P75', ?, ?, ?, 60, 'manual', 'climbing', ?, ?)`
        )
        .run(d3, t3, t3 + 3600, now, now).lastInsertRowid
    );
    const insertRoute = ctx.dbCtx.sqlite.prepare(
      `INSERT INTO fitness_climbing_routes (workout_id, route_number, colors_json, manual_grade, grade_score, attempts, is_completed, is_pr, created_at)
       VALUES (?, ?, ?, NULL, 50, 1, 1, 0, ?)`
    );
    for (let i = 1; i <= 7; i++) {
      insertRoute.run(climbId, i, '["orange"]', now);
    }
    insertRoute.run(climbId, 8, '["yellow"]', now);

    const briefing = ctx.healthCoach.getPreWorkoutBriefing(null, 'indoor_climbing');
    expect(briefing.trafficLight).toBe('green');
    expect(briefing.climbingContext?.progressionAction).toBe('push');
    expect(briefing.climbingContext?.workingColors).toEqual(['orange']);
    expect(briefing.climbingContext?.projectColors).toEqual(['yellow']);
  });
});
