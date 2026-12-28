import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { BodyTelemetryDTO, BodyTelemetryWindow } from '../../../shared/types.js';
import { formatDateIso } from '../../lib/format.js';
import { TermTooltip } from '../TermTooltip.js';
import { BodyPerimeterReminderCard } from './BodyPerimeterReminderCard.js';
import { t, useI18n } from '../../i18n/index.js';

type PerimeterKey = 'waistCm' | 'chestCm' | 'hipCm' | 'armCm' | 'thighCm';

const PERIMETER_SERIES_META: Array<{ key: PerimeterKey; label: string; color: string }> = [
  { key: 'waistCm', label: 'Cintura', color: '#ec4899' },
  { key: 'chestCm', label: 'Pecho', color: '#22d3ee' },
  { key: 'armCm', label: 'Brazo', color: '#10b981' },
  { key: 'thighCm', label: 'Muslo', color: '#f59e0b' },
  { key: 'hipCm', label: 'Cadera', color: '#a78bfa' },
];

function whtrLabel(cat: BodyTelemetryDTO['morphology']['whtrCategory']): {
  text: string;
  cls: string;
} {
  switch (cat) {
    case 'athletic':
      return { text: t('body.morph.whtr.athletic'), cls: 'text-cyan-300' };
    case 'healthy':
      return { text: t('body.morph.whtr.healthy'), cls: 'text-emerald-300' };
    case 'elevated':
      return { text: t('body.morph.whtr.elevated'), cls: 'text-amber-300' };
    case 'high':
      return { text: t('body.morph.whtr.high'), cls: 'text-rose-300' };
    default:
      return { text: t('body.morph.whtr.missing'), cls: 'text-zinc-500' };
  }
}

