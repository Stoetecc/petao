import type Database from 'better-sqlite3';
import { DEFAULT_TAG_BY_SLUG } from '../../../shared/checkins.js';
import { computeWeightEmaSeries } from '../../../shared/body-metrics.js';
import {
  getLocalizedBuiltinTagLabel,
  getLocalizedDiscomfortZoneLabel,
} from '../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../shared/i18n.js';
import type {
  AnnualWrappedPayloadDTO,
  DiscomfortZoneId,
} from '../../../shared/types.js';
import {
  getLocalHourMinuteInTz,
  parseLocalDateTimeIsoToUnixInTz,
} from '../../utils/time.js';
import { computeMultiLagCorrelations } from '../analytics/correlations.js';
import type { HealthDailyRow, WorkoutLogRow } from '../analytics/health-features.js';
import { loadDailyCheckinRows, loadTagLabelMap, type DailyCheckinRow } from '../checkins.js';
import { round1 } from '../fitness/shared.js';
import { avgOf, computeMedianClock, formatGeoEquivalence, formatMonthLabel } from './helpers.js';

export interface HealthAndHabitsAggregation {
  healthLogsForAnalytics: HealthDailyRow[];
  health: AnnualWrappedPayloadDTO['health'];
  checkinDays: number;
  habitsAndBody: AnnualWrappedPayloadDTO['habitsAndBody'];
}

