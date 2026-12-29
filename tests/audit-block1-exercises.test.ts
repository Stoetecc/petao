import { describe, expect, it } from 'vitest';
import { inferExerciseClassification } from '../src/shared/muscle-taxonomy.js';
import { summarizeWorkout } from '../src/server/services/analytics/health-features/workout-summary.js';
import { buildRollingExerciseTrends } from '../src/server/services/analytics/exercise-trends.js';
import { computeSubgroupAndRoutineAudit } from '../src/server/services/fitness/routine-optimizer.js';
import {
  buildExerciseTargetsForRoutine,
  evaluateTrafficLight,
  type RawRoutineItemRow,
} from '../src/server/services/health-coach/pre-workout-planning.js';
import { buildClimbingPreWorkoutContext } from '../src/server/services/health-coach/pre-workout-climbing.js';
import type { WorkoutLogRow, WorkoutSetRow } from '../src/server/services/analytics/index.js';
import type { CoachMuscleFreshnessDTO, FitnessExerciseDTO, FitnessRoutineDTO } from '../src/shared/types.js';

function makeSet(overrides: Partial<WorkoutSetRow> & Pick<WorkoutSetRow, 'exerciseId' | 'exerciseName' | 'muscleGroup' | 'weightKg' | 'reps'>): WorkoutSetRow {
  return {
    loadMode: 'weight',
    loadUnit: 'kg',
    loadLabel: null,
    equipment: 'barbell',
    setNumber: 1,
    rir: 2,
    isCompleted: true,
    isPr: false,
    setType: 'normal',
    ...overrides,
  };
}

function makeWorkout(overrides: Partial<WorkoutLogRow> & Pick<WorkoutLogRow, 'id' | 'dateIso' | 'startedAt' | 'durationMinutes' | 'name' | 'sets'>): WorkoutLogRow {
  return {
    source: 'manual',
    routineName: null,
    preWorkout: false,
    linkedSource: null,
    caloriesKcal: null,
    avgHrBpm: null,
    activeZoneMinutes: null,
    ...overrides,
  };
}

function makeFreshnessMap(): Map<string, CoachMuscleFreshnessDTO> {
  const muscles = ['chest', 'back', 'quads', 'hamstrings', 'shoulders', 'biceps', 'triceps', 'forearms', 'core'] as const;
  return new Map(
    muscles.map((m) => [
      m,
      {
        muscleGroup: m,
        label: m,
        effectiveSets7d: 4,
        lastTrainedDateIso: '2026-12-20',
        hoursSinceLast: 96,
        freshnessPct: 95,
        status: 'fresh',
        recentSecondaryFromClimbing: false,
      },
    ])
  );
}

