import type {
  ExerciseEquipment,
  WorkoutHrZonesDTO,
  WorkoutPerceivedDifficulty,
  WorkoutSetType,
} from '../../../../shared/types.js';
import type { ClimbingRouteInput } from '../climbing.js';

export interface WorkoutSetInput {
  exerciseId: number;
  equipment?: ExerciseEquipment | null;
  setNumber?: number;
  setType?: WorkoutSetType;
  weightKg?: number;
  loadLabel?: string | null;
  reps?: number;
  rir?: number | null;
  isCompleted?: boolean;
  completedAt?: number | null;
  blockNote?: string | null;
}

export interface CreateWorkoutInput {
  sessionKind?: 'strength' | 'indoor_climbing';
  routineId?: number | null;
  clientRequestId?: string | null;
  name: string;
  dateIso?: string;
  startedAt?: number;
  finishedAt?: number | null;
  durationMinutes?: number;
  notes?: string | null;
  perceivedDifficulty?: WorkoutPerceivedDifficulty | null;
  preWorkout?: boolean;
  isDeload?: boolean;
  sets?: WorkoutSetInput[];
  climbingRoutes?: ClimbingRouteInput[];
}

export interface UpdateWorkoutInput {
  sessionKind?: 'strength' | 'indoor_climbing';
  routineId?: number | null;
  name?: string;
  dateIso?: string;
  startedAt?: number;
  finishedAt?: number | null;
  durationMinutes?: number;
  notes?: string | null;
  perceivedDifficulty?: WorkoutPerceivedDifficulty | null;
  preWorkout?: boolean;
  isDeload?: boolean;
  sets?: WorkoutSetInput[];
  climbingRoutes?: ClimbingRouteInput[];
}

export interface UpsertExternalWorkoutInput {
  source: string;
  externalId: string;
  name: string;
  exerciseType?: string | null;
  dateIso: string;
  startedAt: number;
  finishedAt?: number | null;
  durationMinutes: number;
  notes?: string | null;
  caloriesKcal?: number | null;
  avgHrBpm?: number | null;
  distanceMeters?: number | null;
  paceSecPerKm?: number | null;
  elevationGainMeters?: number | null;
  steps?: number | null;
  activeZoneMinutes?: number | null;
  hasGps?: boolean | null;
  deviceName?: string | null;
  hrZoneLightSec?: number | null;
  hrZoneModerateSec?: number | null;
  hrZoneVigorousSec?: number | null;
  hrZonePeakSec?: number | null;
}

export interface WorkoutRowRaw {
  id: number;
  routine_id: number | null;
  routine_name: string | null;
  name: string;
  date_iso: string;
  started_at: number;
  finished_at: number | null;
  duration_minutes: number;
  notes: string | null;
  perceived_difficulty: string | null;
  pre_workout: number;
  is_deload?: number;
  source: string;
  external_id: string | null;
  linked_source: string | null;
  linked_external_id: string | null;
  exercise_type: string | null;
  calories_kcal: number | null;
  avg_hr_bpm: number | null;
  distance_meters: number | null;
  pace_sec_per_km: number | null;
  elevation_gain_meters: number | null;
  steps: number | null;
  active_zone_minutes: number | null;
  has_gps: number | null;
  gps_imported: number;
  route_place_label: string | null;
  device_name: string | null;
  max_hr_bpm: number | null;
  cadence_avg_spm: number | null;
  hr_zone_light_sec: number | null;
  hr_zone_moderate_sec: number | null;
  hr_zone_vigorous_sec: number | null;
  hr_zone_peak_sec: number | null;
  created_at: number;
  updated_at: number;
}

export function buildHrZonesDto(row: {
  hr_zone_light_sec: number | null;
  hr_zone_moderate_sec: number | null;
  hr_zone_vigorous_sec: number | null;
  hr_zone_peak_sec: number | null;
}): WorkoutHrZonesDTO | null {
  if (
    row.hr_zone_light_sec == null &&
    row.hr_zone_moderate_sec == null &&
    row.hr_zone_vigorous_sec == null &&
    row.hr_zone_peak_sec == null
  ) {
    return null;
  }
  const lightSec = Math.max(0, Math.round(row.hr_zone_light_sec ?? 0));
  const moderateSec = Math.max(0, Math.round(row.hr_zone_moderate_sec ?? 0));
  const vigorousSec = Math.max(0, Math.round(row.hr_zone_vigorous_sec ?? 0));
  const peakSec = Math.max(0, Math.round(row.hr_zone_peak_sec ?? 0));
  const totalSec = lightSec + moderateSec + vigorousSec + peakSec;
  if (totalSec <= 0) return null;
  return { lightSec, moderateSec, vigorousSec, peakSec, totalSec };
}
