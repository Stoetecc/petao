import { formatNumber } from '../../lib/format.js';
import { useMemo } from 'react';
import { Calendar, ChevronDown, ChevronUp } from 'lucide-react';
import type {
  CoachAnalyticsResponseDTO,
  CoachAssimilationSeriesPointDTO,
  CoachBodyEnergySeriesPointDTO,
  CoachPeriod,
  CoachPresetId,
  CoachSleepAutonomicSeriesPointDTO,
} from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import {
  WEEKDAYS_INITIAL_EN,
  WEEKDAYS_INITIAL_ES,
  WEEKDAYS_SHORT_EN,
  WEEKDAYS_SHORT_ES,
  buildMonthCalendarWeeks,
  formatCompactSteps,
  getReadinessTone,
  getSleepTone,
  getStepsTone,
  getStrengthLoadTone,
  getTodayIso,
  shiftIsoDate,
  type MonthCalendarDay,
  type StrengthLoadTone,
} from './period-utils.js';

interface CoachPeriodStripProps {
  period: CoachPeriod;
  activePreset: CoachPresetId;
  anchorDate: string;
  monthStart: string;
  weekStart: string;
  weekAnalytics?: CoachAnalyticsResponseDTO;
  monthAnalytics?: CoachAnalyticsResponseDTO;
  monthCalendarOpen: boolean;
  onToggleMonthCalendar: () => void;
  onSelectDay: (dateIso: string) => void;
  onSelectWeek: (weekMondayIso: string) => void;
}

interface DaySummary {
  readinessScore: number | null;
  hrvMs: number | null;
  sleepHours: number | null;
  goalHours: number | null;
  workoutPrs: number;
  effectiveSets: number;
  climbingMinutes: number;
  loadScore: number;
  hasWorkout: boolean;
  workoutLabel: string | null;
  steps: number | null;
  rawWeightKg: number | null;
}

const READINESS_CELL_STYLES: Record<ReturnType<typeof getReadinessTone>, string> = {
  alta: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
  normal: 'bg-sky-500/10 border-sky-500/25 text-sky-300',
  baja: 'bg-rose-500/10 border-rose-500/35 text-rose-300',
  sin_datos: 'bg-zinc-950/60 border-zinc-800/80 text-zinc-500',
};

const READINESS_SCORE_COLOR: Record<ReturnType<typeof getReadinessTone>, string> = {
  alta: 'text-emerald-400',
  normal: 'text-sky-400',
  baja: 'text-rose-400',
  sin_datos: 'text-zinc-600',
};

const STRENGTH_CELL_STYLES: Record<StrengthLoadTone, string> = {
  descanso: 'bg-zinc-950/60 border-zinc-800/80 text-zinc-500',
  ligera: 'bg-orange-500/10 border-orange-500/25 text-orange-300',
  media: 'bg-orange-500/20 border-orange-500/35 text-orange-200',
  alta: 'bg-orange-500/30 border-orange-400/50 text-orange-100',
};

const STRENGTH_VALUE_COLOR: Record<StrengthLoadTone, string> = {
  descanso: 'text-zinc-600',
  ligera: 'text-orange-300',
  media: 'text-orange-200',
  alta: 'text-orange-100',
};

function buildDayMap(analytics?: CoachAnalyticsResponseDTO): Map<string, DaySummary> {
  const map = new Map<string, DaySummary>();
  if (!analytics) return map;

  const sleepByDate = new Map<string, CoachSleepAutonomicSeriesPointDTO>();
  for (const pt of analytics.presets.sleepAutonomic.series) {
    sleepByDate.set(pt.dateIso, pt);
  }

  const bodyByDate = new Map<string, CoachBodyEnergySeriesPointDTO>();
  for (const pt of analytics.presets.bodyEnergy.series) {
    bodyByDate.set(pt.dateIso, pt);
  }

  for (const pt of analytics.presets.assimilation.series as CoachAssimilationSeriesPointDTO[]) {
    const sl = sleepByDate.get(pt.dateIso);
    const be = bodyByDate.get(pt.dateIso);
    const hasWorkout =
      Boolean(pt.workoutLabel) || pt.effectiveSets > 0 || pt.climbingMinutes > 0;
    map.set(pt.dateIso, {
      readinessScore: pt.readinessScore,
      hrvMs: pt.hrvMs ?? sl?.hrvMs ?? null,
      sleepHours: sl?.sleepHours ?? null,
      goalHours: sl?.goalHours ?? null,
      workoutPrs: sl?.workoutPrs ?? 0,
      effectiveSets: pt.effectiveSets,
      climbingMinutes: pt.climbingMinutes,
      loadScore: pt.loadScore,
      hasWorkout,
      workoutLabel: pt.workoutLabel ?? sl?.workoutLabel ?? null,
      steps: be?.steps ?? null,
      rawWeightKg: be?.rawWeightKg ?? null,
    });
  }

  return map;
}

