import { describe, expect, it } from 'vitest';
import { createDatabase } from '../src/server/db/index.js';
import { FitnessService } from '../src/server/services/fitness.js';
import { buildExerciseTargetsForRoutine } from '../src/server/services/health-coach/pre-workout-planning.js';
import type { WorkoutLogRow } from '../src/server/services/analytics/index.js';

describe('fitness edit, block notes & perceived difficulty', () => {
  it('persiste blockNote, expone lastBlockNote en previousSession y recalcula PR al editar fuerza', () => {
    const { sqlite, db } = createDatabase(':memory:');
    try {
      const fitness = new FitnessService(db, sqlite, 'Europe/Madrid');
      const ex = fitness.createExercise({
        name: 'Press banca barra',
        muscleGroup: 'chest',
        equipment: 'barbell',
      });

      // Sesión previa de línea base (50 kg x 8)
      fitness.createWorkout({
        name: 'Empuje Base',
        dateIso: '2026-12-10',
        sets: [
          {
            exerciseId: ex.id,
            equipment: 'barbell',
            setNumber: 1,
            setType: 'normal',
            weightKg: 50,
            reps: 8,
            rir: 2,
            isCompleted: true,
          },
        ],
      });

      const created = fitness.createWorkout({
        name: 'Empuje A',
        dateIso: '2026-12-20',
        perceivedDifficulty: 'just_right',
        sets: [
          {
            exerciseId: ex.id,
            equipment: 'barbell',
            setNumber: 1,
            setType: 'normal',
            weightKg: 100, // typo: era 45 kg
            reps: 8,
            rir: 2,
            isCompleted: true,
            blockNote: 'Asiento 4, buen control',
          },
        ],
      });

      expect(created.perceivedDifficulty).toBe('just_right');
      expect(created.sets[0]!.blockNote).toBe('Asiento 4, buen control');
      expect(created.prCount).toBe(1);

      const exAfterCreate = fitness.listExercises().find((e) => e.id === ex.id)!;
      expect(exAfterCreate.previousSession?.lastBlockNote).toBe('Asiento 4, buen control');

      // Editar sesión de fuerza corrigiendo el peso erróneo (100 -> 45 kg, ya no es PR) y la sensación
      const updated = fitness.updateWorkout(created.id, {
        name: 'Empuje A corregido',
        durationMinutes: 55,
        perceivedDifficulty: 'max_effort',
        sets: [
          {
            exerciseId: ex.id,
            equipment: 'barbell',
            setNumber: 1,
            setType: 'normal',
            weightKg: 45,
            reps: 8,
            rir: 0,
            isCompleted: true,
            blockNote: 'Corregido peso real',
          },
        ],
      });

      expect(updated.name).toBe('Empuje A corregido');
      expect(updated.durationMinutes).toBe(55);
      expect(updated.perceivedDifficulty).toBe('max_effort');
      expect(updated.sets[0]!.weightKg).toBe(45);
      expect(updated.sets[0]!.blockNote).toBe('Corregido peso real');
      expect(updated.prCount).toBe(0);

      const exAfterEdit = fitness.listExercises().find((e) => e.id === ex.id)!;
      expect(exAfterEdit.bestWeightKg).toBe(50);
      expect(exAfterEdit.previousSession?.lastBlockNote).toBe('Corregido peso real');
    } finally {
      sqlite.close();
    }
  });

  it('frena push a hold en pre-workout-planning cuando la última sesión fue max_effort', () => {
    const workouts: WorkoutLogRow[] = [
      {
        id: 1,
        dateIso: '2026-12-23',
        startedAt: 1700000000,
        durationMinutes: 50,
        name: 'Empuje',
        routineId: 10,
        routineName: 'Empuje',
        preWorkout: false,
        perceivedDifficulty: 'max_effort',
        source: 'manual',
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
            setNumber: 1,
            setType: 'normal',
            weightKg: 80,
            reps: 8,
            rir: 2,
            isCompleted: true,
            isPr: false,
          },
        ],
      },
    ];

    const targets = buildExerciseTargetsForRoutine({
      routineItems: [
        {
          routine_id: 10,
          exercise_id: 1,
          exercise_name: 'Press banca',
          muscle_group: 'chest',
          secondary_muscles_json: '[]',
          load_mode: 'weight',
          target_sets: 3,
          target_reps_min: 8,
          target_reps_max: 12,
        },
      ],
      workouts,
      todayIso: '2026-12-25',
      trafficLight: 'green',
      freshnessByMuscle: new Map(),
    });

    expect(targets[0]!.progressionAction).toBe('hold');
    expect(targets[0]!.rationale).toMatch(/al límite/i);
  });
});
