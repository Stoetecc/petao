import type { AppLocale } from '../../../shared/i18n.js';
import type { AnnualWrappedAthleticRadarDTO } from '../../../shared/types.js';
import { round1 } from '../fitness/shared.js';

export const WRAPPED_PAYLOAD_VERSION = 5;
export const PREVIEW_CACHE_TTL_SEC = 6 * 3600;
export const ATHLETIC_PROFILE_PROMPT_VERSION = 3;

export const WEEKDAY_NAMES_ES = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
  'Domingo',
];

export const WEEKDAY_NAMES_EN = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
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

export const MONTH_NAMES_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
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

export const MONTH_SHORT_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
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

export const EQUIPMENT_LABELS_EN: Record<string, string> = {
  barbell: 'Barbell',
  dumbbell: 'Dumbbells',
  machine: 'Machine',
  cable: 'Cable',
  bodyweight: 'Bodyweight',
  kettlebell: 'Kettlebell',
  band: 'Resistance band',
  other: 'Other',
};

export const MOVEMENT_PATTERN_LABELS_ES = {
  push: 'Empuje',
  pull: 'Tirón',
  knee: 'Rodilla / Sentadilla',
  hinge: 'Cadera / Bisagra',
  core: 'Core',
} as const;

export const MOVEMENT_PATTERN_LABELS_EN = {
  push: 'Push',
  pull: 'Pull',
  knee: 'Knee dominant',
  hinge: 'Hip hinge',
  core: 'Core',
} as const;

export function getWeekdayName(idx: number, locale: AppLocale = 'es'): string | null {
  const arr = locale === 'en' ? WEEKDAY_NAMES_EN : WEEKDAY_NAMES_ES;
  return arr[idx] ?? null;
}

export function getMonthName(month1Based: number, locale: AppLocale = 'es'): string {
  const arr = locale === 'en' ? MONTH_NAMES_EN : MONTH_NAMES_ES;
  return arr[month1Based - 1] ?? String(month1Based);
}

export function getMonthShortName(month1Based: number, locale: AppLocale = 'es'): string {
  const arr = locale === 'en' ? MONTH_SHORT_EN : MONTH_SHORT_ES;
  return arr[month1Based - 1] ?? String(month1Based);
}

export function getEquipmentLabel(equipId: string, locale: AppLocale = 'es'): string {
  const map = locale === 'en' ? EQUIPMENT_LABELS_EN : EQUIPMENT_LABELS_ES;
  return map[equipId] ?? equipId;
}

