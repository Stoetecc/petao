import { z } from 'zod';
import { isValidIsoCalendarDate } from './body-metrics.js';
import {
  DAILY_TAG_CATEGORIES,
  DAILY_TAG_COLORS,
  DISCOMFORT_ZONE_IDS,
  normalizeTagSlug,
} from './checkins.js';
import { CLIMBING_COLOR_IDS, normalizeManualClimbingGrade } from './climbing.js';
import {
  HEVY_CUSTOM_EXERCISE_TYPES,
  HEVY_EQUIPMENT_CATEGORIES,
  HEVY_MUSCLE_GROUPS,
} from './hevy-constants.js';
import { MUSCLE_GROUPS, MUSCLE_SUBGROUPS, ROUTINE_AUDIT_PRESETS } from './muscle-taxonomy.js';
import type { CoachRuleMetric } from './types.js';

export { HEVY_CUSTOM_EXERCISE_TYPES, HEVY_EQUIPMENT_CATEGORIES, HEVY_MUSCLE_GROUPS };

export const biologicalSexSchema = z.enum(['male', 'female', 'other']);

const isoCalendarDateSchema = (msg = 'Formato de fecha YYYY-MM-DD inválido') =>
  z.string().refine(isValidIsoCalendarDate, msg);

/**
 * Valida URLs base HTTP/HTTPS permitidas para servicios locales/LAN o externos seguros
 * (bloqueando esquemas peligrosos, credenciales embebidas e IPs de metadatos link-local/unspecified).
 */
export function isSafeHttpBaseUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return false;
  if (
    host === '0.0.0.0' ||
    host === '::' ||
    /^169\.254\./.test(host) ||
    host.startsWith('fe80:') ||
    /^(22[4-9]|23\d)\./.test(host)
  ) {
    return false;
  }
  return true;
}

export const BANNER_WIDGET_IDS = [
  'week_goal',
  'streak',
  'volume_trend',
  'weight_trend',
  'readiness',
  'sleep_last_night',
  'last_pr',
  'neglected_muscle',
  'next_workout',
  'acwr',
  'plateau',
  'milestone',
  'last_week_recap',
  'steps_today',
  'year_summary',
  'climbing_level',
  'climbing_summary',
] as const;

export const bannerWidgetIdSchema = z.enum(BANNER_WIDGET_IDS);
export type BannerWidgetId = z.infer<typeof bannerWidgetIdSchema>;

export const routineSortBySchema = z.enum(['alphabetical', 'createdAt', 'lastPerformed']);
export type RoutineSortBy = z.infer<typeof routineSortBySchema>;

export const routineSortDirectionSchema = z.enum(['asc', 'desc']);
export type RoutineSortDirection = z.infer<typeof routineSortDirectionSchema>;

export const routineAuditPresetSchema = z.enum(ROUTINE_AUDIT_PRESETS);
export type RoutineAuditPreset = z.infer<typeof routineAuditPresetSchema>;

export const routineRecommendationModeSchema = z.enum(['free_freshness', 'fixed_sequence']);
export type RoutineRecommendationMode = z.infer<typeof routineRecommendationModeSchema>;

export const routineSequenceSkipPolicySchema = z.enum(['recover_skipped', 'advance']);
export type RoutineSequenceSkipPolicy = z.infer<typeof routineSequenceSkipPolicySchema>;

export const coachPeriodSchema = z.enum(['day', 'week', 'month']);

export const coachPresetIdSchema = z.enum([
  'assimilation',
  'sleep_autonomic',
  'strength_volume',
  'body_energy',
  'synergies',
]);

export const coachScopeSchema = z.union([z.literal('overview'), coachPresetIdSchema]);

export const coachRunKindSchema = z.enum(['report', 'pre_workout', 'post_workout']);

export const coachTrendWindowSchema = z.enum(['30d', '90d']);

export const coachAutonomicMetricSchema = z.enum(['hrv', 'rhr']);
export type CoachAutonomicMetric = z.infer<typeof coachAutonomicMetricSchema>;

export const coachLoadMetricSchema = z.enum(['loadScore', 'activeMinutes']);
export type CoachLoadMetric = z.infer<typeof coachLoadMetricSchema>;

export const appLocaleSchema = z.enum(['es', 'en']);
export const appDateFormatSchema = z.enum(['dd/mm/yyyy', 'mm/dd/yyyy']);
export const appTimeFormatSchema = z.enum(['24h', '12h']);

export const coachEnergyBarMetricSchema = z.enum(['steps', 'activeCaloriesKcal']);
export type CoachEnergyBarMetric = z.infer<typeof coachEnergyBarMetricSchema>;

export const loginSchema = z.object({
  password: z
    .string()
    .min(4, 'La contraseña debe tener al menos 4 caracteres')
    .max(128, 'La contraseña no puede superar los 128 caracteres'),
});

export const setupPasswordSchema = z.object({
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(128),
  locale: appLocaleSchema.optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z
    .string()
    .min(1)
    .max(128, 'La contraseña actual no puede superar los 128 caracteres'),
  newPassword: z.string().min(8, 'La nueva contraseña debe tener al menos 8 caracteres').max(128),
});

