import { clamp } from '../../../shared/math.js';
import type {
  WorkoutKmSplitDTO,
  WorkoutRouteBboxDTO,
  WorkoutTelemetryPointDTO,
  WorkoutTelemetrySummaryDTO,
} from '../../../shared/types.js';

export const MAX_TELEMETRY_SERIES_POINTS = 720;

export interface RawTcxTrackpoint {
  timeMs: number;
  lat: number | null;
  lon: number | null;
  altMeters: number | null;
  distMeters: number | null;
  hrBpm: number | null;
  cadenceSpm: number | null;
}

export interface IntradayHrSample {
  timeMs: number;
  bpm: number;
}

export interface IntradayStepsBucket {
  startMs: number;
  endMs: number;
  count: number;
}

export interface IntradayDistanceBucket {
  startMs: number;
  endMs: number;
  millimeters: number;
}

export interface IntradayAltitudeBucket {
  startMs: number;
  endMs: number;
  gainMillimeters: number;
}

export interface MergeWorkoutTelemetryParams {
  startedAtSec: number;
  finishedAtSec: number | null;
  durationMinutes: number;
  workoutDistanceMeters: number | null;
  workoutElevationGainMeters: number | null;
  workoutSteps: number | null;
  workoutAvgHrBpm: number | null;
  tcxPoints: RawTcxTrackpoint[];
  intradayHrSamples: IntradayHrSample[];
  intradayStepsBuckets: IntradayStepsBucket[];
  intradayDistanceBuckets: IntradayDistanceBucket[];
  intradayAltitudeBuckets: IntradayAltitudeBucket[];
}

export interface AnalyzedWorkoutTelemetry {
  hasGpsTrack: boolean;
  bbox: WorkoutRouteBboxDTO | null;
  summary: WorkoutTelemetrySummaryDTO;
  splits: WorkoutKmSplitDTO[];
  series: WorkoutTelemetryPointDTO[];
}

export function round6(v: number): number {
  return Math.round(v * 1_000_000) / 1_000_000;
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return R * c;
}


export const MIN_SAFE_EPOCH_MS = Date.UTC(1970, 0, 1);
export const MAX_SAFE_EPOCH_MS = Date.UTC(2100, 11, 31, 23, 59, 59);
export const MAX_TCX_DISTANCE_METERS = 500_000;
export const MAX_KM_SPLITS = 500;

export function safeIsoFromUnixSec(unixSec: number): string {
  const ms = Number.isFinite(unixSec) ? unixSec * 1000 : 0;
  const clamped = clamp(ms, MIN_SAFE_EPOCH_MS, MAX_SAFE_EPOCH_MS);
  return new Date(clamped).toISOString();
}
