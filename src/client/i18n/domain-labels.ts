import {
  DEFAULT_TAG_BY_SLUG,
  TAG_CATEGORIES,
} from '../../shared/checkins.js';
import {
  formatLocalizedClimbingRouteLabel as sharedFormatClimbingRouteLabel,
  formatLocalizedClimbingRouteShortBadge as sharedFormatClimbingRouteShortBadge,
  getLocalizedBuiltinTagLabel,
  getLocalizedCardioSubtypeLabel,
  getLocalizedClimbingColorLabel,
  getLocalizedClimbingLevelLabel,
  getLocalizedDiscomfortSeverityLabel,
  getLocalizedDiscomfortZoneLabel,
  getLocalizedMuscleGroupLabel,
  getLocalizedMuscleSubgroupLabel,
} from '../../shared/domain-i18n.js';
import { getLocalizedLibraryExercise } from '../../shared/exercise-library-en.js';
import type { AppLocale } from '../../shared/i18n.js';
import {
  ROUTINE_AUDIT_PRESET_META,
} from '../../shared/muscle-taxonomy.js';
import type {
  BannerWidgetId,
  ClimbingColorId,
  DailyTagCategory,
  DiscomfortSeverity,
  DiscomfortZoneId,
  ExerciseLibraryItemDTO,
  MuscleGroup,
  MuscleSubgroup,
  RoutineAuditPreset,
} from '../../shared/types.js';
import { getLocale } from './index.js';

export function getMuscleGroupLabel(group: MuscleGroup, locale: AppLocale = getLocale()): string {
  return getLocalizedMuscleGroupLabel(group, locale);
}

export function getMuscleSubgroupLabel(
  id: MuscleSubgroup,
  locale: AppLocale = getLocale()
): string {
  return getLocalizedMuscleSubgroupLabel(id, locale).label;
}

export function getMuscleSubgroupShortLabel(
  id: MuscleSubgroup,
  locale: AppLocale = getLocale()
): string {
  return getLocalizedMuscleSubgroupLabel(id, locale).shortLabel;
}

const ROUTINE_AUDIT_PRESET_EN: Record<
  RoutineAuditPreset,
  { label: string; shortLabel: string; description: string }
> = {
  essential: {
    label: 'Essential (80/20)',
    shortLabel: 'Essential',
    description: 'Focuses on major functional patterns without nitpicking minor heads.',
  },
  balanced: {
    label: 'Balanced',
    shortLabel: 'Balanced',
    description: 'Recommended balance of aesthetics, strength and joint health.',
  },
  bodybuilding: {
    label: 'Full 31/31',
    shortLabel: 'Full 31/31',
    description: 'Full anatomical audit across all 31 muscle subgroups.',
  },
};

export function getRoutineAuditPresetMeta(
  id: RoutineAuditPreset,
  locale: AppLocale = getLocale()
): { label: string; shortLabel: string; description: string } {
  return locale === 'en' ? ROUTINE_AUDIT_PRESET_EN[id] : ROUTINE_AUDIT_PRESET_META[id];
}

export function getClimbingColorLabel(
  id: ClimbingColorId,
  locale: AppLocale = getLocale()
): string {
  return getLocalizedClimbingColorLabel(id, locale);
}

export function getClimbingLevelLabel(
  id: ClimbingColorId,
  locale: AppLocale = getLocale()
): string {
  return getLocalizedClimbingLevelLabel(id, locale);
}

export function getDiscomfortZoneLabel(
  id: DiscomfortZoneId,
  locale: AppLocale = getLocale()
): string {
  return getLocalizedDiscomfortZoneLabel(id, locale).label;
}

export function getDiscomfortZoneShortLabel(
  id: DiscomfortZoneId,
  locale: AppLocale = getLocale()
): string {
  return getLocalizedDiscomfortZoneLabel(id, locale).shortLabel;
}

export function getDiscomfortSeverityLabel(
  severity: DiscomfortSeverity,
  locale: AppLocale = getLocale()
): string {
  return getLocalizedDiscomfortSeverityLabel(severity, locale);
}

