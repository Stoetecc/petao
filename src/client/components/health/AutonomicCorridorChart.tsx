import { useMemo, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
} from '../../../shared/checkins.js';
import type { DailyCheckinDTO, HealthTelemetrySeriesPointDTO } from '../../../shared/types.js';
import { resolveDailyTagMeta, useDailyTagMap } from '../../lib/checkins.js';
import {
  AUTONOMIC_QUADRANTS,
  AUTONOMIC_QUADRANT_BY_ID,
  buildAutonomicQuadrantSummary,
  formatSignedSigma,
  getAutonomicQuadrantText,
  type AutonomicQuadrantId,
  type AutonomicQuadrantPoint,
} from '../../lib/autonomicQuadrant.js';
import { formatDateIso } from '../../lib/format.js';
import { TermTooltip } from '../TermTooltip.js';
import { t, useI18n } from '../../i18n/index.js';

type AutonomicTab = 'hrv' | 'rhr' | 'quadrant';

function CheckinTooltipSection({ checkin }: { checkin?: DailyCheckinDTO | null }) {
  const { tagBySlug } = useDailyTagMap();
  if (!checkin) return null;
  const tagLabels = checkin.tags.map((s) => resolveDailyTagMeta(s, tagBySlug).label);
  const discomforts = DISCOMFORT_ZONE_IDS.filter((z) => checkin.discomforts[z] != null).map(
    (z) => `${DISCOMFORT_ZONE_BY_ID[z].shortLabel} ${checkin.discomforts[z]}/3`
  );

  if (tagLabels.length === 0 && discomforts.length === 0 && checkin.energyScore == null) {
    return null;
  }

  return (
    <div className="pt-1 border-t border-zinc-800/80 text-[10px] text-zinc-400 space-y-0.5 max-w-[220px]">
      {checkin.energyScore != null && (
        <div>
          {t('checkin.energyShort', { n: checkin.energyScore })}
          {checkin.stressScore != null ? ` · ${t('checkin.stressShort', { n: checkin.stressScore })}` : ''}
        </div>
      )}
      {tagLabels.length > 0 && <div className="text-sky-300">{t('corridor.tagsPrefix')} {tagLabels.join(', ')}</div>}
      {discomforts.length > 0 && (
        <div className="text-rose-300">{t('corridor.discomfortsPrefix')} {discomforts.join(', ')}</div>
      )}
    </div>
  );
}

function CorridorTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number | [number, number];
    color?: string;
    payload?: HealthTelemetrySeriesPointDTO;
  }>;
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;

  return (
    <div className="rounded-xl bg-zinc-950/95 border border-zinc-800 px-3 py-2 text-[11px] text-zinc-200 shadow-lg space-y-1">
      <div className="font-semibold text-zinc-100">{formatDateIso(String(label ?? ''))}</div>
      {payload.map((entry, idx) => {
        if (entry.value === undefined || entry.value === null) return null;
        const valText = Array.isArray(entry.value)
          ? `${entry.value[0]} – ${entry.value[1]}`
          : String(entry.value);
        return (
          <div key={`${entry.name ?? idx}`} className="flex items-center justify-between gap-3 tabular-nums">
            <span style={{ color: entry.color ?? '#a1a1aa' }}>{entry.name}</span>
            <span className="font-medium text-zinc-100">{valText}</span>
          </div>
        );
      })}
      <CheckinTooltipSection checkin={pt?.checkin} />
    </div>
  );
}

function QuadrantTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: AutonomicQuadrantPoint }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;
  const meta = AUTONOMIC_QUADRANT_BY_ID[pt.quadrant];

  return (
    <div className="rounded-xl bg-zinc-950/95 border border-zinc-800 px-3 py-2 text-[11px] text-zinc-200 shadow-lg space-y-1.5 min-w-[190px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-zinc-100">{formatDateIso(pt.dateIso)}</span>
        {pt.isLatest && (
          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/35 text-[9px] font-medium text-amber-300">
            {t('corridor.latestFem')}
          </span>
        )}
      </div>

      <div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${meta.badgeClass}`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
          {getAutonomicQuadrantText(pt.quadrant).label}
        </span>
      </div>

      <div className="space-y-0.5 tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <span className="text-zinc-400">{t('health.colHrv')}</span>
          <span className="font-medium text-zinc-100">
            {pt.hrvMs != null ? `${pt.hrvMs} ms` : '—'}{' '}
            <span className="text-zinc-400">({formatSignedSigma(pt.hrvZ, 2)})</span>
          </span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-zinc-400">{t('corridor.tabRhr')}</span>
          <span className="font-medium text-zinc-100">
            {pt.rhrBpm != null ? `${pt.rhrBpm} bpm` : '—'}{' '}
            <span className="text-zinc-400">({formatSignedSigma(pt.rhrZ, 2)})</span>
          </span>
        </div>
        {pt.readiness != null && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-zinc-400">Readiness</span>
            <span className="font-medium text-zinc-100">{pt.readiness}/100</span>
          </div>
        )}
        {pt.sleepHours != null && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-zinc-400">{t('health.colSleep')}</span>
            <span className="font-medium text-zinc-100">{pt.sleepHours.toFixed(1)} h</span>
          </div>
        )}
        {pt.workoutsCount > 0 && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-zinc-400">{t('corridor.workouts')}</span>
            <span className="font-medium text-zinc-100">{pt.workoutsCount}</span>
          </div>
        )}
      </div>

      <CheckinTooltipSection checkin={pt.checkin} />
    </div>
  );
}

function formatAxisSigmaTick(value: number): string {
  if (value === 0) return '0';
  return value > 0 ? `+${value}σ` : `−${Math.abs(value)}σ`;
}

export function AutonomicCorridorChart({
  series,
}: {
  series: HealthTelemetrySeriesPointDTO[];
}) {
  const { locale } = useI18n();
  const [tab, setTab] = useState<AutonomicTab>('hrv');
  const [showTrail, setShowTrail] = useState(true);
  const [selectedQuadrant, setSelectedQuadrant] = useState<AutonomicQuadrantId | null>(null);
  const [hoveredQuadrant, setHoveredQuadrant] = useState<AutonomicQuadrantId | null>(null);

  const quadrantSummary = useMemo(() => buildAutonomicQuadrantSummary(series, 30), [series]);
  const activeQuadrant = hoveredQuadrant ?? selectedQuadrant;

  const hasHrv = series.some((p) => p.hrvMs !== null);
  const hasRhr = series.some((p) => p.restingHrBpm !== null);

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            {t('corridor.titlePre')}<TermTooltip termId="autonomic">{t('corridor.titleWord')}</TermTooltip> (
            <TermTooltip termId="baseline_sigma">{t('corridor.baseSigma')}</TermTooltip>)
          </h2>
          <p className="text-xs text-zinc-500">
            {tab === 'hrv' ? (
              t('corridor.subHrv')
            ) : tab === 'rhr' ? (
              t('corridor.subRhr')
            ) : (
              <>
                <TermTooltip termId="autonomic_quadrant">{t('corridor.subQuad')}</TermTooltip>
                {t('corridor.subQuadRest')}
              </>
            )}
          </p>
        </div>

        <div className="flex rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setTab('hrv')}
            className={`px-2.5 py-1 rounded-lg cursor-pointer ${
              tab === 'hrv'
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30 font-medium'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            {t('corridor.tabHrv')}
          </button>
          <button
            type="button"
            onClick={() => setTab('rhr')}
            className={`px-2.5 py-1 rounded-lg cursor-pointer ${
              tab === 'rhr'
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30 font-medium'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            {t('corridor.tabRhr')}
          </button>
          <button
            type="button"
            onClick={() => setTab('quadrant')}
            className={`px-2.5 py-1 rounded-lg cursor-pointer ${
              tab === 'quadrant'
                ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30 font-medium'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            {t('corridor.tabQuad')}
          </button>
        </div>
      </div>

      {tab === 'hrv' && (
        <div className="h-64 w-full">
          {!hasHrv ? (
            <div className="h-full flex items-center justify-center text-xs text-zinc-500">
              {t('corridor.emptyHrv')}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis
                  dataKey="dateIso"
                  tick={{ fill: '#a1a1aa', fontSize: 10 }}
                  tickFormatter={(v: string) => formatDateIso(v).slice(0, 5)}
                  minTickGap={22}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fill: '#a1a1aa', fontSize: 10 }}
                  unit=" ms"
                  width={48}
                />
                <Tooltip content={<CorridorTooltip />} />
                <Area
                  type="monotone"
                  dataKey="hrvBandRange"
                  name={t('corridor.band')}
                  stroke="none"
                  fill="#0ea5e9"
                  fillOpacity={0.14}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="hrvBaseMean"
                  name={t('corridor.base30d')}
                  stroke="#71717a"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                  dot={false}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="hrv7dAvg"
                  name={t('corridor.avg7d')}
                  stroke="#38bdf8"
                  strokeWidth={2.2}
                  dot={false}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="hrvMs"
                  name={t('corridor.dailyHrv')}
                  stroke="#a78bfa"
                  strokeWidth={1.4}
                  connectNulls
                  dot={{ r: 2.5, fill: '#c4b5fd', strokeWidth: 0 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      )}

      {tab === 'rhr' && (
        <div className="h-64 w-full">
          {!hasRhr ? (
            <div className="h-full flex items-center justify-center text-xs text-zinc-500">
              {t('corridor.emptyRhr')}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis
                  dataKey="dateIso"
                  tick={{ fill: '#a1a1aa', fontSize: 10 }}
                  tickFormatter={(v: string) => formatDateIso(v).slice(0, 5)}
                  minTickGap={22}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fill: '#a1a1aa', fontSize: 10 }}
                  unit=" bpm"
                  width={52}
                />
                <Tooltip content={<CorridorTooltip />} />
                <Area
                  type="monotone"
                  dataKey="rhrBandRange"
                  name={t('corridor.band')}
                  stroke="none"
                  fill="#f43f5e"
                  fillOpacity={0.13}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="rhrBaseMean"
                  name={t('corridor.base30d')}
                  stroke="#71717a"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                  dot={false}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="rhr7dAvg"
                  name={t('corridor.avg7d')}
                  stroke="#fb7185"
                  strokeWidth={2.2}
                  dot={false}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="restingHrBpm"
                  name={t('corridor.dailyRhr')}
                  stroke="#fda4af"
                  strokeWidth={1.4}
                  connectNulls
                  dot={{ r: 2.5, fill: '#fda4af', strokeWidth: 0 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      )}

      {tab === 'quadrant' && (
        <div className="space-y-2">
          {quadrantSummary.points.length < 3 || !quadrantSummary.latest ? (
            <div className="h-64 flex items-center justify-center text-xs text-zinc-500">
              {t('corridor.emptyQuad')}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.45fr)_minmax(270px,1fr)] gap-4 items-stretch">
              {/* Plano 2D proporcionado */}
              <div className="rounded-xl bg-zinc-950/60 border border-zinc-800/70 p-3 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="relative flex h-2.5 w-2.5 items-center justify-center">
                        <span className="absolute inline-flex h-full w-full rounded-full bg-amber-400/35" />
                        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-400" />
                      </span>
                      <span className="text-zinc-300">{t('corridor.latest')}</span>
                    </span>
                    {quadrantSummary.centroid7d && (
                      <span className="inline-flex items-center gap-1">
                        <span className="text-violet-300 font-bold leading-none">+</span>
                        <span>{t('corridor.avg7d')}</span>
                      </span>
                    )}
                    {quadrantSummary.recentTrail.length >= 2 && (
                      <button
                        type="button"
                        aria-pressed={showTrail}
                        onClick={() => setShowTrail((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] transition-colors cursor-pointer ${
                          showTrail
                            ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                            : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        <span className="inline-block w-3 border-t border-dashed border-current" />
                        {t('corridor.trail7d')}
                      </button>
                    )}
                  </div>
                  <span className="text-[10px] text-zinc-500 tabular-nums">
                    n = {quadrantSummary.points.length}d · ±1σ: {quadrantSummary.inNormalBoxPct}%
                  </span>
                </div>

                <div className="h-72 sm:h-80 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart margin={{ top: 14, right: 18, bottom: 24, left: 6 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#27272a" strokeOpacity={0.65} />

                      {AUTONOMIC_QUADRANTS.map((q) => {
                        const isTop = q.id === 'supercompensation' || q.id === 'coactivation';
                        const isLeft = q.id === 'supercompensation' || q.id === 'low_activation';
                        const dMax = quadrantSummary.domainMax;
                        const fillOpacity =
                          activeQuadrant === q.id
                            ? 0.16
                            : activeQuadrant
                              ? 0.02
                              : q.id === 'supercompensation' || q.id === 'sympathetic_fatigue'
                                ? 0.07
                                : 0.05;
                        const labelOpacity = activeQuadrant === q.id ? 0.95 : 0.6;

                        return (
                          <ReferenceArea
                            key={q.id}
                            x1={isLeft ? -dMax : 0}
                            x2={isLeft ? 0 : dMax}
                            y1={isTop ? 0 : -dMax}
                            y2={isTop ? dMax : 0}
                            fill={q.areaFill}
                            fillOpacity={fillOpacity}
                            stroke="none"
                            ifOverflow="hidden"
                            label={{
                              value: getAutonomicQuadrantText(q.id, locale).label,
                              position: q.cornerLabelPos,
                              fill: q.hex,
                              fillOpacity: labelOpacity,
                              fontSize: 10,
                            }}
                          />
                        );
                      })}

                      <ReferenceArea
                        x1={-1}
                        x2={1}
                        y1={-1}
                        y2={1}
                        fill="#a1a1aa"
                        fillOpacity={0.03}
                        stroke="#71717a"
                        strokeDasharray="3 3"
                        strokeOpacity={0.65}
                        ifOverflow="hidden"
                        label={{
                          value: '±1σ',
                          position: 'insideTopRight',
                          fill: '#a1a1aa',
                          fontSize: 9,
                        }}
                      />

                      <XAxis
                        type="number"
                        dataKey="rhrZ"
                        name="z FC reposo"
                        domain={[-quadrantSummary.domainMax, quadrantSummary.domainMax]}
                        ticks={quadrantSummary.ticks}
                        tick={{ fill: '#a1a1aa', fontSize: 10 }}
                        tickFormatter={formatAxisSigmaTick}
                        label={{
                          value: t('corridor.xAxisLabel'),
                          position: 'insideBottom',
                          offset: -14,
                          fill: '#a1a1aa',
                          fontSize: 10,
                        }}
                      />
                      <YAxis
                        type="number"
                        dataKey="hrvZ"
                        name="z VFC"
                        domain={[-quadrantSummary.domainMax, quadrantSummary.domainMax]}
                        ticks={quadrantSummary.ticks}
                        tick={{ fill: '#a1a1aa', fontSize: 10 }}
                        width={40}
                        tickFormatter={formatAxisSigmaTick}
                        label={{
                          value: t('corridor.yAxisLabel'),
                          angle: -90,
                          position: 'insideLeft',
                          offset: 10,
                          fill: '#a1a1aa',
                          fontSize: 10,
                          style: { textAnchor: 'middle' },
                        }}
                      />

                      <ReferenceLine x={0} stroke="#71717a" strokeWidth={1.2} strokeDasharray="4 4" />
                      <ReferenceLine y={0} stroke="#71717a" strokeWidth={1.2} strokeDasharray="4 4" />

                      {showTrail && quadrantSummary.recentTrail.length >= 2 && (
                        <Scatter
                          data={quadrantSummary.recentTrail}
                          line={{
                            stroke: '#f59e0b',
                            strokeWidth: 1.5,
                            strokeDasharray: '4 3',
                            strokeOpacity: activeQuadrant ? 0.25 : 0.65,
                          }}
                          lineType="joint"
                          shape={() => <g />}
                          tooltipType="none"
                          isAnimationActive={false}
                        />
                      )}

                      {quadrantSummary.centroid7d && (
                        <ReferenceDot
                          x={quadrantSummary.centroid7d.rhrZ}
                          y={quadrantSummary.centroid7d.hrvZ}
                          ifOverflow="hidden"
                          shape={(props: { cx?: number; cy?: number }) => {
                            const { cx, cy } = props;
                            if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
                            return (
                              <g pointerEvents="none" opacity={activeQuadrant ? 0.45 : 0.9}>
                                <line
                                  x1={cx - 5}
                                  y1={cy}
                                  x2={cx + 5}
                                  y2={cy}
                                  stroke="#c4b5fd"
                                  strokeWidth={1.6}
                                />
                                <line
                                  x1={cx}
                                  y1={cy - 5}
                                  x2={cx}
                                  y2={cy + 5}
                                  stroke="#c4b5fd"
                                  strokeWidth={1.6}
                                />
                                <text
                                  x={cx + 7}
                                  y={cy - 5}
                                  fill="#c4b5fd"
                                  fontSize={9}
                                  fontWeight={600}
                                >
                                  7d
                                </text>
                              </g>
                            );
                          }}
                        />
                      )}

                      <Tooltip
                        cursor={{ stroke: '#52525b', strokeDasharray: '3 3' }}
                        content={<QuadrantTooltip />}
                      />

                      <Scatter
                        data={quadrantSummary.points}
                        name="Lecturas 30d"
                        isAnimationActive={false}
                        shape={(rawProps: unknown) => {
                          const item = rawProps as {
                            cx?: number;
                            cy?: number;
                            payload?: AutonomicQuadrantPoint;
                          };
                          const { cx, cy, payload: pt } = item;
                          if (typeof cx !== 'number' || typeof cy !== 'number' || !pt) {
                            return <g />;
                          }

                          const dimmed =
                            activeQuadrant !== null && pt.quadrant !== activeQuadrant;
                          const color = AUTONOMIC_QUADRANT_BY_ID[pt.quadrant].hex;

                          if (pt.isLatest) {
                            const placeLeft = pt.rhrZ > quadrantSummary.domainMax * 0.55;
                            return (
                              <g opacity={dimmed ? 0.35 : 1}>
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={11}
                                  fill="#f59e0b"
                                  fillOpacity={dimmed ? 0.08 : 0.2}
                                />
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={7}
                                  fill="none"
                                  stroke="#f59e0b"
                                  strokeWidth={1.3}
                                  strokeOpacity={0.85}
                                />
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={4.5}
                                  fill="#f59e0b"
                                  stroke="#09090b"
                                  strokeWidth={1.4}
                                />
                                <text
                                  x={placeLeft ? cx - 12 : cx + 12}
                                  y={cy + 3}
                                  textAnchor={placeLeft ? 'end' : 'start'}
                                  fill="#fcd34d"
                                  fontSize={9}
                                  fontWeight={600}
                                >
                                  {t('corridor.latest')}
                                </text>
                              </g>
                            );
                          }

                          const radius = dimmed ? 2.6 : 3.2 + pt.recency * 2.2;
                          const fillOpacity = dimmed ? 0.14 : 0.34 + pt.recency * 0.58;

                          return (
                            <circle
                              cx={cx}
                              cy={cy}
                              r={radius}
                              fill={color}
                              fillOpacity={fillOpacity}
                              stroke={pt.isRecent7d && !dimmed ? '#09090b' : 'none'}
                              strokeWidth={pt.isRecent7d && !dimmed ? 0.9 : 0}
                            />
                          );
                        }}
                      />
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Panel derecho de lectura rápida */}
              <div className="flex flex-col gap-3">
                {/* Tarjeta 1: Estado actual */}
                {(() => {
                  const latest = quadrantSummary.latest;
                  const qMeta = AUTONOMIC_QUADRANT_BY_ID[latest.quadrant];
                  const centroidMeta = quadrantSummary.centroid7d
                    ? AUTONOMIC_QUADRANT_BY_ID[quadrantSummary.centroid7d.quadrant]
                    : null;

                  return (
                    <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-zinc-400">
                          {t('corridor.latestReading', { date: formatDateIso(latest.dateIso) })}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] font-medium ${qMeta.badgeClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${qMeta.dotClass}`} />
                          <TermTooltip termId="autonomic_quadrant">{getAutonomicQuadrantText(latest.quadrant, locale).label}</TermTooltip>
                        </span>
                      </div>

                      <div
                        className={`grid gap-2 ${
                          latest.readiness != null ? 'grid-cols-3' : 'grid-cols-2'
                        }`}
                      >
                        <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                          <div className="text-[10px] text-zinc-500">{t('health.colHrv')}</div>
                          <div className="text-sm font-semibold text-zinc-100 tabular-nums">
                            {latest.hrvMs != null ? `${latest.hrvMs} ms` : '—'}
                          </div>
                          <div className="text-[10px] text-zinc-400 tabular-nums">
                            {formatSignedSigma(latest.hrvZ)}
                          </div>
                        </div>

                        <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                          <div className="text-[10px] text-zinc-500">{t('corridor.tabRhr')}</div>
                          <div className="text-sm font-semibold text-zinc-100 tabular-nums">
                            {latest.rhrBpm != null ? `${latest.rhrBpm} bpm` : '—'}
                          </div>
                          <div className="text-[10px] text-zinc-400 tabular-nums">
                            {formatSignedSigma(latest.rhrZ)}
                          </div>
                        </div>

                        {latest.readiness != null && (
                          <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/70 px-2.5 py-2">
                            <div className="text-[10px] text-zinc-500">Readiness</div>
                            <div className="text-sm font-semibold text-zinc-100 tabular-nums">
                              {latest.readiness}
                              <span className="text-[10px] font-normal text-zinc-500">/100</span>
                            </div>
                            <div className="text-[10px] text-zinc-400 capitalize">
                              {latest.readinessLabel}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1 text-[11px] text-zinc-400">
                        <p>{getAutonomicQuadrantText(latest.quadrant, locale).hint}</p>
                        {quadrantSummary.centroid7d && centroidMeta && (
                          <p className="text-[10px] text-zinc-500 tabular-nums">
                            {t('corridor.avg7d')}:{' '}
                            <span className="text-zinc-300 font-medium">{getAutonomicQuadrantText(quadrantSummary.centroid7d.quadrant, locale).label}</span>{' '}
                            ({formatSignedSigma(quadrantSummary.centroid7d.hrvZ)} {t('health.colHrv')} ·{' '}
                            {formatSignedSigma(quadrantSummary.centroid7d.rhrZ)} {t('health.colRhr')})
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Tarjeta 2: Distribución 30d */}
                <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-200">
                      {t('corridor.distTitle', { n: quadrantSummary.points.length })}
                    </span>
                    {selectedQuadrant ? (
                      <button
                        type="button"
                        onClick={() => setSelectedQuadrant(null)}
                        className="text-[10px] text-violet-300 hover:text-violet-200 cursor-pointer"
                      >
                        {t('corridor.clear')}
                      </button>
                    ) : (
                      <span className="text-[10px] text-zinc-500">{t('corridor.tapFilter')}</span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    {quadrantSummary.distribution.map((item) => {
                      const meta = AUTONOMIC_QUADRANT_BY_ID[item.id];
                      const isActive = activeQuadrant === item.id;
                      const isSelected = selectedQuadrant === item.id;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setHoveredQuadrant(item.id)}
                          onMouseLeave={() => setHoveredQuadrant(null)}
                          onClick={() =>
                            setSelectedQuadrant((prev) => (prev === item.id ? null : item.id))
                          }
                          aria-pressed={isSelected}
                          className={`w-full text-left rounded-lg border px-2.5 py-1.5 transition-colors cursor-pointer space-y-1 ${
                            isActive
                              ? 'bg-zinc-900 border-zinc-700'
                              : 'bg-zinc-900/40 border-zinc-800/70 hover:border-zinc-700/80'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="flex items-center gap-1.5 min-w-0">
                              <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dotClass}`} />
                              <span className="font-medium text-zinc-200 truncate">
                                {getAutonomicQuadrantText(item.id, locale).label}
                              </span>
                              <span className="text-[10px] text-zinc-500 hidden sm:inline">
                                {getAutonomicQuadrantText(item.id, locale).shortAxis}
                              </span>
                            </span>
                            <span className="tabular-nums text-zinc-300 shrink-0">
                              {item.count}d · {item.pct}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-zinc-800/80 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${meta.barClass}`}
                              style={{ width: `${item.pct}%` }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="pt-1 border-t border-zinc-800/70 text-[10px] text-zinc-500 tabular-nums">
                    Dentro de banda normal (±1σ): {quadrantSummary.inNormalBoxCount}/
                    {quadrantSummary.points.length} días ({quadrantSummary.inNormalBoxPct}%)
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
