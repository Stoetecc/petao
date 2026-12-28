import type { AnnualWrappedRpgStatsDTO } from '../../../shared/types.js';
import { round1 } from '../fitness/shared.js';

export const WRAPPED_PAYLOAD_VERSION = 2;
export const PREVIEW_CACHE_TTL_SEC = 6 * 3600;
export const CHARACTER_CARD_PROMPT_VERSION = 2;

export const WEEKDAY_NAMES_ES = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
  'Domingo',
];

export const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export const MONTH_SHORT_ES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

export const EQUIPMENT_LABELS_ES: Record<string, string> = {
  barbell: 'Barra',
  dumbbell: 'Mancuernas',
  machine: 'Máquina',
  cable: 'Polea',
  bodyweight: 'Peso corporal',
  kettlebell: 'Kettlebell',
  band: 'Banda elástica',
  other: 'Otro',
};

export function avgOf(arr: number[]): number | null {
  return arr.length > 0 ? round1(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
}

export function formatMonthLabel(yearMonth: string): string {
  const m = Number(yearMonth.slice(5, 7));
  return MONTH_NAMES_ES[m - 1] ?? yearMonth;
}

export function getTimeSlotLabel(hour: number): string {
  if (hour >= 6 && hour < 12) return 'Mañana (06:00–12:00)';
  if (hour >= 12 && hour < 16) return 'Mediodía (12:00–16:00)';
  if (hour >= 16 && hour < 21) return 'Tarde (16:00–21:00)';
  return 'Noche (21:00–06:00)';
}

export function formatTonnageEquivalence(tons: number): string {
  if (tons >= 800) {
    const whales = Math.max(1, Math.round(tons / 140));
    return `Equivalente a ~${whales} ballenas azules`;
  }
  if (tons >= 150) {
    const planes = Math.max(1, Math.round(tons / 73));
    return `Equivalente a ~${planes} Airbus A320`;
  }
  if (tons >= 12) {
    const elephants = Math.max(1, Math.round(tons / 6));
    return `Equivalente a ~${elephants} elefantes africanos`;
  }
  const cars = Math.max(1, Math.round((tons * 1000) / 1400));
  return `Equivalente a ~${cars} coches compactos`;
}

export function formatGeoEquivalence(km: number): string {
  if (km >= 2400) return 'Como cruzar Europa de extremo a extremo a pie';
  if (km >= 1100) return 'Como caminar de Madrid a París';
  if (km >= 600) return 'Como hacer casi todo el Camino de Santiago';
  if (km >= 300) return 'Como cruzar media península a pie';
  if (km >= 80) return 'Como dar dos maratones seguidos y seguir sumando';
  return 'Cada paso suma en tu base aeróbica diaria';
}

export function formatVerticalEquivalence(meters: number): string {
  if (meters >= 2519) {
    const x = (meters / 2519).toFixed(1).replace('.', ',');
    return `~${x}× el Picu Urriellu (Naranjo de Bulnes)`;
  }
  if (meters >= 381) {
    const x = (meters / 381).toFixed(1).replace('.', ',');
    return `~${x}× el Empire State Building`;
  }
  if (meters >= 100) {
    const floors = Math.max(1, Math.round(meters / 3));
    return `Equivalente a ~${floors} pisos escalados`;
  }
  return 'Metros verticales acumulados en pared';
}

export function resolveWrappedClickUrl(rawClickUrl: string, year: number): string {
  const trimmed = rawClickUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return new URL(`/wrapped/${year}`, parsed.origin).toString();
  } catch {
    return '';
  }
}

/**
 * Calcula la hora mediana (`HH:MM`) de una lista de minutos desde medianoche.
 * Si `rollMidnight` es true, las horas anteriores a las 12:00 se desplazan +24h para
 * promediar correctamente horarios nocturnos (ej. 23:30 y 00:30 -> 00:00).
 */
export function computeMedianClock(
  minutesList: number[],
  rollMidnight: boolean
): { hhmm: string; minutesNormalized: number } | null {
  if (minutesList.length === 0) return null;
  const normalized = minutesList
    .map((m) => (rollMidnight && m < 12 * 60 ? m + 1440 : m))
    .sort((a, b) => a - b);
  const mid = Math.floor(normalized.length / 2);
  const med =
    normalized.length % 2 === 1
      ? normalized[mid]!
      : Math.round((normalized[mid - 1]! + normalized[mid]!) / 2);
  const wrappedMin = ((med % 1440) + 1440) % 1440;
  const hh = String(Math.floor(wrappedMin / 60)).padStart(2, '0');
  const mm = String(wrappedMin % 60).padStart(2, '0');
  return { hhmm: `${hh}:${mm}`, minutesNormalized: med };
}

export interface RpgStatsInput {
  strengthSessions: number;
  volumeTons: number;
  totalPrs: number;
  biggestE1RmGainPct: number;
  climbingSessions: number;
  completedRoutes: number;
  flashRatePct: number | null;
  climbPrCount: number;
  loggedDays: number;
  avgHrvMs: number | null;
  deepAndRemPct: number | null;
  totalSleepDays: number;
  avgRestingHrBpm: number | null;
  totalHours: number;
  totalKm: number;
  bestWeeklyStreak: number;
  totalActiveMinutes: number;
  checkinDays: number;
  playbookLawsCount: number;
  disciplinedLowEnergyWorkouts: number;
  coachChatCount: number;
  musicHasData: boolean;
  workoutsWithMusic: number;
  listeningWorkoutHours: number;
  talismanTracksCount: number;
  avgWorkoutBpm: number | null;
  healthModuleEnabled?: boolean;
}

