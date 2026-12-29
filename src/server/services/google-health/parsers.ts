import { round2 } from '../../../shared/math.js';
import type { WorkoutTelemetrySummaryDTO } from '../../../shared/types.js';
import { formatDateIsoInTz, formatLocalDateTimeIsoInTz } from '../../utils/time.js';

export function extractNumericField(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return extractNumericValue(raw);
  }
  return null;
}

export function extractSkinTempDeviationC(obj: Record<string, unknown>, depth = 0): number | null {
  let explicitDelta: number | null = null;
  let nightly: number | null = null;
  let baseline: number | null = null;

  for (const [key, rawVal] of Object.entries(obj)) {
    const lower = key.toLowerCase();
    if (lower.includes('standard') || lower.includes('stddev') || lower.includes('std')) {
      continue;
    }
    if (lower.includes('delta') || lower.includes('deviation') || lower.includes('relative')) {
      const num = extractNumericField(rawVal);
      if (num !== null && explicitDelta === null) {
        explicitDelta = num;
      }
    } else if (
      nightly === null &&
      lower.includes('nightly') &&
      (lower.includes('temp') || lower.includes('celsius'))
    ) {
      nightly = extractNumericField(rawVal);
    } else if (
      baseline === null &&
      lower.includes('baseline') &&
      (lower.includes('temp') || lower.includes('celsius'))
    ) {
      baseline = extractNumericField(rawVal);
    }
  }

  let resolved =
    explicitDelta !== null
      ? explicitDelta
      : nightly !== null && baseline !== null
        ? nightly - baseline
        : null;

  if (resolved === null && depth < 3) {
    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        const nested = extractSkinTempDeviationC(val as Record<string, unknown>, depth + 1);
        if (nested !== null) {
          resolved = nested;
          break;
        }
      }
    }
  }

  return resolved !== null && resolved >= -5 && resolved <= 5 ? round2(resolved) : null;
}

export function toCivilDateTimeObject(dateIso: string): {
  date: { year: number; month: number; day: number };
} {
  const [y, m, d] = dateIso.split('-').map(Number);
  return { date: { year: y!, month: m!, day: d! } };
}

function isValidCivilDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1901 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function extractDateIsoFromCivil(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    return isValidCivilDate(y, m, d) ? `${match[1]!}-${match[2]!}-${match[3]!}` : null;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (obj.date && typeof obj.date === 'object') {
      return extractDateIsoFromCivil(obj.date);
    }
    const year = Number(obj.year);
    const month = Number(obj.month);
    const day = Number(obj.day);
    if (isValidCivilDate(year, month, day)) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return null;
}

export function extractRollupValue(dataType: string, item: Record<string, unknown>): number | null {
  if (dataType === 'steps') {
    const steps = item.steps as Record<string, unknown> | undefined;
    if (steps?.countSum != null) {
      const v = Number(steps.countSum);
      return Number.isFinite(v) ? v : null;
    }
  } else if (dataType === 'distance') {
    const distance = item.distance as Record<string, unknown> | undefined;
    if (distance?.millimetersSum != null) {
      const v = Number(distance.millimetersSum) / 1000;
      return Number.isFinite(v) ? v : null;
    }
  } else if (dataType === 'active-energy-burned') {
    const activeEnergy = item.activeEnergyBurned as Record<string, unknown> | undefined;
    if (activeEnergy?.kcalSum != null) {
      const v = Number(activeEnergy.kcalSum);
      return Number.isFinite(v) ? v : null;
    }
  } else if (dataType === 'total-calories') {
    const totalCal = item.totalCalories as Record<string, unknown> | undefined;
    if (totalCal?.kcalSum != null) {
      const v = Number(totalCal.kcalSum);
      return Number.isFinite(v) ? v : null;
    }
  } else if (dataType === 'active-zone-minutes') {
    const azm = item.activeZoneMinutes as Record<string, unknown> | undefined;
    if (azm) {
      const fat = Number(azm.sumInFatBurnHeartZone ?? 0);
      const cardio = Number(azm.sumInCardioHeartZone ?? 0);
      const peak = Number(azm.sumInPeakHeartZone ?? 0);
      const total =
        (Number.isFinite(fat) ? fat : 0) +
        (Number.isFinite(cardio) ? cardio : 0) +
        (Number.isFinite(peak) ? peak : 0);
      return total;
    }
  } else if (dataType === 'active-minutes') {
    const am = item.activeMinutes as Record<string, unknown> | undefined;
    const list = am?.activeMinutesRollupByActivityLevel;
    if (Array.isArray(list)) {
      let sum = 0;
      for (const entry of list as Array<Record<string, unknown>>) {
        const lvl = String(entry.activityLevel ?? '').toUpperCase();
        if (lvl === 'MODERATE' || lvl === 'VIGOROUS') {
          const mins = Number(entry.activeMinutesSum ?? 0);
          if (Number.isFinite(mins)) sum += mins;
        }
      }
      return sum;
    }
  }

  return extractNumericValue(item.value ?? item);
}

