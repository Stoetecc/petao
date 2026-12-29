import { round1, round2 } from '../../../shared/math.js';
import type { WorkoutTelemetryPointDTO } from '../../../shared/types.js';
import {
  MAX_TELEMETRY_SERIES_POINTS,
  haversineMeters,
  round6,
  type AnalyzedWorkoutTelemetry,
  type IntradayAltitudeBucket,
  type IntradayDistanceBucket,
  type IntradayHrSample,
  type IntradayStepsBucket,
  type MergeWorkoutTelemetryParams,
} from './types.js';
import {
  computeBestEffortsFromSeries,
  computeCardiacDriftPct,
  computeElevationHysteresis,
  computeKmSplits,
  computeLocalPaces,
  computeRouteBbox,
} from './splits-efforts.js';
import { downsampleTelemetrySeries } from './downsample.js';

function findNearestHrSample(
  samples: IntradayHrSample[],
  timeMs: number,
  maxDeltaMs = 15_000
): number | null {
  if (samples.length === 0) return null;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.timeMs < timeMs) lo = mid + 1;
    else hi = mid;
  }
  let bestIdx = lo;
  let bestDelta = Math.abs(samples[lo]!.timeMs - timeMs);
  if (lo > 0) {
    const prevDelta = Math.abs(samples[lo - 1]!.timeMs - timeMs);
    if (prevDelta < bestDelta) {
      bestIdx = lo - 1;
      bestDelta = prevDelta;
    }
  }
  return bestDelta <= maxDeltaMs ? samples[bestIdx]!.bpm : null;
}

function findCadenceForTime(buckets: IntradayStepsBucket[], timeMs: number): number | null {
  if (buckets.length === 0) return null;
  let lo = 0;
  let hi = buckets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const b = buckets[mid]!;
    if (timeMs < b.startMs) {
      hi = mid - 1;
    } else if (timeMs >= b.endMs) {
      lo = mid + 1;
    } else {
      const durMs = Math.max(10_000, b.endMs - b.startMs);
      if (b.count < 15) return null;
      return Math.round((b.count * 60_000) / durMs);
    }
  }
  return null;
}


