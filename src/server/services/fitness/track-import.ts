import crypto from 'node:crypto';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { FitnessWorkoutDTO, WorkoutHrZonesDTO } from '../../../shared/types.js';
import { formatDateIsoInTz, nowUnix } from '../../utils/time.js';
import {
  mergeAndAnalyzeWorkoutTelemetry,
  parseGpxPayload,
  parseTcxPayload,
  type RawTcxTrackpoint,
} from '../../utils/workout-telemetry.js';
import { getWorkoutById } from './workouts.js';
import type { FitnessDbContext } from './shared.js';

export const MAX_TRACK_IMPORT_BYTES = 16 * 1024 * 1024;

export class TrackImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrackImportError';
  }
}

export interface ImportTrackInput {
  filename?: string;
  content: string;
}

export interface ImportTrackResult {
  workout: FitnessWorkoutDTO;
  duplicate: boolean;
  format: 'gpx' | 'tcx';
  pointsImported: number;
  hasGpsTrack: boolean;
}

function estimateMaxHr(birthDateIso: string | null | undefined, refDateIso: string): number {
  if (birthDateIso && /^\d{4}-\d{2}-\d{2}$/.test(birthDateIso)) {
    const birthYear = Number(birthDateIso.slice(0, 4));
    const refYear = Number(refDateIso.slice(0, 4));
    const age = refYear - birthYear;
    if (Number.isFinite(age) && age >= 12 && age <= 95) {
      return Math.round(208 - 0.7 * age);
    }
  }
  return 190;
}

function computeHrZonesFromTrackpoints(
  points: ReadonlyArray<RawTcxTrackpoint>,
  maxHrBpm: number
): WorkoutHrZonesDTO | null {
  let lightSec = 0;
  let moderateSec = 0;
  let vigorousSec = 0;
  let peakSec = 0;
  let samples = 0;

  for (let i = 0; i < points.length; i += 1) {
    const hr = points[i]!.hrBpm;
    if (hr === null || hr < 40) continue;
    const prevMs = i > 0 ? points[i - 1]!.timeMs : points[i]!.timeMs;
    const dtSec = i === 0 ? 1 : Math.min(30, Math.max(1, (points[i]!.timeMs - prevMs) / 1000));
    const pct = hr / maxHrBpm;
    samples += 1;
    if (pct >= 0.9) peakSec += dtSec;
    else if (pct >= 0.8) vigorousSec += dtSec;
    else if (pct >= 0.7) moderateSec += dtSec;
    else if (pct >= 0.5) lightSec += dtSec;
  }

  const totalSec = Math.round(lightSec + moderateSec + vigorousSec + peakSec);
  if (samples < 5 || totalSec <= 0) return null;
  return {
    lightSec: Math.round(lightSec),
    moderateSec: Math.round(moderateSec),
    vigorousSec: Math.round(vigorousSec),
    peakSec: Math.round(peakSec),
    totalSec,
  };
}

function detectFormat(filename: string | undefined, content: string): 'gpx' | 'tcx' {
  const ext = filename ? path.extname(filename).toLowerCase() : '';
  if (ext === '.gpx') return 'gpx';
  if (ext === '.tcx') return 'tcx';
  const head = content.slice(0, 1024).toLowerCase();
  if (head.includes('<gpx')) return 'gpx';
  if (head.includes('<trainingcenterdatabase')) return 'tcx';
  throw new TrackImportError('Formato no soportado. Sube un archivo .gpx o .tcx válido.');
}

function inferExerciseType(name: string, activityType: string | null): string {
  const hay = `${activityType ?? ''} ${name}`.toUpperCase();
  if (hay.includes('RUN') || hay.includes('CARRER') || hay.includes('CORRER')) return 'RUNNING';
  if (hay.includes('HIK') || hay.includes('SENDER') || hay.includes('TREK')) return 'HIKING';
  if (hay.includes('BIKE') || hay.includes('BIKING') || hay.includes('CYCL') || hay.includes('BICI') || hay.includes('MTB')) {
    return 'BIKING';
  }
  if (hay.includes('WALK') || hay.includes('CAMINAT') || hay.includes('PASEO')) return 'WALKING';
  return 'OTHER';
}

function defaultNameForType(exerciseType: string): string {
  switch (exerciseType) {
    case 'RUNNING':
      return 'Carrera importada';
    case 'HIKING':
      return 'Senderismo importado';
    case 'BIKING':
      return 'Ruta bici importada';
    case 'WALKING':
      return 'Caminata importada';
    default:
      return 'Ruta importada';
  }
}

