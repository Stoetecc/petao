import type Database from 'better-sqlite3';
import type { SettingsService } from './settings.js';
import { getTodayIsoMadrid } from '../utils/time.js';

export type ExportCsvScope = 'workouts' | 'body' | 'health' | 'checkins';

const VALID_CSV_SCOPES = new Set<ExportCsvScope>(['workouts', 'body', 'health', 'checkins']);

export function isValidExportCsvScope(raw: string): raw is ExportCsvScope {
  return VALID_CSV_SCOPES.has(raw as ExportCsvScope);
}

/**
 * Escapa una celda CSV según RFC-4180 y neutraliza inyección de fórmulas en hojas de cálculo.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str) && !/^-?\d+(\.\d+)?$/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvDocument(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function exportFullJson(sqlite: Database.Database, settings: SettingsService, timeZone?: string) {
  const cfg = settings.getInternal();
  const exercises = sqlite
    .prepare(
      `SELECT id, name, norm_name, muscle_group, secondary_muscles_json,
              primary_subgroups_json, secondary_subgroups_json,
              equipment, load_mode, load_unit, load_options_json,
              notes, archived, created_at, updated_at
       FROM fitness_exercises
       ORDER BY id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const routineRows = sqlite
    .prepare(
      `SELECT id, name, description, color, sort_order, archived, created_at, updated_at
       FROM fitness_routines
       ORDER BY sort_order ASC, id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const routineItems = sqlite
    .prepare(
      `SELECT id, routine_id, exercise_id, sort_order,
              target_sets, target_reps_min, target_reps_max, notes
       FROM fitness_routine_items
       ORDER BY routine_id ASC, sort_order ASC, id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const itemsByRoutine = new Map<number, Array<Record<string, unknown>>>();
  for (const item of routineItems) {
    const rid = Number(item.routine_id);
    const list = itemsByRoutine.get(rid) ?? [];
    list.push(item);
    itemsByRoutine.set(rid, list);
  }

  const routines = routineRows.map((r) => ({
    ...r,
    items: itemsByRoutine.get(Number(r.id)) ?? [],
  }));

  const workouts = sqlite
    .prepare(
      `SELECT id, routine_id, name, date_iso, started_at, finished_at, duration_minutes,
              notes, perceived_difficulty, pre_workout, is_deload, source, external_id, client_request_id,
              linked_source, linked_external_id, exercise_type, calories_kcal, avg_hr_bpm,
              distance_meters, pace_sec_per_km, elevation_gain_meters, steps,
              active_zone_minutes, has_gps, gps_imported, route_place_label, device_name,
              max_hr_bpm, cadence_avg_spm, hr_zone_light_sec, hr_zone_moderate_sec,
              hr_zone_vigorous_sec, hr_zone_peak_sec, created_at, updated_at
       FROM fitness_workouts
       ORDER BY date_iso ASC, started_at ASC, id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const sets = sqlite
    .prepare(
      `SELECT s.id, s.workout_id, s.exercise_id, e.name AS exercise_name,
              s.equipment, s.set_number, s.set_type, s.weight_kg, s.load_label,
              s.reps, s.rir, s.is_completed, s.is_pr, s.completed_at, s.block_note
       FROM fitness_workout_sets s
       JOIN fitness_exercises e ON e.id = s.exercise_id
       ORDER BY s.workout_id ASC, s.set_number ASC, s.id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const routes = sqlite
    .prepare(
      `SELECT id, workout_id, route_number, colors_json, manual_grade, grade_score,
              attempts, is_completed, is_pr, notes, completed_at
       FROM fitness_climbing_routes
       ORDER BY workout_id ASC, route_number ASC, id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const bodyMetrics = sqlite
    .prepare(
      `SELECT id, date_iso, measured_at, weight_kg, body_fat_pct, muscle_mass_kg,
              waist_cm, chest_cm, hip_cm, arm_cm, thigh_cm, notes, source, updated_at
       FROM body_metrics
       ORDER BY date_iso ASC, id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const dailyCheckins = sqlite
    .prepare(
      `SELECT date_iso, energy_score, stress_score, tags_json, discomforts_json, notes
       FROM daily_checkins
       ORDER BY date_iso ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const tagDefinitions = sqlite
    .prepare(
      `SELECT slug, label, category, color, is_builtin, archived, sort_order, created_at, updated_at
       FROM daily_tag_definitions
       ORDER BY sort_order ASC, slug ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const playbook = sqlite
    .prepare(
      `SELECT id, slug, domain, title, summary, rule_json, stats_json, recent_eval_json,
              confidence, status, hypothesis_id, drift_note, created_at, updated_at
       FROM coach_playbook
       ORDER BY id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const healthDailyLogs = cfg.healthModuleEnabled
    ? (sqlite
        .prepare(
          `SELECT date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
                  active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
                  sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
                  resting_hr_bpm, hrv_ms, spo2_avg_pct, respiratory_rate_brpm, skin_temp_deviation_c
           FROM health_daily_logs
           ORDER BY date_iso ASC`
        )
        .all() as Array<Record<string, unknown>>)
    : [];

  return {
    app: 'petao',
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    dateIso: getTodayIsoMadrid(new Date(), timeZone),
    healthModuleEnabled: cfg.healthModuleEnabled,
    exercises,
    routines,
    workouts,
    workoutSets: sets,
    climbingRoutes: routes,
    bodyMetrics,
    dailyCheckins,
    tagDefinitions,
    playbook,
    healthDailyLogs,
  };
}

export function exportCsv(
  sqlite: Database.Database,
  settings: SettingsService,
  scope: ExportCsvScope,
  timeZone?: string
): { filenameDate: string; csv: string } {
  const filenameDate = getTodayIsoMadrid(new Date(), timeZone);
  const cfg = settings.getInternal();

  if (scope === 'workouts') {
    const rows = sqlite
      .prepare(
        `SELECT date_iso, name, duration_minutes, source, exercise_type, perceived_difficulty,
                pre_workout, is_deload, distance_meters, elevation_gain_meters, avg_hr_bpm, calories_kcal, notes
         FROM fitness_workouts
         ORDER BY date_iso ASC, started_at ASC, id ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return {
      filenameDate,
      csv: buildCsvDocument(
        [
          'date_iso',
          'name',
          'duration_minutes',
          'source',
          'exercise_type',
          'perceived_difficulty',
          'pre_workout',
          'is_deload',
          'distance_meters',
          'elevation_gain_meters',
          'avg_hr_bpm',
          'calories_kcal',
          'notes',
        ],
        rows.map((r) => [
          r.date_iso,
          r.name,
          r.duration_minutes,
          r.source,
          r.exercise_type,
          r.perceived_difficulty,
          r.pre_workout,
          r.is_deload,
          r.distance_meters,
          r.elevation_gain_meters,
          r.avg_hr_bpm,
          r.calories_kcal,
          r.notes,
        ])
      ),
    };
  }

  if (scope === 'body') {
    const rows = sqlite
      .prepare(
        `SELECT date_iso, weight_kg, body_fat_pct, muscle_mass_kg, waist_cm, chest_cm, hip_cm, arm_cm, thigh_cm, source, notes
         FROM body_metrics
         ORDER BY date_iso ASC, id ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return {
      filenameDate,
      csv: buildCsvDocument(
        ['date_iso', 'weight_kg', 'body_fat_pct', 'muscle_mass_kg', 'waist_cm', 'chest_cm', 'hip_cm', 'arm_cm', 'thigh_cm', 'source', 'notes'],
        rows.map((r) => [
          r.date_iso,
          r.weight_kg,
          r.body_fat_pct,
          r.muscle_mass_kg,
          r.waist_cm,
          r.chest_cm,
          r.hip_cm,
          r.arm_cm,
          r.thigh_cm,
          r.source,
          r.notes,
        ])
      ),
    };
  }

  if (scope === 'checkins') {
    const rows = sqlite
      .prepare(
        `SELECT date_iso, energy_score, stress_score, tags_json, discomforts_json, notes
         FROM daily_checkins
         ORDER BY date_iso ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return {
      filenameDate,
      csv: buildCsvDocument(
        ['date_iso', 'energy_score', 'stress_score', 'tags_json', 'discomforts_json', 'notes'],
        rows.map((r) => [
          r.date_iso,
          r.energy_score,
          r.stress_score,
          r.tags_json,
          r.discomforts_json,
          r.notes,
        ])
      ),
    };
  }

  // scope === 'health'
  const headers = [
    'date_iso',
    'steps',
    'distance_meters',
    'active_calories_kcal',
    'active_minutes',
    'sleep_minutes',
    'sleep_deep_minutes',
    'sleep_rem_minutes',
    'resting_hr_bpm',
    'hrv_ms',
    'spo2_avg_pct',
    'respiratory_rate_brpm',
  ];
  if (!cfg.healthModuleEnabled) {
    return { filenameDate, csv: buildCsvDocument(headers, []) };
  }
  const rows = sqlite
    .prepare(
      `SELECT date_iso, steps, distance_meters, active_calories_kcal, active_minutes,
              sleep_minutes, sleep_deep_minutes, sleep_rem_minutes, resting_hr_bpm,
              hrv_ms, spo2_avg_pct, respiratory_rate_brpm
       FROM health_daily_logs
       ORDER BY date_iso ASC`
    )
    .all() as Array<Record<string, unknown>>;
  return {
    filenameDate,
    csv: buildCsvDocument(
      headers,
      rows.map((r) => [
        r.date_iso,
        r.steps,
        r.distance_meters,
        r.active_calories_kcal,
        r.active_minutes,
        r.sleep_minutes,
        r.sleep_deep_minutes,
        r.sleep_rem_minutes,
        r.resting_hr_bpm,
        r.hrv_ms,
        r.spo2_avg_pct,
        r.respiratory_rate_brpm,
      ])
    ),
  };
}
