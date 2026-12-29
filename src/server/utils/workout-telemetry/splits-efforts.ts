import { clamp, round1 } from '../../../shared/math.js';
import type {
  CardioBestEffortDistanceId,
  CardioBestEffortRawDTO,
  WorkoutKmSplitDTO,
  WorkoutRouteBboxDTO,
  WorkoutTelemetryPointDTO,
} from '../../../shared/types.js';
import { MAX_KM_SPLITS, MAX_TCX_DISTANCE_METERS, haversineMeters, round6 } from './types.js';

export const CARDIO_BEST_EFFORT_TARGETS: ReadonlyArray<{
  id: CardioBestEffortDistanceId;
  label: string;
  distanceMeters: number;
}> = [
  { id: '400m', label: '400 m', distanceMeters: 400 },
  { id: '1k', label: '1 km', distanceMeters: 1000 },
  { id: '3k', label: '3 km', distanceMeters: 3000 },
  { id: '5k', label: '5 km', distanceMeters: 5000 },
  { id: '10k', label: '10 km', distanceMeters: 10_000 },
  { id: 'hm', label: '21,1 km', distanceMeters: 21_097.5 },
];

const MAX_FOOT_SEGMENT_SPEED_MPS = 8.5;
const MAX_CONTINUOUS_GAP_SEC = 120;

/**
 * Extrae los mejores esfuerzos (Best Efforts) por ventana deslizante O(N) con interpolación
 * lineal en el borde de distancia, descartando saltos GPS imposibles a pie y huecos largos.
 */
export function computeBestEffortsFromSeries(
  series: ReadonlyArray<WorkoutTelemetryPointDTO>
): Partial<Record<CardioBestEffortDistanceId, CardioBestEffortRawDTO>> {
  const valid: Array<{ tSec: number; distMeters: number; hrBpm: number | null }> = [];
  for (let i = 0; i < series.length; i += 1) {
    const p = series[i]!;
    if (
      typeof p.tSec !== 'number' ||
      !Number.isFinite(p.tSec) ||
      typeof p.distMeters !== 'number' ||
      !Number.isFinite(p.distMeters) ||
      p.distMeters < 0
    ) {
      continue;
    }
    valid.push({
      tSec: p.tSec,
      distMeters: p.distMeters,
      hrBpm: typeof p.hrBpm === 'number' && Number.isFinite(p.hrBpm) && p.hrBpm >= 35 ? p.hrBpm : null,
    });
  }
  if (valid.length < 2) return {};

  // Split into contiguous valid segments (no GPS teleportation or huge pause gaps)
  const segments: Array<typeof valid> = [];
  let cur: typeof valid = [valid[0]!];
  for (let i = 1; i < valid.length; i += 1) {
    const prev = valid[i - 1]!;
    const p = valid[i]!;
    const dt = p.tSec - prev.tSec;
    const dd = p.distMeters - prev.distMeters;
    if (dt <= 0 || dt > MAX_CONTINUOUS_GAP_SEC || dd < 0 || dd / dt > MAX_FOOT_SEGMENT_SPEED_MPS) {
      if (cur.length >= 2) segments.push(cur);
      cur = [p];
      continue;
    }
    cur.push(p);
  }
  if (cur.length >= 2) segments.push(cur);

  const best: Partial<Record<CardioBestEffortDistanceId, CardioBestEffortRawDTO>> = {};

  for (const seg of segments) {
    const segTotalDist = seg[seg.length - 1]!.distMeters - seg[0]!.distMeters;
    if (segTotalDist < 400) continue;

    // Prefix sums for O(1) HR average queries inside window
    const hrSum = new Array<number>(seg.length + 1).fill(0);
    const hrCnt = new Array<number>(seg.length + 1).fill(0);
    for (let i = 0; i < seg.length; i += 1) {
      const hr = seg[i]!.hrBpm;
      hrSum[i + 1] = hrSum[i]! + (hr ?? 0);
      hrCnt[i + 1] = hrCnt[i]! + (hr !== null ? 1 : 0);
    }

    for (const target of CARDIO_BEST_EFFORT_TARGETS) {
      if (segTotalDist < target.distanceMeters) continue;

      let left = 0;
      let bestDuration = Infinity;
      let bestAvgHr: number | null = null;

      for (let right = 1; right < seg.length; right += 1) {
        const pr = seg[right]!;
        while (left < right - 1 && pr.distMeters - seg[left + 1]!.distMeters >= target.distanceMeters) {
          left += 1;
        }
        const pl = seg[left]!;
        const windowDist = pr.distMeters - pl.distMeters;
        if (windowDist < target.distanceMeters) continue;

        // Interpolate exact start timestamp inside [left, left + 1]
        const nextL = seg[left + 1]!;
        const stepDist = nextL.distMeters - pl.distMeters;
        const neededFromNextL = target.distanceMeters - (pr.distMeters - nextL.distMeters);
        const startT =
          stepDist > 0 && neededFromNextL >= 0 && neededFromNextL <= stepDist
            ? nextL.tSec - (neededFromNextL / stepDist) * (nextL.tSec - pl.tSec)
            : pl.tSec;

        const dur = pr.tSec - startT;
        // Sanity check against impossible pace (> 8.5 m/s)
        if (dur <= 0 || target.distanceMeters / dur > MAX_FOOT_SEGMENT_SPEED_MPS) continue;

        if (dur < bestDuration) {
          bestDuration = dur;
          const cnt = hrCnt[right + 1]! - hrCnt[left]!;
          bestAvgHr = cnt > 0 ? Math.round((hrSum[right + 1]! - hrSum[left]!) / cnt) : null;
        }
      }

      if (Number.isFinite(bestDuration)) {
        const roundedSec = Math.round(bestDuration);
        const prevBest = best[target.id];
        if (!prevBest || roundedSec < prevBest.durationSec) {
          best[target.id] = {
            durationSec: roundedSec,
            paceSecPerKm: Math.round(roundedSec / (target.distanceMeters / 1000)),
            avgHrBpm: bestAvgHr,
          };
        }
      }
    }
  }

  return best;
}


