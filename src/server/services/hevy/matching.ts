import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessClimbingRouteDTO,
  FitnessRoutineDTO,
  FitnessWorkoutDTO,
  HevyMappingSuggestionDTO,
  HevyMappingTargetDTO,
  HevyRoutineSyncResultDTO,
  HevyStatusDTO,
  HevyTemplateDTO,
  HevyUnmappedExerciseDTO,
  HevyWorkoutSyncInfoDTO,
  MuscleGroup,
  MuscleSubgroup,
} from '../../../shared/types.js';
import { formatClimbingRouteLabel, NATURAL_CLIMB_LEVELS } from '../../../shared/climbing.js';
import {
  HEVY_EQUIPMENT_CATEGORIES,
  HEVY_MUSCLE_GROUPS,
  type createHevyCustomExerciseSchema,
} from '../../../shared/schemas.js';
import type { z } from 'zod';
import { nowUnix } from '../../utils/time.js';
import type { FitnessService } from '../fitness.js';
import { parseClimbingColorsJson } from '../fitness/climbing.js';
import { SETTING_KEYS, type SettingsService } from '../settings.js';
import type { TrazaMusicService } from '../traza-music.js';
import { formatHevyObsessionDescription, type RecentObsessionTrack } from '../workout-top-track.js';


export const HEVY_API_BASE_URL = 'https://api.hevyapp.com';
export const REQUEST_TIMEOUT_MS = 12_000;
export const ALLOWED_HEVY_RPE = [6, 7, 7.5, 8, 8.5, 9, 9.5, 10] as const;
export const CLIMBING_HEVY_PRIMARY_MUSCLE = 'forearms' as const;
export const CLIMBING_HEVY_OTHER_MUSCLES = ['lats', 'upper_back', 'biceps', 'abdominals'] as const;

export type CreateCustomExerciseInput = z.infer<typeof createHevyCustomExerciseSchema>;

export class HevyApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
    this.name = 'HevyApiError';
  }
}

export interface HevyTemplateRow {
  id: string;
  title: string;
  type: string;
  primary_muscle_group: string;
  secondary_muscles_json: string;
  equipment: string;
  is_custom: number;
  thumbnail_url: string | null;
  updated_at: number;
}

export interface HevyMappingRow {
  exercise_id: number;
  equipment_key: string;
  hevy_template_id: string;
  mapping_source: string;
}

export interface HevyWorkoutSyncRow {
  workout_id: number;
  hevy_workout_id: string | null;
  status: string;
  unmapped_json: string;
  last_error: string | null;
  payload_hash: string | null;
  synced_at: number | null;
}

/**
 * Convierte el RIR de Petao en RPE compatible con el enum cerrado de Hevy (`6, 7..10`).
 */
export function rirToHevyRpe(rir: number | null | undefined): number | null {
  if (rir == null || !Number.isFinite(rir) || rir < 0) return null;
  const raw = 10 - rir;
  if (raw < 5.75) return null;
  const clamped = Math.min(10, Math.max(6, raw));
  let best: number = ALLOWED_HEVY_RPE[0];
  let bestDiff = Infinity;
  for (const candidate of ALLOWED_HEVY_RPE) {
    const diff = Math.abs(clamped - candidate);
    if (diff <= bestDiff) {
      bestDiff = diff;
      best = candidate;
    }
  }
  return best;
}

