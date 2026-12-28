import { clamp, round1, round2 } from '../../shared/math.js';
import type {
  CardioBestEffortDistanceId,
  CardioBestEffortRawDTO,
  FitnessWorkoutDTO,
  WorkoutKmSplitDTO,
  WorkoutRouteBboxDTO,
  WorkoutTelemetryPointDTO,
  WorkoutTelemetryResponseDTO,
  WorkoutTelemetrySummaryDTO,
} from '../../shared/types.js';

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

export const MAX_TELEMETRY_SERIES_POINTS = 720;

export interface RawTcxTrackpoint {
  timeMs: number;
  lat: number | null;
  lon: number | null;
  altMeters: number | null;
  distMeters: number | null;
  hrBpm: number | null;
  cadenceSpm: number | null;
}

export interface IntradayHrSample {
  timeMs: number;
  bpm: number;
}

export interface IntradayStepsBucket {
  startMs: number;
  endMs: number;
  count: number;
}

export interface IntradayDistanceBucket {
  startMs: number;
  endMs: number;
  millimeters: number;
}

export interface IntradayAltitudeBucket {
  startMs: number;
  endMs: number;
  gainMillimeters: number;
}

export interface MergeWorkoutTelemetryParams {
  startedAtSec: number;
  finishedAtSec: number | null;
  durationMinutes: number;
  workoutDistanceMeters: number | null;
  workoutElevationGainMeters: number | null;
  workoutSteps: number | null;
  workoutAvgHrBpm: number | null;
  tcxPoints: RawTcxTrackpoint[];
  intradayHrSamples: IntradayHrSample[];
  intradayStepsBuckets: IntradayStepsBucket[];
  intradayDistanceBuckets: IntradayDistanceBucket[];
  intradayAltitudeBuckets: IntradayAltitudeBucket[];
}

export interface AnalyzedWorkoutTelemetry {
  hasGpsTrack: boolean;
  bbox: WorkoutRouteBboxDTO | null;
  summary: WorkoutTelemetrySummaryDTO;
  splits: WorkoutKmSplitDTO[];
  series: WorkoutTelemetryPointDTO[];
}

function round6(v: number): number {
  return Math.round(v * 1_000_000) / 1_000_000;
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return R * c;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractXmlTagText(block: string, localTagName: string): string | null {
  const re = new RegExp(`<(?:[\\w-]+:)?${localTagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${localTagName}>`, 'i');
  const match = block.match(re);
  if (!match) return null;
  const raw = match[1]?.trim();
  return raw ? raw : null;
}

function extractXmlNumber(block: string, localTagName: string): number | null {
  const text = extractXmlTagText(block, localTagName);
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function isValidCoordinatePair(lat: number | null, lon: number | null): boolean {
  if (lat === null || lon === null) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lon) < 0.0001) return false;
  return true;
}

function unwrapTcxXml(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { tcxData?: unknown };
      if (typeof parsed.tcxData === 'string') {
        const inner = parsed.tcxData.trim();
        if (inner.startsWith('<')) return inner;
        try {
          const decoded = Buffer.from(inner, 'base64').toString('utf-8').trim();
          if (decoded.startsWith('<')) return decoded;
        } catch {
          return '';
        }
      }
      return '';
    } catch {
      return '';
    }
  }
  return trimmed;
}

/**
 * Parsea un payload TCX (XML directo o envuelto en JSON `{ tcxData }`) y devuelve
 * trackpoints cronológicos con coordenadas validadas y distancia acumulada coherente.
 */
