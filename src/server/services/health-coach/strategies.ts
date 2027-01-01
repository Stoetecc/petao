import type { AppLocale } from '../../../shared/i18n.js';

export interface CoachModelsConfig {
  specialist: string;
  synth: string;
  critic: string;
}

const PHASE_LABELS: Record<string, { es: string; en: string }> = {
  investigator: {
    es: 'Investigación con herramientas',
    en: 'Tool-assisted investigation',
  },
  synthesis: {
    es: 'Síntesis con evidencias',
    en: 'Evidence-backed synthesis',
  },
  verification: {
    es: 'Verificación matemática',
    en: 'Mathematical verification',
  },
  repair: {
    es: 'Reparación quirúrgica',
    en: 'Surgical repair',
  },
};

export function getCoachPhaseLabel(role: string, locale: AppLocale = 'es'): string {
  const entry = PHASE_LABELS[role];
  if (!entry) return role;
  return locale === 'en' ? entry.en : entry.es;
}

export const COACH_STRATEGY_IDS = ['investigator-v2'] as const;
