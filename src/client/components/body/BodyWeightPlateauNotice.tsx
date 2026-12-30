import { useEffect, useState } from 'react';
import { Minus, X } from 'lucide-react';
import type { BodyTelemetryDTO, BodyWeightPlateauDTO } from '../../../shared/types.js';
import { formatDateIso, formatNumber } from '../../lib/format.js';
import { useI18n } from '../../i18n/index.js';

const DISMISSED_PLATEAU_KEY = 'petao:dismissed-weight-plateau';

function readDismissedAnchor(): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(DISMISSED_PLATEAU_KEY) : null;
  } catch {
    return null;
  }
}

export function BodyWeightPlateauNotice({
  plateau,
  energyFlux28d,
}: {
  plateau: BodyWeightPlateauDTO | null | undefined;
  energyFlux28d: BodyTelemetryDTO['energyFlux28d'];
}) {
  const { t } = useI18n();
  const [dismissedAnchor, setDismissedAnchor] = useState<string | null>(readDismissedAnchor);

  useEffect(() => {
    setDismissedAnchor(readDismissedAnchor());
  }, [plateau?.anchorStartIso]);

  if (!plateau || dismissedAnchor === plateau.anchorStartIso) {
    return null;
  }

  const handleDismiss = () => {
    try {
      window.localStorage.setItem(DISMISSED_PLATEAU_KEY, plateau.anchorStartIso);
    } catch {
      // ignore storage errors
    }
    setDismissedAnchor(plateau.anchorStartIso);
  };

  const goalLabel =
    plateau.goalDirection === 'loss' ? t('body.plateau.goalLoss') : t('body.plateau.goalGain');

  return (
    <section
      role="status"
      className="rounded-2xl bg-zinc-900/80 border border-cyan-500/30 p-4 flex items-start justify-between gap-3"
    >
      <div className="space-y-1.5 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
            <Minus className="w-3.5 h-3.5 shrink-0" />
            <span>{t('body.plateau.title', { days: plateau.durationDays })}</span>
          </span>
          <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-zinc-950 border border-zinc-800 text-zinc-400 tabular-nums">
            ±{plateau.bandSpanKg.toFixed(2)} kg ({plateau.bandSpanPctBw.toFixed(2)}%)
          </span>
        </div>

        <p className="text-xs text-zinc-300 leading-relaxed">
          {t('body.plateau.body', {
            goal: goalLabel,
            start: formatDateIso(plateau.anchorStartIso),
            count: plateau.weighInsCount,
            rate: `${plateau.weeklyRateKg >= 0 ? '+' : ''}${plateau.weeklyRateKg.toFixed(2)} ${t('body.weight.rateUnit')}`,
          })}
        </p>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400 tabular-nums">
          {energyFlux28d.avgSteps != null && (
            <span>
              {t('body.plateau.avgSteps', {
                steps: formatNumber(energyFlux28d.avgSteps),
              })}
            </span>
          )}
          {energyFlux28d.inferredIntakeRange != null && (
            <span>
              {t('body.plateau.energyContext', {
                min: formatNumber(energyFlux28d.inferredIntakeRange[0]),
                max: formatNumber(energyFlux28d.inferredIntakeRange[1]),
                pct: energyFlux28d.watchUncertaintyPct,
              })}
            </span>
          )}
        </div>

        <p className="text-[11px] text-zinc-500 leading-relaxed">
          {t('body.plateau.hint')}
        </p>
      </div>

      <button
        type="button"
        onClick={handleDismiss}
        title={t('body.plateau.dismiss')}
        aria-label={t('body.plateau.dismiss')}
        className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/80 shrink-0 cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </section>
  );
}
