import type Database from 'better-sqlite3';
import {
  classifyWorkoutActivity,
  round1,
  type FitnessDbContext,
} from '../shared.js';
import type { WorkoutActivityKind } from '../../../../shared/types.js';

const LINK_MAX_GAP_SECONDS = 7200;

export function getLinkableExternalKind(
  exerciseType: string | null | undefined,
  name: string
): 'strength' | 'indoor_climbing' | null {
  const kind = classifyWorkoutActivity('google_health', exerciseType ?? null, name);
  if (kind === 'strength' || kind === 'indoor_climbing') return kind;
  return null;
}

export function getManualWorkoutKind(
  exerciseType: string | null | undefined,
  name: string
): 'strength' | 'indoor_climbing' {
  return classifyWorkoutActivity('manual', exerciseType ?? null, name) === 'indoor_climbing'
    ? 'indoor_climbing'
    : 'strength';
}

export function effectiveIntervalEnd(
  startedAt: number,
  finishedAt: number | null,
  durationMinutes: number
): number {
  if (finishedAt && finishedAt >= startedAt) return finishedAt;
  return startedAt + Math.max(0, durationMinutes) * 60;
}

export function computeIntervalGap(
  startA: number,
  endA: number,
  startB: number,
  endB: number
): { overlap: number; gap: number } {
  const normEndA = Math.max(startA, endA);
  const normEndB = Math.max(startB, endB);
  if (startA <= normEndB && startB <= normEndA) {
    return {
      overlap: Math.max(0, Math.min(normEndA, normEndB) - Math.max(startA, startB)),
      gap: 0,
    };
  }
  return {
    overlap: 0,
    gap: Math.min(Math.abs(startA - normEndB), Math.abs(startB - normEndA)),
  };
}

export function reassignTelemetryIfMissing(
  sqlite: Database.Database,
  fromWorkoutId: number,
  toWorkoutId: number
): void {
  if (fromWorkoutId === toWorkoutId) return;
  const hasTarget = sqlite
    .prepare('SELECT 1 FROM fitness_workout_telemetry WHERE workout_id = ? LIMIT 1')
    .get(toWorkoutId);
  if (hasTarget) return;
  sqlite
    .prepare('UPDATE fitness_workout_telemetry SET workout_id = ? WHERE workout_id = ?')
    .run(toWorkoutId, fromWorkoutId);
}

export function findMatchingExternalWorkout(
  sqlite: Database.Database,
  kind: 'strength' | 'indoor_climbing',
  dateIso: string,
  startedAt: number,
  finishedAt: number | null,
  durationMinutes: number
): {
  id: number;
  source: string;
  external_id: string;
  exercise_type: string | null;
  started_at: number;
  finished_at: number | null;
  duration_minutes: number;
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
  matchedBySameDate: boolean;
} | null {
  const targetEnd = effectiveIntervalEnd(startedAt, finishedAt, durationMinutes);
  const candidates = sqlite
    .prepare(
      `SELECT id, source, external_id, name, exercise_type, date_iso, started_at, finished_at,
              duration_minutes, calories_kcal, avg_hr_bpm, distance_meters,
              pace_sec_per_km, elevation_gain_meters, steps, active_zone_minutes,
              has_gps, gps_imported, route_place_label, device_name, max_hr_bpm, cadence_avg_spm,
              hr_zone_light_sec, hr_zone_moderate_sec,
              hr_zone_vigorous_sec, hr_zone_peak_sec
       FROM fitness_workouts
       WHERE source = 'google_health'
         AND external_id IS NOT NULL
         AND (ABS(started_at - ?) <= 86400 OR date_iso = ?)`
    )
    .all(startedAt, dateIso) as Array<{
    id: number;
    source: string;
    external_id: string;
    name: string;
    exercise_type: string | null;
    date_iso: string;
    started_at: number;
    finished_at: number | null;
    duration_minutes: number;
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
  }>;

  const validSameKind = candidates.filter(
    (c) =>
      getLinkableExternalKind(c.exercise_type, c.name) === kind &&
      (c.duration_minutes >= 3 || c.calories_kcal != null)
  );

  const byTimeWindow = validSameKind
    .map((c) => {
      const cEnd = effectiveIntervalEnd(c.started_at, c.finished_at, c.duration_minutes);
      const { overlap, gap } = computeIntervalGap(startedAt, targetEnd, c.started_at, cEnd);
      return { c, overlap, gap };
    })
    .filter((x) => x.gap <= LINK_MAX_GAP_SECONDS)
    .sort((a, b) => {
      const aReal = a.c.duration_minutes >= 5 ? 0 : 1;
      const bReal = b.c.duration_minutes >= 5 ? 0 : 1;
      if (aReal !== bReal) return aReal - bReal;
      if (b.overlap !== a.overlap) return b.overlap - a.overlap;
      if (a.gap !== b.gap) return a.gap - b.gap;
      return b.c.duration_minutes - a.c.duration_minutes;
    });

  if (byTimeWindow[0]) {
    return { ...byTimeWindow[0].c, matchedBySameDate: false };
  }

  // Fallback en mismo date_iso cuando la sesión se registra a posteriori en el día
  const bySameDate = validSameKind
    .filter((c) => c.date_iso === dateIso)
    .sort((a, b) => {
      const aReal = a.duration_minutes >= 5 ? 0 : 1;
      const bReal = b.duration_minutes >= 5 ? 0 : 1;
      if (aReal !== bReal) return aReal - bReal;
      const diffA = Math.abs(a.started_at - startedAt);
      const diffB = Math.abs(b.started_at - startedAt);
      if (diffA !== diffB) return diffA - diffB;
      return b.duration_minutes - a.duration_minutes;
    });

  return bySameDate[0] ? { ...bySameDate[0], matchedBySameDate: true } : null;
}