export function normalizeFitnessText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const ES_TO_EN_PHRASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bpress de banca\b/g, 'bench press'],
  [/\bpress banca\b/g, 'bench press'],
  [/\bpress plano\b/g, 'bench press'],
  [/\bpeso muerto rumano\b/g, 'romanian deadlift'],
  [/\bpeso muerto\b/g, 'deadlift'],
  [/\bsentadilla bulgara\b/g, 'bulgarian split squat'],
  [/\bsentadilla libre\b/g, 'squat'],
  [/\bsentadillas?\b/g, 'squat'],
  [/\bjalon al pecho\b/g, 'lat pulldown'],
  [/\bjalones?\b/g, 'lat pulldown'],
  [/\bdominadas supinas\b/g, 'chin up'],
  [/\bdominadas\b/g, 'pull up'],
  [/\baperturas? de pecho\b/g, 'chest fly butterfly'],
  [/\baperturas?\b/g, 'chest fly'],
  [/\bpeck? deck\b/g, 'butterfly pec deck'],
  [/\bcruces en polea\b/g, 'cable crossover chest fly'],
  [/\bcruces\b/g, 'chest fly'],
  [/\bprensa de piernas\b/g, 'leg press'],
  [/\bprensa\b/g, 'leg press'],
  [/\bextension(?:es)? de piernas?\b/g, 'leg extension'],
  [/\bextension(?:es)? de cuadriceps\b/g, 'leg extension'],
  [/\bflexion(?:es)? de piernas?\b/g, 'leg curl'],
  [/\bcurl femoral\b/g, 'leg curl'],
  [/\bhip thrust\b/g, 'hip thrust'],
  [/\bpress militar\b/g, 'overhead press shoulder press'],
  [/\bpress arnold\b/g, 'arnold press'],
  [/\bcurl predicador\b/g, 'preacher curl'],
  [/\bcurl martillo\b/g, 'hammer curl'],
  [/\belevaciones laterales\b/g, 'lateral raise'],
  [/\belevacion(?:es)? de talones?\b/g, 'standing calf raise'],
  [/\belevacion(?:es)? de talon\b/g, 'standing calf raise'],
  [/\bgemelos?\b/g, 'calf raise'],
  [/\bbiceps en polea\b/g, 'bicep curl cable'],
  [/\bbiceps\b/g, 'bicep curl'],
  [/\bextension(?:es)? de triceps sobre la cabeza\b/g, 'overhead triceps extension'],
  [/\bextension(?:es)? de triceps tras nuca\b/g, 'overhead triceps extension'],
  [/\bextension(?:es)? en polea alta\b/g, 'triceps pushdown triceps extension cable'],
  [/\bsobre la cabeza\b/g, 'overhead'],
  [/\btras nuca\b/g, 'overhead'],
  [/\bpolea alta\b/g, 'pushdown cable'],
  [/\btriceps\b/g, 'triceps'],
  [/\bfondos\b/g, 'dip'],
  [/\bpajaros?\b/g, 'rear delt reverse fly'],
  [/\bextension(?:es)? de muneca inversa\b/g, 'reverse wrist curl'],
  [/\bcurl de muneca\b/g, 'wrist curl'],
  [/\bmuneca\b/g, 'wrist'],
  [/\bflexiones declinadas\b/g, 'decline push up'],
  [/\bflexiones\b/g, 'push up'],
  [/\bcrunch abdominal\b/g, 'crunch'],
  [/\babdominales\b/g, 'crunch'],
  [/\bplancha\b/g, 'plank'],
  [/\brueda abdominal\b/g, 'ab wheel'],
  [/\bremo gironda\b/g, 'seated row cable'],
  [/\bremo en polea\b/g, 'seated row cable'],
  [/\bremos?\b/g, 'row'],
  [/\bencogimientos\b/g, 'shrug'],
  [/\bzancadas\b/g, 'lunge'],
  [/\bpull[\s-]?over\b/g, 'pullover'],
  [/\bface pull\b/g, 'face pull'],
  [/\brotacion externa\b/g, 'external rotation'],
  [/\bisquiotibiales\b/g, 'hamstring'],
  [/\bpelota\b/g, 'ball'],
  [/\ba 1 pierna\b/g, 'single leg'],
  [/\b1 pierna\b/g, 'single leg'],
  [/\buna pierna\b/g, 'single leg'],
  [/\ba 1 brazo\b/g, 'single arm'],
  [/\b1 brazo\b/g, 'single arm'],
  [/\bun brazo\b/g, 'single arm'],
  [/\bunilateral\b/g, 'single arm'],
  [/\bpecho apoyado\b/g, 'chest supported'],
  [/\bapoyado\b/g, 'supported'],
  [/\bagarre estrecho\b/g, 'close grip'],
  [/\bagarre cerrado\b/g, 'close grip'],
  [/\bagarre ancho\b/g, 'wide grip'],
  [/\binclinad[oa]s?\b/g, 'incline'],
  [/\bdeclinad[oa]s?\b/g, 'decline'],
  [/\bsentad[oa]s?\b/g, 'seated'],
  [/\btumbad[oa]s?\b/g, 'lying'],
  [/\bde pie\b/g, 'standing'],
  [/\bde lado\b/g, 'side lying'],
  [/\binvers[oa]s?\b/g, 'reverse'],
  [/\bcon barra\b/g, 'barbell'],
  [/\bbarra\b/g, 'barbell'],
  [/\bcon mancuernas?\b/g, 'dumbbell'],
  [/\bmancuernas?\b/g, 'dumbbell'],
  [/\ben polea\b/g, 'cable'],
  [/\bpolea\b/g, 'cable'],
  [/\ben maquina\b/g, 'machine'],
  [/\bmaquina\b/g, 'machine'],
  [/\bcon banda\b/g, 'band'],
  [/\bbanda\b/g, 'band'],
];

const STOP_WORDS = new Set(['de', 'del', 'la', 'el', 'en', 'con', 'al', 'a', 'los', 'las', 'y', 'o', 'para']);

/**
 * Traduce una consulta o nombre de ejercicio en español a tokens normalizados en inglés compatibles con Hevy.
 */
