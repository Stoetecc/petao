import { formatNumber } from '../../lib/format.js';
import { useQuery } from '@tanstack/react-query';
import { Dumbbell, Flame, Mountain, TrendingDown, TrendingUp } from 'lucide-react';
import type { BodyRelativeLiftDTO, BodyTelemetryDTO, SettingsDTO } from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { TermTooltip } from '../TermTooltip.js';
import { t, useI18n } from '../../i18n/index.js';

function driverBadge(driver: BodyRelativeLiftDTO['driver']): { label: string; cls: string } {
  switch (driver) {
    case 'both':
      return { label: t('body.rel.driver.both'), cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
    case 'strength_up':
      return { label: t('body.rel.driver.strength_up'), cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' };
    case 'weight_down':
      return { label: t('body.rel.driver.weight_down'), cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' };
    case 'regressing':
      return { label: t('body.rel.driver.regressing'), cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
    default:
      return { label: t('body.rel.driver.stable'), cls: 'bg-zinc-800 text-zinc-400 border-zinc-700' };
  }
}

export function BodyRelativeStrengthAndEnergyPanel({
  telemetry,
}: {
  telemetry: BodyTelemetryDTO;
}) {
  useI18n();
  const settingsQ = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsDTO>('/api/settings'),
    staleTime: 60_000,
  });
  const healthModuleEnabled = settingsQ.data?.healthModuleEnabled ?? true;
  const { relativePerformance: rp, energyFlux28d: ef } = telemetry;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Relative Strength & Climbing Cross-Analysis */}
      <section
        className={`${
          healthModuleEnabled ? 'lg:col-span-7' : 'lg:col-span-12'
        } rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3`}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Dumbbell className="w-4 h-4 text-cyan-400" />
              <span>
                <TermTooltip termId="relative_strength">{t('body.rel.title')}</TermTooltip>{t('body.rel.titleRest')}
              </span>
            </h2>
            <p className="text-xs text-zinc-500">
              {t('body.rel.subtitle')}
            </p>
          </div>
        </div>

        {rp.lifts.length === 0 ? (
          <p className="text-xs text-zinc-500 py-4">
            {t('body.rel.empty')}
          </p>
        ) : (
          <div className="space-y-2 tabular-nums">
            {rp.lifts.map((lift) => {
              const badge = driverBadge(lift.driver);
              return (
                <div
                  key={`${lift.exerciseId}-${lift.equipment ?? 'none'}`}
                  className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-zinc-100 truncate">{lift.name}</div>
                    <div className="text-[11px] text-zinc-500">
                      <TermTooltip termId="e1rm">e1RM</TermTooltip>: {lift.latestE1RmKg} kg
                      {lift.equipment === 'dumbbell' && (
                        <span className="ml-1.5 text-zinc-400">{t('body.rel.dumbbells')}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className={`px-2 py-0.5 rounded border text-[10px] ${badge.cls}`}>
                      {badge.label}
                    </span>
                    <div className="text-right">
                      <div className="font-bold text-cyan-300 text-sm">
                        {lift.relativeRatioBw.toFixed(2)}{t('body.rel.bwUnit')}
                      </div>
                      {lift.deltaRatio90d !== null && (
                        <div
                          className={`text-[10px] inline-flex items-center gap-0.5 ${
                            lift.deltaRatio90d > 0
                              ? 'text-emerald-400'
                              : lift.deltaRatio90d < 0
                                ? 'text-rose-400'
                                : 'text-zinc-500'
                          }`}
                        >
                          {lift.deltaRatio90d > 0 ? (
                            <TrendingUp className="w-3 h-3" />
                          ) : lift.deltaRatio90d < 0 ? (
                            <TrendingDown className="w-3 h-3" />
                          ) : null}
                          <span>
                            {lift.deltaRatio90d > 0 ? `+${lift.deltaRatio90d}` : lift.deltaRatio90d}× (90d)
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {rp.climbing && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
            <div className="flex items-center gap-2">
              <Mountain className="w-4 h-4 text-amber-400 shrink-0" />
              <div>
                <div className="font-semibold text-amber-200">
                  {t('body.rel.climbingTitle', { n: rp.climbing.sessions90d })}
                </div>
                <div className="text-[11px] text-amber-200/80">
                  {t('body.rel.climbingTop', { g: rp.climbing.bestGradeLabel ?? '—' })}
                  <TermTooltip termId="climbing_flash">{t('body.rel.consolidated')}</TermTooltip>:{' '}
                  {rp.climbing.consolidatedGradeLabel ?? '—'}
                </div>
              </div>
            </div>
            {rp.climbing.weightAtBestSendKg !== null && (
              <div className="text-right text-[11px] text-amber-200/90">
                {t('body.rel.weightAtBest', { kg: rp.climbing.weightAtBestSendKg })}
                {rp.climbing.weightDeltaVsBestSendKg !== null && (
                  <div className="text-[10px] text-amber-300/75">
                    {t('body.rel.todayVsThen', {
                      d: rp.climbing.weightDeltaVsBestSendKg > 0
                        ? `+${rp.climbing.weightDeltaVsBestSendKg}`
                        : rp.climbing.weightDeltaVsBestSendKg,
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Empirical Energy Flux (28d) */}
      {healthModuleEnabled && (
        <section className="lg:col-span-5 rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-3 flex flex-col justify-between">
        <div className="space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Flame className="w-4 h-4 text-amber-400" />
              <span>
                <TermTooltip termId="energy_flux">{t('body.energy.title')}</TermTooltip> (28d)
              </span>
            </h2>
            <p className="text-xs text-zinc-500">
              {t('body.energy.subtitlePre')}<TermTooltip termId="bmr">{t('body.profile.bmr')}</TermTooltip>{t('body.energy.subtitleMid')}
              <TermTooltip termId="ema">EMA</TermTooltip>{t('body.energy.subtitleEnd')}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 tabular-nums">
            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3">
              <div className="text-[11px] text-zinc-400">
                <TermTooltip termId="bmr">{t('body.profile.bmr')}</TermTooltip> {t('body.energy.basal')}
              </div>
              <div className="text-lg font-bold text-zinc-100 mt-0.5">
                {ef.bmrKcal !== null ? `${formatNumber(ef.bmrKcal)} kcal` : '—'}
              </div>
              <div className="text-[10px] text-zinc-500">
                <TermTooltip termId="pal">{t('body.energy.palFactor')}</TermTooltip>:{' '}
                {ef.palRatio !== null ? `${ef.palRatio}×` : '—'}
              </div>
            </div>

            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3">
              <div className="text-[11px] text-zinc-400">{t('body.energy.watchBurn')}</div>
              <div className="text-lg font-bold text-amber-300 mt-0.5">
                {ef.avgWatchTotalKcal !== null
                  ? `~${formatNumber(ef.avgWatchTotalKcal)} kcal`
                  : '—'}
              </div>
              {ef.watchTotalKcalRange && (
                <div className="text-[10px] text-amber-200/75">
                  {t('body.energy.watchRange', {
                    pct: ef.watchUncertaintyPct,
                    min: formatNumber(ef.watchTotalKcalRange[0]),
                    max: formatNumber(ef.watchTotalKcalRange[1]),
                  })}
                </div>
              )}
              <div className="text-[10px] text-zinc-500">
                {t('body.energy.activePrefix')} {ef.avgWatchActiveKcal !== null ? `${ef.avgWatchActiveKcal} kcal` : '—'} ·{' '}
                {ef.avgSteps !== null ? `${formatNumber(ef.avgSteps)} ${t('body.energy.stepsSuffix')}` : '—'}
              </div>
            </div>

            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3">
              <div className="text-[11px] text-zinc-400">
                <TermTooltip termId="energy_flux">{t('body.energy.balanceTitle')}</TermTooltip>
              </div>
              <div
                className={`text-lg font-bold mt-0.5 ${
                  ef.implicitDailyBalanceKcal === null
                    ? 'text-zinc-400'
                    : ef.implicitDailyBalanceKcal < -100
                      ? 'text-emerald-300'
                      : ef.implicitDailyBalanceKcal > 100
                        ? 'text-cyan-300'
                        : 'text-zinc-100'
                }`}
              >
                {ef.implicitDailyBalanceKcal !== null
                  ? `${ef.implicitDailyBalanceKcal > 0 ? `+${ef.implicitDailyBalanceKcal}` : ef.implicitDailyBalanceKcal} kcal/d`
                  : '—'}
              </div>
              <div className="text-[10px] text-zinc-500">{t('body.energy.balanceSub')}</div>
            </div>

            <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3">
              <div className="text-[11px] text-zinc-400">
                <TermTooltip termId="energy_flux">{t('body.energy.inferredTitle')}</TermTooltip>
              </div>
              <div className="text-base sm:text-lg font-bold text-zinc-100 mt-0.5 leading-tight">
                {ef.inferredIntakeRange !== null
                  ? `${formatNumber(ef.inferredIntakeRange[0])}–${formatNumber(ef.inferredIntakeRange[1])} kcal`
                  : ef.inferredIntakeKcal !== null
                    ? `~${formatNumber(ef.inferredIntakeKcal)} kcal`
                    : '—'}
              </div>
              <div className="text-[10px] text-zinc-500">
                {ef.inferredIntakeKcal !== null
                  ? t('body.energy.inferredSub', {
                      mid: formatNumber(ef.inferredIntakeKcal),
                      n: ef.totalKcalCoverageDays,
                    })
                  : ef.totalKcalCoverageDays < 7
                    ? t('body.energy.inferredNeedMore', { n: ef.totalKcalCoverageDays })
                    : t('body.energy.inferredNeedWeight')}
              </div>
            </div>
          </div>
        </div>

        <p className="text-[11px] text-zinc-500 leading-relaxed pt-2 border-t border-zinc-800/80">
          {t('body.energy.disclaimer', { pct: ef.watchUncertaintyPct })}
        </p>
        </section>
      )}
    </div>
  );
}
