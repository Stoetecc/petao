import { describe, expect, it } from 'vitest';
import {
  computeRobustWeeklyWeightRateKg,
  computeWeightEmaSeries,
} from '../src/shared/body-metrics.js';
import { evaluateUnifiedTrafficLight } from '../src/server/services/analytics/readiness.js';
import {
  computeTrainingAcwr,
  computeWorkoutLoadScore,
} from '../src/server/services/analytics/correlations/day-features.js';
import {
  mannWhitneyUNeffTest,
  mannWhitneyUTest,
} from '../src/server/services/analytics/stats-rigor.js';
import { computeMuscleVolumeCurves } from '../src/server/services/analytics/synergies-v2/volume-body-quality.js';
import { buildEvidenceCatalog } from '../src/server/services/analytics/evidence.js';
import {
  computeAssistedPerformanceScore,
  computeEstimated1Rm,
  computeTotalSystemEstimated1Rm,
  getEquipmentLoadMultiplier,
  isUnilateralExerciseName,
} from '../src/server/services/fitness/shared.js';
import { computeMuscleFreshness } from '../src/server/services/health-coach/muscle-freshness.js';
import { selectRecommendedAndChosenRoutine } from '../src/server/services/health-coach/pre-workout-routine-selector.js';
import { buildExerciseTargetsForRoutine } from '../src/server/services/health-coach/pre-workout-planning.js';
import { DEFAULT_FITNESS_ROUTINE_AUDIT_PRESET } from '../src/server/services/settings/constants.js';
import { computeTissuePartitionForWindow } from '../src/server/services/fitness/body-telemetry/morphology-and-partition.js';
import { shiftDateIso } from '../src/server/utils/time.js';
import type { WorkoutLogRow } from '../src/server/services/analytics/health-features.js';

