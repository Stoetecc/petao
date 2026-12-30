import { ChevronRight } from 'lucide-react';
import type { CoachAnalyticsResponseDTO, CoachPeriod, CoachSignalDTO } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import {
  formatShortDayEs,
  formatShortMonthEs,
  formatShortWeekEs,
  getIsoWeekNumber,
  getReadinessTone,
} from './period-utils.js';

interface CoachTemporalContextBarProps {
  period: CoachPeriod;
  anchorDate: string;
  monthStart: string;
  weekStart: string;
  monthAnalytics?: CoachAnalyticsResponseDTO;
  weekAnalytics?: CoachAnalyticsResponseDTO;
  dayAnalytics?: CoachAnalyticsResponseDTO;
  onSelectPeriod: (period: CoachPeriod) => void;
}

const READINESS_TEXT_COLOR: Record<ReturnType<typeof getReadinessTone>, string> = {
  alta: 'text-emerald-400',
  normal: 'text-sky-400',
  baja: 'text-rose-400',
  sin_datos: 'text-zinc-500',
};

function summarizeSignals(signals: CoachSignalDTO[]) {
  let alerts = 0;
  let warnings = 0;
  let positives = 0;
  for (const s of signals) {
    if (s.severity === 'alert') alerts++;
    else if (s.severity === 'warning') warnings++;
    else if (s.severity === 'positive') positives++;
  }
  const topSignal =
    signals.find((s) => s.severity === 'alert') ??
    signals.find((s) => s.severity === 'warning') ??
    signals[0] ??
    null;

  return { alerts, warnings, positives, topSignal };
}

function buildChipTooltip(
  levelLabel: string,
  dateLabel: string,
  analytics: CoachAnalyticsResponseDTO | undefined,
  topSignal: CoachSignalDTO | null,
  noReadinessLabel: string
): string {
  if (!analytics) return `${levelLabel} · ${dateLabel}`;
  const scoreTxt =
    analytics.readiness.score != null ? `Readiness ${analytics.readiness.score}` : noReadinessLabel;
  if (topSignal) {
    return `${levelLabel} (${dateLabel}) · ${scoreTxt}\n${topSignal.title}: ${topSignal.summary}`;
  }
  return `${levelLabel} (${dateLabel}) · ${scoreTxt}\n${analytics.presets.assimilation.statusSummary}`;
}

export function CoachTemporalContextBar({
  period,
  anchorDate,
  monthStart,
  weekStart,
  monthAnalytics,
  weekAnalytics,
  dayAnalytics,
  onSelectPeriod,
}: CoachTemporalContextBarProps) {
  const { t, locale } = useI18n();
  const validMonth = monthAnalytics?.rangeStart === monthStart ? monthAnalytics : undefined;
  const validWeek = weekAnalytics?.rangeStart === weekStart ? weekAnalytics : undefined;
  const validDay = dayAnalytics?.rangeStart === anchorDate ? dayAnalytics : undefined;

  const dayScore = validDay?.readiness.score ?? null;
  const weekScore = validWeek?.readiness.score ?? null;
  const dayDeltaVsWeek =
    dayScore !== null && weekScore !== null ? dayScore - weekScore : null;

  const levels: Array<{
    id: CoachPeriod;
    levelLabel: string;
    dateLabel: string;
    analytics?: CoachAnalyticsResponseDTO;
    extraDelta?: number | null;
  }> = [
    {
      id: 'month',
      levelLabel: t('coach.temporal.month'),
      dateLabel: formatShortMonthEs(monthStart, locale),
      analytics: validMonth,
    },
    {
      id: 'week',
      levelLabel: t('coach.temporal.weekShort', { n: getIsoWeekNumber(weekStart) }),
      dateLabel: formatShortWeekEs(weekStart, locale),
      analytics: validWeek,
    },
    {
      id: 'day',
      levelLabel: t('coach.temporal.day'),
      dateLabel: formatShortDayEs(anchorDate, locale),
      analytics: validDay,
      extraDelta: dayDeltaVsWeek,
    },
  ];

  return (
    <nav
      aria-label={t('coach.temporal.aria')}
      className="flex flex-wrap items-center gap-1.5"
    >
      {levels.map((lvl, idx) => {
        const isActive = period === lvl.id;
        const score = lvl.analytics?.readiness.score ?? null;
        const tone = getReadinessTone(score);
        const sig = summarizeSignals(lvl.analytics?.signals ?? []);
        const hasAlert = sig.alerts > 0;
        const hasWarning = sig.warnings > 0;

        const baseStyle = isActive
          ? 'bg-violet-500/20 border-violet-500/45 text-violet-100 shadow-sm shadow-violet-950/30'
          : hasAlert
            ? 'bg-zinc-950/75 border-rose-500/40 text-zinc-200 hover:border-rose-400/70'
            : 'bg-zinc-950/70 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100';

        return (
          <div key={lvl.id} className="flex items-center gap-1.5">
            {idx > 0 && (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-600 shrink-0 hidden sm:block" />
            )}
            <button
              type="button"
              onClick={() => onSelectPeriod(lvl.id)}
              title={buildChipTooltip(lvl.levelLabel, lvl.dateLabel, lvl.analytics, sig.topSignal, t('coach.temporal.noReadiness'))}
              aria-current={isActive ? 'page' : undefined}
              className={`group flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs transition-colors cursor-pointer ${baseStyle}`}
            >
              <span
                className={`text-[10px] uppercase tracking-wider font-semibold ${
                  isActive ? 'text-violet-300' : 'text-zinc-500 group-hover:text-zinc-400'
                }`}
              >
                {lvl.levelLabel}
              </span>
              <span className="font-medium">{lvl.dateLabel}</span>

              <span
                className={`font-mono font-bold tabular-nums text-[11px] ${READINESS_TEXT_COLOR[tone]}`}
                title={t('coach.temporal.periodReadiness')}
              >
                {score ?? '—'}
              </span>

              {hasAlert ? (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-rose-500/20 text-rose-300 tabular-nums">
                  {sig.alerts} {sig.alerts === 1 ? t('coach.temporal.alertOne') : t('coach.temporal.alertMany')}
                </span>
              ) : hasWarning ? (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-amber-500/20 text-amber-300 tabular-nums">
                  {sig.warnings} {sig.warnings === 1 ? t('coach.temporal.warnOne') : t('coach.temporal.warnMany')}
                </span>
              ) : sig.positives > 0 ? (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                  title={t('coach.temporal.positiveSignals', { count: sig.positives })}
                />
              ) : null}

              {lvl.extraDelta != null && lvl.extraDelta !== 0 && (
                <span
                  className={`text-[10px] font-mono tabular-nums ${
                    lvl.extraDelta >= 8
                      ? 'text-emerald-300'
                      : lvl.extraDelta <= -8
                        ? 'text-rose-300'
                        : 'text-zinc-400'
                  }`}
                  title={t('coach.temporal.vsWeekTitle')}
                >
                  {t('coach.temporal.vsWeek', {
                    delta: lvl.extraDelta > 0 ? `+${lvl.extraDelta}` : `−${Math.abs(lvl.extraDelta)}`,
                  })}
                </span>
              )}
            </button>
          </div>
        );
      })}
    </nav>
  );
}