function shiftIsoSimple(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function BodyMorphologyAndPerimetersPanel({
  telemetry,
  windowKey,
  onOpenPerimeterLog,
}: {
  telemetry: BodyTelemetryDTO;
  windowKey: BodyTelemetryWindow;
  onOpenPerimeterLog?: () => void;
}) {
  useI18n();
  const [activeMetric, setActiveMetric] = useState<PerimeterKey | 'all'>('all');
  const m = telemetry.morphology;
  const comp = telemetry.composition;
  const whtrInfo = whtrLabel(m.whtrCategory);

  const perimeterList = [
    m.perimeters.waist,
    m.perimeters.chest,
    m.perimeters.arm,
    m.perimeters.thigh,
    m.perimeters.hip,
  ];

  const radarData = useMemo(() => {
    return perimeterList
      .filter((p) => p.referenceIndex !== null)
      .map((p) => ({
        subject: p.label,
        referenceIndex: p.referenceIndex!,
        referenceLine: 100,
        latestCm: p.latestCm,
        referenceCm: p.referenceCm,
        pctOfHeight: p.pctOfHeight,
      }));
  }, [m.perimeters]);

  const radarMax = useMemo(() => {
    if (radarData.length === 0) return 120;
    const maxVal = Math.max(100, ...radarData.map((d) => d.referenceIndex));
    return Math.max(120, Math.ceil((maxVal + 10) / 10) * 10);
  }, [radarData]);

  const chartSeries = useMemo(() => {
    const daysMap: Record<BodyTelemetryWindow, number | null> = {
      '30d': 30,
      '90d': 90,
      '180d': 180,
      '365d': 365,
      all: null,
    };
    const days = daysMap[windowKey];
    const slice =
      days === null
        ? telemetry.series
        : telemetry.series.filter((p) => p.dateIso >= shiftIsoSimple(telemetry.todayIso, -(days - 1)));
    return slice.filter(
      (p) =>
        p.waistCm !== null ||
        p.chestCm !== null ||
        p.hipCm !== null ||
        p.armCm !== null ||
        p.thighCm !== null
    );
  }, [telemetry.series, telemetry.todayIso, windowKey]);

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-zinc-100">
          {t('body.morph.title')}
        </h2>
        <p className="text-xs text-zinc-500">
          {t('body.morph.subtitlePre')}<TermTooltip termId="whtr">WHtR</TermTooltip>{t('body.morph.subtitleMid')}
          <TermTooltip termId="rfm">RFM</TermTooltip>{t('body.morph.subtitleVs')}
          <TermTooltip termId="bia">{t('body.morph.subtitleBia')}</TermTooltip>{t('body.morph.subtitleEnd')}
        </p>
      </div>

      <BodyPerimeterReminderCard
        reminder={telemetry.perimeterReminder}
        todayIso={telemetry.todayIso}
        onOpenPerimeterLog={onOpenPerimeterLog}
      />

      {/* 4 Morphological Ratios */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 tabular-nums">
        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="whtr">WHtR</TermTooltip> {t('body.morph.whtrCard')}
          </div>
          <div className="text-xl font-bold text-zinc-100">
            {m.whtr !== null ? m.whtr.toFixed(2) : '—'}
          </div>
          <div className={`text-[10px] ${whtrInfo.cls}`}>{whtrInfo.text}</div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="v_taper">{t('body.morph.vTaper')}</TermTooltip> {t('body.morph.vTaperSub')}
          </div>
          <div className="text-xl font-bold text-cyan-300">
            {m.vTaperRatio !== null ? `${m.vTaperRatio.toFixed(2)}×` : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            <TermTooltip termId="whr">WHR</TermTooltip> {t('body.morph.whrSub')}{' '}
            {m.whr !== null ? m.whr.toFixed(2) : '—'}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">
            {t('body.morph.contrast')} <TermTooltip termId="bia">BIA</TermTooltip> vs{' '}
            <TermTooltip termId="rfm">RFM</TermTooltip>
          </div>
          <div className="text-xl font-bold text-zinc-100">
            {comp.rfmBodyFatPct !== null ? `${comp.rfmBodyFatPct}%` : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('body.morph.scale')} {comp.latestBodyFatPct !== null ? `${comp.latestBodyFatPct}%` : '—'}
            {comp.biaVsRfmDeltaPct !== null
              ? ` · Δ ${comp.biaVsRfmDeltaPct > 0 ? `+${comp.biaVsRfmDeltaPct}` : comp.biaVsRfmDeltaPct} pp`
              : ''}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">
            {t('body.morph.directMuscle')}<TermTooltip termId="bia">BIA</TermTooltip>)
          </div>
          <div className="text-xl font-bold text-emerald-300">
            {comp.latestMuscleMassKg !== null ? `${comp.latestMuscleMassKg} kg` : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('body.morph.currentWaist')} {m.perimeters.waist.latestCm !== null ? `${m.perimeters.waist.latestCm} cm` : '—'}
            {m.perimeters.waist.delta30dCm !== null
              ? ` (${m.perimeters.waist.delta30dCm > 0 ? `+${m.perimeters.waist.delta30dCm}` : m.perimeters.waist.delta30dCm} cm/30d)`
              : ''}
          </div>
        </div>
      </div>

      {/* Perimeter Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 tabular-nums">
        {perimeterList.map((p) => (
          <div
            key={p.key}
            className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-2.5 space-y-1"
          >
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>{p.label}</span>
              {p.pctOfHeight !== null && (
                <span className="text-[10px] text-zinc-500">{t('body.morph.pctHeight', { p: p.pctOfHeight })}</span>
              )}
            </div>
            <div className="text-base font-semibold text-zinc-100">
              {p.latestCm !== null ? `${p.latestCm} cm` : '—'}
            </div>
            <div className="text-[10px] text-zinc-500">
              30d: {p.delta30dCm !== null ? `${p.delta30dCm > 0 ? `+${p.delta30dCm}` : p.delta30dCm}` : '—'} ·
              90d: {p.delta90dCm !== null ? `${p.delta90dCm > 0 ? `+${p.delta90dCm}` : p.delta90dCm}` : '—'}
            </div>
          </div>
        ))}
      </div>

      {/* Radar + Perimeters Evolution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3.5 space-y-2">
          <div className="space-y-0.5">
            <div className="text-xs font-semibold text-zinc-200">
              {t('body.morph.radarTitle')}
            </div>
            <p className="text-[10px] text-zinc-500">
              {t('body.morph.radarHint')}
            </p>
          </div>
          <div className="h-56 w-full">
            {radarData.length < 3 ? (
              <div className="h-full flex items-center justify-center text-xs text-zinc-500 text-center px-4">
                {t('body.morph.radarEmpty')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData}>
                  <PolarGrid stroke="#27272a" />
                  <PolarAngleAxis dataKey="subject" tick={{ fill: '#a1a1aa', fontSize: 11 }} />
                  <PolarRadiusAxis
                    domain={[0, radarMax]}
                    tickCount={4}
                    tick={{ fill: '#71717a', fontSize: 9 }}
                    tickFormatter={(v: number) => `${v}%`}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const datum = payload[0]?.payload as
                        | {
                            subject: string;
                            referenceIndex: number;
                            latestCm: number | null;
                            referenceCm: number | null;
                            pctOfHeight: number | null;
                          }
                        | undefined;
                      if (!datum) return null;
                      return (
                        <div className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-[11px] text-zinc-200 space-y-0.5 shadow-lg tabular-nums">
                          <div className="font-semibold text-zinc-100">{datum.subject}</div>
                          <div>
                            {t('body.morph.radarCurrent')}{' '}
                            <span className="text-cyan-300 font-medium">
                              {datum.latestCm !== null ? `${datum.latestCm} cm` : '—'}
                            </span>
                            {datum.pctOfHeight !== null && (
                              <span className="text-zinc-500"> ({t('body.morph.pctHeight', { p: datum.pctOfHeight })})</span>
                            )}
                          </div>
                          <div>
                            {t('body.morph.radarIndex')}{' '}
                            <span className="text-zinc-100 font-medium">
                              {datum.referenceIndex}%
                            </span>
                            {datum.referenceCm !== null && (
                              <span className="text-zinc-500"> · ref. {datum.referenceCm} cm</span>
                            )}
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Radar
                    name={t('body.morph.radarRef')}
                    dataKey="referenceLine"
                    stroke="#52525b"
                    strokeDasharray="4 4"
                    fill="none"
                    isAnimationActive={false}
                  />
                  <Radar
                    name={t('body.morph.radarYou')}
                    dataKey="referenceIndex"
                    stroke="#22d3ee"
                    fill="#06b6d4"
                    fillOpacity={0.28}
                  />
                </RadarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-200">{t('body.morph.evoTitle')}</span>
            <div className="flex flex-wrap rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setActiveMetric('all')}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  activeMetric === 'all' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
                }`}
              >
                {t('body.morph.all')}
              </button>
              {PERIMETER_SERIES_META.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveMetric(item.key)}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    activeMetric === item.key ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
                  }`}
                >
                  {t(`body.morph.${item.key.replace('Cm', '')}` as Parameters<typeof t>[0])}
                </button>
              ))}
            </div>
          </div>

          <div className="h-56 w-full">
            {chartSeries.length < 2 ? (
              <div className="h-full flex items-center justify-center text-xs text-zinc-500">
                {t('body.morph.evoEmpty')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                  <XAxis
                    dataKey="dateIso"
                    tick={{ fill: '#71717a', fontSize: 10 }}
                    tickFormatter={(v: string) => formatDateIso(v).slice(0, 5)}
                    minTickGap={20}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fill: '#71717a', fontSize: 10 }}
                    unit=" cm"
                    width={46}
                  />
                  <Tooltip
                    labelFormatter={(v) => formatDateIso(String(v))}
                    contentStyle={{
                      backgroundColor: '#09090b',
                      borderColor: '#27272a',
                      borderRadius: '0.75rem',
                      fontSize: '11px',
                    }}
                  />
                  {PERIMETER_SERIES_META.filter(
                    (it) => activeMetric === 'all' || activeMetric === it.key
                  ).map((it) => (
                    <Line
                      key={it.key}
                      type="monotone"
                      dataKey={it.key}
                      name={`${t(`body.morph.${it.key.replace('Cm', '')}` as Parameters<typeof t>[0])} (cm)`}
                      stroke={it.color}
                      strokeWidth={2}
                      connectNulls
                      dot={{ r: 2.5 }}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
