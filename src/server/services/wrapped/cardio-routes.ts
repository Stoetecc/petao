import type Database from 'better-sqlite3';
import type { AppLocale } from '../../../shared/i18n.js';
import { mean, round2, safeJsonParse } from '../../../shared/math.js';
import type {
  AnnualWrappedPayloadDTO,
  CardioActivitySubtype,
  CardioBestEffortDistanceId,
  WorkoutActivityKind,
  WorkoutTelemetryPointDTO,
} from '../../../shared/types.js';
import {
  CARDIO_BEST_EFFORT_TARGETS,
  computeBestEffortsFromSeries,
} from '../../utils/workout-telemetry.js';
import {
  classifyCardioSubtype,
  computeAerobicEfficiencyMetersPerBeat,
  isCardioOrRouteWorkout,
} from '../fitness/cardio-overview.js';
import { round1 } from '../fitness/shared.js';

export interface WrappedCardioWorkoutInput {
  id: number;
  name: string;
  date_iso: string;
  duration_minutes: number;
  source: string;
  exercise_type: string | null;
  avg_hr_bpm: number | null;
  distance_meters: number | null;
  elevation_gain_meters: number | null;
  activityKind: WorkoutActivityKind;
  setsCount: number;
  routesCount: number;
}

/**
 * Agrega métricas anuales de rutas GPS, cardio, Best Efforts y eficiencia aeróbica (m/latido).
 * Devuelve `null` si el año no tiene sesiones cardio/ruta.
 */
