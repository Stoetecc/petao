import type { AppLocale } from '../../../../shared/i18n.js';
import { mean, round2 } from '../../../../shared/math.js';
import type {
  CardioOverviewWindow,
  CardioRouteSessionItemDTO,
  CardioRoutesOverviewDTO,
  FitnessWorkoutDTO,
} from '../../../../shared/types.js';
import { getTodayIsoMadrid, shiftDateIso } from '../../../utils/time.js';
import { classifyWorkoutActivity, round1, type FitnessDbContext } from '../shared.js';
import {
  aggregateHrZones,
  buildHrZonesFromRow,
  classifyCardioSubtype,
  computeAerobicEfficiencyMetersPerBeat,
  computeAerobicLoadScore,
  extractMiniTrack,
  isCardioOrRouteWorkout,
  type CardioWorkoutQueryRow,
  type ParsedSummary,
} from './metrics-and-classifiers.js';
import {
  computeAerobicEfficiencyTrend,
  computeCardioBestEfforts,
  computeCardioPlaces,
  computeCardioRecords,
  computeCardioWeeklySeries,
} from './records-and-efforts.js';

export function buildCardioRoutesOverview(
  ctx: FitnessDbContext,
  window: CardioOverviewWindow = '90d',
  locale: AppLocale = 'es'
): CardioRoutesOverviewDTO {
  const todayIso = getTodayIsoMadrid(new Date(), ctx.timeZone);
  const windowDays =
    window === '30d' ? 30 : window === '90d' ? 90 : window === '365d' ? 365 : null;
  const windowStartIso = windowDays !== null ? shiftDateIso(todayIso, -(windowDays - 1)) : null;
  const prevWindowEndIso = windowStartIso !== null ? shiftDateIso(windowStartIso, -1) : null;
  const prevWindowStartIso =
    prevWindowEndIso !== null && windowDays !== null
      ? shiftDateIso(prevWindowEndIso, -(windowDays - 1))
      : null;

  // Query directly without the 200-workout cap and without hydrating strength sets / climbing routes
  const rawRows = ctx.sqlite
    .prepare(
      `SELECT w.id, w.routine_id, r.name AS routine_name, w.name, w.date_iso,
              w.started_at, w.finished_at, w.duration_minutes, w.notes, w.pre_workout, w.source,
              w.external_id, w.linked_source, w.linked_external_id, w.exercise_type,
              w.calories_kcal, w.avg_hr_bpm, w.distance_meters, w.pace_sec_per_km,
              w.elevation_gain_meters, w.steps, w.active_zone_minutes,
              w.has_gps, w.gps_imported, w.route_place_label, w.device_name,
              w.max_hr_bpm, w.cadence_avg_spm,
              w.hr_zone_light_sec, w.hr_zone_moderate_sec, w.hr_zone_vigorous_sec, w.hr_zone_peak_sec,
              w.created_at, w.updated_at,
              wt.has_gps_track AS tel_has_gps_track,
              wt.gps_scope_missing AS tel_gps_scope_missing,
              wt.place_label AS tel_place_label,
              wt.summary_json AS tel_summary_json
       FROM fitness_workouts w
       LEFT JOIN fitness_routines r ON r.id = w.routine_id
       LEFT JOIN fitness_workout_telemetry wt ON wt.workout_id = w.id
       WHERE NOT EXISTS (SELECT 1 FROM fitness_workout_sets s WHERE s.workout_id = w.id)
         AND NOT EXISTS (SELECT 1 FROM fitness_climbing_routes cr WHERE cr.workout_id = w.id)
       ORDER BY w.date_iso DESC, w.started_at DESC, w.id DESC`
    )
    .all() as CardioWorkoutQueryRow[];

  const mappedWorkouts: Array<{ dto: FitnessWorkoutDTO; row: CardioWorkoutQueryRow }> = [];
  for (const r of rawRows) {
    const activityKind = classifyWorkoutActivity(r.source, r.exercise_type, r.name);
    const hasGpsTrack = r.tel_has_gps_track != null ? r.tel_has_gps_track === 1 : r.gps_imported === 1;
    const distanceMeters = r.distance_meters != null ? round1(r.distance_meters) : null;
    const dto: FitnessWorkoutDTO = {
      id: r.id,
      routineId: r.routine_id,
      routineName: r.routine_name,
      name: r.name,
      dateIso: r.date_iso,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      durationMinutes: r.duration_minutes,
      notes: r.notes,
      preWorkout: r.pre_workout === 1,
      source: r.source,
      externalId: r.external_id,
      linkedSource: r.linked_source,
      linkedExternalId: r.linked_external_id,
      exerciseType: r.exercise_type,
      activityKind,
      caloriesKcal: r.calories_kcal,
      avgHrBpm: r.avg_hr_bpm,
      distanceMeters,
      paceSecPerKm: r.pace_sec_per_km,
      elevationGainMeters: r.elevation_gain_meters != null ? round1(r.elevation_gain_meters) : null,
      steps: r.steps,
      activeZoneMinutes: r.active_zone_minutes,
      hasGps: r.has_gps === 1 || hasGpsTrack,
      gpsImported: r.gps_imported === 1,
      routePlaceLabel: r.route_place_label ?? r.tel_place_label ?? null,
      deviceName: r.device_name,
      maxHrBpm: r.max_hr_bpm,
      cadenceAvgSpm: r.cadence_avg_spm,
      strideLengthMeters:
        r.distance_meters != null &&
        r.distance_meters >= 100 &&
        r.steps != null &&
        r.steps >= 100
          ? Math.round((r.distance_meters / r.steps) * 100) / 100
          : null,
      hrZones: buildHrZonesFromRow(r),
      sets: [],
      climbingRoutes: [],
      totalSets: 0,
      totalVolumeKg: 0,
      totalRoutes: 0,
      completedRoutes: 0,
      bestClimbingGrade: null,
      prCount: 0,
      exerciseNames: [],
      hevySync: null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
    if (!isCardioOrRouteWorkout(dto)) continue;
    mappedWorkouts.push({ dto, row: r });
  }

  const allItems: CardioRouteSessionItemDTO[] = mappedWorkouts.map(({ dto: w, row: r }) => {
    let summary: ParsedSummary = {};
    if (r.tel_summary_json) {
      try {
        summary = JSON.parse(r.tel_summary_json) as ParsedSummary;
      } catch {
        summary = {};
      }
    }
    const { subtype, label: subtypeLabel } = classifyCardioSubtype(
      w.exerciseType,
      w.name,
      w.activityKind,
      locale
    );
    const hasGpsTrack = r.tel_has_gps_track != null ? r.tel_has_gps_track === 1 : w.gpsImported;

    return {
      ...w,
      subtype,
      subtypeLabel,
      aerobicLoadScore: computeAerobicLoadScore({
        hrZones: w.hrZones,
        activeZoneMinutes: w.activeZoneMinutes,
        durationMinutes: w.durationMinutes,
        elevationGainMeters: w.elevationGainMeters,
      }),
      aerobicEfficiencyMetersPerBeat: computeAerobicEfficiencyMetersPerBeat(
        w.distanceMeters,
        w.durationMinutes,
        w.avgHrBpm
      ),
      cardiacDriftPct:
        typeof summary.cardiacDriftPct === 'number' && Number.isFinite(summary.cardiacDriftPct)
          ? round1(summary.cardiacDriftPct)
          : null,
      bestSplitPaceSecPerKm:
        typeof summary.bestSplitPaceSecPerKm === 'number' &&
        Number.isFinite(summary.bestSplitPaceSecPerKm) &&
        summary.bestSplitPaceSecPerKm > 0
          ? Math.round(summary.bestSplitPaceSecPerKm)
          : null,
      elevationLossMeters:
        typeof summary.elevationLossMeters === 'number' &&
        Number.isFinite(summary.elevationLossMeters)
          ? Math.round(summary.elevationLossMeters)
          : null,
      minAltitudeMeters:
        typeof summary.minAltitudeMeters === 'number' &&
        Number.isFinite(summary.minAltitudeMeters)
          ? Math.round(summary.minAltitudeMeters)
          : null,
      maxAltitudeMeters:
        typeof summary.maxAltitudeMeters === 'number' &&
        Number.isFinite(summary.maxAltitudeMeters)
          ? Math.round(summary.maxAltitudeMeters)
          : null,
      hasGpsTrack,
      gpsScopeMissing: r.tel_gps_scope_missing === 1,
      miniTrack: [],
    };
  });

  // Sort most recent first
  allItems.sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.startedAt - a.startedAt || b.id - a.id);

  const windowItems =
    windowStartIso !== null ? allItems.filter((w) => w.dateIso >= windowStartIso && w.dateIso <= todayIso) : allItems;
  const prevItems =
    prevWindowStartIso !== null && prevWindowEndIso !== null
      ? allItems.filter((w) => w.dateIso >= prevWindowStartIso && w.dateIso <= prevWindowEndIso)
      : null;

  // Hydrate miniTrack only for sessions inside the current window, streaming row by row
  const gpsWindowIds = windowItems.filter((w) => w.hasGpsTrack).map((w) => w.id);
  if (gpsWindowIds.length > 0) {
    const placeholders = gpsWindowIds.map(() => '?').join(',');
    const stmt = ctx.sqlite.prepare(
      `SELECT workout_id, series_json
       FROM fitness_workout_telemetry
       WHERE workout_id IN (${placeholders}) AND has_gps_track = 1`
    );
    const trackById = new Map<number, Array<[number, number]>>();
    for (const sr of stmt.iterate(...gpsWindowIds) as Iterable<{
      workout_id: number;
      series_json: string;
    }>) {
      trackById.set(sr.workout_id, extractMiniTrack(sr.series_json, 48));
    }
    for (const item of windowItems) {
      const tr = trackById.get(item.id);
      if (tr) item.miniTrack = tr;
    }
  }

  const totalDistanceMeters = windowItems.reduce((acc, w) => acc + (w.distanceMeters ?? 0), 0);
  const totalDistanceKm = round1(totalDistanceMeters / 1000);
  const totalDurationMinutes = windowItems.reduce((acc, w) => acc + w.durationMinutes, 0);
  const totalElevationGainMeters = Math.round(
    windowItems.reduce((acc, w) => acc + (w.elevationGainMeters ?? 0), 0)
  );
  const totalAerobicLoadScore = round1(
    windowItems.reduce((acc, w) => acc + w.aerobicLoadScore, 0)
  );
  const kcals = windowItems.map((w) => w.caloriesKcal).filter((v): v is number => v != null);
  const totalCaloriesKcal = kcals.length > 0 ? Math.round(kcals.reduce((a, b) => a + b, 0)) : null;

  const distWorkouts = windowItems.filter((w) => w.distanceMeters != null && w.distanceMeters >= 100 && w.durationMinutes > 0);
  const distSum = distWorkouts.reduce((acc, w) => acc + (w.distanceMeters ?? 0), 0);
  const durSecSum = distWorkouts.reduce((acc, w) => acc + w.durationMinutes * 60, 0);
  const avgPaceSecPerKm = distSum >= 100 ? Math.round(durSecSum / (distSum / 1000)) : null;
  const avgSpeedKmh = durSecSum > 0 && distSum >= 100 ? round1((distSum / 1000) / (durSecSum / 3600)) : null;

  const hrs = windowItems.map((w) => w.avgHrBpm).filter((v): v is number => v != null && v > 0);
  const maxHrs = windowItems.map((w) => w.maxHrBpm).filter((v): v is number => v != null && v > 0);
  const cadences = windowItems.map((w) => w.cadenceAvgSpm).filter((v): v is number => v != null && v > 0);
  const effs = windowItems
    .map((w) => w.aerobicEfficiencyMetersPerBeat)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const drifts = windowItems
    .map((w) => w.cardiacDriftPct)
    .filter((v): v is number => v != null && Number.isFinite(v));

  const hrZones = aggregateHrZones(windowItems.map((w) => w.hrZones));
  const lowIntensityPct =
    hrZones && hrZones.totalSec > 0
      ? Math.round(((hrZones.lightSec + hrZones.moderateSec) / hrZones.totalSec) * 100)
      : null;
  const highIntensityPct = lowIntensityPct !== null ? Math.max(0, 100 - lowIntensityPct) : null;

  const windowIdSet = new Set(windowItems.map((w) => w.id));
  const places = computeCardioPlaces(windowItems);
  const records = computeCardioRecords(allItems, windowIdSet, locale);
  const weeklySeries = computeCardioWeeklySeries(
    allItems,
    windowItems,
    todayIso,
    window,
    windowStartIso
  );

  const prevHasData = prevItems !== null;
  const prevDistanceKm = prevHasData
    ? round1(prevItems.reduce((acc, w) => acc + (w.distanceMeters ?? 0), 0) / 1000)
    : null;
  const prevDurationMinutes = prevHasData
    ? prevItems.reduce((acc, w) => acc + w.durationMinutes, 0)
    : null;
  const prevElevationGainMeters = prevHasData
    ? Math.round(prevItems.reduce((acc, w) => acc + (w.elevationGainMeters ?? 0), 0))
    : null;
  const prevAerobicLoadScore = prevHasData
    ? round1(prevItems.reduce((acc, w) => acc + w.aerobicLoadScore, 0))
    : null;

  const bestEfforts = computeCardioBestEfforts(ctx.sqlite, allItems, mappedWorkouts, windowIdSet);
  const aerobicEfficiencyTrend = computeAerobicEfficiencyTrend(
    windowItems,
    todayIso,
    window,
    locale
  );

  return {
    todayIso,
    window,
    kpis: {
      sessionsCount: windowItems.length,
      prevSessionsCount: prevHasData ? prevItems.length : null,
      gpsSessionsCount: windowItems.filter((w) => w.hasGps || w.hasGpsTrack).length,
      totalDistanceKm,
      prevDistanceKm,
      totalDurationMinutes,
      prevDurationMinutes,
      totalElevationGainMeters,
      prevElevationGainMeters,
      totalAerobicLoadScore,
      prevAerobicLoadScore,
      totalCaloriesKcal,
      avgPaceSecPerKm,
      avgSpeedKmh,
      avgHrBpm: hrs.length > 0 ? Math.round(mean(hrs)!) : null,
      maxHrBpm: maxHrs.length > 0 ? Math.max(...maxHrs) : null,
      avgCadenceSpm: cadences.length > 0 ? Math.round(mean(cadences)!) : null,
      aerobicEfficiencyMetersPerBeat: effs.length > 0 ? round2(mean(effs)!) : null,
      avgCardiacDriftPct: drifts.length > 0 ? round1(mean(drifts)!) : null,
      exploredPlacesCount: places.length,
    },
    hrZones,
    lowIntensityPct,
    highIntensityPct,
    records,
    bestEfforts,
    aerobicEfficiencyTrend,
    places,
    weeklySeries,
    workouts: windowItems,
  };
}
