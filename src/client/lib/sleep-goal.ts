export const SLEEP_GOAL_MIN_MINUTES = 180;
export const SLEEP_GOAL_MAX_MINUTES = 840;
export const SLEEP_GOAL_MIN_HOURS = 3;
export const SLEEP_GOAL_MAX_HOURS = 14;
export const SLEEP_GOAL_DEFAULT_MINUTES = 450;
export const SLEEP_GOAL_PRESET_HOURS = [6.5, 7, 7.5, 8, 8.5, 9] as const;

/**
 * Formatea un objetivo en minutos como cadena decimal en horas (máximo 2 decimales, sin ceros finales).
 */
export function formatSleepGoalHoursInput(minutes: number): string {
  const safe = Number.isFinite(minutes) ? minutes : SLEEP_GOAL_DEFAULT_MINUTES;
  const clamped = Math.max(
    SLEEP_GOAL_MIN_MINUTES,
    Math.min(SLEEP_GOAL_MAX_MINUTES, Math.round(safe))
  );
  const hours = Math.round((clamped / 60) * 100) / 100;
  return String(hours);
}

/**
 * Convierte una entrada de horas (admite punto o coma decimal) a minutos dentro del rango válido [180, 840].
 */
export function parseSleepGoalHoursToMinutes(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  const hours = Number(cleaned);
  if (!Number.isFinite(hours)) return null;
  const mins = Math.round(hours * 60);
  if (mins < SLEEP_GOAL_MIN_MINUTES || mins > SLEEP_GOAL_MAX_MINUTES) return null;
  return mins;
}

/**
 * Ajusta un objetivo en minutos respetando los límites permitidos.
 */
export function stepSleepGoalMinutes(currentMinutes: number, deltaMinutes: number): number {
  const base = Number.isFinite(currentMinutes) ? currentMinutes : SLEEP_GOAL_DEFAULT_MINUTES;
  return Math.max(
    SLEEP_GOAL_MIN_MINUTES,
    Math.min(SLEEP_GOAL_MAX_MINUTES, Math.round(base + deltaMinutes))
  );
}
