import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { useI18n } from '../../../i18n/index.js';
import { ACTIVITY_META, HeatmapGrid, type HeatmapCell } from '../../HeatmapGrid.js';

interface AnnualHeatmapSectionProps {
  selectedYear: number | null;
  availableYears: number[];
  heatmap365: HeatmapCell[];
  onChangeHeatmapYear: (year: number | null) => void;
}

export function AnnualHeatmapSection({
  selectedYear,
  availableYears,
  heatmap365,
  onChangeHeatmapYear,
}: AnnualHeatmapSectionProps) {
  const { t } = useI18n();
  const wrappedYear = selectedYear ?? availableYears[0] ?? new Date().getFullYear();

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            {t('sessions.consistencyTitle')}
          </h2>
          <p className="text-xs text-zinc-500">{t('sessions.consistencySubtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeHeatmapYear(null)}
              className={`min-h-9 px-3 py-1 rounded-lg text-xs cursor-pointer ${
                selectedYear === null
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              365d
            </button>
            {availableYears.map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => onChangeHeatmapYear(yr)}
                className={`min-h-9 px-3 py-1 rounded-lg text-xs tabular-nums cursor-pointer ${
                  selectedYear === yr
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {yr}
              </button>
            ))}
          </div>
          <Link
            to={`/wrapped/${wrappedYear}`}
            className="inline-flex items-center gap-1.5 min-h-9 px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-xs font-medium transition-colors"
            title={t('sessions.wrappedYearLinkTitle', { year: wrappedYear })}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span>{t('sessions.wrappedYearLink', { year: wrappedYear })}</span>
          </Link>
        </div>
      </div>
      <HeatmapGrid
        cells={heatmap365}
        accent="rose"
        unitLabel={t('sessions.heatmapUnit')}
        colorMode="activity"
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-[11px] text-zinc-400">
        {(['indoor_climbing', 'strength', 'walking', 'other'] as const).map((kind) => {
          const meta = ACTIVITY_META[kind];
          return (
            <span key={kind} className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-sm"
                style={{ backgroundColor: meta.solidHex }}
              />
              <span>{t(`heatmap.activity.${kind}` as Parameters<typeof t>[0])}</span>
            </span>
          );
        })}
        <span className="text-zinc-400">{t('sessions.multiActivityHint')}</span>
      </div>
    </section>
  );
}