export function computeElevationHysteresis(
  altValues: Array<number | null>,
  thresholdMeters = 2.0
): { gain: number | null; loss: number | null; minAlt: number | null; maxAlt: number | null } {
  const valid = altValues.filter((v): v is number => v !== null && Number.isFinite(v));
  if (valid.length === 0) {
    return { gain: null, loss: null, minAlt: null, maxAlt: null };
  }
  let minAlt = valid[0]!;
  let maxAlt = valid[0]!;
  let anchor = valid[0]!;
  let gain = 0;
  let loss = 0;

  for (let i = 1; i < valid.length; i += 1) {
    const v = valid[i]!;
    if (v < minAlt) minAlt = v;
    if (v > maxAlt) maxAlt = v;
    const diff = v - anchor;
    if (diff >= thresholdMeters) {
      gain += diff;
      anchor = v;
    } else if (diff <= -thresholdMeters) {
      loss += Math.abs(diff);
      anchor = v;
    }
  }

  return {
    gain: round1(gain),
    loss: round1(loss),
    minAlt: round1(minAlt),
    maxAlt: round1(maxAlt),
  };
}

export function computeLocalPaces(points: WorkoutTelemetryPointDTO[]): void {
  const n = points.length;
  if (n < 2) return;

  for (let i = 0; i < n; i += 1) {
    const cur = points[i]!;
    if (cur.distMeters === null) continue;

    // Ventana simétrica ~30-45 s / >= 35 m para suavizar saltos de GPS
    let left = i;
    while (left > 0 && cur.tSec - points[left]!.tSec < 20) {
      left -= 1;
    }
    let right = i;
    while (right < n - 1 && points[right]!.tSec - cur.tSec < 20) {
      right += 1;
    }
    while (
      right - left < n - 1 &&
      points[left]!.distMeters !== null &&
      points[right]!.distMeters !== null &&
      points[right]!.distMeters! - points[left]!.distMeters! < 35 &&
      points[right]!.tSec - points[left]!.tSec < 90
    ) {
      if (left > 0) left -= 1;
      if (right < n - 1) right += 1;
    }

    const dLeft = points[left]!.distMeters;
    const dRight = points[right]!.distMeters;
    const dt = points[right]!.tSec - points[left]!.tSec;
    if (dLeft !== null && dRight !== null && dt > 2) {
      const dd = dRight - dLeft;
      if (dd >= 8) {
        const rawPace = dt / (dd / 1000);
        if (rawPace >= 60 && rawPace <= 2400) {
          cur.paceSecPerKm = Math.round(rawPace);
        }
      }
    }
  }
}

