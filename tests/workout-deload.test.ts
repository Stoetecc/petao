import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/server/db/index.js';
import { runMigrations } from '../src/server/db/migrate.js';
import { buildRollingExerciseTrends } from '../src/server/services/analytics/exercise-trends.js';
import type { ComputedWorkoutSummary } from '../src/server/services/analytics/health-features/workout-summary.js';
import type { WorkoutLogRow } from '../src/server/services/analytics/index.js';
import { FitnessService } from '../src/server/services/fitness.js';
import { evaluateDeloadSuggestion } from '../src/server/services/health-coach/deload-advisor.js';
import {
  buildExerciseTargetsForRoutine,
  type RawRoutineItemRow,
} from '../src/server/services/health-coach/pre-workout-planning.js';
import { mergeLiveWorkoutDrafts } from '../src/shared/live-workout.js';
import type {
  CoachMuscleFreshnessDTO,
  FitnessExerciseDTO,
  SharedActiveWorkoutDraft,
} from '../src/shared/types.js';
import {
  applyDeloadToStrengthDraft,
  computeDeloadSetCount,
  computeDeloadWeightKg,
  revertDeloadFromStrengthDraft,
} from '../src/shared/workout-deload.js';

const tempDirs: string[] = [];

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-deload-'));
  tempDirs.push(dir);
  return path.join(dir, 'petao.db');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('workout-deload helpers', () => {
  it('computes deload set count (~60% with floor of 2 when >= 3)', () => {
    expect(computeDeloadSetCount(5)).toBe(3);
    expect(computeDeloadSetCount(4)).toBe(2);
    expect(computeDeloadSetCount(3)).toBe(2);
    expect(computeDeloadSetCount(2)).toBe(2);
    expect(computeDeloadSetCount(1)).toBe(1);
  });

  it('rounds deload weight by equipment and respects barbell floor', () => {
    expect(computeDeloadWeightKg(100, 'barbell')).toBe(87.5);
    expect(computeDeloadWeightKg(22.5, 'barbell')).toBe(20);
    expect(computeDeloadWeightKg(20, 'barbell')).toBe(17.5);
    expect(computeDeloadWeightKg(24, 'dumbbell')).toBe(22);
    expect(computeDeloadWeightKg(12, 'dumbbell')).toBe(11);
    expect(computeDeloadWeightKg(0, 'barbell')).toBe(0);
  });

  it('applies and cleanly reverts deload on a strength draft without losing warmup or completed sets', () => {
    const exMap = new Map<number, Pick<FitnessExerciseDTO, 'loadMode' | 'equipment'>>([
      [1, { loadMode: 'weight', equipment: 'barbell' }],
      [2, { loadMode: 'assisted', equipment: 'machine' }],
      [3, { loadMode: 'bodyweight', equipment: 'bodyweight' }],
    ]);

    const draft: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_deload_001',
      sessionKind: 'strength',
      routineId: 10,
      name: 'Empuje A',
      dateIso: '2026-12-30',
      startedAt: 1700000000,
      notes: '',
      preWorkout: false,
      blocks: [
        {
          uid: 'blk_1',
          exerciseId: 1,
          equipment: 'barbell',
          targetHint: '4×6-8',
          defaultReps: 8,
          sets: [
            { uid: 'w1', setType: 'warmup', weightInput: '40', loadLabel: null, repsInput: '8', rirInput: '', isCompleted: true },
            { uid: 's1', setType: 'normal', weightInput: '100', loadLabel: null, repsInput: '8', rirInput: '1', isCompleted: false },
            { uid: 's2', setType: 'failure', weightInput: '100', loadLabel: null, repsInput: '7', rirInput: '0', isCompleted: false },
            { uid: 's3', setType: 'normal', weightInput: '100', loadLabel: null, repsInput: '7', rirInput: '1', isCompleted: false },
            { uid: 's4', setType: 'dropset', weightInput: '80', loadLabel: null, repsInput: '10', rirInput: '0', isCompleted: false },
          ],
        },
        {
          uid: 'blk_2',
          exerciseId: 2,
          equipment: 'machine',
          targetHint: '3×8',
          defaultReps: 8,
          sets: [
            { uid: 'a1', setType: 'normal', weightInput: '15', loadLabel: null, repsInput: '8', rirInput: '1', isCompleted: false },
            { uid: 'a2', setType: 'normal', weightInput: '15', loadLabel: null, repsInput: '8', rirInput: '1', isCompleted: false },
            { uid: 'a3', setType: 'normal', weightInput: '15', loadLabel: null, repsInput: '8', rirInput: '1', isCompleted: false },
          ],
        },
        {
          uid: 'blk_3',
          exerciseId: 3,
          equipment: 'bodyweight',
          targetHint: '3×10',
          defaultReps: 10,
          sets: [
            { uid: 'b1', setType: 'normal', weightInput: '', loadLabel: null, repsInput: '10', rirInput: '1', isCompleted: false },
            { uid: 'b2', setType: 'normal', weightInput: '', loadLabel: null, repsInput: '10', rirInput: '1', isCompleted: false },
            { uid: 'b3', setType: 'normal', weightInput: '', loadLabel: null, repsInput: '10', rirInput: '1', isCompleted: false },
          ],
        },
      ],
    };

    const deloaded = applyDeloadToStrengthDraft(draft, exMap, 1000);
    expect(deloaded.isDeload).toBe(true);
    expect(deloaded.blocks[0]!.sets).toHaveLength(3); // 1 warmup + 2 working
    expect(deloaded.blocks[0]!.sets[0]!.setType).toBe('warmup');
    expect(deloaded.blocks[0]!.sets[1]!.weightInput).toBe('87.5');
    expect(deloaded.blocks[0]!.sets[1]!.rirInput).toBe('3');
    expect(deloaded.blocks[0]!.sets[2]!.setType).toBe('normal');
    expect(deloaded.deletedItemUids).toContain('s3');
    expect(deloaded.deletedItemUids).toContain('s4');

    expect(deloaded.blocks[1]!.sets).toHaveLength(2);
    expect(deloaded.blocks[1]!.sets[0]!.weightInput).toBe('20'); // +5 kg assist

    expect(deloaded.blocks[2]!.sets).toHaveLength(2);
    expect(deloaded.blocks[2]!.sets[0]!.repsInput).toBe('8'); // -20% reps

    const reverted = revertDeloadFromStrengthDraft(deloaded, 2000);
    expect(reverted.isDeload).toBe(false);
    expect(reverted.blocks[0]!.sets).toHaveLength(5);
    expect(reverted.blocks[0]!.sets[1]!.weightInput).toBe('100');
    expect(reverted.blocks[0]!.targetHint).toBe('4×6-8');
    expect(reverted.blocks[1]!.sets).toHaveLength(3);
    expect(reverted.blocks[1]!.sets[0]!.weightInput).toBe('15');
    expect(reverted.blocks[2]!.sets).toHaveLength(3);
    expect(reverted.blocks[2]!.sets[0]!.repsInput).toBe('10');
  });

  it('preserves isDeload during mergeLiveWorkoutDrafts when wear omits the field', () => {
    const server: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_merge_001',
      sessionKind: 'strength',
      routineId: 1,
      name: 'Push',
      dateIso: '2026-12-30',
      startedAt: 1000,
      notes: '',
      preWorkout: false,
      isDeload: true,
      blocks: [],
      metaUpdatedAtMs: 1000,
    };
    const incomingFromOldWear: SharedActiveWorkoutDraft = {
      clientRequestId: 'wk_merge_001',
      sessionKind: 'strength',
      routineId: 1,
      name: 'Push',
      dateIso: '2026-12-30',
      startedAt: 1000,
      notes: '',
      preWorkout: false,
      blocks: [],
      metaUpdatedAtMs: 2000,
    };

    const merged = mergeLiveWorkoutDrafts(server, incomingFromOldWear);
    expect(merged?.isDeload).toBe(true);
  });
});

