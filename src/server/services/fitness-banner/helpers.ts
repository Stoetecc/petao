import type Database from 'better-sqlite3';
import type { AppLocale } from '../../../shared/i18n.js';
import type {
  BannerAccent,
  BannerCardDTO,
  BannerIconKey,
  BannerWidgetId,
  FitnessBannerDTO,
  FitnessSummaryDTO,
  RoutineRecommendationMode,
  RoutineSequenceSkipPolicy,
} from '../../../shared/types.js';
import { resolveNextRoutineInSequence, type SequenceWorkoutEntry } from '../../../shared/routine-sequence.js';
import {
  DEFAULT_TIME_ZONE,
  getIsoWeekKey,
  getTodayIsoMadrid,
  shiftDateIso,
} from '../../utils/time.js';
import {
  computeTrainingAcwr,
  computeWorkoutLoadScore,
  type TrainingAcwrEntry,
} from '../analytics/correlations.js';
import {
  computeReadinessFromScores,
  computeRobustZScore,
  daysBetweenInclusive,
  getMondayOfWeekIso,
  mean,
  ROBUST_Z_MIN_SCALE,
  round1,
  round2,
} from '../analytics/health-features.js';
import {
  formatClimbingRouteLabel,
  formatClimbingRouteShortBadge,
  normalizeClimbingColors,
} from '../../../shared/climbing.js';
import {
  classifyWorkoutActivity,
  computeEffectiveSetVolumeKg,
  computeEstimated1Rm,
  type FitnessService,
} from '../fitness.js';
import type { SettingsService } from '../settings.js';


export function parseBannerColors(raw: string | null | undefined) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? normalizeClimbingColors(parsed) : [];
  } catch {
    return [];
  }
}

export interface WorkoutRow {
  id: number;
  date_iso: string;
  routine_id: number | null;
  duration_minutes: number;
  source: string;
  exercise_type: string | null;
  name: string;
  avg_hr_bpm?: number | null;
  active_zone_minutes?: number | null;
  hr_zone_light_sec?: number | null;
  hr_zone_moderate_sec?: number | null;
  hr_zone_vigorous_sec?: number | null;
  hr_zone_peak_sec?: number | null;
}

export interface ClimbingRouteBannerRow {
  workout_id: number;
  date_iso: string;
  started_at: number;
  colors_json: string;
  manual_grade: string | null;
  grade_score: number;
  attempts: number;
  is_completed: number;
  is_pr: number;
}

export interface SetRow {
  workout_id: number;
  date_iso: string;
  exercise_id: number;
  exercise_name: string;
  muscle_group: string;
  equipment: string | null;
  load_mode: string;
  set_type: string;
  weight_kg: number;
  reps: number;
  rir: number | null;
  is_pr: number;
}

export interface LastPrRow {
  date_iso: string;
  exercise_id: number;
  exercise_name: string;
  load_mode: string;
  load_unit: string | null;
  weight_kg: number;
  reps: number;
}

export interface HealthLogRow {
  date_iso: string;
  steps: number | null;
  sleep_minutes: number | null;
  resting_hr_bpm: number | null;
  hrv_ms: number | null;
  respiratory_rate_brpm: number | null;
  skin_temp_deviation_c: number | null;
  spo2_avg_pct?: number | null;
}

export interface WeightRow {
  date_iso: string;
  weight_kg: number;
}

export interface RoutineLastRow {
  id: number;
  name: string;
  sort_order: number;
  last_date_iso: string | null;
}

