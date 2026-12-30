import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/server/db/migrate.js';
import { computeMuscleVolumeCurves } from '../src/server/services/analytics/synergies-v2.js';
import { buildBodyTelemetry } from '../src/server/services/fitness/body-telemetry.js';
import { buildHealthTelemetry } from '../src/server/services/fitness/health-telemetry.js';
import { buildPreWorkoutBriefing } from '../src/server/services/health-coach/pre-workout.js';
import { createExecutableHypothesis } from '../src/server/services/health-coach/playbook-store.js';
import { runScenario } from './time-machine/stepper.js';
import {
  buildA1SilentOverreaching,
  buildA2ClosedLoopTwins,
  buildA3IllnessAndReturn,
} from './time-machine/scenarios/archetypes-recovery.js';
import {
  buildA4RecompAndTruePlateau,
  buildA5CausalHabitSaboteur,
  buildA6HybridClimber,
  buildA7DoseResponseWave,
  buildA8MessyRealWorld,
} from './time-machine/scenarios/archetypes-adaptation.js';
import {
  runMc1ScientistNullFdr,
  runMc2PlateauWaterMaskingFpr,
  runMc3VolumeCurveFlatFpr,
} from './time-machine/monte-carlo.js';

const openDbs: Database.Database[] = [];
afterEach(async () => {
  while (openDbs.length > 0) openDbs.pop()!.close();
  // Ceder la fase de timers/I/O de libuv entre simulaciones síncronas pesadas
  // para que el canal IPC de Vitest procese los ACKs de onTaskUpdate (<60s).
  await new Promise((resolve) => setTimeout(resolve, 15));
});

function createDb() {
  const sqlite = new Database(':memory:');
  openDbs.push(sqlite);
  runMigrations(sqlite);
  return sqlite;
}

describe('Petao Time-Machine — Fase 0: Blindaje causal y de reloj', () => {
  it('buildBodyTelemetry acota lecturas a todayIso inyectado (no filtra futuro)', () => {
    const sqlite = createDb();
    sqlite
      .prepare(
        `INSERT INTO body_metrics (date_iso, measured_at, source, weight_kg, updated_at)
         VALUES ('2026-08-01', 1000, 'manual', 80.0, 1000),
                ('2026-08-02', 2000, 'manual', 79.8, 2000),
                ('2026-09-15', 3000, 'manual', 65.0, 3000)`
      )
      .run();

    const snap = buildBodyTelemetry(
      { db: null as never, sqlite, timeZone: 'Europe/Madrid' },
      { birthDate: '1993-05-14', sex: 'male', heightCm: 178, goalWeightKg: 72 },
      { todayIso: '2026-08-10' }
    );
    expect(snap.weightKinetics.latestRawWeightKg).toBe(79.8);
    expect(snap.series.some((p) => p.dateIso === '2026-09-15')).toBe(false);
  });

  it('buildHealthTelemetry acota availableYears a todayIso inyectado', () => {
    const sqlite = createDb();
    sqlite
      .prepare(
        `INSERT INTO health_daily_logs (date_iso, sleep_minutes, source, updated_at)
         VALUES ('2026-05-01', 450, 'google_health', 1000),
                ('2027-02-01', 460, 'google_health', 2000)`
      )
      .run();

    const snap = buildHealthTelemetry(
      { db: null as never, sqlite, timeZone: 'Europe/Madrid' },
      {
        windowDays: 30,
        sleepGoalMinutes: 450,
        stepsWeeklyGoal: 70000,
        birthDateIso: '1993-05-14',
        todayIso: '2026-05-10',
      }
    );
    expect(snap.availableYears).not.toContain(2027);
  });

  it('computeMuscleVolumeCurves no espía semanas futuras más allá de maxDataDateIso', () => {
    const baseWorkouts = [
      {
        id: 1,
        dateIso: '2026-08-03',
        startedAt: 1_785_772_800,
        name: 'Fuerza',
        routineName: null,
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: null,
        activeZoneMinutes: null,
        durationMinutes: 50,
        preWorkout: false,
        source: 'manual',
        exerciseType: 'strength',
        activityKind: 'strength' as const,
        sets: [
          {
            exerciseId: 1,
            exerciseName: 'Press banca',
            muscleGroup: 'chest' as const,
            secondaryMuscles: [],
            loadMode: 'weight' as const,
            loadUnit: 'kg',
            loadLabel: null,
            equipment: 'barbell' as const,
            setNumber: 1,
            setType: 'normal' as const,
            weightKg: 80,
            reps: 8,
            rir: 2,
            isCompleted: true,
            isPr: false,
          },
        ],
      },
      {
        id: 2,
        dateIso: '2026-08-20',
        startedAt: 1_787_241_600,
        name: 'Fuerza futura',
        routineName: null,
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: null,
        activeZoneMinutes: null,
        durationMinutes: 50,
        preWorkout: false,
        source: 'manual',
        exerciseType: 'strength',
        activityKind: 'strength' as const,
        sets: [
          {
            exerciseId: 1,
            exerciseName: 'Press banca',
            muscleGroup: 'chest' as const,
            secondaryMuscles: [],
            loadMode: 'weight' as const,
            loadUnit: 'kg',
            loadLabel: null,
            equipment: 'barbell' as const,
            setNumber: 1,
            setType: 'normal' as const,
            weightKg: 140,
            reps: 8,
            rir: 0,
            isCompleted: true,
            isPr: false,
          },
        ],
      },
    ];

    const causal = computeMuscleVolumeCurves({
      workouts: baseWorkouts,
      rangeEnd: '2026-08-09',
      maxDataDateIso: '2026-08-09',
    });
    const withoutFuture = computeMuscleVolumeCurves({
      workouts: [baseWorkouts[0]!],
      rangeEnd: '2026-08-09',
      maxDataDateIso: '2026-08-09',
    });
    expect(causal).toEqual(withoutFuture);
  });

  it('createExecutableHypothesis acepta nowEpochSec determinista', () => {
    const sqlite = createDb();
    const id = createExecutableHypothesis(sqlite, {
      title: 'Test',
      domain: 'sueno',
      text: 'Hipótesis de prueba',
      metrics: ['sleepMinutes'],
      rule: {
        condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
        outcome: { metric: 'sleepMinutes', lagDays: 0, expectedDirection: 'down' },
      },
      nowEpochSec: 1_770_000_123,
    });
    const row = sqlite
      .prepare('SELECT created_at, updated_at FROM coach_hypotheses WHERE id = ?')
      .get(id) as { created_at: number; updated_at: number };
    expect(row.created_at).toBe(1_770_000_123);
    expect(row.updated_at).toBe(1_770_000_123);
  });

  it('buildPreWorkoutBriefing usa nowEpochSec inyectado sin consultar el reloj real', () => {
    const sqlite = createDb();
    const res = buildPreWorkoutBriefing({
      sqlite,
      dataset: {
        todayIso: '2025-06-15',
        dailyLogs: [],
        bodyMetrics: [],
        workouts: [],
        dailyCheckins: [],
        goals: { stepsWeekly: 70000, sleepMinutes: 450, weightKg: null },
        profile: { birthDateIso: '1993-05-14', sex: 'male', heightCm: 178 },
      },
      timeZone: 'Europe/Madrid',
      nowEpochSec: 1_750_003_200,
    });
    expect(res.dateIso).toBe('2025-06-15');
  });
});

