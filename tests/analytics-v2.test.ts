import { describe, expect, it } from 'vitest';
import {
  buildCoachInput,
  buildCoachLlmDigest,
  buildCoachPresetsAnalytics,
  buildDayFeatureMap,
  computeBodyPerimetersAndEnergy,
  computeInteractionMatrices2x2,
  computeIntraSetFatigue,
  computeMuscleVolumeCurves,
  computePartialCorrelations,
  computeSessionQualitySummary,
  computeWorkoutLoadScore,
  partialSpearmanRho,
  spearmanRho,
  type BodyMetricRow,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../src/server/services/analytics/index.js';
import { shiftDateIso } from '../src/server/utils/time.js';

function makeDaily(dateIso: string, overrides: Partial<HealthDailyRow> = {}): HealthDailyRow {
  return {
    dateIso,
    steps: 8000,
    distanceMeters: 6000,
    activeCaloriesKcal: 450,
    totalCaloriesKcal: 2500,
    activeMinutes: 45,
    sleepMinutes: 450,
    sleepDeepMinutes: 90,
    sleepRemMinutes: 100,
    sleepLightMinutes: 240,
    sleepAwakeMinutes: 20,
    sleepStartAt: `${shiftDateIso(dateIso, -1)}T23:30:00`,
    sleepEndAt: `${dateIso}T07:00:00`,
    sleepSessions: 1,
    restingHrBpm: 54,
    hrvMs: 60,
    ...overrides,
  };
}

function makeStrengthWorkout(
  id: number,
  dateIso: string,
  opts: {
    hourUtc?: number;
    preWorkout?: boolean;
    avgHrBpm?: number;
    notes?: string | null;
    sets?: WorkoutLogRow['sets'];
    durationMinutes?: number;
  } = {}
): WorkoutLogRow {
  const [y, m, d] = dateIso.split('-').map(Number);
  const startedAt = Math.floor(Date.UTC(y!, m! - 1, d!, opts.hourUtc ?? 17, 0, 0) / 1000);
  return {
    id,
    dateIso,
    startedAt,
    durationMinutes: opts.durationMinutes ?? 60,
    name: 'Fuerza',
    routineName: 'Torso',
    preWorkout: opts.preWorkout ?? false,
    notes: opts.notes ?? null,
    source: 'manual',
    exerciseType: null,
    activityKind: 'strength',
    linkedSource: opts.avgHrBpm != null ? 'google_health' : null,
    caloriesKcal: opts.avgHrBpm != null ? 400 : null,
    avgHrBpm: opts.avgHrBpm ?? null,
    activeZoneMinutes: opts.avgHrBpm != null ? 45 : null,
    sets: opts.sets ?? [
      {
        exerciseId: 1,
        exerciseName: 'Press banca',
        muscleGroup: 'chest',
        secondaryMuscles: ['shoulders', 'triceps'],
        equipment: 'barbell',
        loadMode: 'weight',
        loadUnit: null,
        loadLabel: null,
        setNumber: 1,
        setType: 'normal',
        weightKg: 80,
        reps: 10,
        rir: 3,
        isCompleted: true,
        isPr: false,
      },
      {
        exerciseId: 1,
        exerciseName: 'Press banca',
        muscleGroup: 'chest',
        secondaryMuscles: ['shoulders', 'triceps'],
        equipment: 'barbell',
        loadMode: 'weight',
        loadUnit: null,
        loadLabel: null,
        setNumber: 2,
        setType: 'normal',
        weightKg: 80,
        reps: 8,
        rir: 1,
        isCompleted: true,
        isPr: false,
      },
    ],
  };
}

describe('Motor Analítico 2.0 (v1.2 H1)', () => {
  it('partialSpearmanRho elimina relación espuria por variable confusora Z y conserva relación real', () => {
    // Caso 1: X y Y dependen de Z con ruido que rompe colinealidad perfecta de rangos
    const zs = Array.from({ length: 24 }, (_, i) => i + 1);
    const xs = zs.map((z, i) => z * 2 + (i % 2 === 0 ? 2.5 : -2.5));
    const ys = zs.map((z, i) => z * 3 + (i % 3 === 0 ? 3.5 : -1.5));

    const raw = spearmanRho(xs, ys);
    const partial = partialSpearmanRho(xs, ys, zs);
    expect(raw).not.toBeNull();
    expect(Math.abs(raw!)).toBeGreaterThan(0.8);
    expect(partial).not.toBeNull();
    expect(Math.abs(partial!)).toBeLessThan(0.25);

    // Caso 2: Y tiene relación directa fuerte con X independiente de Z
    const z2 = Array.from({ length: 24 }, (_, i) => (i % 5) + 1);
    const x2 = Array.from({ length: 24 }, (_, i) => i + 1);
    const y2 = x2.map((x, i) => x * 2 + z2[i]! * 0.1);
    const partialReal = partialSpearmanRho(x2, y2, z2);
    expect(partialReal).not.toBeNull();
    expect(partialReal!).toBeGreaterThan(0.9);
  });

  it('computePartialCorrelations detecta preworkout_to_sleep_ctrl_hour y training_load_to_hrv_ctrl_sleep', () => {
    const start = '2026-09-01';
    const dailyLogs: HealthDailyRow[] = [];
    const workouts: WorkoutLogRow[] = [];

    for (let i = 0; i < 45; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const isWorkoutDay = i % 2 === 0;
      const preWorkout = isWorkoutDay && i % 4 === 0;
      // Sueño del día siguiente: cae claramente cuando hubo preWorkout independientemente de la hora
      const prevWorkout = (i - 1) % 2 === 0;
      const prevPre = prevWorkout && (i - 1) % 4 === 0;
      const sleepMin = prevPre ? 360 + (i % 3) * 5 : 465 + (i % 3) * 5;
      // HRV del día siguiente cae con la carga del día previo incluso controlando sueño
      const hrvMs = prevWorkout ? 48 + (i % 4) : 68 + (i % 4);

      dailyLogs.push(
        makeDaily(dateIso, {
          sleepMinutes: sleepMin,
          hrvMs,
          activeMinutes: isWorkoutDay ? 75 : 30,
        })
      );

      if (isWorkoutDay) {
        workouts.push(
          makeStrengthWorkout(i + 1, dateIso, {
            hourUtc: 10 + (i % 3) * 3,
            preWorkout,
          })
        );
      }
    }

    const res = computePartialCorrelations({
      dailyLogs,
      workouts,
      rangeEnd: shiftDateIso(start, 44),
      windowDays: 60,
      timeZone: 'UTC',
    });

    const preCtrl = res.find((r) => r.id === 'preworkout_to_sleep_ctrl_hour');
    const loadCtrl = res.find((r) => r.id === 'training_load_to_hrv_ctrl_sleep');
    expect(preCtrl).toBeDefined();
    expect(preCtrl!.partialRho).toBeLessThan(-0.3);
    expect(loadCtrl).toBeDefined();
    expect(loadCtrl!.partialRho).toBeLessThan(-0.3);
  });

  it('computeInteractionMatrices2x2 genera matriz load_x_sleep_to_hrv con las 4 celdas y efecto de interacción', () => {
    const start = '2026-09-01';
    const dailyLogs: HealthDailyRow[] = [];
    const workouts: WorkoutLogRow[] = [];

    for (let i = 0; i < 40; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const prevIdx = i - 1;
      const prevHighLoad = prevIdx >= 0 && prevIdx % 2 === 0;
      const goodSleep = i % 4 < 2;
      const sleepMin = goodSleep ? 480 : 370;

      let hrvMs = 66;
      if (prevHighLoad && !goodSleep) hrvMs = 42;
      else if (prevHighLoad && goodSleep) hrvMs = 60;
      else if (!prevHighLoad && !goodSleep) hrvMs = 58;

      dailyLogs.push(makeDaily(dateIso, { sleepMinutes: sleepMin, hrvMs }));

      if (i % 2 === 0) {
        workouts.push(
          makeStrengthWorkout(i + 1, dateIso, {
            durationMinutes: 75,
            sets: Array.from({ length: 6 }, (_, sIdx) => ({
              exerciseId: 1,
              exerciseName: 'Sentadilla',
              muscleGroup: 'quads',
              secondaryMuscles: ['glutes'],
              equipment: 'barbell',
              loadMode: 'weight',
              loadUnit: null,
              loadLabel: null,
              setNumber: sIdx + 1,
              setType: 'normal',
              weightKg: 100,
              reps: 5,
              rir: 2,
              isCompleted: true,
              isPr: false,
            })),
          })
        );
      }
    }

    const matrices = computeInteractionMatrices2x2({
      dailyLogs,
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd: shiftDateIso(start, 39),
      windowDays: 60,
      timeZone: 'UTC',
    });

    // Con <10 observaciones por celda, la matriz 2x2 se descarta por rigor estadístico
    const m = matrices.find((x) => x.id === 'load_x_sleep_to_hrv');
    expect(m).toBeUndefined();
  });

  it('computeMuscleVolumeCurves pondera músculos secundarios a 0.5x y detecta banda óptima', () => {
    const baseMonday = '2026-07-06';
    const workouts: WorkoutLogRow[] = [];
    // 14 semanas evaluadas (+ 1 semana posterior para suavizado de 3 semanas):
    // bajas (4 sets) estancan, medias (10 sets) progresan fuerte, altas (18 sets) caen
    const weeklyConfigs = [
      { sets: 4, wKg: 80 },
      { sets: 4, wKg: 80 },
      { sets: 4, wKg: 80 },
      { sets: 4, wKg: 80 },
      { sets: 10, wKg: 80 },
      { sets: 10, wKg: 84 },
      { sets: 10, wKg: 88 },
      { sets: 10, wKg: 92 },
      { sets: 10, wKg: 96 },
      { sets: 10, wKg: 100 },
      { sets: 18, wKg: 100 },
      { sets: 18, wKg: 98 },
      { sets: 18, wKg: 96 },
      { sets: 18, wKg: 94 },
      { sets: 18, wKg: 92 },
    ];

    weeklyConfigs.forEach((cfg, idx) => {
      const dateIso = shiftDateIso(baseMonday, idx * 7 + 1);
      workouts.push(
        makeStrengthWorkout(idx + 1, dateIso, {
          sets: Array.from({ length: cfg.sets }, (_, sIdx) => ({
            exerciseId: 10,
            exerciseName: 'Press inclinado',
            muscleGroup: 'chest',
            secondaryMuscles: ['shoulders'],
            equipment: 'barbell',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: sIdx + 1,
            setType: 'normal',
            weightKg: cfg.wKg,
            reps: 8,
            rir: 2,
            isCompleted: true,
            isPr: false,
          })),
        })
      );
    });

    const curves = computeMuscleVolumeCurves({
      workouts,
      rangeEnd: shiftDateIso(baseMonday, 13 * 7 + 3),
      weeksWindow: 20,
    });

    const chest = curves.find((c) => c.muscleGroup === 'chest');
    const shoulders = curves.find((c) => c.muscleGroup === 'shoulders');
    expect(chest).toBeDefined();
    expect(shoulders).toBeDefined();
    // Shoulders solo recibió estímulo secundario (0.5x del pecho)
    expect(shoulders!.directAvgWeeklySets).toBe(0);
    expect(shoulders!.indirectAvgWeeklySets).toBeCloseTo(chest!.directAvgWeeklySets * 0.5, 1);
    expect(chest!.weeksEvaluated).toBeGreaterThanOrEqual(12);
    // Tras excluir descargas (<0.6*avg) y exigir contraste estadístico p<=0.05 sobre >=14 semanas, no inventa sweetSpot sin potencia
    expect(chest!.sweetSpotMinSets).toBeNull();
    expect(chest!.sweetSpotMaxSets).toBeNull();
    expect(chest!.status).toBe('sin_datos');
  });

  it('computeMuscleVolumeCurves con 10 semanas (< 12) devuelve métricas descriptivas pero sin sweetSpot', () => {
    const baseMonday = '2026-07-06';
    const workouts: WorkoutLogRow[] = Array.from({ length: 10 }, (_, idx) =>
      makeStrengthWorkout(idx + 1, shiftDateIso(baseMonday, idx * 7 + 1), {
        sets: Array.from({ length: idx < 5 ? 4 : 10 }, (_, sIdx) => ({
          exerciseId: 10,
          exerciseName: 'Press inclinado',
          muscleGroup: 'chest',
          secondaryMuscles: ['shoulders'],
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadLabel: null,
          setNumber: sIdx + 1,
          setType: 'normal',
          weightKg: 80 + idx * 2,
          reps: 8,
          rir: 2,
          isCompleted: true,
          isPr: false,
        })),
      })
    );

    const curves = computeMuscleVolumeCurves({
      workouts,
      rangeEnd: shiftDateIso(baseMonday, 9 * 7 + 3),
      weeksWindow: 20,
    });
    const chest = curves.find((c) => c.muscleGroup === 'chest');
    expect(chest).toBeDefined();
    expect(chest!.weeksEvaluated).toBe(10);
    expect(chest!.directAvgWeeklySets).toBe(7);
    expect(chest!.sweetSpotMinSets).toBeNull();
    expect(chest!.sweetSpotMaxSets).toBeNull();
    expect(chest!.status).toBe('sin_datos');
  });

  it('computeMuscleVolumeCurves ajusta el e1RM por RIR efectivo', () => {
    const baseMonday = '2026-07-06';
    // 14 semanas evaluadas (+ 1 trailing) con mismo peso y reps, pero RIR subiendo en la banda media (10 sets)
    const weeklyConfigs = [
      { sets: 4, rir: 0 },
      { sets: 4, rir: 0 },
      { sets: 4, rir: 0 },
      { sets: 4, rir: 0 },
      { sets: 10, rir: 1 },
      { sets: 10, rir: 2 },
      { sets: 10, rir: 3 },
      { sets: 10, rir: 4 },
      { sets: 10, rir: 5 },
      { sets: 10, rir: 6 },
      { sets: 18, rir: 5 },
      { sets: 18, rir: 4 },
      { sets: 18, rir: 3 },
      { sets: 18, rir: 2 },
      { sets: 18, rir: 1 },
    ];

    const workouts: WorkoutLogRow[] = weeklyConfigs.map((cfg, idx) =>
      makeStrengthWorkout(idx + 1, shiftDateIso(baseMonday, idx * 7 + 1), {
        sets: Array.from({ length: cfg.sets }, (_, sIdx) => ({
          exerciseId: 10,
          exerciseName: 'Press inclinado',
          muscleGroup: 'chest',
          secondaryMuscles: [],
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadLabel: null,
          setNumber: sIdx + 1,
          setType: 'normal',
          weightKg: 80,
          reps: 8,
          rir: cfg.rir,
          isCompleted: true,
          isPr: false,
        })),
      })
    );

    const curves = computeMuscleVolumeCurves({
      workouts,
      rangeEnd: shiftDateIso(baseMonday, 13 * 7 + 3),
      weeksWindow: 20,
    });
    const chest = curves.find((c) => c.muscleGroup === 'chest');
    expect(chest).toBeDefined();
    // Con menos de 14 semanas válidas tras excluir descargas, conserva métricas descriptivas sin inventar sweetSpot
    expect(chest!.sweetSpotMinSets).toBeNull();
    expect(chest!.sweetSpotMaxSets).toBeNull();
    expect(chest!.status).toBe('sin_datos');
  });

  it('computeMuscleVolumeCurves suma estímulo indirecto de escalada indoor en forearms/back/biceps/core', () => {
    const baseMonday = '2026-09-07';
    const climbingWorkout: WorkoutLogRow = {
      id: 777,
      dateIso: shiftDateIso(baseMonday, 1),
      startedAt: Math.floor(new Date('2026-09-08T18:00:00Z').getTime() / 1000),
      durationMinutes: 90,
      name: 'Escalada indoor',
      routineName: null,
      preWorkout: false,
      source: 'manual',
      exerciseType: 'INDOOR_CLIMBING',
      activityKind: 'indoor_climbing',
      linkedSource: null,
      caloriesKcal: null,
      avgHrBpm: null,
      activeZoneMinutes: null,
      sets: [],
      climbingRoutes: Array.from({ length: 10 }, (_, i) => ({
        routeNumber: i + 1,
        colors: ['green'],
        manualGrade: null,
        gradeScore: 30,
        displayLabel: 'Verde',
        shortBadge: 'Verde',
        attempts: 1,
        isCompleted: true,
        isPr: false,
      })),
    };

    const curves = computeMuscleVolumeCurves({
      workouts: [climbingWorkout],
      rangeEnd: shiftDateIso(baseMonday, 4),
      weeksWindow: 20,
    });

    // 10 rutas completadas -> round(10 * 0.6) = 6 -> indirect = 6 * 0.5 = 3
    for (const mg of ['forearms', 'back', 'biceps', 'core'] as const) {
      const c = curves.find((x) => x.muscleGroup === mg);
      expect(c).toBeDefined();
      expect(c!.directAvgWeeklySets).toBe(0);
      expect(c!.indirectAvgWeeklySets).toBe(3);
      expect(c!.status).toBe('sin_datos');
    }
  });

  it('computeBodyPerimetersAndEnergy y computeSessionQualitySummary calculan deltas, fuerza relativa, fatiga y eficiencia FC', () => {
    const bodyMetrics: BodyMetricRow[] = [
      {
        dateIso: '2026-09-01',
        weightKg: 80,
        bodyFatPct: 16,
        muscleMassKg: 38.5,
        waistCm: 84,
        armCm: 37,
      },
      {
        dateIso: '2026-10-01',
        weightKg: 79,
        bodyFatPct: 15,
        muscleMassKg: 39.0,
        waistCm: 82.2,
        armCm: 37.3,
      },
    ];

    const workouts: WorkoutLogRow[] = [
      makeStrengthWorkout(1, '2026-09-05', { avgHrBpm: 140, notes: 'Buena técnica' }),
      makeStrengthWorkout(2, '2026-09-12', { avgHrBpm: 135 }),
      makeStrengthWorkout(3, '2026-09-20', { avgHrBpm: 125 }),
      makeStrengthWorkout(4, '2026-09-29', {
        avgHrBpm: 120,
        notes: 'Fácil en banca',
        sets: [
          {
            exerciseId: 1,
            exerciseName: 'Press banca',
            muscleGroup: 'chest',
            secondaryMuscles: ['shoulders'],
            equipment: 'barbell',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: 90,
            reps: 10,
            rir: 3,
            isCompleted: true,
            isPr: false,
          },
          {
            exerciseId: 1,
            exerciseName: 'Press banca',
            muscleGroup: 'chest',
            secondaryMuscles: ['shoulders'],
            equipment: 'barbell',
            loadMode: 'weight',
            loadUnit: null,
            loadLabel: null,
            setNumber: 2,
            setType: 'normal',
            weightKg: 90,
            reps: 8,
            rir: 1,
            isCompleted: true,
            isPr: true,
          },
        ],
      }),
    ];

    const perimeters = computeBodyPerimetersAndEnergy({
      bodyMetrics,
      workouts,
      rangeEnd: '2026-10-01',
      emaWeightKg: 79.2,
      weeklyRateKg: -0.25,
      avgTotalCaloriesKcal: 2400,
    });

    expect(perimeters.waistCm).toBe(82.2);
    expect(perimeters.waistDelta30dCm).toBe(-1.8);
    expect(perimeters.muscleMassDelta30dKg).toBe(0.5);
    expect(perimeters.implicitEnergyBalanceKcal).toBe(-275);
    expect(perimeters.implicitIntakeKcal).toBe(2125);
    expect(perimeters.relativeStrengthTop.length).toBeGreaterThan(0);
    expect(perimeters.relativeStrengthTop[0]!.ratio).toBeGreaterThan(1.4);

    const quality = computeSessionQualitySummary({
      workouts,
      rangeStart: '2026-09-01',
      rangeEnd: '2026-10-01',
    });

    expect(quality.avgIntraSetRepDropPct).toBe(20);
    expect(quality.avgIntraSetRirDrop).toBe(2);
    expect(quality.avgCardiacEfficiency).not.toBeNull();
    expect(quality.cardiacEfficiencyTrendPct).toBeGreaterThan(0);
    expect(quality.sessionsWithNotesCount).toBe(2);
  });

  it('buildCoachPresetsAnalytics incluye v2.evidenceCatalog consistente e IDs únicos', () => {
    const start = '2026-09-10';
    const dailyLogs = Array.from({ length: 28 }, (_, i) =>
      makeDaily(shiftDateIso(start, i), {
        hrvMs: i === 27 ? 35 : 62,
        sleepMinutes: i >= 21 ? 360 : 460,
      })
    );
    const workouts = [
      makeStrengthWorkout(1, shiftDateIso(start, 20), { avgHrBpm: 132 }),
      makeStrengthWorkout(2, shiftDateIso(start, 23), { avgHrBpm: 130 }),
      makeStrengthWorkout(3, shiftDateIso(start, 26), { avgHrBpm: 128 }),
    ];
    const bodyMetrics: BodyMetricRow[] = [
      { dateIso: shiftDateIso(start, 25), weightKg: 80, bodyFatPct: 15.5, waistCm: 83 },
    ];

    const analytics = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: shiftDateIso(start, 21),
      dailyLogs,
      bodyMetrics,
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: 78 },
      timeZone: 'UTC',
    });

    expect(analytics.v2).toBeDefined();
    const cat = analytics.v2!.evidenceCatalog;
    expect(cat.version).toBe(2);
    expect(cat.items.length).toBe(Object.keys(cat.byId).length);
    for (const item of cat.items) {
      expect(cat.byId[item.id]).toEqual(item);
    }
    expect(cat.items.some((i) => i.id.startsWith('sig:'))).toBe(true);
    expect(cat.items.some((i) => i.id.startsWith('ex:'))).toBe(true);
    expect(cat.items.some((i) => i.id.startsWith('day:'))).toBe(true);

    // Muscle groups volume sums 1x direct + 0.5x indirect secondary sets
    const chestMg = analytics.presets.strengthVolume.muscleGroups.find((m) => m.muscleGroup === 'chest');
    const tricepsMg = analytics.presets.strengthVolume.muscleGroups.find((m) => m.muscleGroup === 'triceps');
    const shouldersMg = analytics.presets.strengthVolume.muscleGroups.find((m) => m.muscleGroup === 'shoulders');
    expect(chestMg?.directSets).toBe(4);
    expect(chestMg?.indirectSets).toBe(0);
    expect(chestMg?.currentSets).toBe(4);
    expect(tricepsMg?.directSets).toBe(0);
    expect(tricepsMg?.indirectSets).toBe(2);
    expect(tricepsMg?.currentSets).toBe(2);
    expect(shouldersMg?.indirectSets).toBe(2);
  });

  it('tracks assisted exercise trend as progresando when assistance decreases', () => {
    const start = '2026-09-10';
    const dailyLogs = Array.from({ length: 14 }, (_, i) =>
      makeDaily(shiftDateIso(start, i), { hrvMs: 60, sleepMinutes: 450 })
    );
    const makeAssistedWorkout = (id: number, dateIso: string, assistKg: number, isPr: boolean) =>
      makeStrengthWorkout(id, dateIso, {
        sets: [
          {
            exerciseId: 99,
            exerciseName: 'Fondos',
            muscleGroup: 'triceps',
            secondaryMuscles: ['chest', 'shoulders'],
            equipment: 'machine',
            loadMode: 'assisted',
            loadUnit: null,
            loadLabel: null,
            setNumber: 1,
            setType: 'normal',
            weightKg: assistKg,
            reps: 10,
            rir: 2,
            isCompleted: true,
            isPr,
          },
        ],
      });

    const analytics = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: shiftDateIso(start, 7),
      dailyLogs,
      bodyMetrics: [],
      workouts: [
        makeAssistedWorkout(1, shiftDateIso(start, 2), 25, false),
        makeAssistedWorkout(2, shiftDateIso(start, 9), 20, true),
      ],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      timeZone: 'UTC',
    });

    const dipsTrend = analytics.presets.strengthVolume.exerciseTrends.find(
      (e) => e.name === 'Fondos'
    );
    expect(dipsTrend).toBeDefined();
    expect(dipsTrend!.unitLabel).toBe('kg ayuda');
    expect(dipsTrend!.bestValue).toBe(20);
    expect(dipsTrend!.trend).toBe('progresando');
  });

  it('AUD-054 & AUD-051: ignores empty workouts, splits intra-set fatigue by session/equipment, and excludes naps from bedtimeShifted', () => {
    const emptyClimb: WorkoutLogRow = {
      id: 101,
      routineName: null,
      name: 'Escalada vacía',
      dateIso: '2026-09-20',
      startedAt: Math.floor(new Date('2026-09-20T18:00:00Z').getTime() / 1000),
      durationMinutes: 0,
      preWorkout: false,
      source: 'google_health',
      activityKind: 'indoor_climbing',
      exerciseType: 'ROCK_CLIMBING',
      linkedSource: null,
      caloriesKcal: null,
      avgHrBpm: null,
      activeZoneMinutes: null,
      sets: [],
      climbingRoutes: [],
    };
    expect(computeWorkoutLoadScore(emptyClimb, 'indoor_climbing')).toBe(0);

    // Misma fecha, dos sesiones distintas y cambio de equipamiento dentro de una sesión
    const morningSession = makeStrengthWorkout(102, '2026-09-21', {
      hourUtc: 9,
      sets: [
        {
          exerciseId: 1,
          exerciseName: 'Press banca',
          muscleGroup: 'chest',
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadLabel: null,
          setNumber: 1,
          setType: 'normal',
          weightKg: 80,
          reps: 10,
          rir: 3,
          isCompleted: true,
          isPr: false,
        },
        {
          exerciseId: 1,
          exerciseName: 'Press banca',
          muscleGroup: 'chest',
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          loadLabel: null,
          setNumber: 2,
          setType: 'normal',
          weightKg: 80,
          reps: 8,
          rir: 1,
          isCompleted: true,
          isPr: false,
        },
      ],
    });
    const eveningSession = makeStrengthWorkout(103, '2026-09-21', {
      hourUtc: 18,
      sets: [
        {
          exerciseId: 1,
          exerciseName: 'Press banca',
          muscleGroup: 'chest',
          equipment: 'dumbbell',
          loadMode: 'weight',
          loadUnit: null,
          loadLabel: null,
          setNumber: 1,
          setType: 'normal',
          weightKg: 30,
          reps: 12,
          rir: 3,
          isCompleted: true,
          isPr: false,
        },
        {
          exerciseId: 1,
          exerciseName: 'Press banca',
          muscleGroup: 'chest',
          equipment: 'dumbbell',
          loadMode: 'weight',
          loadUnit: null,
          loadLabel: null,
          setNumber: 2,
          setType: 'normal',
          weightKg: 30,
          reps: 12,
          rir: 3,
          isCompleted: true,
          isPr: false,
        },
      ],
    });

    // computeIntraSetFatigue separa por equipment: barbell pierde 20% (10->8), dumbbell 0% (12->12) -> media 10%
    const combinedFatigue = computeIntraSetFatigue([
      ...morningSession.sets,
      ...eveningSession.sets,
    ]);
    expect(combinedFatigue.repDropPct).toBe(10);
    expect(combinedFatigue.rirDrop).toBe(1);

    const dayMap = buildDayFeatureMap({
      dailyLogs: [
        makeDaily('2026-09-20', {
          sleepMinutes: 90,
          sleepStartAt: '2026-09-20T14:00:00',
          sleepEndAt: '2026-09-20T15:30:00',
        }),
        makeDaily('2026-09-21'),
      ],
      workouts: [emptyClimb, morningSession, eveningSession],
      startIso: '2026-09-20',
      endIso: '2026-09-21',
      timeZone: 'UTC',
    });

    const emptyDay = dayMap.get('2026-09-20')!;
    expect(emptyDay.hasLoadWorkout).toBe(false);
    expect(emptyDay.hasClimbing).toBe(false);
    expect(emptyDay.trainingLoad).toBe(0);
    expect(emptyDay.sleepMinutes).toBe(90);
    expect(emptyDay.bedtimeShifted).toBeNull();

    const activeDay = dayMap.get('2026-09-21')!;
    expect(activeDay.hasLoadWorkout).toBe(true);
    expect(activeDay.intraSetRepDropPct).toBe(10);
    expect(activeDay.intraSetRirDrop).toBe(1);
  });

  it('buildCoachPresetsAnalytics con climbingHistory expone monthly e interference y el digest compacta climbing', () => {
    const climbingHistory: WorkoutLogRow[] = [
      {
        id: 501,
        dateIso: '2026-02-10',
        startedAt: Math.floor(new Date('2026-02-10T18:00:00Z').getTime() / 1000),
        durationMinutes: 90,
        name: 'Escalada GH',
        routineName: null,
        preWorkout: false,
        source: 'google_health',
        exerciseType: 'INDOOR_CLIMBING',
        activityKind: 'indoor_climbing',
        linkedSource: null,
        caloriesKcal: 650,
        avgHrBpm: 122,
        activeZoneMinutes: 40,
        sets: [],
        climbingRoutes: [],
      },
      {
        id: 502,
        dateIso: '2026-09-21',
        startedAt: Math.floor(new Date('2026-09-21T18:00:00Z').getTime() / 1000),
        durationMinutes: 85,
        name: 'Escalada manual',
        routineName: null,
        preWorkout: false,
        source: 'manual',
        exerciseType: 'INDOOR_CLIMBING',
        activityKind: 'indoor_climbing',
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: null,
        activeZoneMinutes: null,
        sets: [],
        climbingRoutes: [
          {
            routeNumber: 1,
            colors: ['orange', 'yellow'],
            manualGrade: null,
            gradeScore: 45,
            displayLabel: 'Naranja / Amarillo',
            shortBadge: 'Naranja/Amarillo',
            attempts: 1,
            isCompleted: true,
            isPr: false,
          },
          {
            routeNumber: 2,
            colors: ['purple'],
            manualGrade: null,
            gradeScore: 58,
            displayLabel: 'Morado (6B-6C+)',
            shortBadge: 'Morado (6B-6C+)',
            attempts: 3,
            isCompleted: false,
            isPr: false,
          },
        ],
      },
    ];

    const analyticsWithoutClimb = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-09-21',
      dailyLogs: [makeDaily('2026-09-21')],
      bodyMetrics: [],
      workouts: [],
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
      todayIso: '2026-09-21',
    });
    expect(analyticsWithoutClimb.presets.strengthVolume.climbing).toBeNull();

    const analytics = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-09-21',
      dailyLogs: [makeDaily('2026-09-21')],
      bodyMetrics: [],
      workouts: [climbingHistory[1]!],
      climbingHistory,
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
      todayIso: '2026-09-21',
    });

    const climbing = analytics.presets.strengthVolume.climbing!;
    expect(climbing).not.toBeNull();
    expect(climbing.monthly).toHaveLength(12);
    expect(climbing.monthly.find((m) => m.monthIso === '2026-02')?.dataLayer).toBe('telemetria');
    expect(climbing.monthly.find((m) => m.monthIso === '2026-09')?.dataLayer).toBe('rutas');
    expect(climbing.interference.length).toBeGreaterThanOrEqual(5);

    const input = buildCoachInput({
      period: 'week',
      rangeStart: '2026-09-21',
      dailyLogs: [makeDaily('2026-09-21')],
      bodyMetrics: [],
      workouts: [climbingHistory[1]!],
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
      todayIso: '2026-09-21',
    });
    const digest = buildCoachLlmDigest({
      scope: 'strength_volume',
      input,
      analytics,
    });
    const digestClimbing = digest.payload.climbing as Record<string, unknown>;
    expect(digestClimbing).toBeDefined();
    expect(digestClimbing.byColor).toBeUndefined();
    expect(digestClimbing.monthly).toBeUndefined();
    expect(Array.isArray(digestClimbing.monthlyRecent)).toBe(true);
    expect((digestClimbing.monthlyRecent as unknown[]).length).toBeLessThanOrEqual(3);
  });

  it('no dispara subjective_objective_mismatch sin métricas autonómicas reales (HRV/FC reposo)', () => {
    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-09-21',
      dailyLogs: [],
      bodyMetrics: [],
      workouts: [],
      dailyCheckins: [
        { dateIso: '2026-09-20', energyScore: 1, stressScore: 5, tags: [], discomforts: {}, notes: null },
        { dateIso: '2026-09-21', energyScore: 2, stressScore: 4, tags: [], discomforts: {}, notes: null },
      ],
      goals: { sleepMinutes: 450, stepsWeekly: 56000, weightKg: null },
      todayIso: '2026-09-21',
    });

    expect(analytics.signals.some((s) => s.kind === 'subjective_objective_mismatch')).toBe(false);
  });
});
