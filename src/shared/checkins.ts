import type { MuscleGroup } from './types.js';

export const DISCOMFORT_ZONE_IDS = [
  'fingers_pulleys',
  'forearm',
  'wrist',
  'elbow',
  'shoulder',
  'lower_back',
  'hip',
  'knee',
] as const;

export type DiscomfortZoneId = (typeof DISCOMFORT_ZONE_IDS)[number];

export type DiscomfortSeverity = 1 | 2 | 3;

export type DailyDiscomfortMap = Partial<Record<DiscomfortZoneId, DiscomfortSeverity>>;

export interface DiscomfortZoneDef {
  id: DiscomfortZoneId;
  label: string;
  shortLabel: string;
  affectedMuscles: readonly MuscleGroup[];
  affectsClimbing: boolean;
}

export const DISCOMFORT_ZONES: readonly DiscomfortZoneDef[] = [
  {
    id: 'fingers_pulleys',
    label: 'Dedos / poleas',
    shortLabel: 'Dedos',
    affectedMuscles: ['forearms', 'back', 'biceps'],
    affectsClimbing: true,
  },
  {
    id: 'forearm',
    label: 'Antebrazo',
    shortLabel: 'Antebrazo',
    affectedMuscles: ['forearms', 'back', 'biceps'],
    affectsClimbing: true,
  },
  {
    id: 'wrist',
    label: 'Muñeca',
    shortLabel: 'Muñeca',
    affectedMuscles: ['forearms', 'chest', 'shoulders', 'biceps', 'triceps'],
    affectsClimbing: true,
  },
  {
    id: 'elbow',
    label: 'Codo',
    shortLabel: 'Codo',
    affectedMuscles: ['biceps', 'triceps', 'back', 'chest'],
    affectsClimbing: true,
  },
  {
    id: 'shoulder',
    label: 'Hombro',
    shortLabel: 'Hombro',
    affectedMuscles: ['shoulders', 'chest', 'back'],
    affectsClimbing: true,
  },
  {
    id: 'lower_back',
    label: 'Lumbar',
    shortLabel: 'Lumbar',
    affectedMuscles: ['back', 'hamstrings', 'glutes', 'quads', 'core'],
    affectsClimbing: false,
  },
  {
    id: 'hip',
    label: 'Cadera',
    shortLabel: 'Cadera',
    affectedMuscles: ['quads', 'hamstrings', 'glutes'],
    affectsClimbing: false,
  },
  {
    id: 'knee',
    label: 'Rodilla',
    shortLabel: 'Rodilla',
    affectedMuscles: ['quads', 'hamstrings', 'glutes', 'calves'],
    affectsClimbing: false,
  },
] as const;

export const DISCOMFORT_ZONE_BY_ID: Record<DiscomfortZoneId, DiscomfortZoneDef> = {
  fingers_pulleys: DISCOMFORT_ZONES[0]!,
  forearm: DISCOMFORT_ZONES[1]!,
  wrist: DISCOMFORT_ZONES[2]!,
  elbow: DISCOMFORT_ZONES[3]!,
  shoulder: DISCOMFORT_ZONES[4]!,
  lower_back: DISCOMFORT_ZONES[5]!,
  hip: DISCOMFORT_ZONES[6]!,
  knee: DISCOMFORT_ZONES[7]!,
};

export const DISCOMFORT_SEVERITY_LABELS: Record<DiscomfortSeverity, string> = {
  1: 'Leve',
  2: 'Moderada',
  3: 'Alta',
};

export const DAILY_TAG_CATEGORIES = [
  'stimulants_sleep',
  'health_context',
  'nutrition_recovery',
  'custom',
] as const;

export type DailyTagCategory = (typeof DAILY_TAG_CATEGORIES)[number];

export const TAG_CATEGORIES: Record<DailyTagCategory, string> = {
  stimulants_sleep: 'Estímulos y sueño',
  health_context: 'Salud y contexto',
  nutrition_recovery: 'Nutrición y recuperación',
  custom: 'Personalizadas',
};

