import { z } from 'zod';
import { isValidIsoCalendarDate } from '../body-metrics.js';
import {
  climbingColorIdSchema,
  exerciseEquipmentSchema,
  workoutPerceivedDifficultySchema,
  workoutSessionKindSchema,
  workoutSetTypeSchema,
} from './fitness.js';

const isoCalendarDateSchema = (msg = 'Formato de fecha YYYY-MM-DD inválido') =>
  z.string().refine(isValidIsoCalendarDate, msg);

// ==========================================
// Live Workout Sync & Wear OS Pairing
// ==========================================

export const liveWorkoutUpdatedBySchema = z.enum(['web', 'wear']);

const draftSuggestedTargetSchema = z.object({
  recommendedWeightKg: z.number().min(0).max(2000).nullable(),
  recommendedReps: z.number().min(0).max(5000).nullable(),
  recommendedRir: z.number().min(0).max(10).nullable(),
  progressionAction: z.enum(['push', 'hold', 'deload', 'new']),
  rationale: z.string().max(1000),
  lastEquipment: exerciseEquipmentSchema.nullable().optional(),
});

const draftSetRowSchema = z.object({
  uid: z.string().min(1).max(120),
  setType: workoutSetTypeSchema,
  weightInput: z.string().max(32),
  loadLabel: z
    .string()
    .max(32)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  repsInput: z.string().max(32),
  rirInput: z.string().max(16),
  isCompleted: z.boolean(),
  completedAt: z.number().int().positive().nullable().optional(),
  dirtyByUser: z
    .boolean()
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  updatedAtMs: z
    .number()
    .nonnegative()
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
});

const draftExerciseBlockSchema = z.object({
  uid: z
    .string()
    .min(1)
    .max(120)
    .nullish()
    .transform((v) => v ?? undefined),
  exerciseId: z.number().int().positive(),
  equipment: exerciseEquipmentSchema
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  targetHint: z
    .string()
    .max(240)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  defaultReps: z
    .number()
    .min(0)
    .max(5000)
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  routineItemNotes: z.string().max(500).nullable().optional(),
  blockNote: z
    .string()
    .max(400)
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  suggestedTarget: draftSuggestedTargetSchema.nullable().optional(),
  sets: z.array(draftSetRowSchema).max(50),
  updatedAtMs: z
    .number()
    .nonnegative()
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
});

const draftClimbingRouteSchema = z.object({
  uid: z.string().min(1).max(120),
  colors: z.array(climbingColorIdSchema).max(3),
  manualGradeInput: z.string().max(24),
  attempts: z.number().int().min(1).max(100),
  isCompleted: z.boolean(),
  completedAt: z.number().int().positive().nullable().optional(),
  notes: z.string().max(240),
  updatedAtMs: z
    .number()
    .nonnegative()
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
});

const draftClimbingPlanSchema = z.object({
  progressionAction: z.enum(['push', 'hold', 'deload', 'new']),
  recommendedMinRoutes: z.number().int().min(0).max(200),
  recommendedMaxRoutes: z.number().int().min(0).max(200),
  warmupColors: z.array(climbingColorIdSchema).max(7),
  workingColors: z.array(climbingColorIdSchema).max(7),
  projectColors: z.array(climbingColorIdSchema).max(7),
  recommendedMaxAttempts: z.number().int().min(1).max(100),
  climbingMusclesFreshnessPct: z.number().min(0).max(100),
  targetSummary: z.string().max(300),
  guidance: z.string().max(1000),
});

const draftTacticalBriefingSchema = z.object({
  trafficLight: z.enum(['green', 'amber', 'red']),
  trafficReason: z.string().max(500),
  llmAdvice: z
    .object({
      headline: z.string().max(300),
      strategySummary: z.string().max(2000),
      warnings: z.array(z.string().max(500)).max(10),
      adjustments: z.array(z.string().max(500)).max(10),
    })
    .nullable(),
});

export const sharedActiveWorkoutDraftSchema = z.object({
  clientRequestId: z
    .string()
    .trim()
    .min(8)
    .max(120)
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  sessionKind: workoutSessionKindSchema
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  editingWorkoutId: z.number().int().positive().nullable().optional(),
  routineId: z.number().int().positive().nullable(),
  name: z.string().max(140),
  dateIso: isoCalendarDateSchema(),
  startedAt: z.number().int().positive(),
  frozenFinishedAt: z.number().int().positive().nullable().optional(),
  frozenDurationMinutes: z.number().int().min(0).max(1440).nullable().optional(),
  manualDurationInput: z
    .string()
    .max(16)
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  notes: z.string().max(2000),
  perceivedDifficulty: workoutPerceivedDifficultySchema.nullable().optional(),
  alreadySyncedToHevy: z
    .boolean()
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  preWorkout: z.boolean(),
  isDeload: z
    .boolean()
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  preDeloadSetsByBlockUid: z
    .record(
      z.string().max(120),
      z.object({
        targetHint: z.string().max(240).nullable(),
        sets: z.array(draftSetRowSchema).max(50),
      })
    )
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  recordItemTimestamps: z
    .boolean()
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  restAlertSec: z.number().int().min(0).max(900).nullable().optional(),
  blocks: z.array(draftExerciseBlockSchema).max(50),
  climbingRoutes: z
    .array(draftClimbingRouteSchema)
    .max(200)
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  climbingPlan: draftClimbingPlanSchema.nullable().optional(),
  tacticalBriefing: draftTacticalBriefingSchema.nullable().optional(),
  metaUpdatedAtMs: z
    .number()
    .nonnegative()
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  structureUpdatedAtMs: z
    .number()
    .nonnegative()
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
  deletedItemUids: z
    .array(z.string().max(120))
    .max(300)
    .nullish()
    .transform((v) => (v === null ? undefined : v)),
});

export const putLiveWorkoutSchema = z.object({
  baseRevision: z.number().int().min(0).optional().default(0),
  source: liveWorkoutUpdatedBySchema.optional().default('web'),
  forceReplace: z.boolean().optional().default(false),
  expectedClientRequestId: z.string().min(1).max(120).nullable().optional(),
  draft: sharedActiveWorkoutDraftSchema.nullable().optional().default(null),
});

export const startLiveWorkoutSchema = z.object({
  sessionKind: workoutSessionKindSchema.optional().default('strength'),
  routineId: z.number().int().positive().nullable().optional(),
  isDeload: z.boolean().optional().default(false),
  source: liveWorkoutUpdatedBySchema.optional().default('wear'),
});

export const finishLiveWorkoutSchema = z.object({
  source: liveWorkoutUpdatedBySchema.optional().default('wear'),
  perceivedDifficulty: workoutPerceivedDifficultySchema.nullable().optional(),
  draft: sharedActiveWorkoutDraftSchema.nullish().transform((v) => v ?? undefined),
});

export const redeemWearPairCodeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Introduce el código de 6 dígitos'),
});