export function translateEsFitnessText(raw: string): string[] {
  let text = normalizeFitnessText(raw);
  for (const [pattern, replacement] of ES_TO_EN_PHRASES) {
    text = text.replace(pattern, ` ${replacement} `);
  }
  const tokens = text
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !STOP_WORDS.has(t));
  return Array.from(new Set(tokens));
}

export function mapPetaoMusclesToHevy(
  muscleGroup: MuscleGroup,
  primarySubgroups: ReadonlyArray<MuscleSubgroup>
): Set<string> {
  const targets = new Set<string>();
  for (const sg of primarySubgroups) {
    if (sg === 'back_lats') targets.add('lats');
    else if (sg === 'back_upper') targets.add('upper_back');
    else if (sg === 'back_traps') targets.add('traps');
    else if (sg === 'back_erectors') targets.add('lower_back');
    else if (sg === 'hip_adductors') targets.add('adductors');
    else if (sg === 'glutes_med') targets.add('abductors');
  }
  switch (muscleGroup) {
    case 'chest':
      targets.add('chest');
      break;
    case 'back':
      if (targets.size === 0) {
        targets.add('lats');
        targets.add('upper_back');
      }
      break;
    case 'shoulders':
      targets.add('shoulders');
      break;
    case 'biceps':
      targets.add('biceps');
      break;
    case 'triceps':
      targets.add('triceps');
      break;
    case 'forearms':
      targets.add('forearms');
      break;
    case 'quads':
      targets.add('quadriceps');
      break;
    case 'hamstrings':
      targets.add('hamstrings');
      break;
    case 'glutes':
      targets.add('glutes');
      targets.add('quadriceps');
      break;
    case 'calves':
      targets.add('calves');
      break;
    case 'core':
      targets.add('abdominals');
      break;
    case 'cardio':
      targets.add('cardio');
      break;
    case 'full_body':
      targets.add('full_body');
      break;
    default:
      targets.add('other');
      break;
  }
  return targets;
}

const EQUIP_TOKENS = new Set([
  'barbell',
  'dumbbell',
  'cable',
  'machine',
  'band',
  'kettlebell',
  'smith',
]);

const VARIANT_MODIFIERS = [
  'front',
  'close',
  'wide',
  'reverse',
  'incline',
  'decline',
  'single',
  'sumo',
  'box',
  'pause',
  'paused',
  'hack',
  'inverted',
  'behind',
  'split',
  'pistol',
  'jump',
  'belt',
  'gorilla',
] as const;

/**
 * Puntúa una plantilla de Hevy frente a un ejercicio objetivo de Petao (0..1).
 */
