import { describe, expect, it } from 'vitest';
import {
  buildCoachInput,
  buildCoachPresetsAnalytics,
  computeIntraSetFatigue,
  computeWorkoutLoadScore,
  type DailyCheckinRow,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../src/server/services/analytics/index.js';
import {
  detectStrengthRegression,
  findDiscomfortConvergence,
} from '../src/server/services/analytics/exercise-trends.js';
import {
  computeEstimated1Rm,
  computeRirAdjustedEstimated1Rm,
} from '../src/server/services/fitness/shared.js';

function makeDaily(dateIso: string): HealthDailyRow {
  return {
    dateIso,
    steps: 8000,
    distanceMeters: 6000,
    activeCaloriesKcal: 450,
    totalCaloriesKcal: 2300,
    activeMinutes: 40,
    sleepMinutes: 450,
    sleepDeepMinutes: null,
    sleepRemMinutes: null,
    sleepLightMinutes: null,
    sleepAwakeMinutes: null,
    sleepStartAt: null,
    sleepEndAt: null,
    sleepSessions: 1,
    restingHrBpm: 54,
    hrvMs: 58,
    spo2AvgPct: null,
    respiratoryRateBrpm: null,
    skinTempDeviationC: null,
  };
}

function makeShoulderWorkout(
  id: number,
  dateIso: string,
  sets: Array<{
    weightKg: number;
    reps: number;
    rir?: number | null;
    setType?: 'normal' | 'failure';
    isPr?: boolean;
  }>
): WorkoutLogRow {
  return {
    id,
    dateIso,
    startedAt: Math.floor(new Date(`${dateIso}T18:00:00Z`).getTime() / 1000),
    durationMinutes: 50,
    name: `Hombro ${id}`,
    routineName: 'Empuje',
    preWorkout: false,
    linkedSource: null,
    caloriesKcal: null,
    avgHrBpm: null,
    activeZoneMinutes: null,
    sets: sets.map((s, idx) => ({
      exerciseId: 42,
      exerciseName: 'Press militar',
      muscleGroup: 'shoulders',
      equipment: 'dumbbell',
      loadMode: 'weight',
      loadUnit: null,
      loadLabel: null,
      setNumber: idx + 1,
      setType: s.setType ?? 'normal',
      weightKg: s.weightKg,
      reps: s.reps,
      rir: s.rir ?? null,
      isCompleted: true,
      isPr: s.isPr ?? false,
    })),
  };
}

describe('exercise-trends: e1RM ajustado por RIR y retroceso solo con señal real', () => {
  it('computeRirAdjustedEstimated1Rm: RIR nulo = Epley, tope en 4 y fallo = RIR 0', () => {
    expect(computeRirAdjustedEstimated1Rm(20, 10, null)).toBe(computeEstimated1Rm(20, 10));
    expect(computeRirAdjustedEstimated1Rm(20, 10, undefined)).toBe(computeEstimated1Rm(20, 10));
    expect(computeRirAdjustedEstimated1Rm(20, 10, 2)).toBe(computeEstimated1Rm(20, 12));
    // Tope máximo de RIR en 4
    expect(computeRirAdjustedEstimated1Rm(17.5, 12, 7)).toBe(computeEstimated1Rm(17.5, 16));
    expect(computeRirAdjustedEstimated1Rm(17.5, 12, -2)).toBe(computeEstimated1Rm(17.5, 12));
  });

  it('caso real Press militar (09/12, 16/12, 22/12): clasifica como estable y sin señal de retroceso', () => {
    const workouts: WorkoutLogRow[] = [
      makeShoulderWorkout(1, '2026-12-09', [
        { weightKg: 12.5, reps: 12, rir: null },
        { weightKg: 17.5, reps: 10, rir: null },
        { weightKg: 22.5, reps: 6.5, rir: 0 },
        { weightKg: 20.0, reps: 6.5, rir: 0 },
      ]),
      makeShoulderWorkout(2, '2026-12-16', [
        { weightKg: 20.0, reps: 10, rir: 2 },
        { weightKg: 20.0, reps: 7.5, rir: 0 },
        { weightKg: 20.0, reps: 6, rir: 0 },
      ]),
      makeShoulderWorkout(3, '2026-12-22', [
        { weightKg: 17.5, reps: 12, rir: 4 },
        { weightKg: 20.0, reps: 7.5, rir: 0, setType: 'failure' },
      ]),
    ];

    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-22',
      dailyLogs: [makeDaily('2026-12-09'), makeDaily('2026-12-16'), makeDaily('2026-12-22')],
      bodyMetrics: [],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-22',
    });

    const press = analytics.presets.strengthVolume.exerciseTrends.find(
      (e) => e.name === 'Press militar'
    );
    expect(press).toBeDefined();
    expect(press!.startValue).toBe(27.4);
    // 17.5 kg x 12 reps @ RIR 4 (=16 reps) amortiguado >15 reps -> 26.4 kg e1RM (-3.6% < 5% -> estable)
    expect(press!.latestValue).toBe(26.4);
    expect(press!.trend).toBe('estable');
    expect(press!.regressionReason).toBeNull();
    expect(analytics.signals.some((s) => s.kind === 'exercise_regression')).toBe(false);
  });

  it('caída aislada en la última sesión [34, 34, 31] sin RIR -> bajon_puntual sin alerta', () => {
    const workouts: WorkoutLogRow[] = [
      makeShoulderWorkout(1, '2026-12-01', [{ weightKg: 27, reps: 8, rir: 0 }]), // 34.2
      makeShoulderWorkout(2, '2026-12-08', [{ weightKg: 27, reps: 8, rir: 0 }]), // 34.2
      makeShoulderWorkout(3, '2026-12-15', [{ weightKg: 24.5, reps: 8, rir: 0 }]), // 31.0 (-9.4%)
    ];

    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-15',
      dailyLogs: [makeDaily('2026-12-15')],
      bodyMetrics: [],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-15',
    });

    const press = analytics.presets.strengthVolume.exerciseTrends.find(
      (e) => e.name === 'Press militar'
    );
    expect(press?.trend).toBe('bajon_puntual');
    expect(press?.regressionReason).toBeNull();
    expect(analytics.signals.some((s) => s.kind === 'exercise_regression')).toBe(false);
  });

  it('dos caídas seguidas >= umbral -> retroceso persistente, confianza media (3 ses.) y alta (4 ses.)', () => {
    const baseWorkouts: WorkoutLogRow[] = [
      makeShoulderWorkout(1, '2026-12-01', [{ weightKg: 30, reps: 8, rir: 0 }]), // 38.0
      makeShoulderWorkout(2, '2026-12-08', [{ weightKg: 28.5, reps: 8, rir: 0 }]), // 36.1 (-5.0%)
      makeShoulderWorkout(3, '2026-12-15', [{ weightKg: 27, reps: 8, rir: 0 }]), // 34.2 (-10.0%)
    ];

    const analytics3 = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-15',
      dailyLogs: [makeDaily('2026-12-15')],
      bodyMetrics: [],
      workouts: baseWorkouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-15',
    });

    const press3 = analytics3.presets.strengthVolume.exerciseTrends.find(
      (e) => e.name === 'Press militar'
    );
    expect(press3?.trend).toBe('retroceso');
    expect(press3?.regressionReason).toBe('persistente');
    const sig3 = analytics3.signals.find((s) => s.kind === 'exercise_regression');
    expect(sig3).toBeDefined();
    expect(sig3!.confidence).toBe('media');
    expect(sig3!.score).toBe(72);

    const analytics4 = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-15',
      dailyLogs: [makeDaily('2026-12-15')],
      bodyMetrics: [],
      workouts: [
        makeShoulderWorkout(0, '2026-11-24', [{ weightKg: 30, reps: 8, rir: 0 }]),
        ...baseWorkouts,
      ],
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-15',
    });

    const sig4 = analytics4.signals.find((s) => s.kind === 'exercise_regression');
    expect(sig4?.confidence).toBe('alta');
  });

  it('bajón puntual + molestia registrada en hombro (>= 2) -> retroceso con molestia y señal score 76', () => {
    const workouts: WorkoutLogRow[] = [
      makeShoulderWorkout(1, '2026-12-01', [{ weightKg: 27, reps: 8, rir: 0 }]),
      makeShoulderWorkout(2, '2026-12-08', [{ weightKg: 27, reps: 8, rir: 0 }]),
      makeShoulderWorkout(3, '2026-12-15', [{ weightKg: 24.5, reps: 8, rir: 0 }]),
    ];
    const dailyCheckins: DailyCheckinRow[] = [
      {
        dateIso: '2026-12-14',
        energyScore: 3,
        stressScore: 3,
        tags: [],
        discomforts: { shoulder: 2 },
        notes: 'Molestia leve-moderada al levantar el brazo',
      },
    ];

    expect(findDiscomfortConvergence('shoulders', '2026-12-15', dailyCheckins)?.zone).toBe(
      'shoulder'
    );

    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-15',
      dailyLogs: [makeDaily('2026-12-15')],
      bodyMetrics: [],
      workouts,
      dailyCheckins,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-15',
    });

    const press = analytics.presets.strengthVolume.exerciseTrends.find(
      (e) => e.name === 'Press militar'
    );
    expect(press?.trend).toBe('retroceso');
    expect(press?.regressionReason).toBe('molestia');
    const sig = analytics.signals.find((s) => s.kind === 'exercise_regression');
    expect(sig).toBeDefined();
    expect(sig!.score).toBe(76);
    expect(sig!.summary).toContain('Hombro');
  });

  it('un PR en la última sesión anula el retroceso', () => {
    const res = detectStrengthRegression(
      [
        { dateIso: '2026-12-01', capacity: 100, displayValue: 100, reps: 8, isPr: false },
        { dateIso: '2026-12-08', capacity: 94, displayValue: 94, reps: 8, isPr: false },
        { dateIso: '2026-12-15', capacity: 90, displayValue: 90, reps: 6, isPr: true },
      ],
      { loadMode: 'weight' }
    );
    expect(res.status).toBe('none');
  });

  it('caída del 3% queda por debajo del umbral (5%) y se clasifica como estable', () => {
    const workouts: WorkoutLogRow[] = [
      makeShoulderWorkout(1, '2026-12-01', [{ weightKg: 30, reps: 8, rir: 0 }]), // 38.0
      makeShoulderWorkout(2, '2026-12-08', [{ weightKg: 29.2, reps: 8, rir: 0 }]), // 37.0 (-2.6%)
      makeShoulderWorkout(3, '2026-12-15', [{ weightKg: 29.1, reps: 8, rir: 0 }]), // 36.9 (-2.9%)
    ];

    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-15',
      dailyLogs: [makeDaily('2026-12-15')],
      bodyMetrics: [],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-15',
    });

    const press = analytics.presets.strengthVolume.exerciseTrends.find(
      (e) => e.name === 'Press militar'
    );
    expect(press?.trend).toBe('estable');
    expect(analytics.signals.some((s) => s.kind === 'exercise_regression')).toBe(false);
  });

  it('con solo 2 sesiones y caída grande -> bajon_puntual (nunca retroceso persistente)', () => {
    const res = detectStrengthRegression(
      [
        { dateIso: '2026-12-01', capacity: 100, displayValue: 100, reps: 8, isPr: false },
        { dateIso: '2026-12-08', capacity: 88, displayValue: 88, reps: 8, isPr: false },
      ],
      { loadMode: 'weight' }
    );
    expect(res.status).toBe('puntual');
  });

  it('en periodo day, un retroceso de hace 5 días NO dispara señal hoy', () => {
    const workouts: WorkoutLogRow[] = [
      makeShoulderWorkout(1, '2026-12-01', [{ weightKg: 30, reps: 8, rir: 0 }]),
      makeShoulderWorkout(2, '2026-12-08', [{ weightKg: 28.5, reps: 8, rir: 0 }]),
      makeShoulderWorkout(3, '2026-12-15', [{ weightKg: 27, reps: 8, rir: 0 }]),
    ];

    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-20',
      dailyLogs: [makeDaily('2026-12-15'), makeDaily('2026-12-20')],
      bodyMetrics: [],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-20',
    });

    const press = analytics.presets.strengthVolume.exerciseTrends.find(
      (e) => e.name === 'Press militar'
    );
    expect(press?.trend).toBe('retroceso');
    expect(analytics.signals.some((s) => s.kind === 'exercise_regression')).toBe(false);
  });

  it('en modo day, training.sessions incluye trendStatus para contextualizar caídas puntuales', () => {
    const workouts: WorkoutLogRow[] = [
      makeShoulderWorkout(1, '2026-12-01', [{ weightKg: 27, reps: 8, rir: 0 }]),
      makeShoulderWorkout(2, '2026-12-08', [{ weightKg: 27, reps: 8, rir: 0 }]),
      makeShoulderWorkout(3, '2026-12-15', [{ weightKg: 24.5, reps: 8, rir: 0 }]),
    ];

    const dayInput = buildCoachInput({
      period: 'day',
      rangeStart: '2026-12-15',
      dailyLogs: [makeDaily('2026-12-15')],
      bodyMetrics: [],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-15',
    });

    const pressDay = dayInput.training?.sessions?.[0]?.exercises.find(
      (e) => e.name === 'Press militar'
    );
    expect(pressDay?.trendStatus).toBe('bajon_puntual');
  });

  it('no marca falso retroceso cuando la sesión reciente omite RIR a igual peso×reps', () => {
    const workouts: WorkoutLogRow[] = [
      makeShoulderWorkout(1, '2026-12-01', [{ weightKg: 20, reps: 10, rir: 2 }]), // e1RM bruto 26.7, adj 28.0
      makeShoulderWorkout(2, '2026-12-08', [{ weightKg: 20, reps: 10, rir: 2 }]), // e1RM bruto 26.7, adj 28.0
      makeShoulderWorkout(3, '2026-12-15', [{ weightKg: 20, reps: 10, rir: null }]), // e1RM bruto 26.7 (sin RIR)
    ];

    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: '2026-12-15',
      dailyLogs: [makeDaily('2026-12-15')],
      bodyMetrics: [],
      workouts,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      todayIso: '2026-12-15',
    });

    const press = analytics.presets.strengthVolume.exerciseTrends.find(
      (e) => e.name === 'Press militar'
    );
    expect(press).toBeDefined();
    expect(press!.trend).not.toBe('retroceso');
    expect(press!.trend).not.toBe('bajon_puntual');
  });

  it('computeWorkoutLoadScore trata failure sin RIR como RIR 0 y computeIntraSetFatigue evalúa pirámide en peso máximo', () => {
    const loadFailureEmptyRir = computeWorkoutLoadScore(
      {
        durationMinutes: 30,
        sets: [{ isCompleted: true, setType: 'failure', rir: null, muscleGroup: 'chest' }],
      },
      'strength'
    );
    const loadExplicitRir0 = computeWorkoutLoadScore(
      {
        durationMinutes: 30,
        sets: [{ isCompleted: true, setType: 'normal', rir: 0, muscleGroup: 'chest' }],
      },
      'strength'
    );
    expect(loadFailureEmptyRir).toBe(loadExplicitRir0);
    expect(loadFailureEmptyRir).toBe(7.4);

    // Pirámide sin marcar C: 50x11 -> 60x10 -> 60x6 => caída de 40% en el escalón de 60 kg
    const fatigue = computeIntraSetFatigue([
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
        weightKg: 50,
        reps: 11,
        rir: null,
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
        weightKg: 60,
        reps: 10,
        rir: 1,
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
        setNumber: 3,
        setType: 'failure',
        weightKg: 60,
        reps: 6,
        rir: 0,
        isCompleted: true,
        isPr: false,
      },
    ]);
    expect(fatigue.repDropPct).toBe(40);
    expect(fatigue.rirDrop).toBe(1);
  });
});
