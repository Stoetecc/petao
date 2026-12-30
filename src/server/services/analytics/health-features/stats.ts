import { clamp, mean, median, round1, round2 } from '../../../../shared/math.js';
import {
  computeAgeYears,
  computeBmi,
  computeBmrKcal,
  computeEstimatedMaxHrBpm,
  computeLeanMassAndFfmi,
  computeWeightEmaSeries,
} from '../../../../shared/body-metrics.js';
import type {
  BiologicalSex,
  ClimbingColorId,
  CoachPostPeriodWakeupDTO,
  CoachReadinessDTO,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  MuscleSubgroup,
  WorkoutActivityKind,
  WorkoutHrZonesDTO,
  WorkoutPerceivedDifficulty,
  WorkoutSetType,
} from '../../../../shared/types.js';
import { classifyWorkoutActivity, computeEffectiveSetVolumeKg, computeEstimated1Rm } from '../../fitness.js';
import { shiftDateIso } from '../../../utils/time.js';

import type {
  ComparisonMetric,
  CoachPeriod,
  HealthDailyRow,
  MetricFlag,
  RecoveryMetricStats,
} from './types.js';

export interface PeriodRange {
  rangeStart: string;
  rangeEnd: string;
  prevRangeStart: string;
  prevRangeEnd: string;
  daysCount: number;
}

export { clamp, mean, median, round1, round2 };

export function daysBetweenInclusive(startIso: string, endIso: string): number {
  if (startIso > endIso) return 0;
  const s = Date.parse(`${startIso}T12:00:00Z`);
  const e = Date.parse(`${endIso}T12:00:00Z`);
  return Math.max(1, Math.round((e - s) / 86_400_000) + 1);
}

