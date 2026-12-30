import { computeWeightEmaSeries } from '../../../../shared/body-metrics.js';
import {
  DEFAULT_TAG_BY_SLUG,
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
} from '../../../../shared/checkins.js';
import type {
  CoachAssimilationSeriesPointDTO,
  CoachBodyEnergySeriesPointDTO,
  CoachCheckinSummaryDTO,
  CoachSleepAutonomicSeriesPointDTO,
  DiscomfortSeverity,
  DiscomfortZoneId,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import { computeWorkoutLoadScore, type DailyCheckinRow } from '../correlations.js';
import {
  computeReadinessFromScores,
  computeRobustZScore,
  extractClockHHMM,
  mean,
  ROBUST_Z_MIN_SCALE,
  round1,
  round2,
  type BodyMetricRow,
  type CoachGoals,
  type ComputedWorkoutSummary,
  type HealthDailyRow,
} from '../health-features.js';

export function enumerateDates(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  let cur = startIso;
  while (cur <= endIso) {
    out.push(cur);
    cur = shiftDateIso(cur, 1);
  }
  return out;
}

export function buildCheckinsSummary(params: {
  checkins: DailyCheckinRow[];
  rangeStart: string;
  rangeEnd: string;
  tagLabels?: Record<string, string>;
}): CoachCheckinSummaryDTO | null {
  if (params.checkins.length === 0) return null;
  const anchorIso = params.rangeEnd;
  const start7Iso = shiftDateIso(anchorIso, -6);
  const start3Iso = shiftDateIso(anchorIso, -2);

  const hasContent = (c: DailyCheckinRow) =>
    c.energyScore != null ||
    c.stressScore != null ||
    c.tags.length > 0 ||
    Object.keys(c.discomforts).length > 0 ||
    c.notes != null;

  const recent7 = params.checkins.filter(
    (c) => c.dateIso >= start7Iso && c.dateIso <= anchorIso && hasContent(c)
  );
  const inPeriod = params.checkins.filter(
    (c) => c.dateIso >= params.rangeStart && c.dateIso <= anchorIso && hasContent(c)
  );
  const latestRow =
    inPeriod.length > 0
      ? inPeriod[inPeriod.length - 1]!
      : recent7.length > 0
        ? recent7[recent7.length - 1]!
        : null;

  const energies = recent7
    .map((c) => c.energyScore)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const stresses = recent7
    .map((c) => c.stressScore)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const tagCounts = new Map<string, number>();
  for (const c of inPeriod) {
    for (const slug of c.tags) {
      tagCounts.set(slug, (tagCounts.get(slug) ?? 0) + 1);
    }
  }
  const topTags = [...tagCounts.entries()]
    .map(([slug, count]) => ({
      slug,
      label: params.tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug,
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 8);

  const activeMap = new Map<
    DiscomfortZoneId,
    { severity: DiscomfortSeverity; lastDateIso: string; daysInLast7d: number }
  >();
  for (const c of recent7) {
    const isRecent3d = c.dateIso >= start3Iso;
    for (const zoneId of DISCOMFORT_ZONE_IDS) {
      const sev = c.discomforts[zoneId];
      if (!sev) continue;
      const cur = activeMap.get(zoneId);
      if (isRecent3d) {
        if (!cur) {
          activeMap.set(zoneId, { severity: sev, lastDateIso: c.dateIso, daysInLast7d: 1 });
        } else {
          cur.daysInLast7d += 1;
          if (c.dateIso >= cur.lastDateIso) {
            cur.lastDateIso = c.dateIso;
            cur.severity = sev;
          }
        }
      } else if (cur) {
        cur.daysInLast7d += 1;
      }
    }
  }

  // Ensure daysInLast7d counts earlier days in 7d window even if zone first seen on later day
  for (const [zoneId, info] of activeMap.entries()) {
    let cnt = 0;
    for (const c of recent7) {
      if (c.discomforts[zoneId]) cnt += 1;
    }
    info.daysInLast7d = cnt;
  }

  const activeDiscomforts = [...activeMap.entries()]
    .map(([zone, info]) => ({
      zone,
      label: DISCOMFORT_ZONE_BY_ID[zone].label,
      severity: info.severity,
      lastDateIso: info.lastDateIso,
      daysInLast7d: info.daysInLast7d,
    }))
    .sort((a, b) => b.severity - a.severity || b.lastDateIso.localeCompare(a.lastDateIso));

  if (!latestRow && recent7.length === 0 && inPeriod.length === 0) {
    return null;
  }

  return {
    latest: latestRow
      ? {
          dateIso: latestRow.dateIso,
          energyScore: latestRow.energyScore,
          stressScore: latestRow.stressScore,
          tags: latestRow.tags,
          discomforts: latestRow.discomforts,
          notes: latestRow.notes,
          hasAnyData: true,
          updatedAt: null,
        }
      : null,
    avgEnergy7d: energies.length > 0 ? round1(mean(energies)!) : null,
    avgStress7d: stresses.length > 0 ? round1(mean(stresses)!) : null,
    checkinsCount7d: recent7.length,
    checkinsCountInPeriod: inPeriod.length,
    topTags,
    activeDiscomforts,
  };
}

export function buildPresetDailySeries(params: {
  seriesStartIso: string;
  seriesDates: string[];
  rangeStart: string;
  rangeEnd: string;
  todayIso?: string;
  sortedLogs: HealthDailyRow[];
  dailyByDate: Map<string, HealthDailyRow>;
  checkinByDate: Map<string, DailyCheckinRow>;
  workoutsByDate: Map<string, ComputedWorkoutSummary[]>;
  sortedBody: BodyMetricRow[];
  goals: CoachGoals;
  bmrKcal: number | null;
}): {
  assimilationSeries: CoachAssimilationSeriesPointDTO[];
  sleepAutonomicSeries: CoachSleepAutonomicSeriesPointDTO[];
  bodyEnergySeries: CoachBodyEnergySeriesPointDTO[];
} {
  const {
    seriesStartIso,
    seriesDates,
    rangeStart,
    rangeEnd,
    todayIso,
    sortedLogs,
    dailyByDate,
    checkinByDate,
    workoutsByDate,
    sortedBody,
    goals,
    bmrKcal,
  } = params;

  const emaSeries = computeWeightEmaSeries(
    sortedBody
      .filter((b) => b.weightKg != null && Number.isFinite(b.weightKg) && b.weightKg > 0)
      .map((b) => ({ dateIso: b.dateIso, weightKg: b.weightKg! })),
    0.2
  );
  const emaByDate = new Map<string, number>(emaSeries.map((e) => [e.dateIso, e.emaWeightKg]));
  const rawWeightByDate = new Map<string, number>();
  const fatByDate = new Map<string, number>();
  for (const b of sortedBody) {
    if (b.weightKg != null && Number.isFinite(b.weightKg)) {
      rawWeightByDate.set(b.dateIso, round1(b.weightKg));
    }
    if (b.bodyFatPct != null && Number.isFinite(b.bodyFatPct)) {
      fatByDate.set(b.dateIso, round1(b.bodyFatPct));
    }
  }

  // Carry last known EMA forward before seriesStartIso
  let lastKnownEma: number | null = null;
  for (const [dIso, val] of emaByDate.entries()) {
    if (dIso < seriesStartIso) lastKnownEma = val;
  }

  const assimilationSeries: CoachAssimilationSeriesPointDTO[] = [];
  const sleepAutonomicSeries: CoachSleepAutonomicSeriesPointDTO[] = [];
  const bodyEnergySeries: CoachBodyEnergySeriesPointDTO[] = [];
  const goalHours = round2(goals.sleepMinutes / 60);

  for (const dateIso of seriesDates) {
    const inPeriod = dateIso >= rangeStart && dateIso <= rangeEnd;
    if (todayIso && dateIso > todayIso) {
      assimilationSeries.push({
        dateIso,
        inPeriod,
        activeMinutes: null,
        effectiveSets: 0,
        climbingMinutes: 0,
        loadScore: 0,
        workoutLabel: null,
        hrvMs: null,
        hrvAvg7d: null,
        rhrBpm: null,
        readinessScore: null,
      });
      sleepAutonomicSeries.push({
        dateIso,
        inPeriod,
        sleepHours: null,
        sleepMinutes: null,
        goalHours,
        deepPct: null,
        remPct: null,
        awakePct: null,
        debt7dMin: null,
        bedtimeClock: null,
        hrvMs: null,
        preWorkout: false,
        workoutPrs: 0,
        workoutAvgRir: null,
        workoutLabel: null,
      });
      bodyEnergySeries.push({
        dateIso,
        inPeriod,
        rawWeightKg: null,
        emaWeightKg: null,
        goalWeightKg: goals.weightKg ?? null,
        bodyFatPct: null,
        steps: null,
        activeCaloriesKcal: null,
        totalCaloriesKcal: null,
        bmrKcal: null,
      });
      continue;
    }

    const d = dailyByDate.get(dateIso);
    const dayCheckin = checkinByDate.get(dateIso);
    const dayWs = workoutsByDate.get(dateIso) ?? [];

    let effSets = 0;
    let climbMins = 0;
    let loadScore = 0;
    const loadLabels: string[] = [];
    let legacyPreWorkout = false;
    let workoutPrs = 0;
    const rirs: number[] = [];

    for (const w of dayWs) {
      effSets += w.effectiveSets;
      workoutPrs += w.prCount;
      rirs.push(...w.rirValues);
      if (w.raw.preWorkout) legacyPreWorkout = true;
      if (w.activityKind === 'indoor_climbing') climbMins += w.raw.durationMinutes;
      const wLoad = computeWorkoutLoadScore(w.raw, w.activityKind);
      loadScore += wLoad;
      if (w.activityKind !== 'walking') {
        loadLabels.push(w.raw.name);
      }
    }
    const preWorkout = dayCheckin
      ? dayCheckin.tags.includes('pre_workout')
      : legacyPreWorkout;

    // Rolling 7d HRV + 7d sleep debt + daily readiness point
    const w7Start = shiftDateIso(dateIso, -6);
    const w30Start = shiftDateIso(dateIso, -30);
    const logs7 = sortedLogs.filter((r) => r.dateIso >= w7Start && r.dateIso <= dateIso);
    // Baseline estrictamente previa (excluye dateIso para no sesgar mediana/MAD hacia hoy)
    const logs30 = sortedLogs.filter((r) => r.dateIso >= w30Start && r.dateIso < dateIso);
    const hrv7 = logs7.map((r) => r.hrvMs).filter((v): v is number => v !== null);
    const sleep7 = logs7
      .map((r) => (r.sleepMinutes != null && r.sleepMinutes > 0 ? r.sleepMinutes : null))
      .filter((v): v is number => v !== null);
    const sleepDebt7dSum =
      sleep7.length >= 3
        ? sleep7.reduce((acc, m) => acc + (goals.sleepMinutes - m), 0)
        : null;
    const debt7d =
      sleepDebt7dSum !== null
        ? Math.round(
            Math.max(
              0,
              sleep7.length < 7 ? (sleepDebt7dSum * 7) / sleep7.length : sleepDebt7dSum
            )
          )
        : null;

    const hrvCurrentDay = d?.hrvMs != null ? round1(d.hrvMs) : null;
    const rhrCurrentDay = d?.restingHrBpm != null ? Math.round(d.restingHrBpm) : null;
    const respCurrentDay = d?.respiratoryRateBrpm != null ? round1(d.respiratoryRateBrpm) : null;
    const skinTempDay = d?.skinTempDeviationC != null ? round2(d.skinTempDeviationC) : null;

    const hrvZDay =
      hrvCurrentDay !== null
        ? computeRobustZScore(
            hrvCurrentDay,
            logs30.map((r) => r.hrvMs).filter((v): v is number => v !== null),
            ROBUST_Z_MIN_SCALE.hrvMs
          )
        : null;
    const rhrZDay =
      rhrCurrentDay !== null
        ? computeRobustZScore(
            rhrCurrentDay,
            logs30.map((r) => r.restingHrBpm).filter((v): v is number => v !== null),
            ROBUST_Z_MIN_SCALE.rhrBpm
          )
        : null;
    const respZDay =
      respCurrentDay !== null
        ? computeRobustZScore(
            respCurrentDay,
            logs30
              .map((r) => r.respiratoryRateBrpm ?? null)
              .filter((v): v is number => v !== null),
            ROBUST_Z_MIN_SCALE.respiratoryRateBrpm
          )
        : null;
    const hasDayBiometrics =
      d != null &&
      (d.hrvMs != null ||
        d.restingHrBpm != null ||
        (d.sleepMinutes != null && d.sleepMinutes > 0) ||
        d.spo2AvgPct != null ||
        d.respiratoryRateBrpm != null ||
        d.skinTempDeviationC != null);
    const dayReadiness = hasDayBiometrics
      ? computeReadinessFromScores({
          hrvZ: hrvZDay,
          rhrZ: rhrZDay,
          sleepDebt7dMin: debt7d,
          respiratoryZ: respZDay,
          skinTempDeltaC: skinTempDay,
          spo2AvgPct: d?.spo2AvgPct ?? null,
        }).score
      : null;

    assimilationSeries.push({
      dateIso,
      inPeriod,
      activeMinutes: d?.activeMinutes ?? null,
      effectiveSets: effSets,
      climbingMinutes: climbMins,
      loadScore: round1(loadScore),
      workoutLabel: loadLabels.length > 0 ? loadLabels.join(' + ') : null,
      hrvMs: d?.hrvMs != null ? round1(d.hrvMs) : null,
      hrvAvg7d: hrv7.length > 0 ? round1(mean(hrv7)!) : null,
      rhrBpm: d?.restingHrBpm ?? null,
      readinessScore: dayReadiness,
    });

    const sleepMin = d?.sleepMinutes ?? null;
    sleepAutonomicSeries.push({
      dateIso,
      inPeriod,
      sleepHours: sleepMin !== null ? round2(sleepMin / 60) : null,
      sleepMinutes: sleepMin,
      goalHours,
      deepPct:
        sleepMin && sleepMin > 0 && d?.sleepDeepMinutes != null
          ? round1((d.sleepDeepMinutes / sleepMin) * 100)
          : null,
      remPct:
        sleepMin && sleepMin > 0 && d?.sleepRemMinutes != null
          ? round1((d.sleepRemMinutes / sleepMin) * 100)
          : null,
      awakePct:
        sleepMin && sleepMin > 0 && d?.sleepAwakeMinutes != null
          ? round1((d.sleepAwakeMinutes / (sleepMin + d.sleepAwakeMinutes)) * 100)
          : null,
      debt7dMin: debt7d,
      bedtimeClock: extractClockHHMM(d?.sleepStartAt ?? null),
      hrvMs: d?.hrvMs != null ? round1(d.hrvMs) : null,
      preWorkout,
      workoutPrs,
      workoutAvgRir: rirs.length > 0 ? round1(mean(rirs)!) : null,
      workoutLabel: loadLabels.length > 0 ? loadLabels.join(' + ') : null,
    });

    const emaToday = emaByDate.get(dateIso);
    if (emaToday !== undefined) lastKnownEma = emaToday;

    bodyEnergySeries.push({
      dateIso,
      inPeriod,
      rawWeightKg: rawWeightByDate.get(dateIso) ?? null,
      emaWeightKg: lastKnownEma,
      goalWeightKg: goals.weightKg ?? null,
      bodyFatPct: fatByDate.get(dateIso) ?? null,
      steps: d?.steps ?? null,
      activeCaloriesKcal: d?.activeCaloriesKcal ?? null,
      totalCaloriesKcal: d?.totalCaloriesKcal ?? null,
      bmrKcal,
    });
  }

  return { assimilationSeries, sleepAutonomicSeries, bodyEnergySeries };
}
