import { useSyncExternalStore } from 'react';
import {
  DEFAULT_UI_REGIONAL_PREFS,
  interpolateTemplate,
  normalizeAppDateFormat,
  normalizeAppLocale,
  normalizeAppTimeFormat,
  type AppDateFormat,
  type AppLocale,
  type AppTimeFormat,
  type UiRegionalPrefs,
} from '../../shared/i18n.js';
import esJson from './locales/es.json';
import type { TranslationDict, TranslationKey, TranslationParams } from './types.js';

export const UI_PREFS_STORAGE_KEY = 'petao:ui-prefs:v1';

const esDict: TranslationDict = esJson;
const loadedDicts: Partial<Record<AppLocale, TranslationDict>> = {
  es: esDict,
};

let loadingEnPromise: Promise<void> | null = null;
let preAuthLocaleDirty = false;

function readStoredPrefs(): UiRegionalPrefs {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_UI_REGIONAL_PREFS };
  }
  try {
    const raw = window.localStorage.getItem(UI_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_UI_REGIONAL_PREFS };
    const parsed = JSON.parse(raw) as Partial<UiRegionalPrefs>;
    return {
      locale: normalizeAppLocale(parsed.locale) ?? DEFAULT_UI_REGIONAL_PREFS.locale,
      dateFormat:
        normalizeAppDateFormat(parsed.dateFormat) ?? DEFAULT_UI_REGIONAL_PREFS.dateFormat,
      timeFormat:
        normalizeAppTimeFormat(parsed.timeFormat) ?? DEFAULT_UI_REGIONAL_PREFS.timeFormat,
    };
  } catch {
    return { ...DEFAULT_UI_REGIONAL_PREFS };
  }
}

function persistPrefs(prefs: UiRegionalPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignorar errores de almacenamiento (modo privado / cuota)
  }
}

let currentPrefs: UiRegionalPrefs = readStoredPrefs();
let snapshotVersion = 0;

interface StoreSnapshot extends UiRegionalPrefs {
  version: number;
}

let currentSnapshot: StoreSnapshot = {
  ...currentPrefs,
  version: snapshotVersion,
};

const listeners = new Set<() => void>();

function applyDocumentMeta(locale: AppLocale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.title = t('app.documentTitle', undefined, locale);
}

function emit(): void {
  snapshotVersion += 1;
  currentSnapshot = { ...currentPrefs, version: snapshotVersion };
  applyDocumentMeta(currentPrefs.locale);
  for (const listener of listeners) {
    listener();
  }
}

export async function ensureLocaleLoaded(locale: AppLocale): Promise<void> {
  if (loadedDicts[locale]) return;
  if (locale === 'en') {
    if (!loadingEnPromise) {
      loadingEnPromise = import('./locales/en.json')
        .then((mod) => {
          const dict = (mod.default ?? mod) as TranslationDict;
          loadedDicts.en = dict;
          if (currentPrefs.locale === 'en') {
            emit();
          }
        })
        .catch(() => {
          // Si falla la carga lazy offline, mantenemos fallback silencioso a español
        })
        .finally(() => {
          loadingEnPromise = null;
        });
    }
    await loadingEnPromise;
  }
}

export function getUiPrefs(): UiRegionalPrefs {
  return currentPrefs;
}

export function getLocale(): AppLocale {
  return currentPrefs.locale;
}

export function getDateFormat(): AppDateFormat {
  return currentPrefs.dateFormat;
}

export function getTimeFormat(): AppTimeFormat {
  return currentPrefs.timeFormat;
}

export function t(
  key: TranslationKey,
  params?: TranslationParams,
  localeOverride?: AppLocale
): string {
  const activeLocale = localeOverride ?? currentPrefs.locale;
  const dict = loadedDicts[activeLocale] ?? esDict;
  const template = dict[key] ?? esDict[key] ?? key;
  return interpolateTemplate(template, params);
}

export function setUiPrefs(
  patch: Partial<UiRegionalPrefs>,
  options?: { preAuthOverride?: boolean; persist?: boolean }
): void {
  const next: UiRegionalPrefs = {
    locale: patch.locale !== undefined ? (normalizeAppLocale(patch.locale) ?? currentPrefs.locale) : currentPrefs.locale,
    dateFormat:
      patch.dateFormat !== undefined
        ? (normalizeAppDateFormat(patch.dateFormat) ?? currentPrefs.dateFormat)
        : currentPrefs.dateFormat,
    timeFormat:
      patch.timeFormat !== undefined
        ? (normalizeAppTimeFormat(patch.timeFormat) ?? currentPrefs.timeFormat)
        : currentPrefs.timeFormat,
  };

  if (options?.preAuthOverride && patch.locale !== undefined) {
    preAuthLocaleDirty = true;
  }

  const changed =
    next.locale !== currentPrefs.locale ||
    next.dateFormat !== currentPrefs.dateFormat ||
    next.timeFormat !== currentPrefs.timeFormat;

  if (!changed) return;

  currentPrefs = next;
  if (options?.persist !== false) {
    persistPrefs(next);
  }
  emit();

  if (!loadedDicts[next.locale]) {
    void ensureLocaleLoaded(next.locale);
  }
}

export function syncUiPrefsFromServer(
  prefs: Partial<UiRegionalPrefs>,
  options?: { skipLocaleIfPreAuthDirty?: boolean }
): void {
  const patch: Partial<UiRegionalPrefs> = {};
  if (prefs.locale !== undefined && !(options?.skipLocaleIfPreAuthDirty && preAuthLocaleDirty)) {
    patch.locale = prefs.locale;
  }
  if (prefs.dateFormat !== undefined) {
    patch.dateFormat = prefs.dateFormat;
  }
  if (prefs.timeFormat !== undefined) {
    patch.timeFormat = prefs.timeFormat;
  }
  if (Object.keys(patch).length > 0) {
    setUiPrefs(patch);
  }
}

export function hasPreAuthLocaleOverride(): boolean {
  return preAuthLocaleDirty;
}

export function consumePreAuthLocaleDirty(): AppLocale | null {
  if (!preAuthLocaleDirty) return null;
  preAuthLocaleDirty = false;
  return currentPrefs.locale;
}

export function resetUiPrefsForTests(): void {
  preAuthLocaleDirty = false;
  currentPrefs = { ...DEFAULT_UI_REGIONAL_PREFS };
  persistPrefs(currentPrefs);
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): StoreSnapshot {
  return currentSnapshot;
}

export function useI18n() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    locale: snap.locale,
    dateFormat: snap.dateFormat,
    timeFormat: snap.timeFormat,
    t: (key: TranslationKey, params?: TranslationParams) => t(key, params, snap.locale),
    setLocale: (locale: AppLocale, opts?: { preAuthOverride?: boolean }) =>
      setUiPrefs({ locale }, opts),
    setDateFormat: (dateFormat: AppDateFormat) => setUiPrefs({ dateFormat }),
    setTimeFormat: (timeFormat: AppTimeFormat) => setUiPrefs({ timeFormat }),
    setUiPrefs,
  };
}

export type { TranslationKey, TranslationDict, TranslationParams };
