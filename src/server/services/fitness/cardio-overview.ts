import { mean, round2 } from '../../../shared/math.js';
import type {
  CardioActivitySubtype,
  CardioAerobicEfficiencyTrendDTO,
  CardioBestEffortDistanceId,
  CardioBestEffortDTO,
  CardioBestEffortRawDTO,
  CardioExploredPlaceDTO,
  CardioOverviewWindow,
  CardioPersonalRecordDTO,
  CardioRouteSessionItemDTO,
  CardioRoutesOverviewDTO,
  CardioWeeklyPointDTO,
  FitnessWorkoutDTO,
  WorkoutActivityKind,
  WorkoutHrZonesDTO,
  WorkoutTelemetryPointDTO,
} from '../../../shared/types.js';
import { getTodayIsoMadrid, shiftDateIso } from '../../utils/time.js';
import {
  CARDIO_BEST_EFFORT_TARGETS,
  computeBestEffortsFromSeries,
} from '../../utils/workout-telemetry.js';
import { classifyWorkoutActivity, round1, type FitnessDbContext } from './shared.js';

function round5(n: number): number {
  return Math.round(n * 100_000) / 100_000;
}

export const CARDIO_SUBTYPE_LABELS: Record<CardioActivitySubtype, string> = {
  walking: 'Caminata',
  hiking: 'Senderismo',
  running: 'Carrera',
  cycling: 'Ciclismo',
  other_cardio: 'Cardio',
};

export function classifyCardioSubtype(
  exerciseType: string | null | undefined,
  name: string,
  activityKind?: WorkoutActivityKind
): { subtype: CardioActivitySubtype; label: string } {
  const haystack = `${exerciseType ?? ''} ${name}`.toUpperCase();
  if (
    haystack.includes('RUNNING') ||
    haystack.includes('CARRERA') ||
    haystack.includes('CORRER') ||
    haystack.includes('JOGGING') ||
    haystack.includes('TRAIL RUN') ||
    haystack.includes('TRAIL_RUN')
  ) {
    return { subtype: 'running', label: CARDIO_SUBTYPE_LABELS.running };
  }
  if (
    haystack.includes('HIKING') ||
    haystack.includes('SENDERISMO') ||
    haystack.includes('TREK') ||
    haystack.includes('MONTAÑA') ||
    haystack.includes('MONTANA') ||
    haystack.includes('TRAIL')
  ) {
    return { subtype: 'hiking', label: CARDIO_SUBTYPE_LABELS.hiking };
  }
  if (
    haystack.includes('BIKING') ||
    haystack.includes('CYCLING') ||
    haystack.includes('BICICLETA') ||
    haystack.includes('CICLISMO') ||
    haystack.includes('MTB') ||
    haystack.includes('BICI')
  ) {
    return { subtype: 'cycling', label: CARDIO_SUBTYPE_LABELS.cycling };
  }
  if (
    activityKind === 'walking' ||
    haystack.includes('WALKING') ||
    haystack.includes('CAMINATA') ||
    haystack.includes('PASEO')
  ) {
    return { subtype: 'walking', label: CARDIO_SUBTYPE_LABELS.walking };
  }
  return { subtype: 'other_cardio', label: CARDIO_SUBTYPE_LABELS.other_cardio };
}

export function computeAerobicLoadScore(params: {
  hrZones: WorkoutHrZonesDTO | null | undefined;
  activeZoneMinutes: number | null | undefined;
  durationMinutes: number;
  elevationGainMeters: number | null | undefined;
}): number {
  const safeElev =
    params.elevationGainMeters != null && Number.isFinite(params.elevationGainMeters)
      ? Math.max(0, params.elevationGainMeters)
      : 0;
  const safeDur = Number.isFinite(params.durationMinutes) ? Math.max(0, params.durationMinutes) : 0;
  const elevBonus = safeElev * 0.08;
  if (params.hrZones && params.hrZones.totalSec > 0) {
    return round1(
      (Math.max(0, params.hrZones.lightSec) / 60) * 0.4 +
        (Math.max(0, params.hrZones.moderateSec) / 60) * 1.0 +
        (Math.max(0, params.hrZones.vigorousSec) / 60) * 1.8 +
        (Math.max(0, params.hrZones.peakSec) / 60) * 2.5 +
        elevBonus
    );
  }
  if (params.activeZoneMinutes != null && Number.isFinite(params.activeZoneMinutes) && params.activeZoneMinutes > 0) {
    return round1(params.activeZoneMinutes + elevBonus);
  }
  return round1(safeDur * 0.5 + elevBonus);
}

