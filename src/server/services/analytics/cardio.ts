import type {
  CoachCardioPeriodSummaryDTO,
  WorkoutHrZonesDTO,
} from '../../../shared/types.js';
import { DEFAULT_TIME_ZONE, getWeekdayMondayFirstInTz, shiftDateIso } from '../../utils/time.js';
import {
  classifyCardioSubtype,
  computeAerobicEfficiencyMetersPerBeat,
  computeAerobicLoadScore,
} from '../fitness/cardio-overview.js';
import { mean, round1, round2, type ComputedWorkoutSummary } from './health-features.js';

function isCardioSummaryWorkout(w: ComputedWorkoutSummary): boolean {
  if (
    w.activityKind === 'strength' ||
    w.activityKind === 'indoor_climbing' ||
    w.effectiveSets > 0 ||
    (w.raw.climbingRoutes?.length ?? 0) > 0
  ) {
    return false;
  }
  if (w.raw.hasGps || (w.raw.distanceMeters ?? 0) >= 250) return true;
  return w.activityKind === 'walking' || w.activityKind === 'other';
}

function getMondayWeekStartIso(dateIso: string, timeZone: string): string {
  const epochMidday = Math.floor(Date.parse(`${dateIso}T12:00:00Z`) / 1000);
  const weekday = getWeekdayMondayFirstInTz(epochMidday, timeZone);
  return shiftDateIso(dateIso, -weekday);
}

