import { z } from 'zod';
import { isValidIsoCalendarDate } from '../body-metrics.js';
import { MUSCLE_SUBGROUPS, ROUTINE_AUDIT_PRESETS } from '../muscle-taxonomy.js';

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