function clampRpgStat(val: number): number {
  return Math.max(15, Math.min(99, Math.round(val)));
}

/**
 * Calcula los 6 atributos RPG (`15..99`) del atleta a partir de sus métricas anuales reales.
 */
export function computeRpgStats(input: RpgStatsInput): AnnualWrappedRpgStatsDTO {
  const str = clampRpgStat(
    18 +
      Math.min(35, input.strengthSessions * 0.35) +
      Math.min(26, input.volumeTons * 0.08) +
      Math.min(14, input.totalPrs * 0.8) +
      Math.min(6, Math.max(0, input.biggestE1RmGainPct) * 0.25)
  );
  const dex = clampRpgStat(
    input.climbingSessions === 0
      ? 18
      : 25 +
          Math.min(30, input.climbingSessions * 0.8) +
          Math.min(24, input.completedRoutes * 0.45) +
          Math.min(14, (input.flashRatePct ?? 0) * 0.2) +
          Math.min(6, input.climbPrCount * 1.5)
  );
  const con = clampRpgStat(
    input.healthModuleEnabled === false
      ? 26 +
          Math.min(34, input.bestWeeklyStreak * 2.4) +
          Math.min(24, input.checkinDays * 0.22) +
          Math.min(15, (input.strengthSessions + input.climbingSessions) * 0.14)
      : input.loggedDays === 0
        ? 20
        : 24 +
            Math.min(28, (input.avgHrvMs ?? 0) * 0.32) +
            Math.min(18, (input.deepAndRemPct ?? 0) * 0.4) +
            Math.min(16, input.totalSleepDays * 0.06) +
            Math.min(13, input.avgRestingHrBpm ? Math.max(0, 72 - input.avgRestingHrBpm) * 0.55 : 0)
  );
  const sta = clampRpgStat(
    input.healthModuleEnabled === false
      ? 24 +
          Math.min(42, input.totalHours * 0.26) +
          Math.min(22, input.bestWeeklyStreak * 1.6) +
          Math.min(11, (input.strengthSessions + input.climbingSessions) * 0.12)
      : 20 +
          Math.min(30, input.totalHours * 0.18) +
          Math.min(24, input.totalKm * 0.015) +
          Math.min(15, input.bestWeeklyStreak * 1.2) +
          Math.min(10, input.totalActiveMinutes * 0.002)
  );
  const wis = clampRpgStat(
    20 +
      Math.min(32, input.checkinDays * 0.22) +
      Math.min(20, input.playbookLawsCount * 6.5) +
      Math.min(15, input.disciplinedLowEnergyWorkouts * 1.2) +
      Math.min(12, input.coachChatCount * 0.4)
  );
  const brd = clampRpgStat(
    !input.musicHasData
      ? 18
      : 26 +
          Math.min(30, input.workoutsWithMusic * 0.32) +
          Math.min(22, input.listeningWorkoutHours * 0.25) +
          Math.min(12, input.talismanTracksCount * 4) +
          Math.min(9, input.avgWorkoutBpm ? Math.max(0, input.avgWorkoutBpm - 90) * 0.15 : 0)
  );
  return { str, dex, con, sta, wis, brd };
}

export interface DeterministicHeadlineInput {
  year: number;
  isPreview: boolean;
  totalWorkouts: number;
  activeDays: number;
  bestWeeklyStreak: number;
  peakMonth: { monthLabel: string; workouts: number } | null;
  biggestE1RmGain: { name: string; deltaPct: number } | null;
}

/**
 * Construye un titular breve (<= 90 caracteres) para el fallback determinista del Wrapped,
 * priorizando métricas de progreso/constancia que no repitan las tarjetas del póster.
 */
export function buildDeterministicHeadline(input: DeterministicHeadlineInput): string {
  const { year, isPreview, totalWorkouts, activeDays, bestWeeklyStreak, peakMonth, biggestE1RmGain } =
    input;

  let text: string;
  if (biggestE1RmGain && biggestE1RmGain.deltaPct >= 5 && bestWeeklyStreak >= 3) {
    const longForm = `Constancia en ${year}: ${bestWeeklyStreak} sem en racha y +${biggestE1RmGain.deltaPct}% en ${biggestE1RmGain.name}`;
    text =
      longForm.length <= 90
        ? longForm
        : `${isPreview ? `Tu ${year} acelera` : `Salto en ${year}`}: +${biggestE1RmGain.deltaPct}% de e1RM en ${biggestE1RmGain.name}`;
  } else if (biggestE1RmGain && biggestE1RmGain.deltaPct >= 5) {
    text = `${isPreview ? `Tu ${year} acelera` : `Progreso en ${year}`}: +${biggestE1RmGain.deltaPct}% de e1RM en ${biggestE1RmGain.name}`;
  } else if (bestWeeklyStreak >= 3 && peakMonth) {
    text = `${isPreview ? `Tu ${year} coge ritmo` : `Año de constancia en ${year}`}: ${bestWeeklyStreak} sem en racha y pico en ${peakMonth.monthLabel}`;
  } else if (peakMonth && activeDays > 0) {
    text = `${isPreview ? `Tu ${year} en marcha` : `Cierre de ${year}`}: ${activeDays} días activos con pico en ${peakMonth.monthLabel}`;
  } else if (totalWorkouts > 0) {
    text = `${isPreview ? `Tu ${year} en marcha` : `Resumen de ${year}`}: ${activeDays} días activos construyendo hábito`;
  } else {
    text = `Empieza a escribir tu año deportivo ${year} en Petao`;
  }

  return text.length <= 90 ? text : `${text.slice(0, 89).trimEnd()}…`;
}
