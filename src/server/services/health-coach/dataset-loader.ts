import type Database from 'better-sqlite3';
import { safeJsonParse } from '../../../shared/math.js';
import { normalizeDiscomfortMap } from '../../../shared/checkins.js';
import {
  formatClimbingRouteLabel,
  formatClimbingRouteShortBadge,
  normalizeClimbingColors,
  normalizeManualClimbingGrade,
} from '../../../shared/climbing.js';
import { isValidMuscleSubgroup } from '../../../shared/muscle-taxonomy.js';
import type {
  ClimbingColorId,
  CoachPeriod,
  DailyMusicFeatures,
  DiscomfortSeverity,
  DiscomfortZoneId,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  MuscleSubgroup,
  WorkoutPerceivedDifficulty,
  WorkoutSetType,
} from '../../../shared/types.js';
import {
  getTodayIsoMadrid,
  getWeekdayMondayFirstInTz,
  shiftDateIso,
} from '../../utils/time.js';
import { classifyWorkoutActivity } from '../fitness.js';
import {
  loadDailyCheckinRows,
  loadTagLabelMap,
  type DailyCheckinRow,
} from '../checkins.js';
import type { SettingsService } from '../settings.js';
import type { TrazaMusicService } from '../traza-music.js';
import {
  getPeriodRange,
  type BodyMetricRow,
  type ClimbingRouteLogRow,
  type CoachGoals,
  type CoachProfileInput,
  type HealthDailyRow,
  type PeriodRange,
  type WorkoutLogRow,
  type WorkoutSetRow,
} from '../analytics/index.js';

export interface LoadedCoachDataset {
  range: PeriodRange;
  dailyLogs: HealthDailyRow[];
  bodyMetrics: BodyMetricRow[];
  workouts: WorkoutLogRow[];
  climbingHistory: WorkoutLogRow[];
  dailyCheckins: DailyCheckinRow[];
  tagLabels: Record<string, string>;
  goals: CoachGoals;
  profile: CoachProfileInput;
}

export function getDefaultCoachRangeStart(
  period: CoachPeriod,
  timeZone: string,
  now = new Date()
): string {
  const todayIso = getTodayIsoMadrid(now, timeZone);
  if (period === 'day') {
    return todayIso;
  }
  if (period === 'week') {
    const weekday = getWeekdayMondayFirstInTz(Math.floor(now.getTime() / 1000), timeZone);
    return shiftDateIso(todayIso, -(weekday + 7));
  }
  const [y, m] = todayIso.split('-').map(Number);
  const prevY = m! === 1 ? y! - 1 : y!;
  const prevM = m! === 1 ? 12 : m! - 1;
  return `${String(prevY).padStart(4, '0')}-${String(prevM).padStart(2, '0')}-01`;
}

