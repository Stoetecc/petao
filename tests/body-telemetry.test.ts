import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import { getTodayIsoMadrid, shiftDateIso } from '../src/server/utils/time.js';
import {
  computePerimeterReference,
  computeRfmBodyFatPct,
  computeVTaperRatio,
  computeWaistToHipRatio,
  computeWeightEmaSeries,
  computeWhtr,
} from '../src/shared/body-metrics.js';
import type { BodyTelemetryDTO } from '../src/shared/types.js';

const tempDirs: string[] = [];

function createTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-body-tel-'));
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

describe('Body Metrics pure anthropometric formulas', () => {
  it('computes WHtR, V-Taper, WHR, RFM and EMA weight series accurately', () => {
    expect(computeWhtr(74, 178)).toEqual({ ratio: 0.42, category: 'athletic' });
    expect(computeWhtr(82, 178)).toEqual({ ratio: 0.46, category: 'healthy' });
    expect(computeWhtr(92, 178)).toEqual({ ratio: 0.52, category: 'elevated' });
    expect(computeWhtr(105, 178)).toEqual({ ratio: 0.59, category: 'high' });

    expect(computeVTaperRatio(106, 80)).toBe(1.33);
    expect(computeWaistToHipRatio(80, 96)).toBe(0.83);
    expect(computeRfmBodyFatPct({ heightCm: 178, waistCm: 80, sex: 'male' })).toBe(19.5);
    expect(computeRfmBodyFatPct({ heightCm: 165, waistCm: 70, sex: 'female' })).toBe(28.9);
    expect(computeRfmBodyFatPct({ heightCm: 178, waistCm: 80, sex: 'other' })).toBeNull();

    const ema = computeWeightEmaSeries([
      { dateIso: '2026-11-01', weightKg: 80.0 },
      { dateIso: '2026-11-08', weightKg: 79.0 },
      { dateIso: '2026-11-15', weightKg: 78.0 },
    ]);
    expect(ema).toHaveLength(3);
    // Continuous-time EMA (alpha=0.2, dt=7d -> alpha_eff = 1 - 0.8^7 = 0.7902848):
    // 80 -> 79.2097 -> 78.2537
    expect(ema[0]!.emaWeightKg).toBe(80);
    expect(ema[1]!.emaWeightKg).toBe(79.2);
    expect(ema[2]!.emaWeightKg).toBe(78.3);
    expect(ema[2]!.hydrationNoiseKg).toBeLessThan(0);

    // Normalized perimeter references (relaxed athletic proportions by sex & height)
    const maleArm = computePerimeterReference({
      key: 'arm',
      latestCm: 34.7,
      heightCm: 178,
      sex: 'male',
    });
    expect(maleArm.referencePctOfHeight).toBe(19.5);
    expect(maleArm.referenceCm).toBe(34.7);
    expect(maleArm.referenceIndex).toBe(100);

    const femaleHip = computePerimeterReference({
      key: 'hip',
      latestCm: 96.9,
      heightCm: 170,
      sex: 'female',
    });
    expect(femaleHip.referencePctOfHeight).toBe(57);
    expect(femaleHip.referenceCm).toBe(96.9);
    expect(femaleHip.referenceIndex).toBe(100);

    const noHeight = computePerimeterReference({
      key: 'thigh',
      latestCm: 58,
      heightCm: null,
      sex: null,
    });
    expect(noHeight.referencePctOfHeight).toBe(33);
    expect(noHeight.referenceCm).toBeNull();
    expect(noHeight.referenceIndex).toBeNull();
  });
});