describe('is_deload persistence and analytics protection', () => {
  it('excludes deload workouts from previousSession when a normal session exists, with fallback otherwise', () => {
    const dbPath = makeTempDbPath();
    const { db, sqlite } = createDatabase(dbPath);
    runMigrations(sqlite);
    const fitness = new FitnessService(db, sqlite, 'Europe/Madrid');

    const exNormal = fitness.createExercise({
      name: 'Press banca',
      muscleGroup: 'chest',
      equipment: 'barbell',
      loadMode: 'weight',
    });
    const exDeloadOnly = fitness.createExercise({
      name: 'Press inclinado',
      muscleGroup: 'chest',
      equipment: 'barbell',
      loadMode: 'weight',
    });

    fitness.createWorkout({
      name: 'Fuerza normal',
      dateIso: '2026-12-20',
      durationMinutes: 60,
      isDeload: false,
      sets: [{ exerciseId: exNormal.id, setType: 'normal', weightKg: 100, reps: 8, isCompleted: true }],
    });
    const deloadWorkout = fitness.createWorkout({
      name: 'Fuerza descarga',
      dateIso: '2026-12-27',
      durationMinutes: 40,
      isDeload: true,
      sets: [
        { exerciseId: exNormal.id, setType: 'normal', weightKg: 87.5, reps: 8, isCompleted: true },
        { exerciseId: exDeloadOnly.id, setType: 'normal', weightKg: 60, reps: 8, isCompleted: true },
      ],
    });

    expect(deloadWorkout.isDeload).toBe(true);

    const listed = fitness.listExercises(true);
    const bench = listed.find((e) => e.id === exNormal.id)!;
    const incline = listed.find((e) => e.id === exDeloadOnly.id)!;

    expect(bench.previousSession?.dateIso).toBe('2026-12-20');
    expect(bench.previousSession?.sets[0]?.weightKg).toBe(100);
    expect(incline.previousSession?.dateIso).toBe('2026-12-27');
    expect(incline.previousSession?.sets[0]?.weightKg).toBe(60);

    sqlite.close();
  });

  it('ignores deload sessions in buildExerciseTrendCards so they do not trigger false regression', () => {
    const makeSummary = (dateIso: string, e1rm: number, isDeload = false): ComputedWorkoutSummary => ({
      raw: {
        id: Math.random(),
        dateIso,
        startedAt: 1000,
        durationMinutes: 50,
        name: isDeload ? 'Descarga' : 'Normal',
        routineName: 'Push',
        preWorkout: false,
        isDeload,
        source: 'manual',
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: null,
        distanceMeters: null,
        paceSecPerKm: null,
        elevationGainMeters: null,
        steps: null,
        activeZoneMinutes: null,
        sets: [],
      },
      activityKind: 'strength',
      effectiveSets: 3,
      volumeKg: 1000,
      prCount: 0,
      failureSetsCount: 0,
      rirValues: [],
      muscleGroups: ['chest'],
      hasLinkedTelemetry: false,
      exercises: [
        {
          key: '1::barbell',
          exerciseId: 1,
          name: 'Press banca',
          muscleGroup: 'chest',
          equipment: 'barbell',
          loadMode: 'weight',
          loadUnit: null,
          effectiveSets: 3,
          totalReps: 24,
          bestWeightKg: e1rm,
          bestReps: 8,
          bestLoadLabel: null,
          estimated1RmKg: e1rm,
          rirAdjusted1RmKg: e1rm,
          hasExplicitRir: true,
          capacityScore: e1rm,
          volumeKg: 1000,
          avgRir: 2,
          prCount: 0,
        },
      ],
    });

    const cards = buildRollingExerciseTrends(
      [
        makeSummary('2026-12-01', 120),
        makeSummary('2026-12-08', 121),
        makeSummary('2026-12-15', 100, true),
        makeSummary('2026-12-22', 98, true),
      ],
      '2026-12-30'
    );

    expect(cards).toHaveLength(1);
    expect(cards[0]!.trend).not.toBe('retroceso');
    expect(cards[0]!.sessionsCount).toBe(2);
  });

  it('holds working weight as reentry after a recent deload in buildExerciseTargetsForRoutine', () => {
    const items: RawRoutineItemRow[] = [
      {
        routine_id: 1,
        exercise_id: 1,
        exercise_name: 'Press banca',
        muscle_group: 'chest',
        secondary_muscles_json: '[]',
        load_mode: 'weight',
        equipment: 'barbell',
        target_sets: 4,
        target_reps_min: 6,
        target_reps_max: 8,
      },
    ];
    const mkWorkout = (id: number, dateIso: string, weightKg: number, reps: number, isDeload = false): WorkoutLogRow => ({
      id,
      dateIso,
      startedAt: 1000 + id,
      durationMinutes: 50,
      name: 'Push',
      routineName: 'Push',
      preWorkout: false,
      isDeload,
      source: 'manual',
      linkedSource: null,
      caloriesKcal: null,
      avgHrBpm: null,
      distanceMeters: null,
      paceSecPerKm: null,
      elevationGainMeters: null,
      steps: null,
      activeZoneMinutes: null,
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
          weightKg,
          reps,
          rir: 2,
          isCompleted: true,
          isPr: false,
        },
      ],
    });

    const freshness = new Map<string, CoachMuscleFreshnessDTO>([
      [
        'chest',
        {
          muscleGroup: 'chest',
          label: 'Pecho',
          effectiveSets7d: 6,
          lastTrainedDateIso: '2026-12-26',
          hoursSinceLast: 96,
          freshnessPct: 95,
          status: 'fresh',
          recentSecondaryFromClimbing: false,
        },
      ],
    ]);

    const targets = buildExerciseTargetsForRoutine({
      routineItems: items,
      workouts: [
        mkWorkout(1, '2026-12-20', 100, 8, false),
        mkWorkout(2, '2026-12-26', 87.5, 8, true),
      ],
      todayIso: '2026-12-30',
      trafficLight: 'green',
      freshnessByMuscle: freshness,
    });

    expect(targets[0]!.lastWeightKg).toBe(100);
    expect(targets[0]!.recommendedWeightKg).toBe(100);
    expect(targets[0]!.progressionAction).toBe('hold');
    expect(targets[0]!.rationale).toContain('Reentrada');
  });

  it('suppresses deload suggestion on cooldown or low session count, and recommends on elevated fatigue', () => {
    const routineItems: RawRoutineItemRow[] = [
      {
        routine_id: 1,
        exercise_id: 1,
        exercise_name: 'Press banca',
        muscle_group: 'chest',
        secondary_muscles_json: '[]',
        load_mode: 'weight',
        equipment: 'barbell',
        target_sets: 4,
        target_reps_min: 6,
        target_reps_max: 8,
      },
    ];
    const mk = (id: number, dateIso: string, diff: 'hard' | 'just_right', isDeload = false): WorkoutLogRow => ({
      id,
      dateIso,
      startedAt: 1000 + id,
      durationMinutes: 60,
      name: 'Push',
      routineName: 'Push',
      preWorkout: false,
      isDeload,
      perceivedDifficulty: diff,
      source: 'manual',
      linkedSource: null,
      caloriesKcal: null,
      avgHrBpm: null,
      distanceMeters: null,
      paceSecPerKm: null,
      elevationGainMeters: null,
      steps: null,
      activeZoneMinutes: null,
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
          weightKg: 100,
          reps: 8,
          rir: 1,
          isCompleted: true,
          isPr: false,
        },
      ],
    });

    const sixHard = [
      mk(1, '2026-12-12', 'just_right'),
      mk(2, '2026-12-15', 'just_right'),
      mk(3, '2026-12-18', 'hard'),
      mk(4, '2026-12-21', 'hard'),
      mk(5, '2026-12-24', 'hard'),
      mk(6, '2026-12-27', 'hard'),
    ];

    const baseParams = {
      sessionKind: 'strength' as const,
      todayIso: '2026-12-30',
      selectedItems: routineItems,
      acwr: 1.4,
      trafficLight: 'amber' as const,
      hrvZ: -1.2,
      hasIllness: false,
      recoveringFromIllness: false,
      freshnessByMuscle: new Map<string, CoachMuscleFreshnessDTO>(),
      discomfortByMuscle: new Map(),
    };

    expect(evaluateDeloadSuggestion({ ...baseParams, workouts: sixHard.slice(0, 3) })).toBeNull();
    expect(
      evaluateDeloadSuggestion({
        ...baseParams,
        workouts: [...sixHard, mk(7, '2026-12-28', 'just_right', true)],
      })
    ).toBeNull();

    const suggested = evaluateDeloadSuggestion({ ...baseParams, workouts: sixHard });
    expect(suggested?.level).toBe('recommended');
    expect(suggested?.reasons.length).toBeGreaterThanOrEqual(2);
  });
});
