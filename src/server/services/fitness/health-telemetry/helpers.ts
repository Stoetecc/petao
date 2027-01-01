import type { AppLocale } from '../../../../shared/i18n.js';
import type {
  HealthBiometricVectorDTO,
  HealthTelemetryWindowDays,
} from '../../../../shared/types.js';
import { round1, round2 } from '../../analytics/health-features.js';
import type { computeReadinessFromScores } from '../../analytics/health-features.js';

export interface HealthTelemetryOptions {
  year?: number | null;
  windowDays?: number;
  sleepGoalMinutes: number;
  stepsWeeklyGoal: number;
  birthDateIso: string | null;
  todayIso?: string;
  locale?: AppLocale;
}

export interface RawHealthLogRow {
  date_iso: string;
  steps: number | null;
  distance_meters: number | null;
  active_calories_kcal: number | null;
  total_calories_kcal: number | null;
  active_minutes: number | null;
  sleep_minutes: number | null;
  sleep_deep_minutes: number | null;
  sleep_rem_minutes: number | null;
  sleep_light_minutes: number | null;
  sleep_awake_minutes: number | null;
  sleep_start_at: string | null;
  sleep_end_at: string | null;
  resting_hr_bpm: number | null;
  hrv_ms: number | null;
  spo2_avg_pct: number | null;
  respiratory_rate_brpm: number | null;
  skin_temp_deviation_c: number | null;
  source: string;
}

export interface RawWorkoutRow {
  id: number;
  date_iso: string;
  name: string;
  source: string;
  exercise_type: string | null;
  duration_minutes: number;
  calories_kcal: number | null;
  avg_hr_bpm: number | null;
  active_zone_minutes: number | null;
  distance_meters: number | null;
  pace_sec_per_km: number | null;
  elevation_gain_meters: number | null;
  steps: number | null;
  has_gps: number | null;
  route_place_label: string | null;
  max_hr_bpm: number | null;
  hr_zone_light_sec: number | null;
  hr_zone_moderate_sec: number | null;
  hr_zone_vigorous_sec: number | null;
  hr_zone_peak_sec: number | null;
  pre_workout: number;
}

export interface DayComputedMetrics {
  row: RawHealthLogRow | null;
  readiness: ReturnType<typeof computeReadinessFromScores>;
  breakdown: {
    base: number;
    hrvDeltaPts: number;
    rhrDeltaPts: number;
    sleepDebtPenaltyPts: number;
    strainPenaltyPts: number;
  };
  hrv7dAvg: number | null;
  hrvBaseMean: number | null;
  hrvBaseSd: number | null;
  hrvBandRange: [number, number] | null;
  hrvZ: number | null;
  rhr7dAvg: number | null;
  rhrBaseMean: number | null;
  rhrBaseSd: number | null;
  rhrBandRange: [number, number] | null;
  rhrZ: number | null;
  resp7dAvg: number | null;
  respBaseMean: number | null;
  respBaseSd: number | null;
  respiratoryZ: number | null;
  spo27dAvg: number | null;
  spo2BaseMean: number | null;
  spo2BaseSd: number | null;
  spo2Z: number | null;
  temp7dAvg: number | null;
  tempBaseMean: number | null;
  tempBaseSd: number | null;
  sleepDebt7dMin: number | null;
  sleepEfficiencyPct: number | null;
  bedtimeHHMM: string | null;
  waketimeHHMM: string | null;
  sleepSpanHours: [number, number] | null;
  bedShiftedHours: number | null;
  wakeShiftedHours: number | null;
}

export function normalizeWindowDays(raw: number | undefined): HealthTelemetryWindowDays {
  if (raw === 14 || raw === 30 || raw === 90 || raw === 365) return raw;
  return 90;
}

export function isWeekendDateIso(dateIso: string): boolean {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0)).getUTCDay();
  return dow === 0 || dow === 6;
}