export function computeAerobicEfficiencyMetersPerBeat(
  distanceMeters: number | null | undefined,
  durationMinutes: number,
  avgHrBpm: number | null | undefined
): number | null {
  if (
    distanceMeters == null ||
    avgHrBpm == null ||
    !Number.isFinite(distanceMeters) ||
    !Number.isFinite(durationMinutes) ||
    !Number.isFinite(avgHrBpm) ||
    distanceMeters < 300 ||
    durationMinutes < 5 ||
    avgHrBpm < 50
  ) {
    return null;
  }
  const speedMetersPerMin = distanceMeters / durationMinutes;
  return round2(speedMetersPerMin / avgHrBpm);
}

function getMondayWeekStartIso(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  const mondayFirstDow = (dt.getUTCDay() + 6) % 7;
  return shiftDateIso(dateIso, -mondayFirstDow);
}

function buildHrZonesFromRow(row: {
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

function aggregateHrZones(
  zonesList: ReadonlyArray<WorkoutHrZonesDTO | null | undefined>
): WorkoutHrZonesDTO | null {
  let lightSec = 0;
  let moderateSec = 0;
  let vigorousSec = 0;
  let peakSec = 0;
  for (const z of zonesList) {
    if (!z) continue;
    lightSec += Math.max(0, Math.round(z.lightSec));
    moderateSec += Math.max(0, Math.round(z.moderateSec));
    vigorousSec += Math.max(0, Math.round(z.vigorousSec));
    peakSec += Math.max(0, Math.round(z.peakSec));
  }
  const totalSec = lightSec + moderateSec + vigorousSec + peakSec;
  if (totalSec <= 0) return null;
  return { lightSec, moderateSec, vigorousSec, peakSec, totalSec };
}

function formatDurationHm(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`;
}

function formatPaceMmSs(secPerKm: number): string {
  const s = Math.max(0, Math.round(secPerKm));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')} /km`;
}

interface ParsedSummary {
  cardiacDriftPct?: number | null;
  bestSplitPaceSecPerKm?: number | null;
  elevationLossMeters?: number | null;
  minAltitudeMeters?: number | null;
  maxAltitudeMeters?: number | null;
  bestEfforts?: Partial<Record<CardioBestEffortDistanceId, CardioBestEffortRawDTO>>;
}

function computeAerobicEfficiencyTrend(
  items: ReadonlyArray<CardioRouteSessionItemDTO>,
  todayIso: string,
  window: CardioOverviewWindow
): CardioAerobicEfficiencyTrendDTO | null {
  // Prefer dominant homogeneous on-foot subtype, never mixing cycling with foot sessions
  const minDateIso = window === 'all' ? shiftDateIso(todayIso, -83) : null;
  const candidateSubtypes: CardioActivitySubtype[] = ['running', 'walking', 'hiking'];

  for (const subtype of candidateSubtypes) {
    const qualifying = items
      .filter(
        (w) =>
          w.subtype === subtype &&
          w.durationMinutes >= 20 &&
          (w.distanceMeters ?? 0) >= 1000 &&
          w.avgHrBpm != null &&
          w.avgHrBpm >= 55 &&
          w.aerobicEfficiencyMetersPerBeat != null &&
          Number.isFinite(w.aerobicEfficiencyMetersPerBeat) &&
          (minDateIso === null || w.dateIso >= minDateIso)
      )
      .sort((a, b) => a.dateIso.localeCompare(b.dateIso) || a.startedAt - b.startedAt);

    if (qualifying.length < 4) continue;
    const mid = Math.floor(qualifying.length / 2);
    const early = qualifying.slice(0, mid);
    const recent = qualifying.slice(mid);
    if (early.length < 2 || recent.length < 2) continue;

    const earlyAvg = mean(early.map((w) => w.aerobicEfficiencyMetersPerBeat!))!;
    const recentAvg = mean(recent.map((w) => w.aerobicEfficiencyMetersPerBeat!))!;
    const earlyRounded = round2(earlyAvg);
    const recentRounded = round2(recentAvg);
    const delta = round2(recentRounded - earlyRounded);
    const deltaPct = earlyAvg > 0 ? round1(((recentAvg - earlyAvg) / earlyAvg) * 100) : null;

    return {
      subtype,
      subtypeLabel: CARDIO_SUBTYPE_LABELS[subtype],
      qualifyingSessionsCount: qualifying.length,
      earlySessionsCount: early.length,
      recentSessionsCount: recent.length,
      earlyMetersPerBeat: earlyRounded,
      recentMetersPerBeat: recentRounded,
      deltaMetersPerBeat: delta,
      deltaPct,
    };
  }
  return null;
}

function extractMiniTrack(seriesJson: string, maxPoints = 48): Array<[number, number]> {
  try {
    const parsed = JSON.parse(seriesJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    const gpsPoints: Array<[number, number]> = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const p = item as { lat?: unknown; lon?: unknown };
      if (
        typeof p.lat === 'number' &&
        Number.isFinite(p.lat) &&
        typeof p.lon === 'number' &&
        Number.isFinite(p.lon)
      ) {
        gpsPoints.push([round5(p.lat), round5(p.lon)]);
      }
    }
    if (gpsPoints.length <= maxPoints) return gpsPoints;
    const out: Array<[number, number]> = [];
    const step = (gpsPoints.length - 1) / (maxPoints - 1);
    for (let i = 0; i < maxPoints; i += 1) {
      const idx = Math.min(gpsPoints.length - 1, Math.round(i * step));
      out.push(gpsPoints[idx]!);
    }
    return out;
  } catch {
    return [];
  }
}

export function isCardioOrRouteWorkout(w: Pick<
  FitnessWorkoutDTO,
  'activityKind' | 'totalSets' | 'totalRoutes' | 'hasGps' | 'distanceMeters'
>): boolean {
  if (
    w.totalSets > 0 ||
    w.totalRoutes > 0 ||
    w.activityKind === 'strength' ||
    w.activityKind === 'indoor_climbing'
  ) {
    return false;
  }
  if (w.hasGps || (w.distanceMeters != null && w.distanceMeters >= 250)) return true;
  return w.activityKind === 'walking' || w.activityKind === 'other';
}

interface CardioWorkoutQueryRow {
  id: number;
  routine_id: number | null;
  routine_name: string | null;
  name: string;
  date_iso: string;
  started_at: number;
  finished_at: number | null;
  duration_minutes: number;
  notes: string | null;
  pre_workout: number;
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
  tel_has_gps_track: number | null;
  tel_gps_scope_missing: number | null;
  tel_place_label: string | null;
  tel_summary_json: string | null;
}

export function buildCardioRoutesOverview(
  ctx: FitnessDbContext,
  window: CardioOverviewWindow = '90d'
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
      w.activityKind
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

  // Hydrate miniTrack only for sessions inside the current window
  const gpsWindowIds = windowItems.filter((w) => w.hasGpsTrack).map((w) => w.id);
  if (gpsWindowIds.length > 0) {
    const placeholders = gpsWindowIds.map(() => '?').join(',');
    const seriesRows = ctx.sqlite
      .prepare(
        `SELECT workout_id, series_json
         FROM fitness_workout_telemetry
         WHERE workout_id IN (${placeholders}) AND has_gps_track = 1`
      )
      .all(...gpsWindowIds) as Array<{ workout_id: number; series_json: string }>;
    const trackById = new Map<number, Array<[number, number]>>();
    for (const sr of seriesRows) {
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

  // Places explored (within window)
  const placesMap = new Map<
    string,
    {
      sessionsCount: number;
      totalDistanceMeters: number;
      totalElevationGainMeters: number;
      bestPaceSecPerKm: number | null;
      lastVisitedIso: string;
    }
  >();
  for (const w of windowItems) {
    const lbl = w.routePlaceLabel?.trim();
    if (!lbl) continue;
    const cur = placesMap.get(lbl) ?? {
      sessionsCount: 0,
      totalDistanceMeters: 0,
      totalElevationGainMeters: 0,
      bestPaceSecPerKm: null,
      lastVisitedIso: w.dateIso,
    };
    cur.sessionsCount += 1;
    cur.totalDistanceMeters += w.distanceMeters ?? 0;
    cur.totalElevationGainMeters += w.elevationGainMeters ?? 0;
    if (
      w.paceSecPerKm != null &&
      w.paceSecPerKm > 0 &&
      (cur.bestPaceSecPerKm === null || w.paceSecPerKm < cur.bestPaceSecPerKm)
    ) {
      cur.bestPaceSecPerKm = w.paceSecPerKm;
    }
    if (w.dateIso > cur.lastVisitedIso) cur.lastVisitedIso = w.dateIso;
    placesMap.set(lbl, cur);
  }
  const places: CardioExploredPlaceDTO[] = [...placesMap.entries()]
    .map(([label, st]) => ({
      label,
      sessionsCount: st.sessionsCount,
      totalDistanceKm: round1(st.totalDistanceMeters / 1000),
      totalElevationGainMeters: Math.round(st.totalElevationGainMeters),
      bestPaceSecPerKm: st.bestPaceSecPerKm,
      lastVisitedIso: st.lastVisitedIso,
    }))
    .sort((a, b) => b.sessionsCount - a.sessionsCount || b.totalDistanceKm - a.totalDistanceKm);

  // Personal records (all-time across cardio items, flagged if inside current window)
  const windowIdSet = new Set(windowItems.map((w) => w.id));
  const records: CardioPersonalRecordDTO[] = [];
  const withDist = allItems.filter((w) => (w.distanceMeters ?? 0) >= 250);
  if (withDist.length > 0) {
    const best = withDist.reduce((a, b) =>
      (b.distanceMeters ?? 0) > (a.distanceMeters ?? 0) ? b : a
    );
    records.push({
      id: 'longest_distance',
      label: 'Ruta más larga',
      valueLabel: `${((best.distanceMeters ?? 0) / 1000).toFixed(2)} km`,
      subLabel: `${best.durationMinutes} min${best.avgHrBpm ? ` · ${best.avgHrBpm} bpm` : ''}`,
      workoutId: best.id,
      workoutName: best.name,
      dateIso: best.dateIso,
      placeLabel: best.routePlaceLabel,
      inCurrentWindow: windowIdSet.has(best.id),
    });
  }
  const withElev = allItems.filter((w) => (w.elevationGainMeters ?? 0) >= 10);
  if (withElev.length > 0) {
    const best = withElev.reduce((a, b) =>
      (b.elevationGainMeters ?? 0) > (a.elevationGainMeters ?? 0) ? b : a
    );
    records.push({
      id: 'highest_elevation',
      label: 'Mayor desnivel +',
      valueLabel: `+${Math.round(best.elevationGainMeters ?? 0)} m`,
      subLabel:
        best.distanceMeters != null && best.distanceMeters > 0
          ? `${(best.distanceMeters / 1000).toFixed(2)} km · ${best.durationMinutes} min`
          : `${best.durationMinutes} min`,
      workoutId: best.id,
      workoutName: best.name,
      dateIso: best.dateIso,
      placeLabel: best.routePlaceLabel,
      inCurrentWindow: windowIdSet.has(best.id),
    });
  }
  const withPaceAll = allItems.filter(
    (w) => (w.distanceMeters ?? 0) >= 1000 && w.paceSecPerKm != null && w.paceSecPerKm > 0
  );
  const withPaceFoot = withPaceAll.filter((w) => w.subtype !== 'cycling');
  const withPace = withPaceFoot.length > 0 ? withPaceFoot : withPaceAll;
  if (withPace.length > 0) {
    const best = withPace.reduce((a, b) =>
      (b.paceSecPerKm ?? Infinity) < (a.paceSecPerKm ?? Infinity) ? b : a
    );
    records.push({
      id: 'fastest_session_pace',
      label: 'Ritmo medio récord',
      valueLabel: formatPaceMmSs(best.paceSecPerKm!),
      subLabel: `${best.subtypeLabel} · ${((best.distanceMeters ?? 0) / 1000).toFixed(2)} km`,
      workoutId: best.id,
      workoutName: best.name,
      dateIso: best.dateIso,
      placeLabel: best.routePlaceLabel,
      inCurrentWindow: windowIdSet.has(best.id),
    });
  }
  const withSplitAll = allItems.filter((w) => w.bestSplitPaceSecPerKm != null && w.bestSplitPaceSecPerKm > 0);
  const withSplitFoot = withSplitAll.filter((w) => w.subtype !== 'cycling');
  const withSplit = withSplitFoot.length > 0 ? withSplitFoot : withSplitAll;
  if (withSplit.length > 0) {
    const best = withSplit.reduce((a, b) =>
      (b.bestSplitPaceSecPerKm ?? Infinity) < (a.bestSplitPaceSecPerKm ?? Infinity) ? b : a
    );
    records.push({
      id: 'fastest_km_split',
      label: 'Km más rápido',
      valueLabel: formatPaceMmSs(best.bestSplitPaceSecPerKm!),
      subLabel: best.subtypeLabel,
      workoutId: best.id,
      workoutName: best.name,
      dateIso: best.dateIso,
      placeLabel: best.routePlaceLabel,
      inCurrentWindow: windowIdSet.has(best.id),
    });
  }
  if (allItems.length > 0) {
    const best = allItems.reduce((a, b) => (b.durationMinutes > a.durationMinutes ? b : a));
    records.push({
      id: 'longest_duration',
      label: 'Mayor duración',
      valueLabel: formatDurationHm(best.durationMinutes),
      subLabel:
        best.distanceMeters != null && best.distanceMeters > 0
          ? `${(best.distanceMeters / 1000).toFixed(2)} km`
          : best.subtypeLabel,
      workoutId: best.id,
      workoutName: best.name,
      dateIso: best.dateIso,
      placeLabel: best.routePlaceLabel,
      inCurrentWindow: windowIdSet.has(best.id),
    });
  }

  // Weekly series aligned accurately with the selected window
  const currentWeekStart = getMondayWeekStartIso(todayIso);
  let startWeekIso: string;
  if (windowStartIso !== null) {
    startWeekIso = getMondayWeekStartIso(windowStartIso);
  } else if (allItems.length > 0) {
    const oldestIso = allItems[allItems.length - 1]!.dateIso;
    startWeekIso = getMondayWeekStartIso(oldestIso);
  } else {
    startWeekIso = shiftDateIso(currentWeekStart, -(12 * 7));
  }

  const weekBuckets = new Map<
    string,
    {
      sessionsCount: number;
      distanceMeters: number;
      durationMinutes: number;
      elevationGainMeters: number;
      aerobicLoadScore: number;
      hrs: number[];
      distPaceMeters: number;
      distPaceSec: number;
      effs: number[];
      lowSec: number;
      highSec: number;
    }
  >();

  let cursorWk = startWeekIso;
  let guard = 0;
  while (cursorWk <= currentWeekStart && guard < 520) {
    weekBuckets.set(cursorWk, {
      sessionsCount: 0,
      distanceMeters: 0,
      durationMinutes: 0,
      elevationGainMeters: 0,
      aerobicLoadScore: 0,
      hrs: [],
      distPaceMeters: 0,
      distPaceSec: 0,
      effs: [],
      lowSec: 0,
      highSec: 0,
    });
    cursorWk = shiftDateIso(cursorWk, 7);
    guard += 1;
  }

  const seriesSource = window === 'all' ? allItems : windowItems;
  for (const w of seriesSource) {
    const wk = getMondayWeekStartIso(w.dateIso);
    const b = weekBuckets.get(wk);
    if (!b) continue;
    b.sessionsCount += 1;
    b.distanceMeters += w.distanceMeters ?? 0;
    b.durationMinutes += w.durationMinutes;
    b.elevationGainMeters += w.elevationGainMeters ?? 0;
    b.aerobicLoadScore += w.aerobicLoadScore;
    if (w.avgHrBpm != null && w.avgHrBpm > 0) b.hrs.push(w.avgHrBpm);
    if (w.distanceMeters != null && w.distanceMeters >= 100 && w.durationMinutes > 0) {
      b.distPaceMeters += w.distanceMeters;
      b.distPaceSec += w.durationMinutes * 60;
    }
    if (w.aerobicEfficiencyMetersPerBeat != null) b.effs.push(w.aerobicEfficiencyMetersPerBeat);
    if (w.hrZones) {
      b.lowSec += w.hrZones.lightSec + w.hrZones.moderateSec;
      b.highSec += w.hrZones.vigorousSec + w.hrZones.peakSec;
    }
  }

  const weeklySeries: CardioWeeklyPointDTO[] = [...weekBuckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([weekStartIso, b]) => ({
      weekStartIso,
      sessionsCount: b.sessionsCount,
      distanceKm: round1(b.distanceMeters / 1000),
      durationMinutes: b.durationMinutes,
      elevationGainMeters: Math.round(b.elevationGainMeters),
      aerobicLoadScore: round1(b.aerobicLoadScore),
      avgHrBpm: b.hrs.length > 0 ? Math.round(mean(b.hrs)!) : null,
      avgPaceSecPerKm:
        b.distPaceMeters >= 100 ? Math.round(b.distPaceSec / (b.distPaceMeters / 1000)) : null,
      aerobicEfficiencyMetersPerBeat: b.effs.length > 0 ? round2(mean(b.effs)!) : null,
      lowZoneMinutes: Math.round(b.lowSec / 60),
      highZoneMinutes: Math.round(b.highSec / 60),
    }));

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

  // Best Efforts across on-foot sessions with telemetry
  const footTelemetryIds = allItems
    .filter((w) => w.subtype !== 'cycling' && (w.distanceMeters ?? 0) >= 400)
    .map((w) => w.id);
  const summaryById = new Map<number, ParsedSummary>();
  for (const { row } of mappedWorkouts) {
    if (!row.tel_summary_json) continue;
    try {
      summaryById.set(row.id, JSON.parse(row.tel_summary_json) as ParsedSummary);
    } catch {
      // ignore invalid JSON
    }
  }
  const bestEffortsMap = new Map<CardioBestEffortDistanceId, CardioBestEffortDTO>();
  const registerEffort = (
    item: CardioRouteSessionItemDTO,
    targetId: CardioBestEffortDistanceId,
    raw: CardioBestEffortRawDTO
  ) => {
    const meta = CARDIO_BEST_EFFORT_TARGETS.find((t) => t.id === targetId);
    if (!meta || !raw || raw.durationSec <= 0) return;
    const prev = bestEffortsMap.get(targetId);
    if (!prev || raw.durationSec < prev.durationSec) {
      bestEffortsMap.set(targetId, {
        distanceId: targetId,
        label: meta.label,
        distanceMeters: meta.distanceMeters,
        durationSec: raw.durationSec,
        paceSecPerKm: raw.paceSecPerKm,
        avgHrBpm: raw.avgHrBpm ?? null,
        workoutId: item.id,
        workoutName: item.name,
        dateIso: item.dateIso,
        subtype: item.subtype,
        subtypeLabel: item.subtypeLabel,
        inCurrentWindow: windowIdSet.has(item.id),
      });
    }
  };

  const missingSummaryEffortIds: number[] = [];
  const itemById = new Map(allItems.map((it) => [it.id, it]));
  for (const id of footTelemetryIds) {
    const item = itemById.get(id);
    if (!item) continue;
    const sum = summaryById.get(id);
    if (sum?.bestEfforts && Object.keys(sum.bestEfforts).length > 0) {
      for (const [k, raw] of Object.entries(sum.bestEfforts)) {
        if (raw) registerEffort(item, k as CardioBestEffortDistanceId, raw);
      }
    } else if (sum) {
      missingSummaryEffortIds.push(id);
    }
  }

  if (missingSummaryEffortIds.length > 0) {
    const placeholders = missingSummaryEffortIds.map(() => '?').join(',');
    const seriesRows = ctx.sqlite
      .prepare(
        `SELECT workout_id, series_json
         FROM fitness_workout_telemetry
         WHERE workout_id IN (${placeholders})`
      )
      .all(...missingSummaryEffortIds) as Array<{ workout_id: number; series_json: string }>;
    for (const sr of seriesRows) {
      const item = itemById.get(sr.workout_id);
      if (!item) continue;
      try {
        const parsedSeries = JSON.parse(sr.series_json) as WorkoutTelemetryPointDTO[];
        if (!Array.isArray(parsedSeries) || parsedSeries.length < 2) continue;
        const computed = computeBestEffortsFromSeries(parsedSeries);
        for (const [k, raw] of Object.entries(computed)) {
          if (raw) registerEffort(item, k as CardioBestEffortDistanceId, raw);
        }
      } catch {
        // ignore invalid series JSON
      }
    }
  }

  const bestEfforts: CardioBestEffortDTO[] = CARDIO_BEST_EFFORT_TARGETS.map((t) =>
    bestEffortsMap.get(t.id)
  ).filter((x): x is CardioBestEffortDTO => Boolean(x));

  const aerobicEfficiencyTrend = computeAerobicEfficiencyTrend(windowItems, todayIso, window);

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