export function computeRouteBbox(points: WorkoutTelemetryPointDTO[]): WorkoutRouteBboxDTO | null {
  const gpsPoints = points.filter((p) => p.lat !== null && p.lon !== null);
  if (gpsPoints.length < 2) return null;

  let minLat = gpsPoints[0]!.lat!;
  let maxLat = gpsPoints[0]!.lat!;
  let minLon = gpsPoints[0]!.lon!;
  let maxLon = gpsPoints[0]!.lon!;

  for (const p of gpsPoints) {
    if (p.lat! < minLat) minLat = p.lat!;
    if (p.lat! > maxLat) maxLat = p.lat!;
    if (p.lon! < minLon) minLon = p.lon!;
    if (p.lon! > maxLon) maxLon = p.lon!;
  }

  const midLat = (minLat + maxLat) / 2;
  const midLon = (minLon + maxLon) / 2;
  const spanNorthSouthMeters = Math.round(haversineMeters(minLat, midLon, maxLat, midLon));
  const spanEastWestMeters = Math.round(haversineMeters(midLat, minLon, midLat, maxLon));

  return {
    minLat: round6(minLat),
    maxLat: round6(maxLat),
    minLon: round6(minLon),
    maxLon: round6(maxLon),
    startLat: gpsPoints[0]!.lat!,
    startLon: gpsPoints[0]!.lon!,
    endLat: gpsPoints[gpsPoints.length - 1]!.lat!,
    endLon: gpsPoints[gpsPoints.length - 1]!.lon!,
    spanNorthSouthMeters,
    spanEastWestMeters,
  };
}

function interpolatePointAtDist(
  a: WorkoutTelemetryPointDTO,
  b: WorkoutTelemetryPointDTO,
  targetDist: number
): number {
  const da = a.distMeters ?? 0;
  const db = b.distMeters ?? da;
  if (db <= da) return b.tSec;
  const ratio = clamp((targetDist - da) / (db - da), 0, 1);
  return a.tSec + (b.tSec - a.tSec) * ratio;
}

export function computeKmSplits(points: WorkoutTelemetryPointDTO[]): WorkoutKmSplitDTO[] {
  const distPoints = points.filter((p) => p.distMeters !== null && Number.isFinite(p.distMeters));
  if (distPoints.length < 2) return [];
  const totalDist = Math.min(MAX_TCX_DISTANCE_METERS, distPoints[distPoints.length - 1]!.distMeters!);
  if (totalDist < 200) return [];

  const splits: WorkoutKmSplitDTO[] = [];
  const fullKms = Math.min(MAX_KM_SPLITS, Math.floor(totalDist / 1000));
  const boundaries: Array<{ km: number; startDist: number; endDist: number; isPartial: boolean }> = [];

  for (let km = 1; km <= fullKms; km += 1) {
    boundaries.push({
      km,
      startDist: (km - 1) * 1000,
      endDist: km * 1000,
      isPartial: false,
    });
  }
  const remainder = totalDist - fullKms * 1000;
  if (fullKms < MAX_KM_SPLITS && remainder >= 150) {
    boundaries.push({
      km: fullKms + 1,
      startDist: fullKms * 1000,
      endDist: totalDist,
      isPartial: true,
    });
  }

  let startPtr = 1;
  let endPtr = 1;
  let segPtr = 0;
  for (const b of boundaries) {
    let startTime = distPoints[0]!.tSec;
    let endTime = distPoints[distPoints.length - 1]!.tSec;

    while (startPtr < distPoints.length && distPoints[startPtr]!.distMeters! < b.startDist) {
      startPtr += 1;
    }
    if (startPtr < distPoints.length) {
      const prev = distPoints[Math.max(0, startPtr - 1)]!;
      const cur = distPoints[startPtr]!;
      if (prev.distMeters! <= b.startDist && cur.distMeters! >= b.startDist) {
        startTime = interpolatePointAtDist(prev, cur, b.startDist);
      }
    }

    if (endPtr < startPtr) endPtr = startPtr;
    while (endPtr < distPoints.length && distPoints[endPtr]!.distMeters! < b.endDist) {
      endPtr += 1;
    }
    if (endPtr < distPoints.length) {
      const prev = distPoints[Math.max(0, endPtr - 1)]!;
      const cur = distPoints[endPtr]!;
      if (prev.distMeters! <= b.endDist && cur.distMeters! >= b.endDist) {
        endTime = interpolatePointAtDist(prev, cur, b.endDist);
      }
    }

    const durationSec = Math.max(1, Math.round(endTime - startTime));
    const distanceMeters = round1(b.endDist - b.startDist);
    const paceSecPerKm = Math.round(durationSec / (distanceMeters / 1000));

    while (segPtr < distPoints.length && distPoints[segPtr]!.distMeters! < b.startDist) {
      segPtr += 1;
    }
    const segPoints: WorkoutTelemetryPointDTO[] = [];
    let scanPtr = segPtr;
    while (scanPtr < distPoints.length && distPoints[scanPtr]!.distMeters! <= b.endDist) {
      segPoints.push(distPoints[scanPtr]!);
      scanPtr += 1;
    }
    const hrVals = segPoints.map((p) => p.hrBpm).filter((v): v is number => v !== null);
    const cadVals = segPoints
      .map((p) => p.cadenceSpm)
      .filter((v): v is number => v !== null && v >= 20);
    const elev = computeElevationHysteresis(
      segPoints.map((p) => p.altMeters),
      2.0
    );

    let maxHrSplit: number | null = null;
    if (hrVals.length > 0) {
      maxHrSplit = hrVals[0]!;
      for (let hi = 1; hi < hrVals.length; hi += 1) {
        if (hrVals[hi]! > maxHrSplit) maxHrSplit = hrVals[hi]!;
      }
    }
    splits.push({
      km: b.km,
      distanceMeters,
      durationSec,
      paceSecPerKm: clamp(paceSecPerKm, 60, 3600),
      avgHrBpm: hrVals.length > 0 ? Math.round(hrVals.reduce((s, v) => s + v, 0) / hrVals.length) : null,
      maxHrBpm: maxHrSplit,
      elevationGainMeters: elev.gain,
      elevationLossMeters: elev.loss,
      cadenceSpm:
        cadVals.length > 0 ? Math.round(cadVals.reduce((s, v) => s + v, 0) / cadVals.length) : null,
      isPartial: b.isPartial,
    });
  }

  return splits;
}

