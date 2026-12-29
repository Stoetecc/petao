import {
  computeAgeYears,
  computeEstimatedMaxHrBpm,
  isValidIsoCalendarDate,
} from '../../../shared/body-metrics.js';
import type {
  DailyCheckinDTO,
  HealthBiometricVectorDTO,
  HealthDayWorkoutSummaryDTO,
  HealthHeatmapDayEntryDTO,
  HealthLogSource,
  HealthTelemetryDTO,
  HealthTelemetrySeriesPointDTO,
  HealthTelemetryWindowDays,
} from '../../../shared/types.js';
import { getTodayIsoMadrid, shiftDateIso } from '../../utils/time.js';
import { loadDailyCheckinRows } from '../checkins.js';
import {
  clamp,
  computeReadinessBreakdown,
  computeReadinessFromScores,
  computeRobustZScore,
  extractClockHHMM,
  mean,
  ROBUST_Z_MIN_SCALE,
  round1,
  round2,
  stdDev,
} from '../analytics/health-features.js';
import { classifyWorkoutActivity, type FitnessDbContext } from './shared.js';

export interface HealthTelemetryOptions {
  year?: number | null;
  windowDays?: number;
  sleepGoalMinutes: number;
  stepsWeeklyGoal: number;
  birthDateIso: string | null;
}