function diffIsoDays(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function extractWindowedTrend(
  rows: ReadonlyArray<{ dateIso: string; value: number | null }>
): { start: number | null; end: number | null; delta: number | null } {
  const clean = rows.filter(
    (r): r is { dateIso: string; value: number } => r.value != null && Number.isFinite(r.value)
  );
  if (clean.length === 0) return { start: null, end: null, delta: null };
  const firstDate = clean[0]!.dateIso;
  const lastDate = clean[clean.length - 1]!.dateIso;
  const spanDays = diffIsoDays(firstDate, lastDate);
  const startSlice = clean.filter((r) => diffIsoDays(firstDate, r.dateIso) <= 14).map((r) => r.value);
  const endSlice = clean.filter((r) => diffIsoDays(r.dateIso, lastDate) <= 14).map((r) => r.value);
  const startAvg = avgOf(startSlice) ?? round1(clean[0]!.value);
  const endAvg = avgOf(endSlice) ?? round1(clean[clean.length - 1]!.value);
  if (spanDays < 21 || clean.length < 2) {
    return { start: startAvg, end: endAvg, delta: null };
  }
  return { start: startAvg, end: endAvg, delta: round1(endAvg - startAvg) };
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
    checkins?: DailyCheckinRow[];
    tagLabels?: Record<string, string>;
    locale?: AppLocale;
  }
): HealthAndHabitsAggregation {
  const {
    yearStart,
    yearEnd,
    timeZone,
    healthModuleEnabled,
    activeDaySet,
    hydratedWorkoutsForAnalytics,
    locale = 'es',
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
      ? locale === 'en'
        ? 'Night owl'
        : 'Búho nocturno'
      : medianBed.minutesNormalized <= 22 * 60 + 45
        ? locale === 'en'
          ? 'Early bird'
          : 'Madrugador'
        : locale === 'en'
          ? 'Balanced rhythm'
          : 'Ritmo equilibrado'
    : null;

  const hasValidQ1Q4Hrv = q1Hrv.length >= 7 && q4Hrv.length >= 7;
  const hasValidQ1Q4Rhr = q1Rhr.length >= 7 && q4Rhr.length >= 7;

  // 2. Hábitos, Check-ins y Composición Corporal (reutiliza checkins si ya vienen cargados)
  const checkins = params.checkins ?? loadDailyCheckinRows(sqlite, yearStart, yearEnd);
  const tagLabels = params.tagLabels ?? loadTagLabelMap(sqlite);
  const energyByMonth = new Map<string, number[]>();
  const tagCounts = new Map<string, number>();
  const energyScores: number[] = [];
  const stressScores: number[] = [];
  const checkinCalendar: NonNullable<AnnualWrappedPayloadDTO['habitsAndBody']['checkinCalendar']> = [];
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
    if (c.energyScore != null || c.stressScore != null) {
      checkinCalendar.push({
        dateIso: c.dateIso,
        energyScore: c.energyScore,
        stressScore: c.stressScore,
      });
    }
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
        label: getLocalizedDiscomfortZoneLabel(topDiscomfortEntry[0] as DiscomfortZoneId, locale).label,
        daysCount: topDiscomfortEntry[1],
      }
    : null;

  let bestEnergyMonth: AnnualWrappedPayloadDTO['habitsAndBody']['bestEnergyMonth'] = null;
  for (const [ym, vals] of energyByMonth) {
    if (vals.length < 3) continue;
    const avg = round1(vals.reduce((a, b) => a + b, 0) / vals.length);
    if (!bestEnergyMonth || avg > bestEnergyMonth.avgEnergy) {
      bestEnergyMonth = { monthLabel: formatMonthLabel(ym, locale), avgEnergy: avg };
    }
  }

  const topTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([slug, count]) => ({
      slug,
      label: getLocalizedBuiltinTagLabel(
        slug,
        tagLabels[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug,
        locale
      ),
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

  const weightPoints = bodyRows
    .filter((b): b is { date_iso: string; weight_kg: number; body_fat_pct: number | null; muscle_mass_kg: number | null } =>
      b.weight_kg != null && Number.isFinite(b.weight_kg) && b.weight_kg > 0
    )
    .map((b) => ({ dateIso: b.date_iso, weightKg: b.weight_kg }));
  const emaSeries = computeWeightEmaSeries(weightPoints, 0.2);

  let weightStartKg: number | null = null;
  let weightEndKg: number | null = null;
  let weightDeltaKg: number | null = null;
  let weightMinEmaKg: number | null = null;
  let weightMaxEmaKg: number | null = null;
  let weightSpanDays = 0;
  let bodyArcKind: AnnualWrappedPayloadDTO['habitsAndBody']['bodyArcKind'] = null;

  if (emaSeries.length > 0) {
    weightStartKg = emaSeries[0]!.emaWeightKg;
    weightEndKg = emaSeries[emaSeries.length - 1]!.emaWeightKg;
    weightSpanDays = diffIsoDays(emaSeries[0]!.dateIso, emaSeries[emaSeries.length - 1]!.dateIso);
    const emaVals = emaSeries.map((e) => e.emaWeightKg);
    weightMinEmaKg = Math.min(...emaVals);
    weightMaxEmaKg = Math.max(...emaVals);

    if (weightSpanDays >= 21 && emaSeries.length >= 2) {
      weightDeltaKg = round1(weightEndKg - weightStartKg);
      const amplitude = round1(weightMaxEmaKg - weightMinEmaKg);
      if (amplitude >= 3.0 && Math.abs(weightDeltaKg) <= 1.5) bodyArcKind = 'recomp_cycle';
      else if (weightDeltaKg >= 1.5) bodyArcKind = 'gain';
      else if (weightDeltaKg <= -1.5) bodyArcKind = 'cut';
      else bodyArcKind = 'stable';
    } else {
      bodyArcKind = 'insufficient_span';
      weightDeltaKg = null;
    }
  }

  const fatTrend = extractWindowedTrend(
    bodyRows.map((b) => ({ dateIso: b.date_iso, value: b.body_fat_pct }))
  );
  const muscleTrend = extractWindowedTrend(
    bodyRows.map((b) => ({ dateIso: b.date_iso, value: b.muscle_mass_kg }))
  );

  const yearNum = Number(yearStart.slice(0, 4));
  const isLeapYear = (yearNum % 4 === 0 && yearNum % 100 !== 0) || yearNum % 400 === 0;
  const corrs = computeMultiLagCorrelations({
    dailyLogs: healthLogsForAnalytics,
    workouts: hydratedWorkoutsForAnalytics,
    dailyCheckins: checkins,
    rangeEnd: yearEnd,
    windowDays: isLeapYear ? 366 : 365,
    timeZone,
    locale,
  });
  const strongCorr = corrs.find((c) => Math.abs(c.rho) >= 0.2 && c.n >= 15) ?? null;

  return {
    healthLogsForAnalytics,
    health: {
      loggedDays: healthLogsForAnalytics.length,
      totalSteps,
      totalKm,
      geoEquivalence: formatGeoEquivalence(totalKm, locale),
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
        q1Hrv: hasValidQ1Q4Hrv ? avgOf(q1Hrv) : null,
        q4Hrv: hasValidQ1Q4Hrv ? avgOf(q4Hrv) : null,
        q1Rhr: hasValidQ1Q4Rhr ? avgOf(q1Rhr) : null,
        q4Rhr: hasValidQ1Q4Rhr ? avgOf(q4Rhr) : null,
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
      topCorrelation: strongCorr
        ? {
            label: strongCorr.label,
            rho: strongCorr.rho,
            n: strongCorr.n,
            effectText:
              locale === 'en'
                ? `${strongCorr.direction === 'positive' ? 'Consistent positive link' : 'Consistent inverse link'} across ${strongCorr.n} days (ρ = ${strongCorr.rho}).`
                : `${strongCorr.direction === 'positive' ? 'Relación positiva consistente' : 'Relación inversa consistente'} en ${strongCorr.n} días (ρ = ${strongCorr.rho}).`,
          }
        : null,
      weightStartKg,
      weightEndKg,
      weightDeltaKg,
      weightMinEmaKg,
      weightMaxEmaKg,
      weightSpanDays,
      bodyArcKind,
      avgEnergyScore: avgOf(energyScores),
      avgStressScore: avgOf(stressScores),
      checkinCalendar,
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