function getLensLegend(
  activePreset: CoachPresetId,
  sleepGoalHours: number,
  dailyStepsGoal: number,
  t: ReturnType<typeof useI18n>['t']
): string {
  if (activePreset === 'sleep_autonomic') {
    return t('coach.strip.legendSleep', { goal: sleepGoalHours.toFixed(1) });
  }
  if (activePreset === 'strength_volume') {
    return t('coach.strip.legendStrength');
  }
  if (activePreset === 'body_energy') {
    return t('coach.strip.legendBody', { goal: formatCompactSteps(dailyStepsGoal) });
  }
  return t('coach.strip.legendReadiness');
}

function getCellVisual(
  info: DaySummary | undefined,
  activePreset: CoachPresetId,
  sleepGoalHours: number,
  dailyStepsGoal: number,
  emptyChar: '·' | '—',
  t: ReturnType<typeof useI18n>['t']
): {
  cellClass: string;
  valueText: string;
  valueClass: string;
  dotClass: string | null;
  dotTitle?: string;
} {
  if (activePreset === 'sleep_autonomic') {
    const goal = info?.goalHours ?? sleepGoalHours;
    const tone = getSleepTone(info?.sleepHours ?? null, goal);
    return {
      cellClass: READINESS_CELL_STYLES[tone],
      valueText: info?.sleepHours != null ? `${info.sleepHours.toFixed(1)}h` : emptyChar,
      valueClass: READINESS_SCORE_COLOR[tone],
      dotClass: info?.hasWorkout ? 'bg-orange-400' : null,
      dotTitle: info?.workoutLabel ?? t('coach.strip.workoutDay'),
    };
  }

  if (activePreset === 'strength_volume') {
    const tone = getStrengthLoadTone(info?.loadScore ?? 0, info?.hasWorkout ?? false);
    let valueText: string = emptyChar;
    if ((info?.effectiveSets ?? 0) > 0) {
      valueText = `${info!.effectiveSets}s`;
    } else if ((info?.climbingMinutes ?? 0) > 0) {
      valueText = `${info!.climbingMinutes}m`;
    } else if ((info?.loadScore ?? 0) > 0) {
      valueText = String(Math.round(info!.loadScore));
    }
    const prs = info?.workoutPrs ?? 0;
    return {
      cellClass: STRENGTH_CELL_STYLES[tone],
      valueText,
      valueClass: STRENGTH_VALUE_COLOR[tone],
      dotClass: prs > 0 ? 'bg-emerald-400' : null,
      dotTitle: prs > 0 ? t('coach.strip.prsLogged', { count: prs }) : undefined,
    };
  }

  if (activePreset === 'body_energy') {
    const tone = getStepsTone(info?.steps ?? null, dailyStepsGoal);
    return {
      cellClass: READINESS_CELL_STYLES[tone],
      valueText: info?.steps != null ? formatCompactSteps(info.steps) : emptyChar,
      valueClass: READINESS_SCORE_COLOR[tone],
      dotClass: info?.rawWeightKg != null ? 'bg-cyan-400' : null,
      dotTitle:
        info?.rawWeightKg != null
          ? t('coach.strip.weighIn', { weight: info.rawWeightKg.toFixed(1) })
          : undefined,
    };
  }

  const tone = getReadinessTone(info?.readinessScore ?? null);
  return {
    cellClass: READINESS_CELL_STYLES[tone],
    valueText: info?.readinessScore != null ? String(info.readinessScore) : emptyChar,
    valueClass: READINESS_SCORE_COLOR[tone],
    dotClass: info?.hasWorkout ? 'bg-orange-400' : null,
    dotTitle: info?.workoutLabel ?? t('coach.strip.workoutDay'),
  };
}

