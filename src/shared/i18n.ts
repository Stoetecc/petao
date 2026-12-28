export const SUPPORTED_LOCALES = ['es', 'en'] as const;
export type AppLocale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: AppLocale = 'es';

export const SUPPORTED_DATE_FORMATS = ['dd/mm/yyyy', 'mm/dd/yyyy'] as const;
export type AppDateFormat = (typeof SUPPORTED_DATE_FORMATS)[number];
export const DEFAULT_DATE_FORMAT: AppDateFormat = 'dd/mm/yyyy';

export const SUPPORTED_TIME_FORMATS = ['24h', '12h'] as const;
export type AppTimeFormat = (typeof SUPPORTED_TIME_FORMATS)[number];
export const DEFAULT_TIME_FORMAT: AppTimeFormat = '24h';

export interface UiRegionalPrefs {
  locale: AppLocale;
  dateFormat: AppDateFormat;
  timeFormat: AppTimeFormat;
}

export const DEFAULT_UI_REGIONAL_PREFS: UiRegionalPrefs = {
  locale: DEFAULT_LOCALE,
  dateFormat: DEFAULT_DATE_FORMAT,
  timeFormat: DEFAULT_TIME_FORMAT,
};

export function normalizeAppLocale(raw: unknown): AppLocale | null {
  if (raw === 'es' || raw === 'en') return raw;
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower === 'es' || lower.startsWith('es-')) return 'es';
    if (lower === 'en' || lower.startsWith('en-')) return 'en';
  }
  return null;
}

export function normalizeAppDateFormat(raw: unknown): AppDateFormat | null {
  if (raw === 'dd/mm/yyyy' || raw === 'mm/dd/yyyy') return raw;
  return null;
}

export function normalizeAppTimeFormat(raw: unknown): AppTimeFormat | null {
  if (raw === '24h' || raw === '12h') return raw;
  return null;
}

export function interpolateTemplate(
  template: string,
  params?: Record<string, string | number | null | undefined>
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = params[key];
    return value === null || value === undefined ? '' : String(value);
  });
}
