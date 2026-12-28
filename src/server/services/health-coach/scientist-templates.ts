import {
  AFTERNOON_STIMULANT_TAG_SLUGS,
  BEDTIME_SENSITIVE_TAG_SLUGS,
  DEFAULT_TAG_BY_SLUG,
  POSITIVE_RECOVERY_TAG_SLUGS,
} from '../../../shared/checkins.js';
import type {
  CoachHypothesisRuleDTO,
  CoachRuleMetric,
} from '../../../shared/types.js';
import type { DayFeatureVector } from '../analytics/correlations.js';

export interface DiscoveryTemplate {
  family: string;
  domain: string;
  title: string;
  text: string;
  metrics: string[];
  rule: CoachHypothesisRuleDTO;
}

export const DISCOVERY_CANDIDATE_TEMPLATES: DiscoveryTemplate[] = [
  {
    family: 'sleep_short_hrv',
    domain: 'sleep_autonomic',
    title: 'Déficit agudo de sueño reduce HRV',
    text: 'Dormir más de 60 min por debajo del objetivo reduce la HRV al despertar.',
    metrics: ['sleepMinutes', 'hrvMs'],
    rule: {
      condition: { metric: 'sleepMinutes', op: '<', ref: 'goal_minus', value: 60 },
      outcome: { metric: 'hrvMs', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'sleep_short_hrv',
    domain: 'sleep_autonomic',
    title: 'Déficit agudo de sueño reduce HRV al día siguiente',
    text: 'Dormir más de 60 min por debajo del objetivo reduce la HRV del día siguiente.',
    metrics: ['sleepMinutes', 'hrvMs'],
    rule: {
      condition: { metric: 'sleepMinutes', op: '<', ref: 'goal_minus', value: 60 },
      outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'sleep_short_rhr',
    domain: 'sleep_autonomic',
    title: 'Déficit agudo de sueño eleva FC reposo',
    text: 'Dormir más de 60 min por debajo del objetivo eleva la FC en reposo al despertar.',
    metrics: ['sleepMinutes', 'restingHrBpm'],
    rule: {
      condition: { metric: 'sleepMinutes', op: '<', ref: 'goal_minus', value: 60 },
      outcome: { metric: 'restingHrBpm', lagDays: 0, expectedDirection: 'up' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'sleep_short_rhr',
    domain: 'sleep_autonomic',
    title: 'Déficit agudo de sueño eleva FC reposo (+1d)',
    text: 'Dormir más de 60 min por debajo del objetivo eleva la FC en reposo al día siguiente.',
    metrics: ['sleepMinutes', 'restingHrBpm'],
    rule: {
      condition: { metric: 'sleepMinutes', op: '<', ref: 'goal_minus', value: 60 },
      outcome: { metric: 'restingHrBpm', lagDays: 1, expectedDirection: 'up' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'bedtime_late_sleep',
    domain: 'sleep_autonomic',
    title: 'Acostarse tarde recorta el sueño total',
    text: 'Acostarse más de 30 min después de tu mediana reduce la duración total del sueño.',
    metrics: ['bedtimeShifted', 'sleepMinutes'],
    rule: {
      condition: { metric: 'bedtimeShifted', op: '>', ref: 'median_plus', value: 30 },
      outcome: { metric: 'sleepMinutes', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'bedtime_late_hrv',
    domain: 'sleep_autonomic',
    title: 'Acostarse tarde deprime la HRV',
    text: 'Acostarse más de 30 min después de tu mediana reduce la HRV al despertar.',
    metrics: ['bedtimeShifted', 'hrvMs'],
    rule: {
      condition: { metric: 'bedtimeShifted', op: '>', ref: 'median_plus', value: 30 },
      outcome: { metric: 'hrvMs', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'bedtime_late_rhr',
    domain: 'sleep_autonomic',
    title: 'Acostarse tarde eleva la FC reposo',
    text: 'Acostarse más de 30 min después de tu mediana eleva la FC en reposo.',
    metrics: ['bedtimeShifted', 'restingHrBpm'],
    rule: {
      condition: { metric: 'bedtimeShifted', op: '>', ref: 'median_plus', value: 30 },
      outcome: { metric: 'restingHrBpm', lagDays: 0, expectedDirection: 'up' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'sleep_debt_hrv',
    domain: 'sleep_autonomic',
    title: 'Deuda de sueño 7d alta reduce HRV',
    text: 'Acumular al menos 180 min de deuda de sueño en 7 días se asocia con menor HRV.',
    metrics: ['sleepDebt7dMinutes', 'hrvMs'],
    rule: {
      condition: { metric: 'sleepDebt7dMinutes', op: '>=', ref: 'value', value: 180 },
      outcome: { metric: 'hrvMs', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'sleep_debt_rhr',
    domain: 'sleep_autonomic',
    title: 'Deuda de sueño 7d alta eleva FC reposo',
    text: 'Acumular al menos 180 min de deuda de sueño en 7 días eleva la FC en reposo.',
    metrics: ['sleepDebt7dMinutes', 'restingHrBpm'],
    rule: {
      condition: { metric: 'sleepDebt7dMinutes', op: '>=', ref: 'value', value: 180 },
      outcome: { metric: 'restingHrBpm', lagDays: 0, expectedDirection: 'up' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'sleep_debt_readiness',
    domain: 'sleep_autonomic',
    title: 'Deuda de sueño 7d reduce Readiness (+1d)',
    text: 'Acumular al menos 180 min de deuda de sueño en 7 días reduce tu Readiness al día siguiente.',
    metrics: ['sleepDebt7dMinutes', 'readinessScore'],
    rule: {
      condition: { metric: 'sleepDebt7dMinutes', op: '>=', ref: 'value', value: 180 },
      outcome: { metric: 'readinessScore', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'sleep_debt_readiness',
    domain: 'sleep_autonomic',
    title: 'Deuda de sueño 7d reduce Readiness (+2d)',
    text: 'Acumular al menos 180 min de deuda de sueño en 7 días reduce tu Readiness a las 48 h.',
    metrics: ['sleepDebt7dMinutes', 'readinessScore'],
    rule: {
      condition: { metric: 'sleepDebt7dMinutes', op: '>=', ref: 'value', value: 180 },
      outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'sleep_goal_readiness_rebound',
    domain: 'sleep_autonomic',
    title: 'Cumplir objetivo de sueño eleva Readiness (+1d)',
    text: 'Dormir al menos tu objetivo diario mejora tu Readiness al día siguiente.',
    metrics: ['sleepMinutes', 'readinessScore'],
    rule: {
      condition: { metric: 'sleepMinutes', op: '>=', ref: 'goal', value: 0 },
      outcome: { metric: 'readinessScore', lagDays: 1, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'sleep_goal_readiness_rebound',
    domain: 'sleep_autonomic',
    title: 'Cumplir objetivo de sueño eleva Readiness (+2d)',
    text: 'Dormir al menos tu objetivo diario se asocia con mayor Readiness a las 48 h.',
    metrics: ['sleepMinutes', 'readinessScore'],
    rule: {
      condition: { metric: 'sleepMinutes', op: '>=', ref: 'goal', value: 0 },
      outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'deep_sleep_rhr',
    domain: 'sleep_autonomic',
    title: 'Bajo % de sueño profundo eleva FC reposo',
    text: 'Las noches con % de sueño profundo por debajo de tu mediana cursan con FC reposo más alta.',
    metrics: ['sleepDeepPct', 'restingHrBpm'],
    rule: {
      condition: { metric: 'sleepDeepPct', op: '<', ref: 'median', value: 0 },
      outcome: { metric: 'restingHrBpm', lagDays: 0, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'deep_sleep_hrv',
    domain: 'sleep_autonomic',
    title: 'Mayor % de sueño profundo mejora HRV',
    text: 'Superar tu mediana de % de sueño profundo se asocia con HRV más alta.',
    metrics: ['sleepDeepPct', 'hrvMs'],
    rule: {
      condition: { metric: 'sleepDeepPct', op: '>=', ref: 'median', value: 0 },
      outcome: { metric: 'hrvMs', lagDays: 0, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'preworkout_sleep',
    domain: 'sleep_autonomic',
    title: 'Pre-entreno recorta el sueño nocturno',
    text: 'Los días con toma de pre-entreno acortan el sueño de esa noche.',
    metrics: ['hasPreWorkout', 'sleepMinutes'],
    rule: {
      condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'afternoon_preworkout_sleep',
    domain: 'sleep_autonomic',
    title: 'Pre-entreno de tarde recorta el sueño',
    text: 'Tomar pre-entreno a partir de las 16:00 reduce la duración del sueño esa noche.',
    metrics: ['hasAfternoonPreWorkout', 'sleepMinutes'],
    rule: {
      condition: { metric: 'hasAfternoonPreWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'load_hrv',
    domain: 'assimilation',
    title: 'Carga alta de entreno deprime HRV (+1d)',
    text: 'Superar tu mediana de carga de entrenamiento reduce la HRV al despertar siguiente.',
    metrics: ['trainingLoad', 'hrvMs'],
    rule: {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'load_hrv',
    domain: 'assimilation',
    title: 'Carga alta de entreno deprime HRV (+2d)',
    text: 'Superar tu mediana de carga de entrenamiento reduce la HRV a los 2 días.',
    metrics: ['trainingLoad', 'hrvMs'],
    rule: {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'hrvMs', lagDays: 2, expectedDirection: 'down' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'load_hrv',
    domain: 'assimilation',
    title: 'Carga alta de entreno deprime HRV (+3d)',
    text: 'Superar tu mediana de carga de entrenamiento reduce la HRV a las 72 h.',
    metrics: ['trainingLoad', 'hrvMs'],
    rule: {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'hrvMs', lagDays: 3, expectedDirection: 'down' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'load_rhr',
    domain: 'assimilation',
    title: 'Carga alta de entreno eleva FC reposo (+1d)',
    text: 'Superar tu mediana de carga de entrenamiento eleva la FC en reposo al día siguiente.',
    metrics: ['trainingLoad', 'restingHrBpm'],
    rule: {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'restingHrBpm', lagDays: 1, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'load_rhr',
    domain: 'assimilation',
    title: 'Carga alta de entreno eleva FC reposo (+2d)',
    text: 'Superar tu mediana de carga de entrenamiento eleva la FC en reposo a los 2 días.',
    metrics: ['trainingLoad', 'restingHrBpm'],
    rule: {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'restingHrBpm', lagDays: 2, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'load_rhr',
    domain: 'assimilation',
    title: 'Carga alta de entreno eleva FC reposo (+3d)',
    text: 'Superar tu mediana de carga de entrenamiento eleva la FC en reposo a las 72 h.',
    metrics: ['trainingLoad', 'restingHrBpm'],
    rule: {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'restingHrBpm', lagDays: 3, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'load_readiness',
    domain: 'assimilation',
    title: 'Carga alta de entreno reduce Readiness (+1d)',
    text: 'Superar tu mediana de carga de entrenamiento reduce tu Readiness al día siguiente.',
    metrics: ['trainingLoad', 'readinessScore'],
    rule: {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'readinessScore', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'load_readiness',
    domain: 'assimilation',
    title: 'Carga alta de entreno reduce Readiness (+2d)',
    text: 'Superar tu mediana de carga de entrenamiento reduce tu Readiness a las 48 h.',
    metrics: ['trainingLoad', 'readinessScore'],
    rule: {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'down' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'load_readiness',
    domain: 'assimilation',
    title: 'Carga alta de entreno reduce Readiness (+3d)',
    text: 'Superar tu mediana de carga de entrenamiento reduce tu Readiness a las 72 h.',
    metrics: ['trainingLoad', 'readinessScore'],
    rule: {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'readinessScore', lagDays: 3, expectedDirection: 'down' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'load_sleep',
    domain: 'assimilation',
    title: 'Entrenar fuerza o escalada alarga el sueño',
    text: 'Los días con entrenamiento de carga favorecen mayor duración de sueño esa noche.',
    metrics: ['hasLoadWorkout', 'sleepMinutes'],
    rule: {
      condition: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'load_deep_sleep',
    domain: 'assimilation',
    title: 'Entrenar fuerza o escalada aumenta sueño profundo',
    text: 'Los días con entrenamiento de carga elevan el % de sueño profundo esa noche.',
    metrics: ['hasLoadWorkout', 'sleepDeepPct'],
    rule: {
      condition: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'sleepDeepPct', lagDays: 1, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'acwr_hrv',
    domain: 'assimilation',
    title: 'ACWR elevado (>= 1.25) reduce HRV',
    text: 'Cuando el ACWR alcanza 1.25 o más, la HRV tiende a caer frente a días de carga controlada.',
    metrics: ['acwr', 'hrvMs'],
    rule: {
      condition: { metric: 'acwr', op: '>=', ref: 'value', value: 1.25 },
      outcome: { metric: 'hrvMs', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'acwr_hrv',
    domain: 'assimilation',
    title: 'ACWR elevado (>= 1.25) reduce HRV (+1d)',
    text: 'Un ACWR de 1.25 o superior se asocia con menor HRV al día siguiente.',
    metrics: ['acwr', 'hrvMs'],
    rule: {
      condition: { metric: 'acwr', op: '>=', ref: 'value', value: 1.25 },
      outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'acwr_rhr',
    domain: 'assimilation',
    title: 'ACWR elevado (>= 1.25) eleva FC reposo',
    text: 'Cuando el ACWR alcanza 1.25 o más, la FC en reposo sube frente a días de carga estable.',
    metrics: ['acwr', 'restingHrBpm'],
    rule: {
      condition: { metric: 'acwr', op: '>=', ref: 'value', value: 1.25 },
      outcome: { metric: 'restingHrBpm', lagDays: 0, expectedDirection: 'up' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'acwr_rhr',
    domain: 'assimilation',
    title: 'ACWR elevado (>= 1.25) eleva FC reposo (+1d)',
    text: 'Un ACWR de 1.25 o superior eleva la FC en reposo al día siguiente.',
    metrics: ['acwr', 'restingHrBpm'],
    rule: {
      condition: { metric: 'acwr', op: '>=', ref: 'value', value: 1.25 },
      outcome: { metric: 'restingHrBpm', lagDays: 1, expectedDirection: 'up' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'acwr_readiness',
    domain: 'assimilation',
    title: 'ACWR elevado (>= 1.25) reduce Readiness (+1d)',
    text: 'Un ACWR de 1.25 o superior reduce tu Readiness al día siguiente.',
    metrics: ['acwr', 'readinessScore'],
    rule: {
      condition: { metric: 'acwr', op: '>=', ref: 'value', value: 1.25 },
      outcome: { metric: 'readinessScore', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'acwr_readiness',
    domain: 'assimilation',
    title: 'ACWR elevado (>= 1.25) reduce Readiness (+2d)',
    text: 'Un ACWR de 1.25 o superior reduce tu Readiness a las 48 h.',
    metrics: ['acwr', 'readinessScore'],
    rule: {
      condition: { metric: 'acwr', op: '>=', ref: 'value', value: 1.25 },
      outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'acwr_readiness',
    domain: 'assimilation',
    title: 'ACWR elevado (>= 1.25) reduce Readiness (+3d)',
    text: 'Un ACWR de 1.25 o superior reduce tu Readiness a las 72 h.',
    metrics: ['acwr', 'readinessScore'],
    rule: {
      condition: { metric: 'acwr', op: '>=', ref: 'value', value: 1.25 },
      outcome: { metric: 'readinessScore', lagDays: 3, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'climbing_readiness_48h',
    domain: 'assimilation',
    title: 'Escalar reduce Readiness al día siguiente (+1d)',
    text: 'Tras una sesión de escalada tu Readiness cae al día siguiente.',
    metrics: ['hasClimbing', 'readinessScore'],
    rule: {
      condition: { metric: 'hasClimbing', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'readinessScore', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'climbing_readiness_48h',
    domain: 'assimilation',
    title: 'Escalar reduce Readiness a las 48 h (+2d)',
    text: 'Tras una sesión de escalada tu Readiness sigue por debajo de lo habitual a las 48 h.',
    metrics: ['hasClimbing', 'readinessScore'],
    rule: {
      condition: { metric: 'hasClimbing', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'active_hrv',
    domain: 'assimilation',
    title: 'Pico de minutos activos reduce HRV (+1d)',
    text: 'Superar en 20 min tu mediana diaria de actividad reduce la HRV al día siguiente.',
    metrics: ['activeMinutes', 'hrvMs'],
    rule: {
      condition: { metric: 'activeMinutes', op: '>', ref: 'median_plus', value: 20 },
      outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'active_rhr',
    domain: 'assimilation',
    title: 'Pico de minutos activos eleva FC reposo (+1d)',
    text: 'Superar en 20 min tu mediana diaria de actividad eleva la FC reposo al día siguiente.',
    metrics: ['activeMinutes', 'restingHrBpm'],
    rule: {
      condition: { metric: 'activeMinutes', op: '>', ref: 'median_plus', value: 20 },
      outcome: { metric: 'restingHrBpm', lagDays: 1, expectedDirection: 'up' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'sleep_short_rir',
    domain: 'strength_volume',
    title: 'Dormir poco recorta el RIR en sesión',
    text: 'Entrenar tras dormir >45 min menos del objetivo reduce tu RIR medio en la sesión.',
    metrics: ['sleepMinutes', 'workoutAvgRir'],
    rule: {
      condition: { metric: 'sleepMinutes', op: '<', ref: 'goal_minus', value: 45 },
      filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'climbing_pull_rir',
    domain: 'strength_volume',
    title: 'Escalar en 48h previas penaliza el tirón',
    text: 'Haber escalado en las 48h previas reduce el RIR medio en sesiones de tirón.',
    metrics: ['hasClimbing', 'workoutAvgRir'],
    rule: {
      condition: { metric: 'hasClimbing', op: 'eq', ref: 'value', value: 1 },
      conditionWindowDays: 2,
      filter: { metric: 'hasPullWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'late_workout_sleep',
    domain: 'strength_volume',
    title: 'Entrenar tarde (>=20h) recorta el sueño',
    text: 'Iniciar el entrenamiento a las 20:00 o más tarde reduce el sueño de esa noche.',
    metrics: ['workoutStartHour', 'sleepMinutes'],
    rule: {
      condition: { metric: 'workoutStartHour', op: '>=', ref: 'value', value: 20 },
      filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'late_workout_hrv',
    domain: 'strength_volume',
    title: 'Entrenar tarde (>=20h) reduce HRV siguiente',
    text: 'Iniciar el entrenamiento a las 20:00 o más tarde deprime la HRV del día siguiente.',
    metrics: ['workoutStartHour', 'hrvMs'],
    rule: {
      condition: { metric: 'workoutStartHour', op: '>=', ref: 'value', value: 20 },
      filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'late_workout_readiness',
    domain: 'strength_volume',
    title: 'Entrenar tarde (>=20h) reduce Readiness (+1d)',
    text: 'Iniciar el entrenamiento a las 20:00 o más tarde reduce tu Readiness al día siguiente.',
    metrics: ['workoutStartHour', 'readinessScore'],
    rule: {
      condition: { metric: 'workoutStartHour', op: '>=', ref: 'value', value: 20 },
      filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'readinessScore', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'late_workout_readiness',
    domain: 'strength_volume',
    title: 'Entrenar tarde (>=20h) reduce Readiness (+2d)',
    text: 'Iniciar el entrenamiento a las 20:00 o más tarde reduce tu Readiness a las 48 h.',
    metrics: ['workoutStartHour', 'readinessScore'],
    rule: {
      condition: { metric: 'workoutStartHour', op: '>=', ref: 'value', value: 20 },
      filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    },
  },
  {
    family: 'steps_sleep',
    domain: 'body_energy',
    title: 'Cumplir objetivo de pasos mejora el sueño',
    text: 'Alcanzar tu objetivo diario de pasos se asocia con mayor duración de sueño esa noche.',
    metrics: ['steps', 'sleepMinutes'],
    rule: {
      condition: { metric: 'steps', op: '>=', ref: 'goal', value: 0 },
      outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'steps_deep_sleep',
    domain: 'body_energy',
    title: 'Cumplir objetivo de pasos mejora sueño profundo',
    text: 'Alcanzar tu objetivo diario de pasos eleva el % de sueño profundo esa noche.',
    metrics: ['steps', 'sleepDeepPct'],
    rule: {
      condition: { metric: 'steps', op: '>=', ref: 'goal', value: 0 },
      outcome: { metric: 'sleepDeepPct', lagDays: 1, expectedDirection: 'up' },
      minSamplesPerGroup: 8,
    },
  },
  {
    family: 'perceived_stress_hrv',
    domain: 'sleep_autonomic',
    title: 'Estrés percibido alto (≥4) reduce HRV (+1d)',
    text: 'Los días con estrés percibido alto (≥ 4/5) deprimen la HRV al día siguiente.',
    metrics: ['perceivedStress', 'hrvMs'],
    rule: {
      condition: { metric: 'perceivedStress', op: '>=', ref: 'value', value: 4 },
      outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 5,
    },
  },
  {
    family: 'perceived_stress_sleep',
    domain: 'sleep_autonomic',
    title: 'Estrés percibido alto (≥4) recorta el sueño',
    text: 'Los días con estrés percibido alto (≥ 4/5) reducen la duración del sueño esa noche.',
    metrics: ['perceivedStress', 'sleepMinutes'],
    rule: {
      condition: { metric: 'perceivedStress', op: '>=', ref: 'value', value: 4 },
      outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 5,
    },
  },
  {
    family: 'perceived_energy_rir',
    domain: 'strength_volume',
    title: 'Energía percibida baja (≤2) reduce el RIR',
    text: 'Entrenar con energía percibida baja (≤ 2/5) reduce el RIR medio de la sesión.',
    metrics: ['perceivedEnergy', 'workoutAvgRir'],
    rule: {
      condition: { metric: 'perceivedEnergy', op: '<=', ref: 'value', value: 2 },
      filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 5,
    },
  },
];

export function buildDynamicTagDiscoveryTemplates(
  dayMap: Map<string, DayFeatureVector>,
  tagLabels?: Record<string, string>
): DiscoveryTemplate[] {
  const tagCounts = new Map<string, number>();
  for (const d of dayMap.values()) {
    if (!d.hasCheckin) continue;
    for (const slug of d.tags) {
      if (slug === 'pre_workout') continue;
      tagCounts.set(slug, (tagCounts.get(slug) ?? 0) + 1);
    }
  }

  const templates: DiscoveryTemplate[] = [];
  for (const [slug, count] of [...tagCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (count < 5) continue;
    const label = tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug;
    const metricKey: CoachRuleMetric = `tag:${slug}`;
    const builtin = DEFAULT_TAG_BY_SLUG[slug];
    const isPositiveKnown =
      (POSITIVE_RECOVERY_TAG_SLUGS as readonly string[]).includes(slug) ||
      builtin?.expectedEffect === 'positive';
    const isCustomOrNeutral = !builtin || builtin.expectedEffect === 'neutral';

    if (!isPositiveKnown || isCustomOrNeutral) {
      templates.push(
        {
          family: `tag_${slug}_hrv`,
          domain: 'assimilation',
          title: `"${label}" reduce HRV (+1d)`,
          text: `Los días marcados con "${label}" se asocian con menor HRV al día siguiente.`,
          metrics: [metricKey, 'hrvMs'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'down' },
            minSamplesPerGroup: 5,
          },
        },
        {
          family: `tag_${slug}_rhr`,
          domain: 'assimilation',
          title: `"${label}" eleva FC reposo (+1d)`,
          text: `Los días marcados con "${label}" elevan la FC en reposo al día siguiente.`,
          metrics: [metricKey, 'restingHrBpm'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'restingHrBpm', lagDays: 1, expectedDirection: 'up' },
            minSamplesPerGroup: 5,
          },
        },
        {
          family: `tag_${slug}_readiness_48h`,
          domain: 'assimilation',
          title: `"${label}" reduce Readiness (+2d)`,
          text: `Los días marcados con "${label}" se asocian con menor Readiness a las 48 h.`,
          metrics: [metricKey, 'readinessScore'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'down' },
            minSamplesPerGroup: 5,
          },
        },
        {
          family: `tag_${slug}_sleep`,
          domain: 'sleep_autonomic',
          title: `"${label}" recorta el sueño nocturno`,
          text: `Los días marcados con "${label}" acortan el sueño de esa noche.`,
          metrics: [metricKey, 'sleepMinutes'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
            minSamplesPerGroup: 5,
          },
        },
        {
          family: `tag_${slug}_deep_sleep`,
          domain: 'sleep_autonomic',
          title: `"${label}" reduce el sueño profundo`,
          text: `Los días marcados con "${label}" reducen el % de sueño profundo esa noche.`,
          metrics: [metricKey, 'sleepDeepPct'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'sleepDeepPct', lagDays: 1, expectedDirection: 'down' },
            minSamplesPerGroup: 5,
          },
        }
      );
    }

    if (isPositiveKnown || isCustomOrNeutral) {
      templates.push(
        {
          family: `tag_${slug}_hrv_up`,
          domain: 'assimilation',
          title: `"${label}" mejora la HRV (+1d)`,
          text: `Los días marcados con "${label}" se asocian con mayor HRV al día siguiente.`,
          metrics: [metricKey, 'hrvMs'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'up' },
            minSamplesPerGroup: 5,
          },
        },
        {
          family: `tag_${slug}_readiness_48h_up`,
          domain: 'assimilation',
          title: `"${label}" mejora Readiness (+2d)`,
          text: `Los días marcados con "${label}" se asocian con mayor Readiness a las 48 h.`,
          metrics: [metricKey, 'readinessScore'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'up' },
            minSamplesPerGroup: 5,
          },
        },
        {
          family: `tag_${slug}_deep_sleep_up`,
          domain: 'sleep_autonomic',
          title: `"${label}" mejora el sueño profundo`,
          text: `Los días marcados con "${label}" elevan el % de sueño profundo esa noche.`,
          metrics: [metricKey, 'sleepDeepPct'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'sleepDeepPct', lagDays: 1, expectedDirection: 'up' },
            minSamplesPerGroup: 5,
          },
        }
      );
    }

    if ((BEDTIME_SENSITIVE_TAG_SLUGS as readonly string[]).includes(slug)) {
      templates.push({
        family: `tag_${slug}_bedtime`,
        domain: 'sleep_autonomic',
        title: `"${label}" retrasa la hora de acostarse`,
        text: `Los días marcados con "${label}" retrasan tu hora de acostarse esa noche.`,
        metrics: [metricKey, 'bedtimeShifted'],
        rule: {
          condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
          outcome: { metric: 'bedtimeShifted', lagDays: 1, expectedDirection: 'up' },
          minSamplesPerGroup: 5,
        },
      });
    }

    if ((AFTERNOON_STIMULANT_TAG_SLUGS as readonly string[]).includes(slug)) {
      templates.push(
        {
          family: `tag_${slug}_rir_up`,
          domain: 'strength_volume',
          title: `"${label}" mejora el margen (RIR) en entreno`,
          text: `Los días marcados con "${label}" se asocian con mayor RIR medio al entrenar.`,
          metrics: [metricKey, 'workoutAvgRir'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'up' },
            minSamplesPerGroup: 5,
          },
        },
        {
          family: `tag_${slug}_rir_down`,
          domain: 'strength_volume',
          title: `"${label}" reduce el margen (RIR) en entreno`,
          text: `Los días marcados con "${label}" se asocian con menor RIR medio al entrenar.`,
          metrics: [metricKey, 'workoutAvgRir'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'down' },
            minSamplesPerGroup: 5,
          },
        }
      );
    }
  }
  return templates;
}
