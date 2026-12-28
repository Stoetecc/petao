import type { AppDateFormat, AppLocale, AppTimeFormat } from '../../shared/i18n.js';
import { getDateFormat, getLocale, getTimeFormat, t } from '../i18n/index.js';

export function formatDateIso(
  dateIso: string,
  dateFormat: AppDateFormat = getDateFormat()
): string {
  const trimmed = dateIso.trim();
  const fullMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (fullMatch) {
    const [, year, month, day] = fullMatch;
    return dateFormat === 'mm/dd/yyyy'
      ? `${month}/${day}/${year}`
      : `${day}/${month}/${year}`;
  }
  const monthMatch = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (monthMatch) {
    const [, year, month] = monthMatch;
    return `${month}/${year}`;
  }
  return dateIso;
}

export function parseDisplayDateToIso(
  input: string,
  dateFormat: AppDateFormat = getDateFormat()
): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Aceptar ISO directo si el usuario pega YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (year < 1880 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month - 1 ||
      dt.getUTCDate() !== day
    ) {
      return null;
    }
    return trimmed;
  }

  const normalized = trimmed.replace(/[-.]/g, '/');
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(normalized);
  if (!match) return null;

  const first = Number(match[1]);
  const second = Number(match[2]);
  const year = Number(match[3]);

  const day = dateFormat === 'mm/dd/yyyy' ? second : first;
  const month = dateFormat === 'mm/dd/yyyy' ? first : second;

  if (year < 1880 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function autoFormatDateInput(
  prev: string,
  rawNext: string,
  dateFormat: AppDateFormat = getDateFormat()
): string {
  const trimmed = rawNext.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    return dateFormat === 'mm/dd/yyyy'
      ? `${isoMatch[2]}/${isoMatch[3]}/${isoMatch[1]}`
      : `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }

  const cleaned = rawNext
    .replace(/[-.]/g, '/')
    .replace(/[^\d/]/g, '')
    .replace(/\/{2,}/g, '/')
    .slice(0, 10);

  if (/^\d{8}$/.test(cleaned)) {
    return `${cleaned.slice(0, 2)}/${cleaned.slice(2, 4)}/${cleaned.slice(4, 8)}`;
  }

  if (cleaned.length > prev.length) {
    if (/^\d{2}$/.test(cleaned) || /^\d{2}\/\d{2}$/.test(cleaned)) {
      return `${cleaned}/`;
    }
  }

  return cleaned;
}

export function formatTimeDisplay(
  timeOrIso: string | null | undefined,
  timeFormat: AppTimeFormat = getTimeFormat()
): string {
  if (!timeOrIso) return '—';
  const trimmed = timeOrIso.trim();
  const match = /(?:^|T)(\d{1,2}):(\d{2})(?::\d{2})?/.exec(trimmed);
  if (!match) return timeOrIso;
  const hour24 = Number(match[1]);
  const minute = Number(match[2]);
  if (
    !Number.isInteger(hour24) ||
    hour24 < 0 ||
    hour24 > 23 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59
  ) {
    return timeOrIso;
  }
  const mm = String(minute).padStart(2, '0');
  if (timeFormat === '12h') {
    const meridiem = hour24 >= 12 ? 'PM' : 'AM';
    const hour12 = hour24 % 12 || 12;
    return `${hour12}:${mm} ${meridiem}`;
  }
  return `${String(hour24).padStart(2, '0')}:${mm}`;
}

const numberFormatterCache = new Map<string, Intl.NumberFormat>();

export function formatNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
  locale: AppLocale = getLocale()
): string {
  if (!Number.isFinite(value)) return '—';
  const bcp47 = locale === 'en' ? 'en-US' : 'es-ES';
  const cacheKey = options ? `${bcp47}:${JSON.stringify(options)}` : bcp47;
  let fmt = numberFormatterCache.get(cacheKey);
  if (!fmt) {
    fmt = new Intl.NumberFormat(bcp47, options);
    numberFormatterCache.set(cacheKey, fmt);
  }
  return fmt.format(value);
}

export const CLIENT_TIME_ZONE = 'Europe/Madrid';

const madridIsoFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: CLIENT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function formatIsoDateInMadrid(date: Date = new Date()): string {
  return madridIsoFormatter.format(date);
}

export function parseClampedIntInput(
  raw: string,
  min: number,
  max: number,
  fallback: number
): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function formatDateFromUnix(
  unixSeconds: number,
  dateFormat: AppDateFormat = getDateFormat()
): string {
  const dt = new Date(unixSeconds * 1000);
  return formatDateIso(formatIsoDateInMadrid(dt), dateFormat);
}

export function formatRelativeTime(
  unixSeconds: number,
  locale: AppLocale = getLocale()
): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSeconds);
  if (diff < 60) return t('format.justNow', undefined, locale);
  if (diff < 3600) return t('format.minutesAgo', { count: Math.floor(diff / 60) }, locale);
  if (diff < 86400) return t('format.hoursAgo', { count: Math.floor(diff / 3600) }, locale);
  const days = Math.floor(diff / 86400);
  if (days < 30) return t('format.daysAgo', { count: days }, locale);
  return formatDateFromUnix(unixSeconds);
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '—';
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const WEEKDAY_INITIALS_EN_MON0 = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

export function formatShortWeekday(
  dateIso: string,
  locale: AppLocale = getLocale()
): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (locale === 'en') {
    const mon0 = (dt.getUTCDay() + 6) % 7;
    return WEEKDAY_INITIALS_EN_MON0[mon0] ?? '';
  }
  return new Intl.DateTimeFormat('es-ES', { weekday: 'narrow', timeZone: 'UTC' })
    .format(dt)
    .toUpperCase();
}
