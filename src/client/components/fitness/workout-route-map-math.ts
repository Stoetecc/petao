import type { WorkoutRouteBboxDTO, WorkoutTelemetryPointDTO } from '../../../shared/types.js';

export type MapLayerMode = 'dark' | 'street' | 'radar';
export type RouteColorMode = 'pace' | 'hr' | 'altitude';

export const TILE_SIZE = 256;
export const MIN_ZOOM = 5;
export const MAX_ZOOM = 18;
export const DEFAULT_HEIGHT = 320;
export const TALL_HEIGHT = 460;

export function lonToWorldX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * TILE_SIZE * Math.pow(2, zoom);
}

export function latToWorldY(lat: number, zoom: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.max(-0.9999, Math.min(0.9999, sin));
  return (
    (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)) *
    TILE_SIZE *
    Math.pow(2, zoom)
  );
}

export function pickInitialZoom(bbox: WorkoutRouteBboxDTO, width: number, height: number): number {
  const padW = Math.max(120, width - 84);
  const padH = Math.max(120, height - 84);
  for (let z = MAX_ZOOM; z >= MIN_ZOOM; z -= 1) {
    const dx = Math.abs(lonToWorldX(bbox.maxLon, z) - lonToWorldX(bbox.minLon, z));
    const dy = Math.abs(latToWorldY(bbox.minLat, z) - latToWorldY(bbox.maxLat, z));
    if (dx <= padW && dy <= padH) return z;
  }
  return MIN_ZOOM;
}

export function formatDurationMmSs(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function lerpColor(ratio: number, stops: ReadonlyArray<[number, number, number]>): string {
  const r = Math.max(0, Math.min(1, ratio));
  const scaled = r * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx]!;
  const b = stops[idx + 1]!;
  const cr = Math.round(a[0] + (b[0] - a[0]) * frac);
  const cg = Math.round(a[1] + (b[1] - a[1]) * frac);
  const cb = Math.round(a[2] + (b[2] - a[2]) * frac);
  return `rgb(${cr}, ${cg}, ${cb})`;
}

export const PACE_STOPS: ReadonlyArray<[number, number, number]> = [
  [16, 185, 129],
  [56, 189, 248],
  [245, 158, 11],
  [244, 63, 94],
];

export const HR_STOPS: ReadonlyArray<[number, number, number]> = [
  [56, 189, 248],
  [16, 185, 129],
  [245, 158, 11],
  [244, 63, 94],
];

export const ALT_STOPS: ReadonlyArray<[number, number, number]> = [
  [34, 211, 238],
  [139, 92, 246],
  [245, 158, 11],
];

export function getTileUrl(
  layer: MapLayerMode,
  z: number,
  x: number,
  y: number,
  cartoApiKey?: string
): string {
  const sub = ['a', 'b', 'c', 'd'][Math.abs(x + y) % 4]!;
  const style = layer === 'street' ? 'rastertiles/voyager' : 'dark_all';
  const base = `https://${sub}.basemaps.cartocdn.com/${style}/${z}/${x}/${y}@2x.png`;
  const key = cartoApiKey?.trim();
  return key ? `${base}?key=${encodeURIComponent(key)}` : base;
}

export function pickScaleBar(metersPerPx: number): { label: string; widthPx: number } {
  const targetMeters = metersPerPx * 90;
  const steps = [50, 100, 200, 250, 500, 1000, 2000, 5000, 10_000];
  let chosen = steps[steps.length - 1]!;
  for (const s of steps) {
    if (s >= targetMeters * 0.65) {
      chosen = s;
      break;
    }
  }
  const widthPx = Math.max(36, Math.min(130, chosen / Math.max(0.01, metersPerPx)));
  const label = chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;
  return { label, widthPx };
}

export interface GpsIndexedPoint {
  p: WorkoutTelemetryPointDTO;
  idx: number;
}

export interface RouteMetricRanges {
  hasHr: boolean;
  hasPace: boolean;
  hasAlt: boolean;
  pace: [number, number];
  hr: [number, number];
  alt: [number, number];
}

export function computeRouteMetricRanges(gpsIndexed: ReadonlyArray<GpsIndexedPoint>): RouteMetricRanges {
  const paces = gpsIndexed
    .map(({ p }) => p.paceSecPerKm)
    .filter((v): v is number => v !== null && v > 0);
  const hrs = gpsIndexed.map(({ p }) => p.hrBpm).filter((v): v is number => v !== null);
  const alts = gpsIndexed.map(({ p }) => p.altMeters).filter((v): v is number => v !== null);

  const minMax = (arr: number[], fbMin: number, fbMax: number): [number, number] => {
    if (arr.length === 0) return [fbMin, fbMax];
    const sorted = [...arr].sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.05)]!;
    const hi = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!;
    return hi > lo ? [lo, hi] : [lo - 1, hi + 1];
  };

  return {
    hasHr: hrs.length >= 2,
    hasPace: paces.length >= 2,
    hasAlt: alts.length >= 2,
    pace: minMax(paces, 300, 900),
    hr: minMax(hrs, 90, 165),
    alt: minMax(alts, 0, 100),
  };
}

export function computeRouteMarkers(gpsIndexed: ReadonlyArray<GpsIndexedPoint>): {
  kmMarkers: Array<{ km: number; lat: number; lon: number; idx: number }>;
  peakAltPoint: { lat: number; lon: number; alt: number; idx: number } | null;
} {
  const kmMarkers: Array<{ km: number; lat: number; lon: number; idx: number }> = [];
  let nextKm = 1;
  for (const { p, idx } of gpsIndexed) {
    if (p.distMeters === null) continue;
    while (p.distMeters >= nextKm * 1000) {
      kmMarkers.push({ km: nextKm, lat: p.lat!, lon: p.lon!, idx });
      nextKm += 1;
    }
  }
  let peakAltPoint: { lat: number; lon: number; alt: number; idx: number } | null = null;
  for (const { p, idx } of gpsIndexed) {
    if (p.altMeters !== null && (!peakAltPoint || p.altMeters > peakAltPoint.alt)) {
      peakAltPoint = { lat: p.lat!, lon: p.lon!, alt: p.altMeters, idx };
    }
  }
  return { kmMarkers, peakAltPoint };
}