const TAG_CATEGORIES_EN: Record<DailyTagCategory, string> = {
  stimulants_sleep: 'Stimulants & sleep',
  health_context: 'Health & context',
  nutrition_recovery: 'Nutrition & recovery',
  custom: 'Custom',
};

export function getTagCategoryLabel(
  category: DailyTagCategory,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en' ? TAG_CATEGORIES_EN[category] : TAG_CATEGORIES[category];
}

export function getBuiltinDailyTagLabel(
  slug: string,
  currentLabel: string,
  isBuiltin: boolean,
  locale: AppLocale = getLocale()
): string {
  if (isBuiltin && DEFAULT_TAG_BY_SLUG[slug]) {
    return getLocalizedBuiltinTagLabel(slug, currentLabel, locale);
  }
  return currentLabel;
}

export interface BannerWidgetLocalizedMeta {
  title: string;
  description: string;
  actionLabel?: string;
}

const BANNER_WIDGET_META: Record<BannerWidgetId, { es: BannerWidgetLocalizedMeta; en: BannerWidgetLocalizedMeta }> = {
  week_goal: {
    es: { title: 'Objetivo semanal', description: 'Sesiones completadas esta semana respecto a tu meta.' },
    en: { title: 'Weekly goal', description: 'Workouts completed this week vs. your target.' },
  },
  streak: {
    es: { title: 'Racha semanal', description: 'Semanas consecutivas cumpliendo tu mínimo de entrenos.' },
    en: { title: 'Weekly streak', description: 'Consecutive weeks hitting your workout goal.' },
  },
  volume_trend: {
    es: { title: 'Volumen 7d', description: 'Tonelaje de fuerza reciente comparado con tus últimas 4 semanas.' },
    en: { title: '7d volume', description: 'Recent strength tonnage compared with your 4-week average.' },
  },
  weight_trend: {
    es: { title: 'Peso corporal', description: 'Último peso y tendencia EMA de 30 días.' },
    en: { title: 'Body weight', description: 'Latest weight and 30-day EMA trend.' },
  },
  readiness: {
    es: { title: 'Readiness hoy', description: 'Preparación diaria basada en HRV, FC reposo y sueño.' },
    en: { title: 'Readiness today', description: 'Daily readiness from HRV, resting HR and sleep.' },
  },
  sleep_last_night: {
    es: { title: 'Sueño anoche', description: 'Duración de sueño de la última noche y deuda 7d.' },
    en: { title: 'Sleep last night', description: 'Last night sleep duration and 7-day debt.' },
  },
  last_pr: {
    es: { title: 'Último récord', description: 'Marca personal más reciente en fuerza o escalada.' },
    en: { title: 'Latest PR', description: 'Most recent personal record in strength or climbing.' },
  },
  neglected_muscle: {
    es: { title: 'Músculo olvidado', description: 'Grupo muscular que lleva más días sin estímulo directo.' },
    en: { title: 'Neglected muscle', description: 'Muscle group with the longest gap since direct work.' },
  },
  next_workout: {
    es: { title: 'Siguiente rutina', description: 'Rutina sugerida según rotación y frescura muscular.', actionLabel: 'Empezar' },
    en: { title: 'Next routine', description: 'Suggested routine based on rotation and freshness.', actionLabel: 'Start' },
  },
  acwr: {
    es: { title: 'Ratio carga ACWR', description: 'Relación entre carga aguda (7d) y carga crónica (28d).' },
    en: { title: 'ACWR load ratio', description: 'Ratio between acute (7d) and chronic (28d) training load.' },
  },
  plateau: {
    es: { title: 'Alerta estancamiento', description: 'Ejercicios principales sin progreso reciente de e1RM.' },
    en: { title: 'Plateau alert', description: 'Key lifts without recent e1RM progression.' },
  },
  milestone: {
    es: { title: 'Próximo hito', description: 'Cercanía al siguiente hito redondo de sesiones totales.' },
    en: { title: 'Next milestone', description: 'Progress toward your next total workouts milestone.' },
  },
  last_week_recap: {
    es: { title: 'Semana pasada', description: 'Resumen de sesiones y volumen de la semana anterior.' },
    en: { title: 'Last week', description: 'Summary of workouts and volume from last week.' },
  },
  steps_today: {
    es: { title: 'Pasos hoy', description: 'Pasos acumulados hoy respecto a tu objetivo diario.' },
    en: { title: 'Steps today', description: 'Steps logged today vs. your daily goal.' },
  },
  year_summary: {
    es: { title: 'Resumen anual', description: 'Acceso rápido a tu Petao Wrapped del año.' },
    en: { title: 'Year summary', description: 'Quick access to your annual Petao Wrapped.' },
  },
  climbing_level: {
    es: { title: 'Nivel escalada', description: 'Nivel máximo reciente en Natural Climb / grado.' },
    en: { title: 'Climbing level', description: 'Recent peak level in Natural Climb / grade.' },
  },
  climbing_summary: {
    es: { title: 'Escalada 30d', description: 'Rutas completadas en los últimos 30 días.', actionLabel: 'Escalar' },
    en: { title: 'Climbing 30d', description: 'Routes completed in the last 30 days.', actionLabel: 'Climb' },
  },
};