export function scoreTemplateMatch(
  target: {
    exerciseName: string;
    muscleGroup: MuscleGroup;
    primarySubgroups: ReadonlyArray<MuscleSubgroup>;
    loadMode: ExerciseLoadMode;
    effectiveEquipment: ExerciseEquipment | null;
  },
  template: HevyTemplateDTO
): { score: number; reason: string } {
  const queryTokens = translateEsFitnessText(target.exerciseName);
  const queryNonEquipTokens = queryTokens.filter((t) => !EQUIP_TOKENS.has(t));
  const titleNorm = normalizeFitnessText(template.title);
  const titleTokens = new Set(titleNorm.split(/\s+/).filter(Boolean));

  if (queryNonEquipTokens.length === 0) {
    return { score: 0, reason: 'Sin tokens comparables' };
  }

  let matchedCount = 0;
  for (const qt of queryNonEquipTokens) {
    if (titleTokens.has(qt)) {
      matchedCount += 1;
      continue;
    }
    // Coincidencia por prefijo para singular/plural (ej. curl/curls, fly/flys)
    for (const tt of titleTokens) {
      if (tt.length >= 4 && qt.length >= 4 && (tt.startsWith(qt) || qt.startsWith(tt))) {
        matchedCount += 0.85;
        break;
      }
    }
  }

  const lexicalCoverage = Math.min(1, matchedCount / queryNonEquipTokens.length);
  const titleTokenHits = Array.from(titleTokens).filter(
    (tt) => !EQUIP_TOKENS.has(tt) && queryNonEquipTokens.includes(tt)
  ).length;
  const titlePrecision =
    titleTokens.size > 0 ? Math.min(1, titleTokenHits / Math.max(1, titleTokens.size - 1)) : 0;

  let score = lexicalCoverage * 0.54 + titlePrecision * 0.12;
  const reasons: string[] = [];

  if (matchedCount > 0) {
    reasons.push('Nombre');
  }

  // Afinidad muscular
  const expectedMuscles = mapPetaoMusclesToHevy(target.muscleGroup, target.primarySubgroups);
  if (expectedMuscles.has(template.primaryMuscleGroup)) {
    score += 0.15;
    reasons.push('Músculo');
  } else if (template.secondaryMuscles.some((m) => expectedMuscles.has(m))) {
    score += 0.05;
  } else if (target.muscleGroup !== 'other') {
    score -= 0.2;
  }

  // Afinidad de equipamiento y modo de carga
  const eq = target.effectiveEquipment;
  const titleHasCable = /\bcable\b/.test(titleNorm);
  const titleHasSmith = /\bsmith\b/.test(titleNorm);

  if (target.loadMode === 'assisted') {
    if (template.type === 'bodyweight_assisted' || /\bassisted\b/.test(titleNorm)) {
      score += 0.22;
      reasons.push('Asistido');
    } else {
      score -= 0.14;
    }
  } else if (eq === 'barbell') {
    if (template.equipment === 'barbell') {
      score += 0.14;
      reasons.push('Barra');
    } else {
      score -= 0.08;
    }
  } else if (eq === 'dumbbell') {
    if (template.equipment === 'dumbbell') {
      score += 0.14;
      reasons.push('Mancuerna');
    } else if (target.muscleGroup === 'core' && template.type === 'bodyweight_weighted') {
      score += 0.14;
      reasons.push('Con peso');
    } else {
      score -= 0.08;
    }
  } else if (eq === 'cable') {
    if (titleHasCable || /\bpushdown\b/.test(titleNorm)) {
      score += 0.16;
      reasons.push('Polea');
    } else {
      score -= 0.12;
    }
  } else if (eq === 'machine') {
    if (template.equipment === 'machine' && !titleHasCable && !titleHasSmith) {
      score += 0.14;
      reasons.push('Máquina');
    } else if (titleHasCable) {
      score -= 0.12;
    } else {
      score -= 0.06;
    }
  } else if (eq === 'bodyweight') {
    if (
      template.equipment === 'none' ||
      template.type === 'reps_only' ||
      template.type === 'bodyweight_weighted'
    ) {
      score += 0.12;
      reasons.push('Corporal');
    }
  } else if (eq === 'band') {
    if (template.equipment === 'resistance_band') {
      score += 0.14;
      reasons.push('Banda');
    }
  } else if (eq === 'kettlebell') {
    if (template.equipment === 'kettlebell') {
      score += 0.14;
      reasons.push('Kettlebell');
    }
  }

  // Desempate a favor de plantillas que nombran explícitamente el equipamiento canónico
  if ((eq === 'barbell' || eq === 'dumbbell' || eq === 'machine') && titleTokens.has(eq)) {
    score += 0.03;
  }

  // Penalizar plantillas sin carga externa cuando el ejercicio de Petao registra peso
  if (
    target.loadMode === 'weight' &&
    eq !== 'bodyweight' &&
    (template.type === 'reps_only' || template.type === 'duration')
  ) {
    score -= 0.25;
  }

  // Penalizar modificadores específicos de variante si el nombre de Petao no los pide
  for (const mod of VARIANT_MODIFIERS) {
    if (titleTokens.has(mod) && !queryNonEquipTokens.includes(mod)) {
      score -= 0.1;
    }
  }

  // Penalización si faltan palabras modificadoras clave (p. ej. "single leg" o "single arm")
  if (queryNonEquipTokens.includes('single') && !titleTokens.has('single')) {
    score -= 0.12;
  }
  if (queryNonEquipTokens.includes('reverse') && !titleTokens.has('reverse')) {
    score -= 0.1;
  }

  return {
    score: Math.max(0, Math.min(1, Math.round(score * 1000) / 1000)),
    reason: reasons.join(' · ') || 'Similitud',
  };
}

export function rowToTemplateDto(row: HevyTemplateRow): HevyTemplateDTO {
  let secondary: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.secondary_muscles_json);
    if (Array.isArray(parsed)) {
      secondary = parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    secondary = [];
  }
  return {
    id: row.id,
    title: row.title,
    type: row.type,
    primaryMuscleGroup: row.primary_muscle_group,
    secondaryMuscles: secondary,
    equipment: row.equipment,
    isCustom: row.is_custom === 1,
    thumbnailUrl: row.thumbnail_url,
  };
}

export function isHevyEquipmentCategory(
  value: string
): value is (typeof HEVY_EQUIPMENT_CATEGORIES)[number] {
  return (HEVY_EQUIPMENT_CATEGORIES as readonly string[]).includes(value);
}

export function isHevyMuscleGroup(value: string): value is (typeof HEVY_MUSCLE_GROUPS)[number] {
  return (HEVY_MUSCLE_GROUPS as readonly string[]).includes(value);
}

/**
 * Construye el título canónico de un ejercicio custom de Hevy para una ruta de escalada.
 */
export function formatClimbingHevyExerciseTitle(
  route: Pick<FitnessClimbingRouteDTO, 'colors' | 'manualGrade'>
): string {
  return `Escalada · ${formatClimbingRouteLabel({
    colors: route.colors,
    manualGrade: route.manualGrade,
  })}`;
}