export function mergeAndAnalyzeWorkoutTelemetry(
  params: MergeWorkoutTelemetryParams
): AnalyzedWorkoutTelemetry {
  const startMs = params.startedAtSec * 1000;
  const endMs =
    params.finishedAtSec && params.finishedAtSec > params.startedAtSec
      ? params.finishedAtSec * 1000
      : startMs + Math.max(1, params.durationMinutes) * 60_000;

  const hrSamples = [...params.intradayHrSamples].sort((a, b) => a.timeMs - b.timeMs);
  const stepsBuckets = [...params.intradayStepsBuckets].sort((a, b) => a.startMs - b.startMs);
  const distBuckets = [...params.intradayDistanceBuckets].sort((a, b) => a.startMs - b.startMs);
  const altBuckets = [...params.intradayAltitudeBuckets].sort((a, b) => a.startMs - b.startMs);

  let fullPoints: WorkoutTelemetryPointDTO[] = [];
  let hasGpsTrack = false;
  let hasAbsoluteAlt = false;

  if (params.tcxPoints.length >= 2) {
    const originMs = Math.min(startMs, params.tcxPoints[0]!.timeMs);
    fullPoints = params.tcxPoints.map((pt) => {
      const hrBpm = pt.hrBpm ?? findNearestHrSample(hrSamples, pt.timeMs, 15_000);
      const cadenceSpm = pt.cadenceSpm ?? findCadenceForTime(stepsBuckets, pt.timeMs);
      return {
        tSec: Math.max(0, Math.round((pt.timeMs - originMs) / 1000)),
        distMeters: pt.distMeters !== null ? round1(pt.distMeters) : null,
        lat: pt.lat,
        lon: pt.lon,
        altMeters: pt.altMeters,
        hrBpm,
        paceSecPerKm: null,
        cadenceSpm,
      };
    });
    hasGpsTrack = fullPoints.filter((p) => p.lat !== null && p.lon !== null).length >= 2;
    hasAbsoluteAlt = fullPoints.some((p) => p.altMeters !== null);
  } else {
    const hasActivityBuckets =
      distBuckets.some((b) => b.millimeters > 0) ||
      stepsBuckets.some((b) => b.count > 0) ||
      altBuckets.some((b) => b.gainMillimeters > 0);

    if (hasActivityBuckets) {
      const rawDistSumMeters = distBuckets.reduce((s, b) => s + Math.max(0, b.millimeters) / 1000, 0);
      const scaleDist =
        rawDistSumMeters >= 50 &&
        params.workoutDistanceMeters !== null &&
        params.workoutDistanceMeters >= 50 &&
        Math.abs(rawDistSumMeters - params.workoutDistanceMeters) / params.workoutDistanceMeters <= 0.35
          ? params.workoutDistanceMeters / rawDistSumMeters
          : 1;

      const allStarts = new Set<number>();
      for (const b of distBuckets) allStarts.add(b.startMs);
      for (const b of stepsBuckets) allStarts.add(b.startMs);
      for (const b of altBuckets) allStarts.add(b.startMs);
      const sortedStarts = [...allStarts].sort((a, b) => a - b);

      const distByStart = new Map<number, IntradayDistanceBucket>();
      for (const b of distBuckets) {
        const prev = distByStart.get(b.startMs);
        if (prev) {
          prev.endMs = Math.max(prev.endMs, b.endMs);
          prev.millimeters += Math.max(0, b.millimeters);
        } else {
          distByStart.set(b.startMs, { ...b });
        }
      }
      const stepByStart = new Map<number, IntradayStepsBucket>();
      for (const b of stepsBuckets) {
        const prev = stepByStart.get(b.startMs);
        if (prev) {
          prev.endMs = Math.max(prev.endMs, b.endMs);
          prev.count += Math.max(0, b.count);
        } else {
          stepByStart.set(b.startMs, { ...b });
        }
      }
      const altByStart = new Map<number, IntradayAltitudeBucket>();
      for (const b of altBuckets) {
        const prev = altByStart.get(b.startMs);
        if (prev) {
          prev.endMs = Math.max(prev.endMs, b.endMs);
          prev.gainMillimeters += Math.max(0, b.gainMillimeters);
        } else {
          altByStart.set(b.startMs, { ...b });
        }
      }

      let accDist = 0;
      let accAltGain = 0;
      const hasAnyDist = rawDistSumMeters > 0;
      const hasAnyAlt = altBuckets.some((b) => b.gainMillimeters > 0);

      let hrPtr = 0;
      for (const bStart of sortedStarts) {
        const dB = distByStart.get(bStart);
        const sB = stepByStart.get(bStart);
        const aB = altByStart.get(bStart);
        const bEnd = dB?.endMs ?? sB?.endMs ?? aB?.endMs ?? bStart + 60_000;
        const bMid = (bStart + bEnd) / 2;

        if (dB) accDist += (Math.max(0, dB.millimeters) / 1000) * scaleDist;
        if (aB) accAltGain += Math.max(0, aB.gainMillimeters) / 1000;

        // Dos punteros sobre hrSamples ordenado por timeMs: O(B + H)
        while (hrPtr < hrSamples.length && hrSamples[hrPtr]!.timeMs < bStart) {
          hrPtr += 1;
        }
        let hrSum = 0;
        let hrCnt = 0;
        let scanHr = hrPtr;
        while (scanHr < hrSamples.length && hrSamples[scanHr]!.timeMs < bEnd) {
          hrSum += hrSamples[scanHr]!.bpm;
          hrCnt += 1;
          scanHr += 1;
        }
        const hrBpm =
          hrCnt > 0
            ? Math.round(hrSum / hrCnt)
            : findNearestHrSample(hrSamples, bMid, 30_000);

        const durMs = Math.max(10_000, bEnd - bStart);
        const cadenceSpm = sB && sB.count >= 10 ? Math.round((sB.count * 60_000) / durMs) : null;

        fullPoints.push({
          tSec: Math.max(0, Math.round((bMid - startMs) / 1000)),
          distMeters: hasAnyDist ? round1(accDist) : null,
          lat: null,
          lon: null,
          altMeters: hasAnyAlt ? round1(accAltGain) : null,
          hrBpm,
          paceSecPerKm: null,
          cadenceSpm,
        });
      }
    } else if (hrSamples.length > 0) {
      // Sesiones sin distancia/pasos (p. ej. fuerza o escalada vinculadas): muestrear curva de FC
      const step = Math.max(1, Math.floor(hrSamples.length / 240));
      for (let i = 0; i < hrSamples.length; i += step) {
        const s = hrSamples[i]!;
        fullPoints.push({
          tSec: Math.max(0, Math.round((s.timeMs - startMs) / 1000)),
          distMeters: null,
          lat: null,
          lon: null,
          altMeters: null,
          hrBpm: s.bpm,
          paceSecPerKm: null,
          cadenceSpm: null,
        });
      }
      const last = hrSamples[hrSamples.length - 1]!;
      const lastTSec = Math.max(0, Math.round((last.timeMs - startMs) / 1000));
      if (fullPoints[fullPoints.length - 1]?.tSec !== lastTSec) {
        fullPoints.push({
          tSec: lastTSec,
          distMeters: null,
          lat: null,
          lon: null,
          altMeters: null,
          hrBpm: last.bpm,
          paceSecPerKm: null,
          cadenceSpm: null,
        });
      }
    }
  }

  computeLocalPaces(fullPoints);

  // HR stats: min/max sobre ambas fuentes para no perder ningún pico; media sobre la serie más completa
  const pointHrValues = fullPoints.map((p) => p.hrBpm).filter((v): v is number => v !== null);
  const sampleHrValues = hrSamples.map((s) => s.bpm);
  let maxHrBpm: number | null = null;
  let minHrBpm: number | null = null;
  const updateMinMax = (arr: number[]) => {
    for (let i = 0; i < arr.length; i += 1) {
      const v = arr[i]!;
      if (minHrBpm === null || v < minHrBpm) minHrBpm = v;
      if (maxHrBpm === null || v > maxHrBpm) maxHrBpm = v;
    }
  };
  updateMinMax(pointHrValues);
  updateMinMax(sampleHrValues);

  const avgSource =
    pointHrValues.length > sampleHrValues.length ? pointHrValues : sampleHrValues;
  let avgHrBpm: number | null = params.workoutAvgHrBpm;
  if (avgSource.length > 0) {
    let sumV = 0;
    for (let i = 0; i < avgSource.length; i += 1) {
      sumV += avgSource[i]!;
    }
    avgHrBpm = Math.round(sumV / avgSource.length);
  }

  // Cadencia media (en minutos activos con >= 30 pasos)
  const activeStepBuckets = stepsBuckets.filter((b) => b.count >= 30);
  let avgCadenceSpm: number | null = null;
  if (activeStepBuckets.length > 0) {
    const cadSum = activeStepBuckets.reduce(
      (s, b) => s + (b.count * 60_000) / Math.max(10_000, b.endMs - b.startMs),
      0
    );
    avgCadenceSpm = Math.round(cadSum / activeStepBuckets.length);
  } else {
    const pointCads = fullPoints
      .map((p) => p.cadenceSpm)
      .filter((v): v is number => v !== null && v >= 30);
    if (pointCads.length > 0) {
      avgCadenceSpm = Math.round(pointCads.reduce((s, v) => s + v, 0) / pointCads.length);
    } else if (
      params.workoutSteps !== null &&
      params.workoutSteps >= 200 &&
      params.durationMinutes >= 5
    ) {
      avgCadenceSpm = Math.round(params.workoutSteps / params.durationMinutes);
    }
  }

  const effectiveDist =
    params.workoutDistanceMeters ??
    (fullPoints.length > 0 ? fullPoints[fullPoints.length - 1]!.distMeters : null);
  const strideLengthMeters =
    effectiveDist !== null &&
    effectiveDist >= 100 &&
    params.workoutSteps !== null &&
    params.workoutSteps >= 100
      ? round2(effectiveDist / params.workoutSteps)
      : null;

  const elev = hasAbsoluteAlt
    ? computeElevationHysteresis(
        fullPoints.map((p) => p.altMeters),
        2.0
      )
    : { gain: null, loss: null, minAlt: null, maxAlt: null };

  const altGainFromBuckets = altBuckets.reduce((s, b) => s + Math.max(0, b.gainMillimeters) / 1000, 0);
  const elevationGainMeters =
    params.workoutElevationGainMeters !== null && params.workoutElevationGainMeters > 0
      ? round1(params.workoutElevationGainMeters)
      : elev.gain !== null
        ? elev.gain
        : altGainFromBuckets > 0
          ? round1(altGainFromBuckets)
          : null;

  const splits = computeKmSplits(fullPoints);
  const fullSplits = splits.filter((s) => !s.isPartial);
  const bestSourceSplits = fullSplits.length > 0 ? fullSplits : splits;
  let bestSplitPaceSecPerKm: number | null = null;
  for (let i = 0; i < bestSourceSplits.length; i += 1) {
    const pace = bestSourceSplits[i]!.paceSecPerKm;
    if (bestSplitPaceSecPerKm === null || pace < bestSplitPaceSecPerKm) {
      bestSplitPaceSecPerKm = pace;
    }
  }

  const cardiacDriftPct = computeCardiacDriftPct(fullPoints);
  const bestEfforts = computeBestEffortsFromSeries(fullPoints);
  const bbox = hasGpsTrack ? computeRouteBbox(fullPoints) : null;

  // Tiempo en movimiento
  let movingSeconds = 0;
  for (let i = 1; i < fullPoints.length; i += 1) {
    const prev = fullPoints[i - 1]!;
    const cur = fullPoints[i]!;
    const dt = cur.tSec - prev.tSec;
    if (dt <= 0 || dt > 300) continue;
    if (prev.distMeters !== null && cur.distMeters !== null) {
      if ((cur.distMeters - prev.distMeters) / dt >= 0.4) movingSeconds += dt;
    } else if (cur.cadenceSpm !== null && cur.cadenceSpm >= 30) {
      movingSeconds += dt;
    }
  }
  const fallbackMoving = Math.max(0, Math.round((endMs - startMs) / 1000));

  const series = downsampleTelemetrySeries(fullPoints, MAX_TELEMETRY_SERIES_POINTS);

  return {
    hasGpsTrack,
    bbox,
    summary: {
      maxHrBpm,
      minHrBpm,
      avgHrBpm,
      avgCadenceSpm,
      strideLengthMeters,
      bestSplitPaceSecPerKm,
      minAltitudeMeters: elev.minAlt,
      maxAltitudeMeters: elev.maxAlt,
      elevationGainMeters,
      elevationLossMeters: elev.loss,
      cardiacDriftPct,
      movingSeconds: movingSeconds > 0 ? Math.round(movingSeconds) : fallbackMoving || null,
      pointCount: fullPoints.length,
      bestEfforts,
    },
    splits,
    series,
  };
}

/**
 * Genera un archivo GPX 1.1 descargable con extensión Garmin TrackPointExtension (FC + cadencia).
 */
