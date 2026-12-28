/**
 * Umbrales del filtro híbrido para descartar caminatas ligeras auto-detectadas
 * por Google Health / wearables que corresponden a NEAT diario
 * y no a sesiones de ejercicio intencional.
 */
export const WALK_FILTER_THRESHOLDS = {
  minDurationMinutes: 30,
  maxBriskPaceSecPerKm: 630, // 10:30 min/km (~5,7 km/h)
  minActiveZoneMinutes: 15,
  minAvgHrBpmFallback: 115, // Solo cuando activeZoneMinutes == null
  minElevationGainMeters: 150,
  longDurationMinutes: 60,
  longDistanceMeters: 5000,
} as const;

const EXPLICIT_WALKING_TYPES = new Set([
  'POWER_WALKING',
  'NORDIC_WALKING',
  'TREADMILL_WALK',
  'HIKING',
]);

export interface ExternalWorkoutFilterInput {
  source?: string | null;
  exerciseType?: string | null;
  name: string;
  durationMinutes: number;
  distanceMeters?: number | null;
  paceSecPerKm?: number | null;
  avgHrBpm?: number | null;
  activeZoneMinutes?: number | null;
  elevationGainMeters?: number | null;
}

function normalizeNameForWalkCheck(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function isGenericWalkingWorkout(exerciseType: string | null | undefined, name: string): boolean {
  const typeUpper = (exerciseType ?? '').trim().toUpperCase();
  if (EXPLICIT_WALKING_TYPES.has(typeUpper)) {
    return false;
  }
  if (typeUpper === 'WALKING') {
    return true;
  }
  if (typeUpper === '') {
    const normName = normalizeNameForWalkCheck(name);
    return (
      normName.includes('caminata') ||
      normName.includes('paseo') ||
      normName.includes('walking')
    );
  }
  return false;
}

/**
 * Determina si una sesión externa sincronizada debe persistirse en `fitness_workouts`.
 * Las sesiones manuales, los tipos explícitos (`POWER_WALKING`, `HIKING`, etc.) y el
 * resto de deportes pasan siempre; las caminatas genéricas (`WALKING`) deben cumplir
 * al menos 30 min y una señal de ritmo, esfuerzo cardiovascular, desnivel o volumen.
 */
export function shouldStoreExternalWorkout(input: ExternalWorkoutFilterInput): boolean {
  if (input.source === 'manual') {
    return true;
  }

  if (!isGenericWalkingWorkout(input.exerciseType, input.name)) {
    return true;
  }

  const { durationMinutes, distanceMeters, paceSecPerKm, avgHrBpm, activeZoneMinutes, elevationGainMeters } =
    input;

  if (!Number.isFinite(durationMinutes) || durationMinutes < WALK_FILTER_THRESHOLDS.minDurationMinutes) {
    return false;
  }

  const effectivePaceSecPerKm =
    paceSecPerKm != null && Number.isFinite(paceSecPerKm) && paceSecPerKm > 0
      ? paceSecPerKm
      : distanceMeters != null && Number.isFinite(distanceMeters) && distanceMeters >= 100
        ? (durationMinutes * 60) / (distanceMeters / 1000)
        : null;

  if (
    effectivePaceSecPerKm != null &&
    effectivePaceSecPerKm <= WALK_FILTER_THRESHOLDS.maxBriskPaceSecPerKm
  ) {
    return true;
  }

  if (
    activeZoneMinutes != null &&
    Number.isFinite(activeZoneMinutes) &&
    activeZoneMinutes >= WALK_FILTER_THRESHOLDS.minActiveZoneMinutes
  ) {
    return true;
  }

  if (
    activeZoneMinutes == null &&
    avgHrBpm != null &&
    Number.isFinite(avgHrBpm) &&
    avgHrBpm >= WALK_FILTER_THRESHOLDS.minAvgHrBpmFallback
  ) {
    return true;
  }

  if (
    elevationGainMeters != null &&
    Number.isFinite(elevationGainMeters) &&
    elevationGainMeters >= WALK_FILTER_THRESHOLDS.minElevationGainMeters
  ) {
    return true;
  }

  if (
    durationMinutes >= WALK_FILTER_THRESHOLDS.longDurationMinutes ||
    (distanceMeters != null &&
      Number.isFinite(distanceMeters) &&
      distanceMeters >= WALK_FILTER_THRESHOLDS.longDistanceMeters)
  ) {
    return true;
  }

  return false;
}
