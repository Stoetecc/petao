import type {
  CoachAutonomicMetric,
  CoachEnergyBarMetric,
  CoachLoadMetric,
  CoachPeriod,
  CoachPresetId,
  CoachTrendWindow,
} from '../../shared/types.js';

export interface CoachViewPrefs {
  period: CoachPeriod;
  activePreset: CoachPresetId;
  trendWindow: CoachTrendWindow;
  autonomicMetric: CoachAutonomicMetric;
  loadMetric: CoachLoadMetric;
  energyBar: CoachEnergyBarMetric;
  monthCalendarOpen: boolean;
}

export const COACH_VIEW_PREFS_KEY = 'petao:coach-view-prefs:v1';

export const DEFAULT_COACH_VIEW_PREFS: CoachViewPrefs = {
  period: 'day',
  activePreset: 'assimilation',
  trendWindow: '30d',
  autonomicMetric: 'hrv',
  loadMetric: 'loadScore',
  energyBar: 'steps',
  monthCalendarOpen: true,
};

const VALID_PERIODS: ReadonlySet<string> = new Set<CoachPeriod>(['day', 'week', 'month']);
const VALID_PRESETS: ReadonlySet<string> = new Set<CoachPresetId>([
  'assimilation',
  'sleep_autonomic',
  'strength_volume',
  'body_energy',
  'synergies',
]);
const VALID_WINDOWS: ReadonlySet<string> = new Set<CoachTrendWindow>(['30d', '90d']);
const VALID_AUTONOMIC: ReadonlySet<string> = new Set<CoachAutonomicMetric>(['hrv', 'rhr']);
const VALID_LOAD: ReadonlySet<string> = new Set<CoachLoadMetric>(['loadScore', 'activeMinutes']);
const VALID_ENERGY_BAR: ReadonlySet<string> = new Set<CoachEnergyBarMetric>([
  'steps',
  'activeCaloriesKcal',
]);

/**
 * Parsea las preferencias de vista del Coach IA desde localStorage con fallback campo a campo.
 */
export function parseCoachViewPrefs(raw: string | null): CoachViewPrefs {
  if (!raw) return { ...DEFAULT_COACH_VIEW_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<CoachViewPrefs> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_COACH_VIEW_PREFS };
    }
    return {
      period:
        typeof parsed.period === 'string' && VALID_PERIODS.has(parsed.period)
          ? (parsed.period as CoachPeriod)
          : DEFAULT_COACH_VIEW_PREFS.period,
      activePreset:
        typeof parsed.activePreset === 'string' && VALID_PRESETS.has(parsed.activePreset)
          ? (parsed.activePreset as CoachPresetId)
          : DEFAULT_COACH_VIEW_PREFS.activePreset,
      trendWindow:
        typeof parsed.trendWindow === 'string' && VALID_WINDOWS.has(parsed.trendWindow)
          ? (parsed.trendWindow as CoachTrendWindow)
          : DEFAULT_COACH_VIEW_PREFS.trendWindow,
      autonomicMetric:
        typeof parsed.autonomicMetric === 'string' && VALID_AUTONOMIC.has(parsed.autonomicMetric)
          ? (parsed.autonomicMetric as CoachAutonomicMetric)
          : DEFAULT_COACH_VIEW_PREFS.autonomicMetric,
      loadMetric:
        typeof parsed.loadMetric === 'string' && VALID_LOAD.has(parsed.loadMetric)
          ? (parsed.loadMetric as CoachLoadMetric)
          : DEFAULT_COACH_VIEW_PREFS.loadMetric,
      energyBar:
        typeof parsed.energyBar === 'string' && VALID_ENERGY_BAR.has(parsed.energyBar)
          ? (parsed.energyBar as CoachEnergyBarMetric)
          : DEFAULT_COACH_VIEW_PREFS.energyBar,
      monthCalendarOpen:
        typeof parsed.monthCalendarOpen === 'boolean'
          ? parsed.monthCalendarOpen
          : DEFAULT_COACH_VIEW_PREFS.monthCalendarOpen,
    };
  } catch {
    return { ...DEFAULT_COACH_VIEW_PREFS };
  }
}

export function loadCoachViewPrefs(): CoachViewPrefs {
  try {
    return parseCoachViewPrefs(window.localStorage.getItem(COACH_VIEW_PREFS_KEY));
  } catch {
    return { ...DEFAULT_COACH_VIEW_PREFS };
  }
}

export function saveCoachViewPrefs(prefs: CoachViewPrefs): void {
  try {
    window.localStorage.setItem(COACH_VIEW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignorar errores de almacenamiento
  }
}
