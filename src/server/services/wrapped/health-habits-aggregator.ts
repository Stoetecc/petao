import type Database from 'better-sqlite3';
import { DEFAULT_TAG_BY_SLUG, DISCOMFORT_ZONE_BY_ID } from '../../../shared/checkins.js';
import type { AnnualWrappedPayloadDTO } from '../../../shared/types.js';
import {
  getLocalHourMinuteInTz,
  parseLocalDateTimeIsoToUnixInTz,
} from '../../utils/time.js';
import { computeMultiLagCorrelations } from '../analytics/correlations.js';
import type { HealthDailyRow, WorkoutLogRow } from '../analytics/health-features.js';
import { loadDailyCheckinRows, loadTagLabelMap } from '../checkins.js';
import { round1 } from '../fitness/shared.js';
import { avgOf, computeMedianClock, formatGeoEquivalence, formatMonthLabel } from './helpers.js';

export interface HealthAndHabitsAggregation {
  healthLogsForAnalytics: HealthDailyRow[];
  health: AnnualWrappedPayloadDTO['health'];
  checkinDays: number;
  habitsAndBody: AnnualWrappedPayloadDTO['habitsAndBody'];
}

export function aggregateAnnualHealthAndHabits(
  sqlite: Database.Database,
  params: {
    yearStart: string;
    yearEnd: string;
    timeZone: string;
    healthModuleEnabled: boolean;
    activeDaySet: ReadonlySet<string>;
    hydratedWorkoutsForAnalytics: WorkoutLogRow[];
  }
): HealthAndHabitsAggregation {
  const {
    yearStart,
    yearEnd,
    timeZone,
    healthModuleEnabled,
    activeDaySet,
    hydratedWorkoutsForAnalytics,
  } = params;

  // 1. Salud y wearables
  const healthRows = healthModuleEnabled
    ? (sqlite
        .prepare(
          `SELECT date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
                  active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
                  sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
                  sleep_sessions, resting_hr_bpm, hrv_ms, spo2_avg_pct,
                  respiratory_rate_brpm, skin_temp_deviation_c
           FROM health_daily_logs
           WHERE date_iso >= ? AND date_iso <= ?
           ORDER BY date_iso ASC`
        )
        .all(yearStart, yearEnd) as Array<{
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
        sleep_sessions: number | null;
        resting_hr_bpm: number | null;
        hrv_ms: number | null;
        spo2_avg_pct: number | null;
        respiratory_rate_brpm: number | null;
        skin_temp_deviation_c: number | null;
      }>)
    : [];

  const healthLogsForAnalytics: HealthDailyRow[] = healthRows.map((r) => ({
    dateIso: r.date_iso,
    steps: r.steps,
    distanceMeters: r.distance_meters,
    activeCaloriesKcal: r.active_calories_kcal,
    totalCaloriesKcal: r.total_calories_kcal,
    activeMinutes: r.active_minutes,
    sleepMinutes: r.sleep_minutes,
    sleepDeepMinutes: r.sleep_deep_minutes,
    sleepRemMinutes: r.sleep_rem_minutes,
    sleepLightMinutes: r.sleep_light_minutes,
    sleepAwakeMinutes: r.sleep_awake_minutes,
    sleepStartAt: r.sleep_start_at,
    sleepEndAt: r.sleep_end_at,
    sleepSessions: r.sleep_sessions,
    restingHrBpm: r.resting_hr_bpm,
    hrvMs: r.hrv_ms,
    spo2AvgPct: r.spo2_avg_pct,
    respiratoryRateBrpm: r.respiratory_rate_brpm,
    skinTempDeviationC: r.skin_temp_deviation_c,
  }));

  let totalSteps = 0;
  let stepsDays = 0;
  let totalDistanceM = 0;
  let totalSleepMin = 0;
  let totalSleepDays = 0;
  let deepPlusRemMin = 0;
  let stagesTotalMin = 0;
  let deepSleepMin = 0;
  let remSleepMin = 0;
  let totalActiveCaloriesKcal = 0;
  let totalActiveMinutes = 0;
  const bedtimeMinutes: number[] = [];
  const wakeMinutes: number[] = [];
  const spo2Vals: number[] = [];
  const respRateVals: number[] = [];
  const hrvVals: number[] = [];
  const rhrVals: number[] = [];
  const q1Hrv: number[] = [];
  const q4Hrv: number[] = [];
  const q1Rhr: number[] = [];
  const q4Rhr: number[] = [];
  let bestRecoveryNight: AnnualWrappedPayloadDTO['health']['bestRecoveryNight'] = null;
  let bestRecoveryHrvRaw = -Infinity;

  for (const r of healthLogsForAnalytics) {
    if (r.steps != null && r.steps > 0) {
      totalSteps += r.steps;
      stepsDays += 1;
    }
    if (r.distanceMeters != null && r.distanceMeters > 0) totalDistanceM += r.distanceMeters;
    if (r.activeCaloriesKcal != null && r.activeCaloriesKcal > 0) {
      totalActiveCaloriesKcal += r.activeCaloriesKcal;
    }
    if (r.activeMinutes != null && r.activeMinutes > 0) totalActiveMinutes += r.activeMinutes;
    if (r.sleepMinutes != null && r.sleepMinutes > 0) {
      totalSleepMin += r.sleepMinutes;
      totalSleepDays += 1;
      const safeDeep = r.sleepDeepMinutes != null && r.sleepDeepMinutes > 0 ? r.sleepDeepMinutes : 0;
      const safeRem = r.sleepRemMinutes != null && r.sleepRemMinutes > 0 ? r.sleepRemMinutes : 0;
      deepSleepMin += safeDeep;
      remSleepMin += safeRem;
      if (r.sleepDeepMinutes != null && r.sleepRemMinutes != null) {
        deepPlusRemMin += safeDeep + safeRem;
        stagesTotalMin += r.sleepMinutes;
      }
    }
    const isMainSleep = r.sleepMinutes == null || r.sleepMinutes >= 180;
    if (r.sleepStartAt && isMainSleep) {
      const bedUnix = parseLocalDateTimeIsoToUnixInTz(r.sleepStartAt, timeZone);
      if (bedUnix != null) {
        const hm = getLocalHourMinuteInTz(new Date(bedUnix * 1000), timeZone);
        bedtimeMinutes.push(hm.hour * 60 + hm.minute);
      }
    }
    if (r.sleepEndAt && isMainSleep) {
      const wakeUnix = parseLocalDateTimeIsoToUnixInTz(r.sleepEndAt, timeZone);
      if (wakeUnix != null) {
        const hm = getLocalHourMinuteInTz(new Date(wakeUnix * 1000), timeZone);
        wakeMinutes.push(hm.hour * 60 + hm.minute);
      }
    }
    if (r.spo2AvgPct != null && r.spo2AvgPct > 0) spo2Vals.push(r.spo2AvgPct);
    if (r.respiratoryRateBrpm != null && r.respiratoryRateBrpm > 0) {
      respRateVals.push(r.respiratoryRateBrpm);
    }
    const m = Number(r.dateIso.slice(5, 7));
    if (r.hrvMs != null && r.hrvMs > 0) {
      hrvVals.push(r.hrvMs);
      if (m <= 3) q1Hrv.push(r.hrvMs);
      if (m >= 10) q4Hrv.push(r.hrvMs);
      if (
        (r.sleepMinutes == null || r.sleepMinutes >= 240) &&
        (!bestRecoveryNight || r.hrvMs > bestRecoveryHrvRaw)
      ) {
        bestRecoveryHrvRaw = r.hrvMs;
        bestRecoveryNight = {
          dateIso: r.dateIso,
          hrvMs: round1(r.hrvMs),
          sleepMinutes: r.sleepMinutes,
          restingHrBpm: r.restingHrBpm,
        };
      }
    }
    if (r.restingHrBpm != null && r.restingHrBpm > 0) {
      rhrVals.push(r.restingHrBpm);
      if (m <= 3) q1Rhr.push(r.restingHrBpm);
      if (m >= 10) q4Rhr.push(r.restingHrBpm);
    }
  }

  const totalKm =
    totalDistanceM > 0 ? round1(totalDistanceM / 1000) : round1((totalSteps * 0.74) / 1000);
  const medianBed = computeMedianClock(bedtimeMinutes, true);
  const medianWake = computeMedianClock(wakeMinutes, false);
  const chronotypeLabel = medianBed
    ? medianBed.minutesNormalized >= 24 * 60 + 30
      ? 'Búho nocturno'
      : medianBed.minutesNormalized <= 22 * 60 + 45
        ? 'Madrugador'
        : 'Ritmo equilibrado'
    : null;

  // 2. Hábitos, Check-ins y Composición Corporal
  const checkins = loadDailyCheckinRows(sqlite, yearStart, yearEnd);
  const tagLabels = loadTagLabelMap(sqlite);
  const energyByMonth = new Map<string, number[]>();
  const tagCounts = new Map<string, number>();
  const energyScores: number[] = [];
  const stressScores: number[] = [];
  const discomfortCounts = new Map<string, number>();
  let disciplinedLowEnergyWorkouts = 0;

  for (const c of checkins) {
    if (c.energyScore != null) {
      energyScores.push(c.energyScore);
      const ym = c.dateIso.slice(0, 7);
      const arr = energyByMonth.get(ym) ?? [];
      arr.push(c.energyScore);
      energyByMonth.set(ym, arr);
    }
    if (c.stressScore != null) stressScores.push(c.stressScore);
    if (
      activeDaySet.has(c.dateIso) &&
      ((c.energyScore != null && c.energyScore <= 2) ||
        (c.stressScore != null && c.stressScore >= 4))
    ) {
      disciplinedLowEnergyWorkouts += 1;
    }
    for (const slug of c.tags) tagCounts.set(slug, (tagCounts.get(slug) ?? 0) + 1);
    for (const [zoneId, sev] of Object.entries(c.discomforts)) {
      if (sev != null && sev > 0) {
        discomfortCounts.set(zoneId, (discomfortCounts.get(zoneId) ?? 0) + 1);
      }
    }
  }

  const topDiscomfortEntry = [...discomfortCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;
  const topDiscomfort = topDiscomfortEntry
    ? {
        zoneId: topDiscomfortEntry[0],
        label:
          DISCOMFORT_ZONE_BY_ID[topDiscomfortEntry[0] as keyof typeof DISCOMFORT_ZONE_BY_ID]
            ?.label ?? topDiscomfortEntry[0],
        daysCount: topDiscomfortEntry[1],
      }
    : null;

  let bestEnergyMonth: AnnualWrappedPayloadDTO['habitsAndBody']['bestEnergyMonth'] = null;
  for (const [ym, vals] of energyByMonth) {
    if (vals.length < 3) continue;
    const avg = round1(vals.reduce((a, b) => a + b, 0) / vals.length);
    if (!bestEnergyMonth || avg > bestEnergyMonth.avgEnergy) {
      bestEnergyMonth = { monthLabel: formatMonthLabel(ym), avgEnergy: avg };
    }
  }

  const topTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([slug, count]) => ({
      slug,
      label: tagLabels[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug,
      count,
    }));

  const bodyRows = sqlite
    .prepare(
      `SELECT date_iso, weight_kg, body_fat_pct, muscle_mass_kg
       FROM body_metrics
       WHERE date_iso >= ? AND date_iso <= ?
         AND (weight_kg IS NOT NULL OR body_fat_pct IS NOT NULL OR muscle_mass_kg IS NOT NULL)
       ORDER BY date_iso ASC`
    )
    .all(yearStart, yearEnd) as Array<{
    date_iso: string;
    weight_kg: number | null;
    body_fat_pct: number | null;
    muscle_mass_kg: number | null;
  }>;

  const extractTrend = (values: Array<number | null>) => {
    const clean = values.filter((v): v is number => v != null && Number.isFinite(v));
    if (clean.length === 0) return { start: null, end: null, delta: null };
    const start = round1(clean[0]!);
    const end = round1(clean[clean.length - 1]!);
    return { start, end, delta: clean.length >= 2 ? round1(end - start) : null };
  };
  const weightTrend = extractTrend(bodyRows.map((b) => b.weight_kg));
  const fatTrend = extractTrend(bodyRows.map((b) => b.body_fat_pct));
  const muscleTrend = extractTrend(bodyRows.map((b) => b.muscle_mass_kg));

  const yearNum = Number(yearStart.slice(0, 4));
  const isLeapYear = (yearNum % 4 === 0 && yearNum % 100 !== 0) || yearNum % 400 === 0;
  const corrs = computeMultiLagCorrelations({
    dailyLogs: healthLogsForAnalytics,
    workouts: hydratedWorkoutsForAnalytics,
    dailyCheckins: checkins,
    rangeEnd: yearEnd,
    windowDays: isLeapYear ? 366 : 365,
    timeZone,
  });

  return {
    healthLogsForAnalytics,
    health: {
      loggedDays: healthLogsForAnalytics.length,
      totalSteps,
      totalKm,
      geoEquivalence: formatGeoEquivalence(totalKm),
      avgDailySteps: stepsDays > 0 ? Math.round(totalSteps / stepsDays) : null,
      totalSleepHours: Math.round(totalSleepMin / 60),
      totalSleepDays,
      deepAndRemPct:
        stagesTotalMin > 0
          ? Math.min(100, Math.max(0, Math.round((deepPlusRemMin / stagesTotalMin) * 100)))
          : null,
      avgHrvMs: avgOf(hrvVals),
      avgRestingHrBpm: avgOf(rhrVals),
      bestRecoveryNight,
      q1VsQ4: {
        q1Hrv: avgOf(q1Hrv),
        q4Hrv: avgOf(q4Hrv),
        q1Rhr: avgOf(q1Rhr),
        q4Rhr: avgOf(q4Rhr),
      },
      medianBedtime: medianBed?.hhmm ?? null,
      medianWakeTime: medianWake?.hhmm ?? null,
      chronotypeLabel,
      deepSleepHours: round1(deepSleepMin / 60),
      remSleepHours: round1(remSleepMin / 60),
      totalActiveCaloriesKcal: Math.round(totalActiveCaloriesKcal),
      totalActiveMinutes: Math.round(totalActiveMinutes),
      minRestingHrBpm: rhrVals.length > 0 ? Math.min(...rhrVals) : null,
      avgSpo2Pct: avgOf(spo2Vals),
      avgRespiratoryRate: avgOf(respRateVals),
    },
    checkinDays: checkins.length,
    habitsAndBody: {
      checkinDays: checkins.length,
      bestEnergyMonth,
      topTags,
      topCorrelation: corrs[0] ? { label: corrs[0].label, rho: corrs[0].rho, n: corrs[0].n } : null,
      weightStartKg: weightTrend.start,
      weightEndKg: weightTrend.end,
      weightDeltaKg: weightTrend.delta,
      avgEnergyScore: avgOf(energyScores),
      avgStressScore: avgOf(stressScores),
      disciplinedLowEnergyWorkouts,
      topDiscomfort,
      bodyFatStartPct: fatTrend.start,
      bodyFatEndPct: fatTrend.end,
      bodyFatDeltaPct: fatTrend.delta,
      muscleMassStartKg: muscleTrend.start,
      muscleMassEndKg: muscleTrend.end,
      muscleMassDeltaKg: muscleTrend.delta,
    },
  };
}
