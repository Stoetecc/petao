export interface CoachModelsConfig {
  specialist: string;
  synth: string;
  critic: string;
}

const PHASE_LABELS: Record<string, string> = {
  investigator: 'Investigación con herramientas',
  synthesis: 'Síntesis con evidencias',
  verification: 'Verificación matemática',
  repair: 'Reparación quirúrgica',
};

export function getCoachPhaseLabel(role: string): string {
  return PHASE_LABELS[role] ?? role;
}

export const COACH_STRATEGY_IDS = ['investigator-v2'] as const;
