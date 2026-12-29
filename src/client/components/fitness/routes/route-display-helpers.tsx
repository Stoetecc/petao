import { Activity } from 'lucide-react';
import type {
  CardioActivitySubtype,
  CardioOverviewWindow,
  CardioRouteSessionItemDTO,
} from '../../../../shared/types.js';

export const WINDOW_OPTIONS: Array<{ id: CardioOverviewWindow; labelEs: string; labelEn: string }> = [
  { id: '30d', labelEs: '30d', labelEn: '30d' },
  { id: '90d', labelEs: '90d', labelEn: '90d' },
  { id: '365d', labelEs: '365d', labelEn: '365d' },
  { id: 'all', labelEs: 'Todo', labelEn: 'All' },
];

export type SubtypeFilter = 'all' | 'gps' | CardioActivitySubtype;

export const SUBTYPE_BADGE_CLS: Record<CardioActivitySubtype, string> = {
  walking: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  hiking: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  running: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  cycling: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  other_cardio: 'bg-zinc-800 text-zinc-300 border-zinc-700',
};

export function formatDeltaPct(current: number, prev: number | null): string | null {
  if (prev === null || prev <= 0) return null;
  const pct = Math.round(((current - prev) / prev) * 100);
  if (!Number.isFinite(pct)) return null;
  return `${pct > 0 ? `+${pct}` : pct}%`;
}

export function formatDurationHm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`;
}

export function MiniRouteSparkline({
  points,
  active,
}: {
  points: ReadonlyArray<[number, number]>;
  active?: boolean;
}) {
  if (points.length < 2) {
    return (
      <div className="w-20 h-14 rounded-lg bg-zinc-900/90 border border-zinc-800/80 flex items-center justify-center shrink-0">
        <Activity className={`w-4 h-4 ${active ? 'text-teal-300' : 'text-zinc-600'}`} />
      </div>
    );
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const [lat, lon] of points) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }

  const w = 80;
  const h = 56;
  const pad = 7;
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const lonScale = Math.max(0.2, Math.cos(midLatRad));
  const spanX = Math.max(1e-5, (maxLon - minLon) * lonScale);
  const spanY = Math.max(1e-5, maxLat - minLat);
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
  const ox = (w - spanX * scale) / 2;
  const oy = (h - spanY * scale) / 2;

  const poly = points
    .map(([lat, lon]) => {
      const x = ox + (lon - minLon) * lonScale * scale;
      const y = h - (oy + (lat - minLat) * scale);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const first = points[0]!;
  const last = points[points.length - 1]!;
  const sx = ox + (first[1] - minLon) * lonScale * scale;
  const sy = h - (oy + (first[0] - minLat) * scale);
  const ex = ox + (last[1] - minLon) * lonScale * scale;
  const ey = h - (oy + (last[0] - minLat) * scale);

  return (
    <div
      className={`w-20 h-14 rounded-lg border shrink-0 overflow-hidden ${
        active ? 'bg-teal-950/40 border-teal-500/40' : 'bg-zinc-950 border-zinc-800/80'
      }`}
    >
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="w-full h-full">
        <polyline
          points={poly}
          fill="none"
          stroke={active ? '#2dd4bf' : '#38bdf8'}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx={sx} cy={sy} r={2.2} fill="#10b981" />
        <circle cx={ex} cy={ey} r={2.2} fill="#f59e0b" />
      </svg>
    </div>
  );
}

export function MiniZonesBar({ workout }: { workout: CardioRouteSessionItemDTO }) {
  const z = workout.hrZones;
  if (!z || z.totalSec <= 0) return null;
  return (
    <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden flex">
      {z.lightSec > 0 && (
        <div className="bg-sky-400" style={{ width: `${(z.lightSec / z.totalSec) * 100}%` }} />
      )}
      {z.moderateSec > 0 && (
        <div
          className="bg-emerald-400"
          style={{ width: `${(z.moderateSec / z.totalSec) * 100}%` }}
        />
      )}
      {z.vigorousSec > 0 && (
        <div
          className="bg-amber-400"
          style={{ width: `${(z.vigorousSec / z.totalSec) * 100}%` }}
        />
      )}
      {z.peakSec > 0 && (
        <div className="bg-rose-500" style={{ width: `${(z.peakSec / z.totalSec) * 100}%` }} />
      )}
    </div>
  );
}
