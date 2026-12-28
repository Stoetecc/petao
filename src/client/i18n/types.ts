import type esJson from './locales/es.json';

export type TranslationKey = keyof typeof esJson;
export type TranslationDict = Record<TranslationKey, string>;
export type TranslationParams = Record<string, string | number | null | undefined>;