interface RawHealthLogRow {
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

interface RawWorkoutRow {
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

function normalizeWindowDays(raw: number | undefined): HealthTelemetryWindowDays {
  if (raw === 14 || raw === 30 || raw === 90 || raw === 365) return raw;
  return 90;
}

function isWeekendDateIso(dateIso: string): boolean {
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

function computeShiftedSleepSpanHours(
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

function formatShiftedHoursAsClock(shiftedHours: number): string {
  const totalMinutes = Math.round(shiftedHours * 60);
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function computeSleepEfficiencyPct(
  sleepMin: number | null,
  awakeMin: number | null
): number | null {
  if (sleepMin == null || sleepMin <= 0 || awakeMin == null || awakeMin < 0) return null;
  const totalInBed = sleepMin + awakeMin;
  if (totalInBed <= 0) return null;
  return round1((sleepMin / totalInBed) * 100);
}

function getNumbersFromLogs(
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

function computeReadinessLevel(score: number | null): 0 | 1 | 2 | 3 | 4 {
  if (score == null) return 0;
  if (score >= 82) return 4;
  if (score >= 68) return 3;
  if (score >= 52) return 2;
  return 1;
}

function computeSleepLevel(sleepMin: number | null, goalMin: number): 0 | 1 | 2 | 3 | 4 {
  if (sleepMin == null || sleepMin <= 0) return 0;
  if (sleepMin >= goalMin) return 4;
  if (sleepMin >= goalMin - 45) return 3;
  if (sleepMin >= goalMin - 105) return 2;
  return 1;
}

function computeHrvLevel(hrvZ: number | null, hrvMs: number | null): 0 | 1 | 2 | 3 | 4 {
  if (hrvMs == null) return 0;
  if (hrvZ == null) return 2;
  if (hrvZ >= 0.8) return 4;
  if (hrvZ >= -0.3) return 3;
  if (hrvZ >= -1.2) return 2;
  return 1;
}

function computeStepsLevel(steps: number | null, hasActivityFallback: boolean): 0 | 1 | 2 | 3 | 4 {
  const s = steps ?? 0;
  if (s >= 10_000) return 4;
  if (s >= 7_500) return 3;
  if (s >= 4_000) return 2;
  if (s > 0 || hasActivityFallback) return 1;
  return 0;
}

function computeActiveKcalLevel(kcal: number | null): 0 | 1 | 2 | 3 | 4 {
  if (kcal == null || kcal <= 0) return 0;
  if (kcal >= 700) return 4;
  if (kcal >= 450) return 3;
  if (kcal >= 250) return 2;
  return 1;
}

function evaluateVectorStatus(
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

export function buildHealthTelemetry(
  ctx: FitnessDbContext,
  options: HealthTelemetryOptions
): HealthTelemetryDTO {
  const todayIso = getTodayIsoMadrid(new Date(), ctx.timeZone);
  const year = options.year ?? null;
  const windowDays = normalizeWindowDays(options.windowDays);
  const sleepGoalMinutes = Math.max(180, Math.min(840, Math.round(options.sleepGoalMinutes || 450)));
  const weeklySteps = Math.max(7_000, Math.round(options.stepsWeeklyGoal || 70_000));
  const dailySteps = Math.round(weeklySteps / 7);

  const ageYears =
    options.birthDateIso && isValidIsoCalendarDate(options.birthDateIso)
      ? computeAgeYears(options.birthDateIso, todayIso)
      : null;
  const estimatedMaxHrBpm = ageYears !== null ? computeEstimatedMaxHrBpm(ageYears) : null;

  const currentYear = Number(todayIso.slice(0, 4));
  const yearRows = ctx.sqlite
    .prepare(
      `SELECT DISTINCT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr
       FROM health_daily_logs
       ORDER BY yr DESC`
    )
    .all() as Array<{ yr: number }>;
  const availableYears = [...new Set<number>([currentYear, ...yearRows.map((r) => r.yr).filter(Boolean)])].sort(
    (a, b) => b - a
  );

  const heatmapStartIso = year ? `${year}-01-01` : shiftDateIso(todayIso, -364);
  const heatmapEndIso = year ? `${year}-12-31` : todayIso;
  const seriesEndIso = todayIso;
  const seriesStartIso = shiftDateIso(seriesEndIso, -(windowDays - 1));

  const earliestFetchIso = shiftDateIso(
    heatmapStartIso < seriesStartIso ? heatmapStartIso : seriesStartIso,
    -35
  );
  const latestFetchIso = heatmapEndIso > seriesEndIso ? heatmapEndIso : seriesEndIso;

  const rawLogs = ctx.sqlite
    .prepare(
      `SELECT date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
              active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
              sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
              resting_hr_bpm, hrv_ms, spo2_avg_pct, respiratory_rate_brpm,
              skin_temp_deviation_c, source
       FROM health_daily_logs
       WHERE date_iso >= ? AND date_iso <= ?
       ORDER BY date_iso ASC`
    )
    .all(earliestFetchIso, latestFetchIso) as RawHealthLogRow[];

  const earliestFetchDayIso = heatmapStartIso < seriesStartIso ? heatmapStartIso : seriesStartIso;
  const rawWorkouts = ctx.sqlite
    .prepare(
      `SELECT id, date_iso, name, source, exercise_type, duration_minutes,
              calories_kcal, avg_hr_bpm, active_zone_minutes, distance_meters,
              pace_sec_per_km, elevation_gain_meters, steps, has_gps,
              route_place_label, max_hr_bpm,
              hr_zone_light_sec, hr_zone_moderate_sec, hr_zone_vigorous_sec, hr_zone_peak_sec,
              pre_workout
       FROM fitness_workouts
       WHERE date_iso >= ? AND date_iso <= ?
       ORDER BY date_iso ASC, started_at ASC`
    )
    .all(earliestFetchDayIso, latestFetchIso) as RawWorkoutRow[];

  const checkinRows = loadDailyCheckinRows(ctx.sqlite, earliestFetchDayIso, latestFetchIso);
  const checkinByDate = new Map<string, DailyCheckinDTO>();
  for (const c of checkinRows) {
    const hasAnyData =
      c.energyScore != null ||
      c.stressScore != null ||
      c.tags.length > 0 ||
      Object.keys(c.discomforts).length > 0 ||
      c.notes != null;
    checkinByDate.set(c.dateIso, {
      dateIso: c.dateIso,
      energyScore: c.energyScore,
      stressScore: c.stressScore,
      tags: c.tags,
      discomforts: c.discomforts,
      notes: c.notes,
      hasAnyData,
      updatedAt: null,
    });
  }

  const workoutsByDate = new Map<string, HealthDayWorkoutSummaryDTO[]>();
  for (const w of rawWorkouts) {
    const item: HealthDayWorkoutSummaryDTO = {
      id: w.id,
      name: w.name,
      activityKind: classifyWorkoutActivity(w.source, w.exercise_type, w.name),
      durationMinutes: w.duration_minutes,
      caloriesKcal: w.calories_kcal,
      avgHrBpm: w.avg_hr_bpm,
      activeZoneMinutes: w.active_zone_minutes,
      distanceMeters: w.distance_meters != null ? round1(w.distance_meters) : null,
      paceSecPerKm: w.pace_sec_per_km,
      preWorkout: Boolean(w.pre_workout),
      hasGps: w.has_gps === 1,
      routePlaceLabel: w.route_place_label,
      elevationGainMeters:
        w.elevation_gain_meters != null ? round1(w.elevation_gain_meters) : null,
      steps: w.steps,
      maxHrBpm: w.max_hr_bpm,
      hrZones: (() => {
        if (
          w.hr_zone_light_sec == null &&
          w.hr_zone_moderate_sec == null &&
          w.hr_zone_vigorous_sec == null &&
          w.hr_zone_peak_sec == null
        ) {
          return null;
        }
        const lightSec = Math.max(0, Math.round(w.hr_zone_light_sec ?? 0));
        const moderateSec = Math.max(0, Math.round(w.hr_zone_moderate_sec ?? 0));
        const vigorousSec = Math.max(0, Math.round(w.hr_zone_vigorous_sec ?? 0));
        const peakSec = Math.max(0, Math.round(w.hr_zone_peak_sec ?? 0));
        const totalSec = lightSec + moderateSec + vigorousSec + peakSec;
        return totalSec > 0 ? { lightSec, moderateSec, vigorousSec, peakSec, totalSec } : null;
      })(),
    };
    const arr = workoutsByDate.get(w.date_iso);
    if (arr) arr.push(item);
    else workoutsByDate.set(w.date_iso, [item]);
  }

  const logByDate = new Map(rawLogs.map((r) => [r.date_iso, r]));

  interface DayComputedMetrics {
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

  const computedByDate = new Map<string, DayComputedMetrics>();

  const computeForDate = (dateIso: string): DayComputedMetrics => {
    const cached = computedByDate.get(dateIso);
    if (cached) return cached;

    if (dateIso > todayIso) {
      const emptyFuture: DayComputedMetrics = {
        row: null,
        readiness: {
          score: null,
          label: 'sin_datos',
          components: { hrvZ: null, rhrZ: null, sleepDebt7dMin: null },
        },
        breakdown: {
          base: 70,
          hrvDeltaPts: 0,
          rhrDeltaPts: 0,
          sleepDebtPenaltyPts: 0,
          strainPenaltyPts: 0,
        },
        hrv7dAvg: null,
        hrvBaseMean: null,
        hrvBaseSd: null,
        hrvBandRange: null,
        hrvZ: null,
        rhr7dAvg: null,
        rhrBaseMean: null,
        rhrBaseSd: null,
        rhrBandRange: null,
        rhrZ: null,
        resp7dAvg: null,
        respBaseMean: null,
        respBaseSd: null,
        respiratoryZ: null,
        spo27dAvg: null,
        spo2BaseMean: null,
        spo2BaseSd: null,
        spo2Z: null,
        temp7dAvg: null,
        tempBaseMean: null,
        tempBaseSd: null,
        sleepDebt7dMin: null,
        sleepEfficiencyPct: null,
        bedtimeHHMM: null,
        waketimeHHMM: null,
        sleepSpanHours: null,
        bedShiftedHours: null,
        wakeShiftedHours: null,
      };
      computedByDate.set(dateIso, emptyFuture);
      return emptyFuture;
    }

    const row = logByDate.get(dateIso) ?? null;
    const w30Start = shiftDateIso(dateIso, -30);
    const w7Start = shiftDateIso(dateIso, -6);

    const logs30: typeof rawLogs = [];
    for (let offset = 30; offset >= 1; offset -= 1) {
      const r = logByDate.get(shiftDateIso(dateIso, -offset));
      if (r) logs30.push(r);
    }
    const logs7: typeof rawLogs = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const r = logByDate.get(shiftDateIso(dateIso, -offset));
      if (r) logs7.push(r);
    }
    void w30Start;
    void w7Start;

    const hrv30 = getNumbersFromLogs(logs30, (r) => r.hrv_ms);
    const hrv7 = getNumbersFromLogs(logs7, (r) => r.hrv_ms);
    const rhr30 = getNumbersFromLogs(logs30, (r) => r.resting_hr_bpm);
    const rhr7 = getNumbersFromLogs(logs7, (r) => r.resting_hr_bpm);
    const resp30 = getNumbersFromLogs(logs30, (r) => r.respiratory_rate_brpm);
    const resp7 = getNumbersFromLogs(logs7, (r) => r.respiratory_rate_brpm);
    const spo230 = getNumbersFromLogs(logs30, (r) => r.spo2_avg_pct);
    const spo27 = getNumbersFromLogs(logs7, (r) => r.spo2_avg_pct);
    const temp30 = getNumbersFromLogs(logs30, (r) => r.skin_temp_deviation_c);
    const temp7 = getNumbersFromLogs(logs7, (r) => r.skin_temp_deviation_c);
    const sleep7 = getNumbersFromLogs(logs7, (r) =>
      r.sleep_minutes != null && r.sleep_minutes > 0 ? r.sleep_minutes : null
    );

    const hrvCurrent = row?.hrv_ms != null ? round1(row.hrv_ms) : null;
    const rhrCurrent = row?.resting_hr_bpm != null ? Math.round(row.resting_hr_bpm) : null;
    const respCurrent = row?.respiratory_rate_brpm != null ? round1(row.respiratory_rate_brpm) : null;
    const spo2Current = row?.spo2_avg_pct != null ? round1(row.spo2_avg_pct) : null;
    const tempCurrent = row?.skin_temp_deviation_c != null ? round2(row.skin_temp_deviation_c) : null;

    const hrvMeanRaw = mean(hrv30);
    const hrvSdRaw = stdDev(hrv30);
    const hrvBaseMean = hrvMeanRaw !== null ? round1(hrvMeanRaw) : null;
    const hrvBaseSd = hrvSdRaw !== null ? round1(hrvSdRaw) : null;
    const hrvBandRange: [number, number] | null =
      hrvMeanRaw !== null && hrvSdRaw !== null
        ? [round1(Math.max(0, hrvMeanRaw - hrvSdRaw)), round1(hrvMeanRaw + hrvSdRaw)]
        : null;

    const rhrMeanRaw = mean(rhr30);
    const rhrSdRaw = stdDev(rhr30);
    const rhrBaseMean = rhrMeanRaw !== null ? round1(rhrMeanRaw) : null;
    const rhrBaseSd = rhrSdRaw !== null ? round1(rhrSdRaw) : null;
    const rhrBandRange: [number, number] | null =
      rhrMeanRaw !== null && rhrSdRaw !== null
        ? [round1(Math.max(20, rhrMeanRaw - rhrSdRaw)), round1(rhrMeanRaw + rhrSdRaw)]
        : null;

    const respMeanRaw = mean(resp30);
    const respSdRaw = stdDev(resp30);
    const spo2MeanRaw = mean(spo230);
    const spo2SdRaw = stdDev(spo230);
    const tempMeanRaw = mean(temp30);
    const tempSdRaw = stdDev(temp30);

    const hrvZ = computeRobustZScore(hrvCurrent, hrv30);
    const rhrZ = computeRobustZScore(rhrCurrent, rhr30, ROBUST_Z_MIN_SCALE.rhrBpm);
    const respiratoryZ = computeRobustZScore(
      respCurrent,
      resp30,
      ROBUST_Z_MIN_SCALE.respiratoryRateBrpm
    );
    const spo2Z = computeRobustZScore(spo2Current, spo230);

    const sleepDebt7dMin =
      sleep7.length >= 3
        ? Math.round(
            Math.max(
              0,
              sleep7.reduce((acc, m) => acc + (sleepGoalMinutes - m), 0)
            )
          )
        : null;

    const hasDayBiometrics =
      row != null &&
      (row.hrv_ms != null ||
        row.resting_hr_bpm != null ||
        (row.sleep_minutes != null && row.sleep_minutes > 0));

    const readiness = hasDayBiometrics
      ? computeReadinessFromScores({
          hrvZ,
          rhrZ,
          sleepDebt7dMin,
          respiratoryZ,
          skinTempDeltaC: tempCurrent,
          spo2AvgPct: row?.spo2_avg_pct ?? null,
        })
      : {
          score: null,
          label: 'sin_datos' as const,
          components: { hrvZ: null, rhrZ: null, sleepDebt7dMin: null },
        };

    const breakdown = hasDayBiometrics
      ? computeReadinessBreakdown({
          hrvZ,
          rhrZ,
          sleepDebt7dMin,
          respiratoryZ,
          skinTempDeltaC: tempCurrent,
          spo2AvgPct: row?.spo2_avg_pct ?? null,
        })
      : {
          base: 70,
          hrvDeltaPts: 0,
          rhrDeltaPts: 0,
          sleepDebtPenaltyPts: 0,
          strainPenaltyPts: 0,
        };

    const bedtimeHHMM = extractClockHHMM(row?.sleep_start_at ?? null);
    const waketimeHHMM = extractClockHHMM(row?.sleep_end_at ?? null);
    const spanParsed = computeShiftedSleepSpanHours(bedtimeHHMM, waketimeHHMM);

    const result: DayComputedMetrics = {
      row,
      readiness,
      breakdown,
      hrv7dAvg: mean(hrv7) !== null ? round1(mean(hrv7)!) : null,
      hrvBaseMean,
      hrvBaseSd,
      hrvBandRange,
      hrvZ,
      rhr7dAvg: mean(rhr7) !== null ? round1(mean(rhr7)!) : null,
      rhrBaseMean,
      rhrBaseSd,
      rhrBandRange,
      rhrZ,
      resp7dAvg: mean(resp7) !== null ? round1(mean(resp7)!) : null,
      respBaseMean: respMeanRaw !== null ? round1(respMeanRaw) : null,
      respBaseSd: respSdRaw !== null ? round2(respSdRaw) : null,
      respiratoryZ,
      spo27dAvg: mean(spo27) !== null ? round1(mean(spo27)!) : null,
      spo2BaseMean: spo2MeanRaw !== null ? round1(spo2MeanRaw) : null,
      spo2BaseSd: spo2SdRaw !== null ? round2(spo2SdRaw) : null,
      spo2Z,
      temp7dAvg: mean(temp7) !== null ? round2(mean(temp7)!) : null,
      tempBaseMean: tempMeanRaw !== null ? round2(tempMeanRaw) : null,
      tempBaseSd: tempSdRaw !== null ? round2(tempSdRaw) : null,
      sleepDebt7dMin,
      sleepEfficiencyPct: computeSleepEfficiencyPct(
        row?.sleep_minutes ?? null,
        row?.sleep_awake_minutes ?? null
      ),
      bedtimeHHMM,
      waketimeHHMM,
      sleepSpanHours: spanParsed?.span ?? null,
      bedShiftedHours: spanParsed?.bedShiftedHours ?? null,
      wakeShiftedHours: spanParsed?.wakeShiftedHours ?? null,
    };

    computedByDate.set(dateIso, result);
    return result;
  };

  // Build requested window series (chronological)
  const series: HealthTelemetrySeriesPointDTO[] = [];
  const bedHoursAll: number[] = [];
  const wakeHoursAll: number[] = [];
  const midWeekdayHours: number[] = [];
  const midWeekendHours: number[] = [];
  const sleepMinsList: number[] = [];
  const efficiencyList: number[] = [];
  let sumAsleepForPhases = 0;
  let sumTotalInBedForPhases = 0;
  let sumDeep = 0;
  let sumRem = 0;
  let sumLight = 0;
  let sumAwake = 0;
  let phaseDaysCount = 0;

  let cur = seriesStartIso;
  while (cur <= seriesEndIso) {
    const c = computeForDate(cur);
    const r = c.row;
    const dayWorkouts = workoutsByDate.get(cur) ?? [];
    const sleepMin = r?.sleep_minutes ?? null;
    const deepMin = r?.sleep_deep_minutes ?? null;
    const remMin = r?.sleep_rem_minutes ?? null;
    const lightMin = r?.sleep_light_minutes ?? null;
    const awakeMin = r?.sleep_awake_minutes ?? null;
    const isWknd = isWeekendDateIso(cur);

    if (sleepMin != null && sleepMin > 0) {
      sleepMinsList.push(sleepMin);
      if (deepMin != null || remMin != null || lightMin != null) {
        const d = Math.max(0, deepMin ?? 0);
        const rm = Math.max(0, remMin ?? 0);
        const lg = Math.max(0, lightMin ?? Math.max(0, sleepMin - d - rm));
        const aw = Math.max(0, awakeMin ?? 0);
        sumAsleepForPhases += d + rm + lg;
        sumTotalInBedForPhases += d + rm + lg + aw;
        sumDeep += d;
        sumRem += rm;
        sumLight += lg;
        sumAwake += aw;
        phaseDaysCount += 1;
      }
    }

    if (c.sleepEfficiencyPct !== null) {
      efficiencyList.push(c.sleepEfficiencyPct);
    }

    const isMainSleep = sleepMin == null || sleepMin >= 180;
    if (isMainSleep && c.bedShiftedHours !== null && c.wakeShiftedHours !== null) {
      bedHoursAll.push(c.bedShiftedHours);
      wakeHoursAll.push(c.wakeShiftedHours);
      const mid = (c.bedShiftedHours + c.wakeShiftedHours) / 2;
      if (isWknd) midWeekendHours.push(mid);
      else midWeekdayHours.push(mid);
    }

    series.push({
      dateIso: cur,
      isWeekend: isWknd,
      readinessScore: c.readiness.score,
      readinessLabel: c.readiness.label,
      hrvMs: r?.hrv_ms != null ? round1(r.hrv_ms) : null,
      hrv7dAvg: c.hrv7dAvg,
      hrvBaseMean: c.hrvBaseMean,
      hrvBandRange: c.hrvBandRange,
      hrvZ: c.hrvZ,
      restingHrBpm: r?.resting_hr_bpm ?? null,
      rhr7dAvg: c.rhr7dAvg,
      rhrBaseMean: c.rhrBaseMean,
      rhrBandRange: c.rhrBandRange,
      rhrZ: c.rhrZ,
      spo2AvgPct: r?.spo2_avg_pct != null ? round1(r.spo2_avg_pct) : null,
      respiratoryRateBrpm:
        r?.respiratory_rate_brpm != null ? round1(r.respiratory_rate_brpm) : null,
      respiratoryZ: c.respiratoryZ,
      skinTempDeviationC:
        r?.skin_temp_deviation_c != null ? round2(r.skin_temp_deviation_c) : null,
      sleepMinutes: sleepMin,
      sleepHours: sleepMin != null ? round2(sleepMin / 60) : null,
      deepHours: deepMin != null ? round2(deepMin / 60) : null,
      remHours: remMin != null ? round2(remMin / 60) : null,
      lightHours: lightMin != null ? round2(lightMin / 60) : null,
      awakeHours: awakeMin != null ? round2(awakeMin / 60) : null,
      sleepEfficiencyPct: c.sleepEfficiencyPct,
      bedtimeHHMM: c.bedtimeHHMM,
      waketimeHHMM: c.waketimeHHMM,
      sleepSpanHours: c.sleepSpanHours,
      steps: r?.steps ?? null,
      distanceKm: r?.distance_meters != null ? round2(r.distance_meters / 1000) : null,
      activeMinutes: r?.active_minutes ?? null,
      activeCaloriesKcal: r?.active_calories_kcal ?? null,
      totalCaloriesKcal: r?.total_calories_kcal ?? null,
      preWorkout: (() => {
        const ck = checkinByDate.get(cur);
        return ck ? ck.tags.includes('pre_workout') : dayWorkouts.some((w) => w.preWorkout);
      })(),
      workoutsCount: dayWorkouts.length,
      workoutNames: dayWorkouts.map((w) => w.name),
      checkin: (() => {
        const ck = checkinByDate.get(cur);
        return ck && ck.hasAnyData ? ck : null;
      })(),
    });

    cur = shiftDateIso(cur, 1);
  }

  // Build heatmapDays
  const heatmapDays: HealthHeatmapDayEntryDTO[] = [];
  let hCur = heatmapStartIso;
  while (hCur <= heatmapEndIso) {
    const c = computeForDate(hCur);
    const r = c.row;
    const dayWorkouts = workoutsByDate.get(hCur) ?? [];
    const hasActivityFallback =
      (r?.sleep_minutes ?? 0) > 0 || (r?.active_minutes ?? 0) > 0 || dayWorkouts.length > 0;

    heatmapDays.push({
      dateIso: hCur,
      readinessScore: c.readiness.score,
      readinessLevel: computeReadinessLevel(c.readiness.score),
      sleepMinutes: r?.sleep_minutes ?? null,
      sleepLevel: computeSleepLevel(r?.sleep_minutes ?? null, sleepGoalMinutes),
      hrvMs: r?.hrv_ms != null ? round1(r.hrv_ms) : null,
      hrvLevel: computeHrvLevel(c.hrvZ, r?.hrv_ms ?? null),
      steps: r?.steps ?? null,
      stepsLevel: computeStepsLevel(r?.steps ?? null, hasActivityFallback),
      activeCaloriesKcal: r?.active_calories_kcal ?? null,
      activeKcalLevel: computeActiveKcalLevel(r?.active_calories_kcal ?? null),
      restingHrBpm: r?.resting_hr_bpm ?? null,
      spo2AvgPct: r?.spo2_avg_pct != null ? round1(r.spo2_avg_pct) : null,
      respiratoryRateBrpm:
        r?.respiratory_rate_brpm != null ? round1(r.respiratory_rate_brpm) : null,
      skinTempDeviationC:
        r?.skin_temp_deviation_c != null ? round2(r.skin_temp_deviation_c) : null,
      activeMinutes: r?.active_minutes ?? null,
      totalCaloriesKcal: r?.total_calories_kcal ?? null,
      distanceKm: r?.distance_meters != null ? round2(r.distance_meters / 1000) : null,
      sleepDeepMinutes: r?.sleep_deep_minutes ?? null,
      sleepRemMinutes: r?.sleep_rem_minutes ?? null,
      sleepLightMinutes: r?.sleep_light_minutes ?? null,
      sleepAwakeMinutes: r?.sleep_awake_minutes ?? null,
      sleepEfficiencyPct: c.sleepEfficiencyPct,
      bedtimeHHMM: c.bedtimeHHMM,
      waketimeHHMM: c.waketimeHHMM,
      source: r ? (r.source as HealthLogSource) : null,
      workouts: dayWorkouts,
      checkin: (() => {
        const ck = checkinByDate.get(hCur);
        return ck && ck.hasAnyData ? ck : null;
      })(),
    });

    hCur = shiftDateIso(hCur, 1);
  }

  // Reference snapshot: most recent day with recovery/sleep telemetry up to todayIso
  const snapshotRow = [...rawLogs]
    .filter(
      (r) =>
        r.date_iso <= todayIso &&
        (r.hrv_ms != null ||
          r.resting_hr_bpm != null ||
          r.sleep_minutes != null ||
          r.spo2_avg_pct != null ||
          r.respiratory_rate_brpm != null ||
          r.skin_temp_deviation_c != null)
    )
    .at(-1);

  const referenceDateIso = snapshotRow?.date_iso ?? rawLogs.filter((r) => r.date_iso <= todayIso).at(-1)?.date_iso ?? null;
  const snap = referenceDateIso ? computeForDate(referenceDateIso) : null;
  const snapRow = snap?.row ?? null;

  const hrvZ = snap?.hrvZ ?? null;
  const rhrZ = snap?.rhrZ ?? null;
  const respZ = snap?.respiratoryZ ?? null;
  const tempVal = snapRow?.skin_temp_deviation_c != null ? round2(snapRow.skin_temp_deviation_c) : null;
  const spo2Val = snapRow?.spo2_avg_pct != null ? round1(snapRow.spo2_avg_pct) : null;
  const spo2Z = snap?.spo2Z ?? null;

  const triggeredMetrics: string[] = [];
  if (respZ !== null && respZ >= 2) triggeredMetrics.push(`FR ${round1(snapRow!.respiratory_rate_brpm!)} rpm (z +${respZ})`);
  if (tempVal !== null && (tempVal >= 0.5 || tempVal <= -0.8)) {
    triggeredMetrics.push(`Temp ${tempVal > 0 ? `+${tempVal}` : tempVal} °C`);
  }
  if (spo2Val !== null && spo2Val < 94 && (spo2Z === null || spo2Z <= -2)) {
    triggeredMetrics.push(spo2Z !== null ? `SpO₂ ${spo2Val}% (z ${spo2Z})` : `SpO₂ ${spo2Val}%`);
  }

  const hasAutonomicFatigue = (hrvZ !== null && hrvZ <= -1.5) || (rhrZ !== null && rhrZ >= 1.5);
  let strainStatus: 'ok' | 'watch' | 'alert' = 'ok';
  if (triggeredMetrics.length >= 2 || (triggeredMetrics.length === 1 && hasAutonomicFatigue)) {
    strainStatus = 'alert';
  } else if (
    triggeredMetrics.length === 1 ||
    (tempVal !== null && (tempVal >= 0.3 || tempVal <= -0.5)) ||
    (respZ !== null && respZ >= 1.2)
  ) {
    strainStatus = 'watch';
  }

  let autonomicState: HealthTelemetryDTO['autonomicSnapshot']['autonomicState'] = 'insufficient_data';
  let autonomicTitle = 'Sin telemetría nocturna suficiente';
  let autonomicSummary =
    'Sincroniza Google Health o registra VFC, FC de reposo y sueño para calcular tu estado autonómico.';

  if (snap && (hrvZ !== null || rhrZ !== null || snap.readiness.score !== null)) {
    if (strainStatus === 'alert') {
      autonomicState = 'systemic_strain';
      autonomicTitle = 'Tensión sistémica nocturna';
      autonomicSummary = `Desviación en biosensores nocturnos (${triggeredMetrics.join(' · ')}). Conviene priorizar recuperación y vigilar síntomas.`;
    } else if ((hrvZ !== null && hrvZ <= -0.9) || (rhrZ !== null && rhrZ >= 0.9)) {
      autonomicState = 'sympathetic_load';
      autonomicTitle = 'Fatiga simpática acumulada';
      autonomicSummary =
        'Predominio simpático respecto a tu base de 30 días (VFC comprimida o FC reposo elevada). Ajusta volumen o intensidad si persiste.';
    } else if ((hrvZ !== null && hrvZ >= 0.6) && (rhrZ === null || rhrZ <= 0.3)) {
      autonomicState = 'supercompensation';
      autonomicTitle = 'Supercompensación parasimpática';
      autonomicSummary =
        'VFC por encima de tu base habitual con pulso basal contenido: ventana favorable para cargas exigentes o intentos de marca.';
    } else {
      autonomicState = 'balanced';
      autonomicTitle = 'Homeostasis autonómica estable';
      autonomicSummary =
        'Tus biométricos nocturnos oscilan dentro de tu rango basal estable respecto a tus últimos 30 días.';
    }
  }

  const vectors: HealthBiometricVectorDTO[] = [
    {
      key: 'hrv',
      label: 'VFC nocturna',
      unit: 'ms',
      current: snapRow?.hrv_ms != null ? round1(snapRow.hrv_ms) : null,
      avg7d: snap?.hrv7dAvg ?? null,
      baseline30dMean: snap?.hrvBaseMean ?? null,
      baseline30dSd: snap?.hrvBaseSd ?? null,
      zScore: hrvZ,
      status: evaluateVectorStatus('hrv', hrvZ, snapRow?.hrv_ms ?? null, snap?.sleepDebt7dMin ?? null),
      polarity: 'higher_better',
    },
    {
      key: 'rhr',
      label: 'FC reposo',
      unit: 'bpm',
      current: snapRow?.resting_hr_bpm ?? null,
      avg7d: snap?.rhr7dAvg ?? null,
      baseline30dMean: snap?.rhrBaseMean ?? null,
      baseline30dSd: snap?.rhrBaseSd ?? null,
      zScore: rhrZ,
      status: evaluateVectorStatus('rhr', rhrZ, snapRow?.resting_hr_bpm ?? null, snap?.sleepDebt7dMin ?? null),
      polarity: 'lower_better',
    },
    {
      key: 'respiratory_rate',
      label: 'Frec. respiratoria',
      unit: 'rpm',
      current: snapRow?.respiratory_rate_brpm != null ? round1(snapRow.respiratory_rate_brpm) : null,
      avg7d: snap?.resp7dAvg ?? null,
      baseline30dMean: snap?.respBaseMean ?? null,
      baseline30dSd: snap?.respBaseSd ?? null,
      zScore: respZ,
      status: evaluateVectorStatus(
        'respiratory_rate',
        respZ,
        snapRow?.respiratory_rate_brpm ?? null,
        snap?.sleepDebt7dMin ?? null
      ),
      polarity: 'lower_better',
    },
    {
      key: 'skin_temp',
      label: 'Desv. térmica',
      unit: '°C',
      current: tempVal,
      avg7d: snap?.temp7dAvg ?? null,
      baseline30dMean: snap?.tempBaseMean ?? null,
      baseline30dSd: snap?.tempBaseSd ?? null,
      zScore: null,
      status: evaluateVectorStatus('skin_temp', null, tempVal, snap?.sleepDebt7dMin ?? null),
      polarity: 'neutral_zero',
    },
    {
      key: 'spo2',
      label: 'SpO₂ media',
      unit: '%',
      current: spo2Val,
      avg7d: snap?.spo27dAvg ?? null,
      baseline30dMean: snap?.spo2BaseMean ?? null,
      baseline30dSd: snap?.spo2BaseSd ?? null,
      zScore: spo2Z,
      status: evaluateVectorStatus('spo2', spo2Z, spo2Val, snap?.sleepDebt7dMin ?? null),
      polarity: 'higher_better',
    },
    {
      key: 'sleep_debt',
      label: 'Deuda sueño 7d',
      unit: 'min',
      current: snap?.sleepDebt7dMin ?? null,
      avg7d: null,
      baseline30dMean: null,
      baseline30dSd: null,
      zScore: null,
      status: evaluateVectorStatus('sleep_debt', null, snap?.sleepDebt7dMin ?? null, snap?.sleepDebt7dMin ?? null),
      polarity: 'lower_better',
    },
  ];

  // Circadian summary over selected window
  const avgBedH = mean(bedHoursAll);
  const avgWakeH = mean(wakeHoursAll);
  const bedSdH = stdDev(bedHoursAll);
  const wakeSdH = stdDev(wakeHoursAll);
  const bedtimeStdMinutes = bedSdH !== null ? Math.round(bedSdH * 60) : null;
  const waketimeStdMinutes = wakeSdH !== null ? Math.round(wakeSdH * 60) : null;
  const wkndMid = mean(midWeekendHours);
  const wkdayMid = mean(midWeekdayHours);
  const socialJetlagMinutes =
    wkndMid !== null && wkdayMid !== null ? Math.round((wkndMid - wkdayMid) * 60) : null;
  const regularityScore =
    bedtimeStdMinutes !== null
      ? Math.round(
          clamp(
            100 - bedtimeStdMinutes * 0.55 - Math.abs(socialJetlagMinutes ?? 0) * 0.25,
            0,
            100
          )
        )
      : null;

  return {
    referenceDateIso,
    todayIso,
    windowDays,
    heatmapYear: year,
    availableYears,
    goals: {
      sleepMinutes: sleepGoalMinutes,
      dailySteps,
      weeklySteps,
      estimatedMaxHrBpm,
    },
    autonomicSnapshot: {
      dateIso: referenceDateIso,
      readiness: {
        score: snap?.readiness.score ?? null,
        label: snap?.readiness.label ?? 'sin_datos',
        breakdown: snap?.breakdown ?? {
          base: 70,
          hrvDeltaPts: 0,
          rhrDeltaPts: 0,
          sleepDebtPenaltyPts: 0,
          strainPenaltyPts: 0,
        },
      },
      autonomicState,
      autonomicTitle,
      autonomicSummary,
      nocturnalStrain: {
        status: strainStatus,
        triggeredMetrics,
        summary:
          triggeredMetrics.length > 0
            ? triggeredMetrics.join(' · ')
            : strainStatus === 'watch'
              ? 'Ligera desviación térmica o respiratoria en observación'
              : 'Biosensores nocturnos estables dentro de rango basal',
      },
      vectors,
    },
    circadianSummary: {
      avgSleepMinutes: mean(sleepMinsList) !== null ? Math.round(mean(sleepMinsList)!) : null,
      avgEfficiencyPct: mean(efficiencyList) !== null ? round1(mean(efficiencyList)!) : null,
      sleepDebt7dMinutes: snap?.sleepDebt7dMin ?? null,
      deepPct:
        phaseDaysCount > 0 && sumAsleepForPhases > 0
          ? round1((sumDeep / sumAsleepForPhases) * 100)
          : null,
      remPct:
        phaseDaysCount > 0 && sumAsleepForPhases > 0
          ? round1((sumRem / sumAsleepForPhases) * 100)
          : null,
      lightPct:
        phaseDaysCount > 0 && sumAsleepForPhases > 0
          ? round1((sumLight / sumAsleepForPhases) * 100)
          : null,
      awakePct:
        phaseDaysCount > 0 && sumTotalInBedForPhases > 0
          ? round1((sumAwake / sumTotalInBedForPhases) * 100)
          : null,
      avgBedtimeHHMM: avgBedH !== null ? formatShiftedHoursAsClock(avgBedH) : null,
      avgWaketimeHHMM: avgWakeH !== null ? formatShiftedHoursAsClock(avgWakeH) : null,
      bedtimeStdMinutes,
      waketimeStdMinutes,
      socialJetlagMinutes,
      regularityScore,
    },
    series,
    heatmapDays,
  };
}
