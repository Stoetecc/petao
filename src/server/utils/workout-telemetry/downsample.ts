import { clamp } from '../../../shared/math.js';
import type { WorkoutTelemetryPointDTO } from '../../../shared/types.js';
import { MAX_TELEMETRY_SERIES_POINTS } from './types.js';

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
