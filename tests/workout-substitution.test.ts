import { describe, expect, it } from 'vitest';
import type { FitnessExerciseDTO, SharedActiveWorkoutDraft } from '../src/shared/types.js';
import {
  applyExerciseSubstitutionToDraft,
  buildWarmupSetsForBlock,
  canSuggestWarmupSets,
  rankSubstituteExercises,
} from '../src/shared/workout-substitution.js';

function makeExercise(overrides: Partial<FitnessExerciseDTO> & { id: number; name: string }): FitnessExerciseDTO {
  return {
    muscleGroup: 'chest',
    secondaryMuscles: [],
    primarySubgroups: ['chest_mid'],
    secondarySubgroups: [],
    equipment: 'barbell',
    loadMode: 'weight',
    loadUnit: null,
    loadOptions: [],
    notes: null,
    archived: false,
    workoutCount: 0,
    bestWeightKg: null,
    best1RmKg: null,
    previousSession: null,
    byEquipment: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('rankSubstituteExercises', () => {
  it('ranks by primary subgroups, prioritizes history, and penalizes active discomforts', () => {
    const source = makeExercise({
      id: 1,
      name: 'Press banca con barra',
      muscleGroup: 'chest',
      primarySubgroups: ['chest_mid'],
      equipment: 'barbell',
    });
    const benchDb = makeExercise({
      id: 2,
      name: 'Press plano con mancuernas',
      muscleGroup: 'chest',
      primarySubgroups: ['chest_mid'],
      equipment: 'dumbbell',
      workoutCount: 5,
    });
    const chestFlyCable = makeExercise({
      id: 3,
      name: 'Cruces en polea',
      muscleGroup: 'chest',
      primarySubgroups: ['chest_mid'],
      equipment: 'cable',
      workoutCount: 0,
    });
    const legPress = makeExercise({
      id: 4,
      name: 'Prensa de piernas',
      muscleGroup: 'quads',
      primarySubgroups: ['quads_vasti'],
      equipment: 'machine',
      workoutCount: 10,
    });

    const res = rankSubstituteExercises({
      sourceExercise: source,
      catalog: [source, chestFlyCable, benchDb, legPress],
    });

    expect(res.catalogCandidates.map((c) => c.exercise.id)).toEqual([2, 3]);
    expect(res.catalogCandidates[0]!.hasHistory).toBe(true);

    // Con molestia de hombro severidad 3, marca warning en pecho y excluye libraryCandidates con hombro
    const resPain = rankSubstituteExercises({
      sourceExercise: source,
      catalog: [source, benchDb],
      activeDiscomforts: { shoulder: 3 },
    });
    expect(resPain.catalogCandidates[0]!.matchedDiscomforts).toEqual([
      { zone: 'shoulder', severity: 3 },
    ]);
    expect(resPain.libraryCandidates).toHaveLength(0);
  });

  it('filters catalog and library candidates by equipment', () => {
    const source = makeExercise({
      id: 1,
      name: 'Press banca con barra',
      primarySubgroups: ['chest_mid'],
      equipment: 'barbell',
    });
    const benchDb = makeExercise({
      id: 2,
      name: 'Press plano con mancuernas',
      primarySubgroups: ['chest_mid'],
      equipment: 'dumbbell',
    });
    const machine = makeExercise({
      id: 3,
      name: 'Press en máquina',
      primarySubgroups: ['chest_mid'],
      equipment: 'machine',
    });

    const res = rankSubstituteExercises({
      sourceExercise: source,
      catalog: [source, benchDb, machine],
      equipmentFilter: 'machine',
    });
    expect(res.catalogCandidates.map((c) => c.exercise.id)).toEqual([3]);
  });
});

describe('applyExerciseSubstitutionToDraft', () => {
  it('replaces whole block when 0 sets are completed and tracks deletedItemUids', () => {
    let counter = 0;
    const makeUid = () => `uid_${++counter}`;
    const replacement = makeExercise({
      id: 2,
      name: 'Press plano con mancuernas',
      equipment: 'dumbbell',
      previousSession: {
        workoutId: 9,
        workoutName: 'Push',
        dateIso: '2026-12-20',
        lastBlockNote: null,
        sets: [
          { setNumber: 1, setType: 'normal', weightKg: 32, loadLabel: null, reps: 10, rir: 2 },
          { setNumber: 2, setType: 'normal', weightKg: 32, loadLabel: null, reps: 9, rir: 1 },
        ],
      },
    });
    const draft: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_swap_1',
      sessionKind: 'strength',
      routineId: 1,
      name: 'Push',
      dateIso: '2026-12-30',
      startedAt: 1000,
      notes: '',
      preWorkout: false,
      blocks: [
        {
          uid: 'blk_orig',
          exerciseId: 1,
          equipment: 'barbell',
          targetHint: '3×8-10',
          defaultReps: 10,
          sets: [
            { uid: 's1', setType: 'normal', weightInput: '80', loadLabel: null, repsInput: '10', rirInput: '2', isCompleted: false },
            { uid: 's2', setType: 'normal', weightInput: '80', loadLabel: null, repsInput: '10', rirInput: '2', isCompleted: false },
            { uid: 's3', setType: 'normal', weightInput: '80', loadLabel: null, repsInput: '10', rirInput: '2', isCompleted: false },
          ],
        },
      ],
    };

    const next = applyExerciseSubstitutionToDraft({
      draft,
      blockIndex: 0,
      replacementExercise: replacement,
      makeUid,
      nowMs: 5000,
    });

    expect(next.blocks).toHaveLength(1);
    expect(next.blocks[0]!.exerciseId).toBe(2);
    expect(next.blocks[0]!.sets[0]!.weightInput).toBe('32');
    expect(next.deletedItemUids).toContain('blk_orig');
    expect(next.deletedItemUids).toContain('s1');
  });

  it('preserves completed sets and inserts replacement block with remaining sets and deload adjustment', () => {
    let counter = 0;
    const makeUid = () => `uid_${++counter}`;
    const replacement = makeExercise({
      id: 2,
      name: 'Press en máquina',
      equipment: 'machine',
      previousSession: {
        workoutId: 9,
        workoutName: 'Push',
        dateIso: '2026-12-20',
        lastBlockNote: null,
        sets: [
          { setNumber: 1, setType: 'normal', weightKg: 80, loadLabel: null, reps: 10, rir: 1 },
          { setNumber: 2, setType: 'normal', weightKg: 80, loadLabel: null, reps: 10, rir: 1 },
        ],
      },
    });
    const draft: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_swap_2',
      sessionKind: 'strength',
      routineId: 1,
      name: 'Push',
      dateIso: '2026-12-30',
      startedAt: 1000,
      notes: '',
      preWorkout: false,
      isDeload: true,
      blocks: [
        {
          uid: 'blk_orig',
          exerciseId: 1,
          equipment: 'barbell',
          targetHint: '3 · RIR 3+',
          defaultReps: 10,
          sets: [
            { uid: 's1', setType: 'normal', weightInput: '70', loadLabel: null, repsInput: '10', rirInput: '3', isCompleted: true },
            { uid: 's2', setType: 'normal', weightInput: '70', loadLabel: null, repsInput: '10', rirInput: '3', isCompleted: false },
            { uid: 's3', setType: 'normal', weightInput: '70', loadLabel: null, repsInput: '10', rirInput: '3', isCompleted: false },
          ],
        },
      ],
    };

    const next = applyExerciseSubstitutionToDraft({
      draft,
      blockIndex: 0,
      replacementExercise: replacement,
      makeUid,
      nowMs: 6000,
    });

    expect(next.blocks).toHaveLength(2);
    expect(next.blocks[0]!.sets).toHaveLength(1);
    expect(next.blocks[0]!.sets[0]!.uid).toBe('s1');
    expect(next.blocks[1]!.exerciseId).toBe(2);
    expect(next.blocks[1]!.sets).toHaveLength(2);
    // Ajuste de descarga aplicado sobre los 80 kg normales -> 70 kg, RIR 3
    expect(next.blocks[1]!.sets[0]!.weightInput).toBe('70');
    expect(next.blocks[1]!.sets[0]!.rirInput).toBe('3');
    expect(next.deletedItemUids).toEqual(['s2', 's3']);
  });
});

