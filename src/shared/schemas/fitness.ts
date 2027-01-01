import { z } from 'zod';
import { isValidIsoCalendarDate } from '../body-metrics.js';
import { CLIMBING_COLOR_IDS, normalizeManualClimbingGrade } from '../climbing.js';
import { MUSCLE_GROUPS, MUSCLE_SUBGROUPS } from '../muscle-taxonomy.js';

const isoCalendarDateSchema = (msg = 'Formato de fecha YYYY-MM-DD inválido') =>
  z.string().refine(isValidIsoCalendarDate, msg);

export const muscleGroupSchema = z.enum(MUSCLE_GROUPS);

export const muscleSubgroupSchema = z.enum(MUSCLE_SUBGROUPS);

export const exerciseEquipmentSchema = z.enum([
  'barbell',
  'dumbbell',
  'machine',
  'cable',
  'bodyweight',
  'kettlebell',
  'band',
  'cardio',
  'other',
]);

export const exerciseLoadModeSchema = z.enum([
  'weight',
  'assisted',
  'bodyweight',
  'options',
  'custom_number',
]);

export const workoutSetTypeSchema = z.enum(['warmup', 'normal', 'dropset', 'failure']);
export const workoutPerceivedDifficultySchema = z.enum(['easy', 'just_right', 'hard', 'max_effort']);
export const bodyMetricSourceSchema = z.enum([
  'manual',
  'google_health',
  'health_connect',
  'fitbit',
  'home_assistant',
]);

