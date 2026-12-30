import { z } from 'zod';
import { isValidIsoCalendarDate } from '../body-metrics.js';
import {
  DAILY_TAG_CATEGORIES,
  DAILY_TAG_COLORS,
  DISCOMFORT_ZONE_IDS,
  normalizeTagSlug,
} from '../checkins.js';
import {
  HEVY_CUSTOM_EXERCISE_TYPES,
  HEVY_EQUIPMENT_CATEGORIES,
  HEVY_MUSCLE_GROUPS,
} from '../hevy-constants.js';
import type { CoachRuleMetric } from '../types.js';
import {
  coachPeriodSchema,
  coachScopeSchema,
  isSafeHttpBaseUrl,
} from './common-settings.js';
import { exerciseEquipmentSchema } from './fitness.js';

export { HEVY_CUSTOM_EXERCISE_TYPES, HEVY_EQUIPMENT_CATEGORIES, HEVY_MUSCLE_GROUPS };

const isoCalendarDateSchema = (msg = 'Formato de fecha YYYY-MM-DD inválido') =>
  z.string().refine(isValidIsoCalendarDate, msg);

export const exchangeGoogleHealthCodeSchema = z.object({
  codeOrUrl: z.string().trim().min(1, 'Introduce el código o la URL redirigida').max(4000),
});

export const testNtfySchema = z
  .object({
    ntfyBaseUrl: z.string().trim().max(300).optional(),
    ntfyTopic: z.string().trim().max(120).optional(),
    ntfyToken: z.string().trim().max(300).nullable().optional(),
    ntfyClickUrl: z.string().trim().max(500).optional(),
    kind: z.enum(['coach', 'perimeter_eve', 'perimeter_day']).optional(),
  })
  .optional();

export const testTrazaMusicSchema = z
  .object({
    trazaMusicBaseUrl: z.string().trim().max(300).optional(),
    trazaMusicToken: z.string().trim().max(300).nullable().optional(),
  })
  .optional();

export const testHevySchema = z
  .object({
    hevyApiKey: z.string().trim().max(200).nullable().optional(),
  })
  .optional();

export const hevyEquipmentKeySchema = z.union([exerciseEquipmentSchema, z.literal('')]);

export const upsertHevyMappingsSchema = z.object({
  items: z
    .array(
      z.object({
        exerciseId: z.number().int().positive(),
        equipmentKey: hevyEquipmentKeySchema.default(''),
        hevyTemplateId: z.string().trim().min(1).max(80),
      })
    )
    .min(1)
    .max(200),
});

export const deleteHevyMappingSchema = z.object({
  exerciseId: z.number().int().positive(),
  equipmentKey: hevyEquipmentKeySchema.default(''),
});

export const createHevyCustomExerciseSchema = z.object({
  exerciseId: z.number().int().positive(),
  equipmentKey: hevyEquipmentKeySchema.default(''),
  title: z.string().trim().min(1, 'El título es obligatorio').max(120),
  exerciseType: z.enum(HEVY_CUSTOM_EXERCISE_TYPES),
  equipmentCategory: z.enum(HEVY_EQUIPMENT_CATEGORIES),
  muscleGroup: z.enum(HEVY_MUSCLE_GROUPS),
  otherMuscles: z.array(z.enum(HEVY_MUSCLE_GROUPS)).max(8).optional().default([]),
});

export const triggerGoogleHealthSyncSchema = z.object({
  days: z.number().int().min(1).max(3650).optional().default(14),
  mode: z.enum(['incremental', 'since_last', 'full']).optional().default('incremental'),
  startDateIso: isoCalendarDateSchema().optional(),
});