export function avgOf(arr: number[]): number | null {
  return arr.length > 0 ? round1(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
}

export function formatMonthLabel(yearMonth: string, locale: AppLocale = 'es'): string {
  const m = Number(yearMonth.slice(5, 7));
  if (!Number.isInteger(m) || m < 1 || m > 12) return yearMonth;
  return getMonthName(m, locale);
}

export function getTimeSlotLabel(hour: number, locale: AppLocale = 'es'): string {
  if (locale === 'en') {
    if (hour >= 6 && hour < 12) return 'Morning (06:00–12:00)';
    if (hour >= 12 && hour < 16) return 'Midday (12:00–16:00)';
    if (hour >= 16 && hour < 21) return 'Afternoon (16:00–21:00)';
    return 'Night (21:00–06:00)';
  }
  if (hour >= 6 && hour < 12) return 'Mañana (06:00–12:00)';
  if (hour >= 12 && hour < 16) return 'Mediodía (12:00–16:00)';
  if (hour >= 16 && hour < 21) return 'Tarde (16:00–21:00)';
  return 'Noche (21:00–06:00)';
}

export function formatTonnageEquivalence(tons: number, locale: AppLocale = 'es'): string {
  const en = locale === 'en';
  if (tons >= 800) {
    const whales = Math.max(1, Math.round(tons / 140));
    return en ? `Equal to ~${whales} blue whales` : `Equivalente a ~${whales} ballenas azules`;
  }
  if (tons >= 150) {
    const planes = Math.max(1, Math.round(tons / 73));
    return en ? `Equal to ~${planes} Airbus A320 jets` : `Equivalente a ~${planes} Airbus A320`;
  }
  if (tons >= 12) {
    const elephants = Math.max(1, Math.round(tons / 6));
    return en
      ? `Equal to ~${elephants} African elephants`
      : `Equivalente a ~${elephants} elefantes africanos`;
  }
  const cars = Math.max(1, Math.round((tons * 1000) / 1400));
  return en ? `Equal to ~${cars} compact cars` : `Equivalente a ~${cars} coches compactos`;
}

export function formatGeoEquivalence(km: number, locale: AppLocale = 'es'): string {
  const en = locale === 'en';
  if (km >= 2400) {
    return en ? 'Like walking across Europe end to end' : 'Como cruzar Europa de extremo a extremo a pie';
  }
  if (km >= 1100) {
    return en ? 'Like walking from Madrid to Paris' : 'Como caminar de Madrid a París';
  }
  if (km >= 600) {
    return en ? 'Like covering nearly the Camino de Santiago' : 'Como hacer casi todo el Camino de Santiago';
  }
  if (km >= 300) {
    return en ? 'Like crossing half a peninsula on foot' : 'Como cruzar media península a pie';
  }
  if (km >= 80) {
    return en ? 'Like stacking two marathons and keeping going' : 'Como dar dos maratones seguidos y seguir sumando';
  }
  return en ? 'Every step builds your daily aerobic base' : 'Cada paso suma en tu base aeróbica diaria';
}

export function formatVerticalEquivalence(meters: number, locale: AppLocale = 'es'): string {
  const en = locale === 'en';
  if (meters >= 2519) {
    const x = en ? (meters / 2519).toFixed(1) : (meters / 2519).toFixed(1).replace('.', ',');
    return en ? `~${x}× Picu Urriellu (Naranjo de Bulnes)` : `~${x}× el Picu Urriellu (Naranjo de Bulnes)`;
  }
  if (meters >= 381) {
    const x = en ? (meters / 381).toFixed(1) : (meters / 381).toFixed(1).replace('.', ',');
    return en ? `~${x}× the Empire State Building` : `~${x}× el Empire State Building`;
  }
  if (meters >= 100) {
    const floors = Math.max(1, Math.round(meters / 3));
    return en ? `Equal to ~${floors} floors climbed` : `Equivalente a ~${floors} pisos escalados`;
  }
  return en ? 'Vertical meters accumulated on the wall' : 'Metros verticales acumulados en pared';
}

export function formatTimeEquivalence(totalMinutes: number, locale: AppLocale = 'es'): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const en = locale === 'en';
  if (mins >= 12_000) {
    const workdays = Math.max(1, Math.round(mins / 480));
    const lotr = Math.max(1, Math.round(mins / 684)); // Trilogía extendida ~11,4 h
    return en
      ? `Equal to ~${workdays} full 8h workdays or watching the LOTR extended trilogy ${lotr}×`
      : `Como ~${workdays} jornadas laborales de 8 h o ver la trilogía extendida de ESDLA ${lotr} veces`;
  }
  if (mins >= 4_800) {
    const workdays = Math.max(1, Math.round(mins / 480));
    const movies = Math.max(1, Math.round(mins / 120));
    return en
      ? `Equal to ~${workdays} full 8h workdays or ~${movies} feature movies`
      : `Como ~${workdays} jornadas laborales de 8 h o ~${movies} películas seguidas`;
  }
  if (mins >= 1_500) {
    const movies = Math.max(1, Math.round(mins / 120));
    const flights = Math.max(1, Math.round(mins / 480));
    return en
      ? `Equal to ~${movies} feature movies or ~${flights} transatlantic flights`
      : `Como ~${movies} películas de 2 h o ~${flights} vuelos Madrid–Nueva York`;
  }
  if (mins >= 360) {
    const matches = Math.max(1, Math.round(mins / 90));
    const movies = Math.max(1, Math.round(mins / 120));
    return en
      ? `Equal to ~${matches} full football matches or ~${movies} movies`
      : `Como ~${matches} partidos de fútbol completos o ~${movies} películas`;
  }
  if (mins > 0) {
    const episodes = Math.max(1, Math.round(mins / 45));
    return en
      ? `Equal to ~${episodes} TV episodes invested in training`
      : `Como ~${episodes} capítulos de serie invertidos en entrenar`;
  }
  return en ? 'Time invested in training' : 'Tiempo invertido entrenando';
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

export interface AthleticRadarInput {
  totalWorkouts: number;
  strengthSessions: number;
  volumeTons: number;
  totalSets: number;
  totalPrs: number;
  biggestE1RmGainPct: number;
  biggestE1RmConsolidated: boolean;
  climbingSessions: number;
  completedRoutes: number;
  flashRatePct: number | null;
  climbPrCount: number;
  cardioSessions: number;
  cardioDistanceKm: number;
  cardioElevationGainM: number;
  aerobicEfficiencyDeltaPct: number | null;
  walkingSessions: number;
  activeDays: number;
  weeksMeetingGoal: number;
  activeSpanWeeks: number;
  bestWeeklyStreak: number;
  totalHours: number;
  totalKm: number;
  totalActiveMinutes: number;
  loggedDays: number;
  avgHrvMs: number | null;
  deepAndRemPct: number | null;
  totalSleepDays: number;
  avgRestingHrBpm: number | null;
  avgRir: number | null;
  perceivedDifficultyLogged: number;
  checkinDays: number;
  disciplinedLowEnergyWorkouts: number;
  activePatternCount: number;
  uniqueExercisesCount: number;
  yoyWorkoutsDeltaPct: number | null;
  healthModuleEnabled: boolean;
}

function clampRadar(val: number): number {
  if (!Number.isFinite(val)) return 15;
  return Math.max(15, Math.min(99, Math.round(val)));
}

/**
 * Calcula los 6 ejes atléticos universales (`15..99`) sin penalizar deportes
 * no practicados ni módulos opcionales desactivados (Salud / Traza Music / Escalada).
 */
export function computeAthleticRadar(input: AthleticRadarInput): AnnualWrappedAthleticRadarDTO {
  const goalRatio =
    input.activeSpanWeeks > 0 ? input.weeksMeetingGoal / input.activeSpanWeeks : 0;

  // 1. Constancia
  const consistency = clampRadar(
    18 +
      Math.min(34, goalRatio * 34) +
      Math.min(22, input.bestWeeklyStreak * 1.8) +
      Math.min(18, input.activeDays * 0.14) +
      Math.min(7, input.disciplinedLowEnergyWorkouts * 1.2)
  );

  // 2. Fuerza (incluye fuerza específica de pared para escaladores puros)
  const strengthCore =
    input.strengthSessions > 0
      ? 22 +
        Math.min(30, input.strengthSessions * 0.32) +
        Math.min(24, input.volumeTons * 0.085) +
        Math.min(15, input.totalSets * 0.012) +
        Math.min(8, input.totalPrs * 0.45)
      : input.climbingSessions > 0
        ? 22 +
          Math.min(38, input.climbingSessions * 0.9) +
          Math.min(22, input.completedRoutes * 0.35) +
          Math.min(12, (input.flashRatePct ?? 0) * 0.18)
        : 18 + Math.min(20, input.totalWorkouts * 0.35);
  const strength = clampRadar(strengthCore);

  // 3. Motor / Resistencia (funciona con cardioRoutes aunque Salud esté desactivado)
  const cardioBoost =
    Math.min(32, input.cardioDistanceKm * 0.16) +
    Math.min(14, input.cardioElevationGainM * 0.004) +
    Math.min(14, input.cardioSessions * 0.85);
  const healthBoost =
    input.healthModuleEnabled && input.loggedDays > 0
      ? Math.min(18, input.totalKm * 0.012) + Math.min(10, input.totalActiveMinutes * 0.002)
      : Math.min(14, input.walkingSessions * 0.5) + Math.min(10, input.bestWeeklyStreak * 0.8);
  const endurance = clampRadar(
    20 + Math.min(28, input.totalHours * 0.18) + cardioBoost + healthBoost
  );

  // 4. Progresión real (e1RM consolidado, PRs, eficiencia aeróbica y tendencia YoY)
  const e1rmGainScore = input.biggestE1RmConsolidated
    ? Math.min(28, Math.max(0, input.biggestE1RmGainPct) * 1.4)
    : Math.min(12, Math.max(0, input.biggestE1RmGainPct) * 0.6);
  const effScore =
    input.aerobicEfficiencyDeltaPct !== null && input.aerobicEfficiencyDeltaPct > 0
      ? Math.min(16, input.aerobicEfficiencyDeltaPct * 1.8)
      : 0;
  const yoyScore =
    input.yoyWorkoutsDeltaPct !== null && input.yoyWorkoutsDeltaPct > 0
      ? Math.min(12, input.yoyWorkoutsDeltaPct * 0.3)
      : 0;
  const progression = clampRadar(
    20 +
      e1rmGainScore +
      Math.min(24, (input.totalPrs + input.climbPrCount) * 1.1) +
      effScore +
      yoyScore
  );

  // 5. Recuperación y autorregulación (nunca castiga con 18 si no hay wearable)
  const hasBiometrics = input.healthModuleEnabled && input.loggedDays >= 7;
  const rirBonus =
    input.avgRir !== null ? (input.avgRir >= 1 && input.avgRir <= 3.5 ? 14 : 6) : 0;
  const recovery = clampRadar(
    hasBiometrics
      ? 24 +
          Math.min(24, (input.avgHrvMs ?? 0) * 0.28) +
          Math.min(16, (input.deepAndRemPct ?? 0) * 0.35) +
          Math.min(16, input.totalSleepDays * 0.06) +
          Math.min(12, input.avgRestingHrBpm ? Math.max(0, 72 - input.avgRestingHrBpm) * 0.5 : 0) +
          Math.min(7, input.checkinDays * 0.06)
      : 28 +
          Math.min(30, input.checkinDays * 0.25) +
          rirBonus +
          Math.min(14, input.perceivedDifficultyLogged * 0.35) +
          Math.min(13, input.bestWeeklyStreak * 1.4)
  );

  // 6. Versatilidad (equilibrio de patrones motores y variedad multideporte)
  const activeDisciplines = [
    input.strengthSessions >= 3,
    input.climbingSessions >= 2,
    input.cardioSessions >= 3,
    input.walkingSessions >= 4,
  ].filter(Boolean).length;
  const versatility = clampRadar(
    20 +
      Math.min(30, input.activePatternCount * 6) +
      Math.min(24, activeDisciplines * 8) +
      Math.min(25, input.uniqueExercisesCount * 1.2)
  );

  return {
    consistency,
    strength,
    endurance,
    progression,
    recovery,
    versatility,
  };
}

export interface DeterministicHeadlineInput {
  year: number;
  isPreview: boolean;
  totalWorkouts: number;
  activeDays: number;
  bestWeeklyStreak: number;
  peakMonth: { monthLabel: string; workouts: number } | null;
  biggestE1RmGain: { name: string; deltaPct: number; isConsolidated?: boolean } | null;
  cardioDistanceKm?: number;
}

/**
 * Construye un titular breve (<= 90 caracteres) para el fallback determinista del Wrapped,
 * priorizando progresiones consolidadas y constancia real en el idioma activo.
 */
export function buildDeterministicHeadline(
  input: DeterministicHeadlineInput,
  locale: AppLocale = 'es'
): string {
  const {
    year,
    isPreview,
    totalWorkouts,
    activeDays,
    bestWeeklyStreak,
    peakMonth,
    biggestE1RmGain,
    cardioDistanceKm = 0,
  } = input;
  const en = locale === 'en';
  const hasRealE1Rm = Boolean(
    biggestE1RmGain && biggestE1RmGain.deltaPct >= 4 && biggestE1RmGain.isConsolidated !== false
  );

  let text: string;
  if (en) {
    if (hasRealE1Rm && biggestE1RmGain && bestWeeklyStreak >= 3) {
      const longForm = `${year} in rhythm: ${bestWeeklyStreak} wk streak & +${biggestE1RmGain.deltaPct}% on ${biggestE1RmGain.name}`;
      text =
        longForm.length <= 90
          ? longForm
          : `${isPreview ? `Your ${year} accelerates` : `Solid jump in ${year}`}: +${biggestE1RmGain.deltaPct}% e1RM on ${biggestE1RmGain.name}`;
    } else if (hasRealE1Rm && biggestE1RmGain) {
      text = `${isPreview ? `Your ${year} builds power` : `Progress in ${year}`}: +${biggestE1RmGain.deltaPct}% e1RM on ${biggestE1RmGain.name}`;
    } else if (cardioDistanceKm >= 100) {
      text = `${year} aerobic base: ${Math.round(cardioDistanceKm)} km across your cardio & GPS routes`;
    } else if (bestWeeklyStreak >= 3 && peakMonth) {
      text = `${isPreview ? `Your ${year} builds rhythm` : `Steady ${year}`}: ${bestWeeklyStreak} wk streak & peak in ${peakMonth.monthLabel}`;
    } else if (peakMonth && activeDays > 0) {
      text = `${isPreview ? `Your ${year} underway` : `Closing ${year}`}: ${activeDays} active days peaking in ${peakMonth.monthLabel}`;
    } else if (totalWorkouts > 0) {
      text = `${isPreview ? `Your ${year} underway` : `${year} recap`}: ${activeDays} active days building the habit`;
    } else {
      text = `Start building your ${year} training season in Petao`;
    }
  } else {
    if (hasRealE1Rm && biggestE1RmGain && bestWeeklyStreak >= 3) {
      const longForm = `Constancia en ${year}: ${bestWeeklyStreak} sem en racha y +${biggestE1RmGain.deltaPct}% en ${biggestE1RmGain.name}`;
      text =
        longForm.length <= 90
          ? longForm
          : `${isPreview ? `Tu ${year} acelera` : `Progresión real en ${year}`}: +${biggestE1RmGain.deltaPct}% de e1RM en ${biggestE1RmGain.name}`;
    } else if (hasRealE1Rm && biggestE1RmGain) {
      text = `${isPreview ? `Tu ${year} acelera` : `Progreso en ${year}`}: +${biggestE1RmGain.deltaPct}% de e1RM en ${biggestE1RmGain.name}`;
    } else if (cardioDistanceKm >= 100) {
      text = `Base aeróbica ${year}: ${Math.round(cardioDistanceKm)} km sumados en cardio y rutas GPS`;
    } else if (bestWeeklyStreak >= 3 && peakMonth) {
      text = `${isPreview ? `Tu ${year} coge ritmo` : `Año de constancia en ${year}`}: ${bestWeeklyStreak} sem en racha y pico en ${peakMonth.monthLabel}`;
    } else if (peakMonth && activeDays > 0) {
      text = `${isPreview ? `Tu ${year} en marcha` : `Cierre de ${year}`}: ${activeDays} días activos con pico en ${peakMonth.monthLabel}`;
    } else if (totalWorkouts > 0) {
      text = `${isPreview ? `Tu ${year} en marcha` : `Resumen de ${year}`}: ${activeDays} días activos construyendo hábito`;
    } else {
      text = `Empieza a construir tu temporada deportiva ${year} en Petao`;
    }
  }

  return text.length <= 90 ? text : `${text.slice(0, 89).trimEnd()}…`;
}