export const DAILY_TAG_COLORS = [
  'amber',
  'rose',
  'orange',
  'indigo',
  'sky',
  'violet',
  'zinc',
  'emerald',
  'teal',
  'cyan',
] as const;

export type DailyTagColor = (typeof DAILY_TAG_COLORS)[number];

export interface DefaultDailyTagDef {
  slug: string;
  label: string;
  category: DailyTagCategory;
  color: DailyTagColor;
  sortOrder: number;
  expectedEffect: 'negative' | 'positive' | 'neutral';
}

export const DEFAULT_DAILY_TAGS: readonly DefaultDailyTagDef[] = [
  // Estímulos y sueño
  {
    slug: 'pre_workout',
    label: 'Pre-entreno',
    category: 'stimulants_sleep',
    color: 'amber',
    sortOrder: 10,
    expectedEffect: 'negative',
  },
  {
    slug: 'cafeina_tarde',
    label: 'Cafeína tarde',
    category: 'stimulants_sleep',
    color: 'amber',
    sortOrder: 20,
    expectedEffect: 'negative',
  },
  {
    slug: 'te_tarde',
    label: 'Té tarde',
    category: 'stimulants_sleep',
    color: 'amber',
    sortOrder: 25,
    expectedEffect: 'neutral',
  },
  {
    slug: 'alcohol',
    label: 'Alcohol',
    category: 'stimulants_sleep',
    color: 'rose',
    sortOrder: 30,
    expectedEffect: 'negative',
  },
  {
    slug: 'cena_tardia',
    label: 'Cena tardía',
    category: 'stimulants_sleep',
    color: 'orange',
    sortOrder: 40,
    expectedEffect: 'negative',
  },
  {
    slug: 'pantallas_tarde',
    label: 'Pantallas tarde',
    category: 'stimulants_sleep',
    color: 'indigo',
    sortOrder: 50,
    expectedEffect: 'negative',
  },
  {
    slug: 'siesta',
    label: 'Siesta',
    category: 'stimulants_sleep',
    color: 'sky',
    sortOrder: 60,
    expectedEffect: 'positive',
  },
  // Salud y contexto
  {
    slug: 'enfermo',
    label: 'Enfermo',
    category: 'health_context',
    color: 'rose',
    sortOrder: 70,
    expectedEffect: 'negative',
  },
  {
    slug: 'estres_alto',
    label: 'Estrés alto',
    category: 'health_context',
    color: 'rose',
    sortOrder: 80,
    expectedEffect: 'negative',
  },
  {
    slug: 'viaje',
    label: 'Viaje',
    category: 'health_context',
    color: 'violet',
    sortOrder: 90,
    expectedEffect: 'negative',
  },
  {
    slug: 'calor_extremo',
    label: 'Calor extremo',
    category: 'health_context',
    color: 'orange',
    sortOrder: 100,
    expectedEffect: 'negative',
  },
  {
    slug: 'medicacion',
    label: 'Medicación',
    category: 'health_context',
    color: 'zinc',
    sortOrder: 110,
    expectedEffect: 'neutral',
  },
  // Nutrición y recuperación
  {
    slug: 'creatina',
    label: 'Creatina',
    category: 'nutrition_recovery',
    color: 'emerald',
    sortOrder: 120,
    expectedEffect: 'positive',
  },
  {
    slug: 'magnesio',
    label: 'Magnesio',
    category: 'nutrition_recovery',
    color: 'teal',
    sortOrder: 130,
    expectedEffect: 'positive',
  },
  {
    slug: 'hidratacion_baja',
    label: 'Hidratación baja',
    category: 'nutrition_recovery',
    color: 'amber',
    sortOrder: 140,
    expectedEffect: 'negative',
  },
  {
    slug: 'deficit_calorico',
    label: 'Déficit calórico',
    category: 'nutrition_recovery',
    color: 'cyan',
    sortOrder: 150,
    expectedEffect: 'neutral',
  },
  {
    slug: 'superavit',
    label: 'Superávit',
    category: 'nutrition_recovery',
    color: 'emerald',
    sortOrder: 160,
    expectedEffect: 'positive',
  },
  {
    slug: 'movilidad',
    label: 'Movilidad',
    category: 'nutrition_recovery',
    color: 'emerald',
    sortOrder: 170,
    expectedEffect: 'positive',
  },
] as const;

