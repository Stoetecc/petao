import {
  DISCOMFORT_SEVERITY_LABELS,
  DISCOMFORT_ZONE_BY_ID,
  DEFAULT_TAG_BY_SLUG,
  TAG_CATEGORIES,
} from '../../shared/checkins.js';
import { CLIMBING_LEVEL_BY_ID } from '../../shared/climbing.js';
import type { AppLocale } from '../../shared/i18n.js';
import {
  MUSCLE_GROUP_LABELS,
  MUSCLE_SUBGROUP_BY_ID,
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

const MUSCLE_GROUP_LABELS_EN: Record<MuscleGroup, string> = {
  chest: 'Chest',
  back: 'Back',
  shoulders: 'Shoulders',
  biceps: 'Biceps',
  triceps: 'Triceps',
  forearms: 'Forearms',
  quads: 'Quads',
  hamstrings: 'Hamstrings',
  glutes: 'Glutes & Hips',
  calves: 'Calves & Soleus',
  core: 'Core',
  cardio: 'Cardio',
  full_body: 'Full Body',
  other: 'Other',
};

export function getMuscleGroupLabel(group: MuscleGroup, locale: AppLocale = getLocale()): string {
  return locale === 'en' ? MUSCLE_GROUP_LABELS_EN[group] : MUSCLE_GROUP_LABELS[group];
}

const MUSCLE_SUBGROUP_LABELS_EN: Record<MuscleSubgroup, { label: string; shortLabel: string }> = {
  chest_upper: { label: 'Upper chest (clavicular)', shortLabel: 'Upper chest' },
  chest_mid: { label: 'Mid chest (sternocostal)', shortLabel: 'Mid chest' },
  chest_lower: { label: 'Lower chest (costal)', shortLabel: 'Lower chest' },
  back_lats: { label: 'Lats (vertical pull)', shortLabel: 'Lats' },
  back_upper: { label: 'Upper back & rhomboids', shortLabel: 'Upper back' },
  back_traps: { label: 'Upper traps', shortLabel: 'Upper traps' },
  back_erectors: { label: 'Spinal erectors (lower back)', shortLabel: 'Erectors' },
  shoulders_front: { label: 'Anterior deltoid', shortLabel: 'Front delt' },
  shoulders_side: { label: 'Lateral deltoid', shortLabel: 'Side delt' },
  shoulders_rear: { label: 'Posterior deltoid', shortLabel: 'Rear delt' },
  shoulders_rotator_serratus: { label: 'Rotator cuff & serratus', shortLabel: 'Rot. / Serratus' },
  biceps_long: { label: 'Biceps long head', shortLabel: 'Biceps long' },
  biceps_short: { label: 'Biceps short head', shortLabel: 'Biceps short' },
  biceps_brachialis: { label: 'Brachialis & brachioradialis', shortLabel: 'Brachialis' },
  triceps_long: { label: 'Triceps long head (overhead)', shortLabel: 'Triceps long' },
  triceps_lateral_medial: { label: 'Triceps lateral & medial', shortLabel: 'Triceps lat/med' },
  forearms_flexors: { label: 'Wrist flexors & grip', shortLabel: 'Grip flex.' },
  forearms_extensors: { label: 'Wrist extensors (antagonist)', shortLabel: 'Wrist ext.' },
  quads_vasti: { label: 'Vasti (squat & press)', shortLabel: 'Quad vasti' },
  quads_rectus: { label: 'Rectus femoris (leg extension)', shortLabel: 'Rectus fem.' },
  hamstrings_hinge: { label: 'Hamstrings (hip hinge)', shortLabel: 'Ham. hinge' },
  hamstrings_curl: { label: 'Hamstrings (knee flexion)', shortLabel: 'Leg curl' },
  glutes_max: { label: 'Gluteus maximus', shortLabel: 'Glute max' },
  glutes_med: { label: 'Gluteus medius (abduction)', shortLabel: 'Glute med' },
  hip_adductors: { label: 'Hip adductors', shortLabel: 'Adductors' },
  calves_gastrocnemius: { label: 'Gastrocnemius (straight knee)', shortLabel: 'Gastroc.' },
  calves_soleus: { label: 'Soleus (bent knee)', shortLabel: 'Soleus' },
  calves_tibialis: { label: 'Tibialis anterior', shortLabel: 'Tibialis' },
  core_rectus: { label: 'Rectus abdominis (flexion)', shortLabel: 'Abs' },
  core_anti_extension: { label: 'Deep core (anti-extension)', shortLabel: 'Anti-ext.' },
  core_obliques: { label: 'Obliques & anti-rotation', shortLabel: 'Obliques' },
};

export function getMuscleSubgroupLabel(
  id: MuscleSubgroup,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en'
    ? MUSCLE_SUBGROUP_LABELS_EN[id]?.label ?? id
    : MUSCLE_SUBGROUP_BY_ID[id]?.label ?? id;
}

export function getMuscleSubgroupShortLabel(
  id: MuscleSubgroup,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en'
    ? MUSCLE_SUBGROUP_LABELS_EN[id]?.shortLabel ?? id
    : MUSCLE_SUBGROUP_BY_ID[id]?.shortLabel ?? id;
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

const CLIMBING_LEVEL_EN: Record<ClimbingColorId, { color: string; level: string }> = {
  blue: { color: 'Blue', level: 'Start' },
  green: { color: 'Green', level: 'Beginner' },
  orange: { color: 'Orange', level: 'Basic' },
  yellow: { color: 'Yellow', level: 'Intermediate' },
  purple: { color: 'Purple', level: 'Advanced' },
  red: { color: 'Red', level: 'Refinement' },
  black: { color: 'Black', level: 'Competition' },
};

export function getClimbingColorLabel(
  id: ClimbingColorId,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en'
    ? CLIMBING_LEVEL_EN[id]?.color ?? id
    : CLIMBING_LEVEL_BY_ID[id]?.colorEs ?? id;
}

export function getClimbingLevelLabel(
  id: ClimbingColorId,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en'
    ? CLIMBING_LEVEL_EN[id]?.level ?? id
    : CLIMBING_LEVEL_BY_ID[id]?.levelEs ?? id;
}

const DISCOMFORT_ZONE_EN: Record<DiscomfortZoneId, { label: string; shortLabel: string }> = {
  fingers_pulleys: { label: 'Fingers / pulleys', shortLabel: 'Fingers' },
  forearm: { label: 'Forearm', shortLabel: 'Forearm' },
  wrist: { label: 'Wrist', shortLabel: 'Wrist' },
  elbow: { label: 'Elbow', shortLabel: 'Elbow' },
  shoulder: { label: 'Shoulder', shortLabel: 'Shoulder' },
  lower_back: { label: 'Lower back', shortLabel: 'Lower back' },
  hip: { label: 'Hip', shortLabel: 'Hip' },
  knee: { label: 'Knee', shortLabel: 'Knee' },
};

export function getDiscomfortZoneLabel(
  id: DiscomfortZoneId,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en'
    ? DISCOMFORT_ZONE_EN[id]?.label ?? id
    : DISCOMFORT_ZONE_BY_ID[id]?.label ?? id;
}

export function getDiscomfortZoneShortLabel(
  id: DiscomfortZoneId,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en'
    ? DISCOMFORT_ZONE_EN[id]?.shortLabel ?? id
    : DISCOMFORT_ZONE_BY_ID[id]?.shortLabel ?? id;
}

const DISCOMFORT_SEVERITY_EN: Record<DiscomfortSeverity, string> = {
  1: 'Mild',
  2: 'Moderate',
  3: 'High',
};

export function getDiscomfortSeverityLabel(
  severity: DiscomfortSeverity,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en' ? DISCOMFORT_SEVERITY_EN[severity] : DISCOMFORT_SEVERITY_LABELS[severity];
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

const BUILTIN_TAG_LABELS_EN: Record<string, string> = {
  pre_workout: 'Pre-workout',
  cafeina_tarde: 'Late caffeine',
  te_tarde: 'Afternoon tea',
  alcohol: 'Alcohol',
  cena_tardia: 'Late dinner',
  pantallas_tarde: 'Late screens',
  siesta: 'Nap',
  enfermo: 'Sick',
  estres_alto: 'High stress',
  viaje: 'Travel',
  calor_extremo: 'Extreme heat',
  medicacion: 'Medication',
  creatina: 'Creatine',
  magnesio: 'Magnesium',
  hidratacion_baja: 'Low hydration',
  deficit_calorico: 'Caloric deficit',
  superavit: 'Surplus',
  movilidad: 'Mobility',
};

/**
 * Resuelve el nombre visible de una etiqueta diaria.
 * Si es builtin y mantiene su nombre por defecto en español (no editado por el usuario),
 * se muestra traducida al inglés cuando `locale === 'en'`.
 */
export function getBuiltinDailyTagLabel(
  slug: string,
  currentLabel: string,
  isBuiltin: boolean,
  locale: AppLocale = getLocale()
): string {
  if (locale === 'en' && isBuiltin) {
    const defaultDef = DEFAULT_TAG_BY_SLUG[slug];
    const enLabel = BUILTIN_TAG_LABELS_EN[slug];
    if (defaultDef && enLabel && currentLabel === defaultDef.label) {
      return enLabel;
    }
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
  if (locale !== 'en') return { name: item.name, cues: item.cues };
  // Se conserva el nombre del ejercicio en catálogo para consistencia con la BD,
  // evitando duplicados; si en el futuro se añade diccionario por slug se leerá aquí.
  return { name: item.name, cues: item.cues };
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

const MUSCLE_SUBGROUP_HINTS_EN: Record<MuscleSubgroup, string> = {
  chest_upper: 'Incline press, low-to-high cable flyes',
  chest_mid: 'Flat bench press, dips & neutral flyes',
  chest_lower: 'Dips, decline press & high-to-low flyes',
  back_lats: 'Pull-ups, pulldowns & close-grip pullovers',
  back_upper: 'Wide chest-supported rows & face pulls',
  back_traps: 'Shrugs & heavy loaded carries',
  back_erectors: 'Deadlifts, RDLs & back extensions',
  shoulders_front: 'Overhead press & front raises',
  shoulders_side: 'Dumbbell or cable lateral raises',
  shoulders_rear: 'Reverse flyes & face pulls',
  shoulders_rotator_serratus: 'External rotations & serratus punches',
  biceps_long: 'Incline curls & behind-the-back curls',
  biceps_short: 'Preacher curls & wide-grip curls',
  biceps_brachialis: 'Hammer curls & reverse curls',
  triceps_long: 'Overhead extensions & skull crushers',
  triceps_lateral_medial: 'Cable pushdowns & close-grip press',
  forearms_flexors: 'Wrist curls, dead hangs & farmer carries',
  forearms_extensors: 'Reverse wrist curls & finger extensions',
  quads_vasti: 'Squats, leg press & split squats',
  quads_rectus: 'Leg extensions & sissy squats',
  hamstrings_hinge: 'RDLs, good mornings & deadlifts',
  hamstrings_curl: 'Seated or lying leg curls',
  glutes_max: 'Hip thrusts, deep squats & lunges',
  glutes_med: 'Abductions, lateral walks & single-leg work',
  hip_adductors: 'Adductor machine & Copenhagen planks',
  calves_gastrocnemius: 'Standing calf raises (straight knee)',
  calves_soleus: 'Seated calf raises (bent knee)',
  calves_tibialis: 'Tibialis raises & heel walks',
  core_rectus: 'Cable crunches & hanging leg raises',
  core_anti_extension: 'Ab wheel, planks & dead bugs',
  core_obliques: 'Pallof presses, side planks & woodchops',
};

export function getMuscleSubgroupFunctionHint(
  id: MuscleSubgroup,
  locale: AppLocale = getLocale()
): string {
  return locale === 'en'
    ? MUSCLE_SUBGROUP_HINTS_EN[id] ?? ''
    : MUSCLE_SUBGROUP_BY_ID[id]?.functionHint ?? '';
}

export function formatLocalizedClimbingRouteLabel(
  route: { colors: ReadonlyArray<ClimbingColorId>; manualGrade?: string | null },
  locale: AppLocale = getLocale()
): string {
  const colorPart = route.colors.map((c) => getClimbingColorLabel(c, locale)).join(' / ');
  const grade = route.manualGrade?.trim() || '';
  if (colorPart && grade) return `${colorPart} · ${grade}`;
  if (colorPart) return colorPart;
  if (grade) return grade;
  return locale === 'en' ? 'Unrated' : 'Sin grado';
}

export function formatLocalizedClimbingRouteShortBadge(
  route: { colors: ReadonlyArray<ClimbingColorId>; manualGrade?: string | null },
  locale: AppLocale = getLocale()
): string {
  const grade = route.manualGrade?.trim();
  if (grade) return grade;
  if (route.colors.length > 0) {
    return route.colors.map((c) => getClimbingColorLabel(c, locale)).join('/');
  }
  return locale === 'en' ? 'Unrated' : 'Sin grado';
}

const CARDIO_SUBTYPE_LABELS_EN: Record<string, string> = {
  running: 'Running',
  trail_running: 'Trail running',
  hiking: 'Hiking',
  walking: 'Walking',
  cycling: 'Cycling',
  indoor_cycling: 'Indoor cycling',
  swimming: 'Swimming',
  rowing: 'Rowing',
  elliptical: 'Elliptical',
  stairclimber: 'Stair climber',
  other_cardio: 'Other cardio',
};

const CARDIO_SUBTYPE_LABELS_ES: Record<string, string> = {
  running: 'Carrera',
  trail_running: 'Trail running',
  hiking: 'Senderismo',
  walking: 'Caminata',
  cycling: 'Ciclismo',
  indoor_cycling: 'Ciclismo indoor',
  swimming: 'Natación',
  rowing: 'Remo',
  elliptical: 'Elíptica',
  stairclimber: 'Escaladora',
  other_cardio: 'Otro cardio',
};

export function getCardioSubtypeLabel(
  subtype: string,
  locale: AppLocale = getLocale()
): string {
  const map = locale === 'en' ? CARDIO_SUBTYPE_LABELS_EN : CARDIO_SUBTYPE_LABELS_ES;
  return map[subtype] ?? subtype;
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
  longest_distance: 'Longest distance',
  longest_duration: 'Longest session',
  highest_elevation: 'Most elevation gain',
  fastest_pace: 'Fastest pace',
  best_efficiency: 'Best efficiency',
  max_load: 'Highest aerobic load',
};

const CARDIO_RECORD_LABELS_ES: Record<string, string> = {
  longest_distance: 'Mayor distancia',
  longest_duration: 'Sesión más larga',
  highest_elevation: 'Mayor desnivel',
  fastest_pace: 'Ritmo más rápido',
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