export const healthDayEntrySchema = z
  .object({
    dateIso: isoCalendarDateSchema().optional(),
    steps: z.number().int().min(0).max(200_000).optional().nullable(),
    distanceMeters: z.number().min(0).max(500_000).optional().nullable(),
    activeCaloriesKcal: z.number().int().min(0).max(30_000).optional().nullable(),
    totalCaloriesKcal: z.number().int().min(0).max(30_000).optional().nullable(),
    activeMinutes: z.number().int().min(0).max(1440).optional().nullable(),
    sleepMinutes: z.number().int().min(0).max(1440).optional().nullable(),
    sleepDeepMinutes: z.number().int().min(0).max(1440).optional().nullable(),
    sleepRemMinutes: z.number().int().min(0).max(1440).optional().nullable(),
    sleepLightMinutes: z.number().int().min(0).max(1440).optional().nullable(),
    sleepAwakeMinutes: z.number().int().min(0).max(1440).optional().nullable(),
    sleepStartAt: z.string().trim().max(40).optional().nullable(),
    sleepEndAt: z.string().trim().max(40).optional().nullable(),
    sleepSessions: z.number().int().min(0).max(20).optional().nullable(),
    restingHrBpm: z.number().int().min(20).max(220).optional().nullable(),
    hrvMs: z.number().min(1).max(400).optional().nullable(),
    spo2AvgPct: z.number().min(50).max(100).optional().nullable(),
    respiratoryRateBrpm: z.number().min(4).max(60).optional().nullable(),
    skinTempDeviationC: z.number().min(-10).max(10).optional().nullable(),
    weightKg: z.number().min(20).max(400).optional().nullable(),
    bodyFatPct: z.number().min(1).max(75).optional().nullable(),
  })
  .refine(
    (v) =>
      v.steps != null ||
      v.distanceMeters != null ||
      v.activeCaloriesKcal != null ||
      v.totalCaloriesKcal != null ||
      v.activeMinutes != null ||
      v.sleepMinutes != null ||
      v.sleepDeepMinutes != null ||
      v.sleepRemMinutes != null ||
      v.sleepLightMinutes != null ||
      v.sleepAwakeMinutes != null ||
      v.restingHrBpm != null ||
      v.hrvMs != null ||
      v.spo2AvgPct != null ||
      v.respiratoryRateBrpm != null ||
      v.skinTempDeviationC != null ||
      v.weightKg != null ||
      v.bodyFatPct != null,
    'Introduce al menos un dato de salud'
  );

export const healthWebhookPayloadSchema = z.union([
  z
    .object({
      days: z.array(healthDayEntrySchema).max(366).optional(),
      bodyMetrics: z
        .array(
          z.object({
            dateIso: isoCalendarDateSchema(),
            weightKg: z.number().min(20).max(400).optional().nullable(),
            bodyFatPct: z.number().min(1).max(75).optional().nullable(),
            muscleMassKg: z.number().min(10).max(200).optional().nullable(),
          })
        )
        .max(366)
        .optional(),
    })
    .refine(
      (v) => (v.days && v.days.length > 0) || (v.bodyMetrics && v.bodyMetrics.length > 0),
      'Envía al menos un elemento en days o bodyMetrics'
    ),
  healthDayEntrySchema,
]);

export const generateCoachSchema = z.object({
  period: coachPeriodSchema,
  rangeStart: isoCalendarDateSchema('Formato YYYY-MM-DD inválido').optional(),
  scope: coachScopeSchema.optional(),
  inputMode: z.enum(['digest', 'full']).optional(),
  strategy: z.string().trim().min(1).max(80).optional(),
  models: z
    .object({
      specialist: z.string().trim().min(1).max(160).optional(),
      synth: z.string().trim().min(1).max(160).optional(),
      critic: z.string().trim().min(1).max(160).optional(),
    })
    .optional(),
  server: z.enum(['primary', 'alt']).optional(),
  llmBaseUrl: z
    .string()
    .trim()
    .max(300)
    .refine((v) => v === '' || isSafeHttpBaseUrl(v), 'URL base LLM inválida')
    .optional(),
  force: z.boolean().optional(),
});

export const rateCoachRunSchema = z.object({
  rating: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  note: z.string().trim().max(1000).optional(),
});

export const externalCoachTextSchema = z.object({
  text: z.string().max(20_000),
});

export const updateCoachHypothesisSchema = z.object({
  status: z.enum(['open', 'confirmed', 'refuted', 'expired']),
  evidence: z.string().trim().max(1000).optional(),
});