describe('Auditoría Bloque 1 — Ejercicios, Tendencias y Pre/Post-Entreno', () => {
  it('recentDifficulties no dispara twoEasySessions desde 2 series de 1 sola sesión easy', () => {
    const routineItems: RawRoutineItemRow[] = [
      {
        routine_id: 1,
        exercise_id: 10,
        exercise_name: 'Press Banca',
        muscle_group: 'chest',
        secondary_muscles_json: '[]',
        load_mode: 'weight',
        equipment: 'barbell',
        target_sets: 3,
        target_reps_min: 6,
        target_reps_max: 10,
      },
    ];

    const workouts: WorkoutLogRow[] = [
      makeWorkout({
        id: 1,
        dateIso: '2026-12-15',
        startedAt: 1_765_800_000,
        durationMinutes: 50,
        name: 'Push',
        perceivedDifficulty: 'easy',
        sets: [
          makeSet({ exerciseId: 10, exerciseName: 'Press Banca', muscleGroup: 'chest', weightKg: 80, reps: 10, setNumber: 1 }),
          makeSet({ exerciseId: 10, exerciseName: 'Press Banca', muscleGroup: 'chest', weightKg: 80, reps: 7, setNumber: 2 }),
        ],
      }),
      makeWorkout({
        id: 2,
        dateIso: '2026-12-20',
        startedAt: 1_766_200_000,
        durationMinutes: 50,
        name: 'Push',
        perceivedDifficulty: null,
        sets: [
          makeSet({ exerciseId: 10, exerciseName: 'Press Banca', muscleGroup: 'chest', weightKg: 80, reps: 10, setNumber: 1 }),
          makeSet({ exerciseId: 10, exerciseName: 'Press Banca', muscleGroup: 'chest', weightKg: 80, reps: 7, setNumber: 2 }),
        ],
      }),
    ];

    const targets = buildExerciseTargetsForRoutine({
      routineItems,
      workouts,
      todayIso: '2026-12-22',
      trafficLight: 'green',
      freshnessByMuscle: makeFreshnessMap(),
    });

    expect(targets[0]!.progressionAction).toBe('hold');
  });

  it('custom_number usa incrementos enteros (+1/-1) sin aplicar Epley ni +1.25 kg', () => {
    const routineItems: RawRoutineItemRow[] = [
      {
        routine_id: 1,
        exercise_id: 20,
        exercise_name: 'Máquina de placas',
        muscle_group: 'back',
        secondary_muscles_json: '[]',
        load_mode: 'custom_number',
        equipment: 'machine',
        target_sets: 3,
        target_reps_min: 8,
        target_reps_max: 12,
      },
    ];
    const workouts: WorkoutLogRow[] = [
      makeWorkout({
        id: 1,
        dateIso: '2026-12-20',
        startedAt: 1_766_200_000,
        durationMinutes: 40,
        name: 'Pull',
        sets: [
          makeSet({
            exerciseId: 20,
            exerciseName: 'Máquina de placas',
            muscleGroup: 'back',
            loadMode: 'custom_number',
            loadUnit: 'nivel',
            equipment: 'machine',
            weightKg: 5,
            reps: 12,
          }),
        ],
      }),
    ];

    const pushTargets = buildExerciseTargetsForRoutine({
      routineItems,
      workouts,
      todayIso: '2026-12-22',
      trafficLight: 'green',
      freshnessByMuscle: makeFreshnessMap(),
    });
    expect(pushTargets[0]!.progressionAction).toBe('push');
    expect(pushTargets[0]!.recommendedWeightKg).toBe(6);
    expect(pushTargets[0]!.lastEstimated1RmKg).toBeNull();

    const deloadTargets = buildExerciseTargetsForRoutine({
      routineItems,
      workouts,
      todayIso: '2026-12-22',
      trafficLight: 'red',
      systemicRed: true,
      freshnessByMuscle: makeFreshnessMap(),
    });
    expect(deloadTargets[0]!.progressionAction).toBe('deload');
    expect(deloadTargets[0]!.recommendedWeightKg).toBe(4);
  });

  it('molestia local 3/3 en rodilla no fuerza deload en Press de Banca si no hay alerta sistémica', () => {
    const traffic = evaluateTrafficLight({
      hrvMs: 70,
      hrvZ: 0.2,
      restingHrBpm: 54,
      restingHrZ: 0,
      sleepMinutes: 460,
      acwr: 1.0,
      monotony: 1.2,
      discomfortAlerts: [
        {
          zone: 'knee',
          label: 'Rodilla',
          severity: 3,
          dateIso: '2026-12-22',
          affectsSelectedRoutine: true,
          affectsClimbing: false,
          affectedMuscles: ['quads', 'hamstrings', 'glutes', 'calves'],
          recommendation: 'Descarga',
        },
      ],
    });
    expect(traffic.light).toBe('red');
    expect(traffic.systemicRed).toBe(false);

    const routineItems: RawRoutineItemRow[] = [
      {
        routine_id: 1,
        exercise_id: 10,
        exercise_name: 'Press Banca',
        muscle_group: 'chest',
        secondary_muscles_json: '[]',
        load_mode: 'weight',
        equipment: 'barbell',
        target_sets: 3,
        target_reps_min: 6,
        target_reps_max: 10,
      },
      {
        routine_id: 1,
        exercise_id: 11,
        exercise_name: 'Sentadilla',
        muscle_group: 'quads',
        secondary_muscles_json: '[]',
        load_mode: 'weight',
        equipment: 'barbell',
        target_sets: 3,
        target_reps_min: 6,
        target_reps_max: 10,
      },
    ];
    const workouts: WorkoutLogRow[] = [
      makeWorkout({
        id: 1,
        dateIso: '2026-12-20',
        startedAt: 1_766_200_000,
        durationMinutes: 50,
        name: 'Fullbody',
        sets: [
          makeSet({ exerciseId: 10, exerciseName: 'Press Banca', muscleGroup: 'chest', weightKg: 80, reps: 8, setNumber: 1 }),
          makeSet({ exerciseId: 11, exerciseName: 'Sentadilla', muscleGroup: 'quads', weightKg: 100, reps: 8, setNumber: 1 }),
        ],
      }),
    ];

    const targets = buildExerciseTargetsForRoutine({
      routineItems,
      workouts,
      todayIso: '2026-12-22',
      trafficLight: traffic.light,
      systemicRed: traffic.systemicRed,
      freshnessByMuscle: makeFreshnessMap(),
      discomfortByMuscle: new Map([['quads', { severity: 3, labels: ['Rodilla'] }]]),
    });

    expect(targets.find((t) => t.exerciseId === 10)!.progressionAction).toBe('hold');
    expect(targets.find((t) => t.exerciseId === 11)!.progressionAction).toBe('deload');
  });

  it('exercise-trends: un PR antiguo hace 6 semanas no enmascara estancamiento reciente', () => {
    const dates = ['2026-11-05', '2026-11-12', '2026-11-19', '2026-11-26', '2026-12-03', '2026-12-10'];
    const workouts = dates.map((dateIso, idx) =>
      summarizeWorkout(
        makeWorkout({
          id: idx + 1,
          dateIso,
          startedAt: 1_762_000_000 + idx * 7 * 86400,
          durationMinutes: 45,
          name: 'Push',
          sets: [
            makeSet({
              exerciseId: 10,
              exerciseName: 'Press Banca',
              muscleGroup: 'chest',
              weightKg: 80,
              reps: 8,
              rir: 1,
              isPr: idx === 0,
            }),
          ],
        })
      )
    );

    const trends = buildRollingExerciseTrends(workouts, '2026-12-12');
    expect(trends).toHaveLength(1);
    expect(trends[0]!.trend).toBe('estancado');
  });

  it('routine-optimizer: ejercicios asistidos que reducen ayuda no disparan falso exercise_plateau', () => {
    const exercises: FitnessExerciseDTO[] = [
      {
        id: 1,
        name: 'Dominadas asistidas',
        muscleGroup: 'back',
        secondaryMuscles: ['biceps'],
        primarySubgroups: ['back_lats'],
        secondarySubgroups: ['biceps_brachialis'],
        equipment: 'machine',
        loadMode: 'assisted',
        loadUnit: 'kg',
        loadOptions: [],
        notes: null,
        archived: false,
        workoutCount: 4,
        bestWeightKg: 20,
        best1RmKg: null,
        previousSession: null,
        byEquipment: [],
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const routines: FitnessRoutineDTO[] = [
      {
        id: 1,
        name: 'Tirón',
        description: null,
        color: '#22c55e',
        archived: false,
        sortOrder: 0,
        lastPerformedDateIso: null,
        workoutCount: 4,
        items: [
          {
            id: 1,
            exerciseId: 1,
            exerciseName: 'Dominadas asistidas',
            muscleGroup: 'back',
            secondaryMuscles: ['biceps'],
            primarySubgroups: ['back_lats'],
            secondarySubgroups: ['biceps_brachialis'],
            equipment: 'machine',
            loadMode: 'assisted',
            loadUnit: 'kg',
            loadOptions: [],
            sortOrder: 0,
            targetSets: 3,
            targetRepsMin: 6,
            targetRepsMax: 10,
            best1RmKg: null,
            previousSession: null,
            notes: null,
          },
        ],
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const workouts = [35, 30, 25, 20].map((assistKg, idx) => ({
      id: idx + 1,
      dateIso: `2026-12-0${idx * 2 + 1}`,
      routineId: 1,
      routineName: 'Tirón',
      durationMinutes: 45,
      activityKind: 'strength' as const,
      climbingRoutesCount: 0,
      sets: [
        {
          exerciseId: 1,
          exerciseName: 'Dominadas asistidas',
          muscleGroup: 'back' as const,
          isCompleted: true,
          setType: 'normal',
          weightKg: assistKg,
          reps: 8,
          rir: 1,
        },
      ],
    }));

    const audit = computeSubgroupAndRoutineAudit({
      anchorDateIso: '2026-12-10',
      exercises,
      routines,
      workouts,
    });

    expect(audit.evolutionSignals.filter((s) => s.kind === 'exercise_plateau')).toHaveLength(0);
  });

  it('pre-workout-climbing deja projectColors vacío en el grado máximo (black)', () => {
    const ctx = buildClimbingPreWorkoutContext({
      todayIso: '2026-12-22',
      trafficLight: 'green',
      freshnessByMuscle: makeFreshnessMap(),
      workouts: [
        makeWorkout({
          id: 1,
          dateIso: '2026-12-18',
          startedAt: 1_766_000_000,
          durationMinutes: 75,
          name: 'Boulder',
          activityKind: 'indoor_climbing',
          sets: [],
          climbingRoutes: [
            { routeNumber: 1, colors: ['black'], manualGrade: '7b', displayLabel: 'Negro (7b)', shortBadge: '7b', gradeScore: 95, attempts: 2, isCompleted: true, isPr: true, notes: null },
          ],
        }),
      ],
    });
    expect(ctx.progressionAction).toBe('push');
    expect(ctx.workingColors).toEqual(['black']);
    expect(ctx.projectColors).toEqual([]);
  });

  it('muscle-taxonomy clasifica "Peso muerto" en grupo other como back', () => {
    const cls = inferExerciseClassification({ name: 'Peso muerto', muscleGroup: 'other', equipment: 'barbell' });
    expect(cls.primarySubgroups).toContain('back_erectors');
    expect(cls.primarySubgroups).toContain('hamstrings_hinge');
  });
});