function getWeekSummary(
  days: MonthCalendarDay[],
  monthDayMap: Map<string, DaySummary>,
  activePreset: CoachPresetId,
  sleepGoalHours: number,
  dailyStepsGoal: number,
  todayIso: string
): { label: string; colorClass: string } {
  const inMonthInfos = days
    .filter((d) => d.inMonth && d.dateIso <= todayIso)
    .map((d) => monthDayMap.get(d.dateIso))
    .filter((x): x is DaySummary => x !== undefined);

  if (activePreset === 'sleep_autonomic') {
    const vals = inMonthInfos.map((d) => d.sleepHours).filter((v): v is number => v !== null);
    const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    const tone = getSleepTone(avg, sleepGoalHours);
    return {
      label: avg != null ? `${avg.toFixed(1)}h` : '—',
      colorClass: READINESS_SCORE_COLOR[tone],
    };
  }

  if (activePreset === 'strength_volume') {
    const totalSets = inMonthInfos.reduce((acc, d) => acc + d.effectiveSets, 0);
    const workoutDays = inMonthInfos.filter((d) => d.hasWorkout).length;
    if (totalSets > 0) {
      return { label: `${totalSets}s`, colorClass: 'text-orange-300' };
    }
    return {
      label: workoutDays > 0 ? `${workoutDays}d` : '—',
      colorClass: workoutDays > 0 ? 'text-orange-300' : 'text-zinc-600',
    };
  }

  if (activePreset === 'body_energy') {
    const vals = inMonthInfos.map((d) => d.steps).filter((v): v is number => v !== null);
    const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    const tone = getStepsTone(avg, dailyStepsGoal);
    return {
      label: avg != null ? formatCompactSteps(avg) : '—',
      colorClass: READINESS_SCORE_COLOR[tone],
    };
  }

  const scores = inMonthInfos.map((d) => d.readinessScore).filter((v): v is number => v !== null);
  const avg =
    scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  const tone = getReadinessTone(avg);
  return {
    label: avg != null ? String(avg) : '—',
    colorClass: READINESS_SCORE_COLOR[tone],
  };
}

function formatDayTooltip(
  dateIso: string,
  info: DaySummary | undefined,
  t: ReturnType<typeof useI18n>['t']
): string {
  if (!info) return dateIso;
  const parts = [dateIso];
  if (info.readinessScore != null) parts.push(`Readiness ${info.readinessScore}`);
  if (info.sleepHours != null) parts.push(`${t('coach.strip.ttSleep')} ${info.sleepHours.toFixed(1)}h`);
  if (info.hrvMs != null) parts.push(`HRV ${Math.round(info.hrvMs)} ms`);
  if (info.steps != null) parts.push(`${t('coach.strip.ttSteps')} ${formatNumber(info.steps)}`);
  if (info.rawWeightKg != null) parts.push(`${t('coach.strip.ttWeight')} ${info.rawWeightKg.toFixed(1)} kg`);
  if (info.workoutLabel) parts.push(`${t('coach.strip.ttWorkout')}: ${info.workoutLabel}`);
  return parts.join(' · ');
}