describe('warmup sets helpers', () => {
  it('suggests warmups only for the first heavy block of a muscle group and respects barbell floor', () => {
    const bench = makeExercise({ id: 1, name: 'Press banca', muscleGroup: 'chest', equipment: 'barbell' });
    const incline = makeExercise({ id: 2, name: 'Press inclinado', muscleGroup: 'chest', equipment: 'dumbbell' });
    const exMap = new Map([
      [1, bench],
      [2, incline],
    ]);

    const blocks = [
      {
        uid: 'b1',
        exerciseId: 1,
        equipment: 'barbell' as const,
        targetHint: null,
        defaultReps: 8,
        sets: [
          { uid: 's1', setType: 'normal' as const, weightInput: '80', loadLabel: null, repsInput: '8', rirInput: '2', isCompleted: false },
        ],
      },
      {
        uid: 'b2',
        exerciseId: 2,
        equipment: 'dumbbell' as const,
        targetHint: null,
        defaultReps: 10,
        sets: [
          { uid: 's2', setType: 'normal' as const, weightInput: '28', loadLabel: null, repsInput: '10', rirInput: '2', isCompleted: false },
        ],
      },
    ];

    expect(canSuggestWarmupSets({ blocks, blockIndex: 0, exerciseMap: exMap })).toBe(true);
    expect(canSuggestWarmupSets({ blocks, blockIndex: 1, exerciseMap: exMap })).toBe(false);

    let c = 0;
    const warmups = buildWarmupSetsForBlock({
      block: blocks[0]!,
      exercise: bench,
      makeUid: () => `w_${++c}`,
    });
    expect(warmups).toHaveLength(3);
    expect(warmups.map((w) => [w.weightInput, w.repsInput])).toEqual([
      ['40', '8'],
      ['55', '5'],
      ['67.5', '2'],
    ]);
  });
});
