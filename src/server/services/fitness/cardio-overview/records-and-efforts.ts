import type Database from 'better-sqlite3';
import { getLocalizedCardioSubtypeLabel } from '../../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import { mean, round2 } from '../../../../shared/math.js';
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
  CardioWeeklyPointDTO,
  FitnessWorkoutDTO,
  WorkoutTelemetryPointDTO,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import {
  CARDIO_BEST_EFFORT_TARGETS,
  computeBestEffortsFromSeries,
} from '../../../utils/workout-telemetry.js';
import { round1 } from '../shared.js';
import {
  CARDIO_SUBTYPE_LABELS,
  formatDurationHm,
  formatPaceMmSs,
  getMondayWeekStartIso,
  type CardioWorkoutQueryRow,
  type ParsedSummary,
} from './metrics-and-classifiers.js';

export function computeAerobicEfficiencyTrend(
  items: ReadonlyArray<CardioRouteSessionItemDTO>,
  todayIso: string,
  window: CardioOverviewWindow,
  locale: AppLocale = 'es'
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
      subtypeLabel:
        locale === 'en' ? getLocalizedCardioSubtypeLabel(subtype, 'en') : CARDIO_SUBTYPE_LABELS[subtype],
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

export function computeCardioPlaces(
  windowItems: ReadonlyArray<CardioRouteSessionItemDTO>
): CardioExploredPlaceDTO[] {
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
  return [...placesMap.entries()]
    .map(([label, st]) => ({
      label,
      sessionsCount: st.sessionsCount,
      totalDistanceKm: round1(st.totalDistanceMeters / 1000),
      totalElevationGainMeters: Math.round(st.totalElevationGainMeters),
      bestPaceSecPerKm: st.bestPaceSecPerKm,
      lastVisitedIso: st.lastVisitedIso,
    }))
    .sort((a, b) => b.sessionsCount - a.sessionsCount || b.totalDistanceKm - a.totalDistanceKm);
}

export function computeCardioRecords(
  allItems: ReadonlyArray<CardioRouteSessionItemDTO>,
  windowIdSet: ReadonlySet<number>,
  locale: AppLocale = 'es'
): CardioPersonalRecordDTO[] {
  const en = locale === 'en';
  const records: CardioPersonalRecordDTO[] = [];
  const withDist = allItems.filter((w) => (w.distanceMeters ?? 0) >= 250);
  if (withDist.length > 0) {
    const best = withDist.reduce((a, b) =>
      (b.distanceMeters ?? 0) > (a.distanceMeters ?? 0) ? b : a
    );
    records.push({
      id: 'longest_distance',
      label: en ? 'Longest route' : 'Ruta más larga',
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
      label: en ? 'Highest elevation +' : 'Mayor desnivel +',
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
      label: en ? 'Fastest avg pace' : 'Ritmo medio récord',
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
      label: en ? 'Fastest km split' : 'Km más rápido',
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
      label: en ? 'Longest duration' : 'Mayor duración',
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
  return records;
}

export function computeCardioWeeklySeries(
  allItems: ReadonlyArray<CardioRouteSessionItemDTO>,
  windowItems: ReadonlyArray<CardioRouteSessionItemDTO>,
  todayIso: string,
  window: CardioOverviewWindow,
  windowStartIso: string | null
): CardioWeeklyPointDTO[] {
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

  return [...weekBuckets.entries()]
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
}

export function computeCardioBestEfforts(
  sqlite: Database.Database,
  allItems: ReadonlyArray<CardioRouteSessionItemDTO>,
  mappedWorkouts: ReadonlyArray<{ dto: FitnessWorkoutDTO; row: CardioWorkoutQueryRow }>,
  windowIdSet: ReadonlySet<number>
): CardioBestEffortDTO[] {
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
    const stmt = sqlite.prepare(
      `SELECT workout_id, series_json
       FROM fitness_workout_telemetry
       WHERE workout_id IN (${placeholders})`
    );
    for (const sr of stmt.iterate(...missingSummaryEffortIds) as Iterable<{
      workout_id: number;
      series_json: string;
    }>) {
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

  return CARDIO_BEST_EFFORT_TARGETS.map((t) => bestEffortsMap.get(t.id)).filter(
    (x): x is CardioBestEffortDTO => Boolean(x)
  );
}