export const DEFAULT_TAG_BY_SLUG: Record<string, DefaultDailyTagDef> = Object.fromEntries(
  DEFAULT_DAILY_TAGS.map((t) => [t.slug, t])
);

export const CONFOUNDER_TAG_SLUGS = [
  'alcohol',
  'viaje',
  'cena_tardia',
  'cafeina_tarde',
  'te_tarde',
  'enfermo',
  'estres_alto',
] as const;

export const BEDTIME_SENSITIVE_TAG_SLUGS = [
  'cafeina_tarde',
  'te_tarde',
  'cena_tardia',
  'pantallas_tarde',
] as const;

export const AFTERNOON_STIMULANT_TAG_SLUGS = [
  'cafeina_tarde',
  'te_tarde',
] as const;

export const AFTERNOON_PRE_WORKOUT_CUTOFF_HOUR = 16;

export const POSITIVE_RECOVERY_TAG_SLUGS = [
  'magnesio',
  'movilidad',
  'siesta',
  'creatina',
] as const;

export function normalizeTagSlug(raw: string): string {
  const ascii = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  const underscored = ascii
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return underscored.slice(0, 32).replace(/_+$/g, '');
}

export function isValidDiscomfortZoneId(val: string): val is DiscomfortZoneId {
  return (DISCOMFORT_ZONE_IDS as readonly string[]).includes(val);
}

export function normalizeDiscomfortMap(raw: unknown): DailyDiscomfortMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: DailyDiscomfortMap = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!isValidDiscomfortZoneId(key)) continue;
    if (val === 1 || val === 2 || val === 3) {
      out[key] = val;
    }
  }
  return out;
}

export function getAffectedMusclesForDiscomforts(discomforts: DailyDiscomfortMap): {
  muscles: Map<MuscleGroup, DiscomfortSeverity>;
  climbingMaxSeverity: DiscomfortSeverity | null;
  maxSeverity: DiscomfortSeverity | null;
  zonesByMuscle: Map<MuscleGroup, Array<{ zone: DiscomfortZoneId; label: string; severity: DiscomfortSeverity }>>;
  climbingZones: Array<{ zone: DiscomfortZoneId; label: string; severity: DiscomfortSeverity }>;
} {
  const muscles = new Map<MuscleGroup, DiscomfortSeverity>();
  const zonesByMuscle = new Map<
    MuscleGroup,
    Array<{ zone: DiscomfortZoneId; label: string; severity: DiscomfortSeverity }>
  >();
  const climbingZones: Array<{ zone: DiscomfortZoneId; label: string; severity: DiscomfortSeverity }> = [];
  let climbingMaxSeverity: DiscomfortSeverity | null = null;
  let maxSeverity: DiscomfortSeverity | null = null;

  for (const zoneId of DISCOMFORT_ZONE_IDS) {
    const severity = discomforts[zoneId];
    if (!severity) continue;
    const def = DISCOMFORT_ZONE_BY_ID[zoneId];
    if (maxSeverity === null || severity > maxSeverity) {
      maxSeverity = severity;
    }
    if (def.affectsClimbing) {
      climbingZones.push({ zone: zoneId, label: def.label, severity });
      if (climbingMaxSeverity === null || severity > climbingMaxSeverity) {
        climbingMaxSeverity = severity;
      }
    }
    for (const mg of def.affectedMuscles) {
      const prev = muscles.get(mg);
      if (!prev || severity > prev) {
        muscles.set(mg, severity);
      }
      const list = zonesByMuscle.get(mg) ?? [];
      list.push({ zone: zoneId, label: def.label, severity });
      zonesByMuscle.set(mg, list);
    }
  }

  return {
    muscles,
    climbingMaxSeverity,
    maxSeverity,
    zonesByMuscle,
    climbingZones,
  };
}
