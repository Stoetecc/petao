import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { DEFAULT_BANNER_SLOTS } from '../src/server/services/settings.js';
import { getTodayIsoMadrid, shiftDateIso } from '../src/server/utils/time.js';
import type { FitnessBannerDTO, SettingsDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createBannerTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-banner-'));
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

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('FitnessBannerService & GET /api/fitness/banner', () => {
  it('devuelve 4 tarjetas custom por defecto y 4 dinámicas únicas sin datos previos', async () => {
    const ctx = createBannerTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const res = await ctx.app.request('/api/fitness/banner', {
        headers: { Cookie: cookie },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as FitnessBannerDTO;

      expect(body.slots).toEqual(DEFAULT_BANNER_SLOTS);
      expect(body.custom).toHaveLength(4);
      expect(body.custom.map((c) => c.id)).toEqual(DEFAULT_BANNER_SLOTS);
      expect(body.dynamic).toHaveLength(4);

      const allIds = [...body.custom, ...body.dynamic].map((c) => c.id);
      expect(new Set(allIds).size).toBe(8);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('persiste los 4 slots elegidos en ajustes, los excluye de dynamic y valida duplicados/inválidos', async () => {
    const ctx = createBannerTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

      const customSlots = ['readiness', 'last_pr', 'acwr', 'milestone'] as const;
      const putRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          fitnessBannerSlots: [...customSlots],
          fitnessWeeklyWorkoutGoal: 4,
        }),
      });
      expect(putRes.status).toBe(200);
      const updated = (await putRes.json()) as SettingsDTO;
      expect(updated.fitnessBannerSlots).toEqual([...customSlots]);
      expect(updated.fitnessWeeklyWorkoutGoal).toBe(4);

      const bannerRes = await ctx.app.request('/api/fitness/banner', {
        headers: { Cookie: cookie },
      });
      expect(bannerRes.status).toBe(200);
      const banner = (await bannerRes.json()) as FitnessBannerDTO;
      expect(banner.custom.map((c) => c.id)).toEqual([...customSlots]);
      for (const dyn of banner.dynamic) {
        expect(customSlots).not.toContain(dyn.id);
      }

      const dupRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          fitnessBannerSlots: ['readiness', 'readiness', 'acwr', 'milestone'],
        }),
      });
      expect(dupRes.status).toBe(400);

      const invalidRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          fitnessBannerSlots: ['readiness', 'no_existe', 'acwr', 'milestone'],
        }),
      });
      expect(invalidRes.status).toBe(400);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('destaca last_pr con severity positive cuando hubo un PR ayer', async () => {
    const ctx = createBannerTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();
      const tenDaysAgoIso = shiftDateIso(todayIso, -10);
      const yesterdayIso = shiftDateIso(todayIso, -1);

      const exRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Press banca test',
          muscleGroup: 'chest',
          equipment: 'barbell',
          loadMode: 'weight',
        }),
      });
      expect(exRes.status).toBe(201);
      const ex = (await exRes.json()) as { id: number };

      const baseTs = Math.floor(Date.now() / 1000) - 10 * 86_400;
      const baseWRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Empuje base',
          dateIso: tenDaysAgoIso,
          startedAt: baseTs,
          finishedAt: baseTs + 3600,
          durationMinutes: 60,
          sets: [
            {
              exerciseId: ex.id,
              setNumber: 1,
              setType: 'normal',
              weightKg: 80,
              reps: 5,
              isCompleted: true,
            },
          ],
        }),
      });
      expect(baseWRes.status).toBe(201);

      const ts = Math.floor(Date.now() / 1000) - 86_400;
      const wRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Empuje',
          dateIso: yesterdayIso,
          startedAt: ts,
          finishedAt: ts + 3600,
          durationMinutes: 60,
          sets: [
            {
              exerciseId: ex.id,
              setNumber: 1,
              setType: 'normal',
              weightKg: 95,
              reps: 5,
              isCompleted: true,
            },
          ],
        }),
      });
      expect(wRes.status).toBe(201);

      const bannerRes = await ctx.app.request('/api/fitness/banner', {
        headers: { Cookie: cookie },
      });
      expect(bannerRes.status).toBe(200);
      const banner = (await bannerRes.json()) as FitnessBannerDTO;
      const prCard = banner.dynamic.find((c) => c.id === 'last_pr');
      expect(prCard).toBeDefined();
      expect(prCard?.severity).toBe('positive');
      expect(prCard?.reason).toBe('Nuevo PR');
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('destaca next_workout con acción start_routine tras 4 días sin entrenar', async () => {
    const ctx = createBannerTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();
      const fourDaysAgo = shiftDateIso(todayIso, -4);

      const exRes = await ctx.app.request('/api/fitness/exercises', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Remo barra',
          muscleGroup: 'back',
          equipment: 'barbell',
          loadMode: 'weight',
        }),
      });
      expect(exRes.status).toBe(201);
      const ex = (await exRes.json()) as { id: number };

      const rRes = await ctx.app.request('/api/fitness/routines', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Tirón A',
          items: [{ exerciseId: ex.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10 }],
        }),
      });
      expect(rRes.status).toBe(201);
      const routine = (await rRes.json()) as { id: number };

      const ts = Math.floor(Date.now() / 1000) - 4 * 86_400;
      const wRes = await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Sesión previa',
          routineId: routine.id,
          dateIso: fourDaysAgo,
          startedAt: ts,
          finishedAt: ts + 3000,
          durationMinutes: 50,
          sets: [
            {
              exerciseId: ex.id,
              setNumber: 1,
              setType: 'normal',
              weightKg: 70,
              reps: 8,
              isCompleted: true,
            },
          ],
        }),
      });
      expect(wRes.status).toBe(201);

      const bannerRes = await ctx.app.request('/api/fitness/banner', {
        headers: { Cookie: cookie },
      });
      expect(bannerRes.status).toBe(200);
      const banner = (await bannerRes.json()) as FitnessBannerDTO;
      const nextCard = banner.dynamic.find((c) => c.id === 'next_workout');
      expect(nextCard).toBeDefined();
      expect(nextCard?.action).toEqual({
        type: 'start_routine',
        routineId: routine.id,
        label: 'Empezar',
      });
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('mantiene orden determinista en dynamic en llamadas repetidas el mismo día', () => {
    const ctx = createBannerTestContext();
    try {
      const first = ctx.fitnessBanner.getBanner('2026-12-09');
      const second = ctx.fitnessBanner.getBanner('2026-12-09');
      expect(first.dynamic.map((c) => c.id)).toEqual(second.dynamic.map((c) => c.id));
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('incluye tarjetas dinámicas de escalada (climbing_level y climbing_summary) según actividad reciente', async () => {
    const ctx = createBannerTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();
      const tenDaysAgo = shiftDateIso(todayIso, -10);
      const yesterdayIso = shiftDateIso(todayIso, -1);

      const baseTs = Math.floor(Date.now() / 1000) - 10 * 86_400;
      await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionKind: 'indoor_climbing',
          name: 'Escalada base',
          dateIso: tenDaysAgo,
          startedAt: baseTs,
          finishedAt: baseTs + 3600,
          durationMinutes: 60,
          climbingRoutes: [{ colors: ['green'], attempts: 1, isCompleted: true }],
        }),
      });

      const ts = Math.floor(Date.now() / 1000) - 86_400;
      await ctx.app.request('/api/fitness/workouts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionKind: 'indoor_climbing',
          name: 'Natural Climb',
          dateIso: yesterdayIso,
          startedAt: ts,
          finishedAt: ts + 4500,
          durationMinutes: 75,
          climbingRoutes: [{ colors: ['purple'], manualGrade: '6B+', attempts: 2, isCompleted: true }],
        }),
      });

      const bannerRes = await ctx.app.request('/api/fitness/banner', {
        headers: { Cookie: cookie },
      });
      expect(bannerRes.status).toBe(200);
      const banner = (await bannerRes.json()) as FitnessBannerDTO;

      const levelCard = banner.dynamic.find((c) => c.id === 'climbing_level');
      expect(levelCard).toBeDefined();
      expect(levelCard?.value).toBe('6B+');
      expect(levelCard?.severity).toBe('positive');
      expect(levelCard?.reason).toBe('Nuevo techo');

      const summaryCard = banner.dynamic.find((c) => c.id === 'climbing_summary');
      expect(summaryCard).toBeDefined();
      expect(summaryCard?.value).toBe(2);
      expect(summaryCard?.reason).toBe('Solape tirón 48h');
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('calcula correctamente los 5 widgets sleep_last_night, neglected_muscle, acwr, plateau y last_week_recap', async () => {
    const ctx = createBannerTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = '2026-12-16';

      // Configurar objetivo de sueño manteniendo slots por defecto para que los 4 primeros aparezcan en dynamic (donde se preserva reason)
      const cfgPut = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          coachGoalSleepMinutes: 480,
        }),
      });
      expect(cfgPut.status).toBe(200);

      // Sueño anoche con déficit (> 60 min por debajo del objetivo) + media 7d previa
      for (let offset = 6; offset >= 1; offset -= 1) {
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: shiftDateIso(todayIso, -offset),
            sleepMinutes: offset === 1 ? 350 : 480,
          },
          'google_health'
        );
      }

      // Ejercicios para neglected_muscle, acwr y plateau
      const neglectedEx = ctx.fitness.createExercise({
        name: 'Elevaciones laterales',
        muscleGroup: 'shoulders',
        equipment: 'dumbbell',
      });
      const mainEx = ctx.fitness.createExercise({
        name: 'Sentadilla trasera',
        muscleGroup: 'quads',
        equipment: 'barbell',
      });

      // Grupo shoulders olvidado hace 15 días
      ctx.fitness.createWorkout({
        name: 'Hombro antiguo',
        dateIso: shiftDateIso(todayIso, -15),
        sets: [{ exerciseId: neglectedEx.id, equipment: 'dumbbell', weightKg: 10, reps: 12, isCompleted: true }],
      });

      // Plateau: >= 4 sesiones de Sentadilla trasera en las últimas 6 semanas con un PR hace 36 días (e1RM ~163kg)
      // y sesiones posteriores más ligeras sin PR (con muchas series hoy para disparar sobrecarga ACWR > 1.5 sin superar el PR)
      ctx.fitness.createWorkout({
        name: 'Pierna PR lejano',
        dateIso: shiftDateIso(todayIso, -36),
        sets: [{ exerciseId: mainEx.id, equipment: 'barbell', weightKg: 140, reps: 5, isCompleted: true }],
      });
      ctx.fitness.createWorkout({
        name: 'Pierna S2',
        dateIso: shiftDateIso(todayIso, -22),
        sets: [{ exerciseId: mainEx.id, equipment: 'barbell', weightKg: 80, reps: 5, isCompleted: true }],
      });
      ctx.fitness.createWorkout({
        name: 'Pierna S3',
        dateIso: shiftDateIso(todayIso, -10),
        sets: [{ exerciseId: mainEx.id, equipment: 'barbell', weightKg: 80, reps: 5, isCompleted: true }],
      });
      ctx.fitness.createWorkout({
        name: 'Pierna Hoy Carga',
        dateIso: todayIso,
        sets: Array.from({ length: 8 }, () => ({
          exerciseId: mainEx.id,
          equipment: 'barbell',
          weightKg: 80,
          reps: 5,
          isCompleted: true,
        })),
      });

      // Consultar ruta HTTP y dynamic con fecha fija de miércoles (acwr 90, sleep_last_night 70, neglected_muscle 65, plateau 50)
      const banner1Res = await ctx.app.request('/api/fitness/banner', { headers: { Cookie: cookie } });
      expect(banner1Res.status).toBe(200);
      const banner1 = ctx.fitnessBanner.getBanner(todayIso);
      const byDynId = new Map(banner1.dynamic.map((c) => [c.id, c]));

      const sleepCard = byDynId.get('sleep_last_night')!;
      expect(sleepCard).toBeDefined();
      expect(sleepCard.value).toBe(5.8);
      expect(sleepCard.severity).toBe('warning');
      expect(sleepCard.reason).toBe('Déficit de sueño');

      const neglectedCard = byDynId.get('neglected_muscle')!;
      expect(neglectedCard).toBeDefined();
      expect(neglectedCard.value).toBe(15);
      expect(neglectedCard.severity).toBe('warning');
      expect(neglectedCard.reason).toBe('Grupo atrasado');

      const acwrCard = byDynId.get('acwr')!;
      expect(acwrCard).toBeDefined();
      expect(typeof acwrCard.value).toBe('number');
      expect(Number(acwrCard.value)).toBeGreaterThan(1.5);
      expect(acwrCard.severity).toBe('alert');
      expect(acwrCard.reason).toBe('Sobrecarga');

      const plateauCard = byDynId.get('plateau')!;
      expect(plateauCard).toBeDefined();
      expect(plateauCard.value).toBe(5);
      expect(plateauCard.severity).toBe('warning');
      expect(plateauCard.reason).toBe('Posible meseta');

      // last_week_recap en lunes ('2026-12-21' es lunes -> dow=0) para activar relevancia alta y razón
      const mondayBanner = ctx.fitnessBanner.getBanner('2026-12-21');
      const recapDyn = mondayBanner.dynamic.find((c) => c.id === 'last_week_recap');
      expect(recapDyn).toBeDefined();
      expect(recapDyn?.reason).toBe('Resumen semanal');
      expect(recapDyn?.subtitle).toContain('Volumen:');
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('acwr del banner incluye escalada y fuerza google_health, y se oculta en arranque en frío (<8d)', async () => {
    const ctx = createBannerTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();

      // Poner 'acwr' en slots custom para inspeccionar su valor o placeholder directamente
      const putRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          fitnessBannerSlots: ['acwr', 'week_goal', 'streak', 'milestone'],
        }),
      });
      expect(putRes.status).toBe(200);

      const ex = ctx.fitness.createExercise({
        name: 'Press banca ACWR',
        muscleGroup: 'chest',
        equipment: 'barbell',
      });

      // 1) Solo sesiones en los últimos 5 días (arranque en frío sin base crónica previa) -> placeholder (value: null)
      ctx.fitness.createWorkout({
        name: 'Empuje reciente 1',
        dateIso: shiftDateIso(todayIso, -3),
        durationMinutes: 50,
        sets: Array.from({ length: 6 }, () => ({
          exerciseId: ex.id,
          equipment: 'barbell',
          weightKg: 80,
          reps: 5,
          isCompleted: true,
        })),
      });
      ctx.fitness.createWorkout({
        name: 'Empuje reciente 2',
        dateIso: shiftDateIso(todayIso, -1),
        durationMinutes: 50,
        sets: Array.from({ length: 6 }, () => ({
          exerciseId: ex.id,
          equipment: 'barbell',
          weightKg: 80,
          reps: 5,
          isCompleted: true,
        })),
      });

      const coldBannerRes = await ctx.app.request('/api/fitness/banner', { headers: { Cookie: cookie } });
      expect(coldBannerRes.status).toBe(200);
      const coldBanner = (await coldBannerRes.json()) as FitnessBannerDTO;
      const coldAcwr = coldBanner.custom.find((c) => c.id === 'acwr')!;
      expect(coldAcwr.value).toBeNull();

      // 2) Añadir historial previo de escalada y fuerza google_health (sin series) en las semanas -2 y -3
      //    Antes habría dado >3x por ignorar sesiones sin series; ahora queda equilibrado (<1.5x)
      for (const offset of [-10, -16, -23]) {
        const dIso = shiftDateIso(todayIso, offset);
        ctx.dbCtx.sqlite
          .prepare(
            `INSERT INTO fitness_workouts (date_iso, started_at, finished_at, duration_minutes, name, source, exercise_type, created_at, updated_at)
             VALUES (?, ?, ?, 70, 'Escalada indoor', 'google_health', 'INDOOR_CLIMBING', ?, ?)`
          )
          .run(dIso, 1000, 5200, 1000, 1000);
      }
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (date_iso, started_at, finished_at, duration_minutes, name, source, exercise_type, created_at, updated_at)
           VALUES (?, ?, ?, 60, 'Fuerza', 'google_health', 'STRENGTH_TRAINING', ?, ?)`
        )
        .run(shiftDateIso(todayIso, -20), 1000, 4600, 1000, 1000);

      const warmBannerRes = await ctx.app.request('/api/fitness/banner', { headers: { Cookie: cookie } });
      expect(warmBannerRes.status).toBe(200);
      const warmBanner = (await warmBannerRes.json()) as FitnessBannerDTO;
      const warmAcwr = warmBanner.custom.find((c) => c.id === 'acwr')!;
      expect(typeof warmAcwr.value).toBe('number');
      expect(Number(warmAcwr.value)).toBeLessThan(1.5);
      expect(warmAcwr.subtitle).toContain('pts');
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('muestra alerta warning en volume_trend y no alerta por volumen positivo en lunes (días<3), y considera rutinas 0-series + escalada en neglected_muscle', async () => {
    const ctx = createBannerTestContext();
    try {
      const cookie = await loginCookie(ctx);
      expect(cookie).toBeTruthy();
      const exChest = ctx.fitness.createExercise({ name: 'Press banca', muscleGroup: 'chest', equipment: 'barbell' });
      const exForearm = ctx.fitness.createExercise({ name: 'Curl muñeca', muscleGroup: 'forearms', equipment: 'dumbbell' });
      const exCalves = ctx.fitness.createExercise({ name: 'Gemelo de pie', muscleGroup: 'calves', equipment: 'machine' });

      // Rutina activa con pecho (entrenado hace 2d) y gemelos (0 series en 90d!)
      ctx.fitness.createRoutine({
        name: 'Full',
        items: [
          { exerciseId: exChest.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 12 },
          { exerciseId: exCalves.id, targetSets: 3, targetRepsMin: 12, targetRepsMax: 15 },
        ],
      });

      // Volumen histórico alto en las 4 semanas previas al lunes '2026-12-21'
      for (const offset of [-7, -14, -21, -28]) {
        ctx.fitness.createWorkout({
          name: 'Heavy',
          dateIso: shiftDateIso('2026-12-21', offset),
          durationMinutes: 50,
          sets: Array.from({ length: 4 }, () => ({
            exerciseId: exChest.id,
            equipment: 'barbell',
            weightKg: 100,
            reps: 10,
            isCompleted: true,
          })),
        });
      }

      // Lunes '2026-12-21': pico de volumen en 1 día -> NO debe disparar alerta positiva en lunes (daysElapsed < 3)
      ctx.fitness.createWorkout({
        name: 'Lunes explosivo',
        dateIso: '2026-12-21',
        durationMinutes: 55,
        sets: [
          ...Array.from({ length: 8 }, () => ({
            exerciseId: exChest.id,
            equipment: 'barbell' as const,
            weightKg: 100,
            reps: 10,
            isCompleted: true,
          })),
          {
            exerciseId: exForearm.id,
            equipment: 'dumbbell' as const,
            weightKg: 10,
            reps: 12,
            isCompleted: true,
          },
        ],
      });

      const mondayBanner = ctx.fitnessBanner.getBanner('2026-12-21');
      const volCardMon = mondayBanner.dynamic.find((c) => c.id === 'volume_trend') ?? mondayBanner.custom.find((c) => c.id === 'volume_trend');
      expect(volCardMon?.reason).toBeNull();
      expect(volCardMon?.severity).toBe('info');

      // El grupo neglected_muscle debe detectar calves (0 series en 90d de rutina activa) -> 90 días
      const neglectedCard = mondayBanner.dynamic.find((c) => c.id === 'neglected_muscle');
      expect(neglectedCard?.value).toBe(90);
      expect(neglectedCard?.subtitle).toContain('Gemelo');
      expect(neglectedCard?.severity).toBe('warning');
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('sincroniza next_workout con fixed_sequence y skipPolicy', async () => {
    const ctx = createBannerTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid();

      const ex = ctx.fitness.createExercise({ name: 'Press seq banner', muscleGroup: 'chest' });
      const r1 = ctx.fitness.createRoutine({
        name: '1.Torso A',
        items: [{ exerciseId: ex.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10 }],
      });
      const r2 = ctx.fitness.createRoutine({
        name: '2.Pierna A',
        items: [{ exerciseId: ex.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10 }],
      });
      const r3 = ctx.fitness.createRoutine({
        name: '3.Torso B',
        items: [{ exerciseId: ex.id, targetSets: 3, targetRepsMin: 8, targetRepsMax: 10 }],
      });

      const d2 = shiftDateIso(todayIso, -5);
      const d1 = shiftDateIso(todayIso, -3);
      const t2 = Math.floor(Date.now() / 1000) - 5 * 86_400;
      const t1 = Math.floor(Date.now() / 1000) - 3 * 86_400;

      // Hizo r1 hace 5 días y r2 hace 3 días -> toca r3
      for (const [rt, d, t] of [
        [r1, d2, t2],
        [r2, d1, t1],
      ] as const) {
        const res = await ctx.app.request('/api/fitness/workouts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            routineId: rt.id,
            name: rt.name,
            dateIso: d,
            startedAt: t,
            finishedAt: t + 3000,
            durationMinutes: 50,
            sets: [{ exerciseId: ex.id, weightKg: 60, reps: 10, isCompleted: true }],
          }),
        });
        expect(res.status).toBe(201);
      }

      ctx.settings.update({
        fitnessBannerSlots: ['next_workout', 'week_goal', 'streak', 'weight_trend'],
        fitnessRoutineRecommendationMode: 'fixed_sequence',
        fitnessRoutineSequence: [r1.id, r2.id, r3.id],
        fitnessRoutineSequenceSkipPolicy: 'recover_skipped',
      });

      const banner = ctx.fitnessBanner.getBanner(todayIso);
      const nextCard = banner.custom.find((c) => c.id === 'next_workout');
      expect(nextCard?.value).toBe('3.Torso B');
      expect(nextCard?.subtitle).toContain('Ciclo Día 3/3');
      expect(nextCard?.action).toEqual({
        type: 'start_routine',
        routineId: r3.id,
        label: 'Empezar',
      });
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('incluye sesiones de cardio y RIR/grupo muscular en el ACWR del banner igual que el Motor Analítico', () => {
    const ctx = createBannerTestContext();
    try {
      const todayIso = '2026-12-22';
      // 3 sesiones de carrera (cardio, no walking) en semanas crónicas previas + 1 hoy
      const dates = [
        shiftDateIso(todayIso, -20),
        shiftDateIso(todayIso, -14),
        shiftDateIso(todayIso, -9),
        todayIso,
      ];
      for (let i = 0; i < dates.length; i += 1) {
        const d = dates[i]!;
        const ts = Math.floor(new Date(`${d}T18:00:00Z`).getTime() / 1000);
        ctx.dbCtx.sqlite
          .prepare(
            `INSERT INTO fitness_workouts
             (name, date_iso, started_at, duration_minutes, source, exercise_type, avg_hr_bpm, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'google_health', 'RUNNING', 150, ?, ?)`
          )
          .run(`Carrera ${i + 1}`, d, ts, i === 3 ? 60 : 40, ts, ts);
      }

      const banner = ctx.fitnessBanner.getBanner(todayIso);
      const acwrCard = [...banner.custom, ...banner.dynamic].find((c) => c.id === 'acwr');
      expect(acwrCard).toBeDefined();
      expect(typeof acwrCard?.value).toBe('number');
      expect(Number(acwrCard?.value)).toBeGreaterThan(0);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });
});
