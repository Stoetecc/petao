export const DEFAULT_TIME_ZONE = 'Europe/Madrid';

export interface LocalDateParts {
  iso: string;
  year: number;
  yearMonth: string;
  hour: number;
  weekday: number;
}

const MAX_CACHE_ENTRIES = 20_000;

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();
const dayOffsetCache = new Map<string, Map<number, number>>();
const localDayInfoCache = new Map<number, { iso: string; year: number; yearMonth: string }>();

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = partsFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
    partsFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

function extractRawIntlFields(
  unixSeconds: number,
  timeZone: string
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = getPartsFormatter(timeZone).formatToParts(new Date(unixSeconds * 1000));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') hour = Number(p.value);
    else if (p.type === 'minute') minute = Number(p.value);
    else if (p.type === 'second') second = Number(p.value);
  }
  if (hour === 24) hour = 0;
  return { year, month, day, hour, minute, second };
}

function getUtcOffsetSecondsAt(unixSeconds: number, timeZone: string): number {
  const { year, month, day, hour, minute, second } = extractRawIntlFields(unixSeconds, timeZone);
  const localAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  return Math.round((localAsUtcMs - unixSeconds * 1000) / 1000);
}

function computeLocalDatePartsFromIntl(unixSeconds: number, timeZone: string): LocalDateParts {
  const { year, month, day, hour } = extractRawIntlFields(unixSeconds, timeZone);
  const yearMonth = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  const iso = `${yearMonth}-${String(day).padStart(2, '0')}`;
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  return { iso, year, yearMonth, hour, weekday };
}

function getCachedDayOffset(utcDay: number, timeZone: string): number {
  let tzCache = dayOffsetCache.get(timeZone);
  if (!tzCache) {
    tzCache = new Map<number, number>();
    dayOffsetCache.set(timeZone, tzCache);
  }
  const existing = tzCache.get(utcDay);
  if (existing !== undefined || tzCache.has(utcDay)) {
    return existing!;
  }

  const dayStart = utcDay * 86400;
  const offStart = getUtcOffsetSecondsAt(dayStart, timeZone);
  const offMid = getUtcOffsetSecondsAt(dayStart + 43200, timeZone);
  const offEnd = getUtcOffsetSecondsAt(dayStart + 86399, timeZone);

  const cached = offStart === offMid && offMid === offEnd ? offStart : Number.NaN;
  if (tzCache.size > MAX_CACHE_ENTRIES) {
    tzCache.clear();
  }
  tzCache.set(utcDay, cached);
  return cached;
}

function getLocalDayInfo(localDay: number): { iso: string; year: number; yearMonth: string } {
  const existing = localDayInfoCache.get(localDay);
  if (existing) return existing;

  const dt = new Date(localDay * 86400_000);
  const year = dt.getUTCFullYear();
  const month = dt.getUTCMonth() + 1;
  const day = dt.getUTCDate();
  const yearMonth = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  const iso = `${yearMonth}-${String(day).padStart(2, '0')}`;
  const info = { iso, year, yearMonth };

  if (localDayInfoCache.size > MAX_CACHE_ENTRIES) {
    localDayInfoCache.clear();
  }
  localDayInfoCache.set(localDay, info);
  return info;
}

export function getLocalDatePartsInTz(
  unixSeconds: number,
  timeZone = DEFAULT_TIME_ZONE
): LocalDateParts {
  const sec = Math.floor(unixSeconds);
  const utcDay = Math.floor(sec / 86400);
  const offset = getCachedDayOffset(utcDay, timeZone);
  if (Number.isNaN(offset)) {
    return computeLocalDatePartsFromIntl(sec, timeZone);
  }

  const localSec = sec + offset;
  const localDay = Math.floor(localSec / 86400);
  const secInDay = localSec - localDay * 86400;
  const hour = Math.floor(secInDay / 3600);
  const weekday = (((localDay + 3) % 7) + 7) % 7;
  const { iso, year, yearMonth } = getLocalDayInfo(localDay);
  return { iso, year, yearMonth, hour, weekday };
}

export function formatDateIsoInTz(date: Date | number, timeZone = DEFAULT_TIME_ZONE): string {
  const unixSec = typeof date === 'number' ? date : Math.floor(date.getTime() / 1000);
  return getLocalDatePartsInTz(unixSec, timeZone).iso;
}

export function formatLocalDateTimeIsoInTz(date: Date | number, timeZone = DEFAULT_TIME_ZONE): string {
  const unixSec = typeof date === 'number' ? date : Math.floor(date.getTime() / 1000);
  const { year, month, day, hour, minute, second } = extractRawIntlFields(unixSec, timeZone);
  return (
    `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` +
    `T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`
  );
}

export function getTodayIsoMadrid(now = new Date(), timeZone = DEFAULT_TIME_ZONE): string {
  return formatDateIsoInTz(now, timeZone);
}

export function shiftDateIso(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

/**
 * Distancia absoluta simétrica en días calendario entre dos fechas ISO (YYYY-MM-DD).
 */
export function daysDistanceIso(aIso: string, bIso: string): number {
  const aMs = Date.parse(`${aIso}T12:00:00Z`);
  const bMs = Date.parse(`${bIso}T12:00:00Z`);
  return Math.abs(Math.round((aMs - bMs) / 86_400_000));
}

export function getHourInTz(unixSeconds: number, timeZone = DEFAULT_TIME_ZONE): number {
  return getLocalDatePartsInTz(unixSeconds, timeZone).hour;
}

export function getLocalHourMinuteInTz(
  now = new Date(),
  timeZone = DEFAULT_TIME_ZONE
): { iso: string; hour: number; minute: number; hhmm: string } {
  const unixSec = Math.floor(now.getTime() / 1000);
  const { year, month, day, hour, minute } = extractRawIntlFields(unixSec, timeZone);
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const hhmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return { iso, hour, minute, hhmm };
}

/**
 * Returns 0 = Monday .. 6 = Sunday in the target timezone.
 */
export function getWeekdayMondayFirstInTz(unixSeconds: number, timeZone = DEFAULT_TIME_ZONE): number {
  return getLocalDatePartsInTz(unixSeconds, timeZone).weekday;
}

export function getIsoWeekKey(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function getYearMonthInTz(unixSeconds: number, timeZone = DEFAULT_TIME_ZONE): string {
  return getLocalDatePartsInTz(unixSeconds, timeZone).yearMonth;
}

export function getYearInTz(unixSeconds: number, timeZone = DEFAULT_TIME_ZONE): number {
  return getLocalDatePartsInTz(unixSeconds, timeZone).year;
}

export function nowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

/**
 * Convierte una fecha-hora ISO civil local (`YYYY-MM-DDTHH:MM(:SS)?`) en `timeZone`
 * o un timestamp ISO con offset explícito (`Z` / `+HH:MM`) a segundos Unix.
 */
export function parseLocalDateTimeIsoToUnixInTz(
  isoStr: string | null | undefined,
  timeZone = DEFAULT_TIME_ZONE
): number | null {
  if (!isoStr) return null;
  const trimmed = isoStr.trim();
  if (!trimmed) return null;

  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }

  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6] ?? '0');

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    !Number.isInteger(second) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  const localAsUtcSec = Math.floor(Date.UTC(year, month - 1, day, hour, minute, second) / 1000);
  const off1 = getUtcOffsetSecondsAt(localAsUtcSec, timeZone);
  const guess1 = localAsUtcSec - off1;
  const off2 = getUtcOffsetSecondsAt(guess1, timeZone);
  return localAsUtcSec - off2;
}