export function aggregateAnnualCardioRoutes(
  sqlite: Database.Database,
  year: number,
  workouts: WrappedCardioWorkoutInput[],
  locale: AppLocale = 'es'
): NonNullable<AnnualWrappedPayloadDTO['cardioRoutes']> | null {
  const telemetryMap = new Map<number, { hasGps: boolean; summaryJson: string | null }>();
  // Pre-filtrar IDs candidatos potenciales (los que no tienen series de fuerza ni vías)
  const potentialIds = workouts
    .filter((w) => w.setsCount === 0 && w.routesCount === 0)
    .map((w) => w.id);
  for (let i = 0; i < potentialIds.length; i += 400) {
    const slice = potentialIds.slice(i, i + 400);
    const placeholders = slice.map(() => '?').join(',');
    const rows = sqlite
      .prepare(
        `SELECT workout_id, has_gps_track, summary_json
         FROM fitness_workout_telemetry
         WHERE workout_id IN (${placeholders})`
      )
      .all(...slice) as Array<{
      workout_id: number;
      has_gps_track: number;
      summary_json: string | null;
    }>;
    for (const r of rows) {
      telemetryMap.set(r.workout_id, {
        hasGps: r.has_gps_track === 1,
        summaryJson: r.summary_json,
      });
    }
  }
  const selectSeriesByIdStmt = sqlite.prepare(
    'SELECT series_json FROM fitness_workout_telemetry WHERE workout_id = ? LIMIT 1'
  );

  const candidates = workouts.filter((w) =>
    isCardioOrRouteWorkout({
      activityKind: w.activityKind,
      distanceMeters: w.distance_meters,
      totalSets: w.setsCount,
      totalRoutes: w.routesCount,
      hasGps: telemetryMap.get(w.id)?.hasGps ?? false,
    })
  );

  if (candidates.length === 0) return null;

  let gpsRoutesCount = 0;
  let totalDistanceM = 0;
  let totalElevationGainM = 0;

  const subtypeAgg = new Map<
    CardioActivitySubtype,
    { label: string; sessionsCount: number; distanceM: number }
  >();
  let longestRoute: {
    name: string;
    dateIso: string;
    distanceM: number;
    elevationGainM: number | null;
  } | null = null;

  const bestEffortMap = new Map<
    CardioBestEffortDistanceId,
    {
      label: string;
      durationSec: number;
      paceSecPerKm: number;
      dateIso: string;
      workoutName: string;
    }
  >();

  const effSamplesBySubtype = new Map<
    CardioActivitySubtype,
    { label: string; samples: Array<{ dateIso: string; value: number }> }
  >();

  const h1End = `${year}-06-30`;

  for (const w of candidates) {
    const { subtype, label } = classifyCardioSubtype(w.exercise_type, w.name, w.activityKind, locale);
    const tel = telemetryMap.get(w.id);
    if (tel?.hasGps) gpsRoutesCount += 1;

    const distM = w.distance_meters != null && w.distance_meters > 0 ? w.distance_meters : 0;
    const elevM =
      w.elevation_gain_meters != null && w.elevation_gain_meters > 0 ? w.elevation_gain_meters : 0;

    totalDistanceM += distM;
    totalElevationGainM += elevM;

    const st = subtypeAgg.get(subtype) ?? { label, sessionsCount: 0, distanceM: 0 };
    st.sessionsCount += 1;
    st.distanceM += distM;
    subtypeAgg.set(subtype, st);

    if (distM > 0 && (!longestRoute || distM > longestRoute.distanceM)) {
      longestRoute = {
        name: w.name,
        dateIso: w.date_iso,
        distanceM: distM,
        elevationGainM: elevM > 0 ? Math.round(elevM) : null,
      };
    }

    // Excluir ciclismo de Best Efforts a pie (alineado con cardio-overview.ts)
    if (subtype !== 'cycling' && tel) {
      let efforts: Partial<
        Record<CardioBestEffortDistanceId, { durationSec: number; paceSecPerKm: number }>
      > | null = null;
      if (tel.summaryJson) {
        const parsedSummary = safeJsonParse<{
          bestEfforts?: Partial<
            Record<CardioBestEffortDistanceId, { durationSec: number; paceSecPerKm: number }>
          >;
        } | null>(tel.summaryJson, null);
        if (parsedSummary && typeof parsedSummary.bestEfforts === 'object' && parsedSummary.bestEfforts) {
          efforts = parsedSummary.bestEfforts;
        }
      }
      if (!efforts) {
        const seriesRow = selectSeriesByIdStmt.get(w.id) as { series_json: string } | undefined;
        if (seriesRow?.series_json) {
          const series = safeJsonParse<WorkoutTelemetryPointDTO[]>(seriesRow.series_json, []);
          if (Array.isArray(series) && series.length >= 2) {
            efforts = computeBestEffortsFromSeries(series);
          }
        }
      }
      if (efforts) {
        for (const target of CARDIO_BEST_EFFORT_TARGETS) {
          const hit = efforts[target.id];
          if (
            !hit ||
            !Number.isFinite(hit.durationSec) ||
            !Number.isFinite(hit.paceSecPerKm) ||
            hit.durationSec <= 0
          ) {
            continue;
          }
          const prev = bestEffortMap.get(target.id);
          if (!prev || hit.durationSec < prev.durationSec) {
            bestEffortMap.set(target.id, {
              label: target.label,
              durationSec: hit.durationSec,
              paceSecPerKm: hit.paceSecPerKm,
              dateIso: w.date_iso,
              workoutName: w.name,
            });
          }
        }
      }
    }

    const eff = computeAerobicEfficiencyMetersPerBeat(
      w.distance_meters,
      w.duration_minutes,
      w.avg_hr_bpm
    );
    if (eff !== null) {
      const bucket = effSamplesBySubtype.get(subtype) ?? { label, samples: [] };
      bucket.samples.push({ dateIso: w.date_iso, value: eff });
      effSamplesBySubtype.set(subtype, bucket);
    }
  }

  const subtypeBreakdown = [...subtypeAgg.entries()]
    .map(([subtype, st]) => ({
      subtype,
      label: st.label,
      sessionsCount: st.sessionsCount,
      distanceKm: round1(st.distanceM / 1000),
    }))
    .sort((a, b) => b.distanceKm - a.distanceKm || b.sessionsCount - a.sessionsCount);

  const bestEfforts = CARDIO_BEST_EFFORT_TARGETS.map((t) => {
    const hit = bestEffortMap.get(t.id);
    if (!hit) return null;
    const localizedLabel =
      locale === 'en' && t.id === 'hm'
        ? 'Half marathon (21.1 km)'
        : hit.label;
    return {
      distanceId: t.id,
      ...hit,
      label: localizedLabel,
    };
  }).filter((x): x is NonNullable<typeof x> => x !== null);

  let aerobicEfficiency: NonNullable<AnnualWrappedPayloadDTO['cardioRoutes']>['aerobicEfficiency'] =
    null;
  const dominantEffBucket = [...effSamplesBySubtype.values()].sort(
    (a, b) => b.samples.length - a.samples.length
  )[0];
  if (dominantEffBucket && dominantEffBucket.samples.length >= 2) {
    const allVals = dominantEffBucket.samples.map((s) => s.value);
    const h1Vals = dominantEffBucket.samples
      .filter((s) => s.dateIso <= h1End)
      .map((s) => s.value);
    const h2Vals = dominantEffBucket.samples
      .filter((s) => s.dateIso > h1End)
      .map((s) => s.value);
    const h1Mean = h1Vals.length >= 2 ? mean(h1Vals) : null;
    const h2Mean = h2Vals.length >= 2 ? mean(h2Vals) : null;
    const allMean = mean(allVals);
    const firstHalfAvg = h1Mean !== null ? round2(h1Mean) : null;
    const secondHalfAvg = h2Mean !== null ? round2(h2Mean) : null;
    const deltaPct =
      firstHalfAvg !== null && secondHalfAvg !== null && firstHalfAvg > 0
        ? round1(((secondHalfAvg - firstHalfAvg) / firstHalfAvg) * 100)
        : null;
    aerobicEfficiency = {
      subtypeLabel: dominantEffBucket.label,
      avgMetersPerBeat: allMean !== null ? round2(allMean) : 0,
      firstHalfAvg,
      secondHalfAvg,
      deltaPct,
      sampleCount: dominantEffBucket.samples.length,
    };
  }

  return {
    sessionsCount: candidates.length,
    gpsRoutesCount,
    totalDistanceKm: round1(totalDistanceM / 1000),
    totalElevationGainM: Math.round(totalElevationGainM),
    subtypeBreakdown,
    longestRoute: longestRoute
      ? {
          name: longestRoute.name,
          dateIso: longestRoute.dateIso,
          distanceKm: round1(longestRoute.distanceM / 1000),
          elevationGainM: longestRoute.elevationGainM,
        }
      : null,
    bestEfforts,
    aerobicEfficiency,
  };
}