describe('Body Telemetry Lab (/api/fitness/body-telemetry)', () => {
  it('computes EMA kinetics, ETA, muscle-preserving cut partition, morphology, energy flux and relative strength', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);

      // Set biometric profile
      const settingsRes = await ctx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          profileBirthDate: '1994-05-15',
          profileSex: 'male',
          profileHeightCm: 178,
          coachGoalWeightKg: 74,
        }),
      });
      expect(settingsRes.status).toBe(200);

      // Seed 28 days of body metrics showing a clean cut (-2.8 kg raw, lean mass preserved ~65.6 kg)
      const checkpoints = [
        { offset: 28, weight: 80.0, fat: 18.0, muscle: 36.2, waist: 84.0, chest: 103, hip: 97, arm: 36.5, thigh: 57 },
        { offset: 21, weight: 79.3, fat: 17.3, muscle: 36.2, waist: 83.2, chest: 103, hip: 96.5, arm: 36.5, thigh: 57 },
        { offset: 14, weight: 78.6, fat: 16.5, muscle: 36.1, waist: 82.4, chest: 103, hip: 96.2, arm: 36.4, thigh: 56.8 },
        { offset: 7, weight: 77.9, fat: 15.8, muscle: 36.1, waist: 81.6, chest: 103, hip: 96.0, arm: 36.5, thigh: 56.8 },
        { offset: 0, weight: 77.2, fat: 15.0, muscle: 36.1, waist: 80.8, chest: 103, hip: 95.8, arm: 36.5, thigh: 56.8 },
      ];
      for (const cp of checkpoints) {
        ctx.fitness.upsertBodyMetric({
          dateIso: shiftDateIso(todayIso, -cp.offset),
          source: 'manual',
          weightKg: cp.weight,
          bodyFatPct: cp.fat,
          muscleMassKg: cp.muscle,
          waistCm: cp.waist,
          chestCm: cp.chest,
          hipCm: cp.hip,
          armCm: cp.arm,
          thighCm: cp.thigh,
        });
      }

      // Seed watch daily calories over last 14 days
      for (let offset = 13; offset >= 0; offset -= 1) {
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: shiftDateIso(todayIso, -offset),
            steps: 9200,
            activeCaloriesKcal: 480,
            totalCaloriesKcal: 2650,
          },
          'google_health'
        );
      }

      // Seed strength exercise & 2 workouts + 1 climbing workout
      const bench = ctx.fitness.createExercise({
        name: 'Press Banca Plano',
        muscleGroup: 'chest',
        equipment: 'barbell',
        loadMode: 'weight',
      });

      ctx.fitness.createWorkout({
        name: 'Fuerza 1',
        dateIso: shiftDateIso(todayIso, -20),
        durationMinutes: 55,
        sets: [
          { exerciseId: bench.id, equipment: 'barbell', setType: 'normal', weightKg: 80, reps: 5, isCompleted: true },
        ],
      });
      ctx.fitness.createWorkout({
        name: 'Fuerza 2',
        dateIso: shiftDateIso(todayIso, -2),
        durationMinutes: 55,
        sets: [
          { exerciseId: bench.id, equipment: 'barbell', setType: 'normal', weightKg: 87.5, reps: 5, isCompleted: true },
        ],
      });
      ctx.fitness.createWorkout({
        sessionKind: 'indoor_climbing',
        name: 'Rocódromo',
        dateIso: shiftDateIso(todayIso, -1),
        durationMinutes: 70,
        climbingRoutes: [
          { colors: ['purple'], manualGrade: '6B+', attempts: 2, isCompleted: true },
        ],
      });

      const res = await ctx.app.request('/api/fitness/body-telemetry', { headers });
      expect(res.status).toBe(200);
      const tel = (await res.json()) as BodyTelemetryDTO;

      expect(tel.profile.heightCm).toBe(178);
      expect(tel.profile.ageYears).toBeGreaterThanOrEqual(30);
      expect(tel.profile.bmrKcal).toBeGreaterThan(1500);
      expect(tel.profile.estimatedMaxHrBpm).toBeGreaterThan(170);

      expect(tel.weightKinetics.latestRawWeightKg).toBe(77.2);
      expect(tel.weightKinetics.latestEmaWeightKg).toBeGreaterThan(77.2);
      expect(tel.weightKinetics.weeklyRateKg).toBeLessThan(0);
      expect(tel.weightKinetics.etaWeeks).toBeGreaterThan(0);
      expect(tel.weightKinetics.etaDateIso).not.toBeNull();

      expect(tel.composition.bmi).toBeGreaterThan(20);
      expect(tel.composition.ffmi).toBeGreaterThan(18);
      expect(tel.composition.rfmBodyFatPct).not.toBeNull();
      expect(tel.composition.biaVsRfmDeltaPct).not.toBeNull();

      expect(tel.tissuePartitionByWindow['90d'].phase).toBe('muscle_preserving_cut');
      expect(tel.tissuePartitionByWindow['90d'].deltaFatMassKg!).toBeLessThan(-1);

      expect(tel.morphology.whtr).toBe(0.45);
      expect(tel.morphology.whtrCategory).toBe('healthy');
      expect(tel.morphology.vTaperRatio).toBe(1.27);
      expect(tel.morphology.whr).toBe(0.84);
      expect(tel.morphology.perimeters.arm.referencePctOfHeight).toBe(19.5);
      expect(tel.morphology.perimeters.arm.referenceCm).toBe(34.7);
      expect(tel.morphology.perimeters.arm.referenceIndex).toBeGreaterThan(100);
      expect(tel.morphology.perimeters.thigh.referencePctOfHeight).toBe(33);
      expect(tel.morphology.perimeters.thigh.referenceCm).toBe(58.7);
      expect(tel.morphology.perimeters.thigh.referenceIndex).toBeGreaterThan(90);

      expect(tel.energyFlux28d.avgWatchTotalKcal).toBe(2650);
      expect(tel.energyFlux28d.implicitDailyBalanceKcal!).toBeLessThan(0);
      expect(tel.energyFlux28d.inferredIntakeKcal!).toBeLessThan(2650);

      expect(tel.relativePerformance.lifts).toHaveLength(1);
      expect(tel.relativePerformance.lifts[0]!.name).toBe('Press Banca Plano');
      expect(tel.relativePerformance.lifts[0]!.relativeRatioBw).toBeGreaterThan(1.2);
      expect(tel.relativePerformance.lifts[0]!.driver).toBe('both');
      expect(tel.relativePerformance.climbing?.sessions90d).toBe(1);
      expect(tel.relativePerformance.climbing?.bestGradeLabel).toContain('6B+');

      // Dumbbell exercise must apply x2 bilateral multiplier to relative strength e1RM and ratio
      const dbPress = ctx.fitness.createExercise({
        name: 'Press Hombro Mancuernas',
        muscleGroup: 'shoulders',
        equipment: 'dumbbell',
        loadMode: 'weight',
      });
      ctx.fitness.createWorkout({
        name: 'Hombro 1',
        dateIso: shiftDateIso(todayIso, -10),
        durationMinutes: 40,
        sets: [
          { exerciseId: dbPress.id, equipment: 'dumbbell', setType: 'normal', weightKg: 20, reps: 10, isCompleted: true },
        ],
      });
      ctx.fitness.createWorkout({
        name: 'Hombro 2',
        dateIso: shiftDateIso(todayIso, -1),
        durationMinutes: 40,
        sets: [
          { exerciseId: dbPress.id, equipment: 'dumbbell', setType: 'normal', weightKg: 22.5, reps: 10, isCompleted: true },
        ],
      });

      const tel2 = (await (await ctx.app.request('/api/fitness/body-telemetry', { headers })).json()) as BodyTelemetryDTO;
      const dbLift = tel2.relativePerformance.lifts.find((l) => l.exerciseId === dbPress.id);
      expect(dbLift).toBeDefined();
      expect(dbLift!.equipment).toBe('dumbbell');
      // 22.5 * 2 = 45 kg -> e1RM = 45 * (1 + 10/30) = 60 kg
      expect(dbLift!.latestE1RmKg).toBe(60);
      expect(dbLift!.relativeRatioBw).toBeGreaterThan(0.7);

      // upsertBodyMetric en una fecha fuera de las 500 más recientes debe devolver el DTO sin undefined
      for (let i = 0; i < 510; i++) {
        const d = shiftDateIso(todayIso, -(i + 20));
        ctx.fitness.upsertBodyMetric({ dateIso: d, source: 'manual', weightKg: 76 });
      }
      const oldUpserted = ctx.fitness.upsertBodyMetric({
        dateIso: shiftDateIso(todayIso, -530),
        source: 'manual',
        weightKg: 79.5,
      });
      expect(oldUpserted).toBeDefined();
      expect(oldUpserted.weightKg).toBe(79.5);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('picks the symmetrically closest date in findClosestValue when candidates exist before and after targetIso', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie };
      const todayIso = getTodayIsoMadrid();
      // Hoy: cintura 80.0. En -31d: 84.0 (dist=1 de -30d). En -19d: 81.0 (dist=11 de -30d).
      // Antes del fix, -19d recibía dist=0 y ganaba erróneamente sobre -31d.
      ctx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -31), weightKg: 82, waistCm: 84 });
      ctx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -19), weightKg: 79, waistCm: 81 });
      ctx.fitness.upsertBodyMetric({ dateIso: todayIso, weightKg: 78, waistCm: 80 });

      const tel = (await (await ctx.app.request('/api/fitness/body-telemetry', { headers })).json()) as BodyTelemetryDTO;
      const waist = tel.morphology.perimeters.waist;
      expect(waist?.delta30dCm).toBe(-4);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('handles empty DB with null profile, merges same-day rows and tolerates invalid climbing colors_json', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie };
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);

      const emptyTel = (await (
        await ctx.app.request('/api/fitness/body-telemetry', { headers })
      ).json()) as BodyTelemetryDTO;
      expect(emptyTel.profile).toMatchObject({
        birthDate: null,
        sex: null,
        heightCm: null,
        ageYears: null,
        bmrKcal: null,
      });
      expect(emptyTel.weightKinetics.latestRawWeightKg).toBeNull();
      expect(emptyTel.tissuePartitionByWindow['90d'].phase).toBe('insufficient_data');
      expect(emptyTel.relativePerformance.lifts).toEqual([]);
      expect(emptyTel.relativePerformance.climbing).toBeNull();

      // Dos filas el mismo día: google_health aporta peso/grasa y manual aporta perímetros
      ctx.fitness.upsertBodyMetric({
        dateIso: todayIso,
        source: 'google_health',
        weightKg: 76.4,
        bodyFatPct: 16.5,
      });
      ctx.fitness.upsertBodyMetric({
        dateIso: todayIso,
        source: 'manual',
        waistCm: 80.5,
        chestCm: 102,
        hipCm: 95,
      });

      // Sesión de escalada con colors_json corrupto y vacío sin manual_grade
      const nowSec = Math.floor(Date.now() / 1000);
      const wRes = ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, source, exercise_type, created_at, updated_at)
           VALUES ('Escalada corrupta', ?, ?, 60, 'manual', 'INDOOR_CLIMBING', ?, ?)`
        )
        .run(todayIso, nowSec - 3600, nowSec, nowSec);
      const wId = Number(wRes.lastInsertRowid);
      ctx.dbCtx.sqlite
        .prepare(
          `INSERT INTO fitness_climbing_routes (workout_id, route_number, colors_json, manual_grade, grade_score, attempts, is_completed, is_pr, created_at)
           VALUES (?, 1, 'not-json', NULL, 0, 1, 1, 0, ?),
                  (?, 2, '[]', NULL, 0, 1, 1, 0, ?)`
        )
        .run(wId, nowSec, wId, nowSec);

      const tel = (await (
        await ctx.app.request('/api/fitness/body-telemetry', { headers })
      ).json()) as BodyTelemetryDTO;
      expect(tel.series).toHaveLength(1);
      expect(tel.series[0]?.rawWeightKg).toBe(76.4);
      expect(tel.series[0]?.bodyFatPct).toBe(16.5);
      expect(tel.series[0]?.waistCm).toBe(80.5);
      expect(tel.series[0]?.chestCm).toBe(102);
      expect(tel.relativePerformance.climbing?.sessions90d).toBe(1);
      expect(tel.relativePerformance.climbing?.bestGradeLabel).toBeTruthy();
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('classifies catabolic_cut, clean_bulk, hyper_bulk, recomp, maintenance and ETA boundaries', async () => {
    const scenarios: Array<{
      name: string;
      goalWeightKg: number | null;
      points: Array<{ offset: number; weight: number; fat: number }>;
      expectedPhase: BodyTelemetryDTO['tissuePartitionByWindow']['90d']['phase'];
      expectEtaNull: boolean;
    }> = [
      {
        name: 'catabolic_cut',
        goalWeightKg: 74,
        // EMA weight baja pero grasa sube -> pérdida magra dominante
        points: [
          { offset: 14, weight: 80, fat: 15 },
          { offset: 7, weight: 78, fat: 16.5 },
          { offset: 0, weight: 77, fat: 18 },
        ],
        expectedPhase: 'catabolic_cut',
        expectEtaNull: false,
      },
      {
        name: 'clean_bulk',
        goalWeightKg: 74,
        // EMA weight sube con bajada de % grasa -> >55% ganancia magra
        points: [
          { offset: 14, weight: 70, fat: 16 },
          { offset: 7, weight: 71.5, fat: 15.2 },
          { offset: 0, weight: 73, fat: 14.5 },
        ],
        expectedPhase: 'clean_bulk',
        expectEtaNull: false,
      },
      {
        name: 'hyper_bulk',
        goalWeightKg: 68, // goal < weight mientras rate > 0 (alejándose) -> ETA null
        // EMA weight sube y % grasa sube mucho -> exceso graso
        points: [
          { offset: 14, weight: 70, fat: 14 },
          { offset: 7, weight: 72.5, fat: 17 },
          { offset: 0, weight: 75, fat: 20 },
        ],
        expectedPhase: 'hyper_bulk',
        expectEtaNull: true,
      },
      {
        name: 'recomp',
        goalWeightKg: 75.1,
        points: [
          { offset: 14, weight: 75, fat: 19 },
          { offset: 7, weight: 75, fat: 18 },
          { offset: 0, weight: 75, fat: 17 },
        ],
        expectedPhase: 'recomp',
        expectEtaNull: true,
      },
      {
        name: 'maintenance',
        goalWeightKg: 50,
        points: [
          { offset: 14, weight: 75, fat: 17 },
          { offset: 7, weight: 75, fat: 17 },
          { offset: 0, weight: 75, fat: 17 },
        ],
        expectedPhase: 'maintenance',
        expectEtaNull: true,
      },
    ];

    for (const sc of scenarios) {
      const ctx = createTestContext();
      try {
        const cookie = await loginCookie(ctx);
        const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
        const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);
        if (sc.goalWeightKg != null) {
          await ctx.app.request('/api/settings', {
            method: 'PUT',
            headers,
            body: JSON.stringify({ coachGoalWeightKg: sc.goalWeightKg }),
          });
        }
        for (const pt of sc.points) {
          ctx.fitness.upsertBodyMetric({
            dateIso: shiftDateIso(todayIso, -pt.offset),
            weightKg: pt.weight,
            bodyFatPct: pt.fat,
          });
        }
        const tel = (await (
          await ctx.app.request('/api/fitness/body-telemetry', { headers })
        ).json()) as BodyTelemetryDTO;
        expect(tel.tissuePartitionByWindow['90d'].phase, sc.name).toBe(sc.expectedPhase);
        if (sc.expectEtaNull) {
          expect(tel.weightKinetics.etaDateIso, sc.name).toBeNull();
        } else {
          expect(tel.weightKinetics.etaDateIso, sc.name).not.toBeNull();
        }
      } finally {
        ctx.dbCtx.sqlite.close();
      }
    }

    // ETA rechazada cuando supera 104 semanas (> 2 años)
    const longEtaCtx = createTestContext();
    try {
      const cookie = await loginCookie(longEtaCtx);
      const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
      const todayIso = getTodayIsoMadrid(new Date(), longEtaCtx.config.timeZone);
      await longEtaCtx.app.request('/api/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ coachGoalWeightKg: 50 }),
      });
      longEtaCtx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -28), weightKg: 80 });
      longEtaCtx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -14), weightKg: 79.6 });
      longEtaCtx.fitness.upsertBodyMetric({ dateIso: todayIso, weightKg: 79.2 });
      const tel = (await (
        await longEtaCtx.app.request('/api/fitness/body-telemetry', { headers })
      ).json()) as BodyTelemetryDTO;
      expect(tel.weightKinetics.weeklyRateKg).toBeLessThan(-0.05);
      expect(tel.weightKinetics.etaWeeks).toBeNull();
      expect(tel.weightKinetics.etaDateIso).toBeNull();
    } finally {
      longEtaCtx.dbCtx.sqlite.close();
    }
  });

  it('identifies weight_down, strength_up, stable and regressing drivers in relative strength', async () => {
    // 1) weight_down: peso baja notablemente con e1RM constante
    const ctxDown = createTestContext();
    try {
      const cookie = await loginCookie(ctxDown);
      const headers = { Cookie: cookie };
      const todayIso = getTodayIsoMadrid(new Date(), ctxDown.config.timeZone);
      ctxDown.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -20), weightKg: 84 });
      ctxDown.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -10), weightKg: 76 });
      ctxDown.fitness.upsertBodyMetric({ dateIso: todayIso, weightKg: 72 });
      const squat = ctxDown.fitness.createExercise({
        name: 'Sentadilla',
        muscleGroup: 'quads',
        equipment: 'barbell',
      });
      ctxDown.fitness.createWorkout({
        name: 'Pierna 1',
        dateIso: shiftDateIso(todayIso, -20),
        sets: [{ exerciseId: squat.id, equipment: 'barbell', weightKg: 100, reps: 5, isCompleted: true }],
      });
      ctxDown.fitness.createWorkout({
        name: 'Pierna 2',
        dateIso: todayIso,
        sets: [{ exerciseId: squat.id, equipment: 'barbell', weightKg: 100, reps: 5, isCompleted: true }],
      });
      const tel = (await (
        await ctxDown.app.request('/api/fitness/body-telemetry', { headers })
      ).json()) as BodyTelemetryDTO;
      expect(tel.relativePerformance.lifts[0]?.driver).toBe('weight_down');
    } finally {
      ctxDown.dbCtx.sqlite.close();
    }

    // 2) strength_up, stable y regressing con peso corporal estable
    const ctxStableBw = createTestContext();
    try {
      const cookie = await loginCookie(ctxStableBw);
      const headers = { Cookie: cookie };
      const todayIso = getTodayIsoMadrid(new Date(), ctxStableBw.config.timeZone);
      ctxStableBw.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -20), weightKg: 80 });
      ctxStableBw.fitness.upsertBodyMetric({ dateIso: todayIso, weightKg: 80 });

      const exUp = ctxStableBw.fitness.createExercise({ name: 'Remo', muscleGroup: 'back', equipment: 'barbell' });
      const exFlat = ctxStableBw.fitness.createExercise({ name: 'Press', muscleGroup: 'chest', equipment: 'barbell' });
      const exReg = ctxStableBw.fitness.createExercise({ name: 'Militar', muscleGroup: 'shoulders', equipment: 'barbell' });

      ctxStableBw.fitness.createWorkout({
        name: 'S1',
        dateIso: shiftDateIso(todayIso, -20),
        sets: [
          { exerciseId: exUp.id, equipment: 'barbell', weightKg: 70, reps: 5, isCompleted: true },
          { exerciseId: exFlat.id, equipment: 'barbell', weightKg: 80, reps: 5, isCompleted: true },
          { exerciseId: exReg.id, equipment: 'barbell', weightKg: 60, reps: 5, isCompleted: true },
        ],
      });
      ctxStableBw.fitness.createWorkout({
        name: 'S2',
        dateIso: todayIso,
        sets: [
          { exerciseId: exUp.id, equipment: 'barbell', weightKg: 90, reps: 5, isCompleted: true },
          { exerciseId: exFlat.id, equipment: 'barbell', weightKg: 80, reps: 5, isCompleted: true },
          { exerciseId: exReg.id, equipment: 'barbell', weightKg: 50, reps: 5, isCompleted: true },
        ],
      });

      const tel = (await (
        await ctxStableBw.app.request('/api/fitness/body-telemetry', { headers })
      ).json()) as BodyTelemetryDTO;
      const byId = new Map(tel.relativePerformance.lifts.map((l) => [l.exerciseId, l.driver]));
      expect(byId.get(exUp.id)).toBe('strength_up');
      expect(byId.get(exFlat.id)).toBe('stable');
      expect(byId.get(exReg.id)).toBe('regressing');
    } finally {
      ctxStableBw.dbCtx.sqlite.close();
    }
  });

  it('does not coerce null weight to 0 in tissuePartition when bodyFatPct is logged without weightKg', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie };
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);

      ctx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -20), weightKg: 80 });
      ctx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -18), bodyFatPct: 16.0 });
      ctx.fitness.upsertBodyMetric({ dateIso: todayIso, weightKg: 78, bodyFatPct: 15.0 });

      const tel = (await (
        await ctx.app.request('/api/fitness/body-telemetry', { headers })
      ).json()) as BodyTelemetryDTO;

      const p30 = tel.tissuePartitionByWindow['30d'];
      expect(p30.phase).toBe('insufficient_data');
      expect(p30.deltaWeightKg).toBe(-2);
      expect(Math.abs(p30.deltaWeightKg ?? 0)).toBeLessThan(10);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });

  it('excludes incomplete todayIso from energyFlux28d, requires >=7 closed total-kcal days, and widens uncertainty to ±20% when strength/climbing dominate', async () => {
    const ctx = createTestContext();
    try {
      const cookie = await loginCookie(ctx);
      const headers = { Cookie: cookie };
      const todayIso = getTodayIsoMadrid(new Date(), ctx.config.timeZone);

      // Weight trend: steady cut so implicitDailyBalanceKcal is non-null
      ctx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -28), weightKg: 80.0 });
      ctx.fitness.upsertBodyMetric({ dateIso: shiftDateIso(todayIso, -14), weightKg: 79.0 });
      ctx.fitness.upsertBodyMetric({ dateIso: todayIso, weightKg: 78.0 });

      // Seed 10 closed days with steps, but only 5 with totalCaloriesKcal (< 7 min) + incomplete todayIso (600 kcal)
      for (let offset = 10; offset >= 1; offset -= 1) {
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: shiftDateIso(todayIso, -offset),
            steps: 8000,
            activeCaloriesKcal: 400,
            totalCaloriesKcal: offset <= 5 ? 2500 : null,
          },
          'google_health'
        );
      }
      ctx.googleHealth.upsertDailyLog(
        {
          dateIso: todayIso,
          steps: 500,
          activeCaloriesKcal: 40,
          totalCaloriesKcal: 600,
        },
        'google_health'
      );

      // With only 5 closed total-kcal days, watch TDEE / inferred intake must remain null (but balance & steps stay available)
      const telLow = (await (
        await ctx.app.request('/api/fitness/body-telemetry', { headers })
      ).json()) as BodyTelemetryDTO;
      expect(telLow.energyFlux28d.coverageDays).toBe(10);
      expect(telLow.energyFlux28d.totalKcalCoverageDays).toBe(5);
      expect(telLow.energyFlux28d.avgSteps).toBe(8000);
      expect(telLow.energyFlux28d.implicitDailyBalanceKcal).not.toBeNull();
      expect(telLow.energyFlux28d.avgWatchTotalKcal).toBeNull();
      expect(telLow.energyFlux28d.watchTotalKcalRange).toBeNull();
      expect(telLow.energyFlux28d.inferredIntakeKcal).toBeNull();
      expect(telLow.energyFlux28d.inferredIntakeRange).toBeNull();
      expect(telLow.energyFlux28d.palRatio).toBeNull();
      expect(telLow.energyFlux28d.watchUncertaintyPct).toBe(15);

      // Add 3 more closed days with 2500 kcal (total 8 closed days) -> todayIso (600 kcal) must still be ignored
      for (let offset = 8; offset >= 6; offset -= 1) {
        ctx.googleHealth.upsertDailyLog(
          {
            dateIso: shiftDateIso(todayIso, -offset),
            totalCaloriesKcal: 2500,
          },
          'google_health'
        );
      }

      const tel15 = (await (
        await ctx.app.request('/api/fitness/body-telemetry', { headers })
      ).json()) as BodyTelemetryDTO;
      expect(tel15.energyFlux28d.totalKcalCoverageDays).toBe(8);
      expect(tel15.energyFlux28d.avgWatchTotalKcal).toBe(2500);
      expect(tel15.energyFlux28d.watchUncertaintyPct).toBe(15);
      expect(tel15.energyFlux28d.watchTotalKcalRange).toEqual([2125, 2875]);
      const bal = tel15.energyFlux28d.implicitDailyBalanceKcal!;
      expect(tel15.energyFlux28d.inferredIntakeKcal).toBe(2500 + bal);
      expect(tel15.energyFlux28d.inferredIntakeRange).toEqual([2125 + bal, 2875 + bal]);

      // Adding a strength/climbing workout in the 28d closed window shifts uncertainty to ±20%
      ctx.fitness.createWorkout({
        sessionKind: 'indoor_climbing',
        name: 'Bloque',
        dateIso: shiftDateIso(todayIso, -3),
        durationMinutes: 60,
        climbingRoutes: [{ colors: ['blue'], attempts: 1, isCompleted: true }],
      });

      const tel20 = (await (
        await ctx.app.request('/api/fitness/body-telemetry', { headers })
      ).json()) as BodyTelemetryDTO;
      expect(tel20.energyFlux28d.watchUncertaintyPct).toBe(20);
      expect(tel20.energyFlux28d.watchTotalKcalRange).toEqual([2000, 3000]);
      expect(tel20.energyFlux28d.inferredIntakeRange).toEqual([2000 + bal, 3000 + bal]);
    } finally {
      ctx.dbCtx.sqlite.close();
    }
  });
});