export const updateSettingsSchema = z.object({
  locale: appLocaleSchema.optional(),
  dateFormat: appDateFormatSchema.optional(),
  timeFormat: appTimeFormatSchema.optional(),
  healthModuleEnabled: z.boolean().optional(),
  googleHealthClientId: z.string().trim().max(300).optional(),
  googleHealthClientSecret: z.string().trim().max(300).nullable().optional(),
  googleHealthRedirectUri: z.string().trim().max(500).optional(),
  coachEnabled: z.boolean().optional(),
  coachAutoNightly: z.boolean().optional(),
  coachFallbackTime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Usa formato HH:MM')
    .optional(),
  coachEveningEnabled: z.boolean().optional(),
  coachEveningTime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Usa formato HH:MM')
    .optional(),
  ntfyEnabled: z.boolean().optional(),
  ntfyBaseUrl: z
    .string()
    .trim()
    .max(300)
    .refine((v) => v === '' || isSafeHttpBaseUrl(v), 'URL base de ntfy inválida')
    .optional(),
  ntfyTopic: z.string().trim().max(120).optional(),
  ntfyToken: z.string().trim().max(300).nullable().optional(),
  ntfyClickUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === '' || isSafeHttpBaseUrl(v), 'URL de destino ntfy inválida')
    .optional(),
  trazaMusicEnabled: z.boolean().optional(),
  trazaMusicBaseUrl: z
    .string()
    .trim()
    .max(300)
    .refine((v) => v === '' || isSafeHttpBaseUrl(v), 'URL base de Traza Music inválida')
    .optional(),
  trazaMusicToken: z.string().trim().max(300).nullable().optional(),
  hevyEnabled: z.boolean().optional(),
  hevyApiKey: z.string().trim().max(200).nullable().optional(),
  hevyAutoSyncWorkouts: z.boolean().optional(),
  cartoApiKey: z.string().trim().max(200).nullable().optional(),
  reverseGeocodeEnabled: z.boolean().optional(),
  workoutCadenceTimerEnabled: z.boolean().optional(),
  coachDiagnosticsMode: z.boolean().optional(),
  perimeterReminderEnabled: z.boolean().optional(),
  perimeterReminderIntervalDays: z.number().int().min(7).max(60).optional(),
  perimeterReminderEveTime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Usa formato HH:MM')
    .optional(),
  perimeterReminderDayTime: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Usa formato HH:MM')
    .optional(),
  perimeterReminderNextDate: isoCalendarDateSchema('Fecha objetivo inválida (YYYY-MM-DD)')
    .nullable()
    .optional(),
  llmBaseUrl: z
    .string()
    .trim()
    .max(300)
    .refine((v) => v === '' || isSafeHttpBaseUrl(v), 'URL base LLM inválida')
    .optional(),
  llmAltBaseUrl: z
    .string()
    .trim()
    .max(300)
    .refine((v) => v === '' || isSafeHttpBaseUrl(v), 'URL base LLM alternativa inválida')
    .optional(),
  llmActiveServer: z.enum(['primary', 'alt']).optional(),
  coachStrategy: z.string().trim().max(80).optional(),
  coachModelSpecialist: z.string().trim().max(160).optional(),
  coachModelSynth: z.string().trim().max(160).optional(),
  coachModelCritic: z.string().trim().max(160).optional(),
  coachModelEmbedding: z.string().trim().max(160).optional(),
  coachMaxToolRounds: z.number().int().min(2).max(10).optional(),
  coachRunHour: z.number().int().min(0).max(23).optional(),
  coachGoalSleepMinutes: z.number().int().min(180).max(840).optional(),
  coachGoalStepsWeekly: z.number().int().min(3500).max(700_000).optional(),
  coachGoalSteps: z.number().int().min(500).max(100_000).optional(),
  coachGoalWeightKg: z.number().min(20).max(300).nullable().optional(),
  profileBirthDate: z
    .string()
    .refine(isValidIsoCalendarDate, 'Fecha de nacimiento inválida (YYYY-MM-DD)')
    .nullable()
    .optional(),
  profileSex: biologicalSexSchema.nullable().optional(),
  profileHeightCm: z.number().min(80).max(250).nullable().optional(),
  fitnessBannerSlots: z
    .array(bannerWidgetIdSchema)
    .length(4, 'Debes elegir exactamente 4 widgets')
    .refine((arr) => new Set(arr).size === arr.length, 'No repitas widgets')
    .optional(),
  fitnessWeeklyWorkoutGoal: z.number().int().min(1).max(14).optional(),
  fitnessRoutineSortBy: routineSortBySchema.optional(),
  fitnessRoutineSortDirection: routineSortDirectionSchema.optional(),
  fitnessRoutineAuditPreset: routineAuditPresetSchema.optional(),
  fitnessAuditIgnoredSubgroups: z.array(z.enum(MUSCLE_SUBGROUPS)).max(31).optional(),
  fitnessRoutineRecommendationMode: routineRecommendationModeSchema.optional(),
  fitnessRoutineSequence: z
    .array(z.number().int().positive())
    .max(21)
    .refine((arr) => new Set(arr).size === arr.length, 'No repitas la misma rutina en la secuencia')
    .optional(),
  fitnessRoutineSequenceSkipPolicy: routineSequenceSkipPolicySchema.optional(),
  fitnessHeatmapYear: z.number().int().min(2000).max(2100).nullable().optional(),
  coachViewPeriod: coachPeriodSchema.optional(),
  coachViewPreset: coachPresetIdSchema.optional(),
  coachViewTrendWindow: coachTrendWindowSchema.optional(),
  coachViewAutonomicMetric: coachAutonomicMetricSchema.optional(),
  coachViewLoadMetric: coachLoadMetricSchema.optional(),
  coachViewEnergyBar: coachEnergyBarMetricSchema.optional(),
  coachViewMonthCalendarOpen: z.boolean().optional(),
});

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
  source: liveWorkoutUpdatedBySchema.optional().default('wear'),
});

export const finishLiveWorkoutSchema = z.object({
  source: liveWorkoutUpdatedBySchema.optional().default('wear'),
  perceivedDifficulty: workoutPerceivedDifficultySchema.nullable().optional(),
  draft: sharedActiveWorkoutDraftSchema.optional(),
});

export const redeemWearPairCodeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Introduce el código de 6 dígitos'),
});