export function getBannerWidgetMeta(
  widgetId: BannerWidgetId,
  locale: AppLocale = getLocale()
): BannerWidgetLocalizedMeta {
  return BANNER_WIDGET_META[widgetId]?.[locale] ?? { title: widgetId, description: '' };
}

/**
 * Devuelve nombre/indicaciones de un ejercicio de la biblioteca curada.
 * Mantiene `slug` y los nombres ES en SQLite intactos; traduce la presentación cuando está disponible.
 */
export function getLibraryExerciseDisplay(
  item: Pick<ExerciseLibraryItemDTO, 'slug' | 'name' | 'cues'>,
  locale: AppLocale = getLocale()
): { name: string; cues: string } {
  return getLocalizedLibraryExercise(item, locale);
}

const READINESS_LABEL_MAP: Record<string, { es: string; en: string }> = {
  alta: { es: 'Alta', en: 'High' },
  normal: { es: 'Normal', en: 'Normal' },
  baja: { es: 'Baja', en: 'Low' },
  sin_datos: { es: 'Sin datos', en: 'No data' },
};

export function getReadinessLabelText(label: string, locale: AppLocale = getLocale()): string {
  return READINESS_LABEL_MAP[label]?.[locale] ?? label;
}

const CONFIDENCE_LABEL_MAP: Record<string, { es: string; en: string }> = {
  alta: { es: 'Alta', en: 'High' },
  media: { es: 'Media', en: 'Medium' },
  baja: { es: 'Baja', en: 'Low' },
};

export function getConfidenceLabelText(label: string, locale: AppLocale = getLocale()): string {
  return CONFIDENCE_LABEL_MAP[label]?.[locale] ?? label;
}

const TREND_LABEL_MAP: Record<string, { es: string; en: string }> = {
  progresando: { es: 'Progresando', en: 'Progressing' },
  estable: { es: 'Estable', en: 'Stable' },
  estancado: { es: 'Estancado', en: 'Plateaued' },
  bajon_puntual: { es: 'Bajón puntual', en: 'One-off dip' },
  retroceso: { es: 'Retroceso', en: 'Regressing' },
};

export function getTrendLabelText(label: string, locale: AppLocale = getLocale()): string {
  return TREND_LABEL_MAP[label]?.[locale] ?? label;
}

const ASSIMILATION_STATUS_MAP: Record<string, { es: string; en: string }> = {
  optima: { es: 'Óptima', en: 'Optimal' },
  asimilando: { es: 'Asimilando', en: 'Assimilating' },
  sobrecarga: { es: 'Sobrecarga', en: 'Overreaching' },
  recuperacion: { es: 'Recuperación', en: 'Recovery' },
  subcarga: { es: 'Subcarga', en: 'Underloading' },
  sin_datos: { es: 'Sin datos', en: 'No data' },
};

export function getAssimilationStatusLabel(status: string, locale: AppLocale = getLocale()): string {
  return ASSIMILATION_STATUS_MAP[status]?.[locale] ?? status;
}