export function lastDayOfMonth(year: number, month: number): string {
  const dt = new Date(Date.UTC(year, month, 0, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

export function getMondayOfWeekIso(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  const mondayFirstDow = (dt.getUTCDay() + 6) % 7;
  return shiftDateIso(dateIso, -mondayFirstDow);
}

export function extractClockHHMM(isoLocal: string | null): string | null {
  if (!isoLocal) return null;
  const m = isoLocal.match(/T(\d{2}:\d{2})/);
  return m ? m[1]! : null;
}

export function getPeriodRange(period: CoachPeriod, rangeStartInput: string): PeriodRange {
  if (period === 'day') {
    const prev = shiftDateIso(rangeStartInput, -1);
    return {
      rangeStart: rangeStartInput,
      rangeEnd: rangeStartInput,
      prevRangeStart: prev,
      prevRangeEnd: prev,
      daysCount: 1,
    };
  }

  if (period === 'week') {
    const rangeStart = getMondayOfWeekIso(rangeStartInput);
    const rangeEnd = shiftDateIso(rangeStart, 6);
    const prevRangeStart = shiftDateIso(rangeStart, -7);
    const prevRangeEnd = shiftDateIso(rangeStart, -1);
    return {
      rangeStart,
      rangeEnd,
      prevRangeStart,
      prevRangeEnd,
      daysCount: 7,
    };
  }

  const [yRaw, mRaw] = rangeStartInput.split('-').map(Number);
  const year = yRaw!;
  const month = mRaw!;
  const rangeStart = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
  const rangeEnd = lastDayOfMonth(year, month);
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevRangeStart = `${String(prevYear).padStart(4, '0')}-${String(prevMonth).padStart(2, '0')}-01`;
  const prevRangeEnd = lastDayOfMonth(prevYear, prevMonth);
  return {
    rangeStart,
    rangeEnd,
    prevRangeStart,
    prevRangeEnd,
    daysCount: daysBetweenInclusive(rangeStart, rangeEnd),
  };
}

export function getPreviousPeriodStarts(
  period: CoachPeriod,
  rangeStart: string,
  count: number
): string[] {
  const out: string[] = [];
  let cur = rangeStart;
  for (let i = 0; i < count; i += 1) {
    cur = getPeriodRange(period, cur).prevRangeStart;
    out.push(cur);
  }
  return out;
}

export function stdDev(vals: number[]): number | null {
  if (vals.length < 2) return null;
  const avg = mean(vals)!;
  const variance = vals.reduce((acc, v) => acc + (v - avg) ** 2, 0) / vals.length;
  return Math.sqrt(variance);
}

export const ROBUST_Z_MIN_SCALE = {
  hrvMs: 2.0,
  rhrBpm: 2.0,
  respiratoryRateBrpm: 0.5,
} as const;

/**
 * Robust Z-score using median and MAD (with stdDev fallback when MAD is 0).
 */
export function computeRobustZScore(
  value: number | null,
  baseline: number[],
  minScale = 0,
  minSamples = 5
): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const cleanBaseline = baseline.filter((v) => Number.isFinite(v));
  if (cleanBaseline.length < minSamples) return null;
  const med = median(cleanBaseline);
  if (med === null || !Number.isFinite(med)) return null;
  const absDevs = cleanBaseline.map((v) => Math.abs(v - med));
  const mad = median(absDevs) ?? 0;
  const scaledMad = mad * 1.4826;
  const rawScale = scaledMad > 1e-6 ? scaledMad : (stdDev(cleanBaseline) ?? 0);
  const scale = Math.max(rawScale, minScale);
  if (scale > 1e-6) {
    const z = round2((value - med) / scale);
    return Number.isFinite(z) ? z : null;
  }
  return 0;
}

/**
 * Parse YYYY-MM-DDTHH:MM(:SS)? to minutes since midnight [0..1439].
 */
export function parseTimeOfDayMinutes(isoLocal: string | null): number | null {
  if (!isoLocal) return null;
  const match = isoLocal.match(/T(\d{2}):(\d{2})/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function isMainSleepDay(row: Pick<HealthDailyRow, 'sleepMinutes'>): boolean {
  return row.sleepMinutes == null || row.sleepMinutes >= 180;
}

/**
 * Compute circular mean time-of-day in [0, 1440) minutes using unit-circle projection.
 */
export function computeCircularMeanMinutes(isoValues: Array<string | null>): number | null {
  const rawMinutes: number[] = [];
  for (const v of isoValues) {
    const mins = parseTimeOfDayMinutes(v);
    if (mins !== null) rawMinutes.push(mins);
  }
  if (rawMinutes.length === 0) return null;
  let sinSum = 0;
  let cosSum = 0;
  for (const m of rawMinutes) {
    const theta = (2 * Math.PI * m) / 1440;
    sinSum += Math.sin(theta);
    cosSum += Math.cos(theta);
  }
  if (Math.hypot(sinSum, cosSum) < 1e-9) {
    return mean(rawMinutes)!;
  }
  const meanAngle = Math.atan2(sinSum, cosSum);
  return (((meanAngle * 1440) / (2 * Math.PI)) % 1440 + 1440) % 1440;
}

/**
 * Compute bedtime/waketime circular mean & std dev handling midnight crossover cleanly.
 */
export function computeClockStats(
  isoValues: Array<string | null>,
  _pivotHour = 12
): { avgClock: string | null; stdMin: number | null } {
  const rawMinutes: number[] = [];
  for (const v of isoValues) {
    const mins = parseTimeOfDayMinutes(v);
    if (mins !== null) rawMinutes.push(mins);
  }
  if (rawMinutes.length === 0) return { avgClock: null, stdMin: null };
  const meanMod = computeCircularMeanMinutes(isoValues)!;
  const diffs = rawMinutes.map((m) => (((m - meanMod + 720) % 1440) + 1440) % 1440 - 720);
  const sd = stdDev(diffs);
  return {
    avgClock: formatMinutesAsClock(meanMod),
    stdMin: sd !== null ? Math.round(sd) : null,
  };
}

export function computeBedtimeMinutesShifted(
  isoLocal: string | null,
  centerMod?: number | null
): number | null {
  const mins = parseTimeOfDayMinutes(isoLocal);
  if (mins === null) return null;
  if (centerMod != null && Number.isFinite(centerMod)) {
    const normCenter = ((centerMod % 1440) + 1440) % 1440;
    const anchor = normCenter < 720 ? normCenter + 1440 : normCenter;
    const diff = (((mins - normCenter + 720) % 1440) + 1440) % 1440 - 720;
    return anchor + diff;
  }
  return mins < 12 * 60 ? mins + 1440 : mins;
}

export function isWeekendIso(dateIso: string): boolean {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0)).getUTCDay();
  return dow === 0 || dow === 6;
}

export function averageRanks(values: number[]): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1]!.v === indexed[i]!.v) {
      j += 1;
    }
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) {
      ranks[indexed[k]!.i] = avgRank;
    }
    i = j + 1;
  }
  return ranks;
}

export function spearmanRho(xs: number[], ys: number[]): number | null {
  if (xs.length !== ys.length || xs.length < 3) return null;
  const rx = averageRanks(xs);
  const ry = averageRanks(ys);
  const mx = mean(rx)!;
  const my = mean(ry)!;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < rx.length; i += 1) {
    const dx = rx[i]! - mx;
    const dy = ry[i]! - my;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  if (den <= 1e-9) return null;
  return round2(num / den);
}

export function extractNumbers(rows: HealthDailyRow[], getter: (r: HealthDailyRow) => number | null): number[] {
  const out: number[] = [];
  for (const r of rows) {
    const v = getter(r);
    if (v !== null && Number.isFinite(v)) out.push(v);
  }
  return out;
}

export function filterRange(rows: HealthDailyRow[], startIso: string, endIso: string): HealthDailyRow[] {
  return rows.filter((r) => r.dateIso >= startIso && r.dateIso <= endIso);
}