describe('Auditoría Fisiológica Integral v1.6 (Bloques 1–7)', () => {
  it('Bloque 1: evaluateUnifiedTrafficLight es simétrico (hrvZ=-1.6 aislado -> amber, combinado -> red) e integra deuda 7d', () => {
    const isolatedHrv = evaluateUnifiedTrafficLight({
      hrvMs: 45,
      hrvZ: -1.6,
      restingHrBpm: 52,
      restingHrZ: 0.1,
      sleepMinutes: 460,
      sleepGoalMinutes: 450,
      sleepDebt7dMin: 0,
      acwr: 1.0,
      monotony: 1.2,
    });
    expect(isolatedHrv.light).toBe('amber');
    expect(isolatedHrv.systemicRed).toBe(false);

    const combinedHrv = evaluateUnifiedTrafficLight({
      hrvMs: 45,
      hrvZ: -1.6,
      restingHrBpm: 60,
      restingHrZ: 1.0,
      sleepMinutes: 460,
      sleepGoalMinutes: 450,
      sleepDebt7dMin: 0,
      acwr: 1.0,
      monotony: 1.2,
    });
    expect(combinedHrv.light).toBe('red');
    expect(combinedHrv.systemicRed).toBe(true);

    const debtAmber = evaluateUnifiedTrafficLight({
      hrvMs: 60,
      hrvZ: 0,
      restingHrBpm: 52,
      restingHrZ: 0,
      sleepMinutes: 450,
      sleepGoalMinutes: 450,
      sleepDebt7dMin: 270,
      acwr: 1.0,
      monotony: 1.0,
    });
    expect(debtAmber.light).toBe('amber');
  });

  it('Bloque 2: carga cardio calibrada por zonas FC vs aislamiento fuerza y ACWR en frío devuelve null', () => {
    const runLoadZones = computeWorkoutLoadScore(
      {
        durationMinutes: 60,
        sets: [],
        hrZoneMinutes: { light: 10, moderate: 25, vigorous: 20, peak: 5 },
      },
      'other'
    );
    const runLoadFallback = computeWorkoutLoadScore(
      { durationMinutes: 60, sets: [] },
      'other'
    );
    const compoundLoad = computeWorkoutLoadScore(
      {
        durationMinutes: 50,
        sets: Array.from({ length: 10 }, () => ({
          isCompleted: true,
          setType: 'normal',
          rir: 2,
          muscleGroup: 'quads',
        })),
      },
      'strength'
    );
    const isoLoad = computeWorkoutLoadScore(
      {
        durationMinutes: 50,
        sets: Array.from({ length: 10 }, () => ({
          isCompleted: true,
          setType: 'normal',
          rir: 2,
          muscleGroup: 'biceps',
        })),
      },
      'strength'
    );

    expect(runLoadZones).toBeGreaterThan(55);
    expect(runLoadFallback).toBeCloseTo(54, 1);
    expect(compoundLoad).toBeGreaterThan(isoLoad);

    const coldAcwr = computeTrainingAcwr({
      entries: [
        { dateIso: '2026-12-01', loadScore: 50 },
        { dateIso: '2026-12-03', loadScore: 55 },
        { dateIso: '2026-12-05', loadScore: 60 },
        { dateIso: '2026-12-10', loadScore: 80 },
      ],
      endDateIso: '2026-12-10',
    });
    expect(coldAcwr.ratio).toBeNull();
  });

  it('Bloque 3: mancuerna unilateral=1x, e1RM amortiguado >12 reps, asistencia con BW real y frescura exponencial continua', () => {
    expect(isUnilateralExerciseName('Remo con mancuerna a una mano')).toBe(true);
    expect(isUnilateralExerciseName('Curl alterno mancuernas')).toBe(true);
    expect(isUnilateralExerciseName('Press banca con mancuernas')).toBe(false);

    expect(getEquipmentLoadMultiplier('dumbbell', 'Remo con mancuerna a una mano')).toBe(1);
    expect(getEquipmentLoadMultiplier('dumbbell', 'Press banca con mancuernas')).toBe(2);
    expect(computeTotalSystemEstimated1Rm(20, 10, 'dumbbell', 'Press hombro mancuernas')).toBe(
      computeEstimated1Rm(40, 10)
    );
    expect(computeTotalSystemEstimated1Rm(20, 10, 'dumbbell', 'Remo a 1 mano')).toBe(
      computeEstimated1Rm(20, 10)
    );

    // Epley exacto <= 12 reps y amortiguado > 12 reps (monótono)
    expect(computeEstimated1Rm(100, 10)).toBe(133.3);
    expect(computeEstimated1Rm(100, 20)).toBeLessThan(155);
    expect(computeEstimated1Rm(100, 20)).toBeGreaterThan(computeEstimated1Rm(100, 12));

    // Asistida usa BW real cuando se pasa
    expect(computeAssistedPerformanceScore(20, 8, 70)).toBeLessThan(
      computeAssistedPerformanceScore(20, 8, 100)
    );

    // Frescura exponencial continua sin salto brusco alrededor de 20h
    const baseEpoch = 1_790_000_000;
    const mkWorkout = (hoursAgo: number): WorkoutLogRow => ({
      id: 1,
      dateIso: '2026-12-10',
      startedAt: baseEpoch - hoursAgo * 3600,
      durationMinutes: 50,
      name: 'Push',
      routineName: 'Push',
      preWorkout: false,
      notes: null,
      source: 'manual',
      exerciseType: null,
      activityKind: 'strength',
      linkedSource: null,
      caloriesKcal: 300,
      avgHrBpm: 125,
      activeZoneMinutes: 25,
      sets: Array.from({ length: 4 }, (_, i) => ({
        exerciseId: 1,
        exerciseName: 'Press banca',
        muscleGroup: 'chest',
        secondaryMuscles: [],
        equipment: 'barbell',
        loadMode: 'weight',
        loadUnit: null,
        loadLabel: null,
        setNumber: i + 1,
        setType: 'normal',
        weightKg: 80,
        reps: 8,
        rir: 2,
        isCompleted: true,
        isPr: false,
      })),
    });

    const f19 = computeMuscleFreshness({
      workouts: [mkWorkout(19.5)],
      todayIso: '2026-12-11',
      nowEpochSec: baseEpoch,
    }).find((m) => m.muscleGroup === 'chest')!;
    const f21 = computeMuscleFreshness({
      workouts: [mkWorkout(20.5)],
      todayIso: '2026-12-11',
      nowEpochSec: baseEpoch,
    }).find((m) => m.muscleGroup === 'chest')!;
    expect(Math.abs(f21.freshnessPct - f19.freshnessPct)).toBeLessThanOrEqual(4);
  });

  it('Bloque 4: rotationDays capado a 14 ante molestia 3/3, top set sin back-off, sin fallback inter-equipamiento y default essential', () => {
    expect(DEFAULT_FITNESS_ROUTINE_AUDIT_PRESET).toBe('essential');

    const selected = selectRecommendedAndChosenRoutine({
      sqlite: {} as never,
      todayIso: '2026-12-12',
      sessionKind: 'strength',
      routines: [
        { id: 1, name: 'Hombro antiguo', color: '#f97316' },
        { id: 2, name: 'Pierna sana', color: '#10b981' },
      ],
      itemsByRoutine: new Map([
        [
          1,
          [
            {
              routine_id: 1,
              exercise_id: 10,
              exercise_name: 'Press militar',
              muscle_group: 'shoulders',
              secondary_muscles_json: '[]',
              load_mode: 'weight',
              target_sets: 3,
              target_reps_min: 6,
              target_reps_max: 10,
            },
          ],
        ],
        [
          2,
          [
            {
              routine_id: 2,
              exercise_id: 20,
              exercise_name: 'Sentadilla',
              muscle_group: 'quads',
              secondary_muscles_json: '[]',
              load_mode: 'weight',
              target_sets: 3,
              target_reps_min: 6,
              target_reps_max: 10,
            },
          ],
        ],
      ]),
      lastDateByRoutine: new Map([
        [1, '2026-10-01'], // >60d ago!
        [2, '2026-12-10'],
      ]),
      freshnessByMuscle: new Map(),
      discomfortByMuscle: new Map([['shoulders', { severity: 3, labels: ['Hombro'] }]]),
    });
    expect(selected.selectedRoutine?.id).toBe(2);

    const targets = buildExerciseTargetsForRoutine({
      routineItems: [
        {
          routine_id: 1,
          exercise_id: 10,
          exercise_name: 'Press banca',
          muscle_group: 'chest',
          secondary_muscles_json: '[]',
          load_mode: 'weight',
          equipment: 'barbell',
          target_sets: 3,
          target_reps_min: 5,
          target_reps_max: 8,
        },
        {
          routine_id: 1,
          exercise_id: 11,
          exercise_name: 'Remo máquina',
          muscle_group: 'back',
          secondary_muscles_json: '[]',
          load_mode: 'weight',
          equipment: 'machine',
          target_sets: 3,
          target_reps_min: 8,
          target_reps_max: 12,
        },
      ],
      workouts: [
        {
          id: 200,
          dateIso: '2026-12-10',
          startedAt: 1_795_000_000,
          durationMinutes: 50,
          name: 'Torso',
          routineName: 'Torso',
          preWorkout: false,
          notes: null,
          source: 'manual',
          exerciseType: null,
          activityKind: 'strength',
          linkedSource: null,
          caloriesKcal: 300,
          avgHrBpm: 120,
          activeZoneMinutes: 25,
          sets: [
            // Top set 5x70 kg sin RIR vs back-off ligero 14x55 kg -> debe preferir 70 kg
            {
              exerciseId: 10,
              exerciseName: 'Press banca',
              muscleGroup: 'chest',
              secondaryMuscles: [],
              equipment: 'barbell',
              loadMode: 'weight',
              loadUnit: null,
              loadLabel: null,
              setNumber: 1,
              setType: 'normal',
              weightKg: 70,
              reps: 5,
              rir: null,
              isCompleted: true,
              isPr: false,
            },
            {
              exerciseId: 10,
              exerciseName: 'Press banca',
              muscleGroup: 'chest',
              secondaryMuscles: [],
              equipment: 'barbell',
              loadMode: 'weight',
              loadUnit: null,
              loadLabel: null,
              setNumber: 2,
              setType: 'normal',
              weightKg: 55,
              reps: 14,
              rir: null,
              isCompleted: true,
              isPr: false,
            },
            // Historial en otro equipamiento (dumbbell) no debe mezclarse con rutina en machine
            {
              exerciseId: 11,
              exerciseName: 'Remo máquina',
              muscleGroup: 'back',
              secondaryMuscles: [],
              equipment: 'dumbbell',
              loadMode: 'weight',
              loadUnit: null,
              loadLabel: null,
              setNumber: 1,
              setType: 'normal',
              weightKg: 30,
              reps: 10,
              rir: 2,
              isCompleted: true,
              isPr: false,
            },
          ],
        },
      ],
      todayIso: '2026-12-12',
      trafficLight: 'green',
      freshnessByMuscle: new Map(),
    });
    expect(targets[0]!.lastWeightKg).toBe(70);
    expect(targets[1]!.lastWeightKg).toBeNull();
  });

  it('Bloque 5 y 6: curvas de volumen inmunes a deriva basal, catálogo LLM sin mat2x2 y mannWhitneyUNeffTest penaliza AR(1)', () => {
    const baseMonday = '2026-07-06';
    const driftWorkouts: WorkoutLogRow[] = Array.from({ length: 18 }, (_, i) => ({
      id: i + 1,
      dateIso: shiftDateIso(baseMonday, i * 7 + 1),
      startedAt: 1_790_000_000 + i * 7 * 86400,
      durationMinutes: 50,
      name: 'Fuerza',
      routineName: 'Fuerza',
      preWorkout: false,
      notes: null,
      source: 'manual',
      exerciseType: null,
      activityKind: 'strength',
      linkedSource: null,
      caloriesKcal: 300,
      avgHrBpm: 120,
      activeZoneMinutes: 25,
      sets: Array.from({ length: 8 + (i % 5) * 2 }, (_, sIdx) => ({
        exerciseId: 1,
        exerciseName: 'Press banca',
        muscleGroup: 'chest',
        secondaryMuscles: [],
        equipment: 'barbell',
        loadMode: 'weight',
        loadUnit: null,
        loadLabel: null,
        setNumber: sIdx + 1,
        setType: 'normal',
        weightKg: 80 + i * 0.6, // deriva constante independiente del volumen
        reps: 8,
        rir: 2,
        isCompleted: true,
        isPr: false,
      })),
    }));
    const curves = computeMuscleVolumeCurves({
      workouts: driftWorkouts,
      rangeEnd: shiftDateIso(baseMonday, 17 * 7 + 3),
      weeksWindow: 20,
    });
    const chest = curves.find((c) => c.muscleGroup === 'chest')!;
    expect(chest.sweetSpotMinSets).toBeNull();
    expect(chest.status).toBe('sin_datos');

    // Catálogo de evidencias no emite mat2x2:*
    const catalog = buildEvidenceCatalog({
      period: 'day',
      rangeEnd: '2026-12-20',
      signals: [],
      correlations: [],
      conditioned: [],
      partialCorrelations: [],
      interactionMatrices: [
        {
          id: 'load_x_sleep_to_hrv',
          title: 'Matriz',
          factorALabel: 'A',
          factorBLabel: 'B',
          targetLabel: 'Y',
          unit: 'ms',
          cells: {
            highA_highB: { n: 12, mean: 60, median: 60 },
            highA_lowB: { n: 12, mean: 50, median: 50 },
            lowA_highB: { n: 12, mean: 62, median: 62 },
            lowA_lowB: { n: 12, mean: 58, median: 58 },
          },
          interactionEffect: -6,
          interpretation: 'test',
        },
      ],
      muscleVolumeCurves: [],
      exerciseTrends: [],
      bodyKpis: {} as never,
      bodyPerimeters: {} as never,
      sessionQuality: {} as never,
      assimilationSeries: [],
    });
    expect(catalog.byId['mat2x2:load_x_sleep_to_hrv']).toBeUndefined();

    // mannWhitneyUNeffTest da p-valor mayor (más conservador) ante autocorrelación positiva
    const a = [60, 61, 62, 61, 63, 62, 61, 62, 63, 64];
    const b = [57, 58, 57, 58, 59, 58, 57, 58, 59, 58];
    const orderedAr1 = Array.from({ length: 24 }, (_, i) => 50 + i * 1.5);
    const mwRaw = mannWhitneyUTest(a, b)!;
    const mwNeff = mannWhitneyUNeffTest(a, b, orderedAr1)!;
    expect(mwNeff.pValue).toBeGreaterThan(mwRaw.pValue);
    expect(mwNeff.nEffRatio).toBeLessThan(1);
  });

  it('Bloque 7: EMA continua en tiempo, supresión de pico +-770 kcal/d en 3 días y bloqueo de catabolic_cut en 30d', () => {
    const gapEma = computeWeightEmaSeries([
      { dateIso: '2026-12-01', weightKg: 80 },
      { dateIso: '2026-12-11', weightKg: 78 }, // dt = 10d -> effAlpha ≈ 0.8926
    ]);
    expect(gapEma[1]!.emaWeightKg).toBeCloseTo(78.2, 1);

    // 2 pesajes en 3 días NO deben devolver weeklyRateKg
    const shortRate = computeRobustWeeklyWeightRateKg(
      [
        { dateIso: '2026-12-10', emaWeightKg: 80.0 },
        { dateIso: '2026-12-13', emaWeightKg: 79.7 },
      ],
      { anchorDateIso: '2026-12-13', windowDays: 28, minSpanDays: 14, minPoints: 3 }
    );
    expect(shortRate).toBeNull();

    // Ventana 30d con caída magra aparente bloquea etiqueta alarmista catabolic_cut
    const part30 = computeTissuePartitionForWindow(
      [
        {
          dateIso: '2026-11-20',
          rawWeightKg: 80,
          emaWeightKg: 80,
          hydrationNoiseKg: 0,
          bodyFatPct: 15,
          rfmBodyFatPct: null,
          leanMassKg: 68,
          fatMassKg: 12,
          muscleMassKg: null,
          ffmi: 21.5,
          waistCm: null,
          chestCm: null,
          hipCm: null,
          armCm: null,
          thighCm: null,
        },
        {
          dateIso: '2026-12-10',
          rawWeightKg: 77,
          emaWeightKg: 77,
          hydrationNoiseKg: 0,
          bodyFatPct: 18,
          rfmBodyFatPct: null,
          leanMassKg: 63.1,
          fatMassKg: 13.9,
          muscleMassKg: null,
          ffmi: 19.9,
          waistCm: null,
          chestCm: null,
          hipCm: null,
          armCm: null,
          thighCm: null,
        },
      ],
      '30d',
      '2026-12-12'
    );
    expect(part30.phase).toBe('insufficient_data');
  });
});