export const createExerciseSchema = z.object({
  name: z.string().trim().min(1, 'El nombre del ejercicio es obligatorio').max(120),
  muscleGroup: muscleGroupSchema.default('other'),
  secondaryMuscles: z.array(muscleGroupSchema).max(8).optional().default([]),
  primarySubgroups: z.array(muscleSubgroupSchema).max(6).optional(),
  secondarySubgroups: z.array(muscleSubgroupSchema).max(10).optional(),
  equipment: exerciseEquipmentSchema.nullable().optional().default(null),
  loadMode: exerciseLoadModeSchema.optional().default('weight'),
  loadUnit: z.string().trim().max(24).optional().nullable(),
  loadOptions: z.array(z.string().trim().min(1).max(32)).max(12).optional().default([]),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const updateExerciseSchema = z.object({
  name: z.string().trim().min(1, 'El nombre del ejercicio es obligatorio').max(120).optional(),
  muscleGroup: muscleGroupSchema.optional(),
  secondaryMuscles: z.array(muscleGroupSchema).max(8).optional(),
  primarySubgroups: z.array(muscleSubgroupSchema).max(6).optional(),
  secondarySubgroups: z.array(muscleSubgroupSchema).max(10).optional(),
  equipment: exerciseEquipmentSchema.nullable().optional(),
  loadMode: exerciseLoadModeSchema.optional(),
  loadUnit: z.string().trim().max(24).optional().nullable(),
  loadOptions: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
  archived: z.boolean().optional(),
});

export const createExercisesFromLibrarySchema = z.object({
  slugs: z.array(z.string().trim().min(1).max(80)).min(1, 'Indica al menos un ejercicio').max(200),
});

export const applyRoutinePatchSchema = z
  .object({
    kind: z.enum(['add', 'swap', 'adjust_sets']),
    exerciseId: z.number().int().positive().nullable().optional(),
    librarySlug: z.string().trim().min(1).max(80).nullable().optional(),
    replaceRoutineItemId: z.number().int().positive().nullable().optional(),
    targetSets: z.number().int().min(1).max(20).optional(),
    targetRepsMin: z.number().int().min(1).max(200).optional(),
    targetRepsMax: z.number().int().min(1).max(200).nullable().optional(),
    notes: z.string().trim().max(240).nullable().optional(),
  })
  .refine(
    (v) => v.kind === 'adjust_sets' || v.exerciseId != null || Boolean(v.librarySlug),
    'Indica un exerciseId o librarySlug para añadir/sustituir'
  )
  .refine(
    (v) => v.kind === 'add' || v.replaceRoutineItemId != null,
    'Indica replaceRoutineItemId para sustituir o ajustar series'
  )
  .refine(
    (v) =>
      v.targetRepsMin == null ||
      v.targetRepsMax == null ||
      v.targetRepsMax >= v.targetRepsMin,
    'targetRepsMax debe ser mayor o igual que targetRepsMin'
  );

export const routineAdvisorRequestSchema = z.object({
  userGoal: z.string().trim().max(500).optional(),
  server: z.enum(['primary', 'alt']).optional(),
  model: z.string().trim().min(1).max(160).optional(),
});

export const routineItemInputSchema = z.object({
  exerciseId: z.number().int().positive(),
  targetSets: z.number().int().min(1).max(30).default(3),
  targetRepsMin: z.number().int().min(1).max(500).default(8),
  targetRepsMax: z.number().int().min(1).max(500).optional().nullable(),
  notes: z.string().trim().max(240).optional().nullable(),
});

export const createRoutineSchema = z.object({
  name: z.string().trim().min(1, 'El nombre de la rutina es obligatorio').max(120),
  description: z.string().trim().max(500).optional().nullable(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#10b981'),
  items: z.array(routineItemInputSchema).max(40).default([]),
});

export const updateRoutineSchema = z.object({
  name: z.string().trim().min(1, 'El nombre de la rutina es obligatorio').max(120).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  items: z.array(routineItemInputSchema).max(40).optional(),
  archived: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

export const workoutSetInputSchema = z.object({
  exerciseId: z.number().int().positive(),
  equipment: exerciseEquipmentSchema.nullable().optional(),
  setNumber: z.number().int().min(1).max(100).optional(),
  setType: workoutSetTypeSchema.default('normal'),
  weightKg: z.number().min(0).max(2000).default(0),
  loadLabel: z.string().trim().max(32).optional().nullable(),
  reps: z
    .number()
    .min(0)
    .max(5000)
    .refine(
      (v) => Math.abs(v * 2 - Math.round(v * 2)) < 1e-9,
      'Las repeticiones deben ir en pasos de 0,5'
    )
    .default(0),
  rir: z.number().min(0).max(10).optional().nullable(),
  isCompleted: z.boolean().default(true),
  completedAt: z.number().int().positive().optional().nullable(),
  blockNote: z.string().trim().max(400).optional().nullable(),
});

export const climbingColorIdSchema = z.enum(CLIMBING_COLOR_IDS);

export const climbingRouteInputSchema = z
  .object({
    routeNumber: z.number().int().min(1).max(200).optional(),
    colors: z
      .array(climbingColorIdSchema)
      .max(3)
      .refine((arr) => new Set(arr).size === arr.length, 'No repitas colores en la misma ruta')
      .optional()
      .default([]),
    manualGrade: z.string().trim().max(16).optional().nullable(),
    attempts: z.number().int().min(1).max(100).optional().default(1),
    isCompleted: z.boolean().optional().default(true),
    completedAt: z.number().int().positive().optional().nullable(),
    notes: z.string().trim().max(120).optional().nullable(),
  })
  .refine(
    (v) => {
      if (v.manualGrade && v.manualGrade.trim().length > 0) {
        return normalizeManualClimbingGrade(v.manualGrade) !== null;
      }
      return v.colors.length > 0;
    },
    'Indica al menos un color de nivel o un grado válido (ej. IV, V+, 6A, 6B+, 7A)'
  );

export const workoutSessionKindSchema = z.enum(['strength', 'indoor_climbing']);

export const createWorkoutSchema = z
  .object({
    sessionKind: workoutSessionKindSchema.optional(),
    routineId: z.number().int().positive().optional().nullable(),
    clientRequestId: z.string().trim().min(8).max(120).optional().nullable(),
    name: z.string().trim().min(1, 'El nombre de la sesión es obligatorio').max(140),
    dateIso: isoCalendarDateSchema().optional(),
    startedAt: z.number().int().positive().optional(),
    finishedAt: z.number().int().positive().optional().nullable(),
    durationMinutes: z.number().int().min(0).max(1440).optional(),
    notes: z.string().trim().max(2000).optional().nullable(),
    perceivedDifficulty: workoutPerceivedDifficultySchema.optional().nullable(),
    preWorkout: z.boolean().optional().default(false),
    isDeload: z.boolean().optional().default(false),
    sets: z.array(workoutSetInputSchema).max(300).optional().default([]),
    climbingRoutes: z.array(climbingRouteInputSchema).max(200).optional().default([]),
  })
  .refine(
    (v) => {
      const isClimbing =
        v.sessionKind === 'indoor_climbing' ||
        (v.climbingRoutes.length > 0 && v.sets.length === 0);
      return isClimbing ? v.climbingRoutes.length >= 1 : v.sets.length >= 1;
    },
    {
      message: 'Registra al menos una serie o una ruta de escalada',
      path: ['sets'],
    }
  );

export const updateWorkoutSchema = z.object({
  sessionKind: workoutSessionKindSchema.optional(),
  routineId: z.number().int().positive().optional().nullable(),
  name: z.string().trim().min(1).max(140).optional(),
  dateIso: isoCalendarDateSchema().optional(),
  startedAt: z.number().int().positive().optional(),
  finishedAt: z.number().int().positive().optional().nullable(),
  durationMinutes: z.number().int().min(0).max(1440).optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  perceivedDifficulty: workoutPerceivedDifficultySchema.optional().nullable(),
  preWorkout: z.boolean().optional(),
  isDeload: z.boolean().optional(),
  sets: z.array(workoutSetInputSchema).min(1).max(300).optional(),
  climbingRoutes: z.array(climbingRouteInputSchema).min(1).max(200).optional(),
});

export const upsertBodyMetricSchema = z
  .object({
    dateIso: isoCalendarDateSchema().optional(),
    source: bodyMetricSourceSchema.default('manual'),
    weightKg: z.number().min(20).max(400).optional().nullable(),
    bodyFatPct: z.number().min(1).max(75).optional().nullable(),
    muscleMassKg: z.number().min(10).max(200).optional().nullable(),
    waistCm: z.number().min(30).max(250).optional().nullable(),
    chestCm: z.number().min(30).max(250).optional().nullable(),
    hipCm: z.number().min(30).max(250).optional().nullable(),
    armCm: z.number().min(10).max(120).optional().nullable(),
    thighCm: z.number().min(20).max(150).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .refine(
    (v) =>
      v.weightKg != null ||
      v.bodyFatPct != null ||
      v.muscleMassKg != null ||
      v.waistCm != null ||
      v.chestCm != null ||
      v.hipCm != null ||
      v.armCm != null ||
      v.thighCm != null,
    'Introduce al menos una métrica corporal (peso, grasa o perímetro)'
  );
