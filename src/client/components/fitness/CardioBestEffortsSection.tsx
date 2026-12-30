import { Award, TrendingDown, TrendingUp } from 'lucide-react';
import type {
  CardioAerobicEfficiencyTrendDTO,
  CardioBestEffortDTO,
} from '../../../shared/types.js';
import { formatPace } from '../../lib/fitness-constants.js';
import { formatDateIso } from '../../lib/format.js';
import { useI18n } from '../../i18n/index.js';
import { getCardioBestEffortLabel, getCardioSubtypeLabel } from '../../i18n/domain-labels.js';

function formatEffortDuration(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function CardioBestEffortsSection({
  bestEfforts,
  aerobicEfficiencyTrend,
  onSelectWorkout,
}: {
  bestEfforts: ReadonlyArray<CardioBestEffortDTO>;
  aerobicEfficiencyTrend: CardioAerobicEfficiencyTrendDTO | null;
  onSelectWorkout: (workoutId: number) => void;
}) {
  const { t, locale } = useI18n();

  if (bestEfforts.length === 0 && !aerobicEfficiencyTrend) {
    return null;
  }

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {aerobicEfficiencyTrend && (
        <div
          className={`rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-2.5 ${
            bestEfforts.length > 0 ? 'lg:col-span-4' : 'lg:col-span-12'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {t('routes.efficiencyTrendTitle')}
            </h2>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-300 border border-teal-500/25">
              {getCardioSubtypeLabel(aerobicEfficiencyTrend.subtype, locale)}
            </span>
          </div>

          <div className="flex items-baseline gap-2.5 tabular-nums">
            <span className="text-2xl font-bold text-zinc-100">
              {aerobicEfficiencyTrend.recentMetersPerBeat.toFixed(2)}
            </span>
            <span className="text-xs text-zinc-400">{t('telemetry.metersPerBeatUnit')}</span>
            {aerobicEfficiencyTrend.deltaPct != null && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full border ${
                  aerobicEfficiencyTrend.deltaPct > 0
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                    : aerobicEfficiencyTrend.deltaPct < 0
                      ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                      : 'bg-zinc-800 border-zinc-700 text-zinc-300'
                }`}
              >
                {aerobicEfficiencyTrend.deltaPct > 0 ? (
                  <TrendingUp className="w-3 h-3" />
                ) : aerobicEfficiencyTrend.deltaPct < 0 ? (
                  <TrendingDown className="w-3 h-3" />
                ) : null}
                <span>
                  {aerobicEfficiencyTrend.deltaPct > 0 ? '+' : ''}
                  {aerobicEfficiencyTrend.deltaPct}%
                </span>
              </span>
            )}
          </div>

          <p className="text-[11px] text-zinc-400 leading-relaxed tabular-nums">
            {t('routes.efficiencyTrendHint', {
              early: aerobicEfficiencyTrend.earlyMetersPerBeat.toFixed(2),
              recent: aerobicEfficiencyTrend.recentMetersPerBeat.toFixed(2),
              count: aerobicEfficiencyTrend.qualifyingSessionsCount,
            })}
          </p>
        </div>
      )}

      {bestEfforts.length > 0 && (
        <div
          className={`rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-2.5 ${
            aerobicEfficiencyTrend ? 'lg:col-span-8' : 'lg:col-span-12'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('routes.bestEffortsTitle')}</span>
            </h2>
            <span className="text-[10px] text-zinc-500">
              {t('routes.bestEffortsSubtitle')}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {bestEfforts.map((ef) => (
              <button
                key={ef.distanceId}
                type="button"
                onClick={() => onSelectWorkout(ef.workoutId)}
                className={`text-left rounded-xl border px-3 py-2.5 space-y-1 transition-colors cursor-pointer hover:border-teal-500/50 ${
                  ef.inCurrentWindow
                    ? 'bg-teal-500/10 border-teal-500/35'
                    : 'bg-zinc-950/75 border-zinc-800/80'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold text-teal-300">
                    {getCardioBestEffortLabel(ef.distanceId, locale)}
                  </span>
                  {ef.inCurrentWindow && (
                    <span className="w-1.5 h-1.5 rounded-full bg-teal-400 shrink-0" />
                  )}
                </div>
                <p className="text-sm font-bold text-zinc-100 tabular-nums leading-tight">
                  {formatEffortDuration(ef.durationSec)}
                </p>
                <p className="text-[10px] text-zinc-400 tabular-nums truncate">
                  {formatPace(ef.paceSecPerKm)}
                  {ef.avgHrBpm != null ? ` · ${ef.avgHrBpm} bpm` : ''}
                </p>
                <p className="text-[10px] text-zinc-500 tabular-nums truncate">
                  {formatDateIso(ef.dateIso)}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