export function extractNumericValue(raw: unknown, depth = 0): number | null {
  if (depth > 5) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  if (!raw || typeof raw !== 'object') return null;

  const obj = raw as Record<string, unknown>;
  const directKeys = [
    'intVal',
    'intval',
    'floatVal',
    'doubleVal',
    'sum',
    'avg',
    'mean',
    'value',
    'count',
    'meters',
    'kilocalories',
    'kcal',
    'calories',
    'minutes',
    'beatsPerMinute',
    'bpm',
    'kilograms',
    'kg',
    'milliseconds',
    'rmssdMilliseconds',
    'ms',
    'celsius',
    'degreesCelsius',
    'temperature',
  ];

  for (const key of directKeys) {
    if (obj[key] !== undefined) {
      const nested = extractNumericValue(obj[key], depth + 1);
      if (nested !== null) return nested;
    }
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const nested = extractNumericValue(val, depth + 1);
      if (nested !== null) return nested;
    }
  }

  return null;
}

export function parseTimestampIso(
  raw: unknown,
  timeZone: string
): { ms: number; dateIso: string } | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  const dateIso = formatDateIsoInTz(Math.floor(ms / 1000), timeZone);
  return { ms, dateIso };
}

export function extractLocalDateTimeIso(
  parsed: { ms: number; dateIso: string } | null,
  civilRaw: unknown,
  timeZone: string
): string | null {
  if (parsed) {
    return formatLocalDateTimeIsoInTz(Math.floor(parsed.ms / 1000), timeZone);
  }
  if (typeof civilRaw === 'string') {
    const m = civilRaw.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)/);
    if (m) return m[1]!.length === 16 ? `${m[1]!}:00` : m[1]!;
  }
  if (civilRaw && typeof civilRaw === 'object') {
    const obj = civilRaw as Record<string, unknown>;
    const dateIso = extractDateIsoFromCivil(obj.date ?? obj);
    const timeObj = (obj.time && typeof obj.time === 'object' ? obj.time : obj) as Record<
      string,
      unknown
    >;
    const h = Number(timeObj.hours ?? timeObj.hour);
    const min = Number(timeObj.minutes ?? timeObj.minute ?? 0);
    const s = Number(timeObj.seconds ?? timeObj.second ?? 0);
    if (
      dateIso &&
      Number.isInteger(h) &&
      h >= 0 &&
      h <= 23 &&
      Number.isInteger(min) &&
      min >= 0 &&
      min <= 59
    ) {
      const safeS = Number.isInteger(s) && s >= 0 && s <= 59 ? s : 0;
      return `${dateIso}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(safeS).padStart(2, '0')}`;
    }
  }
  return null;
}

export function parseProtobufDurationSeconds(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(-?\d+(?:\.\d+)?)s$/i);
  if (!match) return null;
  const sec = Number(match[1]);
  return Number.isFinite(sec) ? sec : null;
}

export const EXERCISE_TYPE_LABELS: Record<string, string> = {
  WALKING: 'Caminata',
  POWER_WALKING: 'Caminata rápida',
  NORDIC_WALKING: 'Marcha nórdica',
  TREADMILL_WALK: 'Caminata en cinta',
  RUNNING: 'Carrera',
  TREADMILL: 'Correr en cinta',
  TRAIL_RUN: 'Trail running',
  INCLINE_RUN: 'Carrera en pendiente',
  WEIGHTS: 'Entrenamiento de fuerza',
  FREE_WEIGHTS: 'Pesas libres',
  WEIGHTLIFTING: 'Halterofilia',
  POWERLIFTING: 'Powerlifting',
  STRENGTH_TRAINING: 'Fuerza',
  WEIGHT_MACHINES: 'Máquinas de fuerza',
  FUNCTIONAL_STRENGTH_TRAINING: 'Fuerza funcional',
  BIKING: 'Ciclismo',
  OUTDOOR_BIKE: 'Ciclismo exterior',
  MOUNTAIN_BIKE: 'MTB',
  SPINNING: 'Spinning',
  STATIONARY_BIKE: 'Bici estática',
  SWIMMING: 'Natación',
  SWIMMING_POOL: 'Natación en piscina',
  SWIMMING_OPEN_WATER: 'Natación aguas abiertas',
  HIKING: 'Senderismo',
  ELLIPTICAL: 'Elíptica',
  STAIRCLIMBER: 'Escaladora',
  INDOOR_CLIMBING: 'Escalada indoor',
  ROCK_CLIMBING: 'Escalada',
  BOULDERING: 'Búlder',
  CLIMBING: 'Escalada',
  SPORT: 'Deporte',
  HIIT: 'HIIT',
  INTERVAL_WORKOUT: 'Entreno por intervalos',
  CIRCUIT_TRAINING: 'Entreno en circuito',
  CROSSFIT: 'CrossFit',
  CROSS_TRAINING: 'Entreno cruzado',
  PADEL: 'Pádel',
  TENNIS: 'Tenis',
  ROWING: 'Remo',
  ROWING_MACHINE: 'Remo ergómetro',
  CALISTHENICS: 'Calistenia',
  BODY_WEIGHT: 'Peso corporal',
  CORE_TRAINING: 'Core',
  STRETCHING: 'Estiramientos',
  YOGA: 'Yoga',
  PILATES: 'Pilates',
  BOXING: 'Boxeo',
  KICKBOXING: 'Kickboxing',
  CARDIO_WORKOUT: 'Cardio',
  AEROBIC_WORKOUT: 'Aeróbico',
  WORKOUT: 'Entrenamiento',
};