function aggregateZones(
  items: ReadonlyArray<ComputedWorkoutSummary>
): WorkoutHrZonesDTO | null {
  let lightSec = 0;
  let moderateSec = 0;
  let vigorousSec = 0;
  let peakSec = 0;
  for (const w of items) {
    const z = w.raw.hrZones;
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

function computeAvgPace(items: ReadonlyArray<ComputedWorkoutSummary>): number | null {
  let dist = 0;
  let durSec = 0;
  for (const w of items) {
    if (w.raw.distanceMeters != null && w.raw.distanceMeters >= 100 && w.raw.durationMinutes > 0) {
      dist += w.raw.distanceMeters;
      durSec += w.raw.durationMinutes * 60;
    }
  }
  return dist >= 100 ? Math.round(durSec / (dist / 1000)) : null;
}

function computeAvgEfficiency(items: ReadonlyArray<ComputedWorkoutSummary>): number | null {
  const effs = items
    .map((w) =>
      computeAerobicEfficiencyMetersPerBeat(
        w.raw.distanceMeters,
        w.raw.durationMinutes,
        w.raw.avgHrBpm
      )
    )
    .filter((v): v is number => v !== null);
  return effs.length > 0 ? round2(mean(effs)!) : null;
}

export function buildCardioPeriodSummary(params: {
  periodWorkouts: ComputedWorkoutSummary[];
  prevWorkouts: ComputedWorkoutSummary[];
  allWorkouts: ComputedWorkoutSummary[];
  rangeEnd: string;
  windowDays: number;
  timeZone?: string;
}): CoachCardioPeriodSummaryDTO | null {
  const tz = params.timeZone ?? DEFAULT_TIME_ZONE;
  const periodCardio = params.periodWorkouts.filter(isCardioSummaryWorkout);
  const prevCardio = params.prevWorkouts.filter(isCardioSummaryWorkout);
  const allCardio = params.allWorkouts.filter(isCardioSummaryWorkout);

  if (periodCardio.length === 0 && prevCardio.length === 0 && allCardio.length === 0) {
    return null;
  }

  const totalMinutes = periodCardio.reduce((acc, w) => acc + w.raw.durationMinutes, 0);
  const prevTotalMinutes =
    prevCardio.length > 0 ? prevCardio.reduce((acc, w) => acc + w.raw.durationMinutes, 0) : null;

  const totalDistanceKm = round1(
    periodCardio.reduce((acc, w) => acc + (w.raw.distanceMeters ?? 0), 0) / 1000
  );
  const prevDistanceKm =
    prevCardio.length > 0
      ? round1(prevCardio.reduce((acc, w) => acc + (w.raw.distanceMeters ?? 0), 0) / 1000)
      : null;

  const totalElevationGainMeters = Math.round(
    periodCardio.reduce((acc, w) => acc + (w.raw.elevationGainMeters ?? 0), 0)
  );
  const prevElevationGainMeters =
    prevCardio.length > 0
      ? Math.round(prevCardio.reduce((acc, w) => acc + (w.raw.elevationGainMeters ?? 0), 0))
      : null;

  const loadOf = (w: ComputedWorkoutSummary) =>
    computeAerobicLoadScore({
      hrZones: w.raw.hrZones,
      activeZoneMinutes: w.raw.activeZoneMinutes,
      durationMinutes: w.raw.durationMinutes,
      elevationGainMeters: w.raw.elevationGainMeters,
    });

  const totalAerobicLoadScore = round1(periodCardio.reduce((acc, w) => acc + loadOf(w), 0));
  const prevAerobicLoadScore =
    prevCardio.length > 0 ? round1(prevCardio.reduce((acc, w) => acc + loadOf(w), 0)) : null;

  const hrs = periodCardio.map((w) => w.raw.avgHrBpm).filter((v): v is number => v != null && v > 0);
  const maxHrs = periodCardio.map((w) => w.raw.maxHrBpm).filter((v): v is number => v != null && v > 0);
  const cadences = periodCardio
    .map((w) => w.raw.cadenceAvgSpm)
    .filter((v): v is number => v != null && v > 0);
  const drifts = periodCardio
    .map((w) => w.raw.cardiacDriftPct)
    .filter((v): v is number => v != null && Number.isFinite(v));

  const hrZones = aggregateZones(periodCardio);
  const lowIntensityPct =
    hrZones && hrZones.totalSec > 0
      ? Math.round(((hrZones.lightSec + hrZones.moderateSec) / hrZones.totalSec) * 100)
      : null;
  const highIntensityPct = lowIntensityPct !== null ? Math.max(0, 100 - lowIntensityPct) : null;

  // Weekly trend across windowDays (up to 13 weeks for 90d, 6 weeks for 30d)
  const weeksCount = params.windowDays >= 60 ? 12 : 6;
  const curWeek = getMondayWeekStartIso(params.rangeEnd, tz);
  const buckets = new Map<
    string,
    {
      sessions: number;
      distanceMeters: number;
      minutes: number;
      elevationGainMeters: number;
      hrs: number[];
    }
  >();
  for (let i = weeksCount - 1; i >= 0; i -= 1) {
    const wk = shiftDateIso(curWeek, -(i * 7));
    buckets.set(wk, { sessions: 0, distanceMeters: 0, minutes: 0, elevationGainMeters: 0, hrs: [] });
  }
  for (const w of allCardio) {
    if (w.raw.dateIso > params.rangeEnd) continue;
    const wk = getMondayWeekStartIso(w.raw.dateIso, tz);
    const b = buckets.get(wk);
    if (!b) continue;
    b.sessions += 1;
    b.distanceMeters += w.raw.distanceMeters ?? 0;
    b.minutes += w.raw.durationMinutes;
    b.elevationGainMeters += w.raw.elevationGainMeters ?? 0;
    if (w.raw.avgHrBpm != null && w.raw.avgHrBpm > 0) b.hrs.push(w.raw.avgHrBpm);
  }
  const weekly = [...buckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([weekStartIso, b]) => ({
      weekStartIso,
      sessions: b.sessions,
      distanceKm: round1(b.distanceMeters / 1000),
      minutes: b.minutes,
      elevationGainMeters: Math.round(b.elevationGainMeters),
      avgHrBpm: b.hrs.length > 0 ? Math.round(mean(b.hrs)!) : null,
    }));

  const placesMap = new Map<string, { sessionsCount: number; distanceMeters: number }>();
  for (const w of periodCardio) {
    const lbl = w.raw.routePlaceLabel?.trim();
    if (!lbl) continue;
    const cur = placesMap.get(lbl) ?? { sessionsCount: 0, distanceMeters: 0 };
    cur.sessionsCount += 1;
    cur.distanceMeters += w.raw.distanceMeters ?? 0;
    placesMap.set(lbl, cur);
  }
  const topPlaces = [...placesMap.entries()]
    .map(([label, st]) => ({
      label,
      sessionsCount: st.sessionsCount,
      totalDistanceKm: round1(st.distanceMeters / 1000),
    }))
    .sort((a, b) => b.sessionsCount - a.sessionsCount || b.totalDistanceKm - a.totalDistanceKm)
    .slice(0, 6);

  const recentSessions = [...periodCardio]
    .sort((a, b) => b.raw.dateIso.localeCompare(a.raw.dateIso) || b.raw.startedAt - a.raw.startedAt)
    .slice(0, 6)
    .map((w) => {
      const { label: subtypeLabel } = classifyCardioSubtype(
        w.raw.exerciseType,
        w.raw.name,
        w.activityKind
      );
      return {
        id: w.raw.id,
        dateIso: w.raw.dateIso,
        name: w.raw.name,
        subtypeLabel,
        placeLabel: w.raw.routePlaceLabel ?? null,
        durationMinutes: w.raw.durationMinutes,
        distanceKm:
          w.raw.distanceMeters != null && w.raw.distanceMeters > 0
            ? round1(w.raw.distanceMeters / 1000)
            : null,
        elevationGainMeters:
          w.raw.elevationGainMeters != null && Math.round(w.raw.elevationGainMeters) > 0
            ? Math.round(w.raw.elevationGainMeters)
            : null,
        paceSecPerKm: w.raw.paceSecPerKm ?? null,
        avgHrBpm: w.raw.avgHrBpm,
        maxHrBpm: w.raw.maxHrBpm ?? null,
        hasGps: Boolean(w.raw.hasGps),
        cardiacDriftPct:
          w.raw.cardiacDriftPct != null && Number.isFinite(w.raw.cardiacDriftPct)
            ? round1(w.raw.cardiacDriftPct)
            : null,
      };
    });

  return {
    sessionsCount: periodCardio.length,
    prevSessionsCount: prevCardio.length > 0 ? prevCardio.length : null,
    gpsSessionsCount: periodCardio.filter((w) => w.raw.hasGps).length,
    totalMinutes,
    prevTotalMinutes,
    totalDistanceKm,
    prevDistanceKm,
    totalElevationGainMeters,
    prevElevationGainMeters,
    totalAerobicLoadScore,
    prevAerobicLoadScore,
    avgPaceSecPerKm: computeAvgPace(periodCardio),
    prevAvgPaceSecPerKm: prevCardio.length > 0 ? computeAvgPace(prevCardio) : null,
    avgHrBpm: hrs.length > 0 ? Math.round(mean(hrs)!) : null,
    maxHrBpm: maxHrs.length > 0 ? Math.max(...maxHrs) : null,
    avgCadenceSpm: cadences.length > 0 ? Math.round(mean(cadences)!) : null,
    avgCardiacDriftPct: drifts.length > 0 ? round1(mean(drifts)!) : null,
    aerobicEfficiencyMetersPerBeat: computeAvgEfficiency(periodCardio),
    prevAerobicEfficiencyMetersPerBeat: prevCardio.length > 0 ? computeAvgEfficiency(prevCardio) : null,
    hrZones,
    lowIntensityPct,
    highIntensityPct,
    weekly,
    topPlaces,
    recentSessions,
  };
}
