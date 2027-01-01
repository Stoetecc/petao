import { useMemo, useState } from 'react';
import { CalendarDays, Flame, Zap } from 'lucide-react';
import { useI18n } from '../../i18n/index.js';

export interface WrappedCheckinCalendarEntry {
  dateIso: string;
  energyScore: number | null;
  stressScore: number | null;
}

const ENERGY_COLORS: Record<number, string> = {
  1: '#ef4444',
  2: '#f97316',
  3: '#eab308',
  4: '#34d399',
  5: '#10b981',
};

const STRESS_COLORS: Record<number, string> = {
  1: '#2dd4bf',
  2: '#38bdf8',
  3: '#eab308',
  4: '#f97316',
  5: '#ef4444',
};

interface CalendarCell {
  dateIso: string | null;
  energyScore: number | null;
  stressScore: number | null;
}

function buildYearGrid(
  year: number,
  entryMap: ReadonlyMap<string, WrappedCheckinCalendarEntry>
): { weeks: CalendarCell[][]; monthCols: Array<{ col: number; month: number }> } {
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year, 11, 31));
  // Lunes = 0 .. Domingo = 6
  const startOffset = (start.getUTCDay() + 6) % 7;

  const weeks: CalendarCell[][] = [];
  let currentWeek: CalendarCell[] = Array.from({ length: startOffset }, () => ({
    dateIso: null,
    energyScore: null,
    stressScore: null,
  }));

  const monthCols: Array<{ col: number; month: number }> = [];
  const seenMonths = new Set<number>();

  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const dateIso = `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (!seenMonths.has(m)) {
      seenMonths.add(m);
      monthCols.push({ col: weeks.length, month: m });
    }
    const found = entryMap.get(dateIso);
    currentWeek.push({
      dateIso,
      energyScore: found?.energyScore ?? null,
      stressScore: found?.stressScore ?? null,
    });
    if (currentWeek.length === 7) {
      weeks.push(currentWeek);
      currentWeek = [];
    }
  }
  if (currentWeek.length > 0) {
    while (currentWeek.length < 7) {
      currentWeek.push({ dateIso: null, energyScore: null, stressScore: null });
    }
    weeks.push(currentWeek);
  }
  return { weeks, monthCols };
}

export function WrappedCheckinCalendar({
  year,
  entries,
  avgEnergy,
  avgStress,
  compact = false,
}: {
  year: number;
  entries: WrappedCheckinCalendarEntry[];
  avgEnergy?: number | null;
  avgStress?: number | null;
  compact?: boolean;
}) {
  const { t, locale } = useI18n();
  const hasEnergy = entries.some((e) => e.energyScore != null);
  const hasStress = entries.some((e) => e.stressScore != null);
  const [metric, setMetric] = useState<'energy' | 'stress'>(hasEnergy ? 'energy' : 'stress');
  const [selected, setSelected] = useState<WrappedCheckinCalendarEntry | null>(null);

  const entryMap = useMemo(() => {
    const m = new Map<string, WrappedCheckinCalendarEntry>();
    for (const e of entries) m.set(e.dateIso, e);
    return m;
  }, [entries]);

  const { weeks, monthCols } = useMemo(() => buildYearGrid(year, entryMap), [year, entryMap]);

  const monthShorts = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-ES', {
      month: 'short',
      timeZone: 'UTC',
    });
    return Array.from({ length: 12 }, (_, i) =>
      fmt.format(new Date(Date.UTC(year, i, 1))).replace('.', '').slice(0, 1).toUpperCase()
    );
  }, [locale, year]);

  const stats = useMemo(() => {
    let logged = 0;
    let highCount = 0;
    for (const e of entries) {
      const val = metric === 'energy' ? e.energyScore : e.stressScore;
      if (val != null) {
        logged += 1;
        if (val >= 4) highCount += 1;
      }
    }
    return { logged, highCount };
  }, [entries, metric]);

  const palette = metric === 'energy' ? ENERGY_COLORS : STRESS_COLORS;
  const avgVal = metric === 'energy' ? avgEnergy : avgStress;

  return (
    <div
      className="space-y-3.5"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {!compact && (
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-xs font-semibold">
            <CalendarDays className="w-3.5 h-3.5" />
            <span>{t('wrapped.calendar.badge')}</span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-white">
            {t('wrapped.calendar.title', { year })}
          </h2>
        </div>
      )}

      {/* Conmutador Energía / Estrés */}
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-zinc-900/90 border border-zinc-800">
        <button
          type="button"
          disabled={!hasEnergy}
          onClick={(e) => {
            e.stopPropagation();
            setMetric('energy');
          }}
          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
            metric === 'energy'
              ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          <span>{t('wrapped.calendar.energyTab')}</span>
        </button>
        <button
          type="button"
          disabled={!hasStress}
          onClick={(e) => {
            e.stopPropagation();
            setMetric('stress');
          }}
          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
            metric === 'stress'
              ? 'bg-orange-500/20 text-orange-200 border border-orange-400/40'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Flame className="w-3.5 h-3.5" />
          <span>{t('wrapped.calendar.stressTab')}</span>
        </button>
      </div>

      {/* Mini KPIs de la métrica activa */}
      <div className="grid grid-cols-2 gap-2.5 tabular-nums">
        <div className="rounded-xl bg-zinc-900/80 border border-zinc-800 px-3 py-2">
          <p className="text-[10px] text-zinc-400">
            {metric === 'energy' ? t('wrapped.calendar.avgEnergy') : t('wrapped.calendar.avgStress')}
          </p>
          <p
            className={`text-lg font-extrabold ${
              metric === 'energy' ? 'text-emerald-300' : 'text-orange-300'
            }`}
          >
            {avgVal != null ? `${avgVal} / 5` : '—'}
          </p>
        </div>
        <div className="rounded-xl bg-zinc-900/80 border border-zinc-800 px-3 py-2">
          <p className="text-[10px] text-zinc-400">
            {metric === 'energy'
              ? t('wrapped.calendar.highEnergyDays')
              : t('wrapped.calendar.highStressDays')}
          </p>
          <p className="text-lg font-extrabold text-white">
            {stats.highCount}{' '}
            <span className="text-xs font-medium text-zinc-400">/ {stats.logged}</span>
          </p>
        </div>
      </div>

      {/* Matriz anual 53x7 */}
      <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-3 space-y-2">
        <div className="overflow-x-auto pb-1">
          <div className="min-w-[290px]">
            {/* Etiquetas de meses */}
            <div className="relative h-3.5 mb-1 text-[9px] text-zinc-500">
              {monthCols.map(({ col, month }) => (
                <span
                  key={month}
                  className="absolute top-0"
                  style={{ left: `${(col / Math.max(1, weeks.length)) * 100}%` }}
                >
                  {monthShorts[month - 1]}
                </span>
              ))}
            </div>
            {/* Cuadrícula de semanas */}
            <div
              className="grid gap-[2px]"
              style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}
            >
              {weeks.map((wk, wi) => (
                <div key={wi} className="grid grid-rows-7 gap-[2px]">
                  {wk.map((cell, di) => {
                    if (!cell.dateIso) {
                      return <span key={di} className="aspect-square rounded-[2px]" />;
                    }
                    const val = metric === 'energy' ? cell.energyScore : cell.stressScore;
                    const bg = val != null ? palette[Math.max(1, Math.min(5, Math.round(val)))] : '#27272a';
                    const isSel = selected?.dateIso === cell.dateIso;
                    return (
                      <button
                        key={cell.dateIso}
                        type="button"
                        aria-label={`${cell.dateIso}: ${val != null ? `${val}/5` : '—'}`}
                        title={`${cell.dateIso}${val != null ? ` · ${val}/5` : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (cell.energyScore != null || cell.stressScore != null) {
                            setSelected({
                              dateIso: cell.dateIso!,
                              energyScore: cell.energyScore,
                              stressScore: cell.stressScore,
                            });
                          }
                        }}
                        className={`aspect-square w-full rounded-[2px] cursor-pointer transition-transform ${
                          isSel ? 'ring-1 ring-white scale-125 z-10' : ''
                        }`}
                        style={{ backgroundColor: bg }}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Leyenda 1..5 */}
        <div className="flex items-center justify-between text-[10px] text-zinc-400 pt-0.5">
          <span>
            {metric === 'energy' ? t('wrapped.calendar.lowLabel') : t('wrapped.calendar.calmLabel')}
          </span>
          <div className="flex items-center gap-1">
            {[1, 2, 3, 4, 5].map((lvl) => (
              <span
                key={lvl}
                className="w-2.5 h-2.5 rounded-[2px]"
                style={{ backgroundColor: palette[lvl] }}
                title={`${lvl}/5`}
              />
            ))}
          </div>
          <span>
            {metric === 'energy' ? t('wrapped.calendar.peakLabel') : t('wrapped.calendar.highLabel')}
          </span>
        </div>
      </div>

      {/* Día seleccionado al tocar una casilla */}
      {selected ? (
        <div className="rounded-xl bg-zinc-900/90 border border-zinc-700 px-3 py-2 text-xs flex items-center justify-between gap-2 tabular-nums">
          <span className="font-semibold text-white">{selected.dateIso}</span>
          <span className="text-zinc-300">
            {t('wrapped.calendar.energyTab')}:{' '}
            <strong className="text-emerald-300">
              {selected.energyScore != null ? `${selected.energyScore}/5` : '—'}
            </strong>{' '}
            · {t('wrapped.calendar.stressTab')}:{' '}
            <strong className="text-orange-300">
              {selected.stressScore != null ? `${selected.stressScore}/5` : '—'}
            </strong>
          </span>
        </div>
      ) : (
        <p className="text-[11px] text-zinc-500 text-center">{t('wrapped.calendar.tapHint')}</p>
      )}
    </div>
  );
}
