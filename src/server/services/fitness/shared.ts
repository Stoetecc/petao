import type Database from 'better-sqlite3';
import type { DrizzleDb } from '../../db/index.js';
import { clamp, round1 } from '../../../shared/math.js';
import type { WorkoutActivityKind } from '../../../shared/types.js';

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export interface FitnessDbContext {
  db: DrizzleDb;
  sqlite: Database.Database;
  timeZone: string;
}

export const STRENGTH_EXERCISE_TYPES = new Set([
  'STRENGTH_TRAINING',
  'WEIGHTS',
  'FREE_WEIGHTS',
  'WEIGHTLIFTING',
  'POWERLIFTING',
  'WEIGHT_MACHINES',
  'FUNCTIONAL_STRENGTH_TRAINING',
  'CALISTHENICS',
  'BODY_WEIGHT',
]);

export const CLIMBING_EXERCISE_TYPES = new Set([
  'INDOOR_CLIMBING',
  'ROCK_CLIMBING',
  'BOULDERING',
  'CLIMBING',
]);

export const WALKING_EXERCISE_TYPES = new Set([
  'WALKING',
  'POWER_WALKING',
  'NORDIC_WALKING',
  'TREADMILL_WALK',
]);

export const ACTIVITY_DISPLAY_ORDER: WorkoutActivityKind[] = [
  'indoor_climbing',
  'strength',
  'walking',
  'other',
];

export function normalizeExerciseName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const UNILATERAL_EXERCISE_RE =
  /\b(unilateral|una mano|1 mano|a una mano|una pierna|1 pierna|a una pierna|one[- ]arm|single[- ]arm|one[- ]leg|single[- ]leg|alterno|alterna|alternating|bulgara|bulgarian|concentrado|concentration|pistol)\b/;

export function isUnilateralExerciseName(exerciseName?: string | null): boolean {
  if (!exerciseName) return false;
  return UNILATERAL_EXERCISE_RE.test(normalizeExerciseName(exerciseName));
}

export function getEquipmentLoadMultiplier(
  equipment: string | null | undefined,
  exerciseName?: string | null
): number {
  return equipment === 'dumbbell' && !isUnilateralExerciseName(exerciseName) ? 2 : 1;
}

export function computeEffectiveSetVolumeKg(
  loadMode: string | null | undefined,
  weightKg: number,
  reps: number,
  equipment: string | null | undefined,
  exerciseName?: string | null
): number {
  if (loadMode !== 'weight' || weightKg <= 0 || reps <= 0) return 0;
  return weightKg * getEquipmentLoadMultiplier(equipment, exerciseName) * reps;
}

export function computeEstimated1Rm(weightKg: number, reps: number): number {
  if (!Number.isFinite(weightKg) || !Number.isFinite(reps) || reps <= 0 || weightKg <= 0) return 0;
  if (reps <= 1) return Math.round(weightKg * reps * 10) / 10;
  const cappedReps = Math.min(reps, 30);
  const effectiveReps = cappedReps <= 15 ? cappedReps : 15 + (cappedReps - 15) * 0.25;
  return Math.round(weightKg * (1 + effectiveReps / 30) * 10) / 10;
}

export function computeTotalSystemEstimated1Rm(
  weightKg: number,
  reps: number,
  equipment: string | null | undefined,
  exerciseName?: string | null
): number {
  return computeEstimated1Rm(weightKg * getEquipmentLoadMultiplier(equipment, exerciseName), reps);
}

export const RIR_ADJUST_CAP = 4;

/**
 * e1RM (Epley) sumando las reps en recámara (RIR): estima la capacidad real aunque la serie fuese submáxima.
 * Si no hay RIR registrado, equivale exactamente a computeEstimated1Rm(weightKg, reps).
 */
export function computeRirAdjustedEstimated1Rm(
  weightKg: number,
  reps: number,
  rir: number | null | undefined
): number {
  const reserve = rir != null && Number.isFinite(rir) ? clamp(rir, 0, RIR_ADJUST_CAP) : 0;
  return computeEstimated1Rm(weightKg, reps + reserve);
}

/**
 * Computes a monotonic performance score for assisted exercises (lower assistance = higher score).
 */
export function computeAssistedPerformanceScore(
  assistKg: number,
  reps: number,
  bodyWeightKg = 85
): number {
  if (reps <= 0) return 0;
  const refBw = Number.isFinite(bodyWeightKg) && bodyWeightKg > 30 ? bodyWeightKg : 85;
  const effectiveVirtualLoad = Math.max(5, refBw - Math.max(0, assistKg));
  return computeEstimated1Rm(effectiveVirtualLoad, reps);
}

export function normalizeOptionalText(val: string | null | undefined): string | null {
  if (val === undefined || val === null) return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeLoadOptions(raw: string[] | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 32);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= 12) break;
  }
  return result;
}

export function parseLoadOptionsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? normalizeLoadOptions(parsed) : [];
  } catch {
    return [];
  }
}

export { round1 };

export function roundHalf(val: number): number {
  return Math.round(val * 2) / 2;
}

export function classifyWorkoutActivity(
  source: string,
  exerciseType: string | null,
  name: string
): WorkoutActivityKind {
  const typeUpper = exerciseType?.trim().toUpperCase() ?? '';
  const normName = normalizeExerciseName(name);

  if (
    CLIMBING_EXERCISE_TYPES.has(typeUpper) ||
    (typeUpper !== 'STAIRCLIMBER' &&
      (normName.includes('escalada') ||
        normName.includes('boulder') ||
        normName.includes('bulder') ||
        normName.includes('rocodromo') ||
        normName.includes('climbing')))
  ) {
    return 'indoor_climbing';
  }

  if (
    source === 'manual' ||
    STRENGTH_EXERCISE_TYPES.has(typeUpper) ||
    normName.includes('fuerza') ||
    normName.includes('pesas') ||
    normName.includes('halterofilia') ||
    normName.includes('powerlifting') ||
    normName.includes('calistenia') ||
    normName.includes('musculacion')
  ) {
    return 'strength';
  }

  if (
    WALKING_EXERCISE_TYPES.has(typeUpper) ||
    normName.includes('caminata') ||
    normName.includes('paseo') ||
    normName.includes('walking')
  ) {
    return 'walking';
  }

  return 'other';
}