const VOLUME_CURVE_STATUS_MAP: Record<string, { es: string; en: string }> = {
  bajo_mev: { es: 'Bajo MEV', en: 'Below MEV' },
  optimo: { es: 'Óptimo', en: 'Optimal' },
  cerca_mrv: { es: 'Cerca de MRV', en: 'Near MRV' },
  sobre_mrv: { es: 'Sobre MRV', en: 'Above MRV' },
};

export function getVolumeCurveStatusLabel(status: string, locale: AppLocale = getLocale()): string {
  return VOLUME_CURVE_STATUS_MAP[status]?.[locale] ?? status;
}

const INTERFERENCE_VERDICT_MAP: Record<string, { es: string; en: string }> = {
  sin_interferencia: { es: 'Sin interferencia', en: 'No interference' },
  leve: { es: 'Leve', en: 'Mild' },
  moderada: { es: 'Moderada', en: 'Moderate' },
  alta: { es: 'Alta', en: 'High' },
};

export function getInterferenceVerdictLabel(verdict: string, locale: AppLocale = getLocale()): string {
  return INTERFERENCE_VERDICT_MAP[verdict]?.[locale] ?? verdict;
}

export function getMuscleSubgroupFunctionHint(
  id: MuscleSubgroup,
  locale: AppLocale = getLocale()
): string {
  return getLocalizedMuscleSubgroupLabel(id, locale).functionHint;
}

export function formatLocalizedClimbingRouteLabel(
  route: { colors: ReadonlyArray<ClimbingColorId>; manualGrade?: string | null },
  locale: AppLocale = getLocale()
): string {
  return sharedFormatClimbingRouteLabel(route, locale);
}

export function formatLocalizedClimbingRouteShortBadge(
  route: { colors: ReadonlyArray<ClimbingColorId>; manualGrade?: string | null },
  locale: AppLocale = getLocale()
): string {
  return sharedFormatClimbingRouteShortBadge(route, locale);
}

export function getCardioSubtypeLabel(
  subtype: string,
  locale: AppLocale = getLocale()
): string {
  return getLocalizedCardioSubtypeLabel(subtype, locale);
}

const CARDIO_BEST_EFFORT_LABELS_EN: Record<string, string> = {
  '400m': '400 m',
  '1k': '1 km',
  '5k': '5 km',
  '10k': '10 km',
  hm: 'Half marathon (21.1 km)',
  '21.1k': '21.1 km',
  m: 'Marathon (42.2 km)',
};

const CARDIO_BEST_EFFORT_LABELS_ES: Record<string, string> = {
  '400m': '400 m',
  '1k': '1 km',
  '5k': '5 km',
  '10k': '10 km',
  hm: 'Media maratón (21,1 km)',
  '21.1k': '21,1 km',
  m: 'Maratón (42,2 km)',
};

export function getCardioBestEffortLabel(
  distanceId: string,
  locale: AppLocale = getLocale()
): string {
  const map = locale === 'en' ? CARDIO_BEST_EFFORT_LABELS_EN : CARDIO_BEST_EFFORT_LABELS_ES;
  return map[distanceId] ?? distanceId;
}

const CARDIO_RECORD_LABELS_EN: Record<string, string> = {
  longest_distance: 'Longest route',
  longest_duration: 'Longest duration',
  highest_elevation: 'Highest elevation +',
  fastest_pace: 'Fastest pace',
  fastest_session_pace: 'Fastest avg pace',
  fastest_km_split: 'Fastest km split',
  best_efficiency: 'Best efficiency',
  max_load: 'Highest aerobic load',
};

const CARDIO_RECORD_LABELS_ES: Record<string, string> = {
  longest_distance: 'Ruta más larga',
  longest_duration: 'Mayor duración',
  highest_elevation: 'Mayor desnivel +',
  fastest_pace: 'Ritmo más rápido',
  fastest_session_pace: 'Ritmo medio récord',
  fastest_km_split: 'Km más rápido',
  best_efficiency: 'Mejor eficiencia',
  max_load: 'Mayor carga aeróbica',
};

export function getCardioRecordLabel(
  recordId: string,
  locale: AppLocale = getLocale()
): string {
  const map = locale === 'en' ? CARDIO_RECORD_LABELS_EN : CARDIO_RECORD_LABELS_ES;
  return map[recordId] ?? recordId;
}