export function loadCoachBaseDataset(deps: { sqlite: Database.Database; settings: SettingsService; timeZone: string }, 
    period: CoachPeriod,
    rawRangeStart?: string
  ): {
    range: PeriodRange;
    dailyLogs: HealthDailyRow[];
    bodyMetrics: BodyMetricRow[];
    workouts: WorkoutLogRow[];
    climbingHistory: WorkoutLogRow[];
    dailyCheckins: DailyCheckinRow[];
    tagLabels: Record<string, string>;
    goals: CoachGoals;
    profile: CoachProfileInput;
  } {
    const rangeStartNorm = rawRangeStart
      ? getPeriodRange(period, rawRangeStart).rangeStart
      : getDefaultCoachRangeStart(period, deps.timeZone);
    const range = getPeriodRange(period, rangeStartNorm);
    const lookbackStart = shiftDateIso(range.rangeStart, -125);
    const nextDayIso = shiftDateIso(range.rangeEnd, 1);
    const dailyEndIso = period === 'day' ? range.rangeEnd : nextDayIso;
    const cfg = deps.settings.getInternal();

    const dailyRows = cfg.healthModuleEnabled
      ? (deps.sqlite
          .prepare(
            `SELECT date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
                    active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
                    sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
                    sleep_sessions, resting_hr_bpm, hrv_ms,
                    spo2_avg_pct, respiratory_rate_brpm, skin_temp_deviation_c
             FROM health_daily_logs
             WHERE date_iso >= ? AND date_iso <= ?
             ORDER BY date_iso ASC`
          )
          .all(lookbackStart, dailyEndIso) as Array<{
          date_iso: string;
          steps: number | null;
          distance_meters: number | null;
          active_calories_kcal: number | null;
          total_calories_kcal: number | null;
          active_minutes: number | null;
          sleep_minutes: number | null;
          sleep_deep_minutes: number | null;
          sleep_rem_minutes: number | null;
          sleep_light_minutes: number | null;
          sleep_awake_minutes: number | null;
          sleep_start_at: string | null;
          sleep_end_at: string | null;
          sleep_sessions: number | null;
          resting_hr_bpm: number | null;
          hrv_ms: number | null;
          spo2_avg_pct: number | null;
          respiratory_rate_brpm: number | null;
          skin_temp_deviation_c: number | null;
        }>)
      : [];

    // Sanitize D+1 daytime metrics so post-period wakeup row never leaks activity into period D
    const dailyLogs: HealthDailyRow[] = dailyRows.map((r) => {
      const isPostRange = r.date_iso > range.rangeEnd;
      return {
        dateIso: r.date_iso,
        steps: isPostRange ? null : r.steps,
        distanceMeters: isPostRange ? null : r.distance_meters,
        activeCaloriesKcal: isPostRange ? null : r.active_calories_kcal,
        totalCaloriesKcal: isPostRange ? null : r.total_calories_kcal,
        activeMinutes: isPostRange ? null : r.active_minutes,
        sleepMinutes: r.sleep_minutes,
        sleepDeepMinutes: r.sleep_deep_minutes,
        sleepRemMinutes: r.sleep_rem_minutes,
        sleepLightMinutes: r.sleep_light_minutes,
        sleepAwakeMinutes: r.sleep_awake_minutes,
        sleepStartAt: r.sleep_start_at,
        sleepEndAt: r.sleep_end_at,
        sleepSessions: r.sleep_sessions,
        restingHrBpm: r.resting_hr_bpm,
        hrvMs: r.hrv_ms,
        spo2AvgPct: r.spo2_avg_pct,
        respiratoryRateBrpm: r.respiratory_rate_brpm,
        skinTempDeviationC: r.skin_temp_deviation_c,
      };
    });

    const bodyRows = deps.sqlite
      .prepare(
        `SELECT date_iso, weight_kg, body_fat_pct, muscle_mass_kg, waist_cm, chest_cm,
                hip_cm, arm_cm, thigh_cm, notes, measured_at
         FROM body_metrics
         WHERE date_iso <= ?
         ORDER BY date_iso ASC, measured_at ASC`
      )
      .all(range.rangeEnd) as Array<{
      date_iso: string;
      weight_kg: number | null;
      body_fat_pct: number | null;
      muscle_mass_kg: number | null;
      waist_cm: number | null;
      chest_cm: number | null;
      hip_cm: number | null;
      arm_cm: number | null;
      thigh_cm: number | null;
      notes: string | null;
      measured_at: number;
    }>;

    // Keep latest measurement per date_iso so EMA isn't double-weighted on duplicate entries
    const bodyByDate = new Map<string, BodyMetricRow>();
    for (const b of bodyRows) {
      const prev = bodyByDate.get(b.date_iso);
      bodyByDate.set(b.date_iso, {
        dateIso: b.date_iso,
        weightKg: b.weight_kg ?? prev?.weightKg ?? null,
        bodyFatPct: b.body_fat_pct ?? prev?.bodyFatPct ?? null,
        muscleMassKg: b.muscle_mass_kg ?? prev?.muscleMassKg ?? null,
        waistCm: b.waist_cm ?? prev?.waistCm ?? null,
        chestCm: b.chest_cm ?? prev?.chestCm ?? null,
        hipCm: b.hip_cm ?? prev?.hipCm ?? null,
        armCm: b.arm_cm ?? prev?.armCm ?? null,
        thighCm: b.thigh_cm ?? prev?.thighCm ?? null,
        notes: b.notes ?? prev?.notes ?? null,
      });
    }
    const bodyMetrics = [...bodyByDate.values()];

    type RawWorkoutRow = {
      id: number;
      date_iso: string;
      started_at: number;
      duration_minutes: number;
      name: string;
      routine_id: number | null;
      routine_name: string | null;
      pre_workout: number;
      is_deload: number;
      perceived_difficulty: string | null;
      notes: string | null;
      source: string;
      exercise_type: string | null;
      linked_source: string | null;
      calories_kcal: number | null;
      avg_hr_bpm: number | null;
      distance_meters: number | null;
      pace_sec_per_km: number | null;
      elevation_gain_meters: number | null;
      steps: number | null;
      active_zone_minutes: number | null;
      has_gps: number | null;
      route_place_label: string | null;
      device_name: string | null;
      max_hr_bpm: number | null;
      cadence_avg_spm: number | null;
      hr_zone_light_sec: number | null;
      hr_zone_moderate_sec: number | null;
      hr_zone_vigorous_sec: number | null;
      hr_zone_peak_sec: number | null;
      tel_has_gps_track: number | null;
      tel_place_label: string | null;
      tel_summary_json: string | null;
    };

    const windowWorkoutRows = deps.sqlite
      .prepare(
        `SELECT w.id, w.date_iso, w.started_at, w.duration_minutes, w.name,
                w.routine_id, r.name AS routine_name, w.pre_workout, w.is_deload, w.perceived_difficulty, w.notes, w.source, w.exercise_type, w.linked_source,
                w.calories_kcal, w.avg_hr_bpm, w.distance_meters, w.pace_sec_per_km,
                w.elevation_gain_meters, w.steps, w.active_zone_minutes,
                w.has_gps, w.route_place_label, w.device_name, w.max_hr_bpm, w.cadence_avg_spm,
                w.hr_zone_light_sec, w.hr_zone_moderate_sec, w.hr_zone_vigorous_sec, w.hr_zone_peak_sec,
                wt.has_gps_track AS tel_has_gps_track, wt.place_label AS tel_place_label, wt.summary_json AS tel_summary_json
         FROM fitness_workouts w
         LEFT JOIN fitness_routines r ON r.id = w.routine_id
         LEFT JOIN fitness_workout_telemetry wt ON wt.workout_id = w.id
         WHERE w.date_iso >= ? AND w.date_iso <= ?
         ORDER BY w.date_iso ASC, w.started_at ASC, w.id ASC`
      )
      .all(lookbackStart, range.rangeEnd) as RawWorkoutRow[];

    const periodWorkoutIds = windowWorkoutRows
      .filter((w) => w.source === 'manual' && w.date_iso >= range.rangeStart && w.date_iso <= range.rangeEnd)
      .map((w) => w.id);

    const extraBaselineRows: RawWorkoutRow[] = [];
    if (periodWorkoutIds.length > 0) {
      const pPlaceholders = periodWorkoutIds.map(() => '?').join(',');
      const periodExerciseRows = deps.sqlite
        .prepare(
          `SELECT DISTINCT exercise_id
           FROM fitness_workout_sets
           WHERE workout_id IN (${pPlaceholders}) AND is_completed = 1 AND set_type != 'warmup'`
        )
        .all(...periodWorkoutIds) as Array<{ exercise_id: number }>;

      const exIds = periodExerciseRows.map((r) => r.exercise_id);
      if (exIds.length > 0) {
        const exPlaceholders = exIds.map(() => '?').join(',');
        const olderIds = deps.sqlite
          .prepare(
            `SELECT w.id
             FROM fitness_workouts w
             WHERE w.source = 'manual'
               AND w.date_iso < ?
               AND EXISTS (
                 SELECT 1 FROM fitness_workout_sets s
                 WHERE s.workout_id = w.id
                   AND s.exercise_id IN (${exPlaceholders})
                   AND s.is_completed = 1
                   AND s.set_type != 'warmup'
               )
             ORDER BY w.date_iso DESC, w.started_at DESC, w.id DESC
             LIMIT 30`
          )
          .all(lookbackStart, ...exIds) as Array<{ id: number }>;

        if (olderIds.length > 0) {
          const oPlaceholders = olderIds.map(() => '?').join(',');
          const rows = deps.sqlite
            .prepare(
              `SELECT w.id, w.date_iso, w.started_at, w.duration_minutes, w.name,
                      w.routine_id, r.name AS routine_name, w.pre_workout, w.is_deload, w.perceived_difficulty, w.notes, w.source, w.exercise_type, w.linked_source,
                      w.calories_kcal, w.avg_hr_bpm, w.distance_meters, w.pace_sec_per_km,
                      w.elevation_gain_meters, w.steps, w.active_zone_minutes,
                      w.has_gps, w.route_place_label, w.device_name, w.max_hr_bpm, w.cadence_avg_spm,
                      w.hr_zone_light_sec, w.hr_zone_moderate_sec, w.hr_zone_vigorous_sec, w.hr_zone_peak_sec,
                      wt.has_gps_track AS tel_has_gps_track, wt.place_label AS tel_place_label, wt.summary_json AS tel_summary_json
               FROM fitness_workouts w
               LEFT JOIN fitness_routines r ON r.id = w.routine_id
               LEFT JOIN fitness_workout_telemetry wt ON wt.workout_id = w.id
               WHERE w.id IN (${oPlaceholders})
               ORDER BY w.date_iso ASC, w.started_at ASC, w.id ASC`
            )
            .all(...olderIds.map((r) => r.id)) as RawWorkoutRow[];
          extraBaselineRows.push(...rows);
        }
      }
    }

    const allWorkoutRows = [...extraBaselineRows, ...windowWorkoutRows];
    const setsByWorkoutId = new Map<number, WorkoutSetRow[]>();
    const routesByWorkoutId = new Map<number, ClimbingRouteLogRow[]>();
    if (allWorkoutRows.length > 0) {
      const wIds = allWorkoutRows.map((w) => w.id);
      const wPlaceholders = wIds.map(() => '?').join(',');
      const rawSets = deps.sqlite
        .prepare(
          `SELECT s.workout_id, s.exercise_id, e.name AS exercise_name, e.muscle_group, e.secondary_muscles_json,
                  e.primary_subgroups_json, e.secondary_subgroups_json,
                  COALESCE(s.equipment, e.equipment) AS eff_equipment,
                  e.load_mode, e.load_unit, s.load_label,
                  s.set_number, s.set_type, s.weight_kg, s.reps, s.rir, s.is_completed, s.is_pr, s.completed_at
           FROM fitness_workout_sets s
           JOIN fitness_exercises e ON e.id = s.exercise_id
           WHERE s.workout_id IN (${wPlaceholders})
           ORDER BY s.workout_id ASC, s.set_number ASC, s.id ASC`
        )
        .all(...wIds) as Array<{
        workout_id: number;
        exercise_id: number;
        exercise_name: string;
        muscle_group: string;
        secondary_muscles_json: string;
        primary_subgroups_json: string | null;
        secondary_subgroups_json: string | null;
        eff_equipment: string | null;
        load_mode: string;
        load_unit: string | null;
        load_label: string | null;
        set_number: number;
        set_type: string;
        weight_kg: number;
        reps: number;
        rir: number | null;
        is_completed: number;
        is_pr: number;
        completed_at: number | null;
      }>;

      for (const s of rawSets) {
        const list = setsByWorkoutId.get(s.workout_id) ?? [];
        const primarySubgroups = safeJsonParse<string[]>(s.primary_subgroups_json, []).filter(
          isValidMuscleSubgroup
        ) as MuscleSubgroup[];
        const secondarySubgroups = safeJsonParse<string[]>(s.secondary_subgroups_json, []).filter(
          isValidMuscleSubgroup
        ) as MuscleSubgroup[];
        list.push({
          exerciseId: s.exercise_id,
          exerciseName: s.exercise_name,
          muscleGroup: s.muscle_group as MuscleGroup,
          secondaryMuscles: safeJsonParse<MuscleGroup[]>(s.secondary_muscles_json, []),
          primarySubgroups,
          secondarySubgroups,
          equipment: s.eff_equipment as ExerciseEquipment | null,
          loadMode: (s.load_mode || 'weight') as ExerciseLoadMode,
          loadUnit: s.load_unit,
          loadLabel: s.load_label,
          setNumber: s.set_number,
          setType: (s.set_type || 'normal') as WorkoutSetType,
          weightKg: s.weight_kg,
          reps: s.reps,
          rir: s.rir,
          isCompleted: s.is_completed === 1,
          isPr: s.is_pr === 1,
          completedAt: s.completed_at ?? null,
        });
        setsByWorkoutId.set(s.workout_id, list);
      }

      const rawRoutes = deps.sqlite
        .prepare(
          `SELECT workout_id, route_number, colors_json, manual_grade, grade_score,
                  attempts, is_completed, is_pr, notes
           FROM fitness_climbing_routes
           WHERE workout_id IN (${wPlaceholders})
           ORDER BY workout_id ASC, route_number ASC, id ASC`
        )
        .all(...wIds) as Array<{
        workout_id: number;
        route_number: number;
        colors_json: string;
        manual_grade: string | null;
        grade_score: number;
        attempts: number;
        is_completed: number;
        is_pr: number;
        notes: string | null;
      }>;

      for (const r of rawRoutes) {
        const colors = normalizeClimbingColors(safeJsonParse<ClimbingColorId[]>(r.colors_json, []));
        const manualGrade = normalizeManualClimbingGrade(r.manual_grade);
        const list = routesByWorkoutId.get(r.workout_id) ?? [];
        list.push({
          routeNumber: r.route_number,
          colors,
          manualGrade,
          gradeScore: r.grade_score,
          displayLabel: formatClimbingRouteLabel({ colors, manualGrade }),
          shortBadge: formatClimbingRouteShortBadge({ colors, manualGrade }),
          attempts: r.attempts,
          isCompleted: r.is_completed === 1,
          isPr: r.is_pr === 1,
          notes: r.notes,
        });
        routesByWorkoutId.set(r.workout_id, list);
      }
    }

    const workouts: WorkoutLogRow[] = allWorkoutRows
      .filter((w) => cfg.healthModuleEnabled || w.source !== 'google_health')
      .map((w) => {
        const hasGhTelemetry =
          cfg.healthModuleEnabled &&
          (w.source === 'google_health' || w.linked_source === 'google_health');
      const climbingRoutes = routesByWorkoutId.get(w.id) ?? [];
      return {
        id: w.id,
        dateIso: w.date_iso,
        startedAt: w.started_at,
        durationMinutes: w.duration_minutes,
        name: w.name,
        routineId: w.routine_id,
        routineName: w.routine_name,
        preWorkout: w.pre_workout === 1,
        isDeload: w.is_deload === 1,
        perceivedDifficulty: (w.perceived_difficulty as WorkoutPerceivedDifficulty | null) ?? null,
        notes: w.notes,
        source: w.source,
        exerciseType: w.exercise_type,
        activityKind:
          climbingRoutes.length > 0
            ? 'indoor_climbing'
            : classifyWorkoutActivity(w.source, w.exercise_type, w.name),
        linkedSource: w.linked_source,
        caloriesKcal: hasGhTelemetry ? w.calories_kcal : null,
        avgHrBpm: hasGhTelemetry ? w.avg_hr_bpm : null,
        distanceMeters: hasGhTelemetry ? w.distance_meters : null,
        paceSecPerKm: hasGhTelemetry ? w.pace_sec_per_km : null,
        elevationGainMeters: hasGhTelemetry ? w.elevation_gain_meters : null,
        steps: hasGhTelemetry ? w.steps : null,
        activeZoneMinutes: hasGhTelemetry ? w.active_zone_minutes : null,
        hasGps: hasGhTelemetry && (w.has_gps === 1 || w.tel_has_gps_track === 1),
        routePlaceLabel: hasGhTelemetry ? (w.route_place_label ?? w.tel_place_label ?? null) : null,
        deviceName: hasGhTelemetry ? w.device_name : null,
        maxHrBpm: hasGhTelemetry ? w.max_hr_bpm : null,
        cadenceAvgSpm: hasGhTelemetry ? w.cadence_avg_spm : null,
        cardiacDriftPct: (() => {
          if (!hasGhTelemetry || !w.tel_summary_json) return null;
          const parsed = safeJsonParse<{ cardiacDriftPct?: number | null }>(w.tel_summary_json, {});
          return typeof parsed.cardiacDriftPct === 'number' && Number.isFinite(parsed.cardiacDriftPct)
            ? parsed.cardiacDriftPct
            : null;
        })(),
        hrZones: (() => {
          if (
            !hasGhTelemetry ||
            (w.hr_zone_light_sec == null &&
              w.hr_zone_moderate_sec == null &&
              w.hr_zone_vigorous_sec == null &&
              w.hr_zone_peak_sec == null)
          ) {
            return null;
          }
          const lightSec = Math.max(0, Math.round(w.hr_zone_light_sec ?? 0));
          const moderateSec = Math.max(0, Math.round(w.hr_zone_moderate_sec ?? 0));
          const vigorousSec = Math.max(0, Math.round(w.hr_zone_vigorous_sec ?? 0));
          const peakSec = Math.max(0, Math.round(w.hr_zone_peak_sec ?? 0));
          const totalSec = lightSec + moderateSec + vigorousSec + peakSec;
          return totalSec > 0 ? { lightSec, moderateSec, vigorousSec, peakSec, totalSec } : null;
        })(),
        sets: setsByWorkoutId.get(w.id) ?? [],
        climbingRoutes,
      };
    });

    const workoutsById = new Map(workouts.map((w) => [w.id, w]));
    const climbingStart = shiftDateIso(range.rangeEnd, -365);
    const climbHistoryRows = deps.sqlite
      .prepare(
        `SELECT w.id, w.date_iso, w.started_at, w.duration_minutes, w.name,
                w.routine_id, r.name AS routine_name, w.pre_workout, w.is_deload, w.perceived_difficulty, w.notes, w.source, w.exercise_type, w.linked_source,
                w.calories_kcal, w.avg_hr_bpm, w.distance_meters, w.pace_sec_per_km,
                w.elevation_gain_meters, w.steps, w.active_zone_minutes
         FROM fitness_workouts w
         LEFT JOIN fitness_routines r ON r.id = w.routine_id
         WHERE w.date_iso >= ? AND w.date_iso <= ?
           AND (
             w.exercise_type = 'INDOOR_CLIMBING'
             OR EXISTS (SELECT 1 FROM fitness_climbing_routes cr WHERE cr.workout_id = w.id)
           )
         ORDER BY w.date_iso ASC, w.started_at ASC, w.id ASC`
      )
      .all(climbingStart, range.rangeEnd) as RawWorkoutRow[];

    const missingClimbIds = climbHistoryRows
      .filter((w) => !workoutsById.has(w.id))
      .map((w) => w.id);
    const olderRoutesByWorkoutId = new Map<number, ClimbingRouteLogRow[]>();
    if (missingClimbIds.length > 0) {
      const cPlaceholders = missingClimbIds.map(() => '?').join(',');
      const rawOlderRoutes = deps.sqlite
        .prepare(
          `SELECT workout_id, route_number, colors_json, manual_grade, grade_score,
                  attempts, is_completed, is_pr, notes
           FROM fitness_climbing_routes
           WHERE workout_id IN (${cPlaceholders})
           ORDER BY workout_id ASC, route_number ASC, id ASC`
        )
        .all(...missingClimbIds) as Array<{
        workout_id: number;
        route_number: number;
        colors_json: string;
        manual_grade: string | null;
        grade_score: number;
        attempts: number;
        is_completed: number;
        is_pr: number;
        notes: string | null;
      }>;
      for (const r of rawOlderRoutes) {
        const colors = normalizeClimbingColors(safeJsonParse<ClimbingColorId[]>(r.colors_json, []));
        const manualGrade = normalizeManualClimbingGrade(r.manual_grade);
        const list = olderRoutesByWorkoutId.get(r.workout_id) ?? [];
        list.push({
          routeNumber: r.route_number,
          colors,
          manualGrade,
          gradeScore: r.grade_score,
          displayLabel: formatClimbingRouteLabel({ colors, manualGrade }),
          shortBadge: formatClimbingRouteShortBadge({ colors, manualGrade }),
          attempts: r.attempts,
          isCompleted: r.is_completed === 1,
          isPr: r.is_pr === 1,
          notes: r.notes,
        });
        olderRoutesByWorkoutId.set(r.workout_id, list);
      }
    }

    const climbingHistory: WorkoutLogRow[] = climbHistoryRows
      .filter((w) => cfg.healthModuleEnabled || w.source !== 'google_health')
      .map((w) => {
        const existing = workoutsById.get(w.id);
        if (existing) return existing;
        const hasGhTelemetry =
          cfg.healthModuleEnabled && (w.source === 'google_health' || w.linked_source === 'google_health');
      const climbingRoutes = olderRoutesByWorkoutId.get(w.id) ?? [];
      return {
        id: w.id,
        dateIso: w.date_iso,
        startedAt: w.started_at,
        durationMinutes: w.duration_minutes,
        name: w.name,
        routineId: w.routine_id,
        routineName: w.routine_name,
        preWorkout: w.pre_workout === 1,
        isDeload: w.is_deload === 1,
        perceivedDifficulty: (w.perceived_difficulty as WorkoutPerceivedDifficulty | null) ?? null,
        notes: w.notes,
        source: w.source,
        exerciseType: w.exercise_type,
        activityKind: 'indoor_climbing',
        linkedSource: w.linked_source,
        caloriesKcal: hasGhTelemetry ? w.calories_kcal : null,
        avgHrBpm: hasGhTelemetry ? w.avg_hr_bpm : null,
        distanceMeters: hasGhTelemetry ? w.distance_meters : null,
        paceSecPerKm: hasGhTelemetry ? w.pace_sec_per_km : null,
        elevationGainMeters: hasGhTelemetry ? w.elevation_gain_meters : null,
        steps: hasGhTelemetry ? w.steps : null,
        activeZoneMinutes: hasGhTelemetry ? w.active_zone_minutes : null,
        sets: [],
        climbingRoutes,
      };
    });

    const checkinsStart = shiftDateIso(range.rangeStart, -180);
    const dailyCheckins = loadDailyCheckinRows(deps.sqlite, checkinsStart, range.rangeEnd);
    const tagLabels = loadTagLabelMap(deps.sqlite);

    return {
      range,
      dailyLogs,
      bodyMetrics,
      workouts,
      climbingHistory,
      dailyCheckins,
      tagLabels,
      goals: {
        sleepMinutes: cfg.coachGoalSleepMinutes,
        stepsWeekly: cfg.coachGoalStepsWeekly,
        weightKg: cfg.coachGoalWeightKg,
      },
      profile: {
        birthDateIso: cfg.profileBirthDate,
        sex: cfg.profileSex,
        heightCm: cfg.profileHeightCm,
      },
    };
  }

export function loadCachedMusicFeatureMapSafe(
  trazaMusic: TrazaMusicService | undefined,
  dailyLogs: HealthDailyRow[],
  workouts: WorkoutLogRow[]
): Map<string, DailyMusicFeatures> {
  if (!trazaMusic) return new Map();
  try {
    return trazaMusic.loadCachedDailyMusicFeatureMap({ dailyLogs, workouts });
  } catch {
    return new Map();
  }
}

export async function loadMusicFeatureMapSafe(
  trazaMusic: TrazaMusicService | undefined,
  dailyLogs: HealthDailyRow[],
  workouts: WorkoutLogRow[]
): Promise<Map<string, DailyMusicFeatures>> {
  if (!trazaMusic || !trazaMusic.isConfigured()) {
    return loadCachedMusicFeatureMapSafe(trazaMusic, dailyLogs, workouts);
  }
  try {
    return await trazaMusic.loadDailyMusicFeatureMap({ dailyLogs, workouts });
  } catch {
    return loadCachedMusicFeatureMapSafe(trazaMusic, dailyLogs, workouts);
  }
}