export interface BannerContext {
  locale: AppLocale;
  todayIso: string;
  weekMonday: string;
  dow: number; // 0 = Lun .. 6 = Dom
  summary: FitnessSummaryDTO;
  workouts90d: WorkoutRow[];
  sets90d: SetRow[];
  climbingRoutes90d: ClimbingRouteBannerRow[];
  lastClimbingPr: ClimbingRouteBannerRow | null;
  bestClimbingRoute: ClimbingRouteBannerRow | null;
  allWorkoutDates: string[];
  lastPr: LastPrRow | null;
  lastPrByExercise: Map<number, string>;
  healthLogs35d: HealthLogRow[];
  weights60d: WeightRow[];
  routines: RoutineLastRow[];
  routineNeglectedLastDates: Map<string, string | null>;
  cycleWorkoutsAsc: SequenceWorkoutEntry[];
  routineRecommendationMode: RoutineRecommendationMode;
  routineSequence: number[];
  routineSequenceSkipPolicy: RoutineSequenceSkipPolicy;
  weeklyGoal: number;
  goalSleepMinutes: number;
  goalStepsWeekly: number;
  goalWeightKg: number | null;
}

export interface WidgetResult {
  card: BannerCardDTO;
  relevance: number;
}

export interface WidgetDefinition {
  id: BannerWidgetId;
  title: string;
  description: string;
  titleEn: string;
  descriptionEn: string;
  defaultIcon: BannerIconKey;
  defaultAccent: BannerAccent;
  emptyHint: string;
  emptyHintEn: string;
  build: (ctx: BannerContext) => WidgetResult | null;
}

export const MUSCLE_GROUPS_TRACKED = new Set([
  'chest',
  'back',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'core',
]);

export const MUSCLE_LABELS_ES: Record<string, string> = {
  chest: 'Pecho',
  back: 'Espalda',
  quads: 'Cuádriceps',
  hamstrings: 'Isquios',
  glutes: 'Glúteos',
  calves: 'Gemelo y Sóleo',
  shoulders: 'Hombros',
  biceps: 'Bíceps',
  triceps: 'Tríceps',
  forearms: 'Antebrazo',
  core: 'Core',
};

export function weekdayMondayFirst(dateIso: string): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  return (dt.getUTCDay() + 6) % 7;
}

export function daysDiff(fromIso: string, toIso: string): number {
  const f = Date.parse(`${fromIso}T12:00:00Z`);
  const t = Date.parse(`${toIso}T12:00:00Z`);
  return Math.round((t - f) / 86_400_000);
}

export function formatVolShort(kg: number): string {
  if (kg >= 1000) {
    return `${round1(kg / 1000)} t`;
  }
  return `${Math.round(kg)} kg`;
}

export function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function placeholderCard(widget: WidgetDefinition, locale: AppLocale = 'es'): BannerCardDTO {
  return {
    id: widget.id,
    title: locale === 'en' ? widget.titleEn : widget.title,
    icon: widget.defaultIcon,
    accent: widget.defaultAccent,
    value: null,
    subtitle: locale === 'en' ? widget.emptyHintEn : widget.emptyHint,
    severity: 'info',
    reason: null,
  };
}

export function computeVolumeBetween(sets: SetRow[], startIso: string, endIso: string): number {
  let sum = 0;
  for (const s of sets) {
    if (s.date_iso >= startIso && s.date_iso <= endIso && s.load_mode === 'weight') {
      sum += computeEffectiveSetVolumeKg(
        s.load_mode,
        s.weight_kg,
        s.reps,
        s.equipment,
        s.exercise_name
      );
    }
  }
  return sum;
}

export function computeBestWeeklyStreak(allDatesAsc: string[]): number {
  if (allDatesAsc.length === 0) return 0;
  const mondays: string[] = [];
  let prevMonday = '';
  for (const d of allDatesAsc) {
    const mon = getMondayOfWeekIso(d);
    if (mon !== prevMonday) {
      mondays.push(mon);
      prevMonday = mon;
    }
  }
  if (mondays.length === 0) return 0;
  let best = 1;
  let cur = 1;
  for (let i = 1; i < mondays.length; i += 1) {
    const expected = shiftDateIso(mondays[i - 1]!, 7);
    if (mondays[i] === expected || getIsoWeekKey(mondays[i]!) === getIsoWeekKey(expected)) {
      cur += 1;
      if (cur > best) best = cur;
    } else {
      cur = 1;
    }
  }
  return best;
}