export interface ManualLinkCandidateRow {
  id: number;
  name: string;
  exercise_type: string | null;
  date_iso: string;
  started_at: number;
  finished_at: number | null;
  duration_minutes: number;
}

export function selectMatchingManualWorkoutFromCandidates(
  candidates: ReadonlyArray<ManualLinkCandidateRow>,
  kind: 'strength' | 'indoor_climbing',
  dateIso: string,
  startedAt: number,
  finishedAt: number | null,
  durationMinutes: number
): { id: number; duration_minutes: number; started_at: number; matchedBySameDate: boolean } | null {
  const extEnd = effectiveIntervalEnd(startedAt, finishedAt, durationMinutes);
  const sameKind = candidates.filter(
    (m) =>
      (Math.abs(m.started_at - startedAt) <= 86400 || m.date_iso === dateIso) &&
      getManualWorkoutKind(m.exercise_type, m.name) === kind
  );

  const byTimeWindow = sameKind
    .map((m) => {
      const mEnd = effectiveIntervalEnd(m.started_at, m.finished_at, m.duration_minutes);
      const { overlap, gap } = computeIntervalGap(startedAt, extEnd, m.started_at, mEnd);
      return { m, overlap, gap };
    })
    .filter((x) => x.gap <= LINK_MAX_GAP_SECONDS)
    .sort((a, b) => {
      if (b.overlap !== a.overlap) return b.overlap - a.overlap;
      return a.gap - b.gap;
    });

  if (byTimeWindow[0]) {
    return { ...byTimeWindow[0].m, matchedBySameDate: false };
  }

  const bySameDate = sameKind
    .filter((m) => m.date_iso === dateIso)
    .sort((a, b) => Math.abs(a.started_at - startedAt) - Math.abs(b.started_at - startedAt));

  return bySameDate[0] ? { ...bySameDate[0], matchedBySameDate: true } : null;
}

export function findMatchingManualWorkout(
  sqlite: Database.Database,
  kind: 'strength' | 'indoor_climbing',
  dateIso: string,
  startedAt: number,
  finishedAt: number | null,
  durationMinutes: number
): { id: number; duration_minutes: number; started_at: number; matchedBySameDate: boolean } | null {
  const candidates = sqlite
    .prepare(
      `SELECT id, name, exercise_type, date_iso, started_at, finished_at, duration_minutes
       FROM fitness_workouts
       WHERE source = 'manual'
         AND linked_external_id IS NULL
         AND (ABS(started_at - ?) <= 86400 OR date_iso = ?)`
    )
    .all(startedAt, dateIso) as ManualLinkCandidateRow[];

  return selectMatchingManualWorkoutFromCandidates(
    candidates,
    kind,
    dateIso,
    startedAt,
    finishedAt,
    durationMinutes
  );
}
