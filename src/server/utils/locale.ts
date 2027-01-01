import { DEFAULT_LOCALE, normalizeAppLocale, type AppLocale } from '../../shared/i18n.js';
import type { SettingsService } from '../services/settings.js';

export function resolveRequestLocale(
  headerRaw: string | undefined,
  settings?: SettingsService
): AppLocale {
  return normalizeAppLocale(headerRaw) ?? settings?.getInternal().locale ?? DEFAULT_LOCALE;
}
