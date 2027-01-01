import {
  CONFOUNDER_TAG_SLUGS,
  DEFAULT_TAG_BY_SLUG,
} from '../../../../shared/checkins.js';
import { getLocalizedBuiltinTagLabel } from '../../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachConditionedComparisonDTO,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import { hasAfternoonPreWorkoutForDay, type DailyCheckinRow } from '../correlations.js';
import { mean, type CoachInput, type WorkoutLogRow } from '../health-features.js';

export interface DetectCoachSignalsParams {
  input: CoachInput;
  assimilation: CoachAnalyticsResponseDTO['presets']['assimilation'];
  sleepAutonomic: CoachAnalyticsResponseDTO['presets']['sleepAutonomic'];
  strengthVolume: CoachAnalyticsResponseDTO['presets']['strengthVolume'];
  bodyEnergy: CoachAnalyticsResponseDTO['presets']['bodyEnergy'];
  conditioned: CoachConditionedComparisonDTO[];
  dailyCheckins?: DailyCheckinRow[];
  workouts?: WorkoutLogRow[];
  timeZone?: string;
  rangeEnd?: string;
  tagLabels?: Record<string, string>;
  weeklyWorkoutGoal?: number;
  locale?: AppLocale;
}

export function parseClockHHMM(clock: string | null | undefined): number | null {
  if (!clock) return null;
  const m = clock.match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return h * 60 + min;
}

export function circularMeanClockMinutes(clocks: Array<string | null | undefined>): number | null {
  const mins: number[] = [];
  for (const c of clocks) {
    const parsed = parseClockHHMM(c);
    if (parsed !== null) mins.push(parsed);
  }
  if (mins.length === 0) return null;
  let sinSum = 0;
  let cosSum = 0;
  for (const m of mins) {
    const theta = (2 * Math.PI * m) / 1440;
    sinSum += Math.sin(theta);
    cosSum += Math.cos(theta);
  }
  if (Math.hypot(sinSum, cosSum) < 1e-9) return mean(mins)!;
  const angle = Math.atan2(sinSum, cosSum);
  return (((angle * 1440) / (2 * Math.PI)) % 1440 + 1440) % 1440;
}

export function signedClockDiffMin(targetMin: number, refMin: number): number {
  return (((targetMin - refMin + 720) % 1440) + 1440) % 1440 - 720;
}

export function formatClockHHMM(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function resolveConfidence(
  metrics: string[],
  coverageByMetric: Record<string, number>
): 'alta' | 'media' | 'baja' {
  const vals = metrics
    .map((m) => coverageByMetric[m])
    .filter((v): v is number => v !== undefined);
  if (vals.length === 0) return 'media';
  const minCov = Math.min(...vals);
  if (minCov < 0.6) return 'baja';
  if (minCov >= 0.85) return 'alta';
  return 'media';
}

export function buildConfounderNote(
  checkinByDate: Map<string, DailyCheckinRow>,
  anchorIso: string | undefined,
  tagLabels?: Record<string, string>,
  workouts?: readonly WorkoutLogRow[],
  timeZone?: string,
  locale: AppLocale = 'es'
): string {
  const en = locale === 'en';
  if (!anchorIso || (checkinByDate.size === 0 && (!workouts || workouts.length === 0))) return '';
  const hits: string[] = [];
  const seen = new Set<string>();
  const dates: Array<{ iso: string; suffix: string }> = [
    { iso: anchorIso, suffix: en ? 'today' : 'hoy' },
    { iso: shiftDateIso(anchorIso, -1), suffix: en ? 'yesterday' : 'ayer' },
  ];
  const workoutsByDate = new Map<string, WorkoutLogRow[]>();
  if (workouts && workouts.length > 0) {
    const targetDates = new Set(dates.map((d) => d.iso));
    for (const w of workouts) {
      if (!targetDates.has(w.dateIso)) continue;
      const arr = workoutsByDate.get(w.dateIso);
      if (arr) arr.push(w);
      else workoutsByDate.set(w.dateIso, [w]);
    }
  }
  for (const { iso, suffix } of dates) {
    const c = checkinByDate.get(iso);
    if (c) {
      for (const slug of c.tags) {
        if (!(CONFOUNDER_TAG_SLUGS as readonly string[]).includes(slug)) continue;
        if (seen.has(`${slug}:${suffix}`)) continue;
        seen.add(`${slug}:${suffix}`);
        const rawLabel = tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug;
        const label = getLocalizedBuiltinTagLabel(slug, rawLabel, locale);
        hits.push(`${label} (${suffix})`);
      }
    }
    const dayWorkouts = workoutsByDate.get(iso) ?? [];
    if (
      dayWorkouts.length > 0 &&
      hasAfternoonPreWorkoutForDay({ checkin: c ?? null, workouts: dayWorkouts, timeZone }) &&
      !seen.has(`afternoon_pre_workout:${suffix}`)
    ) {
      seen.add(`afternoon_pre_workout:${suffix}`);
      hits.push(en ? `Afternoon pre-workout (${suffix})` : `Pre-entreno tarde (${suffix})`);
    }
  }
  return hits.length > 0
    ? en
      ? ` · Logged context: ${hits.join(', ')}`
      : ` · Contexto registrado: ${hits.join(', ')}`
    : '';
}