describe('Petao Time-Machine — Invariantes, arquetipos A1..A8 y Monte Carlo', () => {
  it(
    'es determinista (misma semilla -> mismo hash SHA-256) y cumple no-clarividencia causal',
    () => {
      const run1 = runScenario(buildA1SilentOverreaching('det-seed-1'));
      const run2 = runScenario(buildA1SilentOverreaching('det-seed-1'));
      expect(run1.digestSha256).toBe(run2.digestSha256);
      expect(run1.hygieneErrors).toEqual([]);
      for (const c of run1.causalChecks) {
        expect(c.passed, `Fuga causal en ${c.checkpointDateIso}: ${c.diffs.join('; ')}`).toBe(true);
      }
    },
    30_000
  );

  it.each([
    ['A1_silent_overreaching', () => buildA1SilentOverreaching()],
    ['A2_twin_compliant', () => buildA2ClosedLoopTwins().compliant],
    ['A2_twin_stubborn', () => buildA2ClosedLoopTwins().stubborn],
    ['A3_illness_and_return', () => buildA3IllnessAndReturn()],
    ['A4_recomp_and_true_plateau', () => buildA4RecompAndTruePlateau()],
    ['A5_causal_habit_saboteur', () => buildA5CausalHabitSaboteur()],
    ['A6_hybrid_climber', () => buildA6HybridClimber()],
    ['A7_dose_response_wave', () => buildA7DoseResponseWave()],
    ['A8_messy_real_world', () => buildA8MessyRealWorld()],
  ])(
    'arquetipo %s mantiene higiene numérica e invarianza causal',
    (_label, factory) => {
      const tr = runScenario(factory());
      expect(tr.hygieneErrors, tr.scenarioId).toEqual([]);
      expect(tr.causalChecks.every((c) => c.passed), tr.scenarioId).toBe(true);
      if (tr.scenarioId === 'A8_messy_real_world') {
        expect(tr.wrappedCheck?.year).toBe(2026);
      }
    },
    45_000
  );

  it(
    'calibración Monte Carlo rápida (MC1, MC2, MC3) respeta las líneas base documentadas',
    () => {
      const mc1 = runMc1ScientistNullFdr(20);
      const mc2 = runMc2PlateauWaterMaskingFpr(20);
      const mc3 = runMc3VolumeCurveFlatFpr(20);

      expect(mc1.primaryMetric.rate).toBeLessThanOrEqual(0.25);
      expect(mc2.primaryMetric.rate).toBeLessThanOrEqual(0.15);
      expect(mc3.primaryMetric.rate).toBeLessThanOrEqual(0.15);
    },
    20_000
  );
});
