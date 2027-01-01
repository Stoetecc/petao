import { getLocalizedCardioSubtypeLabel } from '../../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import { round2 } from '../../../../shared/math.js';
import type {
  CardioActivitySubtype,
  CardioBestEffortDistanceId,
  CardioBestEffortRawDTO,
  FitnessWorkoutDTO,
  WorkoutActivityKind,
  WorkoutHrZonesDTO,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import { round1 } from '../shared.js';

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

export interface ParsedSummary {
  cardiacDriftPct?: number | null;
  bestSplitPaceSecPerKm?: number | null;
  elevationLossMeters?: number | null;
  minAltitudeMeters?: number | null;
  maxAltitudeMeters?: number | null;
  bestEfforts?: Partial<Record<CardioBestEffortDistanceId, CardioBestEffortRawDTO>>;
}

export interface CardioWorkoutQueryRow {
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

export function classifyCardioSubtype(
  exerciseType: string | null | undefined,
  name: string,
  activityKind?: WorkoutActivityKind,
  locale: AppLocale = 'es'
): { subtype: CardioActivitySubtype; label: string } {
  const haystack = `${exerciseType ?? ''} ${name}`.toUpperCase();
  const labelFor = (subtype: CardioActivitySubtype): string =>
    locale === 'en' ? getLocalizedCardioSubtypeLabel(subtype, 'en') : CARDIO_SUBTYPE_LABELS[subtype];
  if (
    haystack.includes('RUNNING') ||
    haystack.includes('CARRERA') ||
    haystack.includes('CORRER') ||
    haystack.includes('JOGGING') ||
    haystack.includes('TRAIL RUN') ||
    haystack.includes('TRAIL_RUN')
  ) {
    return { subtype: 'running', label: labelFor('running') };
  }
  if (
    haystack.includes('HIKING') ||
    haystack.includes('SENDERISMO') ||
    haystack.includes('TREK') ||
    haystack.includes('MONTAÑA') ||
    haystack.includes('MONTANA') ||
    haystack.includes('TRAIL')
  ) {
    return { subtype: 'hiking', label: labelFor('hiking') };
  }
  if (
    haystack.includes('BIKING') ||
    haystack.includes('CYCLING') ||
    haystack.includes('BICICLETA') ||
    haystack.includes('CICLISMO') ||
    haystack.includes('MTB') ||
    haystack.includes('BICI')
  ) {
    return { subtype: 'cycling', label: labelFor('cycling') };
  }
  if (
    activityKind === 'walking' ||
    haystack.includes('WALKING') ||
    haystack.includes('CAMINATA') ||
    haystack.includes('PASEO')
  ) {
    return { subtype: 'walking', label: labelFor('walking') };
  }
  return { subtype: 'other_cardio', label: labelFor('other_cardio') };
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

export function getMondayWeekStartIso(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  const mondayFirstDow = (dt.getUTCDay() + 6) % 7;
  return shiftDateIso(dateIso, -mondayFirstDow);
}

export function buildHrZonesFromRow(row: {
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

export function aggregateHrZones(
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

export function formatDurationHm(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`;
}

export function formatPaceMmSs(secPerKm: number): string {
  const s = Math.max(0, Math.round(secPerKm));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')} /km`;
}

export function extractMiniTrack(seriesJson: string, maxPoints = 48): Array<[number, number]> {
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