function parseClockToMinutes(hhmm: string | null): number | null {
  if (!hhmm) return null;
  const match = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function computeShiftedSleepSpanHours(
  bedHHMM: string | null,
  wakeHHMM: string | null
): { bedShiftedHours: number; wakeShiftedHours: number; span: [number, number] } | null {
  const bedMin = parseClockToMinutes(bedHHMM);
  const wakeMin = parseClockToMinutes(wakeHHMM);
  if (bedMin === null || wakeMin === null) return null;

  const bedHoursRaw = bedMin / 60;
  const bedShifted = bedHoursRaw < 16 ? bedHoursRaw + 24 : bedHoursRaw;
  let wakeShifted = wakeMin / 60;
  while (wakeShifted <= bedShifted) {
    wakeShifted += 24;
  }

  const durationH = wakeShifted - bedShifted;
  if (durationH < 1 || durationH > 16) return null;

  return {
    bedShiftedHours: round2(bedShifted),
    wakeShiftedHours: round2(wakeShifted),
    span: [round2(bedShifted), round2(wakeShifted)],
  };
}

export function formatShiftedHoursAsClock(shiftedHours: number): string {
  const totalMinutes = Math.round(shiftedHours * 60);
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function computeSleepEfficiencyPct(
  sleepMin: number | null,
  awakeMin: number | null
): number | null {
  if (sleepMin == null || sleepMin <= 0 || awakeMin == null || awakeMin < 0) return null;
  const totalInBed = sleepMin + awakeMin;
  if (totalInBed <= 0) return null;
  return round1((sleepMin / totalInBed) * 100);
}

export function getNumbersFromLogs(
  logs: RawHealthLogRow[],
  getter: (r: RawHealthLogRow) => number | null
): number[] {
  const out: number[] = [];
  for (const r of logs) {
    const val = getter(r);
    if (val != null && Number.isFinite(val)) out.push(val);
  }
  return out;
}

export function computeReadinessLevel(score: number | null): 0 | 1 | 2 | 3 | 4 {
  if (score == null) return 0;
  if (score >= 82) return 4;
  if (score >= 68) return 3;
  if (score >= 52) return 2;
  return 1;
}

export function computeSleepLevel(sleepMin: number | null, goalMin: number): 0 | 1 | 2 | 3 | 4 {
  if (sleepMin == null || sleepMin <= 0) return 0;
  if (sleepMin >= goalMin) return 4;
  if (sleepMin >= goalMin - 45) return 3;
  if (sleepMin >= goalMin - 105) return 2;
  return 1;
}

export function computeHrvLevel(hrvZ: number | null, hrvMs: number | null): 0 | 1 | 2 | 3 | 4 {
  if (hrvMs == null) return 0;
  if (hrvZ == null) return 2;
  if (hrvZ >= 0.8) return 4;
  if (hrvZ >= -0.3) return 3;
  if (hrvZ >= -1.2) return 2;
  return 1;
}

export function computeStepsLevel(steps: number | null, hasActivityFallback: boolean): 0 | 1 | 2 | 3 | 4 {
  const s = steps ?? 0;
  if (s >= 10_000) return 4;
  if (s >= 7_500) return 3;
  if (s >= 4_000) return 2;
  if (s > 0 || hasActivityFallback) return 1;
  return 0;
}

export interface ActiveKcalThresholds {
  t2: number;
  t3: number;
  t4: number;
}

const DEFAULT_ACTIVE_KCAL_THRESHOLDS: ActiveKcalThresholds = {
  t2: 250,
  t3: 450,
  t4: 700,
};

function percentileSorted(sortedAsc: number[], p: number): number {
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.floor((sortedAsc.length - 1) * p))
  );
  return sortedAsc[idx]!;
}

export function computePersonalActiveKcalThresholds(
  logs: RawHealthLogRow[],
  todayIso: string
): ActiveKcalThresholds {
  const closedVals = logs
    .filter((r) => r.date_iso < todayIso && r.active_calories_kcal != null && r.active_calories_kcal > 0)
    .map((r) => r.active_calories_kcal!)
    .sort((a, b) => a - b);

  if (closedVals.length < 14) return DEFAULT_ACTIVE_KCAL_THRESHOLDS;

  const p25 = percentileSorted(closedVals, 0.25);
  const p50 = percentileSorted(closedVals, 0.5);
  const p80 = percentileSorted(closedVals, 0.8);
  if (p80 <= p25) return DEFAULT_ACTIVE_KCAL_THRESHOLDS;

  const t2 = p25;
  const t3 = Math.max(p50, t2 + 1);
  const t4 = Math.max(p80, t3 + 1);
  return { t2, t3, t4 };
}

export function computeActiveKcalLevel(
  kcal: number | null,
  thresholds: ActiveKcalThresholds = DEFAULT_ACTIVE_KCAL_THRESHOLDS
): 0 | 1 | 2 | 3 | 4 {
  if (kcal == null || kcal <= 0) return 0;
  if (kcal >= thresholds.t4) return 4;
  if (kcal >= thresholds.t3) return 3;
  if (kcal >= thresholds.t2) return 2;
  return 1;
}

export function evaluateVectorStatus(
  key: HealthBiometricVectorDTO['key'],
  z: number | null,
  current: number | null,
  sleepDebt7dMin: number | null
): HealthBiometricVectorDTO['status'] {
  if (current === null && key !== 'sleep_debt') return 'no_data';
  switch (key) {
    case 'hrv': {
      if (z === null) return 'normal';
      if (z <= -1.5) return 'alert';
      if (z <= -0.75) return 'watch';
      if (z >= 0.75) return 'optimal';
      return 'normal';
    }
    case 'rhr': {
      if (z === null) return 'normal';
      if (z >= 1.5) return 'alert';
      if (z >= 0.75) return 'watch';
      if (z <= -0.75) return 'optimal';
      return 'normal';
    }
    case 'respiratory_rate': {
      if (z === null) return 'normal';
      if (z >= 2.0) return 'alert';
      if (z >= 1.2) return 'watch';
      return 'normal';
    }
    case 'skin_temp': {
      if (current === null) return 'no_data';
      if (current >= 0.5 || current <= -0.8) return 'alert';
      if (current >= 0.3 || current <= -0.5) return 'watch';
      return 'normal';
    }
    case 'spo2': {
      if (current === null) return 'no_data';
      if (current < 94 && (z === null || z <= -2)) return 'alert';
      if (current < 95) return 'watch';
      if (current >= 97) return 'optimal';
      return 'normal';
    }
    case 'sleep_debt': {
      if (sleepDebt7dMin === null) return 'no_data';
      if (sleepDebt7dMin >= 300) return 'alert';
      if (sleepDebt7dMin >= 180) return 'watch';
      if (sleepDebt7dMin <= 60) return 'optimal';
      return 'normal';
    }
  }
}