export function parseTcxPayload(rawText: string): RawTcxTrackpoint[] {
  const xml = unwrapTcxXml(rawText);
  if (!xml) return [];

  const trackpointRegex = /<(?:[\w-]+:)?Trackpoint(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?Trackpoint>/gi;
  const points: RawTcxTrackpoint[] = [];
  let match: RegExpExecArray | null;

  while ((match = trackpointRegex.exec(xml)) !== null) {
    const block = match[1] ?? '';
    const timeStr = extractXmlTagText(block, 'Time');
    if (!timeStr) continue;
    const timeMs = Date.parse(timeStr);
    if (!Number.isFinite(timeMs)) continue;

    const rawLat = extractXmlNumber(block, 'LatitudeDegrees');
    const rawLon = extractXmlNumber(block, 'LongitudeDegrees');
    const validCoord = isValidCoordinatePair(rawLat, rawLon);
    const lat = validCoord ? round6(rawLat!) : null;
    const lon = validCoord ? round6(rawLon!) : null;

    const rawAlt = extractXmlNumber(block, 'AltitudeMeters');
    const altMeters = rawAlt !== null && rawAlt >= -500 && rawAlt <= 9000 ? round1(rawAlt) : null;

    const rawDist = extractXmlNumber(block, 'DistanceMeters');
    const distMeters = rawDist !== null && rawDist >= 0 ? rawDist : null;

    const hrBlock = extractXmlTagText(block, 'HeartRateBpm');
    const rawHr = hrBlock ? extractXmlNumber(hrBlock, 'Value') : null;
    const hrBpm = rawHr !== null && rawHr >= 30 && rawHr <= 240 ? Math.round(rawHr) : null;

    const rawRunCadence = extractXmlNumber(block, 'RunCadence');
    const rawCadence = rawRunCadence ?? extractXmlNumber(block, 'Cadence');
    let cadenceSpm: number | null = null;
    if (rawCadence !== null && rawCadence > 0 && rawCadence <= 260) {
      cadenceSpm = Math.round(rawCadence);
    }

    points.push({ timeMs, lat, lon, altMeters, distMeters, hrBpm, cadenceSpm });
  }

  points.sort((a, b) => a.timeMs - b.timeMs);

  // Deduplicar puntos con mismo timestamp conservando el más completo
  const deduped: RawTcxTrackpoint[] = [];
  for (const pt of points) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timeMs === pt.timeMs) {
      prev.lat = prev.lat ?? pt.lat;
      prev.lon = prev.lon ?? pt.lon;
      prev.altMeters = prev.altMeters ?? pt.altMeters;
      prev.distMeters =
        prev.distMeters !== null && pt.distMeters !== null
          ? Math.max(prev.distMeters, pt.distMeters)
          : (prev.distMeters ?? pt.distMeters);
      prev.hrBpm = prev.hrBpm ?? pt.hrBpm;
      prev.cadenceSpm = prev.cadenceSpm ?? pt.cadenceSpm;
      continue;
    }
    deduped.push(pt);
  }

  // Verificar si <DistanceMeters> existe y es creciente
  let maxDist = 0;
  let distIncreases = 0;
  for (let i = 0; i < deduped.length; i += 1) {
    const d = deduped[i]!.distMeters;
    if (d !== null && d > maxDist + 0.1) {
      distIncreases += 1;
      maxDist = d;
    }
  }
  const hasGoodDistance = maxDist >= 20 && distIncreases >= 2;

  if (!hasGoodDistance) {
    let accDist = 0;
    let lastGps: RawTcxTrackpoint | null = null;
    for (const pt of deduped) {
      if (pt.lat !== null && pt.lon !== null) {
        if (lastGps && lastGps.lat !== null && lastGps.lon !== null) {
          const stepMeters = haversineMeters(lastGps.lat, lastGps.lon, pt.lat, pt.lon);
          const dtSec = Math.max(0.5, (pt.timeMs - lastGps.timeMs) / 1000);
          const speedMps = stepMeters / dtSec;
          if (speedMps > 25) {
            // Outlier GPS spike: discard coordinates and do not advance anchor
            pt.lat = null;
            pt.lon = null;
          } else if (stepMeters >= 0.5) {
            accDist += stepMeters;
            lastGps = pt;
          }
        } else {
          lastGps = pt;
        }
      }
      pt.distMeters = round1(accDist);
    }
  } else {
    // Asegurar monotonía no decreciente en DistanceMeters
    let lastDist = 0;
    for (const pt of deduped) {
      if (pt.distMeters === null || pt.distMeters < lastDist) {
        pt.distMeters = lastDist;
      } else {
        lastDist = pt.distMeters;
      }
    }
  }

  return deduped;
}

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
  for (const b of buckets) {
    if (timeMs >= b.startMs && timeMs < b.endMs) {
      const durMs = Math.max(10_000, b.endMs - b.startMs);
      if (b.count < 15) return null;
      return Math.round((b.count * 60_000) / durMs);
    }
  }
  return null;
}

