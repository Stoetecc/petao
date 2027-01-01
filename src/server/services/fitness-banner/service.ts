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
import { classifyWorkoutActivity, computeEstimated1Rm, type FitnessService } from '../fitness.js';
import type { SettingsService } from '../settings.js';

import {
  hashSeed,
  parseBannerColors,
  placeholderCard,
  weekdayMondayFirst,
  type BannerContext,
  type ClimbingRouteBannerRow,
  type HealthLogRow,
  type LastPrRow,
  type RoutineLastRow,
  type SetRow,
  type WeightRow,
  type WidgetDefinition,
  type WidgetResult,
  type WorkoutRow,
} from './helpers.js';
import { WIDGET_CATALOG_PART1 } from './widgets-part1.js';
import { WIDGET_CATALOG_PART2 } from './widgets-part2.js';

const WIDGET_CATALOG: WidgetDefinition[] = [...WIDGET_CATALOG_PART1, ...WIDGET_CATALOG_PART2];

const WIDGET_BY_ID = new Map<BannerWidgetId, WidgetDefinition>(
  WIDGET_CATALOG.map((w) => [w.id, w])
);

export class FitnessBannerService {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly settings: SettingsService,
    private readonly fitness: FitnessService,
    private readonly timeZone = DEFAULT_TIME_ZONE
  ) {}

  getBanner(
    todayIso = getTodayIsoMadrid(new Date(), this.timeZone),
    locale?: AppLocale
  ): FitnessBannerDTO {
    const resolvedLocale: AppLocale = locale ?? this.settings.getInternal().locale;
    const ctx = this.buildContext(todayIso, resolvedLocale);
    const publicSettings = this.settings.getPublicSettings();
    const slots = publicSettings.fitnessBannerSlots;
    const slotSet = new Set<BannerWidgetId>(slots);

    const builtMap = new Map<BannerWidgetId, WidgetResult | null>();
    for (const def of WIDGET_CATALOG) {
      builtMap.set(def.id, def.build(ctx));
    }

    const custom: BannerCardDTO[] = slots.map((id) => {
      const def = WIDGET_BY_ID.get(id)!;
      const res = builtMap.get(id);
      if (!res) {
        return placeholderCard(def, resolvedLocale);
      }
      return { ...res.card, reason: null };
    });

    const availableDynamic: Array<{ def: WidgetDefinition; res: WidgetResult }> = [];
    const unavailableDynamic: WidgetDefinition[] = [];

    for (const def of WIDGET_CATALOG) {
      if (slotSet.has(def.id)) continue;
      const res = builtMap.get(def.id);
      if (res) {
        availableDynamic.push({ def, res });
      } else {
        unavailableDynamic.push(def);
      }
    }

    availableDynamic.sort((a, b) => {
      if (b.res.relevance !== a.res.relevance) {
        return b.res.relevance - a.res.relevance;
      }
      const ha = hashSeed(`${todayIso}:${a.def.id}`);
      const hb = hashSeed(`${todayIso}:${b.def.id}`);
      return ha - hb;
    });

    const dynamic: BannerCardDTO[] = availableDynamic.slice(0, 4).map(({ res }) => ({
      ...res.card,
      reason: res.relevance >= 40 ? res.card.reason ?? null : null,
    }));

    for (const def of unavailableDynamic) {
      if (dynamic.length >= 4) break;
      dynamic.push(placeholderCard(def, resolvedLocale));
    }

    const catalog = WIDGET_CATALOG.map((def) => ({
      id: def.id,
      title: resolvedLocale === 'en' ? def.titleEn : def.title,
      description: resolvedLocale === 'en' ? def.descriptionEn : def.description,
      available: builtMap.get(def.id) !== null,
    }));

    return {
      todayIso,
      slots,
      custom,
      dynamic,
      catalog,
    };
  }

  private buildContext(todayIso: string, locale: AppLocale = 'es'): BannerContext {
    const internal = this.settings.getInternal();
    const summary = this.fitness.getSummary(todayIso);
    const cutoff90 = shiftDateIso(todayIso, -90);
    const cutoff60 = shiftDateIso(todayIso, -60);
    const cutoff35 = shiftDateIso(todayIso, -35);

    const workouts90d = this.sqlite
      .prepare(
        `SELECT id, date_iso, routine_id, duration_minutes, source, exercise_type, name,
                avg_hr_bpm, active_zone_minutes,
                hr_zone_light_sec, hr_zone_moderate_sec, hr_zone_vigorous_sec, hr_zone_peak_sec
         FROM fitness_workouts
         WHERE date_iso >= ? AND date_iso <= ?
         ORDER BY date_iso ASC, started_at ASC`
      )
      .all(cutoff90, todayIso) as WorkoutRow[];

    const climbingRoutes90d = this.sqlite
      .prepare(
        `SELECT r.workout_id, w.date_iso, w.started_at, r.colors_json, r.manual_grade,
                r.grade_score, r.attempts, r.is_completed, r.is_pr
         FROM fitness_climbing_routes r
         JOIN fitness_workouts w ON w.id = r.workout_id
         WHERE w.date_iso >= ? AND w.date_iso <= ?
         ORDER BY w.date_iso ASC, w.started_at ASC, r.route_number ASC, r.id ASC`
      )
      .all(cutoff90, todayIso) as ClimbingRouteBannerRow[];

    const lastClimbingPr =
      (this.sqlite
        .prepare(
          `SELECT r.workout_id, w.date_iso, w.started_at, r.colors_json, r.manual_grade,
                  r.grade_score, r.attempts, r.is_completed, r.is_pr
           FROM fitness_climbing_routes r
           JOIN fitness_workouts w ON w.id = r.workout_id
           WHERE r.is_completed = 1 AND r.is_pr = 1 AND w.date_iso <= ?
           ORDER BY w.date_iso DESC, w.started_at DESC, r.id DESC
           LIMIT 1`
        )
        .get(todayIso) as ClimbingRouteBannerRow | undefined) ?? null;

    const bestClimbingRoute =
      (this.sqlite
        .prepare(
          `SELECT r.workout_id, w.date_iso, w.started_at, r.colors_json, r.manual_grade,
                  r.grade_score, r.attempts, r.is_completed, r.is_pr
           FROM fitness_climbing_routes r
           JOIN fitness_workouts w ON w.id = r.workout_id
           WHERE r.is_completed = 1 AND w.date_iso <= ?
           ORDER BY r.grade_score DESC, w.date_iso DESC, r.id DESC
           LIMIT 1`
        )
        .get(todayIso) as ClimbingRouteBannerRow | undefined) ?? null;

    const sets90d = this.sqlite
      .prepare(
        `SELECT s.workout_id, w.date_iso, s.exercise_id, e.name AS exercise_name,
                e.muscle_group, COALESCE(s.equipment, e.equipment) AS equipment,
                e.load_mode, s.set_type, s.weight_kg, s.reps, s.rir, s.is_pr
         FROM fitness_workout_sets s
         JOIN fitness_workouts w ON w.id = s.workout_id
         JOIN fitness_exercises e ON e.id = s.exercise_id
         WHERE s.is_completed = 1 AND s.set_type != 'warmup' AND w.date_iso >= ? AND w.date_iso <= ?`
      )
      .all(cutoff90, todayIso) as SetRow[];

    const allWorkoutDatesRows = this.sqlite
      .prepare(
        `SELECT DISTINCT date_iso
         FROM fitness_workouts
         WHERE date_iso <= ?
         ORDER BY date_iso ASC`
      )
      .all(todayIso) as Array<{ date_iso: string }>;

    const lastPr =
      (this.sqlite
        .prepare(
          `SELECT w.date_iso, s.exercise_id, e.name AS exercise_name, e.load_mode, e.load_unit,
                  s.weight_kg, s.reps
           FROM fitness_workout_sets s
           JOIN fitness_workouts w ON w.id = s.workout_id
           JOIN fitness_exercises e ON e.id = s.exercise_id
           WHERE s.is_completed = 1 AND s.is_pr = 1 AND w.date_iso <= ?
           ORDER BY w.date_iso DESC, w.started_at DESC, s.id DESC
           LIMIT 1`
        )
        .get(todayIso) as LastPrRow | undefined) ?? null;

    const lastPrExRows = this.sqlite
      .prepare(
        `SELECT s.exercise_id, MAX(w.date_iso) AS last_pr_date
         FROM fitness_workout_sets s
         JOIN fitness_workouts w ON w.id = s.workout_id
         WHERE s.is_completed = 1 AND s.is_pr = 1 AND w.date_iso <= ?
         GROUP BY s.exercise_id`
      )
      .all(todayIso) as Array<{ exercise_id: number; last_pr_date: string }>;
    const lastPrByExercise = new Map<number, string>();
    for (const r of lastPrExRows) {
      lastPrByExercise.set(r.exercise_id, r.last_pr_date);
    }

    const healthLogs35d = this.sqlite
      .prepare(
        `SELECT date_iso, steps, sleep_minutes, resting_hr_bpm, hrv_ms,
                respiratory_rate_brpm, skin_temp_deviation_c, spo2_avg_pct
         FROM health_daily_logs
         WHERE date_iso >= ? AND date_iso <= ?
         ORDER BY date_iso ASC`
      )
      .all(cutoff35, todayIso) as HealthLogRow[];

    const weights60d = this.sqlite
      .prepare(
        `SELECT date_iso, weight_kg
         FROM body_metrics
         WHERE weight_kg IS NOT NULL AND date_iso >= ? AND date_iso <= ?
         ORDER BY date_iso ASC, measured_at ASC, id ASC`
      )
      .all(cutoff60, todayIso) as WeightRow[];

    const routines = this.sqlite
      .prepare(
        `SELECT r.id, r.name, r.sort_order, MAX(w.date_iso) AS last_date_iso
         FROM fitness_routines r
         LEFT JOIN fitness_workouts w ON w.routine_id = r.id AND w.source = 'manual' AND w.date_iso <= ?
         WHERE r.archived = 0
         GROUP BY r.id
         ORDER BY r.sort_order ASC, r.id ASC`
      )
      .all(todayIso) as RoutineLastRow[];

    const routineGroupRows = this.sqlite
      .prepare(
        `SELECT DISTINCT e.muscle_group,
                (SELECT MAX(w.date_iso)
                 FROM fitness_workout_sets s
                 JOIN fitness_workouts w ON w.id = s.workout_id
                 JOIN fitness_exercises ex ON ex.id = s.exercise_id
                 WHERE ex.muscle_group = e.muscle_group
                   AND w.date_iso <= ?
                   AND s.set_type != 'warmup') AS last_date_iso
         FROM fitness_routine_items ri
         JOIN fitness_routines r ON r.id = ri.routine_id
         JOIN fitness_exercises e ON e.id = ri.exercise_id
         WHERE r.archived = 0`
      )
      .all(todayIso) as Array<{ muscle_group: string; last_date_iso: string | null }>;
    const routineNeglectedLastDates = new Map<string, string | null>();
    for (const row of routineGroupRows) {
      routineNeglectedLastDates.set(row.muscle_group, row.last_date_iso);
    }

    const cycleWorkoutsRows =
      internal.fitnessRoutineRecommendationMode === 'fixed_sequence' &&
      internal.fitnessRoutineSequence.length > 0
        ? (this.sqlite
            .prepare(
              `SELECT routine_id, date_iso, started_at
               FROM fitness_workouts
               WHERE routine_id IS NOT NULL AND source = 'manual' AND date_iso <= ?
               ORDER BY date_iso ASC, started_at ASC, id ASC`
            )
            .all(todayIso) as Array<{ routine_id: number; date_iso: string; started_at: number }>)
        : [];

    return {
      locale,
      todayIso,
      weekMonday: getMondayOfWeekIso(todayIso),
      dow: weekdayMondayFirst(todayIso),
      summary,
      workouts90d,
      sets90d,
      climbingRoutes90d,
      lastClimbingPr,
      bestClimbingRoute,
      allWorkoutDates: allWorkoutDatesRows.map((r) => r.date_iso),
      lastPr,
      lastPrByExercise,
      healthLogs35d,
      weights60d,
      routines,
      routineNeglectedLastDates,
      cycleWorkoutsAsc: cycleWorkoutsRows.map((w) => ({
        routineId: w.routine_id,
        dateIso: w.date_iso,
        startedAt: w.started_at,
      })),
      routineRecommendationMode: internal.fitnessRoutineRecommendationMode,
      routineSequence: internal.fitnessRoutineSequence,
      routineSequenceSkipPolicy: internal.fitnessRoutineSequenceSkipPolicy,
      weeklyGoal: internal.fitnessWeeklyWorkoutGoal,
      goalSleepMinutes: internal.coachGoalSleepMinutes,
      goalStepsWeekly: internal.coachGoalStepsWeekly,
      goalWeightKg: internal.coachGoalWeightKg,
    };
  }
}

