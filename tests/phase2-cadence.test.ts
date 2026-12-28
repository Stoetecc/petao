import { describe, expect, it } from 'vitest';
import {
  computeSessionCadenceSnapshot,
  formatCycleDuration,
  type ActiveWorkoutDraft,
} from '../src/client/lib/active-workout.js';
import { buildWorkoutSubmissionFromDraft } from '../src/client/lib/offline-workout-queue.js';
import type { FitnessExerciseDTO } from '../src/shared/types.js';

describe('Fase 2: temporizador automático intraserie/intraruta y descarte atómico', () => {
  it('calcula anchorCompletedAt y filtra ciclos fuera de [20s, 900s]', () => {
    const snap = computeSessionCadenceSnapshot([
      { uid: 's1', isCompleted: true, completedAt: 1000 },
      { uid: 's2', isCompleted: true, completedAt: 1010 }, // 10s -> batch (<20s), ignorado en ciclo
      { uid: 's3', isCompleted: true, completedAt: 1160 }, // 150s -> válido
      { uid: 's4', isCompleted: true, completedAt: 2200 }, // 1040s -> pausa (>900s), ignorado en ciclo
      { uid: 's5', isCompleted: false, completedAt: 2300 }, // no completada -> ignorada
    ]);

    expect(snap.anchorCompletedAt).toBe(2200);
    expect(snap.cycleSecondsByUid).toEqual({ s3: 150 });
    expect(snap.likelyBatchLogged).toBe(false);
    expect(formatCycleDuration(150)).toBe('2:30');
    expect(formatCycleDuration(65)).toBe('1:05');
  });

  it('detecta marcado en ráfaga (likelyBatchLogged) cuando >= 60% de intervalos son < 15s', () => {
    const snap = computeSessionCadenceSnapshot([
      { uid: 'r1', isCompleted: true, completedAt: 1000 },
      { uid: 'r2', isCompleted: true, completedAt: 1004 },
      { uid: 'r3', isCompleted: true, completedAt: 1009 },
      { uid: 'r4', isCompleted: true, completedAt: 1012 },
    ]);
    expect(snap.likelyBatchLogged).toBe(true);
    expect(Object.keys(snap.cycleSecondsByUid)).toHaveLength(0);
  });

  it('descarta atómicamente completedAt en fuerza y escalada cuando recordItemTimestamps=false', () => {
    const exMap = new Map<number, FitnessExerciseDTO>();
    const strengthDraft: ActiveWorkoutDraft = {
      sessionKind: 'strength',
      routineId: null,
      name: 'Empuje',
      dateIso: '2026-12-21',
      startedAt: 1000,
      notes: '',
      preWorkout: false,
      recordItemTimestamps: false,
      blocks: [
        {
          exerciseId: 1,
          equipment: 'barbell',
          targetHint: null,
          defaultReps: 8,
          sets: [
            {
              uid: 's1',
              setType: 'normal',
              weightInput: '80',
              loadLabel: null,
              repsInput: '8',
              rirInput: '2',
              isCompleted: true,
              completedAt: 1200,
            },
          ],
        },
      ],
    };

    const strengthSub = buildWorkoutSubmissionFromDraft(strengthDraft, exMap, 1500);
    expect(strengthSub.request.method).toBe('POST');
    const strengthSets = strengthSub.request.payload.sets as Array<{ completedAt: number | null }>;
    expect(Array.isArray(strengthSets)).toBe(true);
    expect(strengthSets[0]?.completedAt).toBeNull();

    const climbingDraft: ActiveWorkoutDraft = {
      sessionKind: 'indoor_climbing',
      routineId: null,
      name: 'Escalada',
      dateIso: '2026-12-21',
      startedAt: 1000,
      notes: '',
      preWorkout: false,
      recordItemTimestamps: false,
      blocks: [],
      climbingRoutes: [
        {
          uid: 'c1',
          colors: ['green'],
          manualGradeInput: '',
          attempts: 1,
          isCompleted: true,
          completedAt: 1300,
          notes: '',
        },
      ],
    };

    const climbSub = buildWorkoutSubmissionFromDraft(climbingDraft, exMap, 1600);
    const climbRoutes = climbSub.request.payload.climbingRoutes as Array<{ completedAt: number | null }>;
    expect(Array.isArray(climbRoutes)).toBe(true);
    expect(climbRoutes[0]?.completedAt).toBeNull();
  });
});