function computeElevationHysteresis(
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

function computeLocalPaces(points: WorkoutTelemetryPointDTO[]): void {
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

function computeRouteBbox(points: WorkoutTelemetryPointDTO[]): WorkoutRouteBboxDTO | null {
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

function computeKmSplits(points: WorkoutTelemetryPointDTO[]): WorkoutKmSplitDTO[] {
  const distPoints = points.filter((p) => p.distMeters !== null && Number.isFinite(p.distMeters));
  if (distPoints.length < 2) return [];
  const totalDist = distPoints[distPoints.length - 1]!.distMeters!;
  if (totalDist < 200) return [];

  const splits: WorkoutKmSplitDTO[] = [];
  const fullKms = Math.floor(totalDist / 1000);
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
  if (remainder >= 150) {
    boundaries.push({
      km: fullKms + 1,
      startDist: fullKms * 1000,
      endDist: totalDist,
      isPartial: true,
    });
  }

  for (const b of boundaries) {
    let startTime = distPoints[0]!.tSec;
    let endTime = distPoints[distPoints.length - 1]!.tSec;

    for (let i = 1; i < distPoints.length; i += 1) {
      const prev = distPoints[i - 1]!;
      const cur = distPoints[i]!;
      if (prev.distMeters! <= b.startDist && cur.distMeters! >= b.startDist) {
        startTime = interpolatePointAtDist(prev, cur, b.startDist);
        break;
      }
    }
    for (let i = 1; i < distPoints.length; i += 1) {
      const prev = distPoints[i - 1]!;
      const cur = distPoints[i]!;
      if (prev.distMeters! <= b.endDist && cur.distMeters! >= b.endDist) {
        endTime = interpolatePointAtDist(prev, cur, b.endDist);
        break;
      }
    }

    const durationSec = Math.max(1, Math.round(endTime - startTime));
    const distanceMeters = round1(b.endDist - b.startDist);
    const paceSecPerKm = Math.round(durationSec / (distanceMeters / 1000));

    const segPoints = distPoints.filter(
      (p) => p.distMeters! >= b.startDist && p.distMeters! <= b.endDist
    );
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

function computeCardiacDriftPct(points: WorkoutTelemetryPointDTO[]): number | null {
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

function perpDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function rdpIndices(coords: Array<{ x: number; y: number }>, epsilon: number): Set<number> {
  const n = coords.length;
  const keep = new Set<number>([0, n - 1]);
  if (n <= 2) return keep;

  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxD = -1;
    let maxIdx = -1;
    const a = coords[start]!;
    const b = coords[end]!;
    for (let i = start + 1; i < end; i += 1) {
      const d = perpDist(coords[i]!.x, coords[i]!.y, a.x, a.y, b.x, b.y);
      if (d > maxD) {
        maxD = d;
        maxIdx = i;
      }
    }
    if (maxD > epsilon && maxIdx > start && maxIdx < end) {
      keep.add(maxIdx);
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }
  return keep;
}

/**
 * Reduce una serie densa hasta `maxPoints` preservando forma (RDP), inicio/fin y extremos
 * fisiológicos (`maxHrBpm`, `maxAltitudeMeters`, `minAltitudeMeters`).
 */
export function downsampleTelemetrySeries(
  points: WorkoutTelemetryPointDTO[],
  maxPoints = MAX_TELEMETRY_SERIES_POINTS
): WorkoutTelemetryPointDTO[] {
  const n = points.length;
  if (n <= maxPoints) return points;

  const mustKeep = new Set<number>([0, n - 1]);

  let maxHrIdx = -1;
  let maxHr = -Infinity;
  let maxAltIdx = -1;
  let maxAlt = -Infinity;
  let minAltIdx = -1;
  let minAlt = Infinity;

  for (let i = 0; i < n; i += 1) {
    const p = points[i]!;
    if (p.hrBpm !== null && p.hrBpm > maxHr) {
      maxHr = p.hrBpm;
      maxHrIdx = i;
    }
    if (p.altMeters !== null && p.altMeters > maxAlt) {
      maxAlt = p.altMeters;
      maxAltIdx = i;
    }
    if (p.altMeters !== null && p.altMeters < minAlt) {
      minAlt = p.altMeters;
      minAltIdx = i;
    }
  }

  if (maxHrIdx >= 0) mustKeep.add(maxHrIdx);
  if (maxAltIdx >= 0) mustKeep.add(maxAltIdx);
  if (minAltIdx >= 0) mustKeep.add(minAltIdx);

  const firstValidGps = points.find((p) => p.lat !== null && p.lon !== null);
  const hasGps = points.filter((p) => p.lat !== null && p.lon !== null).length >= 2;
  let lastValidLon = firstValidGps?.lon ?? 0;
  let lastValidLat = firstValidGps?.lat ?? 0;
  const coords = hasGps
    ? points.map((p) => {
        if (p.lat !== null && p.lon !== null) {
          lastValidLon = p.lon;
          lastValidLat = p.lat;
        }
        return { x: lastValidLon, y: lastValidLat };
      })
    : (() => {
        const tMax = Math.max(1, points[n - 1]!.tSec);
        return points.map((p) => ({ x: p.tSec / tMax, y: (p.hrBpm ?? 0) / 200 }));
      })();

  const budget = Math.max(2, maxPoints - mustKeep.size);
  let lo = 0;
  let hi = hasGps ? 0.01 : 0.5;
  while (hi < 1.0 && rdpIndices(coords, hi).size > budget) {
    hi *= 2;
  }
  let chosen = rdpIndices(coords, hi);
  if (chosen.size <= budget) {
    for (let iter = 0; iter < 12; iter += 1) {
      const mid = (lo + hi) / 2;
      const candidate = rdpIndices(coords, mid);
      if (candidate.size > budget) {
        lo = mid;
      } else {
        chosen = candidate;
        hi = mid;
      }
    }
  } else {
    chosen = new Set<number>();
  }

  const merged = new Set<number>([...mustKeep, ...chosen]);

  if (merged.size > maxPoints) {
    // Fallback uniform downsample keeping mustKeep indices intact (never truncates end)
    const fallback = new Set<number>(mustKeep);
    const remaining = maxPoints - fallback.size;
    if (remaining > 0) {
      const step = (n - 1) / Math.max(1, remaining);
      for (let k = 0; k < remaining && fallback.size < maxPoints; k += 1) {
        fallback.add(Math.min(n - 1, Math.round(k * step)));
      }
    }
    return [...fallback].sort((a, b) => a - b).map((idx) => points[idx]!);
  }

  // Si RDP fue muy agresivo, rellenar uniformemente hasta acercarse a maxPoints
  if (merged.size < Math.min(maxPoints, n)) {
    const target = Math.min(maxPoints, n);
    const step = (n - 1) / Math.max(1, target - 1);
    for (let k = 0; k < target && merged.size < target; k += 1) {
      merged.add(Math.round(k * step));
    }
  }

  const sortedIndices = [...merged].sort((a, b) => a - b);
  return sortedIndices.map((idx) => points[idx]!);
}

/**
 * Fusiona los trackpoints TCX (si existen) con las series intradía de Google Health API v4,
 * calcula métricas derivadas (FC máx/mín, cadencia, zancada, parciales km, deriva cardíaca,
 * desnivel +/- y bbox) y devuelve la serie lista para cachear y renderizar.
 */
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

      for (const bStart of sortedStarts) {
        const dB = distByStart.get(bStart);
        const sB = stepByStart.get(bStart);
        const aB = altByStart.get(bStart);
        const bEnd = dB?.endMs ?? sB?.endMs ?? aB?.endMs ?? bStart + 60_000;
        const bMid = (bStart + bEnd) / 2;

        if (dB) accDist += (Math.max(0, dB.millimeters) / 1000) * scaleDist;
        if (aB) accAltGain += Math.max(0, aB.gainMillimeters) / 1000;

        const bucketHr = hrSamples.filter((h) => h.timeMs >= bStart && h.timeMs < bEnd);
        const hrBpm =
          bucketHr.length > 0
            ? Math.round(bucketHr.reduce((s, h) => s + h.bpm, 0) / bucketHr.length)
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
  const bestSplitPaceSecPerKm =
    fullSplits.length > 0
      ? Math.min(...fullSplits.map((s) => s.paceSecPerKm))
      : splits.length > 0
        ? Math.min(...splits.map((s) => s.paceSecPerKm))
        : null;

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
export function buildWorkoutGpxXml(
  workout: Pick<FitnessWorkoutDTO, 'name' | 'dateIso' | 'startedAt' | 'activityKind'>,
  telemetry: Pick<WorkoutTelemetryResponseDTO, 'series' | 'placeLabel'>
): string {
  const gpsPoints = telemetry.series.filter((p) => p.lat !== null && p.lon !== null);
  const trackName = telemetry.placeLabel
    ? `${workout.name} · ${telemetry.placeLabel}`
    : workout.name;
  const startIso = new Date(workout.startedAt * 1000).toISOString();

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Petao" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">',
    '  <metadata>',
    `    <name>${escapeXml(trackName)}</name>`,
    `    <time>${startIso}</time>`,
    '  </metadata>',
    '  <trk>',
    `    <name>${escapeXml(trackName)}</name>`,
    `    <type>${escapeXml(workout.activityKind)}</type>`,
    '    <trkseg>',
  ];

  for (const p of gpsPoints) {
    const ptTime = new Date((workout.startedAt + p.tSec) * 1000).toISOString();
    lines.push(`      <trkpt lat="${p.lat!.toFixed(6)}" lon="${p.lon!.toFixed(6)}">`);
    if (p.altMeters !== null) {
      lines.push(`        <ele>${p.altMeters.toFixed(1)}</ele>`);
    }
    lines.push(`        <time>${ptTime}</time>`);
    if (p.hrBpm !== null || p.cadenceSpm !== null) {
      lines.push('        <extensions>');
      lines.push('          <gpxtpx:TrackPointExtension>');
      if (p.hrBpm !== null) lines.push(`            <gpxtpx:hr>${Math.round(p.hrBpm)}</gpxtpx:hr>`);
      if (p.cadenceSpm !== null) {
        lines.push(`            <gpxtpx:cad>${Math.min(254, Math.max(0, Math.round(p.cadenceSpm)))}</gpxtpx:cad>`);
      }
      lines.push('          </gpxtpx:TrackPointExtension>');
      lines.push('        </extensions>');
    }
    lines.push('      </trkpt>');
  }

  lines.push('    </trkseg>', '  </trk>', '</gpx>');
  return lines.join('\n');
}

/**
 * Genera un archivo TCX v2 descargable compatible con Garmin, Strava y otras herramientas de ruta.
 */
export function buildWorkoutTcxXml(
  workout: Pick<
    FitnessWorkoutDTO,
    'name' | 'startedAt' | 'durationMinutes' | 'distanceMeters' | 'caloriesKcal' | 'activityKind'
  >,
  telemetry: Pick<WorkoutTelemetryResponseDTO, 'series' | 'summary'>
): string {
  const sport =
    workout.activityKind === 'walking'
      ? 'Other'
      : /corr|carrera|run/i.test(workout.name)
        ? 'Running'
        : /bici|cicli|bike|mtb/i.test(workout.name)
          ? 'Biking'
          : 'Other';
  const startIso = new Date(workout.startedAt * 1000).toISOString();
  const totalTimeSec =
    telemetry.series.length > 0
      ? Math.max(60, telemetry.series[telemetry.series.length - 1]!.tSec)
      : Math.max(60, workout.durationMinutes * 60);
  const totalDistMeters =
    workout.distanceMeters ??
    telemetry.series[telemetry.series.length - 1]?.distMeters ??
    0;

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">',
    '  <Activities>',
    `    <Activity Sport="${sport}">`,
    `      <Id>${startIso}</Id>`,
    `      <Lap StartTime="${startIso}">`,
    `        <TotalTimeSeconds>${totalTimeSec}</TotalTimeSeconds>`,
    `        <DistanceMeters>${totalDistMeters.toFixed(1)}</DistanceMeters>`,
    `        <Calories>${Math.max(0, Math.round(workout.caloriesKcal ?? 0))}</Calories>`,
    '        <Intensity>Active</Intensity>',
    '        <TriggerMethod>Manual</TriggerMethod>',
    '        <Track>',
  ];

  for (const p of telemetry.series) {
    const ptTime = new Date((workout.startedAt + p.tSec) * 1000).toISOString();
    lines.push('          <Trackpoint>');
    lines.push(`            <Time>${ptTime}</Time>`);
    if (p.lat !== null && p.lon !== null) {
      lines.push('            <Position>');
      lines.push(`              <LatitudeDegrees>${p.lat.toFixed(6)}</LatitudeDegrees>`);
      lines.push(`              <LongitudeDegrees>${p.lon.toFixed(6)}</LongitudeDegrees>`);
      lines.push('            </Position>');
    }
    if (p.altMeters !== null) {
      lines.push(`            <AltitudeMeters>${p.altMeters.toFixed(1)}</AltitudeMeters>`);
    }
    if (p.distMeters !== null) {
      lines.push(`            <DistanceMeters>${p.distMeters.toFixed(1)}</DistanceMeters>`);
    }
    if (p.hrBpm !== null) {
      lines.push('            <HeartRateBpm>');
      lines.push(`              <Value>${Math.round(p.hrBpm)}</Value>`);
      lines.push('            </HeartRateBpm>');
    }
    if (p.cadenceSpm !== null) {
      lines.push(`            <Cadence>${Math.min(254, Math.max(0, Math.round(p.cadenceSpm)))}</Cadence>`);
    }
    lines.push('          </Trackpoint>');
  }

  lines.push(
    '        </Track>',
    '      </Lap>',
    `      <Notes>${escapeXml(workout.name)}</Notes>`,
    '    </Activity>',
    '  </Activities>',
    '</TrainingCenterDatabase>'
  );
  return lines.join('\n');
}
