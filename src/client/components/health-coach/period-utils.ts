import type { AppLocale } from '../../../shared/i18n.js';
import type { CoachPeriod, CoachReadinessDTO } from '../../../shared/types.js';
import { getLocale } from '../../i18n/index.js';
import { formatIsoDateInMadrid } from '../../lib/format.js';

const MONTHS_SHORT_ES = [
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

const MONTHS_SHORT_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export const WEEKDAYS_SHORT_ES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'] as const;
export const WEEKDAYS_SHORT_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const WEEKDAYS_INITIAL_ES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'] as const;
export const WEEKDAYS_INITIAL_EN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

export interface MonthCalendarDay {
  dateIso: string;
  dayOfMonth: number;
  inMonth: boolean;
}

export interface MonthCalendarWeek {
  weekStart: string;
  isoWeek: number;
  days: MonthCalendarDay[];
}

function parseIsoParts(dateIso: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateIso.split('-').map(Number);
  return { year: y!, month: m!, day: d! };
}

function toUtcNoon(dateIso: string): Date {
  const { year, month, day } = parseIsoParts(dateIso);
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
}

function capitalize(word: string): string {
  return word.length > 0 ? word[0]!.toUpperCase() + word.slice(1) : word;
}

/** Desplaza una fecha ISO (YYYY-MM-DD) en días usando UTC al mediodía para evitar saltos por DST. */
export function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const dt = toUtcNoon(dateIso);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

/** Devuelve la fecha actual en zona horaria Europe/Madrid en formato YYYY-MM-DD. */
export function getTodayIso(now: Date = new Date()): string {
  return formatIsoDateInMadrid(now);
}

/** Índice del día de la semana (0 = Lunes .. 6 = Domingo). */
export function getWeekdayIndexMon0(dateIso: string): number {
  const day = toUtcNoon(dateIso).getUTCDay();
  return (day + 6) % 7;
}

/** Devuelve el lunes de la semana ISO que contiene `dateIso`. */
export function getMondayOfWeek(dateIso: string): string {
  const dow = getWeekdayIndexMon0(dateIso);
  return shiftIsoDate(dateIso, -dow);
}

/** Devuelve el primer día del mes (YYYY-MM-01) que contiene `dateIso`. */
export function getFirstOfMonth(dateIso: string): string {
  return `${dateIso.slice(0, 7)}-01`;
}

/** Número de días del mes (1..12) en el año indicado. */
export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0, 12, 0, 0)).getUTCDate();
}

/** Devuelve el `rangeStart` esperado por la API para un periodo y fecha ancla dados. */
export function getRangeStartForAnchor(period: CoachPeriod, anchorDate: string): string {
  if (period === 'day') return anchorDate;
  if (period === 'week') return getMondayOfWeek(anchorDate);
  return getFirstOfMonth(anchorDate);
}