export function resolveExerciseName(exerciseType: string | null, displayName: string | null): string {
  const cleanDisplay = displayName?.trim() || null;
  if (exerciseType === 'OTHER' && cleanDisplay) return cleanDisplay;
  if (exerciseType && EXERCISE_TYPE_LABELS[exerciseType]) {
    return EXERCISE_TYPE_LABELS[exerciseType]!;
  }
  if (cleanDisplay) return cleanDisplay;
  if (exerciseType && exerciseType !== 'EXERCISE_TYPE_UNSPECIFIED') {
    return exerciseType
      .toLowerCase()
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return 'Entrenamiento';
}

export interface ExtractedExerciseExtendedFields {
  hasGps: boolean | null;
  deviceName: string | null;
  hrZoneLightSec: number | null;
  hrZoneModerateSec: number | null;
  hrZoneVigorousSec: number | null;
  hrZonePeakSec: number | null;
}

export function extractExerciseExtendedFields(
  dp: Record<string, unknown>,
  ex: Record<string, unknown>
): ExtractedExerciseExtendedFields {
  const meta =
    ex.exerciseMetadata && typeof ex.exerciseMetadata === 'object'
      ? (ex.exerciseMetadata as Record<string, unknown>)
      : null;
  const hasGps = meta && typeof meta.hasGps === 'boolean' ? meta.hasGps : null;

  const dataSource =
    dp.dataSource && typeof dp.dataSource === 'object'
      ? (dp.dataSource as Record<string, unknown>)
      : ex.dataSource && typeof ex.dataSource === 'object'
        ? (ex.dataSource as Record<string, unknown>)
        : null;
  let deviceName: string | null = null;
  if (dataSource) {
    const dev =
      dataSource.device && typeof dataSource.device === 'object'
        ? (dataSource.device as Record<string, unknown>)
        : null;
    if (dev) {
      if (typeof dev.displayName === 'string' && dev.displayName.trim()) {
        deviceName = dev.displayName.trim();
      } else {
        const parts = [dev.manufacturer, dev.model]
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p) => p.trim());
        if (parts.length > 0) deviceName = parts.join(' ');
      }
    }
    if (!deviceName && typeof dataSource.platform === 'string' && dataSource.platform.trim()) {
      const plat = dataSource.platform.trim();
      if (plat !== 'PLATFORM_UNSPECIFIED') {
        deviceName = plat.charAt(0).toUpperCase() + plat.slice(1).toLowerCase();
      }
    }
  }
  if (deviceName) deviceName = deviceName.slice(0, 100);

  const metrics =
    ex.metricsSummary && typeof ex.metricsSummary === 'object'
      ? (ex.metricsSummary as Record<string, unknown>)
      : {};
  const zoneObj =
    metrics.heartRateZoneDurations && typeof metrics.heartRateZoneDurations === 'object'
      ? (metrics.heartRateZoneDurations as Record<string, unknown>)
      : null;

  const parseZoneSec = (raw: unknown): number | null => {
    const s = parseProtobufDurationSeconds(raw);
    return s !== null && s >= 0 ? Math.round(s) : null;
  };

  return {
    hasGps,
    deviceName,
    hrZoneLightSec: zoneObj ? parseZoneSec(zoneObj.lightTime) : null,
    hrZoneModerateSec: zoneObj ? parseZoneSec(zoneObj.moderateTime) : null,
    hrZoneVigorousSec: zoneObj ? parseZoneSec(zoneObj.vigorousTime) : null,
    hrZonePeakSec: zoneObj ? parseZoneSec(zoneObj.peakTime) : null,
  };
}

export function emptyTelemetrySummary(): WorkoutTelemetrySummaryDTO {
  return {
    maxHrBpm: null,
    minHrBpm: null,
    avgHrBpm: null,
    avgCadenceSpm: null,
    strideLengthMeters: null,
    bestSplitPaceSecPerKm: null,
    minAltitudeMeters: null,
    maxAltitudeMeters: null,
    elevationGainMeters: null,
    elevationLossMeters: null,
    cardiacDriftPct: null,
    movingSeconds: null,
    pointCount: 0,
  };
}
