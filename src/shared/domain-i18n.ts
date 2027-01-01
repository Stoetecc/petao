import {
  DEFAULT_TAG_BY_SLUG,
  DISCOMFORT_SEVERITY_LABELS,
  DISCOMFORT_ZONE_BY_ID,
} from './checkins.js';
import { CLIMBING_LEVEL_BY_ID } from './climbing.js';
import type { AppLocale } from './i18n.js';
import { MUSCLE_GROUP_LABELS, MUSCLE_SUBGROUP_BY_ID } from './muscle-taxonomy.js';
import type {
  ClimbingColorId,
  DiscomfortSeverity,
  DiscomfortZoneId,
  MuscleGroup,
  MuscleSubgroup,
} from './types.js';

export const MUSCLE_GROUP_LABELS_EN: Record<MuscleGroup, string> = {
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

export function getLocalizedMuscleGroupLabel(
  group: MuscleGroup,
  locale: AppLocale = 'es'
): string {
  return locale === 'en' ? MUSCLE_GROUP_LABELS_EN[group] : MUSCLE_GROUP_LABELS[group];
}

export const MUSCLE_SUBGROUP_LABELS_EN: Record<
  MuscleSubgroup,
  { label: string; shortLabel: string; functionHint: string }
> = {
  chest_upper: {
    label: 'Upper chest (clavicular)',
    shortLabel: 'Upper chest',
    functionHint: 'Incline press, low-to-high cable flyes',
  },
  chest_mid: {
    label: 'Mid chest (sternocostal)',
    shortLabel: 'Mid chest',
    functionHint: 'Flat bench press, dips & neutral flyes',
  },
  chest_lower: {
    label: 'Lower chest (costal)',
    shortLabel: 'Lower chest',
    functionHint: 'Dips, decline press & high-to-low flyes',
  },
  back_lats: {
    label: 'Lats (vertical pull)',
    shortLabel: 'Lats',
    functionHint: 'Pull-ups, pulldowns & close-grip pullovers',
  },
  back_upper: {
    label: 'Upper back & rhomboids',
    shortLabel: 'Upper back',
    functionHint: 'Wide chest-supported rows & face pulls',
  },
  back_traps: {
    label: 'Upper traps',
    shortLabel: 'Upper traps',
    functionHint: 'Shrugs & heavy loaded carries',
  },
  back_erectors: {
    label: 'Spinal erectors (lower back)',
    shortLabel: 'Erectors',
    functionHint: 'Deadlifts, RDLs & back extensions',
  },
  shoulders_front: {
    label: 'Anterior deltoid',
    shortLabel: 'Front delt',
    functionHint: 'Overhead press & front raises',
  },
  shoulders_side: {
    label: 'Lateral deltoid',
    shortLabel: 'Side delt',
    functionHint: 'Dumbbell or cable lateral raises',
  },
  shoulders_rear: {
    label: 'Posterior deltoid',
    shortLabel: 'Rear delt',
    functionHint: 'Reverse flyes & face pulls',
  },
  shoulders_rotator_serratus: {
    label: 'Rotator cuff & serratus',
    shortLabel: 'Rot. / Serratus',
    functionHint: 'External rotations & serratus punches',
  },
  biceps_long: {
    label: 'Biceps long head',
    shortLabel: 'Biceps long',
    functionHint: 'Incline curls & behind-the-back curls',
  },
  biceps_short: {
    label: 'Biceps short head',
    shortLabel: 'Biceps short',
    functionHint: 'Preacher curls & wide-grip curls',
  },
  biceps_brachialis: {
    label: 'Brachialis & brachioradialis',
    shortLabel: 'Brachialis',
    functionHint: 'Hammer curls & reverse curls',
  },
  triceps_long: {
    label: 'Triceps long head (overhead)',
    shortLabel: 'Triceps long',
    functionHint: 'Overhead extensions & skull crushers',
  },
  triceps_lateral_medial: {
    label: 'Triceps lateral & medial',
    shortLabel: 'Triceps lat/med',
    functionHint: 'Cable pushdowns & close-grip press',
  },
  forearms_flexors: {
    label: 'Wrist flexors & grip',
    shortLabel: 'Grip flex.',
    functionHint: 'Wrist curls, dead hangs & farmer carries',
  },
  forearms_extensors: {
    label: 'Wrist extensors (antagonist)',
    shortLabel: 'Wrist ext.',
    functionHint: 'Reverse wrist curls & finger extensions',
  },
  quads_vasti: {
    label: 'Vasti (squat & press)',
    shortLabel: 'Quad vasti',
    functionHint: 'Squats, leg press & split squats',
  },
  quads_rectus: {
    label: 'Rectus femoris (leg extension)',
    shortLabel: 'Rectus fem.',
    functionHint: 'Leg extensions & sissy squats',
  },
  hamstrings_hinge: {
    label: 'Hamstrings (hip hinge)',
    shortLabel: 'Ham. hinge',
    functionHint: 'RDLs, good mornings & deadlifts',
  },
  hamstrings_curl: {
    label: 'Hamstrings (knee flexion)',
    shortLabel: 'Leg curl',
    functionHint: 'Seated or lying leg curls',
  },
  glutes_max: {
    label: 'Gluteus maximus',
    shortLabel: 'Glute max',
    functionHint: 'Hip thrusts, deep squats & lunges',
  },
  glutes_med: {
    label: 'Gluteus medius (abduction)',
    shortLabel: 'Glute med',
    functionHint: 'Abductions, lateral walks & single-leg work',
  },
  hip_adductors: {
    label: 'Hip adductors',
    shortLabel: 'Adductors',
    functionHint: 'Adductor machine & Copenhagen planks',
  },
  calves_gastrocnemius: {
    label: 'Gastrocnemius (straight knee)',
    shortLabel: 'Gastroc.',
    functionHint: 'Standing calf raises (straight knee)',
  },
  calves_soleus: {
    label: 'Soleus (bent knee)',
    shortLabel: 'Soleus',
    functionHint: 'Seated calf raises (bent knee)',
  },
  calves_tibialis: {
    label: 'Tibialis anterior',
    shortLabel: 'Tibialis',
    functionHint: 'Tibialis raises & heel walks',
  },
  core_rectus: {
    label: 'Rectus abdominis (flexion)',
    shortLabel: 'Abs',
    functionHint: 'Cable crunches & hanging leg raises',
  },
  core_anti_extension: {
    label: 'Deep core (anti-extension)',
    shortLabel: 'Anti-ext.',
    functionHint: 'Ab wheel, planks & dead bugs',
  },
  core_obliques: {
    label: 'Obliques & anti-rotation',
    shortLabel: 'Obliques',
    functionHint: 'Pallof presses, side planks & woodchops',
  },
};

export function getLocalizedMuscleSubgroupLabel(
  id: MuscleSubgroup,
  locale: AppLocale = 'es'
): { label: string; shortLabel: string; functionHint: string } {
  if (locale === 'en') {
    return (
      MUSCLE_SUBGROUP_LABELS_EN[id] ?? {
        label: id,
        shortLabel: id,
        functionHint: '',
      }
    );
  }
  const es = MUSCLE_SUBGROUP_BY_ID[id];
  return es
    ? { label: es.label, shortLabel: es.shortLabel, functionHint: es.functionHint }
    : { label: id, shortLabel: id, functionHint: '' };
}

export const DISCOMFORT_ZONE_EN: Record<DiscomfortZoneId, { label: string; shortLabel: string }> = {
  fingers_pulleys: { label: 'Fingers / pulleys', shortLabel: 'Fingers' },
  forearm: { label: 'Forearm', shortLabel: 'Forearm' },
  wrist: { label: 'Wrist', shortLabel: 'Wrist' },
  elbow: { label: 'Elbow', shortLabel: 'Elbow' },
  shoulder: { label: 'Shoulder', shortLabel: 'Shoulder' },
  lower_back: { label: 'Lower back', shortLabel: 'Lower back' },
  hip: { label: 'Hip', shortLabel: 'Hip' },
  knee: { label: 'Knee', shortLabel: 'Knee' },
};

export function getLocalizedDiscomfortZoneLabel(
  id: DiscomfortZoneId,
  locale: AppLocale = 'es'
): { label: string; shortLabel: string } {
  if (locale === 'en') {
    return DISCOMFORT_ZONE_EN[id] ?? { label: id, shortLabel: id };
  }
  const es = DISCOMFORT_ZONE_BY_ID[id];
  return es ? { label: es.label, shortLabel: es.shortLabel } : { label: id, shortLabel: id };
}

export const DISCOMFORT_SEVERITY_EN: Record<DiscomfortSeverity, string> = {
  1: 'Mild',
  2: 'Moderate',
  3: 'High',
};

export function getLocalizedDiscomfortSeverityLabel(
  severity: DiscomfortSeverity,
  locale: AppLocale = 'es'
): string {
  return locale === 'en' ? DISCOMFORT_SEVERITY_EN[severity] : DISCOMFORT_SEVERITY_LABELS[severity];
}

export const BUILTIN_TAG_LABELS_EN: Record<string, string> = {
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
 * Devuelve el nombre visible de una etiqueta builtin.
 * Si es `en` y conserva el nombre por defecto en español (sin renombrar por el usuario), se traduce.
 */
export function getLocalizedBuiltinTagLabel(
  slug: string,
  currentLabel: string,
  locale: AppLocale = 'es'
): string {
  if (locale === 'en') {
    const defaultDef = DEFAULT_TAG_BY_SLUG[slug];
    const enLabel = BUILTIN_TAG_LABELS_EN[slug];
    if (defaultDef && enLabel && currentLabel === defaultDef.label) {
      return enLabel;
    }
  }
  return currentLabel;
}

export const CLIMBING_LEVEL_EN: Record<ClimbingColorId, { color: string; level: string }> = {
  blue: { color: 'Blue', level: 'Start' },
  green: { color: 'Green', level: 'Beginner' },
  orange: { color: 'Orange', level: 'Basic' },
  yellow: { color: 'Yellow', level: 'Intermediate' },
  purple: { color: 'Purple', level: 'Advanced' },
  red: { color: 'Red', level: 'Refinement' },
  black: { color: 'Black', level: 'Competition' },
};

export function getLocalizedClimbingColorLabel(
  id: ClimbingColorId,
  locale: AppLocale = 'es'
): string {
  return locale === 'en'
    ? (CLIMBING_LEVEL_EN[id]?.color ?? id)
    : (CLIMBING_LEVEL_BY_ID[id]?.colorEs ?? id);
}

export function getLocalizedClimbingLevelLabel(
  id: ClimbingColorId,
  locale: AppLocale = 'es'
): string {
  return locale === 'en'
    ? (CLIMBING_LEVEL_EN[id]?.level ?? id)
    : (CLIMBING_LEVEL_BY_ID[id]?.levelEs ?? id);
}

export function formatLocalizedClimbingRouteLabel(
  route: { colors: ReadonlyArray<ClimbingColorId>; manualGrade?: string | null },
  locale: AppLocale = 'es'
): string {
  const colorPart = route.colors.map((c) => getLocalizedClimbingColorLabel(c, locale)).join(' / ');
  const grade = route.manualGrade?.trim() || '';
  if (colorPart && grade) return `${colorPart} · ${grade}`;
  if (colorPart) return colorPart;
  if (grade) return grade;
  return locale === 'en' ? 'Unrated' : 'Sin grado';
}

export function formatLocalizedClimbingRouteShortBadge(
  route: { colors: ReadonlyArray<ClimbingColorId>; manualGrade?: string | null },
  locale: AppLocale = 'es'
): string {
  const grade = route.manualGrade?.trim();
  if (grade) return grade;
  if (route.colors.length > 0) {
    return route.colors.map((c) => getLocalizedClimbingColorLabel(c, locale)).join('/');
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

export function getLocalizedCardioSubtypeLabel(
  subtype: string,
  locale: AppLocale = 'es'
): string {
  const map = locale === 'en' ? CARDIO_SUBTYPE_LABELS_EN : CARDIO_SUBTYPE_LABELS_ES;
  return map[subtype] ?? subtype;
}
