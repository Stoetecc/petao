import type Database from 'better-sqlite3';
import { safeJsonParse } from '../../../shared/math.js';
import type {
  WorkoutHrZonesDTO,
  WorkoutKmSplitDTO,
  WorkoutRouteBboxDTO,
  WorkoutTelemetryPointDTO,
  WorkoutTelemetryResponseDTO,
  WorkoutTelemetrySummaryDTO,
} from '../../../shared/types.js';
import { nowUnix } from '../../utils/time.js';
import {
  mergeAndAnalyzeWorkoutTelemetry,
  parseTcxPayload,
  type IntradayAltitudeBucket,
  type IntradayDistanceBucket,
  type IntradayHrSample,
  type IntradayStepsBucket,
  type RawTcxTrackpoint,
} from '../../utils/workout-telemetry.js';
import type { FitnessService } from '../fitness.js';
import type { SettingsService } from '../settings.js';
import { GOOGLE_HEALTH_API_BASE, type GoogleHealthApiClient } from './client.js';
import { emptyTelemetrySummary, extractExerciseExtendedFields } from './parsers.js';

export interface TelemetryContext {
  sqlite: Database.Database;
  settings: SettingsService;
  fitnessService: FitnessService;
  apiClient: GoogleHealthApiClient;
  fetchImpl: typeof fetch;
}

interface CachedTelemetryRow {
  workout_id: number;
  external_id?: string | null;
  has_gps_track: number;
  gps_scope_missing: number;
  place_label: string | null;
  bbox_json: string | null;
  summary_json: string;
  splits_json: string;
  series_json: string;
  fetched_at: number;
}

