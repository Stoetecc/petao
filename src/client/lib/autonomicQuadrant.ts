import type { DailyCheckinDTO, HealthTelemetrySeriesPointDTO } from '../../shared/types.js';
import { getLocale, t } from '../i18n/index.js';
import type { AppLocale } from '../../shared/i18n.js';

export function getAutonomicQuadrantText(
  id: AutonomicQuadrantId,
  locale: AppLocale = getLocale()
): { label: string; shortAxis: string; hint: string } {
  return {
    label: t(`quad.${id}.label` as Parameters<typeof t>[0], undefined, locale),
    shortAxis: t(`quad.${id}.shortAxis` as Parameters<typeof t>[0], undefined, locale),
    hint: t(`quad.${id}.hint` as Parameters<typeof t>[0], undefined, locale),
  };
}

export type AutonomicQuadrantId =
  | 'supercompensation'
  | 'coactivation'
  | 'low_activation'
  | 'sympathetic_fatigue';

export interface AutonomicQuadrantMeta {
  id: AutonomicQuadrantId;
  label: string;
  shortAxis: string;
  hex: string;
  areaFill: string;
  badgeClass: string;
  barClass: string;
  dotClass: string;
  cornerLabelPos: 'insideTopLeft' | 'insideTopRight' | 'insideBottomLeft' | 'insideBottomRight';
  hint: string;
}

export const AUTONOMIC_QUADRANTS: readonly AutonomicQuadrantMeta[] = [
  {
    id: 'supercompensation',
    label: 'Supercompensación',
    shortAxis: '+z VFC / −z FCr',
    hex: '#10b981',
    areaFill: '#10b981',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    barClass: 'bg-emerald-500',
    dotClass: 'bg-emerald-400',
    cornerLabelPos: 'insideTopLeft',
    hint: 'Buena ventana para asimilar carga exigente.',
  },
  {
    id: 'coactivation',
    label: 'Co-activación',
    shortAxis: '+z VFC / +z FCr',
    hex: '#38bdf8',
    areaFill: '#38bdf8',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    barClass: 'bg-sky-400',
    dotClass: 'bg-sky-400',
    cornerLabelPos: 'insideTopRight',
    hint: 'Sistema activado con tono vagal alto.',
  },
  {
    id: 'low_activation',
    label: 'Baja activación',
    shortAxis: '−z VFC / −z FCr',
    hex: '#a1a1aa',
    areaFill: '#71717a',
    badgeClass: 'bg-zinc-800/90 text-zinc-300 border-zinc-700',
    barClass: 'bg-zinc-400',
    dotClass: 'bg-zinc-400',
    cornerLabelPos: 'insideBottomLeft',
    hint: 'Activación contenida; observa energía y sueño.',
  },
  {
    id: 'sympathetic_fatigue',
    label: 'Fatiga simpática',
    shortAxis: '−z VFC / +z FCr',
    hex: '#f43f5e',
    areaFill: '#f43f5e',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    barClass: 'bg-rose-500',
    dotClass: 'bg-rose-400',
    cornerLabelPos: 'insideBottomRight',
    hint: 'Señal de carga simpática; vigila descanso y volumen.',
  },
] as const;

export const AUTONOMIC_QUADRANT_BY_ID: Record<AutonomicQuadrantId, AutonomicQuadrantMeta> = {
  supercompensation: AUTONOMIC_QUADRANTS[0],
  coactivation: AUTONOMIC_QUADRANTS[1],
  low_activation: AUTONOMIC_QUADRANTS[2],
  sympathetic_fatigue: AUTONOMIC_QUADRANTS[3],
};

export interface AutonomicQuadrantPoint {
  dateIso: string;
  hrvZ: number;
  rhrZ: number;
  hrvMs: number | null;
  rhrBpm: number | null;
  readiness: number | null;
  readinessLabel: HealthTelemetrySeriesPointDTO['readinessLabel'];
  sleepHours: number | null;
  workoutsCount: number;
  checkin: DailyCheckinDTO | null | undefined;
  quadrant: AutonomicQuadrantId;
  isLatest: boolean;
  isRecent7d: boolean;
  recency: number;
}

export interface AutonomicQuadrantCentroid {
  hrvZ: number;
  rhrZ: number;
  quadrant: AutonomicQuadrantId;
  count: number;
}

export interface AutonomicQuadrantDistributionItem {
  id: AutonomicQuadrantId;
  count: number;
  pct: number;
}

export interface AutonomicQuadrantSummary {
  points: AutonomicQuadrantPoint[];
  latest: AutonomicQuadrantPoint | null;
  recentTrail: AutonomicQuadrantPoint[];
  centroid7d: AutonomicQuadrantCentroid | null;
  distribution: AutonomicQuadrantDistributionItem[];
  inNormalBoxCount: number;
  inNormalBoxPct: number;
  domainMax: number;
  ticks: number[];
}

