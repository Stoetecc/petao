import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatApproxGradeFromScore } from '../../../../shared/climbing.js';
import type {
  ClimbingInterferenceVerdict,
  CoachClimbingInterferenceDTO,
  CoachClimbingMonthPointDTO,
  CoachClimbingPeriodSummaryDTO,
} from '../../../../shared/types.js';
import { TermTooltip } from '../../TermTooltip.js';

const VERDICT_META: Record<
  ClimbingInterferenceVerdict,
  { label: string; cls: string }
> = {
  interferencia: {
    label: 'Interferencia',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  },
  sinergia: {
    label: 'Sinergia',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  neutro: {
    label: 'Neutro',
    cls: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  },
  insuficiente: {
    label: 'Datos insuficientes',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  },
  descriptivo: {
    label: 'Descriptivo',
    cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
};

const MONTH_SHORT_ES = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
] as const;

function formatShortMonth(monthIso: string): string {
  const [y, m] = monthIso.split('-');
  const idx = Number(m) - 1;
  const label = MONTH_SHORT_ES[idx] ?? m;
  return `${label} ${y?.slice(-2) ?? ''}`.trim();
}

function formatDeltaWithUnit(delta: number | null, unit: string): string {
  if (delta === null) return '—';
  const sign = delta > 0 ? `+${delta}` : `${delta}`;
  return unit === '%' ? `${sign}%` : `${sign} ${unit}`;
}

interface MonthlyChartRow extends CoachClimbingMonthPointDTO {
  label: string;
}

function MonthlyTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: MonthlyChartRow }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  const layerLabel =
    row.dataLayer === 'rutas'
      ? 'Detalle por rutas'
      : row.dataLayer === 'telemetria'
        ? 'Solo telemetría (Google Health)'
        : 'Sin sesiones';

  return (
    <div className="rounded-xl bg-zinc-950/95 border border-zinc-700 px-3 py-2 text-[11px] text-zinc-200 shadow-lg space-y-1 tabular-nums">
      <div className="font-semibold text-zinc-100">
        {row.monthIso} · <span className="font-normal text-zinc-400">{layerLabel}</span>
      </div>
      <div>
        Sesiones: <strong>{row.sessions}</strong> ({row.minutes} min)
      </div>
      {row.routes > 0 && (
        <>
          <div>
            Encadenes: <strong>{row.sends}/{row.routes}</strong>
            {row.flashRatePct !== null ? ` · Flash ${row.flashRatePct}%` : ''}
          </div>
          {row.maxSendLabel && (
            <div>
              Grado máx.: <strong className="text-amber-300">{row.maxSendLabel}</strong>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function InterferenceRow({ item }: { item: CoachClimbingInterferenceDTO }) {
  const badge = VERDICT_META[item.verdict];
  const unitSuffix = item.unit === '%' ? '%' : ` ${item.unit}`;

  return (
    <div className="rounded-lg bg-zinc-950/80 border border-zinc-800/80 p-2.5 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-semibold text-zinc-100 truncate">{item.title}</span>
        </div>
        <span
          className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium border shrink-0 ${badge.cls}`}
        >
          {badge.label}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-300 tabular-nums">
        <span>
          {item.withLabel}:{' '}
          <strong className="text-zinc-100">
            {item.withMean !== null ? `${item.withMean}${unitSuffix}` : '—'}
          </strong>{' '}
          <span className="text-zinc-500">(n={item.withN})</span>
        </span>
        <span>
          {item.withoutLabel}:{' '}
          <strong className="text-zinc-100">
            {item.withoutMean !== null ? `${item.withoutMean}${unitSuffix}` : '—'}
          </strong>{' '}
          <span className="text-zinc-500">(n={item.withoutN})</span>
        </span>
        {item.delta !== null && (
          <span className="font-mono text-zinc-200">
            Δ {formatDeltaWithUnit(item.delta, item.unit)}
          </span>
        )}
      </div>

      {item.withN > 0 && (item.within48hN > 0 || item.from48to72hN > 0) && (
        <div className="text-[10px] text-zinc-400 tabular-nums flex flex-wrap gap-x-3">
          <span>
            ≤48 h: {item.within48hMean !== null ? `${item.within48hMean}${unitSuffix}` : '—'} (n=
            {item.within48hN})
          </span>
          <span>
            48–72 h:{' '}
            {item.from48to72hMean !== null ? `${item.from48to72hMean}${unitSuffix}` : '—'} (n=
            {item.from48to72hN})
          </span>
        </div>
      )}

      <p className="text-[10px] text-zinc-400 leading-relaxed">{item.interpretation}</p>
    </div>
  );
}

export function ClimbingAnalyticsCard({ data }: { data: CoachClimbingPeriodSummaryDTO }) {
  const maxPyramidCount = Math.max(
    1,
    ...data.pyramid.map((lvl) => lvl.sends + lvl.attemptedOnly)
  );
  const attemptsTotal =
    data.attempts.flash +
    data.attempts.twoToThree +
    data.attempts.fourPlus +
    data.attempts.projects;

  const monthlyChartData: MonthlyChartRow[] = data.monthly.map((m) => ({
    ...m,
    label: formatShortMonth(m.monthIso),
  }));
  const hasAnyMonthlySessions = monthlyChartData.some((m) => m.sessions > 0);
  const hasAnyMonthlyGrade = monthlyChartData.some((m) => m.maxSendScore !== null);

  const detailedInterference = data.interference.filter((i) => i.layer === 'detallada');
  const proxyInterference = data.interference.filter((i) => i.layer === 'proxy');

  return (
    <div className="rounded-xl bg-amber-500/5 border border-amber-500/25 p-3.5 space-y-4">
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-amber-200">
          Escalada Indoor (Escala Natural Climb)
        </h4>
        <span className="text-[11px] text-zinc-400 tabular-nums">
          {data.sessionsCount} ses. · {data.totalMinutes} min en periodo
        </span>
      </div>

      {/* KPIs principales */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs tabular-nums">
        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2 space-y-0.5">
          <span className="block text-[10px] text-zinc-500">
            <TermTooltip termId="climbing_send_rate">Rutas encadenadas</TermTooltip>
          </span>
          <span className="block font-semibold text-zinc-100">
            {data.completedRoutes}/{data.totalRoutes}
            {data.sendRatePct !== null && (
              <span className="ml-1.5 text-[11px] font-normal text-emerald-300">
                ({data.sendRatePct}%)
              </span>
            )}
          </span>
        </div>

        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2 space-y-0.5">
          <span className="block text-[10px] text-zinc-500">Grado máximo</span>
          <span className="block font-semibold text-amber-300">
            {data.bestGradeLabel ?? '—'}
          </span>
          <span className="block text-[10px] text-zinc-500">
            Previo: {data.prevBestGradeLabel ?? '—'}
          </span>
        </div>

        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2 space-y-0.5">
          <span className="block text-[10px] text-zinc-500">
            <TermTooltip termId="climbing_flash">A vista / Flash</TermTooltip>
          </span>
          <span className="block font-semibold text-emerald-300">
            {data.flashRatePct != null ? `${data.flashRatePct}% (${data.flashCount})` : '—'}
          </span>
          <span className="block text-[10px] text-zinc-500">
            Previo: {data.prevFlashRatePct != null ? `${data.prevFlashRatePct}%` : '—'}
          </span>
        </div>

        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/80 px-2.5 py-2 space-y-0.5">
          <span className="block text-[10px] text-zinc-500">Intentos / encadene</span>
          <span className="block font-semibold text-zinc-100">
            {data.avgAttemptsPerSend != null ? `${data.avgAttemptsPerSend} int.` : '—'}
          </span>
          <span className="block text-[10px] text-zinc-500">PRs rocódromo: {data.prCount}</span>
        </div>
      </div>

      {/* Pirámide + Distribución de intentos */}
      <div className="grid lg:grid-cols-2 gap-3">
        {/* Pirámide de colores Natural Climb */}
        <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h5 className="text-[11px] font-semibold text-zinc-200">
              <TermTooltip termId="climbing_pyramid">Pirámide Natural Climb</TermTooltip>
            </h5>
            <span className="text-[10px] text-zinc-500">Techo arriba · color más difícil</span>
          </div>

          {data.pyramid.length === 0 ? (
            <p className="text-[11px] text-zinc-500">
              Registra rutas con color o grado en el periodo para ver la pirámide.
            </p>
          ) : (
            <div className="space-y-1.5">
              {data.pyramid.map((lvl) => {
                const totalLevel = lvl.sends + lvl.attemptedOnly;
                const widthPct = Math.max(8, Math.round((totalLevel / maxPyramidCount) * 100));
                const sendsPctOfBar =
                  totalLevel > 0 ? Math.round((lvl.sends / totalLevel) * 100) : 0;
                const flashPctOfSends =
                  lvl.sends > 0 ? Math.round((lvl.flashSends / lvl.sends) * 100) : 0;

                return (
                  <div
                    key={lvl.color}
                    className="grid grid-cols-[96px_1fr_auto] items-center gap-2 text-[11px] tabular-nums"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-white/20 shrink-0"
                        style={{ backgroundColor: lvl.hex }}
                      />
                      <span className="text-zinc-200 truncate">{lvl.colorEs}</span>
                    </div>

                    <div className="flex justify-center">
                      <div
                        className="h-4 rounded-md overflow-hidden flex bg-zinc-900 border border-zinc-800/90"
                        style={{ width: `${widthPct}%` }}
                        title={`${lvl.colorEs} (${lvl.gradeRange}): ${lvl.sends} encadenadas (${lvl.flashSends} flash), ${lvl.attemptedOnly} proyecto`}
                      >
                        {lvl.sends > 0 && (
                          <div
                            className="relative h-full shrink-0"
                            style={{
                              width: `${sendsPctOfBar}%`,
                              backgroundColor: lvl.hex,
                            }}
                          >
                            {lvl.flashSends > 0 && (
                              <div
                                className="h-full bg-white/30"
                                style={{ width: `${flashPctOfSends}%` }}
                              />
                            )}
                          </div>
                        )}
                        {lvl.attemptedOnly > 0 && (
                          <div className="h-full flex-1 bg-zinc-700/80" />
                        )}
                      </div>
                    </div>

                    <div className="text-right text-[10px] text-zinc-400 whitespace-nowrap">
                      <strong className="text-zinc-100">{lvl.sends}</strong> enc.
                      {lvl.flashSends > 0 && (
                        <span className="text-emerald-300"> ({lvl.flashSends}⚡)</span>
                      )}
                      {lvl.attemptedOnly > 0 && (
                        <span className="text-zinc-500"> · {lvl.attemptedOnly}p</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Distribución de intentos (Flash vs varios pegues) */}
        <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h5 className="text-[11px] font-semibold text-zinc-200">
              Pegues por ruta (Flash vs. trabajadas)
            </h5>
            <span className="text-[10px] text-zinc-500 tabular-nums">
              {attemptsTotal} rutas
            </span>
          </div>

          {attemptsTotal === 0 ? (
            <p className="text-[11px] text-zinc-500">
              Sin rutas registradas en el periodo para desglosar intentos.
            </p>
          ) : (
            <div className="space-y-2.5">
              <div className="h-4 w-full rounded-md overflow-hidden flex bg-zinc-900 border border-zinc-800">
                {data.attempts.flash > 0 && (
                  <div
                    className="h-full bg-emerald-400"
                    style={{ width: `${(data.attempts.flash / attemptsTotal) * 100}%` }}
                  />
                )}
                {data.attempts.twoToThree > 0 && (
                  <div
                    className="h-full bg-sky-400"
                    style={{ width: `${(data.attempts.twoToThree / attemptsTotal) * 100}%` }}
                  />
                )}
                {data.attempts.fourPlus > 0 && (
                  <div
                    className="h-full bg-amber-400"
                    style={{ width: `${(data.attempts.fourPlus / attemptsTotal) * 100}%` }}
                  />
                )}
                {data.attempts.projects > 0 && (
                  <div
                    className="h-full bg-zinc-600"
                    style={{ width: `${(data.attempts.projects / attemptsTotal) * 100}%` }}
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[11px] tabular-nums">
                <div className="flex items-center justify-between rounded bg-zinc-900/70 px-2 py-1">
                  <span className="flex items-center gap-1.5 text-zinc-300">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    Flash (1 int.)
                  </span>
                  <strong className="text-zinc-100">{data.attempts.flash}</strong>
                </div>
                <div className="flex items-center justify-between rounded bg-zinc-900/70 px-2 py-1">
                  <span className="flex items-center gap-1.5 text-zinc-300">
                    <span className="w-2 h-2 rounded-full bg-sky-400" />
                    2–3 pegues
                  </span>
                  <strong className="text-zinc-100">{data.attempts.twoToThree}</strong>
                </div>
                <div className="flex items-center justify-between rounded bg-zinc-900/70 px-2 py-1">
                  <span className="flex items-center gap-1.5 text-zinc-300">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    4+ pegues
                  </span>
                  <strong className="text-zinc-100">{data.attempts.fourPlus}</strong>
                </div>
                <div className="flex items-center justify-between rounded bg-zinc-900/70 px-2 py-1">
                  <span className="flex items-center gap-1.5 text-zinc-300">
                    <span className="w-2 h-2 rounded-full bg-zinc-600" />
                    Proyecto
                  </span>
                  <strong className="text-zinc-100">{data.attempts.projects}</strong>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Evolución mensual (12 meses rodantes) */}
      <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h5 className="text-[11px] font-semibold text-zinc-200">
            Evolución mensual ({data.windows.monthlyMonths} meses)
          </h5>
          <div className="flex flex-wrap items-center gap-3 text-[10px] text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-sm bg-emerald-500" />
              Con rutas
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-sm bg-zinc-600" />
              Solo telemetría
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-0.5 bg-amber-400" />
              Grado máx.
            </span>
          </div>
        </div>

        {!hasAnyMonthlySessions ? (
          <p className="text-[11px] text-zinc-500">
            Sin sesiones de escalada registradas en los últimos {data.windows.monthlyMonths} meses.
          </p>
        ) : (
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={monthlyChartData} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#a1a1aa', fontSize: 10 }}
                  axisLine={{ stroke: '#3f3f46' }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="left"
                  allowDecimals={false}
                  tick={{ fill: '#a1a1aa', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                {hasAnyMonthlyGrade && (
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    domain={['dataMin - 5', 'dataMax + 5']}
                    tickFormatter={(v) => formatApproxGradeFromScore(Number(v))}
                    tick={{ fill: '#fbbf24', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    width={36}
                  />
                )}
                <Tooltip content={<MonthlyTooltip />} />
                <Bar yAxisId="left" dataKey="sessions" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                  {monthlyChartData.map((entry) => (
                    <Cell
                      key={entry.monthIso}
                      fill={
                        entry.dataLayer === 'rutas'
                          ? '#10b981'
                          : entry.dataLayer === 'telemetria'
                            ? '#52525b'
                            : 'transparent'
                      }
                    />
                  ))}
                </Bar>
                {hasAnyMonthlyGrade && (
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="maxSendScore"
                    stroke="#fbbf24"
                    strokeWidth={2}
                    dot={{ r: 3, fill: '#fbbf24' }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Cruce escalada <-> fuerza (48-72h) */}
      {data.interference.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 className="text-[11px] font-semibold text-zinc-200">
              <TermTooltip termId="climbing_interference">
                Cruce de fatiga escalada ↔ fuerza (48–72 h)
              </TermTooltip>
            </h5>
            <span className="text-[10px] text-zinc-500 tabular-nums">
              Ventana {data.windows.interferenceDays}d
            </span>
          </div>

          {detailedInterference.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10px] uppercase tracking-wide text-zinc-500 font-medium">
                Métricas detalladas (rutas y series manuales)
              </p>
              <div className="grid md:grid-cols-2 gap-2">
                {detailedInterference.map((item) => (
                  <InterferenceRow key={item.id} item={item} />
                ))}
              </div>
            </div>
          )}

          {proxyInterference.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10px] uppercase tracking-wide text-zinc-500 font-medium">
                Proxies históricos (Google Health · descriptivo)
              </p>
              <div className="grid md:grid-cols-2 gap-2">
                {proxyInterference.map((item) => (
                  <InterferenceRow key={item.id} item={item} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