export function buildComparisonMetric(params: {
  period: CoachPeriod;
  rangeStart: string;
  allRows: HealthDailyRow[];
  getter: (r: HealthDailyRow) => number | null;
  roundFn?: (n: number) => number;
  goalTarget?: number | null;
  lowerIsBetter?: boolean;
  suppressWorstFlag?: boolean;
}): ComparisonMetric {
  const roundFn = params.roundFn ?? round1;
  const curRange = getPeriodRange(params.period, params.rangeStart);
  const curVals = extractNumbers(
    filterRange(params.allRows, curRange.rangeStart, curRange.rangeEnd),
    params.getter
  );
  const prevVals = extractNumbers(
    filterRange(params.allRows, curRange.prevRangeStart, curRange.prevRangeEnd),
    params.getter
  );

  const prevStarts = getPreviousPeriodStarts(params.period, params.rangeStart, 4);
  const prevPeriodMeans: number[] = [];
  for (const pStart of prevStarts) {
    const pr = getPeriodRange(params.period, pStart);
    const vals = extractNumbers(filterRange(params.allRows, pr.rangeStart, pr.rangeEnd), params.getter);
    const m = mean(vals);
    if (m !== null) prevPeriodMeans.push(m);
  }

  const currentRaw = mean(curVals);
  const previousRaw = mean(prevVals);
  const avg4pRaw = mean(prevPeriodMeans);

  const current = currentRaw !== null ? roundFn(currentRaw) : null;
  const previous = previousRaw !== null ? roundFn(previousRaw) : null;
  const avg4p = avg4pRaw !== null ? roundFn(avg4pRaw) : null;

  let delta: number | null = null;
  let deltaPct: number | null = null;
  if (current !== null && previous !== null) {
    delta = roundFn(current - previous);
    if (Math.abs(previous) > 1e-6) {
      deltaPct = round1(((current - previous) / Math.abs(previous)) * 100);
    }
  }

  const flags: MetricFlag[] = [];
  if (current !== null) {
    const window30Start = shiftDateIso(curRange.rangeEnd, -29);
    const window30Vals = extractNumbers(
      filterRange(params.allRows, window30Start, curRange.rangeEnd),
      params.getter
    );
    if (params.period === 'day' && window30Vals.length >= 7) {
      const max30 = Math.max(...window30Vals);
      const min30 = Math.min(...window30Vals);
      if (params.lowerIsBetter) {
        if (current <= min30) flags.push('record_30d');
        else if (current >= max30 && !params.suppressWorstFlag) flags.push('worst_30d');
      } else {
        if (current >= max30) flags.push('record_30d');
        else if (current <= min30 && !params.suppressWorstFlag) flags.push('worst_30d');
      }
    } else if (params.period !== 'day' && prevPeriodMeans.length >= 2) {
      const maxPrev = Math.max(...prevPeriodMeans);
      const minPrev = Math.min(...prevPeriodMeans);
      if (params.lowerIsBetter) {
        if (currentRaw! < minPrev) flags.push('record_30d');
        else if (currentRaw! > maxPrev && !params.suppressWorstFlag) flags.push('worst_30d');
      } else {
        if (currentRaw! > maxPrev) flags.push('record_30d');
        else if (currentRaw! < minPrev && !params.suppressWorstFlag) flags.push('worst_30d');
      }
    }

    if (params.goalTarget != null && current >= params.goalTarget) {
      flags.push('goal_met');
    }
  }

  return { current, previous, delta, deltaPct, avg4p, flags };
}

export function buildRecoveryMetricStats(params: {
  period: CoachPeriod;
  rangeStart: string;
  allRows: HealthDailyRow[];
  window7dRows: HealthDailyRow[];
  window30dRows: HealthDailyRow[];
  getter: (r: HealthDailyRow) => number | null;
  roundFn?: (n: number) => number;
  avgRoundFn?: (n: number) => number;
  lowerIsBetter?: boolean;
  minScale?: number;
}): RecoveryMetricStats {
  const roundFn = params.roundFn ?? round1;
  const avgRoundFn = params.avgRoundFn ?? round1;
  const comp = buildComparisonMetric({
    period: params.period,
    rangeStart: params.rangeStart,
    allRows: params.allRows,
    getter: params.getter,
    roundFn,
    lowerIsBetter: params.lowerIsBetter,
  });
  const vals7d = extractNumbers(params.window7dRows, params.getter);
  const vals30d = extractNumbers(params.window30dRows, params.getter);
  const avg7dRaw = mean(vals7d);
  const base30dRaw = mean(vals30d);

  return {
    ...comp,
    avg7d: avg7dRaw !== null ? avgRoundFn(avg7dRaw) : null,
    baseline30d: base30dRaw !== null ? avgRoundFn(base30dRaw) : null,
    zScore30d: computeRobustZScore(comp.current, vals30d, params.minScale),
  };
}