export const COACH_RULE_STATIC_METRICS = [
  'steps',
  'activeMinutes',
  'activeCaloriesKcal',
  'sleepMinutes',
  'sleepDeepMinutes',
  'sleepDeepPct',
  'sleepDebt7dMinutes',
  'bedtimeShifted',
  'restingHrBpm',
  'hrvMs',
  'readinessScore',
  'acwr',
  'trainingLoad',
  'effectiveSets',
  'climbingMinutes',
  'workoutStartHour',
  'workoutAvgRir',
  'workoutPrCount',
  'cardiacEfficiency',
  'intraSetRepDropPct',
  'intraSetRirDrop',
  'hasLoadWorkout',
  'hasPreWorkout',
  'hasAfternoonPreWorkout',
  'hasClimbing',
  'hasPullWorkout',
  'perceivedEnergy',
  'perceivedStress',
  'maxDiscomfortSeverity',
  'preSleepListeningMin',
  'preSleepMusicBpm',
  'preSleepMusicEnergy',
  'preSleepMusicArousal',
  'preSleepMusicLufs',
  'preSleepCalmShare',
  'preSleepSilenceBeforeMin',
  'workoutMusicBpm',
  'workoutMusicEnergy',
] as const;

export const coachRuleTagMetricSchema = z.custom<`tag:${string}`>(
  (v) => typeof v === 'string' && /^tag:[a-z0-9_]{1,36}$/.test(v),
  'Métrica de etiqueta inválida (usa formato tag:<slug>)'
);

export const coachRuleMetricSchema: z.ZodType<CoachRuleMetric> = z.union([
  z.enum(COACH_RULE_STATIC_METRICS),
  coachRuleTagMetricSchema,
]);

export const coachRulePredicateSchema = z.object({
  metric: coachRuleMetricSchema,
  op: z.enum(['>', '>=', '<', '<=', 'eq']),
  ref: z.enum(['value', 'median', 'goal', 'median_plus', 'median_minus', 'goal_minus']),
  value: z.number().finite(),
});

export const coachHypothesisRuleSchema = z.object({
  condition: coachRulePredicateSchema,
  conditionWindowDays: z.union([z.literal(1), z.literal(2)]).optional(),
  filter: coachRulePredicateSchema.optional(),
  outcome: z.object({
    metric: coachRuleMetricSchema,
    lagDays: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
    expectedDirection: z.enum(['up', 'down']),
  }),
  minSamplesPerGroup: z.number().int().min(3).max(30).optional(),
});

export const coachPlaybookStatusSchema = z.enum(['active', 'observing', 'drifted', 'archived']);

export const updatePlaybookStatusSchema = z.object({
  status: coachPlaybookStatusSchema,
  driftNote: z.string().trim().max(500).optional().nullable(),
});

export const generatePreWorkoutSchema = z.object({
  routineId: z.number().int().positive().optional().nullable(),
  sessionKind: z.enum(['strength', 'indoor_climbing']).optional(),
  forceRefresh: z.boolean().optional(),
});

export const generatePostWorkoutSchema = z.object({
  forceRefresh: z.boolean().optional(),
});

export const createCoachChatThreadSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  contextPeriod: coachPeriodSchema.optional().nullable(),
  contextRangeStart: isoCalendarDateSchema('Formato YYYY-MM-DD inválido')
    .optional()
    .nullable(),
});

export const sendCoachChatMessageSchema = z.object({
  content: z.string().trim().min(1, 'El mensaje no puede estar vacío').max(4000),
});

export const discomfortZoneIdSchema = z.enum(DISCOMFORT_ZONE_IDS);
export const discomfortSeveritySchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export const dailyTagCategorySchema = z.enum(DAILY_TAG_CATEGORIES);
export const dailyTagColorSchema = z.enum(DAILY_TAG_COLORS);

export const upsertDailyCheckinSchema = z.object({
  energyScore: z.number().int().min(1).max(5).nullable().optional(),
  stressScore: z.number().int().min(1).max(5).nullable().optional(),
  tags: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(40)
        .transform((s) => normalizeTagSlug(s))
        .refine((s) => s.length >= 1, 'Etiqueta inválida')
    )
    .max(40)
    .optional(),
  discomforts: z.partialRecord(discomfortZoneIdSchema, discomfortSeveritySchema).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const createDailyTagSchema = z.object({
  label: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres').max(32),
  category: dailyTagCategorySchema.optional().default('custom'),
  color: dailyTagColorSchema.optional().default('zinc'),
});

export const updateDailyTagSchema = z.object({
  label: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres').max(32).optional(),
  category: dailyTagCategorySchema.optional(),
  color: dailyTagColorSchema.optional(),
  archived: z.boolean().optional(),
});