export function computeCardiacDriftPct(points: WorkoutTelemetryPointDTO[]): number | null {
  if (points.length < 10) return null;
  const totalDur = points[points.length - 1]!.tSec - points[0]!.tSec;
  if (totalDur < 20 * 60) return null;

  const startOffset = points[0]!.tSec + 300; // excluir primeros 5 min de calentamiento
  const movingSegments: Array<{ dt: number; speedMps: number; hrBpm: number }> = [];

  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]!;
    const cur = points[i]!;
    if (cur.tSec < startOffset) continue;
    if (
      prev.distMeters === null ||
      cur.distMeters === null ||
      cur.hrBpm === null ||
      cur.hrBpm <= 60
    ) {
      continue;
    }
    const dt = cur.tSec - prev.tSec;
    const dd = cur.distMeters - prev.distMeters;
    if (dt <= 0 || dd < 0) continue;
    const speedMps = dd / dt;
    if (speedMps > 0.5 && speedMps < 18) {
      movingSegments.push({
        dt,
        speedMps,
        hrBpm: cur.hrBpm,
      });
    }
  }

  if (movingSegments.length < 8) return null;
  const totalMovingDt = movingSegments.reduce((s, seg) => s + seg.dt, 0);
  if (totalMovingDt <= 0) return null;
  const halfDt = totalMovingDt / 2;

  let accDt = 0;
  let dt1 = 0;
  let speedDt1 = 0;
  let hrDt1 = 0;
  let dt2 = 0;
  let speedDt2 = 0;
  let hrDt2 = 0;
  for (const seg of movingSegments) {
    if (accDt + seg.dt <= halfDt) {
      dt1 += seg.dt;
      speedDt1 += seg.speedMps * seg.dt;
      hrDt1 += seg.hrBpm * seg.dt;
    } else if (accDt >= halfDt) {
      dt2 += seg.dt;
      speedDt2 += seg.speedMps * seg.dt;
      hrDt2 += seg.hrBpm * seg.dt;
    } else {
      const part1 = halfDt - accDt;
      const part2 = seg.dt - part1;
      dt1 += part1;
      speedDt1 += seg.speedMps * part1;
      hrDt1 += seg.hrBpm * part1;
      dt2 += part2;
      speedDt2 += seg.speedMps * part2;
      hrDt2 += seg.hrBpm * part2;
    }
    accDt += seg.dt;
  }

  if (dt1 <= 0 || dt2 <= 0) return null;
  const speed1 = speedDt1 / dt1;
  const hr1 = hrDt1 / dt1;
  const speed2 = speedDt2 / dt2;
  const hr2 = hrDt2 / dt2;

  if (hr1 <= 0 || hr2 <= 0 || speed1 <= 0) return null;
  const ef1 = speed1 / hr1;
  const ef2 = speed2 / hr2;
  const drift = ((ef1 - ef2) / ef1) * 100;
  if (!Number.isFinite(drift)) return null;
  return round1(clamp(drift, -35, 50));
}

