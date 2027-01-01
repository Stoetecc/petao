import {
  computeAgeYears,
  computeEstimatedMaxHrBpm,
  isValidIsoCalendarDate,
} from '../../../../shared/body-metrics.js';
import type {
  DailyCheckinDTO,
  HealthDayWorkoutSummaryDTO,
  HealthHeatmapDayEntryDTO,
  HealthLogSource,
  HealthTelemetryDTO,
  HealthTelemetrySeriesPointDTO,
} from '../../../../shared/types.js';
import { getTodayIsoMadrid, shiftDateIso } from '../../../utils/time.js';
import { loadDailyCheckinRows } from '../../checkins.js';
import {
  clamp,
  mean,
  round1,
  round2,
  stdDev,
} from '../../analytics/health-features.js';
import { classifyWorkoutActivity, type FitnessDbContext } from '../shared.js';
import {
  buildAutonomicSnapshot,
  createDayMetricsCalculator,
} from './autonomic-snapshot.js';
import {
  computeActiveKcalLevel,
  computeHrvLevel,
  computePersonalActiveKcalThresholds,
  computeReadinessLevel,
  computeSleepLevel,
  computeStepsLevel,
  formatShiftedHoursAsClock,
  isWeekendDateIso,
  normalizeWindowDays,
  type HealthTelemetryOptions,
  type RawHealthLogRow,
  type RawWorkoutRow,
} from './helpers.js';

export function buildHealthTelemetry(
  ctx: FitnessDbContext,
  options: HealthTelemetryOptions
): HealthTelemetryDTO {
  const todayIso = options.todayIso ?? getTodayIsoMadrid(new Date(), ctx.timeZone);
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
  const yearRows = (
    options.todayIso
      ? ctx.sqlite
          .prepare(
            `SELECT DISTINCT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr
             FROM health_daily_logs
             WHERE date_iso <= ?
             ORDER BY yr DESC`
          )
          .all(todayIso)
      : ctx.sqlite
          .prepare(
            `SELECT DISTINCT CAST(substr(date_iso, 1, 4) AS INTEGER) AS yr
             FROM health_daily_logs
             ORDER BY yr DESC`
          )
          .all()
  ) as Array<{ yr: number }>;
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
  const computeForDate = createDayMetricsCalculator(rawLogs, logByDate, todayIso, sleepGoalMinutes);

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
  const activeKcalThresholds = computePersonalActiveKcalThresholds(rawLogs, todayIso);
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
      activeKcalLevel: computeActiveKcalLevel(r?.active_calories_kcal ?? null, activeKcalThresholds),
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

  const { referenceDateIso, snap, autonomicSnapshot } = buildAutonomicSnapshot(
    rawLogs,
    todayIso,
    computeForDate,
    options.locale ?? 'es'
  );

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
    autonomicSnapshot,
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