/** Clasifica un par de z-scores (VFC y FC en reposo) en su cuadrante autonómico. */
export function classifyAutonomicQuadrant(hrvZ: number, rhrZ: number): AutonomicQuadrantId {
  if (hrvZ >= 0 && rhrZ <= 0) return 'supercompensation';
  if (hrvZ >= 0 && rhrZ > 0) return 'coactivation';
  if (hrvZ < 0 && rhrZ <= 0) return 'low_activation';
  return 'sympathetic_fatigue';
}

/** Calcula un dominio simétrico ajustado a los datos y ticks enteros centrados en 0. */
export function computeQuadrantDomain(
  points: Array<{ hrvZ: number; rhrZ: number }>
): { domainMax: number; ticks: number[] } {
  let maxAbs = 0;
  for (const pt of points) {
    const aHrv = Math.abs(pt.hrvZ);
    const aRhr = Math.abs(pt.rhrZ);
    if (aHrv > maxAbs) maxAbs = aHrv;
    if (aRhr > maxAbs) maxAbs = aRhr;
  }

  const domainMax =
    maxAbs > 3.65
      ? Math.ceil(maxAbs + 0.3)
      : Math.min(4, Math.max(2.2, Math.ceil((maxAbs + 0.35) * 2) / 2));

  const maxTick = Math.floor(domainMax);
  const ticks: number[] = [];
  for (let t = -maxTick; t <= maxTick; t++) {
    ticks.push(t);
  }

  return { domainMax, ticks };
}

/** Formatea un z-score con signo tipográfico y unidad sigma. */
export function formatSignedSigma(z: number, decimals = 1): string {
  const rounded = Number(z.toFixed(decimals));
  if (rounded === 0) {
    return `${(0).toFixed(decimals)}σ`;
  }
  const absFormatted = Math.abs(rounded).toFixed(decimals);
  return rounded > 0 ? `+${absFormatted}σ` : `−${absFormatted}σ`;
}

/** Construye los puntos, trayectoria reciente, centroide 7d y distribución 30d para el cuadrante 2D. */
export function buildAutonomicQuadrantSummary(
  series: HealthTelemetrySeriesPointDTO[],
  maxPoints = 30
): AutonomicQuadrantSummary {
  const valid = series.filter((p) => p.hrvZ !== null && p.rhrZ !== null).slice(-maxPoints);
  const len = valid.length;
  const recentStartIdx = Math.max(0, len - 7);

  const points: AutonomicQuadrantPoint[] = valid.map((p, idx) => {
    const hrvZ = p.hrvZ!;
    const rhrZ = p.rhrZ!;
    return {
      dateIso: p.dateIso,
      hrvZ,
      rhrZ,
      hrvMs: p.hrvMs,
      rhrBpm: p.restingHrBpm,
      readiness: p.readinessScore,
      readinessLabel: p.readinessLabel,
      sleepHours: p.sleepHours,
      workoutsCount: p.workoutsCount,
      checkin: p.checkin,
      quadrant: classifyAutonomicQuadrant(hrvZ, rhrZ),
      isLatest: idx === len - 1,
      isRecent7d: idx >= recentStartIdx,
      recency: len <= 1 ? 1 : idx / (len - 1),
    };
  });

  const latest = len > 0 ? points[len - 1] : null;
  const recentTrail = points.slice(-7);

  let centroid7d: AutonomicQuadrantCentroid | null = null;
  if (recentTrail.length > 0) {
    const sumHrv = recentTrail.reduce((acc, p) => acc + p.hrvZ, 0);
    const sumRhr = recentTrail.reduce((acc, p) => acc + p.rhrZ, 0);
    const avgHrv = Math.round((sumHrv / recentTrail.length) * 100) / 100;
    const avgRhr = Math.round((sumRhr / recentTrail.length) * 100) / 100;
    centroid7d = {
      hrvZ: avgHrv,
      rhrZ: avgRhr,
      quadrant: classifyAutonomicQuadrant(avgHrv, avgRhr),
      count: recentTrail.length,
    };
  }

  const counts: Record<AutonomicQuadrantId, number> = {
    supercompensation: 0,
    coactivation: 0,
    low_activation: 0,
    sympathetic_fatigue: 0,
  };
  let inNormalBoxCount = 0;

  for (const pt of points) {
    counts[pt.quadrant] += 1;
    if (Math.abs(pt.hrvZ) <= 1 && Math.abs(pt.rhrZ) <= 1) {
      inNormalBoxCount += 1;
    }
  }

  const distribution: AutonomicQuadrantDistributionItem[] = AUTONOMIC_QUADRANTS.map((q) => ({
    id: q.id,
    count: counts[q.id],
    pct: len > 0 ? Math.round((counts[q.id] / len) * 100) : 0,
  }));

  const inNormalBoxPct = len > 0 ? Math.round((inNormalBoxCount / len) * 100) : 0;
  const { domainMax, ticks } = computeQuadrantDomain(points);

  return {
    points,
    latest,
    recentTrail,
    centroid7d,
    distribution,
    inNormalBoxCount,
    inNormalBoxPct,
    domainMax,
    ticks,
  };
}
