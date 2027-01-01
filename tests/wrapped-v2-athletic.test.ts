import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { computeAthleticRadar } from '../src/server/services/wrapped.js';

const tempDirs: string[] = [];
const contexts: PetaoContext[] = [];

function createTestContext(fetchImpl?: typeof fetch): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-wrapped-v2-'));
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

afterEach(() => {
  while (contexts.length > 0) {
    try {
      contexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // Ignorar
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Petao Wrapped 2.0 — rigor analítico, radar justo y caché multi-idioma', () => {
  it('umbral de desbloqueo: año con <5 sesiones y <14 días queda bloqueado y no llama al LLM', async () => {
    let llmCalled = false;
    const ctx = createTestContext(async () => {
      llmCalled = true;
      throw new Error('LLM no debería llamarse en año bloqueado');
    });
    ctx.settings.update({ llmBaseUrl: 'https://llm.example.local/v1' });
    ctx.fitness.createWorkout({
      name: 'Única sesión',
      dateIso: '2026-06-10',
      durationMinutes: 45,
      sets: [],
    });

    const res = await ctx.wrapped.generateWrapped(2026, { force: true, useLlm: true });
    expect(res.payload.isUnlocked).toBe(false);
    expect(res.payload.unlockProgress.workouts).toBe(1);
    expect(res.payload.coach.archetypeId).toBe('en_construccion');
    expect(llmCalled).toBe(false);
  });

  it('biggestE1RmGain ignora saltos aislados de 2 sesiones y premia progresión consolidada por medianas', async () => {
    const ctx = createTestContext();
    const fluky = ctx.fitness.createExercise({
      name: 'Accesorio raro',
      muscleGroup: 'biceps',
      equipment: 'dumbbell',
    });
    const squat = ctx.fitness.createExercise({
      name: 'Sentadilla',
      muscleGroup: 'quads',
      equipment: 'barbell',
    });

    // Solo 2 sesiones en accesorio con +75% artificial -> debe ignorarse
    ctx.fitness.createWorkout({
      name: 'S1',
      dateIso: '2026-01-10',
      sets: [{ exerciseId: fluky.id, weightKg: 8, reps: 10, isCompleted: true }],
    });
    ctx.fitness.createWorkout({
      name: 'S2',
      dateIso: '2026-01-17',
      sets: [{ exerciseId: fluky.id, weightKg: 14, reps: 10, isCompleted: true }],
    });

    // 6 sesiones en Sentadilla a lo largo de > 28 días con progresión real
    const squatDates = ['2026-02-01', '2026-02-15', '2026-03-01', '2026-03-15', '2026-04-01', '2026-04-15'];
    const squatWeights = [100, 100, 102.5, 112.5, 115, 117.5];
    squatDates.forEach((dateIso, i) => {
      ctx.fitness.createWorkout({
        name: `Pierna ${i + 1}`,
        dateIso,
        sets: [{ exerciseId: squat.id, weightKg: squatWeights[i]!, reps: 5, isCompleted: true }],
      });
    });

    const res = await ctx.wrapped.generateWrapped(2026, { force: true, useLlm: false });
    expect(res.payload.strength.biggestE1RmGain).not.toBeNull();
    expect(res.payload.strength.biggestE1RmGain?.name).toBe('Sentadilla');
    expect(res.payload.strength.biggestE1RmGain?.isConsolidated).toBe(true);
    expect(res.payload.strength.biggestE1RmGain?.sessionsCount).toBe(6);
  });

  it('habitsAndBody no inventa delta anual con pesajes < 21 días y detecta ciclos recomp_cycle con EMA', async () => {
    const ctx = createTestContext();
    // 2025: solo 5 días entre pesajes
    ctx.fitness.upsertBodyMetric({ dateIso: '2025-12-20', weightKg: 80 });
    ctx.fitness.upsertBodyMetric({ dateIso: '2025-12-25', weightKg: 78.2 });
    const w2025 = await ctx.wrapped.generateWrapped(2025, { force: true, useLlm: false });
    expect(w2025.payload.habitsAndBody.weightDeltaKg).toBeNull();
    expect(w2025.payload.habitsAndBody.bodyArcKind).toBe('insufficient_span');

    // 2026: sube de 76 a 80 y vuelve a 76.5
    ctx.fitness.upsertBodyMetric({ dateIso: '2026-01-05', weightKg: 76 });
    for (let d = 1; d <= 10; d += 1) {
      ctx.fitness.upsertBodyMetric({ dateIso: `2026-05-${String(d).padStart(2, '0')}`, weightKg: 80.5 });
    }
    for (let d = 1; d <= 10; d += 1) {
      ctx.fitness.upsertBodyMetric({ dateIso: `2026-11-${String(d).padStart(2, '0')}`, weightKg: 76.5 });
    }
    const w2026 = await ctx.wrapped.generateWrapped(2026, { force: true, useLlm: false });
    expect(w2026.payload.habitsAndBody.bodyArcKind).toBe('recomp_cycle');
  });

  it('preWorkoutSessions cuenta el tag autoritativo pre_workout de daily_checkins', async () => {
    const ctx = createTestContext();
    ctx.fitness.createWorkout({
      name: 'Entreno normal',
      dateIso: '2026-04-10',
      durationMinutes: 50,
      preWorkout: false,
      sets: [],
    });
    ctx.checkins.upsertCheckin('2026-04-10', {
      tags: ['pre_workout'],
    });
    const res = await ctx.wrapped.generateWrapped(2026, { force: true, useLlm: false });
    expect(res.payload.strength.preWorkoutSessions).toBe(1);
    expect(res.payload.strength.preWorkoutPct).toBe(100);
  });

  it('computeAthleticRadar no penaliza módulos desactivados ni ausencia de escalada', () => {
    const radar = computeAthleticRadar({
      totalWorkouts: 120,
      strengthSessions: 90,
      volumeTons: 300,
      totalSets: 1400,
      totalPrs: 20,
      biggestE1RmGainPct: 12,
      biggestE1RmConsolidated: true,
      climbingSessions: 0,
      completedRoutes: 0,
      flashRatePct: null,
      climbPrCount: 0,
      cardioSessions: 30,
      cardioDistanceKm: 180,
      cardioElevationGainM: 1200,
      aerobicEfficiencyDeltaPct: 5,
      walkingSessions: 0,
      activeDays: 120,
      weeksMeetingGoal: 40,
      activeSpanWeeks: 48,
      bestWeeklyStreak: 10,
      totalHours: 140,
      totalKm: 0,
      totalActiveMinutes: 0,
      loggedDays: 0,
      avgHrvMs: null,
      deepAndRemPct: null,
      totalSleepDays: 0,
      avgRestingHrBpm: null,
      avgRir: 2,
      perceivedDifficultyLogged: 40,
      checkinDays: 60,
      disciplinedLowEnergyWorkouts: 5,
      activePatternCount: 5,
      uniqueExercisesCount: 25,
      yoyWorkoutsDeltaPct: 15,
      healthModuleEnabled: false,
    });
    expect(radar.consistency).toBeGreaterThan(60);
    expect(radar.strength).toBeGreaterThan(70);
    expect(radar.endurance).toBeGreaterThan(60);
    expect(radar.recovery).toBeGreaterThan(50);
    expect(radar.versatility).toBeGreaterThan(65);
  });

  it('locales_cache_json preserva el análisis ES cuando el usuario consulta EN y vuelve a ES', async () => {
    const ctx = createTestContext();
    for (let i = 1; i <= 5; i += 1) {
      ctx.fitness.createWorkout({
        name: `Sesión ${i}`,
        dateIso: `2026-06-0${i}`,
        durationMinutes: 50,
        sets: [],
      });
    }
    const es = await ctx.wrapped.getOrGenerateWrapped(2026, { locale: 'es', useLlm: false });
    const en = await ctx.wrapped.getOrGenerateWrapped(2026, { locale: 'en', useLlm: false });
    expect(es.payload.locale).toBe('es');
    expect(en.payload.locale).toBe('en');
    expect(en.payload.overview.favoriteWeekday).not.toMatch(/Lunes|Martes|Miércoles|Jueves|Viernes|Sábado|Domingo/);

    const row = ctx.dbCtx.sqlite
      .prepare('SELECT locales_cache_json FROM annual_wrapped_snapshots WHERE year = 2026')
      .get() as { locales_cache_json: string };
    const parsed = JSON.parse(row.locales_cache_json) as Record<string, { locale: string }>;
    expect(parsed.es?.locale).toBe('es');
    expect(parsed.en?.locale).toBe('en');
  });

  it('conserva anecdotes reales (workoutNotes y discomfortZones) en el upgrade diferido ?useLlm=1', async () => {
    let llmPromptBody = '';
    const ctx = createTestContext(async (input, init) => {
      if (String(input).endsWith('/chat/completions')) {
        llmPromptBody = String(init?.body ?? '');
        return new Response(
          JSON.stringify({
            model: 'local-test',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    tier: 'base',
                    disciplineTag: 'Fuerza Base',
                    title: 'Progreso Constante',
                    motto: 'Constancia diaria.',
                    signatureStrength: { title: 'Fuerza', detail: '5 sesiones' },
                    keyHabit: { title: 'Check-in', detail: 'Seguimiento activo' },
                    competitiveEdge: { title: 'Disciplina', detail: 'Sin fallos' },
                    blindSpot: { title: 'Hombro', detail: 'Gestión de carga' },
                    seasonChronicle: 'Crónica de prueba.',
                    honestAudit: 'Auditoría de prueba.',
                    headline: 'Temporada con control de carga',
                    archetypeTagline: 'Base sólida y consciente.',
                    compassHighlights: ['A', 'B', 'C'],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${String(input)}`);
    });
    ctx.settings.update({ llmBaseUrl: 'http://llm.example.local/v1', coachModelSynth: 'local-test' });

    for (let i = 1; i <= 5; i += 1) {
      ctx.fitness.createWorkout({
        name: `Fuerza #${i}`,
        dateIso: `2026-07-0${i}`,
        durationMinutes: 50,
        notes: i === 2 ? 'Molestia leve en hombro al calentar' : undefined,
        sets: [],
      });
    }
    ctx.checkins.upsertCheckin('2026-07-02', {
      discomforts: { shoulder: 2 },
    });

    // Paso 1: lectura rápida determinista (sin LLM)
    const fast = await ctx.wrapped.getOrGenerateWrapped(2026, { useLlm: false, locale: 'es' });
    expect(fast.payload.coach.athleticProfile.source).toBe('deterministic');
    expect(fast.payload.coach.anecdotes?.workoutNotes.length).toBeGreaterThanOrEqual(1);
    expect(fast.payload.coach.anecdotes?.discomfortZones[0]?.zoneId).toBe('shoulder');

    // Paso 2: upgrade diferido ?useLlm=1 debe conservar las anecdotes en el prompt
    const upgraded = await ctx.wrapped.getOrGenerateWrapped(2026, { useLlm: true, locale: 'es' });
    expect(upgraded.payload.coach.athleticProfile.source).toBe('llm');
    const parsedReq = JSON.parse(llmPromptBody) as {
      messages: Array<{ role: string; content: string }>;
    };
    const userPrompt = parsedReq.messages.find((m) => m.role === 'user')?.content ?? '';
    expect(userPrompt).toContain('Molestia leve en hombro al calentar');
    expect(userPrompt).toContain('"zoneId":"shoulder"');
  });

  it('las sesiones de escalada NO inflan las series de Tirón y expone cobertura real + equivalencia de tiempo', async () => {
    const ctx = createTestContext();
    const rowEx = ctx.fitness.createExercise({
      name: 'Remo con barra',
      muscleGroup: 'back',
      equipment: 'barbell',
    });
    // 1 sesión manual con 4 series de espalda
    ctx.fitness.createWorkout({
      name: 'Torso A',
      dateIso: '2026-06-01',
      durationMinutes: 60,
      sets: Array.from({ length: 4 }, () => ({
        exerciseId: rowEx.id,
        weightKg: 70,
        reps: 8,
        isCompleted: true,
      })),
    });
    // 10 sesiones importadas de fuerza sin series + 20 sesiones de escalada importadas
    for (let i = 1; i <= 10; i += 1) {
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, exercise_type, created_at, updated_at)
           VALUES ('Fuerza', ?, ?, 50, 'google_health', 'STRENGTH_TRAINING', ?, ?)`
        )
        .run(`2026-05-${String(i).padStart(2, '0')}`, 1777600000 + i * 86400, 1777600000, 1777600000);
    }
    for (let i = 1; i <= 20; i += 1) {
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, exercise_type, created_at, updated_at)
           VALUES ('Escalada indoor', ?, ?, 90, 'google_health', 'INDOOR_CLIMBING', ?, ?)`
        )
        .run(`2026-04-${String(i).padStart(2, '0')}`, 1775000000 + i * 86400, 1775000000, 1775000000);
    }

    const res = await ctx.wrapped.generateWrapped(2026, { force: true, useLlm: false, locale: 'es' });
    const pullPattern = res.payload.anatomy.movementPatterns?.find((p) => p.id === 'pull');
    // Solo las 4 series reales (NO 4 + 20*3 = 64)
    expect(pullPattern?.effectiveSets).toBe(4);
    expect(res.payload.anatomy.sessionsWithSets).toBe(1);
    expect(res.payload.anatomy.totalStrengthSessions).toBe(11);
    expect(res.payload.overview.strengthMinutes).toBe(560);
    expect(res.payload.overview.climbingMinutes).toBe(1800);
    expect(res.payload.overview.timeEquivalenceLabel).toContain('películas');

    const resEn = await ctx.wrapped.generateWrapped(2026, { force: true, useLlm: false, locale: 'en' });
    expect(resEn.payload.overview.timeEquivalenceLabel).toContain('movies');
  });

  it('expone checkinCalendar ordenado cronológicamente con energía y estrés percibidos', async () => {
    const ctx = createTestContext();
    ctx.checkins.upsertCheckin('2026-03-10', { energyScore: 4, stressScore: 2 });
    ctx.checkins.upsertCheckin('2026-03-11', { energyScore: 2, stressScore: 5 });
    ctx.checkins.upsertCheckin('2026-03-12', { tags: ['creatina'] }); // sin energía ni estrés

    const res = await ctx.wrapped.generateWrapped(2026, { force: true, useLlm: false });
    expect(res.payload.habitsAndBody.checkinCalendar).toEqual([
      { dateIso: '2026-03-10', energyScore: 4, stressScore: 2 },
      { dateIso: '2026-03-11', energyScore: 2, stressScore: 5 },
    ]);
  });
});
