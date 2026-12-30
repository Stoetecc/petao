import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/migrate.js';
import {
  computeUnifiedReadiness,
  computeUnifiedReadinessBreakdown,
} from '../src/server/services/analytics/readiness.js';
import { buildCoachInput } from '../src/server/services/analytics/health-features/coach-input.js';
import { computeMuscleVolumeCurves } from '../src/server/services/analytics/synergies-v2.js';
import { buildPreWorkoutBriefing } from '../src/server/services/health-coach/pre-workout.js';
import type { HealthDailyRow, WorkoutLogRow } from '../src/server/services/analytics/index.js';
import { shiftDateIso } from '../src/server/utils/time.js';

const tempDirs: string[] = [];

function makeDailyLog(overrides: Partial<HealthDailyRow> & { dateIso: string }): HealthDailyRow {
  return {
    steps: 8000,
    distanceMeters: 6000,
    activeCaloriesKcal: 450,
    totalCaloriesKcal: 2300,
    activeMinutes: 45,
    sleepMinutes: 460,
    sleepDeepMinutes: 90,
    sleepRemMinutes: 100,
    sleepLightMinutes: 250,
    sleepAwakeMinutes: 20,
    sleepStartAt: null,
    sleepEndAt: null,
    sleepSessions: 1,
    restingHrBpm: 52,
    hrvMs: 60,
    spo2AvgPct: 98,
    respiratoryRateBrpm: 14,
    skinTempDeviationC: 0,
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Auditoría Lote C — Motor Analítico 2.0 y Coach Pre-Workout', () => {
  it('computeUnifiedReadinessBreakdown calcula hrvDeltaPts y rhrDeltaPts por separado con su signo real', () => {
    const bd = computeUnifiedReadinessBreakdown({
      hrvZ: 2,
      rhrZ: 2, // empeoramiento de FC reposo -> rhrInverted = -2
      sleepDebt7dMin: 0,
    });
    expect(bd.hrvDeltaPts).toBe(11);
    expect(bd.rhrDeltaPts).toBe(-9);
    expect(bd.autonomicAxisPts).toBe(2);
  });

  it('computeUnifiedReadiness reconoce respiratoryZ >= 1.8 como señal válida sin otros biomarcadores', () => {
    const r = computeUnifiedReadiness({
      hrvZ: null,
      rhrZ: null,
      sleepDebt7dMin: null,
      respiratoryZ: 2.1,
    });
    expect(r.label).not.toBe('sin_datos');
    expect(r.score).toBe(61); // 70 - 9
  });

  it('buildCoachInput aplica el veto/penalización de SpO2 < 94% y excluye hoy de la baseline 30d', () => {
    const anchor = '2026-12-28';
    const logs: HealthDailyRow[] = [];
    for (let i = 30; i >= 1; i -= 1) {
      logs.push(
        makeDailyLog({
          dateIso: shiftDateIso(anchor, -i),
          hrvMs: 60 + (i % 2 === 0 ? 2 : -2),
          restingHrBpm: 52,
          sleepMinutes: 460,
          spo2AvgPct: 98,
        })
      );
    }
    const goals = { stepsWeekly: 70000, sleepMinutes: 450 };

    const baseInput = buildCoachInput({
      period: 'day',
      rangeStart: anchor,
      dailyLogs: [...logs, makeDailyLog({ dateIso: anchor, spo2AvgPct: 98 })],
      bodyMetrics: [],
      workouts: [],
      goals,
      todayIso: anchor,
    });

    const lowSpo2Input = buildCoachInput({
      period: 'day',
      rangeStart: anchor,
      dailyLogs: [...logs, makeDailyLog({ dateIso: anchor, spo2AvgPct: 92 })],
      bodyMetrics: [],
      workouts: [],
      goals,
      todayIso: anchor,
    });

    expect(baseInput.readiness.score).not.toBeNull();
    expect(lowSpo2Input.readiness.score).not.toBeNull();
    expect(baseInput.readiness.score! - lowSpo2Input.readiness.score!).toBe(12);

    // La baseline 30d de HRV no debe verse afectada por un outlier del día evaluado
    const outlierInput = buildCoachInput({
      period: 'day',
      rangeStart: anchor,
      dailyLogs: [...logs, makeDailyLog({ dateIso: anchor, hrvMs: 120, spo2AvgPct: 98 })],
      bodyMetrics: [],
      workouts: [],
      goals,
      todayIso: anchor,
    });
    expect(outlierInput.recovery.hrvMs.baseline30d).toBe(baseInput.recovery.hrvMs.baseline30d);
  });

  it('computeMuscleVolumeCurves no declara sweetSpot con menos de 12 semanas con progresión', () => {
    const workouts: WorkoutLogRow[] = [];
    for (let w = 0; w < 5; w += 1) {
      const dateIso = shiftDateIso('2026-12-28', -(w * 7));
      workouts.push({
        id: w + 1,
        dateIso,
        startedAt: 1700000000 + w * 1000,
        durationMinutes: 50,
        name: 'Fuerza',
        routineName: 'Empuje',
        preWorkout: false,
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: null,
        activeZoneMinutes: null,
        sets: [
          {
            exerciseId: 1,
            exerciseName: 'Press banca',
            muscleGroup: 'chest',
            secondaryMuscles: [],
            equipment: 'barbell',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            weightKg: 80 + (5 - w) * 2.5,
            reps: 8,
            rir: 2,
            isCompleted: true,
            setType: 'normal',
            setNumber: 1,
            isPr: false,
          },
        ],
      });
    }

    const curves = computeMuscleVolumeCurves({
      workouts,
      rangeEnd: '2026-12-28',
      weeksWindow: 16,
    });
    const chest = curves.find((c) => c.muscleGroup === 'chest');
    expect(chest).toBeDefined();
    expect(chest!.sweetSpotMinSets).toBeNull();
    expect(chest!.status).toBe('sin_datos');
  });

  it('buildPreWorkoutBriefing ancla z-scores al último log fresco (ayer) cuando hoy aún no tiene datos', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-lote-c-'));
    tempDirs.push(dir);
    const dbCtx = createDatabase(path.join(dir, 'petao.db'));
    runMigrations(dbCtx.sqlite);

    try {
      const todayIso = '2026-12-28';
      const yesterdayIso = shiftDateIso(todayIso, -1);
      const dailyLogs: HealthDailyRow[] = [];
      for (let i = 31; i >= 2; i -= 1) {
        dailyLogs.push(
          makeDailyLog({
            dateIso: shiftDateIso(todayIso, -i),
            hrvMs: 70 + (i % 2 === 0 ? 3 : -3),
            restingHrBpm: 50 + (i % 2),
            sleepMinutes: 460,
          })
        );
      }
      // Ayer: caída severa de HRV y subida de FC reposo; hoy sin sincronizar todavía
      dailyLogs.push(
        makeDailyLog({
          dateIso: yesterdayIso,
          hrvMs: 42,
          restingHrBpm: 62,
          sleepMinutes: 360,
        })
      );

      const briefing = buildPreWorkoutBriefing({
        sqlite: dbCtx.sqlite,
        dataset: {
          todayIso,
          dailyLogs,
          bodyMetrics: [],
          workouts: [],
          dailyCheckins: [],
          goals: { stepsWeekly: 70000, sleepMinutes: 450 },
          profile: {},
        },
        timeZone: 'Europe/Madrid',
      });

      expect(briefing.hrvMs).toBe(42);
      expect(briefing.hrvZ).not.toBeNull();
      expect(briefing.hrvZ!).toBeLessThan(-1.5);
      expect(briefing.trafficLight).not.toBe('green');
    } finally {
      dbCtx.sqlite.close();
    }
  });
});
