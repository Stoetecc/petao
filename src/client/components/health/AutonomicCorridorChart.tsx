import { useMemo, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DISCOMFORT_ZONE_IDS } from '../../../shared/checkins.js';
import type { DailyCheckinDTO, HealthTelemetrySeriesPointDTO } from '../../../shared/types.js';
import { getDiscomfortZoneShortLabel } from '../../i18n/domain-labels.js';
import { resolveDailyTagMeta, useDailyTagMap } from '../../lib/checkins.js';
import {
  buildAutonomicQuadrantSummary,
  type AutonomicQuadrantId,
} from '../../lib/autonomicQuadrant.js';
import { formatDateIso } from '../../lib/format.js';
import { TermTooltip } from '../TermTooltip.js';
import { t, useI18n } from '../../i18n/index.js';
import { AutonomicQuadrantView } from './AutonomicQuadrantView.js';

type AutonomicTab = 'hrv' | 'rhr' | 'quadrant';

function CheckinTooltipSection({ checkin }: { checkin?: DailyCheckinDTO | null }) {
  const { tagBySlug } = useDailyTagMap();
  const { locale } = useI18n();
  if (!checkin) return null;
  const tagLabels = checkin.tags.map((s) => resolveDailyTagMeta(s, tagBySlug).label);
  const discomforts = DISCOMFORT_ZONE_IDS.filter((z) => checkin.discomforts[z] != null).map(
    (z) => `${getDiscomfortZoneShortLabel(z, locale)} ${checkin.discomforts[z]}/3`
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

export function AutonomicCorridorChart({
  series,
}: {
  series: HealthTelemetrySeriesPointDTO[];
}) {
  const [tab, setTab] = useState<AutonomicTab>('hrv');
  const [showTrail, setShowTrail] = useState(true);
  const [selectedQuadrant, setSelectedQuadrant] = useState<AutonomicQuadrantId | null>(null);
  const [hoveredQuadrant, setHoveredQuadrant] = useState<AutonomicQuadrantId | null>(null);

  const quadrantSummary = useMemo(() => buildAutonomicQuadrantSummary(series, 30), [series]);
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
        <AutonomicQuadrantView
          quadrantSummary={quadrantSummary}
          showTrail={showTrail}
          onToggleTrail={() => setShowTrail((v) => !v)}
          selectedQuadrant={selectedQuadrant}
          onSelectQuadrant={setSelectedQuadrant}
          hoveredQuadrant={hoveredQuadrant}
          onHoverQuadrant={setHoveredQuadrant}
        />
      )}
    </section>
  );
}
