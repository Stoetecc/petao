import type { AppLocale } from '../../shared/i18n.js';
import { formatNumber } from './format.js';
interface CorrelationMetricFormatSpec {
  label: string;
  formatTick: (value: number) => string;
  formatValue: (value: number) => string;
}

/**
 * Formats shifted minutes-since-midnight (where >= 1440 wraps past 00:00) into HH:MM.
 */
export function formatClockFromShiftedMinutes(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes)) return '—';
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Builds clean hourly/multi-hour axis ticks covering a shifted-minutes bedtime series.
 */
export function buildClockAxisTicks(values: number[]): number[] {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return [];

  const minVal = Math.min(...finite);
  const maxVal = Math.max(...finite);
  const span = maxVal - minVal;

  if (span === 0) {
    const baseHour = Math.floor(minVal / 60) * 60;
    return [baseHour - 60, baseHour, baseHour + 60];
  }

  const step = span <= 180 ? 60 : span <= 420 ? 120 : span <= 720 ? 180 : 240;
  const first = Math.floor(minVal / step) * step;
  const last = Math.ceil(maxVal / step) * step;

  const ticks: number[] = [];
  for (let tick = first; tick <= last; tick += step) {
    ticks.push(tick);
  }
  return ticks;
}

function formatDurationMinutes(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes)) return '—';
  const rounded = Math.round(totalMinutes);
  if (rounded < 60) return `${rounded}m`;
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

const CORRELATION_METRIC_SPECS: Record<string, CorrelationMetricFormatSpec> = {
  sleepStartAt: {
    label: 'Hora de acostarse',
    formatTick: formatClockFromShiftedMinutes,
    formatValue: formatClockFromShiftedMinutes,
  },
  hrvMs: {
    label: 'HRV',
    formatTick: (v) => `${Math.round(v)}`,
    formatValue: (v) => `${v} ms`,
  },
  restingHrBpm: {
    label: 'FC reposo',
    formatTick: (v) => `${Math.round(v)}`,
    formatValue: (v) => `${v} bpm`,
  },
  sleepMinutes: {
    label: 'Duración de sueño',
    formatTick: (v) => `${(v / 60).toFixed(1).replace(/\.0$/, '')}h`,
    formatValue: formatDurationMinutes,
  },
  sleepDeepMinutes: {
    label: 'Sueño profundo',
    formatTick: (v) => `${Math.round(v)}m`,
    formatValue: (v) => `${Math.round(v)} min`,
  },
  sleepDeepPct: {
    label: 'Sueño profundo',
    formatTick: (v) => `${v}%`,
    formatValue: (v) => `${v}%`,
  },
  activeMinutes: {
    label: 'Minutos activos',
    formatTick: (v) => `${Math.round(v)}`,
    formatValue: (v) => `${Math.round(v)} min`,
  },
  trainingLoad: {
    label: 'Carga de entreno',
    formatTick: (v) => `${Math.round(v)}`,
    formatValue: (v) => `${v}`,
  },
  steps: {
    label: 'Pasos',
    formatTick: (v) =>
      v >= 1000 ? `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k` : `${Math.round(v)}`,
    formatValue: (v) => `${formatNumber(Math.round(v))} pasos`,
  },
  activeCaloriesKcal: {
    label: 'Calorías activas',
    formatTick: (v) => `${Math.round(v)}`,
    formatValue: (v) => `${Math.round(v)} kcal`,
  },
  workoutAvgRir: {
    label: 'RIR medio',
    formatTick: (v) => `${v}`,
    formatValue: (v) => `${v} RIR`,
  },
  perceivedEnergy: {
    label: 'Energía percibida',
    formatTick: (v) => `${v}`,
    formatValue: (v) => `${v}/5`,
  },
  perceivedStress: {
    label: 'Estrés percibido',
    formatTick: (v) => `${v}`,
    formatValue: (v) => `${v}/5`,
  },
  preSleepMusicArousal: {
    label: 'Activación musical',
    formatTick: (v) => `${v}`,
    formatValue: (v) => `${v}`,
  },
  preSleepMusicEnergy: {
    label: 'Energía musical',
    formatTick: (v) => `${v}`,
    formatValue: (v) => `${v}`,
  },
  preSleepMusicBpm: {
    label: 'BPM musical',
    formatTick: (v) => `${Math.round(v)}`,
    formatValue: (v) => `${Math.round(v)} BPM`,
  },
  preSleepSilenceBeforeMin: {
    label: 'Silencio pre-sueño',
    formatTick: (v) => `${Math.round(v)}m`,
    formatValue: (v) => `${Math.round(v)} min`,
  },
  preSleepCalmShare: {
    label: 'Proporción calma',
    formatTick: (v) => `${Math.round(v * 100)}%`,
    formatValue: (v) => `${Math.round(v * 100)}%`,
  },
  workoutMusicEnergy: {
    label: 'Energía musical entreno',
    formatTick: (v) => `${v}`,
    formatValue: (v) => `${v}`,
  },
  readinessScore: {
    label: 'Readiness',
    formatTick: (v) => `${Math.round(v)}`,
    formatValue: (v) => `${Math.round(v)}/100`,
  },
};

const CORRELATION_METRIC_LABELS_EN: Record<string, string> = {
  sleepStartAt: 'Bedtime',
  hrvMs: 'HRV',
  restingHrBpm: 'Resting HR',
  sleepMinutes: 'Sleep duration',
  sleepDeepMinutes: 'Deep sleep',
  sleepDeepPct: 'Deep sleep',
  activeMinutes: 'Active minutes',
  trainingLoad: 'Training load',
  steps: 'Steps',
  activeCaloriesKcal: 'Active calories',
  workoutAvgRir: 'Avg RIR',
  perceivedEnergy: 'Perceived energy',
  perceivedStress: 'Perceived stress',
  preSleepMusicArousal: 'Music arousal',
  preSleepMusicEnergy: 'Music energy',
  preSleepMusicBpm: 'Music BPM',
  preSleepSilenceBeforeMin: 'Pre-sleep silence',
  preSleepCalmShare: 'Calm share',
  workoutMusicEnergy: 'Workout music energy',
  readinessScore: 'Readiness',
};

export function getCorrelationMetricLabel(metricKey: string, locale: AppLocale = 'es'): string {
  if (locale === 'en') {
    return CORRELATION_METRIC_LABELS_EN[metricKey] ?? CORRELATION_METRIC_SPECS[metricKey]?.label ?? metricKey;
  }
  return CORRELATION_METRIC_SPECS[metricKey]?.label ?? metricKey;
}

export function formatCorrelationMetricTick(metricKey: string, value: number): string {
  if (!Number.isFinite(value)) return '—';
  const spec = CORRELATION_METRIC_SPECS[metricKey];
  return spec ? spec.formatTick(value) : String(value);
}

export function formatCorrelationMetricValue(
  metricKey: string,
  value: number,
  locale: AppLocale = 'es'
): string {
  if (!Number.isFinite(value)) return '—';
  if (locale === 'en' && metricKey === 'steps') {
    return `${formatNumber(Math.round(value))} steps`;
  }
  const spec = CORRELATION_METRIC_SPECS[metricKey];
  return spec ? spec.formatValue(value) : String(value);
}
