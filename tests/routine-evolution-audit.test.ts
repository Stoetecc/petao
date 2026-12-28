import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPetaoApp, type PetaoContext } from '../src/server/app.js';
import {
  computeSubgroupAndRoutineAudit,
  type AuditWorkoutInput,
} from '../src/server/services/fitness/routine-optimizer.js';
import type {
  DiscomfortSeverity,
  DiscomfortZoneId,
  FitnessExerciseDTO,
  FitnessRoutineAuditDTO,
  FitnessRoutineDTO,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const activeContexts: PetaoContext[] = [];

function createTestContext(): PetaoContext {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petao-routine-evo-'));
  tempDirs.push(dir);
  const ctx = createPetaoApp({
    configOverrides: {
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      dbPath: path.join(dir, 'petao.db'),
      initialPassword: 'test-password',
      isProduction: false,
    },
  });
  activeContexts.push(ctx);
  return ctx;
}

async function loginCookie(ctx: PetaoContext): Promise<string> {
  const res = await ctx.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  expect(res.status).toBe(200);
  return res.headers.get('set-cookie')!.split(';')[0]!;
}

afterEach(() => {
  while (activeContexts.length > 0) {
    try {
      activeContexts.pop()!.dbCtx.sqlite.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeExercise(
  overrides: Partial<FitnessExerciseDTO> &
    Pick<FitnessExerciseDTO, 'id' | 'name' | 'muscleGroup' | 'primarySubgroups'>
): FitnessExerciseDTO {
  return {
    secondaryMuscles: [],
    secondarySubgroups: [],
    equipment: null,
    loadMode: 'weight',
    loadUnit: 'kg',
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

const baseExercises: FitnessExerciseDTO[] = [
  makeExercise({
    id: 1,
    name: 'Crunch abdominal en polea',
    muscleGroup: 'core',
    primarySubgroups: ['core_rectus'],
    equipment: 'cable',
  }),
  makeExercise({
    id: 2,
    name: 'Press inclinado con mancuernas',
    muscleGroup: 'chest',
    secondaryMuscles: ['triceps', 'shoulders'],
    primarySubgroups: ['chest_upper'],
    secondarySubgroups: ['triceps_lateral_medial', 'shoulders_front'],
    equipment: 'dumbbell',
  }),
  makeExercise({
    id: 3,
    name: 'Sentadilla trasera',
    muscleGroup: 'quads',
    secondaryMuscles: ['glutes'],
    primarySubgroups: ['quads_vasti'],
    secondarySubgroups: ['glutes_max'],
    equipment: 'barbell',
  }),
];

const baseRoutines: FitnessRoutineDTO[] = [
  {
    id: 10,
    name: 'Pierna A + Core',
    description: null,
    color: '#38bdf8',
    sortOrder: 0,
    archived: false,
    lastPerformedDateIso: null,
    workoutCount: 0,
    items: [
      {
        id: 101,
        exerciseId: 3,
        exerciseName: 'Sentadilla trasera',
        muscleGroup: 'quads',
        secondaryMuscles: ['glutes'],
        primarySubgroups: ['quads_vasti'],
        secondarySubgroups: ['glutes_max'],
        equipment: 'barbell',
        loadMode: 'weight',
        loadUnit: 'kg',
        loadOptions: [],
        sortOrder: 0,
        targetSets: 4,
        targetRepsMin: 6,
        targetRepsMax: 8,
        notes: null,
        best1RmKg: null,
        previousSession: null,
      },
      {
        id: 102,
        exerciseId: 1,
        exerciseName: 'Crunch abdominal en polea',
        muscleGroup: 'core',
        secondaryMuscles: [],
        primarySubgroups: ['core_rectus'],
        secondarySubgroups: [],
        equipment: 'cable',
        loadMode: 'weight',
        loadUnit: 'kg',
        loadOptions: [],
        sortOrder: 1,
        targetSets: 3,
        targetRepsMin: 12,
        targetRepsMax: 16,
        notes: null,
        best1RmKg: null,
        previousSession: null,
      },
    ],
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 20,
    name: 'Torso A',
    description: null,
    color: '#f472b6',
    sortOrder: 1,
    archived: false,
    lastPerformedDateIso: null,
    workoutCount: 0,
    items: [
      {
        id: 201,
        exerciseId: 2,
        exerciseName: 'Press inclinado con mancuernas',
        muscleGroup: 'chest',
        secondaryMuscles: ['triceps', 'shoulders'],
        primarySubgroups: ['chest_upper'],
        secondarySubgroups: ['triceps_lateral_medial', 'shoulders_front'],
        equipment: 'dumbbell',
        loadMode: 'weight',
        loadUnit: 'kg',
        loadOptions: [],
        sortOrder: 0,
        targetSets: 3,
        targetRepsMin: 8,
        targetRepsMax: 12,
        notes: null,
        best1RmKg: null,
        previousSession: null,
      },
    ],
    createdAt: 1,
    updatedAt: 1,
  },
];

describe('Revisión de rutinas y señales de evolución (Plan A)', () => {
  it('excluye subgrupos ignorados de cobertura, parches y alertas antagonistas', () => {
    const workouts: AuditWorkoutInput[] = [1, 5, 10, 15].map((day, idx) => ({
      id: idx + 1,
      dateIso: `2026-12-${String(day).padStart(2, '0')}`,
      routineId: null,
      routineName: 'Escalada',
      durationMinutes: 75,
      activityKind: 'indoor_climbing',
      climbingRoutesCount: 10,
      sets: [],
    }));

    const withoutIgnore = computeSubgroupAndRoutineAudit({
      anchorDateIso: '2026-12-20',
      exercises: baseExercises,
      routines: baseRoutines,
      workouts,
      preset: 'essential',
      weeklyWorkoutGoal: 4,
    });
    expect(
      withoutIgnore.evolutionSignals.some((s) => s.kind === 'climbing_antagonist_gap')
    ).toBe(true);

    const withIgnore = computeSubgroupAndRoutineAudit({
      anchorDateIso: '2026-12-20',
      exercises: baseExercises,
      routines: baseRoutines,
      workouts,
      preset: 'essential',
      weeklyWorkoutGoal: 4,
      ignoredSubgroups: [
        'calves_gastrocnemius',
        'shoulders_rotator_serratus',
        'forearms_extensors',
        'chest_mid',
        'triceps_lateral_medial',
      ],
    });

    const calf = withIgnore.subgroups.find((s) => s.subgroup === 'calves_gastrocnemius');
    expect(calf?.isIgnored).toBe(true);
    expect(calf?.auditedInPreset).toBe(false);
    expect(calf?.priorityScore).toBe(0);
    expect(
      withIgnore.patches.some((p) => p.targetSubgroup === 'calves_gastrocnemius')
    ).toBe(false);
    expect(withIgnore.totalSubgroups).toBeLessThan(withoutIgnore.totalSubgroups);
    expect(withIgnore.ignoredSubgroups).toContain('calves_gastrocnemius');
  });

  it('no infla series a 5 en baja adherencia y emite señal low_adherence_routine', () => {
    const workouts: AuditWorkoutInput[] = [
      // Solo 1 vez Pierna A + Core en 28d (frecuencia real 0.25/sem)
      {
        id: 1,
        dateIso: '2026-12-03',
        routineId: 10,
        routineName: 'Pierna A + Core',
        durationMinutes: 60,
        activityKind: 'strength',
        climbingRoutesCount: 0,
        sets: [
          {
            exerciseId: 1,
            exerciseName: 'Crunch abdominal en polea',
            muscleGroup: 'core',
            isCompleted: true,
            setType: 'normal',
            weightKg: 35,
            reps: 14,
            rir: 2,
          },
        ],
      },
      // 4 sesiones de Torso A para que strengthSessions28d >= 4
      ...[2, 7, 12, 18].map((day, idx) => ({
        id: 10 + idx,
        dateIso: `2026-12-${String(day).padStart(2, '0')}`,
        routineId: 20,
        routineName: 'Torso A',
        durationMinutes: 55,
        activityKind: 'strength' as const,
        climbingRoutesCount: 0,
        sets: [
          {
            exerciseId: 2,
            exerciseName: 'Press inclinado con mancuernas',
            muscleGroup: 'chest' as const,
            isCompleted: true,
            setType: 'normal',
            weightKg: 30 + idx * 2,
            reps: 10,
            rir: 1,
          },
        ],
      })),
    ];

    const audit = computeSubgroupAndRoutineAudit({
      anchorDateIso: '2026-12-20',
      exercises: baseExercises,
      routines: baseRoutines,
      workouts,
      preset: 'essential',
      weeklyWorkoutGoal: 4,
    });

    const crunchAdj = audit.patches.find(
      (p) => p.kind === 'adjust_sets' && p.exerciseId === 1
    );
    expect(crunchAdj).toBeUndefined();

    const lowAdh = audit.evolutionSignals.find(
      (s) => s.kind === 'low_adherence_routine' && s.routineId === 10
    );
    expect(lowAdh).toBeDefined();
    expect(lowAdh?.severity).toBe('info');
  });

  it('detecta estancamiento (4 sesiones sin mejora e1RM con RIR <= 2.5) y no salta si hay progresión', () => {
    const stagnantWorkouts: AuditWorkoutInput[] = [1, 6, 12, 18].map((day, idx) => ({
      id: idx + 1,
      dateIso: `2026-12-${String(day).padStart(2, '0')}`,
      routineId: 20,
      routineName: 'Torso A',
      durationMinutes: 55,
      activityKind: 'strength',
      climbingRoutesCount: 0,
      sets: [
        {
          exerciseId: 2,
          exerciseName: 'Press inclinado con mancuernas',
          muscleGroup: 'chest',
          isCompleted: true,
          setType: 'normal',
          weightKg: 30,
          reps: 10,
          rir: 1,
        },
      ],
    }));

    const stagnantAudit = computeSubgroupAndRoutineAudit({
      anchorDateIso: '2026-12-20',
      exercises: baseExercises,
      routines: baseRoutines,
      workouts: stagnantWorkouts,
      preset: 'essential',
    });
    expect(
      stagnantAudit.evolutionSignals.some(
        (s) => s.kind === 'exercise_plateau' && s.exerciseId === 2
      )
    ).toBe(true);

    const progressingWorkouts: AuditWorkoutInput[] = stagnantWorkouts.map((w, idx) => ({
      ...w,
      sets: w.sets.map((s) => ({ ...s, weightKg: 30 + idx * 2.5 })),
    }));
    const progressingAudit = computeSubgroupAndRoutineAudit({
      anchorDateIso: '2026-12-20',
      exercises: baseExercises,
      routines: baseRoutines,
      workouts: progressingWorkouts,
      preset: 'essential',
    });
    expect(
      progressingAudit.evolutionSignals.some((s) => s.kind === 'exercise_plateau')
    ).toBe(false);
  });

  it('detecta conflicto con molestia activa (>= 2) y sesiones demasiado largas (>= 80 min)', () => {
    const workouts: AuditWorkoutInput[] = [5, 12].map((day, idx) => ({
      id: idx + 1,
      dateIso: `2026-12-${String(day).padStart(2, '0')}`,
      routineId: 10,
      routineName: 'Pierna A + Core',
      durationMinutes: 88,
      activityKind: 'strength',
      climbingRoutesCount: 0,
      sets: [
        {
          exerciseId: 3,
          exerciseName: 'Sentadilla trasera',
          muscleGroup: 'quads',
          isCompleted: true,
          setType: 'normal',
          weightKg: 100,
          reps: 6,
          rir: 2,
        },
      ],
    }));

    const discomforts = new Map<DiscomfortZoneId, DiscomfortSeverity>([['shoulder', 2]]);
    const audit = computeSubgroupAndRoutineAudit({
      anchorDateIso: '2026-12-20',
      exercises: baseExercises,
      routines: baseRoutines,
      workouts,
      activeDiscomforts: discomforts,
      preset: 'essential',
    });

    expect(
      audit.evolutionSignals.some((s) => s.kind === 'session_too_long' && s.routineId === 10)
    ).toBe(true);
    expect(
      audit.evolutionSignals.some((s) => s.kind === 'discomfort_conflict' && s.routineId === 20)
    ).toBe(true);
  });

  it('persiste fitnessAuditIgnoredSubgroups vía PUT /api/settings y lo aplica en GET /api/fitness/routine-audit', async () => {
    const ctx = createTestContext();
    const cookie = await loginCookie(ctx);

    const putRes = await ctx.app.request('/api/settings', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
      },
      body: JSON.stringify({
        fitnessAuditIgnoredSubgroups: ['calves_gastrocnemius', 'shoulders_rotator_serratus'],
      }),
    });
    expect(putRes.status).toBe(200);
    const updated = (await putRes.json()) as { fitnessAuditIgnoredSubgroups: string[] };
    expect(updated.fitnessAuditIgnoredSubgroups).toEqual([
      'calves_gastrocnemius',
      'shoulders_rotator_serratus',
    ]);

    const auditRes = await ctx.app.request('/api/fitness/routine-audit?preset=essential', {
      headers: { Cookie: cookie },
    });
    expect(auditRes.status).toBe(200);
    const audit = (await auditRes.json()) as FitnessRoutineAuditDTO;
    expect(audit.ignoredSubgroups).toEqual([
      'calves_gastrocnemius',
      'shoulders_rotator_serratus',
    ]);
    const calf = audit.subgroups.find((s) => s.subgroup === 'calves_gastrocnemius');
    expect(calf?.isIgnored).toBe(true);
    expect(Array.isArray(audit.evolutionSignals)).toBe(true);
  });
});