export function CoachPeriodStrip({
  period,
  activePreset,
  anchorDate,
  monthStart,
  weekStart,
  weekAnalytics,
  monthAnalytics,
  monthCalendarOpen,
  onToggleMonthCalendar,
  onSelectDay,
  onSelectWeek,
}: CoachPeriodStripProps) {
  const { t, locale } = useI18n();
  const weekdaysInitial = locale === 'en' ? WEEKDAYS_INITIAL_EN : WEEKDAYS_INITIAL_ES;
  const weekdaysShort = locale === 'en' ? WEEKDAYS_SHORT_EN : WEEKDAYS_SHORT_ES;

  const validWeek = weekAnalytics?.rangeStart === weekStart ? weekAnalytics : undefined;
  const validMonth = monthAnalytics?.rangeStart === monthStart ? monthAnalytics : undefined;
  const todayIso = getTodayIso();

  const activeAnalytics = period === 'month' ? validMonth : validWeek;
  const sleepGoalHours = (activeAnalytics?.presets.sleepAutonomic.kpis.goalMinutes ?? 450) / 60;
  const weeklyStepsGoal = activeAnalytics?.presets.bodyEnergy.kpis.stepsWeeklyGoal ?? 0;
  const dailyStepsGoal = weeklyStepsGoal > 0 ? Math.round(weeklyStepsGoal / 7) : 8000;

  const legendText = getLensLegend(activePreset, sleepGoalHours, dailyStepsGoal, t);

  const weekDayMap = useMemo(() => buildDayMap(validWeek), [validWeek]);
  const monthDayMap = useMemo(() => buildDayMap(validMonth), [validMonth]);

  const weekDates = useMemo(
    () => Array.from({ length: 7 }, (_, i) => shiftIsoDate(weekStart, i)),
    [weekStart]
  );

  const monthWeeks = useMemo(
    () => (period === 'month' ? buildMonthCalendarWeeks(monthStart) : []),
    [period, monthStart]
  );

  if (period === 'day') {
    return (
      <div className="pt-2 border-t border-zinc-800/70 space-y-1.5">
        <div className="flex items-center justify-between text-[10px] text-zinc-500">
          <span>{t('coach.strip.weekOfDay')}</span>
          <span className="truncate">{legendText}</span>
        </div>
        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {weekDates.map((dateIso, idx) => {
            const dayNum = Number(dateIso.slice(8, 10));
            const isFuture = dateIso > todayIso;
            const info = isFuture ? undefined : weekDayMap.get(dateIso);
            const visual = getCellVisual(info, activePreset, sleepGoalHours, dailyStepsGoal, '·', t);
            const isSelected = dateIso === anchorDate;

            return (
              <button
                key={dateIso}
                type="button"
                disabled={isFuture && !isSelected}
                onClick={() => onSelectDay(dateIso)}
                title={
                  isFuture
                    ? t('coach.strip.upcomingDay', { date: dateIso })
                    : formatDayTooltip(dateIso, info, t)
                }
                aria-pressed={isSelected}
                className={`relative flex flex-col items-center justify-center py-1.5 px-1 rounded-xl border transition-all ${
                  isSelected
                    ? 'bg-violet-500/20 border-violet-400/70 ring-1 ring-violet-400/50 text-zinc-100 cursor-pointer'
                    : isFuture
                      ? 'bg-zinc-950/35 border-zinc-900/80 text-zinc-600 opacity-45 cursor-default'
                      : `${visual.cellClass} hover:border-zinc-500 cursor-pointer`
                }`}
              >
                <span className="text-[10px] text-zinc-400 leading-none">
                  {weekdaysInitial[idx]} {dayNum}
                </span>
                <span
                  className={`mt-1 text-xs font-bold tabular-nums leading-none ${
                    isSelected ? 'text-violet-100' : visual.valueClass
                  }`}
                >
                  {visual.valueText}
                </span>
                {visual.dotClass && (
                  <span
                    className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${visual.dotClass}`}
                    title={visual.dotTitle}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (period === 'week') {
    return (
      <div className="pt-2 border-t border-zinc-800/70 space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500">
          <span>{t('coach.strip.tapDayHint')}</span>
          <span className="hidden sm:inline truncate">{legendText}</span>
        </div>
        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {weekDates.map((dateIso, idx) => {
            const dayNum = Number(dateIso.slice(8, 10));
            const isFuture = dateIso > todayIso;
            const info = isFuture ? undefined : weekDayMap.get(dateIso);
            const visual = getCellVisual(info, activePreset, sleepGoalHours, dailyStepsGoal, '—', t);
            const isAnchor = dateIso === anchorDate;

            const subMetric =
              activePreset === 'sleep_autonomic'
                ? info?.hrvMs != null
                  ? `${Math.round(info.hrvMs)}ms`
                  : null
                : info?.sleepHours != null
                  ? `${info.sleepHours.toFixed(1)}h`
                  : info?.hrvMs != null
                    ? `${Math.round(info.hrvMs)}ms`
                    : null;

            return (
              <button
                key={dateIso}
                type="button"
                disabled={isFuture && !isAnchor}
                onClick={() => onSelectDay(dateIso)}
                title={
                  isFuture
                    ? t('coach.strip.upcomingDay', { date: dateIso })
                    : formatDayTooltip(dateIso, info, t)
                }
                className={`relative flex flex-col items-start justify-between p-1.5 sm:p-2 rounded-xl border text-left transition-all min-h-[62px] ${
                  isAnchor
                    ? 'ring-1 ring-violet-400/50 border-violet-500/50 bg-violet-500/10 cursor-pointer hover:border-violet-400/60'
                    : isFuture
                      ? 'bg-zinc-950/35 border-zinc-900/80 text-zinc-600 opacity-45 cursor-default'
                      : `${visual.cellClass} cursor-pointer hover:border-violet-400/60`
                }`}
              >
                <div className="w-full flex items-center justify-between gap-1">
                  <span className="text-[10px] font-medium text-zinc-400 truncate">
                    <span className="sm:hidden">{weekdaysInitial[idx]}</span>
                    <span className="hidden sm:inline">{weekdaysShort[idx]}</span> {dayNum}
                  </span>
                  {visual.dotClass && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${visual.dotClass}`}
                      title={visual.dotTitle}
                    />
                  )}
                </div>

                <div className="w-full flex items-baseline justify-between gap-1 mt-1">
                  <span className={`text-sm font-bold tabular-nums ${visual.valueClass}`}>
                    {visual.valueText}
                  </span>
                  {subMetric && (
                    <span className="hidden sm:inline text-[10px] text-zinc-400 tabular-nums">
                      {subMetric}
                    </span>
                  )}
                </div>

                {info?.workoutLabel && (
                  <span className="hidden md:block w-full text-[9px] text-orange-300/90 truncate mt-0.5">
                    {info.workoutLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Vista month: calendario mensual con columnas L-D + selector de semana a la izquierda
  return (
    <div className="pt-2 border-t border-zinc-800/70 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onToggleMonthCalendar}
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-300 hover:text-zinc-100 cursor-pointer"
        >
          <Calendar className="w-3.5 h-3.5 text-violet-400" />
          <span>{t('coach.strip.monthCalendar')}</span>
          {monthCalendarOpen ? (
            <ChevronUp className="w-3.5 h-3.5 text-zinc-500" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
          )}
        </button>
        <span className="text-[10px] text-zinc-500">{legendText}</span>
      </div>

      {monthCalendarOpen && (
        <div className="space-y-1">
          {/* Cabecera L..D */}
          <div className="grid grid-cols-[54px_repeat(7,minmax(0,1fr))] sm:grid-cols-[68px_repeat(7,minmax(0,1fr))] gap-1 text-center text-[10px] text-zinc-500">
            <span className="text-left pl-1">{t('coach.strip.weekCol')}</span>
            {weekdaysInitial.map((wd, idx) => (
              <span key={wd + idx}>{wd}</span>
            ))}
          </div>

          {/* Filas de semanas */}
          {monthWeeks.map((week) => {
            const weekSummary = getWeekSummary(
              week.days,
              monthDayMap,
              activePreset,
              sleepGoalHours,
              dailyStepsGoal,
              todayIso
            );
            const isAnchorWeek = week.weekStart === weekStart;

            return (
              <div
                key={week.weekStart}
                className="grid grid-cols-[54px_repeat(7,minmax(0,1fr))] sm:grid-cols-[68px_repeat(7,minmax(0,1fr))] gap-1 items-stretch"
              >
                <button
                  type="button"
                  onClick={() => onSelectWeek(week.weekStart)}
                  title={t('coach.strip.viewWeekTitle', {
                    week: week.isoWeek,
                    date: week.weekStart,
                  })}
                  className={`flex flex-col items-start justify-center px-1.5 py-1 rounded-lg border text-left transition-colors cursor-pointer ${
                    isAnchorWeek
                      ? 'bg-violet-500/15 border-violet-500/45 text-violet-200'
                      : 'bg-zinc-950/70 border-zinc-800/80 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                  }`}
                >
                  <span className="text-[10px] font-medium leading-none">
                    {t('coach.strip.weekPrefix')}
                    {week.isoWeek}
                  </span>
                  <span
                    className={`mt-0.5 text-[11px] font-bold tabular-nums leading-none ${weekSummary.colorClass}`}
                  >
                    {weekSummary.label}
                  </span>
                </button>

                {week.days.map((day) => {
                  if (!day.inMonth) {
                    return (
                      <div
                        key={day.dateIso}
                        className="rounded-lg bg-zinc-950/25 border border-zinc-900/60 opacity-30"
                      />
                    );
                  }

                  const isFuture = day.dateIso > todayIso;
                  const info = isFuture ? undefined : monthDayMap.get(day.dateIso);
                  const visual = getCellVisual(
                    info,
                    activePreset,
                    sleepGoalHours,
                    dailyStepsGoal,
                    '·',
                    t
                  );
                  const isAnchorDay = day.dateIso === anchorDate;

                  return (
                    <button
                      key={day.dateIso}
                      type="button"
                      disabled={isFuture && !isAnchorDay}
                      onClick={() => onSelectDay(day.dateIso)}
                      title={
                        isFuture
                          ? t('coach.strip.upcomingDay', { date: day.dateIso })
                          : formatDayTooltip(day.dateIso, info, t)
                      }
                      className={`relative flex flex-col items-center justify-center py-1 px-0.5 rounded-lg border transition-all ${
                        isAnchorDay
                          ? 'bg-violet-500/20 border-violet-400/70 ring-1 ring-violet-400/40 cursor-pointer'
                          : isFuture
                            ? 'bg-zinc-950/35 border-zinc-900/80 text-zinc-600 opacity-45 cursor-default'
                            : `${visual.cellClass} hover:border-zinc-500 cursor-pointer`
                      }`}
                    >
                      <span className="text-[10px] text-zinc-400 leading-none tabular-nums">
                        {day.dayOfMonth}
                      </span>
                      <span
                        className={`mt-0.5 text-[11px] font-bold tabular-nums leading-none ${visual.valueClass}`}
                      >
                        {visual.valueText}
                      </span>
                      {visual.dotClass && (
                        <span
                          className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${visual.dotClass}`}
                          title={visual.dotTitle}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