export function importWorkoutTrack(
  ctx: FitnessDbContext,
  input: ImportTrackInput,
  birthDateIso?: string | null
): ImportTrackResult {
  const content = input.content.trim();
  if (!content) {
    throw new TrackImportError('El archivo está vacío');
  }
  const format = detectFormat(input.filename, content);

  let trackName: string | null = null;
  let activityType: string | null = null;
  let trackpoints: RawTcxTrackpoint[] = [];

  if (format === 'gpx') {
    const parsed = parseGpxPayload(content);
    trackName = parsed.name;
    activityType = parsed.activityType;
    trackpoints = parsed.trackpoints;
  } else {
    trackpoints = parseTcxPayload(content);
    const sportMatch = content.match(/<Activity\s+[^>]*Sport\s*=\s*["']([^"']+)["']/i);
    activityType = sportMatch?.[1] ?? null;
    const notesMatch = content.match(/<Notes>([\s\S]*?)<\/Notes>/i);
    trackName = notesMatch?.[1]?.trim() || null;
  }

  if (trackpoints.length < 2) {
    throw new TrackImportError(
      'No se encontraron suficientes puntos con marca temporal en el archivo (mínimo 2)'
    );
  }

  const startedAtSec = Math.floor(trackpoints[0]!.timeMs / 1000);
  const finishedAtSec = Math.floor(trackpoints[trackpoints.length - 1]!.timeMs / 1000);
  const durationMinutes = Math.max(1, Math.round((finishedAtSec - startedAtSec) / 60));
  const rawDistMeters = trackpoints[trackpoints.length - 1]!.distMeters ?? 0;
  const distanceMeters = rawDistMeters >= 10 ? Math.round(rawDistMeters * 10) / 10 : null;
  const paceSecPerKm =
    distanceMeters !== null && distanceMeters >= 100
      ? Math.round((finishedAtSec - startedAtSec) / (distanceMeters / 1000))
      : null;

  const externalId = `track_${crypto
    .createHash('sha256')
    .update(`${startedAtSec}:${Math.round(rawDistMeters)}`)
    .digest('hex')
    .slice(0, 24)}`;

  const existing = ctx.sqlite
    .prepare(
      "SELECT id FROM fitness_workouts WHERE source = 'track_import' AND external_id = ? LIMIT 1"
    )
    .get(externalId) as { id: number } | undefined;

  if (existing) {
    const workout = getWorkoutById(ctx, existing.id);
    return {
      workout,
      duplicate: true,
      format,
      pointsImported: trackpoints.length,
      hasGpsTrack: workout.hasGps,
    };
  }

  const analyzed = mergeAndAnalyzeWorkoutTelemetry({
    startedAtSec,
    finishedAtSec,
    durationMinutes,
    workoutAvgHrBpm: null,
    workoutDistanceMeters: distanceMeters,
    workoutElevationGainMeters: null,
    workoutSteps: null,
    tcxPoints: trackpoints,
    intradayHrSamples: [],
    intradayDistanceBuckets: [],
    intradayStepsBuckets: [],
    intradayAltitudeBuckets: [],
  });

  const dateIso = formatDateIsoInTz(new Date(startedAtSec * 1000), ctx.timeZone);
  const maxHrEst = estimateMaxHr(birthDateIso, dateIso);
  const hrZones = computeHrZonesFromTrackpoints(trackpoints, maxHrEst);
  const exerciseType = inferExerciseType(trackName ?? input.filename ?? '', activityType);
  const fallbackName = input.filename
    ? path.basename(input.filename, path.extname(input.filename)).trim()
    : '';
  const name = (trackName?.trim() || fallbackName || defaultNameForType(exerciseType)).slice(0, 120);
  const now = nowUnix();

  let workoutId = 0;
  (ctx.sqlite as Database.Database).transaction(() => {
    const insertRes = ctx.sqlite
      .prepare(
        `INSERT INTO fitness_workouts (
           routine_id, name, date_iso, started_at, finished_at, duration_minutes,
           notes, pre_workout, source, external_id, exercise_type,
           avg_hr_bpm, max_hr_bpm, distance_meters, pace_sec_per_km,
           elevation_gain_meters, cadence_avg_spm, has_gps, gps_imported,
           hr_zone_light_sec, hr_zone_moderate_sec, hr_zone_vigorous_sec, hr_zone_peak_sec,
           created_at, updated_at
         ) VALUES (NULL, ?, ?, ?, ?, ?, NULL, 0, 'track_import', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        name,
        dateIso,
        startedAtSec,
        finishedAtSec,
        durationMinutes,
        externalId,
        exerciseType,
        analyzed.summary.avgHrBpm,
        analyzed.summary.maxHrBpm,
        distanceMeters,
        paceSecPerKm,
        analyzed.summary.elevationGainMeters,
        analyzed.summary.avgCadenceSpm,
        analyzed.hasGpsTrack ? 1 : 0,
        analyzed.hasGpsTrack ? 1 : 0,
        hrZones ? hrZones.lightSec : null,
        hrZones ? hrZones.moderateSec : null,
        hrZones ? hrZones.vigorousSec : null,
        hrZones ? hrZones.peakSec : null,
        now,
        now
      );
    workoutId = Number(insertRes.lastInsertRowid);

    ctx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_telemetry (
           workout_id, external_id, has_gps_track, gps_scope_missing, place_label,
           bbox_json, summary_json, splits_json, series_json, fetched_at, updated_at
         ) VALUES (?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        workoutId,
        externalId,
        analyzed.hasGpsTrack ? 1 : 0,
        analyzed.bbox ? JSON.stringify(analyzed.bbox) : null,
        JSON.stringify(analyzed.summary),
        JSON.stringify(analyzed.splits),
        JSON.stringify(analyzed.series),
        now,
        now
      );
  })();

  const workout = getWorkoutById(ctx, workoutId);
  return {
    workout,
    duplicate: false,
    format,
    pointsImported: analyzed.series.length,
    hasGpsTrack: analyzed.hasGpsTrack,
  };
}