/** Desplaza la fecha ancla según el tamaño del periodo, haciendo clamp del día al cambiar de mes. */
export function stepAnchorByPeriod(
  period: CoachPeriod,
  anchorDate: string,
  dir: -1 | 1
): string {
  if (period === 'day') return shiftIsoDate(anchorDate, dir);
  if (period === 'week') return shiftIsoDate(anchorDate, dir * 7);
  const { year, month, day } = parseIsoParts(anchorDate);
  const totalMonths = year * 12 + (month - 1) + dir;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const clampedDay = Math.min(day, getDaysInMonth(nextYear, nextMonth));
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-${String(
    clampedDay
  ).padStart(2, '0')}`;
}

/** Fecha ancla por defecto para cada nivel (hoy en diario; último periodo cerrado en semana y mes). */
export function getDefaultAnchorForPeriod(
  period: CoachPeriod,
  todayIso: string = getTodayIso()
): string {
  if (period === 'day') {
    return todayIso;
  }
  if (period === 'week') {
    return shiftIsoDate(getMondayOfWeek(todayIso), -1);
  }
  return shiftIsoDate(getFirstOfMonth(todayIso), -1);
}

/** Número de semana ISO 8601 (1..53). */
export function getIsoWeekNumber(dateIso: string): number {
  const dt = toUtcNoon(dateIso);
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1, 12, 0, 0));
  return Math.ceil(((dt.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

/** Ej. "Nov 2026". */
export function formatShortMonthEs(monthStartIso: string, locale: AppLocale = getLocale()): string {
  const { year, month } = parseIsoParts(monthStartIso);
  const months = locale === 'en' ? MONTHS_SHORT_EN : MONTHS_SHORT_ES;
  const label = months[month - 1] ?? '';
  return `${capitalize(label)} ${year}`;
}

/** Ej. "2–8 nov" o "30 nov – 6 dic". */
export function formatShortWeekEs(weekStartIso: string, locale: AppLocale = getLocale()): string {
  const endIso = shiftIsoDate(weekStartIso, 6);
  const start = parseIsoParts(weekStartIso);
  const end = parseIsoParts(endIso);
  const months = locale === 'en' ? MONTHS_SHORT_EN : MONTHS_SHORT_ES;
  const startMonth = months[start.month - 1] ?? '';
  const endMonth = months[end.month - 1] ?? '';
  if (start.year === end.year && start.month === end.month) {
    return `${start.day}–${end.day} ${endMonth}`;
  }
  return `${start.day} ${startMonth} – ${end.day} ${endMonth}`;
}

/** Ej. "Jue 5 nov". */
export function formatShortDayEs(dateIso: string, locale: AppLocale = getLocale()): string {
  const { month, day } = parseIsoParts(dateIso);
  const dow = getWeekdayIndexMon0(dateIso);
  const weekdays = locale === 'en' ? WEEKDAYS_SHORT_EN : WEEKDAYS_SHORT_ES;
  const months = locale === 'en' ? MONTHS_SHORT_EN : MONTHS_SHORT_ES;
  const wd = weekdays[dow] ?? '';
  const mon = months[month - 1] ?? '';
  return `${wd} ${day} ${mon}`;
}

/** Etiqueta legible para la cabecera principal de navegación del periodo. */
export function formatPeriodRangeHeaderEs(
  period: CoachPeriod,
  rangeStart: string,
  locale: AppLocale = getLocale()
): string {
  if (period === 'day') {
    const { year } = parseIsoParts(rangeStart);
    return `${formatShortDayEs(rangeStart, locale)} ${year}`;
  }
  if (period === 'week') {
    const endIso = shiftIsoDate(rangeStart, 6);
    const startYear = parseIsoParts(rangeStart).year;
    const endYear = parseIsoParts(endIso).year;
    return startYear === endYear
      ? `${formatShortWeekEs(rangeStart, locale)} ${endYear}`
      : `${formatShortWeekEs(rangeStart, locale)} (${startYear}/${endYear})`;
  }
  return formatShortMonthEs(rangeStart, locale);
}

/** Construye la cuadrícula semanal (Lunes a Domingo) que cubre todo el mes de `monthStartIso`. */
export function buildMonthCalendarWeeks(monthStartIso: string): MonthCalendarWeek[] {
  const firstOfMonth = getFirstOfMonth(monthStartIso);
  const { year, month } = parseIsoParts(firstOfMonth);
  const totalDays = getDaysInMonth(year, month);
  const lastOfMonth = `${firstOfMonth.slice(0, 7)}-${String(totalDays).padStart(2, '0')}`;
  const gridStart = getMondayOfWeek(firstOfMonth);
  const targetMonthPrefix = firstOfMonth.slice(0, 7);

  const weeks: MonthCalendarWeek[] = [];
  let cursor = gridStart;

  while (cursor <= lastOfMonth) {
    const weekStart = cursor;
    const days: MonthCalendarDay[] = [];
    for (let i = 0; i < 7; i++) {
      const dateIso = shiftIsoDate(weekStart, i);
      days.push({
        dateIso,
        dayOfMonth: parseIsoParts(dateIso).day,
        inMonth: dateIso.slice(0, 7) === targetMonthPrefix,
      });
    }
    weeks.push({
      weekStart,
      isoWeek: getIsoWeekNumber(weekStart),
      days,
    });
    cursor = shiftIsoDate(weekStart, 7);
  }

  return weeks;
}

/** Clasifica un score de readiness con los mismos umbrales que el backend. */
export function getReadinessTone(score: number | null): CoachReadinessDTO['label'] {
  if (score === null || !Number.isFinite(score)) return 'sin_datos';
  if (score >= 75) return 'alta';
  if (score >= 50) return 'normal';
  return 'baja';
}

/** Clasifica las horas de sueño respecto a la meta diaria (`goalHours`). */
export function getSleepTone(
  sleepHours: number | null,
  goalHours: number
): CoachReadinessDTO['label'] {
  if (sleepHours === null || !Number.isFinite(sleepHours)) return 'sin_datos';
  if (sleepHours >= goalHours) return 'alta';
  if (sleepHours >= goalHours - 1) return 'normal';
  return 'baja';
}

/** Clasifica los pasos diarios respecto a la meta diaria (`dailyGoal`). */
export function getStepsTone(
  steps: number | null,
  dailyGoal: number
): CoachReadinessDTO['label'] {
  if (steps === null || !Number.isFinite(steps) || !Number.isFinite(dailyGoal) || dailyGoal <= 0) {
    return 'sin_datos';
  }
  if (steps >= dailyGoal) return 'alta';
  if (steps >= dailyGoal * 0.7) return 'normal';
  return 'baja';
}

export type StrengthLoadTone = 'descanso' | 'ligera' | 'media' | 'alta';

/** Clasifica la carga de entrenamiento del día en escala de intensidad neutra (descanso -> alta). */
export function getStrengthLoadTone(loadScore: number, hasWorkout: boolean): StrengthLoadTone {
  if (!hasWorkout && (!Number.isFinite(loadScore) || loadScore <= 0)) return 'descanso';
  if (loadScore >= 75) return 'alta';
  if (loadScore >= 45) return 'media';
  return 'ligera';
}

/** Formatea pasos de forma compacta para celdas pequeñas (ej. 850, 9.4k, 10k). */
export function formatCompactSteps(steps: number): string {
  if (!Number.isFinite(steps)) return '·';
  if (steps >= 1000) {
    return `${(steps / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(Math.round(steps));
}