async function resolvePlaceLabel(
  ctx: TelemetryContext,
  lat: number,
  lon: number
): Promise<string | null> {
  if (!ctx.settings.getInternal().reverseGeocodeEnabled) return null;
  try {
    // Truncado a 3 decimales (~110 m): conserva barrio/parque sin exponer portal ni edificio exacto
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&zoom=14&accept-language=es`;
    const res = await ctx.fetchImpl(url, {
      headers: { 'User-Agent': 'Petao/1.4 (self-hosted fitness tracker)' },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { address?: Record<string, unknown> };
    const addr = json.address;
    if (!addr || typeof addr !== 'object') return null;

    const pickStr = (...keys: string[]): string | null => {
      for (const k of keys) {
        const val = addr[k];
        if (typeof val === 'string' && val.trim()) return val.trim();
      }
      return null;
    };

    const area = pickStr('suburb', 'neighbourhood', 'quarter', 'city_district', 'hamlet', 'park');
    const city = pickStr('city', 'town', 'village', 'municipality', 'county');
    if (area && city && area.toLowerCase() !== city.toLowerCase()) {
      return `${area} · ${city}`.slice(0, 120);
    }
    return (city ?? area)?.slice(0, 120) ?? null;
  } catch {
    return null;
  }
}

function buildCachedTelemetryDto(
  workout: ReturnType<FitnessService['getWorkoutById']>,
  row: CachedTelemetryRow
): WorkoutTelemetryResponseDTO {
  const summary = {
    ...emptyTelemetrySummary(),
    ...safeJsonParse<Partial<WorkoutTelemetrySummaryDTO>>(row.summary_json, {}),
  };
  const splits = safeJsonParse<WorkoutKmSplitDTO[]>(row.splits_json, []);
  const series = safeJsonParse<WorkoutTelemetryPointDTO[]>(row.series_json, []);
  const bbox = safeJsonParse<WorkoutRouteBboxDTO | null>(row.bbox_json, null);

  return {
    workoutId: workout.id,
    available: series.length > 0 || row.has_gps_track === 1 || workout.hrZones !== null,
    fromCache: true,
    hasGpsExpected: workout.hasGps,
    hasGpsTrack: row.has_gps_track === 1,
    gpsScopeMissing: row.gps_scope_missing === 1,
    placeLabel: row.place_label ?? workout.routePlaceLabel,
    deviceName: workout.deviceName,
    hrZones: workout.hrZones,
    bbox,
    summary,
    splits,
    series,
    sourceError: null,
    fetchedAt: row.fetched_at,
  };
}

export async function getOrSyncWorkoutTelemetryImpl(
  ctx: TelemetryContext,
  workoutId: number,
  opts: { refresh?: boolean } = {}
): Promise<WorkoutTelemetryResponseDTO> {
  const workout = ctx.fitnessService.getWorkoutById(workoutId);
  const rawExternalId =
    workout.source === 'google_health'
      ? workout.externalId
      : workout.linkedSource === 'google_health'
        ? workout.linkedExternalId
        : null;

  const cached = ctx.sqlite
    .prepare(
      `SELECT workout_id, external_id, has_gps_track, gps_scope_missing, place_label,
              bbox_json, summary_json, splits_json, series_json, fetched_at
       FROM fitness_workout_telemetry
       WHERE workout_id = ?
       LIMIT 1`
    )
    .get(workoutId) as CachedTelemetryRow | undefined;

  const locationScopeGranted = ctx.apiClient.hasLocationScope();
  if (
    cached &&
    !opts.refresh &&
    !(cached.gps_scope_missing === 1 && locationScopeGranted)
  ) {
    return buildCachedTelemetryDto(workout, cached);
  }

  const cfg = ctx.settings.getInternal();
  const hasGhAuth = Boolean(cfg.googleHealthRefreshToken || cfg.googleHealthAccessToken);
  const hasValidDpResource = Boolean(rawExternalId && /^users\/[^/]+\//.test(rawExternalId));
  if (!rawExternalId || !hasGhAuth || !hasValidDpResource) {
    if (cached) return buildCachedTelemetryDto(workout, cached);
    return {
      workoutId: workout.id,
      available: false,
      fromCache: false,
      hasGpsExpected: workout.hasGps,
      hasGpsTrack: false,
      gpsScopeMissing: false,
      placeLabel: workout.routePlaceLabel,
      deviceName: workout.deviceName,
      hrZones: workout.hrZones,
      bbox: null,
      summary: emptyTelemetrySummary(),
      splits: [],
      series: [],
      sourceError: !rawExternalId
        ? 'Sesión sin vínculo con Google Health'
        : !hasValidDpResource
          ? 'ID de sesión de Google Health no compatible con telemetría'
          : 'Google Health no está vinculado en Ajustes',
      fetchedAt: null,
    };
  }

  const dpPath = rawExternalId.replace(/^users\/[^/]+\//, 'users/me/');
  let sourceError: string | null = null;
  let dpMetadataLoaded = false;
  let tcxTransientError = false;
  let hasGpsExpected = workout.hasGps;
  let deviceName = workout.deviceName;
  let hrZones: WorkoutHrZonesDTO | null = workout.hrZones;
  let gpsScopeMissing = false;
  let tcxPoints: RawTcxTrackpoint[] = [];
  let intradayHrSamples: IntradayHrSample[] = [];
  let intradayStepsBuckets: IntradayStepsBucket[] = [];
  let intradayDistanceBuckets: IntradayDistanceBucket[] = [];
  let intradayAltitudeBuckets: IntradayAltitudeBucket[] = [];

  try {
    const accessToken = await ctx.apiClient.getValidAccessToken();

    // 1. Metadata fresca del dataPoint (hasGps, dispositivo, zonas FC)
    try {
      const dpRes = await ctx.apiClient.fetchWithRateLimitRetry(
        `${GOOGLE_HEALTH_API_BASE}/${dpPath}`,
        (tok) => ({ headers: { Authorization: `Bearer ${tok}` } }),
        accessToken
      );
      if (dpRes.ok) {
        dpMetadataLoaded = true;
        const dpJson = (await dpRes.json()) as Record<string, unknown>;
        const exObj = (dpJson.exercise ?? dpJson) as Record<string, unknown>;
        const ext = extractExerciseExtendedFields(dpJson, exObj);
        if (ext.hasGps !== null) hasGpsExpected = ext.hasGps;
        if (ext.deviceName) deviceName = ext.deviceName;
        if (
          ext.hrZoneLightSec !== null ||
          ext.hrZoneModerateSec !== null ||
          ext.hrZoneVigorousSec !== null ||
          ext.hrZonePeakSec !== null
        ) {
          const lightSec = Math.max(0, ext.hrZoneLightSec ?? 0);
          const moderateSec = Math.max(0, ext.hrZoneModerateSec ?? 0);
          const vigorousSec = Math.max(0, ext.hrZoneVigorousSec ?? 0);
          const peakSec = Math.max(0, ext.hrZonePeakSec ?? 0);
          const totalSec = lightSec + moderateSec + vigorousSec + peakSec;
          if (totalSec > 0) {
            hrZones = { lightSec, moderateSec, vigorousSec, peakSec, totalSec };
          }
        }
      } else if (dpRes.status >= 500 || dpRes.status === 429) {
        sourceError = `Sesión HTTP ${dpRes.status}`;
      }
    } catch (err) {
      sourceError =
        err instanceof Error ? err.message : 'No se pudo consultar la sesión en Google Health';
    }

    // 2. Intentar descargar el track GPS TCX si la sesión tiene GPS
    if (hasGpsExpected) {
      try {
        const tcxRes = await ctx.apiClient.fetchWithRateLimitRetry(
          `${GOOGLE_HEALTH_API_BASE}/${dpPath}:exportExerciseTcx?alt=media`,
          (tok) => ({ headers: { Authorization: `Bearer ${tok}` } }),
          accessToken
        );
        if (tcxRes.ok) {
          const rawTcx = await tcxRes.text();
          tcxPoints = parseTcxPayload(rawTcx);
        } else if (tcxRes.status === 403) {
          gpsScopeMissing = true;
        } else if (tcxRes.status === 404) {
          gpsScopeMissing = false;
        } else {
          tcxTransientError = true;
          sourceError = sourceError ?? `TCX HTTP ${tcxRes.status}`;
        }
      } catch (err) {
        tcxTransientError = true;
        sourceError = sourceError ?? (err instanceof Error ? err.message : 'Error descargando GPS');
      }
    }

    // 3. Consultar series intradía en paralelo en la ventana de la sesión (acotada a 12 h)
    const effectiveEndSec =
      workout.finishedAt && workout.finishedAt > workout.startedAt
        ? Math.min(workout.startedAt + 12 * 3600, workout.finishedAt)
        : workout.startedAt + Math.min(12 * 60, Math.max(1, workout.durationMinutes)) * 60;

    const startIso = new Date(workout.startedAt * 1000).toISOString();
    const endPlus2sIso = new Date((effectiveEndSec + 2) * 1000).toISOString();
    const startMinSec = Math.floor(workout.startedAt / 60) * 60;
    const endMinSec = Math.ceil(effectiveEndSec / 60) * 60;
    const startMinIso = new Date(startMinSec * 1000).toISOString();
    const endMinIso = new Date(endMinSec * 1000).toISOString();

    const tcxHasDistAndAlt =
      tcxPoints.length >= 2 &&
      tcxPoints.some((p) => p.distMeters !== null && p.distMeters > 0) &&
      tcxPoints.some((p) => p.altMeters !== null);
    const shouldFetchDistAlt =
      !tcxHasDistAndAlt && ((workout.distanceMeters ?? 0) > 0 || hasGpsExpected);

    const [hrRaw, stepsRaw, distRaw, altRaw] = await Promise.all([
      ctx.apiClient.fetchIntradayFilteredPoints(
        accessToken,
        'heart-rate',
        `heart_rate.sample_time.physical_time >= "${startIso}" AND heart_rate.sample_time.physical_time < "${endPlus2sIso}"`,
        500,
        30
      ),
      ctx.apiClient.fetchIntradayFilteredPoints(
        accessToken,
        'steps',
        `steps.interval.start_time >= "${startMinIso}" AND steps.interval.start_time < "${endMinIso}"`,
        500,
        8
      ),
      shouldFetchDistAlt
        ? ctx.apiClient.fetchIntradayFilteredPoints(
            accessToken,
            'distance',
            `distance.interval.start_time >= "${startMinIso}" AND distance.interval.start_time < "${endMinIso}"`,
            500,
            8
          )
        : Promise.resolve([]),
      shouldFetchDistAlt
        ? ctx.apiClient.fetchIntradayFilteredPoints(
            accessToken,
            'altitude',
            `altitude.interval.start_time >= "${startMinIso}" AND altitude.interval.start_time < "${endMinIso}"`,
            500,
            8
          )
        : Promise.resolve([]),
    ]);

    intradayHrSamples = hrRaw
      .map((item) => {
        const dp = (item.dataPoint ?? item) as Record<string, unknown>;
        const hrObj = (dp.heartRate ?? dp) as Record<string, unknown>;
        const sampleTime = (hrObj.sampleTime ?? dp.sampleTime ?? {}) as Record<string, unknown>;
        const timeMs = Date.parse(String(sampleTime.physicalTime ?? ''));
        const bpm = Number(hrObj.beatsPerMinute);
        if (!Number.isFinite(timeMs) || !Number.isFinite(bpm) || bpm < 30 || bpm > 240) return null;
        return { timeMs, bpm: Math.round(bpm) };
      })
      .filter((x): x is IntradayHrSample => x !== null);

    intradayStepsBuckets = stepsRaw
      .map((item) => {
        const dp = (item.dataPoint ?? item) as Record<string, unknown>;
        const stObj = (dp.steps ?? dp) as Record<string, unknown>;
        const iv = (stObj.interval ?? dp.interval ?? {}) as Record<string, unknown>;
        const sMs = Date.parse(String(iv.startTime ?? ''));
        const eMs = Date.parse(String(iv.endTime ?? ''));
        const count = Number(stObj.count);
        if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs <= sMs || !Number.isFinite(count)) {
          return null;
        }
        return { startMs: sMs, endMs: eMs, count: Math.max(0, Math.round(count)) };
      })
      .filter((x): x is IntradayStepsBucket => x !== null);

    if (shouldFetchDistAlt) {
      intradayDistanceBuckets = distRaw
        .map((item) => {
          const dp = (item.dataPoint ?? item) as Record<string, unknown>;
          const dObj = (dp.distance ?? dp) as Record<string, unknown>;
          const iv = (dObj.interval ?? dp.interval ?? {}) as Record<string, unknown>;
          const sMs = Date.parse(String(iv.startTime ?? ''));
          const eMs = Date.parse(String(iv.endTime ?? ''));
          const millimeters = Number(dObj.millimeters);
          if (
            !Number.isFinite(sMs) ||
            !Number.isFinite(eMs) ||
            eMs <= sMs ||
            !Number.isFinite(millimeters)
          ) {
            return null;
          }
          return { startMs: sMs, endMs: eMs, millimeters: Math.max(0, millimeters) };
        })
        .filter((x): x is IntradayDistanceBucket => x !== null);

      intradayAltitudeBuckets = altRaw
        .map((item) => {
          const dp = (item.dataPoint ?? item) as Record<string, unknown>;
          const aObj = (dp.altitude ?? dp) as Record<string, unknown>;
          const iv = (aObj.interval ?? dp.interval ?? {}) as Record<string, unknown>;
          const sMs = Date.parse(String(iv.startTime ?? ''));
          const eMs = Date.parse(String(iv.endTime ?? ''));
          const gainMillimeters = Number(aObj.gainMillimeters);
          if (
            !Number.isFinite(sMs) ||
            !Number.isFinite(eMs) ||
            eMs <= sMs ||
            !Number.isFinite(gainMillimeters)
          ) {
            return null;
          }
          return { startMs: sMs, endMs: eMs, gainMillimeters: Math.max(0, gainMillimeters) };
        })
        .filter((x): x is IntradayAltitudeBucket => x !== null);
    }
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : 'Error consultando telemetría de Google Health';
    if (cached) {
      return { ...buildCachedTelemetryDto(workout, cached), sourceError: errMsg };
    }
    return {
      workoutId: workout.id,
      available: workout.hrZones !== null,
      fromCache: false,
      hasGpsExpected,
      hasGpsTrack: false,
      gpsScopeMissing: false,
      placeLabel: workout.routePlaceLabel,
      deviceName,
      hrZones,
      bbox: null,
      summary: emptyTelemetrySummary(),
      splits: [],
      series: [],
      sourceError: errMsg,
      fetchedAt: null,
    };
  }

  const analyzed = mergeAndAnalyzeWorkoutTelemetry({
    startedAtSec: workout.startedAt,
    finishedAtSec: workout.finishedAt,
    durationMinutes: workout.durationMinutes,
    workoutDistanceMeters: workout.distanceMeters,
    workoutElevationGainMeters: workout.elevationGainMeters,
    workoutSteps: workout.steps,
    workoutAvgHrBpm: workout.avgHrBpm,
    tcxPoints,
    intradayHrSamples,
    intradayStepsBuckets,
    intradayDistanceBuckets,
    intradayAltitudeBuckets,
  });

  // Protect existing good GPS cache from transient failures on refresh=1
  if (
    cached &&
    cached.has_gps_track === 1 &&
    !analyzed.hasGpsTrack &&
    (tcxTransientError || sourceError !== null)
  ) {
    return {
      ...buildCachedTelemetryDto(workout, cached),
      sourceError: sourceError ?? 'No se pudo actualizar la ruta GPS; se conserva la caché previa',
    };
  }

  // Do not permanently cache an empty result caused by a transient error
  const shouldSkipCachePersist =
    !cached &&
    sourceError !== null &&
    !gpsScopeMissing &&
    analyzed.series.length === 0 &&
    !analyzed.hasGpsTrack;

  let placeLabel = cached?.place_label ?? workout.routePlaceLabel ?? null;
  if (analyzed.bbox && (!placeLabel || opts.refresh)) {
    const midLat = (analyzed.bbox.minLat + analyzed.bbox.maxLat) / 2;
    const midLon = (analyzed.bbox.minLon + analyzed.bbox.maxLon) / 2;
    const resolved = await resolvePlaceLabel(ctx, midLat, midLon);
    if (resolved) placeLabel = resolved;
  }

  const now = nowUnix();
  if (!shouldSkipCachePersist && ctx.sqlite.open) {
    ctx.sqlite.transaction(() => {
      ctx.sqlite
        .prepare(
          `INSERT INTO fitness_workout_telemetry (
             workout_id, external_id, has_gps_track, gps_scope_missing, place_label,
             bbox_json, summary_json, splits_json, series_json, fetched_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(workout_id) DO UPDATE SET
             external_id = excluded.external_id,
             has_gps_track = excluded.has_gps_track,
             gps_scope_missing = excluded.gps_scope_missing,
             place_label = COALESCE(excluded.place_label, fitness_workout_telemetry.place_label),
             bbox_json = excluded.bbox_json,
             summary_json = excluded.summary_json,
             splits_json = excluded.splits_json,
             series_json = excluded.series_json,
             fetched_at = excluded.fetched_at,
             updated_at = excluded.updated_at`
        )
        .run(
          workout.id,
          rawExternalId,
          analyzed.hasGpsTrack ? 1 : 0,
          gpsScopeMissing ? 1 : 0,
          placeLabel,
          analyzed.bbox ? JSON.stringify(analyzed.bbox) : null,
          JSON.stringify(analyzed.summary),
          JSON.stringify(analyzed.splits),
          JSON.stringify(analyzed.series),
          now,
          now
        );

      ctx.sqlite
        .prepare(
          `UPDATE fitness_workouts
           SET has_gps = CASE WHEN ? = 1 OR ? = 1 THEN ? ELSE has_gps END,
               gps_imported = CASE WHEN ? = 1 THEN 1 ELSE gps_imported END,
               route_place_label = COALESCE(?, route_place_label),
               device_name = COALESCE(?, device_name),
               avg_hr_bpm = COALESCE(avg_hr_bpm, ?),
               max_hr_bpm = COALESCE(?, max_hr_bpm),
               cadence_avg_spm = COALESCE(?, cadence_avg_spm),
               elevation_gain_meters = CASE
                 WHEN elevation_gain_meters IS NULL OR elevation_gain_meters <= 0
                 THEN COALESCE(?, elevation_gain_meters)
                 ELSE elevation_gain_meters
               END,
               hr_zone_light_sec = COALESCE(?, hr_zone_light_sec),
               hr_zone_moderate_sec = COALESCE(?, hr_zone_moderate_sec),
               hr_zone_vigorous_sec = COALESCE(?, hr_zone_vigorous_sec),
               hr_zone_peak_sec = COALESCE(?, hr_zone_peak_sec),
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          dpMetadataLoaded ? 1 : 0,
          analyzed.hasGpsTrack ? 1 : 0,
          hasGpsExpected || analyzed.hasGpsTrack ? 1 : 0,
          analyzed.hasGpsTrack ? 1 : 0,
          placeLabel,
          deviceName,
          analyzed.summary.avgHrBpm,
          analyzed.summary.maxHrBpm,
          analyzed.summary.avgCadenceSpm,
          analyzed.summary.elevationGainMeters,
          hrZones ? hrZones.lightSec : null,
          hrZones ? hrZones.moderateSec : null,
          hrZones ? hrZones.vigorousSec : null,
          hrZones ? hrZones.peakSec : null,
          now,
          workout.id
        );
    })();
  }

  return {
    workoutId: workout.id,
    available: analyzed.series.length > 0 || analyzed.hasGpsTrack || hrZones !== null,
    fromCache: false,
    hasGpsExpected,
    hasGpsTrack: analyzed.hasGpsTrack,
    gpsScopeMissing,
    placeLabel,
    deviceName,
    hrZones,
    bbox: analyzed.bbox,
    summary: analyzed.summary,
    splits: analyzed.splits,
    series: analyzed.series,
    sourceError,
    fetchedAt: shouldSkipCachePersist ? null : now,
  };
}
